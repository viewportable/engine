import type {
  CdpNodeTreeSnapshot,
  CdpSnapshotResponse,
  CdpSnapshotTransport,
} from './cdp-transport.js';
import type { SurfaceCapability, SurfaceSnapshot } from './surface.js';
import type { LayoutNode, Viewport } from './types.js';

const COMPUTED_STYLES = [
  'position',
  'overflow',
  'overflow-x',
  'overflow-y',
  'display',
  'visibility',
  'opacity',
  'pointer-events',
  'z-index',
  'transform',
  'clip-path',
  'min-width',
  'width',
  'max-width',
  'grid-template-columns',
  'flex-wrap',
] as const;

function decodeAttributes(
  encoded: number[] | undefined,
  strings: string[],
): Record<string, string> {
  const attributes: Record<string, string> = {};
  if (!encoded) return attributes;

  for (let i = 0; i < encoded.length; i += 2) {
    const name = strings[encoded[i] ?? -1];
    const value = strings[encoded[i + 1] ?? -1];
    if (name !== undefined && value !== undefined) {
      attributes[name] = value;
    }
  }

  return attributes;
}

function computeNthChildren(nodes: CdpNodeTreeSnapshot): Map<number, number> {
  const positions = new Map<number, number>();
  const countsByParent = new Map<number, number>();

  for (let index = 0; index < (nodes.nodeType?.length ?? 0); index += 1) {
    if (nodes.nodeType?.[index] !== 1) continue;

    const parentIndex = nodes.parentIndex?.[index] ?? -1;
    const position = (countsByParent.get(parentIndex) ?? 0) + 1;
    countsByParent.set(parentIndex, position);
    positions.set(index, position);
  }

  return positions;
}

function nearestCapturedParentIndex(
  parentIndex: number,
  capturedIndices: Set<number>,
  rawParentIndices: number[] | undefined,
): number {
  let currentIndex = parentIndex;
  const seen = new Set<number>();

  while (currentIndex !== -1 && !seen.has(currentIndex)) {
    if (capturedIndices.has(currentIndex)) return currentIndex;

    seen.add(currentIndex);
    currentIndex = rawParentIndices?.[currentIndex] ?? -1;
  }

  return -1;
}

function requestSnapshot(cdp: CdpSnapshotTransport): Promise<CdpSnapshotResponse> {
  return cdp.send('DOMSnapshot.captureSnapshot', {
    computedStyles: [...COMPUTED_STYLES],
    includeDOMRects: true,
    includePaintOrder: true,
  });
}

export async function captureLayout(cdp: CdpSnapshotTransport): Promise<LayoutNode[]> {
  return decodeLayout(await requestSnapshot(cdp));
}

function decodeLayout(snapshot: CdpSnapshotResponse): LayoutNode[] {
  const document = snapshot.documents[0];
  if (!document) return [];

  const { nodes, layout } = document;
  const nthChildren = computeNthChildren(nodes);
  const result: LayoutNode[] = [];

  for (let layoutIndex = 0; layoutIndex < layout.nodeIndex.length; layoutIndex += 1) {
    const nodeIndex = layout.nodeIndex[layoutIndex];
    if (nodeIndex === undefined) continue;
    if (nodes.nodeType?.[nodeIndex] !== 1) continue;

    const bounds = layout.bounds[layoutIndex];
    if (!bounds) continue;

    const [x, y, width, height] = bounds;
    if (width === 0 || height === 0) continue;

    const styleValues = layout.styles[layoutIndex] ?? [];
    const styles = Object.fromEntries(
      COMPUTED_STYLES.map((name, styleIndex) => [
        name,
        snapshot.strings[styleValues[styleIndex] ?? -1] ?? '',
      ]),
    );

    const visibility = styles.visibility.toLowerCase();
    const display = styles.display.toLowerCase();
    const isVisible = display !== 'none' && visibility !== 'hidden' && visibility !== 'collapse';

    if (!isVisible) continue;

    const backendNodeId = nodes.backendNodeId?.[nodeIndex];

    result.push({
      index: nodeIndex,
      parentIndex: nodes.parentIndex?.[nodeIndex] ?? -1,
      ...(backendNodeId !== undefined ? { identity: `web:${backendNodeId}` } : {}),
      tagName: (snapshot.strings[nodes.nodeName?.[nodeIndex] ?? -1] ?? '').toUpperCase(),
      attributes: decodeAttributes(nodes.attributes?.[nodeIndex], snapshot.strings),
      rect: { x, y, width, height },
      styles,
      paintOrder: layout.paintOrders?.[layoutIndex] ?? 0,
      isVisible,
      nthChild: nthChildren.get(nodeIndex),
    });
  }

  const capturedIndices = new Set(result.map((node) => node.index));

  return result.map((node) => ({
    ...node,
    parentIndex: nearestCapturedParentIndex(node.parentIndex, capturedIndices, nodes.parentIndex),
  }));
}

export async function captureBrowserSurface(
  cdp: CdpSnapshotTransport,
  viewport: Viewport,
): Promise<SurfaceSnapshot<LayoutNode>> {
  const nodes = await captureLayout(cdp);

  return {
    platform: 'web',
    viewport,
    capabilities: ['geometry', 'computed-styles', 'paint-order', 'tree'],
    nodes,
  };
}

// This path covers the primary document only. Additional documents are explicitly counted.
export async function captureBrowserSurfaceForEvaluation(
  cdp: CdpSnapshotTransport,
  viewport: Viewport,
): Promise<{
  surface: SurfaceSnapshot<LayoutNode>;
  documentsObserved: number;
  documentsCaptured: 1;
}> {
  const snapshot = await requestSnapshot(cdp);
  const document = snapshot.documents[0];
  if (!document) {
    throw new Error('CDP snapshot contains no primary document');
  }

  const { nodes, layout } = document;
  const { nodeType, nodeName, parentIndex, attributes } = nodes;
  if (
    !nodeType?.length ||
    !nodeName ||
    !parentIndex ||
    !attributes ||
    nodeName.length !== nodeType.length ||
    parentIndex.length !== nodeType.length ||
    attributes.length !== nodeType.length
  ) {
    throw new Error('CDP snapshot contains an incomplete primary document tree');
  }
  const elementRows: number[] = [];
  for (let row = 0; row < layout.nodeIndex.length; row += 1) {
    const index = layout.nodeIndex[row];
    if (!Number.isInteger(index) || index < 0 || index >= nodeType.length) {
      throw new Error('CDP layout references an invalid node');
    }
    if (nodeType[index] !== 1) continue;
    const bounds = layout.bounds[row];
    const styles = layout.styles[row];
    if (
      typeof snapshot.strings[nodeName[index]] !== 'string' ||
      !bounds ||
      bounds.length !== 4 ||
      !Array.from(bounds).every(Number.isFinite) ||
      !styles ||
      styles.length !== COMPUTED_STYLES.length ||
      !Array.from(styles).every((value) => typeof snapshot.strings[value] === 'string')
    ) {
      throw new Error('CDP snapshot contains incomplete element geometry or styles');
    }
    elementRows.push(row);
  }

  const capabilities: SurfaceCapability[] = ['geometry', 'computed-styles', 'tree'];
  if (
    layout.paintOrders !== undefined &&
    elementRows.every((row) => Number.isFinite(layout.paintOrders?.[row]))
  ) {
    capabilities.push('paint-order');
  }

  return {
    surface: { platform: 'web', viewport, capabilities, nodes: decodeLayout(snapshot) },
    documentsObserved: snapshot.documents.length,
    documentsCaptured: 1,
  };
}

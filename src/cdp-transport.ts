// Narrow transport used by the existing CDP collector, not a generic browser provider.
export interface CdpSnapshotRequest {
  computedStyles: string[];
  includeDOMRects: boolean;
  includePaintOrder: boolean;
}

export interface CdpNodeTreeSnapshot {
  parentIndex?: number[];
  backendNodeId?: number[];
  nodeType?: number[];
  nodeName?: number[];
  attributes?: number[][];
}

export interface CdpSnapshotResponse {
  strings: string[];
  documents: Array<{
    nodes: CdpNodeTreeSnapshot;
    layout: {
      nodeIndex: number[];
      bounds: number[][];
      styles: number[][];
      paintOrders?: number[];
    };
  }>;
}

export interface CdpSnapshotTransport {
  send(
    method: 'DOMSnapshot.captureSnapshot',
    params: CdpSnapshotRequest,
  ): Promise<CdpSnapshotResponse>;
}

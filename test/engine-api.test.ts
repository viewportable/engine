import { describe, expect, it, vi } from 'vitest';
import {
  AgentEvidenceV5Schema,
  captureBrowserSurface,
  horizontalOverflowDetector,
  runDetector,
  type CdpSnapshotTransport,
} from '../src/engine.js';

describe('engine extraction boundary', () => {
  it('captures and analyzes an injected CDP snapshot without launching a browser', async () => {
    const send = vi.fn<CdpSnapshotTransport['send']>().mockImplementation(async (_, request) => ({
      strings: ['DIV', 'static', 'visible', 'block', 'none'],
      documents: [
        {
          nodes: {
            parentIndex: [-1],
            backendNodeId: [42],
            nodeType: [1],
            nodeName: [0],
            attributes: [[]],
          },
          layout: {
            nodeIndex: [0],
            bounds: [[0, 0, 500, 40]],
            styles: [
              request.computedStyles.map((style) => {
                if (style === 'position') return 1;
                if (style === 'display') return 3;
                if (style === 'transform') return 4;
                return 2;
              }),
            ],
            paintOrders: [1],
          },
        },
      ],
    }));
    const surface = await captureBrowserSurface({ send }, { width: 390, height: 900 });
    expect(send).toHaveBeenCalledWith(
      'DOMSnapshot.captureSnapshot',
      expect.objectContaining({ includeDOMRects: true, includePaintOrder: true }),
    );
    expect(surface.nodes[0]).toMatchObject({
      identity: 'web:42',
      rect: { x: 0, y: 0, width: 500, height: 40 },
      nthChild: 1,
    });
    await expect(runDetector(horizontalOverflowDetector, surface)).resolves.toEqual([
      expect.objectContaining({ nodeIndex: 0, overflowPx: 110 }),
    ]);
  });

  it('exports the existing strict canonical schema, not an alternate contract', () => {
    expect(AgentEvidenceV5Schema.safeParse({ schemaVersion: 'unknown' }).success).toBe(false);
  });
});

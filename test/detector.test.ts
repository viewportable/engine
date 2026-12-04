import { describe, expect, it, vi } from 'vitest';
import {
  collectRequiredCapabilities,
  evaluateDetector,
  finalizeDetectorEvaluation,
  runDetector,
  type Detector,
} from '../src/detector.js';
import type { SurfaceNode, SurfaceSnapshot } from '../src/surface.js';

const node: SurfaceNode = {
  index: 1,
  parentIndex: -1,
  rect: { x: 0, y: 0, width: 100, height: 40 },
  isVisible: true,
};

const geometrySurface: SurfaceSnapshot = {
  platform: 'web',
  viewport: { width: 390, height: 900 },
  capabilities: ['geometry'],
  nodes: [node],
};

describe('detector contract', () => {
  it('collects required capabilities once in declaration order', () => {
    expect(
      collectRequiredCapabilities([
        { requires: ['geometry', 'tree'] },
        { requires: ['geometry', 'paint-order'] },
      ]),
    ).toEqual(['geometry', 'tree', 'paint-order']);
  });

  it('runs a detector when its capabilities are available', async () => {
    const detector: Detector<number> = {
      id: 'node-count',
      requires: ['geometry'],
      detect: ({ surface }) => [surface.nodes.length],
    };

    await expect(runDetector(detector, geometrySurface)).resolves.toEqual([1]);
  });

  it('fails before detector execution when a capability is unavailable', async () => {
    const detector: Detector<number> = {
      id: 'pixel-check',
      requires: ['pixels'],
      detect: () => [1],
    };

    await expect(runDetector(detector, geometrySurface)).rejects.toThrow(
      'Detector "pixel-check" requires unavailable capabilities: pixels',
    );
  });
});

describe('V6 detector evaluation adapter', () => {
  it('records missing capabilities without executing the detector', async () => {
    const detect = vi.fn<Detector<number>['detect']>(() => [1]);
    const result = await evaluateDetector(
      { id: 'pixel-check', requires: ['pixels'], detect },
      geometrySurface,
    );
    expect(detect).not.toHaveBeenCalled();
    expect(finalizeDetectorEvaluation(result, [])).toMatchObject({
      status: 'not_evaluated',
      required: true,
      reason: { code: 'missing_capability', missingCapabilities: ['pixels'] },
    });
    expect(() => finalizeDetectorEvaluation(result, ['invalid'])).toThrow(
      'Unavailable detector cannot claim evaluated findings',
    );
  });

  it('retains raw evidence until canonical issue processing completes', async () => {
    const result = await evaluateDetector(
      { id: 'node-count', requires: ['geometry'], detect: () => [1] },
      geometrySurface,
    );
    expect(result).toMatchObject({ status: 'evaluated', findings: [1] });
    expect(finalizeDetectorEvaluation(result, ['issue-1'])).toMatchObject({
      status: 'found',
      findingIds: ['issue-1'],
    });
    expect(finalizeDetectorEvaluation(result, [])).toMatchObject({ status: 'clean' });
  });

  it('distinguishes a detector exception from an unavailable capability', async () => {
    const result = await evaluateDetector(
      {
        id: 'broken',
        requires: ['geometry'],
        detect: () => {
          throw new Error('Detector failed');
        },
      },
      geometrySurface,
      false,
    );
    expect(finalizeDetectorEvaluation(result, [])).toMatchObject({
      status: 'not_evaluated',
      required: false,
      reason: { code: 'infrastructure_failure', message: 'Detector failed' },
    });
  });
});

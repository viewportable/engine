import type { StructuralFinding } from './compare/findings.js';
import type { StructuralDiff } from './compare/structural-diff.js';
import { EvaluationPlan } from './evaluation-plan.js';
import type { SurfaceCapability } from './surface.js';

export const COMPARE_CHECKS = ['overlap', 'protrusion', 'reparenting', 'disappearance'] as const;

export function assertCompleteStructuralCapture(
  capabilities: readonly SurfaceCapability[],
  documentsObserved: number,
  nodeCount: number,
): void {
  if (documentsObserved !== 1 || nodeCount === 0) {
    throw new Error('Structural comparison requires one nonempty captured document');
  }
  const required: SurfaceCapability[] = ['geometry', 'computed-styles', 'tree'];
  const missing = required.filter((capability) => !capabilities.includes(capability));
  if (missing.length > 0) {
    throw new Error('Structural comparison lacks required capabilities: ' + missing.join(', '));
  }
}

// Findings span sampled ranges, so regression checks use comparison scope.
export class ComparisonEvaluation {
  private readonly plan = new EvaluationPlan(
    COMPARE_CHECKS.map((check) => ({ check, scope: { kind: 'comparison' } })),
  );
  private readonly widths: number[];
  private readonly height: number;

  constructor(widths: readonly number[], height: number) {
    if (
      widths.length === 0 ||
      new Set(widths).size !== widths.length ||
      widths.some((width) => !Number.isInteger(width) || width <= 0) ||
      !Number.isInteger(height) ||
      height <= 0
    ) {
      throw new Error('Invalid comparison viewport matrix');
    }
    this.widths = [...widths];
    this.height = height;
  }

  recordCompleted(viewports: readonly StructuralDiff[], findings: readonly StructuralFinding[]) {
    const observed = new Set(viewports.map((item) => item.viewport.width));
    if (
      observed.size !== viewports.length ||
      observed.size !== this.widths.length ||
      this.widths.some((width) => !observed.has(width)) ||
      viewports.some((item) => item.viewport.height !== this.height)
    ) {
      throw new Error('Comparison requires the complete planned viewport matrix');
    }
    const introduced = findings.filter((item) => item.direction === 'introduced');
    if (
      introduced.some(
        (item) =>
          !COMPARE_CHECKS.some((check) => check === item.type) ||
          item.sampledRange.widths.length === 0 ||
          item.sampledRange.widths.some((width) => !observed.has(width)),
      )
    ) {
      throw new Error('Unexpected introduced finding or sampled width');
    }
    for (const check of COMPARE_CHECKS) {
      const findingIds = [
        ...new Set(introduced.filter((item) => item.type === check).map((item) => item.id)),
      ];
      const request = { check, scope: { kind: 'comparison' } as const, required: true };
      this.plan.record(
        findingIds.length > 0
          ? { ...request, status: 'found', findingIds }
          : { ...request, status: 'clean' },
      );
    }
  }

  finish() {
    return this.plan.finish();
  }
}

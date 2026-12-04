import type { StructuralFinding } from './compare/findings.js';
import type { StructuralDiff } from './compare/structural-diff.js';
import { EvaluationPlan } from './evaluation-plan.js';
import type { SurfaceCapability } from './surface.js';
import type { UnavailableReason } from './scan-evaluation.js';

export const COMPARE_CHECKS = ['overlap', 'protrusion', 'reparenting', 'disappearance'] as const;

export class StructuralCaptureUnavailableError extends Error {
  constructor(readonly reason: UnavailableReason) {
    super(reason.message);
  }
}

export function assertCompleteStructuralCapture(
  capabilities: readonly SurfaceCapability[],
  documentsObserved: number,
  nodeCount: number,
): void {
  if (documentsObserved !== 1 || nodeCount === 0) {
    throw new StructuralCaptureUnavailableError({
      code: 'partial_capture',
      message: 'Structural comparison requires one nonempty captured document',
    });
  }
  const required: SurfaceCapability[] = ['geometry', 'computed-styles', 'tree'];
  const missing = required.filter((capability) => !capabilities.includes(capability));
  if (missing.length > 0) {
    throw new StructuralCaptureUnavailableError({
      code: 'missing_capability',
      message: 'Structural comparison lacks required capabilities: ' + missing.join(', '),
      missingCapabilities: missing,
    });
  }
}

// Each sampled width has independent coverage, even when findings span ranges.
export class ComparisonEvaluation {
  private readonly plan: EvaluationPlan;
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
    this.plan = new EvaluationPlan(
      widths.flatMap((width) =>
        COMPARE_CHECKS.map((check) => ({ check, scope: { kind: 'viewport', width, height } })),
      ),
    );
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
    this.recordObserved(viewports, findings);
  }

  recordObserved(viewports: readonly StructuralDiff[], findings: readonly StructuralFinding[]) {
    const observed = new Set(viewports.map((item) => item.viewport.width));
    if (
      observed.size !== viewports.length ||
      viewports.some(
        (item) =>
          !this.widths.includes(item.viewport.width) || item.viewport.height !== this.height,
      )
    ) {
      throw new Error('Unexpected observed comparison viewport');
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
    for (const width of observed) {
      for (const check of COMPARE_CHECKS) {
        const findingIds = [
          ...new Set(
            introduced
              .filter((item) => item.type === check && item.sampledRange.widths.includes(width))
              .map((item) => item.id),
          ),
        ];
        const request = {
          check,
          scope: { kind: 'viewport' as const, width, height: this.height },
          required: true,
        };
        this.plan.record(
          findingIds.length > 0
            ? { ...request, status: 'found', findingIds }
            : { ...request, status: 'clean' },
        );
      }
    }
  }

  recordUnavailable(width: number, reason: UnavailableReason): void {
    for (const check of COMPARE_CHECKS) {
      this.plan.record({
        check,
        scope: { kind: 'viewport', width, height: this.height },
        required: true,
        status: 'not_evaluated',
        reason,
      });
    }
  }

  finish() {
    return this.plan.finish();
  }
}

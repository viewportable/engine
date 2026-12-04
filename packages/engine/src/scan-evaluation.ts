import {
  resolveEvaluationOutcome,
  type EvaluationCheckV6,
  type EvaluationCoverageV6,
} from './contracts/agent-evidence-v6.js';
import { collectRequiredCapabilities } from './detector.js';
import { fixedElementCollisionDetector } from './detect/fixed-collision.js';
import { fixedContentOcclusionDetector } from './detect/fixed-occlusion.js';
import { horizontalOverflowDetector } from './detect/overflow.js';
import type { SurfaceCapability } from './surface.js';
import { EvaluationPlan, type EvaluationRequest } from './evaluation-plan.js';
import type { Issue, ViewportResult } from './types.js';

export const SCAN_VIEWPORT_CHECKS = [
  'horizontal-overflow',
  'fixed-element-collision',
  'fixed-content-occlusion',
] as const;

export type ScanViewportCheck = (typeof SCAN_VIEWPORT_CHECKS)[number];
type ViewportCheck = ScanViewportCheck;
export type UnavailableReason = Extract<EvaluationCheckV6, { status: 'not_evaluated' }>['reason'];

export function unavailableScanChecks(
  capabilities: readonly SurfaceCapability[],
  documentsObserved: number,
): Map<ScanViewportCheck, UnavailableReason> {
  const unavailable = new Map<ScanViewportCheck, UnavailableReason>();
  const detectors = [
    horizontalOverflowDetector,
    fixedElementCollisionDetector,
    fixedContentOcclusionDetector,
  ] as const;
  for (const [index, check] of SCAN_VIEWPORT_CHECKS.entries()) {
    if (documentsObserved !== 1) {
      unavailable.set(check, {
        code: 'partial_capture',
        message: 'Complete-only scan requires exactly one captured document',
      });
      continue;
    }
    const missing = detectors[index].requires.filter(
      (capability) => !capabilities.includes(capability),
    );
    if (missing.length > 0) {
      unavailable.set(check, {
        code: 'missing_capability',
        message: 'Scan lacks required capabilities: ' + missing.join(', '),
        missingCapabilities: missing,
      });
    }
  }
  return unavailable;
}

function viewportRequest(check: ViewportCheck, width: number, height: number): EvaluationRequest {
  return { check, scope: { kind: 'viewport', width, height } };
}

function recordActiveIssues(
  plan: EvaluationPlan,
  request: EvaluationRequest,
  issues: readonly Issue[],
): void {
  const findingIds = [...new Set(issues.map((issue) => issue.id))];
  const identity = { ...request, required: request.required ?? true };
  plan.record(
    findingIds.length > 0
      ? { ...identity, status: 'found', findingIds }
      : { ...identity, status: 'clean' },
  );
}

// Explicitly report completion only after detector execution and issue suppression.
export class ScanEvaluation {
  private readonly widths: number[];
  private readonly plan: EvaluationPlan;
  private readonly height: number;
  private readonly wrappingRequested: boolean;

  constructor(widths: readonly number[], height: number) {
    this.widths = [...widths];
    this.height = height;
    this.wrappingRequested = widths.length > 1;
    const requests: EvaluationRequest[] = widths.flatMap((width) =>
      SCAN_VIEWPORT_CHECKS.map((check) => viewportRequest(check, width, height)),
    );
    if (this.wrappingRequested) {
      requests.push({ check: 'wrapping', scope: { kind: 'comparison' } });
    }
    this.plan = new EvaluationPlan(requests);
  }

  recordViewportCheck(check: ViewportCheck, viewport: ViewportResult): void {
    const request = viewportRequest(check, viewport.width, viewport.height);
    recordActiveIssues(
      this.plan,
      request,
      viewport.issues.filter((issue) => issue.type === check),
    );
  }

  recordUnavailableViewportCheck(
    check: ViewportCheck,
    width: number,
    reason: UnavailableReason,
  ): void {
    this.plan.record({
      ...viewportRequest(check, width, this.height),
      required: true,
      status: 'not_evaluated',
      reason,
    });
  }

  recordWrapping(viewports: readonly ViewportResult[]): void {
    if (!this.wrappingRequested) {
      throw new Error('Wrapping was not requested for a single viewport');
    }
    const actual = new Set(viewports.map((viewport) => viewport.width));
    if (
      actual.size !== viewports.length ||
      actual.size !== this.widths.length ||
      this.widths.some((width) => !actual.has(width)) ||
      viewports.some((viewport) => viewport.height !== this.height)
    ) {
      throw new Error('Wrapping requires the complete planned viewport set');
    }
    recordActiveIssues(
      this.plan,
      { check: 'wrapping', scope: { kind: 'comparison' } },
      viewports.flatMap((viewport) => viewport.issues.filter((issue) => issue.type === 'wrapping')),
    );
  }

  recordUnavailableWrapping(reason: UnavailableReason): void {
    this.plan.record({
      check: 'wrapping',
      scope: { kind: 'comparison' },
      required: true,
      status: 'not_evaluated',
      reason,
    });
  }

  finish() {
    return this.plan.finish();
  }
}

export function assertLegacyScanCapture(
  capabilities: readonly SurfaceCapability[],
  documentsObserved: number,
): void {
  if (documentsObserved !== 1) {
    throw new Error('Complete-only scan requires exactly one captured document');
  }
  const required = collectRequiredCapabilities([
    horizontalOverflowDetector,
    fixedElementCollisionDetector,
    fixedContentOcclusionDetector,
  ]);
  const missing = required.filter((capability) => !capabilities.includes(capability));
  if (missing.length > 0) {
    throw new Error('Complete-only scan lacks required capabilities: ' + missing.join(', '));
  }
}

export function assertCompleteLegacyScanCoverage(coverage: EvaluationCoverageV6): void {
  const outcome = resolveEvaluationOutcome(coverage);
  if (!coverage.complete || outcome.exitCode === 2 || outcome.exitCode === 3) {
    throw new Error('Complete-only V5 scan cannot report incomplete evaluation');
  }
}

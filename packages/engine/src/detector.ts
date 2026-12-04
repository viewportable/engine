import type { EvaluationCheckV6 } from './contracts/agent-evidence-v6.js';
import type { SurfaceCapability, SurfaceNode, SurfaceSnapshot } from './surface.js';

export interface DetectorContext<TNode extends SurfaceNode = SurfaceNode> {
  surface: SurfaceSnapshot<TNode>;
}

export interface Detector<TFinding, TNode extends SurfaceNode = SurfaceNode> {
  id: string;
  requires: readonly SurfaceCapability[];
  detect(context: DetectorContext<TNode>): TFinding[] | Promise<TFinding[]>;
}

export function collectRequiredCapabilities(
  detectors: ReadonlyArray<{ requires: readonly SurfaceCapability[] }>,
): SurfaceCapability[] {
  const capabilities = new Set<SurfaceCapability>();

  for (const detector of detectors) {
    for (const capability of detector.requires) {
      capabilities.add(capability);
    }
  }

  return [...capabilities];
}

export async function runDetector<TFinding, TNode extends SurfaceNode>(
  detector: Detector<TFinding, TNode>,
  surface: SurfaceSnapshot<TNode>,
): Promise<TFinding[]> {
  const available = new Set(surface.capabilities);
  const missing = detector.requires.filter((capability) => !available.has(capability));

  if (missing.length > 0) {
    throw new Error(
      `Detector "${detector.id}" requires unavailable capabilities: ${missing.join(', ')}`,
    );
  }

  return detector.detect({ surface });
}

// Raw findings receive canonical IDs only after enrichment and suppression.
type UnavailableCheck = Extract<EvaluationCheckV6, { status: 'not_evaluated' }>;
type EvaluationIdentity = Pick<EvaluationCheckV6, 'check' | 'scope' | 'required'>;

export type DetectorEvaluation<TFinding> =
  | (EvaluationIdentity & { status: 'evaluated'; findings: TFinding[] })
  | (UnavailableCheck & { findings: [] });

export async function evaluateDetector<TFinding, TNode extends SurfaceNode>(
  detector: Detector<TFinding, TNode>,
  surface: SurfaceSnapshot<TNode>,
  required = true,
): Promise<DetectorEvaluation<TFinding>> {
  const identity: EvaluationIdentity = {
    check: detector.id,
    scope: { kind: 'viewport', width: surface.viewport.width, height: surface.viewport.height },
    required,
  };
  const available = new Set(surface.capabilities);
  const missing = [
    ...new Set(detector.requires.filter((capability) => !available.has(capability))),
  ];
  if (missing.length > 0) {
    return {
      ...identity,
      status: 'not_evaluated',
      findings: [],
      reason: {
        code: 'missing_capability',
        message: 'Detector requires unavailable capabilities: ' + missing.join(', '),
        missingCapabilities: missing,
      },
    };
  }

  try {
    return { ...identity, status: 'evaluated', findings: await runDetector(detector, surface) };
  } catch (error) {
    return {
      ...identity,
      status: 'not_evaluated',
      findings: [],
      reason: {
        code: 'infrastructure_failure',
        message:
          error instanceof Error && error.message ? error.message : 'Detector execution failed',
      },
    };
  }
}

// Call only after all findings have been processed by the canonical issue pipeline.
export function finalizeDetectorEvaluation<TFinding>(
  evaluation: DetectorEvaluation<TFinding>,
  findingIds: string[],
): EvaluationCheckV6 {
  const { check, scope, required } = evaluation;
  if (evaluation.status === 'not_evaluated') {
    if (findingIds.length > 0) {
      throw new Error('Unavailable detector cannot claim evaluated findings');
    }
    return { check, scope, required, status: 'not_evaluated', reason: evaluation.reason };
  }
  if (findingIds.length > 0) {
    if (evaluation.findings.length === 0) {
      throw new Error('Detector returned no raw findings');
    }
    return { check, scope, required, status: 'found', findingIds };
  }
  return { check, scope, required, status: 'clean' };
}

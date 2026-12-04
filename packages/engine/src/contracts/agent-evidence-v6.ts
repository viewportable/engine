import * as z from 'zod/v4';
import { AgentEvidenceV5Schema } from './agent-evidence-v5.js';

export const AGENT_EVIDENCE_SCHEMA_VERSION_V6 = 'viewportable.agent-evidence.v6' as const;

const count = z.number().int().nonnegative();
const dimension = z.number().int().positive();
const scope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('viewport'), width: dimension, height: dimension }).strict(),
  z.object({ kind: z.literal('comparison') }).strict(),
  z.object({ kind: z.literal('route') }).strict(),
]);
const capability = z.enum([
  'geometry',
  'computed-styles',
  'paint-order',
  'tree',
  'text-ranges',
  'aria',
  'screenshot',
  'pixels',
]);
const unavailableReason = z.discriminatedUnion('code', [
  z
    .object({
      code: z.literal('missing_capability'),
      message: z.string().min(1),
      missingCapabilities: z.array(capability).min(1),
    })
    .strict(),
  z
    .object({
      code: z.literal('unsupported_scope'),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      code: z.literal('partial_capture'),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      code: z.literal('infrastructure_failure'),
      message: z.string().min(1),
    })
    .strict(),
]);
export const RequestedCheckV6Schema = z
  .object({
    check: z.string().min(1),
    scope,
    required: z.boolean(),
  })
  .strict();

export const EvaluationCheckV6Schema = z.discriminatedUnion('status', [
  RequestedCheckV6Schema.extend({ status: z.literal('clean') }),
  RequestedCheckV6Schema.extend({
    status: z.literal('found'),
    findingIds: z.array(z.string().min(1)).min(1),
  }),
  RequestedCheckV6Schema.extend({ status: z.literal('not_evaluated'), reason: unavailableReason }),
]);

export type RequestedCheckV6 = z.infer<typeof RequestedCheckV6Schema>;

export type EvaluationCheckV6 = z.infer<typeof EvaluationCheckV6Schema>;

export function evaluationCheckKey(item: RequestedCheckV6): string {
  const scope = item.scope;
  return JSON.stringify([
    item.check,
    scope.kind,
    scope.kind === 'viewport' ? scope.width : null,
    scope.kind === 'viewport' ? scope.height : null,
  ]);
}

export const EvaluationCoverageV6Schema = z
  .object({
    requested: count,
    evaluated: count,
    notEvaluated: count,
    complete: z.boolean(),
    checks: z.array(EvaluationCheckV6Schema).min(1),
  })
  .strict()
  .superRefine((coverage, context) => {
    const missing = coverage.checks.filter((item) => item.status === 'not_evaluated').length;
    const keys = coverage.checks.map(evaluationCheckKey);
    if (
      new Set(keys).size !== keys.length ||
      coverage.requested !== coverage.checks.length ||
      coverage.notEvaluated !== missing ||
      coverage.evaluated !== coverage.requested - missing ||
      coverage.complete !== (missing === 0)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Inconsistent evaluation coverage or duplicate check scope',
      });
    }
  });

export type EvaluationCoverageV6 = z.infer<typeof EvaluationCoverageV6Schema>;

export function summarizeEvaluationCoverage(checks: EvaluationCheckV6[]): EvaluationCoverageV6 {
  const notEvaluated = checks.filter((item) => item.status === 'not_evaluated').length;
  return EvaluationCoverageV6Schema.parse({
    requested: checks.length,
    evaluated: checks.length - notEvaluated,
    notEvaluated,
    complete: notEvaluated === 0,
    checks,
  });
}

function evaluationOutcome(valid: EvaluationCoverageV6, infrastructureFailure: boolean) {
  if (
    infrastructureFailure ||
    valid.checks.some(
      (item) => item.status === 'not_evaluated' && item.reason.code === 'infrastructure_failure',
    )
  ) {
    return { exitCode: 2, outcome: 'infra_failure' } as const;
  }
  if (valid.checks.some((item) => item.required && item.status === 'not_evaluated')) {
    return { exitCode: 3, outcome: 'required_evaluation_unavailable' } as const;
  }
  if (valid.checks.some((item) => item.status === 'found')) {
    return { exitCode: 1, outcome: 'findings' } as const;
  }
  return { exitCode: 0, outcome: valid.complete ? 'clean' : 'partial' } as const;
}

export function resolveEvaluationOutcome(
  coverage: EvaluationCoverageV6,
  infrastructureFailure = false,
) {
  return evaluationOutcome(EvaluationCoverageV6Schema.parse(coverage), infrastructureFailure);
}

export const AgentEvidenceV6Schema = AgentEvidenceV5Schema.extend({
  schemaVersion: z.literal(AGENT_EVIDENCE_SCHEMA_VERSION_V6),
  outcome: z.enum([
    'clean',
    'partial',
    'findings',
    'infra_failure',
    'required_evaluation_unavailable',
  ]),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  coverage: EvaluationCoverageV6Schema,
  evidence: AgentEvidenceV5Schema.shape.evidence.extend({
    format: z.enum([
      'results.v1',
      'structural-diff.v1',
      'results.partial.v1',
      'structural-diff.partial.v1',
    ]),
  }),
})
  .strict()
  .superRefine((value, context) => {
    const expected = evaluationOutcome(value.coverage, value.outcome === 'infra_failure');
    const referenced = new Set(
      value.coverage.checks.flatMap((item) => (item.status === 'found' ? item.findingIds : [])),
    );
    const actual = new Set(value.findings.map((finding) => finding.id));
    const requiresError = expected.exitCode === 2 || expected.exitCode === 3;
    if (
      (value.evidence.format === 'results.partial.v1' &&
        (value.mode !== 'scan' || expected.outcome === 'clean')) ||
      (value.evidence.format === 'structural-diff.partial.v1' &&
        (value.mode !== 'compare' || expected.outcome === 'clean')) ||
      value.exitCode !== expected.exitCode ||
      value.outcome !== expected.outcome ||
      requiresError !== (value.error !== null) ||
      value.summary.findingCount !== value.findings.length ||
      actual.size !== referenced.size ||
      [...actual].some((id) => !referenced.has(id))
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Inconsistent V6 outcome, finding evidence or coverage',
      });
    }
  });

export type AgentEvidenceV6 = z.infer<typeof AgentEvidenceV6Schema>;

export function agentEvidenceV6JsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(AgentEvidenceV6Schema) as Record<string, unknown>;
}

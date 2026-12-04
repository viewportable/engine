import * as z from 'zod/v4';
import { AgentEvidenceV6Schema, type AgentEvidenceV6 } from './agent-evidence-v6.js';
import { normalizeProjectRoute } from '../project-route.js';

export const PROJECT_SCAN_EVIDENCE_VERSION_V6 = 'viewportable.project-agent-evidence.v2' as const;
export const PROJECT_COMPARE_EVIDENCE_VERSION_V6 =
  'viewportable.project-compare-evidence.v2' as const;

const count = z.number().int().nonnegative();
const route = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      return !value.includes('\\') && normalizeProjectRoute(value) === value;
    } catch {
      return false;
    }
  }, 'Expected a normalized origin-relative route');
const requestedRoute = z
  .object({
    route,
    url: z.string().url(),
  })
  .strict();
const routeEvidence = requestedRoute.extend({ evidence: AgentEvidenceV6Schema }).strict();
const summary = z
  .object({
    routesRequested: count,
    completeRoutes: count,
    cleanRoutes: count,
    partialRoutes: count,
    findingRoutes: count,
    infraFailureRoutes: count,
    requiredUnavailableRoutes: count,
    viewportsChecked: count,
    findingCount: count,
    durationMs: z.number().nonnegative(),
  })
  .strict();
const coverage = z
  .object({
    requested: count,
    evaluated: count,
    notEvaluated: count,
    complete: z.boolean(),
  })
  .strict();

export function aggregateProjectEvaluation(routes: readonly AgentEvidenceV6[], durationMs: number) {
  const results = z.array(AgentEvidenceV6Schema).min(1).parse(routes);
  z.number().nonnegative().parse(durationMs);
  const countOutcome = (outcome: AgentEvidenceV6['outcome']) =>
    results.filter((result) => result.outcome === outcome).length;
  const requested = results.reduce((sum, result) => sum + result.coverage.requested, 0);
  const evaluated = results.reduce((sum, result) => sum + result.coverage.evaluated, 0);
  const notEvaluated = requested - evaluated;
  const complete = results.length > 0 && notEvaluated === 0;
  const infraFailureRoutes = countOutcome('infra_failure');
  const requiredUnavailableRoutes = countOutcome('required_evaluation_unavailable');
  const findingRoutes = countOutcome('findings');
  const partialRoutes = countOutcome('partial');
  const outcome =
    infraFailureRoutes > 0
      ? ({ exitCode: 2, outcome: 'infra_failure' } as const)
      : requiredUnavailableRoutes > 0
        ? ({ exitCode: 3, outcome: 'required_evaluation_unavailable' } as const)
        : findingRoutes > 0
          ? ({ exitCode: 1, outcome: 'findings' } as const)
          : partialRoutes > 0
            ? ({ exitCode: 0, outcome: 'partial' } as const)
            : ({ exitCode: 0, outcome: 'clean' } as const);

  return {
    ...outcome,
    summary: {
      routesRequested: results.length,
      completeRoutes: results.filter((result) => result.coverage.complete).length,
      cleanRoutes: countOutcome('clean'),
      partialRoutes,
      findingRoutes,
      infraFailureRoutes,
      requiredUnavailableRoutes,
      viewportsChecked: results.reduce((sum, result) => sum + result.summary.viewportsChecked, 0),
      findingCount: results.reduce((sum, result) => sum + result.summary.findingCount, 0),
      durationMs,
    },
    coverage: { requested, evaluated, notEvaluated, complete },
  };
}

const common = z.object({
  outcome: AgentEvidenceV6Schema.shape.outcome,
  exitCode: AgentEvidenceV6Schema.shape.exitCode,
  requestedRoutes: z.array(requestedRoute).min(1),
  routes: z.array(routeEvidence).min(1),
  summary,
  coverage,
  error: z.string().min(1).nullable(),
});

export const ProjectEvidenceV6Schema = z
  .discriminatedUnion('mode', [
    common
      .extend({
        schemaVersion: z.literal(PROJECT_SCAN_EVIDENCE_VERSION_V6),
        mode: z.literal('project-scan'),
        evidence: z
          .object({
            reportPath: z.string().min(1),
            format: z.literal('project-results.v1'),
          })
          .strict(),
      })
      .strict(),
    common
      .extend({
        schemaVersion: z.literal(PROJECT_COMPARE_EVIDENCE_VERSION_V6),
        mode: z.literal('project-compare'),
        baselineMode: z.literal('stored'),
        evidence: z
          .object({
            reportPath: z.string().min(1),
            format: z.literal('project-compare-results.v1'),
          })
          .strict(),
      })
      .strict(),
  ])
  .superRefine((value, context) => {
    const requested = new Map(value.requestedRoutes.map((item) => [item.route, item.url]));
    const actual = new Set(value.routes.map((item) => item.route));
    const mode = value.mode === 'project-scan' ? 'scan' : 'compare';
    if (
      requested.size !== value.requestedRoutes.length ||
      actual.size !== value.routes.length ||
      requested.size !== actual.size ||
      value.routes.some(
        (item) => requested.get(item.route) !== item.url || item.evidence.mode !== mode,
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Project route coverage does not match request',
      });
      return;
    }
    // Nested validation must not throw from safeParse when a child is invalid.
    const parsed = z
      .array(AgentEvidenceV6Schema)
      .safeParse(value.routes.map((item) => item.evidence));
    if (!parsed.success) return;
    const expected = aggregateProjectEvaluation(parsed.data, value.summary.durationMs);
    const equalCounts = <T extends object>(actual: T, expected: T) =>
      Object.keys(expected).every((key) => actual[key as keyof T] === expected[key as keyof T]);
    if (
      value.exitCode !== expected.exitCode ||
      value.outcome !== expected.outcome ||
      !equalCounts(value.summary, expected.summary) ||
      !equalCounts(value.coverage, expected.coverage) ||
      (expected.exitCode === 2 || expected.exitCode === 3) !== (value.error !== null)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Inconsistent project evaluation outcome or totals',
      });
    }
  });

export type ProjectEvidenceV6 = z.infer<typeof ProjectEvidenceV6Schema>;

export function projectEvidenceV6JsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ProjectEvidenceV6Schema) as Record<string, unknown>;
}

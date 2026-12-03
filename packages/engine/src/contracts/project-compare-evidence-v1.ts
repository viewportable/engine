import * as z from 'zod/v4';
import { AgentEvidenceV5Schema } from './agent-evidence-v5.js';

export const PROJECT_COMPARE_EVIDENCE_VERSION = 'viewportable.project-compare-evidence.v1' as const;

const count = z.number().int().nonnegative();
export const ProjectCompareEvidenceV1Schema = z
  .object({
    schemaVersion: z.literal(PROJECT_COMPARE_EVIDENCE_VERSION),
    mode: z.literal('project-compare'),
    baselineMode: z.literal('stored'),
    outcome: z.enum(['clean', 'findings', 'infra_failure']),
    exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    summary: z
      .object({
        routesRequested: count,
        routesChecked: count,
        cleanRoutes: count,
        findingRoutes: count,
        infraFailureRoutes: count,
        viewportsChecked: count,
        findingCount: count,
        durationMs: z.number().nonnegative(),
      })
      .strict(),
    routes: z
      .array(
        z
          .object({
            route: z.string().min(1),
            url: z.string().url(),
            evidence: AgentEvidenceV5Schema,
          })
          .strict(),
      )
      .min(1),
    evidence: z
      .object({
        reportPath: z.string().min(1),
        format: z.literal('project-compare-results.v1'),
      })
      .strict(),
    error: z.string().min(1).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    const routes = value.routes.map((route) => route.evidence);
    const clean = routes.filter((route) => route.exitCode === 0).length;
    const findings = routes.filter((route) => route.exitCode === 1).length;
    const failed = routes.filter((route) => route.exitCode === 2).length;
    const expected = failed > 0 ? 2 : findings > 0 ? 1 : 0;
    const summary = value.summary;
    if (
      new Set(value.routes.map((route) => route.route)).size !== routes.length ||
      routes.some((route) => route.mode !== 'compare') ||
      summary.routesRequested !== routes.length ||
      summary.routesChecked !== clean + findings ||
      summary.cleanRoutes !== clean ||
      summary.findingRoutes !== findings ||
      summary.infraFailureRoutes !== failed ||
      summary.viewportsChecked !==
        routes.reduce((sum, route) => sum + route.summary.viewportsChecked, 0) ||
      summary.findingCount !== routes.reduce((sum, route) => sum + route.summary.findingCount, 0) ||
      value.exitCode !== expected ||
      value.outcome !==
        (expected === 2 ? 'infra_failure' : expected === 1 ? 'findings' : 'clean') ||
      (expected === 2 ? value.error === null : value.error !== null)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Inconsistent project comparison coverage or outcome',
      });
    }
  });

export type ProjectCompareEvidenceV1 = z.infer<typeof ProjectCompareEvidenceV1Schema>;

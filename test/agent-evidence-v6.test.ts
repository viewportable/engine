import { describe, expect, it } from 'vitest';
import {
  assertCompleteLegacyScanCoverage,
  assertLegacyScanCapture,
  buildCanonicalAgentEvidenceV6,
  EvaluationPlan,
  ScanEvaluation,
  SCAN_VIEWPORT_CHECKS,
} from '../src/engine.js';
import type { ViewportResult } from '../src/types.js';
import { AgentEvidenceV5Schema } from '../src/contracts/agent-evidence-v5.js';
import { buildCanonicalAgentEvidenceV5 } from '../src/contracts/build-agent-evidence-v5.js';
import {
  AGENT_EVIDENCE_SCHEMA_VERSION_V6,
  AgentEvidenceV6Schema,
  agentEvidenceV6JsonSchema,
  resolveEvaluationOutcome,
  summarizeEvaluationCoverage,
  type EvaluationCheckV6,
} from '../src/contracts/agent-evidence-v6.js';

import {
  aggregateProjectEvaluation,
  PROJECT_SCAN_EVIDENCE_VERSION_V6,
  PROJECT_COMPARE_EVIDENCE_VERSION_V6,
  ProjectEvidenceV6Schema,
} from '../src/contracts/project-evidence-v6.js';

const clean: EvaluationCheckV6 = {
  check: 'horizontal-overflow',
  scope: { kind: 'viewport', width: 390, height: 900 },
  required: true,
  status: 'clean',
};
const missing: EvaluationCheckV6 = {
  check: 'fixed-content-occlusion',
  scope: { kind: 'viewport', width: 390, height: 900 },
  required: true,
  status: 'not_evaluated',
  reason: {
    code: 'missing_capability',
    message: 'Paint order is unavailable',
    missingCapabilities: ['paint-order'],
  },
};
const found: EvaluationCheckV6 = {
  ...clean,
  status: 'found',
  findingIds: ['issue-1'],
};

const v5 = buildCanonicalAgentEvidenceV5({
  mode: 'scan',
  exitCode: 1,
  outcome: 'findings',
  reportPath: 'results.json',
  stderr: '',
  report: {
    summary: { viewportsChecked: 1, durationMs: 12 },
    viewports: [
      {
        width: 390,
        status: 'fail',
        issues: [
          {
            id: 'issue-1',
            type: 'horizontal-overflow',
            selector: '#subject',
            tagName: 'DIV',
          },
        ],
      },
    ],
  },
});

function payload(checks: EvaluationCheckV6[], infrastructureFailure = false) {
  const coverage = summarizeEvaluationCoverage(checks);
  const outcome = resolveEvaluationOutcome(coverage, infrastructureFailure);
  const findings = checks.some((item) => item.status === 'found') ? v5.findings : [];
  return {
    ...v5,
    ...outcome,
    schemaVersion: AGENT_EVIDENCE_SCHEMA_VERSION_V6,
    coverage,
    findings,
    summary: { ...v5.summary, findingCount: findings.length },
    error: outcome.exitCode === 2 || outcome.exitCode === 3 ? 'Evaluation unavailable' : null,
  };
}

describe('Canonical Agent Evidence V6 foundation', () => {
  it('distinguishes complete clean and explicitly permitted partial evaluation', () => {
    expect(AgentEvidenceV6Schema.parse(payload([clean]))).toMatchObject({
      exitCode: 0,
      outcome: 'clean',
      coverage: { requested: 1, evaluated: 1, notEvaluated: 0, complete: true },
    });
    expect(
      AgentEvidenceV6Schema.parse(payload([clean, { ...missing, required: false }])),
    ).toMatchObject({
      exitCode: 0,
      outcome: 'partial',
      coverage: { requested: 2, evaluated: 1, notEvaluated: 1, complete: false },
    });
  });

  it('retains findings and repair evidence when optional or required coverage is missing', () => {
    const optional = AgentEvidenceV6Schema.parse(payload([found, { ...missing, required: false }]));
    expect(optional).toMatchObject({ exitCode: 1, outcome: 'findings' });
    const required = AgentEvidenceV6Schema.parse(payload([found, missing]));
    expect(required).toMatchObject({ exitCode: 3, outcome: 'required_evaluation_unavailable' });
    expect(required.findings).toEqual(v5.findings);
    expect(required.coverage.complete).toBe(false);
  });

  it('preserves infrastructure failure precedence and the legacy exit code', () => {
    expect(AgentEvidenceV6Schema.parse(payload([found, missing], true))).toMatchObject({
      exitCode: 2,
      outcome: 'infra_failure',
      findings: v5.findings,
    });
    expect(
      resolveEvaluationOutcome(
        summarizeEvaluationCoverage([
          {
            ...missing,
            required: false,
            reason: { code: 'infrastructure_failure', message: 'Debugger disconnected' },
          },
        ]),
      ),
    ).toEqual({ exitCode: 2, outcome: 'infra_failure' });
  });

  it('rejects false clean, missing finding evidence and inconsistent coverage', () => {
    const valid = payload([found, missing]);
    expect(
      AgentEvidenceV6Schema.safeParse({ ...valid, exitCode: 0, outcome: 'clean' }).success,
    ).toBe(false);
    expect(AgentEvidenceV6Schema.safeParse({ ...valid, findings: [] }).success).toBe(false);
    expect(
      AgentEvidenceV6Schema.safeParse({
        ...valid,
        coverage: { ...valid.coverage, notEvaluated: 0 },
      }).success,
    ).toBe(false);
    expect(() => summarizeEvaluationCoverage([clean, clean])).toThrow('duplicate check scope');
    expect(() => summarizeEvaluationCoverage([])).toThrow('Too small');
  });

  it('preserves V5 and rejects unrecognized versions and exit codes', () => {
    const valid = payload([found]);
    expect(AgentEvidenceV5Schema.safeParse(v5).success).toBe(true);
    expect(AgentEvidenceV5Schema.safeParse(valid).success).toBe(false);
    expect(AgentEvidenceV6Schema.safeParse(v5).success).toBe(false);
    expect(AgentEvidenceV6Schema.safeParse({ ...valid, schemaVersion: 'unknown' }).success).toBe(
      false,
    );
    expect(AgentEvidenceV6Schema.safeParse({ ...valid, exitCode: 4 }).success).toBe(false);
    expect(agentEvidenceV6JsonSchema()).toMatchObject({
      additionalProperties: false,
      properties: { schemaVersion: { const: AGENT_EVIDENCE_SCHEMA_VERSION_V6 } },
    });
  });
});

function projectPayload(results: ReturnType<typeof payload>[]) {
  const requestedRoutes = results.map((_, index) => ({
    route: '/route-' + index,
    url: 'https://example.test/route-' + index,
  }));
  const aggregate = aggregateProjectEvaluation(results, 42);
  return {
    ...aggregate,
    schemaVersion: PROJECT_SCAN_EVIDENCE_VERSION_V6,
    mode: 'project-scan',
    requestedRoutes,
    routes: requestedRoutes.map((item, index) => ({ ...item, evidence: results[index] })),
    evidence: { reportPath: 'project.json', format: 'project-results.v1' },
    error: aggregate.exitCode === 2 || aggregate.exitCode === 3 ? 'Project incomplete' : null,
  };
}

describe('Project V6 evaluation coverage', () => {
  it('aggregates mixed routes without discarding findings', () => {
    const valid = projectPayload([payload([found]), payload([missing]), payload([clean])]);
    expect(ProjectEvidenceV6Schema.parse(valid)).toMatchObject({
      exitCode: 3,
      outcome: 'required_evaluation_unavailable',
      summary: { routesRequested: 3, findingCount: 1, requiredUnavailableRoutes: 1 },
      coverage: { requested: 3, evaluated: 2, notEvaluated: 1, complete: false },
    });
    expect(valid.routes[0]?.evidence.findings).toEqual(v5.findings);
    const failed = projectPayload([payload([found]), payload([missing]), payload([missing], true)]);
    expect(ProjectEvidenceV6Schema.parse(failed).exitCode).toBe(2);
  });

  it('distinguishes optional partial from complete clean across routes', () => {
    const optional = payload([{ ...missing, required: false }]);
    expect(
      ProjectEvidenceV6Schema.parse(projectPayload([payload([clean]), optional])),
    ).toMatchObject({
      exitCode: 0,
      outcome: 'partial',
    });
    expect(
      ProjectEvidenceV6Schema.parse(projectPayload([payload([found]), optional])).exitCode,
    ).toBe(1);
    expect(ProjectEvidenceV6Schema.parse(projectPayload([payload([clean])])).outcome).toBe('clean');
  });

  it('rejects omitted, duplicated or unexpected routes and false totals', () => {
    const valid = projectPayload([payload([clean]), payload([missing])]);
    expect(
      ProjectEvidenceV6Schema.safeParse({ ...valid, routes: valid.routes.slice(0, 1) }).success,
    ).toBe(false);
    expect(
      ProjectEvidenceV6Schema.safeParse({ ...valid, routes: [valid.routes[0], valid.routes[0]] })
        .success,
    ).toBe(false);
    expect(
      ProjectEvidenceV6Schema.safeParse({
        ...valid,
        routes: [valid.routes[0], { ...valid.routes[1], route: '/unexpected' }],
      }).success,
    ).toBe(false);
    expect(
      ProjectEvidenceV6Schema.safeParse({
        ...valid,
        coverage: { ...valid.coverage, complete: true },
      }).success,
    ).toBe(false);
    expect(
      ProjectEvidenceV6Schema.safeParse({ ...valid, exitCode: 0, outcome: 'clean' }).success,
    ).toBe(false);
    expect(() => aggregateProjectEvaluation([], 0)).toThrow('Too small');
  });

  it('keeps project scan and stored project comparison modes distinct', () => {
    const valid = projectPayload([payload([clean])]);
    const compare = {
      ...valid,
      schemaVersion: PROJECT_COMPARE_EVIDENCE_VERSION_V6,
      mode: 'project-compare',
      baselineMode: 'stored',
      evidence: { reportPath: 'compare.json', format: 'project-compare-results.v1' },
      routes: valid.routes.map((item) => ({
        ...item,
        evidence: {
          ...item.evidence,
          mode: 'compare',
          evidence: { reportPath: 'diff.json', format: 'structural-diff.v1' },
        },
      })),
    };
    expect(ProjectEvidenceV6Schema.safeParse(compare).success).toBe(true);
    expect(ProjectEvidenceV6Schema.safeParse({ ...compare, routes: valid.routes }).success).toBe(
      false,
    );
    expect(
      ProjectEvidenceV6Schema.safeParse({
        ...valid,
        routes: [{ ...valid.routes[0], evidence: v5 }],
      }).success,
    ).toBe(false);
  });
});

describe('V6 evaluation plan', () => {
  it('defaults requests to required and preserves findings when work is missing', () => {
    const plan = new EvaluationPlan([
      { check: clean.check, scope: clean.scope },
      { check: missing.check, scope: missing.scope },
    ]);
    plan.record(found);
    const coverage = plan.finish();
    expect(coverage).toMatchObject({
      requested: 2,
      evaluated: 1,
      notEvaluated: 1,
      complete: false,
      checks: [
        found,
        {
          check: missing.check,
          required: true,
          status: 'not_evaluated',
          reason: { code: 'infrastructure_failure' },
        },
      ],
    });
    expect(resolveEvaluationOutcome(coverage).exitCode).toBe(2);
  });

  it('distinguishes explicitly optional unavailable work from missing results', () => {
    const plan = new EvaluationPlan([
      { check: clean.check, scope: clean.scope },
      { check: missing.check, scope: missing.scope, required: false },
    ]);
    plan.record(clean);
    plan.record({ ...missing, required: false });
    expect(resolveEvaluationOutcome(plan.finish())).toEqual({
      exitCode: 0,
      outcome: 'partial',
    });
  });

  it('rejects duplicated, unexpected and weakened evaluations', () => {
    const request = { check: clean.check, scope: clean.scope };
    expect(() => new EvaluationPlan([request, request])).toThrow('Duplicate requested');
    expect(() => new EvaluationPlan([])).toThrow('Too small');
    const plan = new EvaluationPlan([request]);
    expect(() => plan.record(missing)).toThrow('Unexpected evaluation result');
    expect(() => plan.record({ ...clean, required: false })).toThrow('changed required policy');
    plan.record(clean);
    expect(() => plan.record(clean)).toThrow('Duplicate evaluation result');
    expect(resolveEvaluationOutcome(plan.finish())).toEqual({ exitCode: 0, outcome: 'clean' });
  });

  it('keeps an independent copy of the original request and reported evidence', () => {
    const request = { check: found.check, scope: { ...found.scope } };
    const plan = new EvaluationPlan([request]);
    const ids = ['issue-1'];
    plan.record({ ...found, findingIds: ids });
    request.check = 'changed';
    ids.push('injected');
    expect(plan.finish().checks).toEqual([found]);
  });
});

describe('Scan evaluation reconciliation', () => {
  const viewport = (width: number): ViewportResult => ({
    width,
    height: 900,
    status: 'pass',
    issues: [],
    suppressedIssues: [],
  });

  it('requires explicit completion for each detector and cross-width wrapping', () => {
    const scan = new ScanEvaluation([390, 768], 900);
    for (const check of SCAN_VIEWPORT_CHECKS) {
      scan.recordViewportCheck(check, viewport(390));
      scan.recordViewportCheck(check, viewport(768));
    }
    expect(scan.finish()).toMatchObject({ requested: 7, evaluated: 6, complete: false });
    expect(() => scan.recordWrapping([viewport(390)])).toThrow('complete planned viewport set');
    scan.recordWrapping([viewport(390), viewport(768)]);
    expect(resolveEvaluationOutcome(scan.finish())).toEqual({ exitCode: 0, outcome: 'clean' });
  });

  it('keeps unavailable paint order distinct from successfully evaluated checks', () => {
    const scan = new ScanEvaluation([390], 900);
    scan.recordViewportCheck('horizontal-overflow', viewport(390));
    scan.recordViewportCheck('fixed-element-collision', viewport(390));
    scan.recordUnavailableViewportCheck('fixed-content-occlusion', 390, {
      code: 'missing_capability',
      message: 'Paint order unavailable',
      missingCapabilities: ['paint-order'],
    });
    expect(resolveEvaluationOutcome(scan.finish())).toEqual({
      exitCode: 3,
      outcome: 'required_evaluation_unavailable',
    });
  });

  it('builds canonical V6 without converting unavailable required work to V5 clean', () => {
    const scan = new ScanEvaluation([390], 900);
    for (const check of SCAN_VIEWPORT_CHECKS) {
      if (check === 'fixed-content-occlusion') {
        scan.recordUnavailableViewportCheck(check, 390, {
          code: 'missing_capability',
          message: 'Paint order unavailable',
          missingCapabilities: ['paint-order'],
        });
      } else {
        scan.recordViewportCheck(check, viewport(390));
      }
    }
    const result = buildCanonicalAgentEvidenceV6(
      {
        mode: 'scan',
        exitCode: 0,
        outcome: 'clean',
        reportPath: 'results.json',
        stderr: '',
        report: { summary: { viewportsChecked: 1 }, viewports: [viewport(390)] },
      },
      scan.finish(),
    );
    expect(result).toMatchObject({
      exitCode: 3,
      outcome: 'required_evaluation_unavailable',
      coverage: { requested: 3, evaluated: 2, notEvaluated: 1 },
    });
    expect(AgentEvidenceV5Schema.safeParse(result).success).toBe(false);
  });
});

describe('Complete-only legacy scan release guard', () => {
  it('rejects missing paint order and additional uncaptured documents', () => {
    const capabilities = ['geometry', 'computed-styles', 'tree'] as const;
    expect(() => assertLegacyScanCapture(capabilities, 1)).toThrow('paint-order');
    expect(() => assertLegacyScanCapture([...capabilities, 'paint-order'], 2)).toThrow(
      'exactly one captured document',
    );
    expect(() => assertLegacyScanCapture([...capabilities, 'paint-order'], 1)).not.toThrow();
  });

  it('rejects incomplete coverage regardless of required policy', () => {
    expect(() =>
      assertCompleteLegacyScanCoverage(summarizeEvaluationCoverage([clean])),
    ).not.toThrow();
    expect(() =>
      assertCompleteLegacyScanCoverage(summarizeEvaluationCoverage([found])),
    ).not.toThrow();
    expect(() => assertCompleteLegacyScanCoverage(summarizeEvaluationCoverage([missing]))).toThrow(
      'incomplete evaluation',
    );
    expect(() =>
      assertCompleteLegacyScanCoverage(
        summarizeEvaluationCoverage([{ ...missing, required: false }]),
      ),
    ).toThrow('incomplete evaluation');
  });
});

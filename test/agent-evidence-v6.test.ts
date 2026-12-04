import { describe, expect, it } from 'vitest';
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

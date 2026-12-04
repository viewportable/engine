import type { EngineMcpRun } from '../execution.js';
import { buildCanonicalAgentEvidenceV5 } from './build-agent-evidence-v5.js';
import {
  AGENT_EVIDENCE_SCHEMA_VERSION_V6,
  AgentEvidenceV6Schema,
  resolveEvaluationOutcome,
  type AgentEvidenceV6,
  type EvaluationCoverageV6,
} from './agent-evidence-v6.js';

// Reuse canonical finding enrichment, never the legacy execution outcome.
export function buildCanonicalAgentEvidenceV6(
  run: EngineMcpRun,
  coverage: EvaluationCoverageV6,
): AgentEvidenceV6 {
  if (![0, 1, 2].includes(run.exitCode)) {
    throw new Error('Unknown legacy execution exit code');
  }
  const legacy = buildCanonicalAgentEvidenceV5(run);
  const outcome = resolveEvaluationOutcome(coverage, run.exitCode === 2);
  return AgentEvidenceV6Schema.parse({
    ...legacy,
    ...outcome,
    schemaVersion: AGENT_EVIDENCE_SCHEMA_VERSION_V6,
    coverage,
    error:
      outcome.exitCode === 2 || outcome.exitCode === 3
        ? run.stderr || 'Requested evaluation did not complete'
        : null,
  });
}

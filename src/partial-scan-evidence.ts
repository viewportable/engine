import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AgentEvidenceV6Schema,
  EvaluationCoverageV6Schema,
  type EvaluationCoverageV6,
} from './contracts/agent-evidence-v6.js';
import { buildCanonicalAgentEvidenceV6 } from './engine.js';
import { resultsSchema } from './schema.js';
import type { EngineResults } from './types.js';

export const PARTIAL_SCAN_FILENAME = 'results.partial.json';
export const PARTIAL_SCAN_VERSION = 'viewportable.results.partial.v1' as const;

export async function persistPartialScanEvidence(
  outBase: string,
  completed: EngineResults,
  coverage: EvaluationCoverageV6,
  error: string,
  infrastructureFailure = true,
) {
  if (!error.trim()) throw new Error('Partial scan requires an execution error');
  const validCoverage = EvaluationCoverageV6Schema.parse(coverage);
  // Only completed viewport evidence is trusted; interrupted boundary work is omitted.
  const viewports = completed.viewports;
  const failed = viewports.filter((viewport) => viewport.issues.length > 0).length;
  const validated = resultsSchema.parse({
    ...completed,
    viewports: viewports.map((viewport) => ({
      ...viewport,
      status: viewport.issues.length > 0 ? 'fail' : 'pass',
    })),
    boundaries: [],
    rootCauses: completed.rootCauses.map((root) => ({ ...root, boundaries: [] })),
    summary: {
      ...completed.summary,
      viewportsChecked: viewports.length,
      passed: viewports.length - failed,
      failed,
      totalIssues: viewports.reduce((sum, viewport) => sum + viewport.issues.length, 0),
      suppressedIssues: viewports.reduce(
        (sum, viewport) => sum + viewport.suppressedIssues.length,
        0,
      ),
      rootCauseGroups: completed.rootCauses.length,
    },
  });
  const { version: _version, ...observed } = validated;
  const report = {
    ...observed,
    schemaVersion: PARTIAL_SCAN_VERSION,
    coverage: validCoverage,
    error,
  };

  await mkdir(outBase, { recursive: true });
  const directory = await mkdtemp(path.join(outBase, 'partial-scan-'));
  const reportPath = path.join(directory, PARTIAL_SCAN_FILENAME);
  const evidence = AgentEvidenceV6Schema.parse({
    ...buildCanonicalAgentEvidenceV6(
      {
        mode: 'scan',
        exitCode: infrastructureFailure ? 2 : failed > 0 ? 1 : 0,
        outcome: infrastructureFailure ? 'infra_failure' : failed > 0 ? 'findings' : 'clean',
        reportPath,
        report,
        stderr: error,
      },
      validCoverage,
    ),
    evidence: { reportPath, format: 'results.partial.v1' },
  });
  const evidencePath = path.join(directory, 'agent-evidence.json');
  // No canonical evidence is published until the underlying report has been written.
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  return { directory, reportPath, evidencePath, report, evidence };
}

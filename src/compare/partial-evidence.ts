import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AgentEvidenceV6Schema } from '../contracts/agent-evidence-v6.js';
import {
  aggregateStructuralChangeRanges,
  buildCanonicalAgentEvidenceV6,
  buildStructuralFindings,
  ComparisonEvaluation,
  type UnavailableReason,
} from '../engine.js';
import type { StructuralDiff } from './structural-diff.js';

export async function persistPartialComparisonEvidence({
  outBase,
  baseline,
  candidateUrl,
  widths,
  height,
  completed,
  durationMs,
  error,
  unavailable = new Map(),
  infrastructureFailure = true,
}: {
  outBase: string;
  baseline: { mode: 'live' | 'stored'; reference: string };
  candidateUrl: string;
  widths: readonly number[];
  height: number;
  completed: readonly StructuralDiff[];
  durationMs: number;
  error: string;
  unavailable?: ReadonlyMap<number, UnavailableReason>;
  infrastructureFailure?: boolean;
}) {
  if (!error.trim()) throw new Error('Partial comparison requires an execution error');
  const viewports = [...completed].sort((a, b) => a.viewport.width - b.viewport.width);
  // Do not join observations across a missing width or claim interrupted exact boundaries.
  const ranges = viewports.flatMap((item) => aggregateStructuralChangeRanges([item]));
  const findings = buildStructuralFindings(ranges);
  const evaluation = new ComparisonEvaluation(widths, height);
  evaluation.recordObserved(viewports, findings);
  for (const [width, reason] of unavailable) {
    evaluation.recordUnavailable(width, reason);
  }
  const coverage = evaluation.finish();
  const report = {
    schemaVersion: 'viewportable.structural-diff.partial.v1',
    baseline,
    candidateUrl,
    timestamp: new Date().toISOString(),
    summary: {
      viewportsChecked: viewports.length,
      introducedRanges: ranges.filter((range) => range.direction === 'introduced').length,
      resolvedRanges: ranges.filter((range) => range.direction === 'resolved').length,
      durationMs,
    },
    viewports,
    ranges,
    findings,
    coverage,
    error,
  };
  await mkdir(outBase, { recursive: true });
  const directory = await mkdtemp(path.join(outBase, 'partial-compare-'));
  const reportPath = path.join(directory, 'structural-diff.partial.json');
  const evidence = AgentEvidenceV6Schema.parse({
    ...buildCanonicalAgentEvidenceV6(
      {
        mode: 'compare',
        exitCode: infrastructureFailure ? 2 : report.summary.introducedRanges > 0 ? 1 : 0,
        outcome: infrastructureFailure
          ? 'infra_failure'
          : report.summary.introducedRanges > 0
            ? 'findings'
            : 'clean',
        reportPath,
        report,
        stderr: error,
      },
      coverage,
    ),
    evidence: { reportPath, format: 'structural-diff.partial.v1' },
  });
  const evidencePath = path.join(directory, 'agent-evidence.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  return { directory, reportPath, evidencePath, report, evidence };
}

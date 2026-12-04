import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  PROJECT_COMPARE_EVIDENCE_VERSION,
  ProjectCompareEvidenceV1Schema,
} from '@viewportable/engine/contracts/project-compare-evidence-v1';
import { buildCanonicalAgentEvidenceV5 } from '../contracts/build-agent-evidence-v5.js';
import { writeStructuralCompareReport } from './report.js';
import { PROJECT_BASELINE_FILENAME, runProjectStoredCompare } from './stored-baseline.js';
import { persistPartialComparisonEvidence } from './partial-evidence.js';
import { ComparisonEvaluation } from '../engine.js';
import { writeNegotiatedAgentEvidence } from '../contracts/write-agent-evidence.js';
import { createProjectOutputV6, writeProjectEvidenceV6 } from '../project-evidence-v6.js';
import type { AgentEvidenceV6 } from '../contracts/agent-evidence-v6.js';
import type { StructuralCompareRunOptions } from './run.js';

export const PROJECT_COMPARE_RESULTS_FILENAME = 'project-compare-results.json';

export async function compareStoredProject(
  directory: string,
  baseUrl: string,
  routes: string[],
  options: StructuralCompareRunOptions,
  outDir: string,
) {
  const startedAt = Date.now();
  const results = await runProjectStoredCompare(directory, baseUrl, routes, options);
  const routesRoot = path.join(outDir, 'routes');
  await mkdir(routesRoot, { recursive: true });
  const routesDirectory = await mkdtemp(path.join(routesRoot, 'compare-'));
  const entries = [];
  for (const [index, result] of results.entries()) {
    const routeOut = path.join(routesDirectory, String(index + 1).padStart(3, '0'));
    const reportPath = path.join(routeOut, 'structural-diff.json');
    const exitCode = result.report ? (result.report.summary.introducedChanges > 0 ? 1 : 0) : 2;
    if (result.report) await writeStructuralCompareReport(routeOut, result.report);
    const evidence = buildCanonicalAgentEvidenceV5({
      mode: 'compare',
      exitCode,
      outcome: exitCode === 2 ? 'infra_failure' : exitCode === 1 ? 'findings' : 'clean',
      reportPath,
      report: result.report as unknown as Record<string, unknown> | null,
      stderr: result.error ?? '',
    });
    await mkdir(routeOut, { recursive: true });
    await writeFile(
      path.join(routeOut, 'agent-evidence.json'),
      JSON.stringify(evidence, null, 2) + '\n',
    );
    entries.push({ route: result.route, url: result.url, evidence });
  }
  const cleanRoutes = entries.filter((entry) => entry.evidence.exitCode === 0).length;
  const findingRoutes = entries.filter((entry) => entry.evidence.exitCode === 1).length;
  const infraFailureRoutes = entries.filter((entry) => entry.evidence.exitCode === 2).length;
  const exitCode = infraFailureRoutes > 0 ? 2 : findingRoutes > 0 ? 1 : 0;
  const summary = {
    routesRequested: routes.length,
    routesChecked: cleanRoutes + findingRoutes,
    cleanRoutes,
    findingRoutes,
    infraFailureRoutes,
    viewportsChecked: entries.reduce(
      (sum, entry) => sum + entry.evidence.summary.viewportsChecked,
      0,
    ),
    findingCount: entries.reduce((sum, entry) => sum + entry.evidence.summary.findingCount, 0),
    durationMs: Date.now() - startedAt,
  };
  const reportPath = path.join(outDir, PROJECT_COMPARE_RESULTS_FILENAME);
  const agentEvidence = ProjectCompareEvidenceV1Schema.parse({
    schemaVersion: PROJECT_COMPARE_EVIDENCE_VERSION,
    mode: 'project-compare',
    baselineMode: 'stored',
    outcome: exitCode === 2 ? 'infra_failure' : exitCode === 1 ? 'findings' : 'clean',
    exitCode,
    summary,
    routes: entries,
    evidence: { reportPath, format: 'project-compare-results.v1' },
    error: infraFailureRoutes > 0 ? infraFailureRoutes + ' route(s) failed to compare' : null,
  });
  const report = {
    version: 1,
    mode: 'project-compare',
    baselineMode: 'stored',
    baseUrl,
    routesDirectory,
    timestamp: new Date().toISOString(),
    summary,
    routes: entries.map((entry) => ({
      route: entry.route,
      url: entry.url,
      exitCode: entry.evidence.exitCode,
      outcome: entry.evidence.outcome,
      reportPath: entry.evidence.exitCode === 2 ? null : entry.evidence.evidence.reportPath,
      summary: entry.evidence.summary,
      error: entry.evidence.error,
    })),
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  await writeFile(
    path.join(outDir, 'agent-evidence.json'),
    JSON.stringify(agentEvidence, null, 2) + '\n',
  );
  return { report, exitCode };
}

export async function compareStoredProjectV6(
  directory: string,
  baseUrl: string,
  routes: string[],
  options: StructuralCompareRunOptions,
  outDir: string,
) {
  const startedAt = Date.now();
  const results = await runProjectStoredCompare(directory, baseUrl, routes, options, true);
  const projectOut = await createProjectOutputV6(outDir);
  const entries: Array<{ route: string; url: string; evidence: AgentEvidenceV6 }> = [];
  for (const [index, result] of results.entries()) {
    const routeOut = path.join(projectOut, 'routes', String(index + 1).padStart(3, '0'));
    await mkdir(routeOut, { recursive: true });
    let evidence: AgentEvidenceV6;
    if (result.report) {
      const report = result.report;
      const evaluation = new ComparisonEvaluation(options.widths, options.height);
      evaluation.recordCompleted(report.viewports, report.findings);
      const reportPath = await writeStructuralCompareReport(routeOut, report);
      const exitCode = report.summary.introducedChanges > 0 ? 1 : 0;
      const written = await writeNegotiatedAgentEvidence(
        routeOut,
        '6',
        {
          mode: 'compare',
          exitCode,
          outcome: exitCode === 1 ? 'findings' : 'clean',
          reportPath,
          report: report as unknown as Record<string, unknown>,
          stderr: '',
        },
        evaluation.finish(),
      );
      if (!written.evidence) throw new Error('Expected V6 comparison evidence');
      evidence = written.evidence;
    } else {
      const diagnostic = result.diagnostic;
      if (!diagnostic) throw new Error('Missing V6 project comparison diagnostic');
      const partial = await persistPartialComparisonEvidence({
        outBase: routeOut,
        baseline: { mode: 'stored', reference: path.join(directory, PROJECT_BASELINE_FILENAME) },
        candidateUrl: result.url,
        widths: options.widths,
        height: options.height,
        ...diagnostic,
        error: result.error ?? 'Comparison failed',
      });
      evidence = partial.evidence;
      await writeFile(
        path.join(routeOut, 'agent-evidence.json'),
        JSON.stringify(evidence, null, 2) + '\n',
        { flag: 'wx' },
      );
    }
    entries.push({ route: result.route, url: result.url, evidence });
  }
  return writeProjectEvidenceV6({
    mode: 'project-compare',
    outDir: projectOut,
    baseUrl,
    requestedRoutes: results.map(({ route, url }) => ({ route, url })),
    routes: entries,
    durationMs: Date.now() - startedAt,
  });
}

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentEvidenceV6 } from './contracts/agent-evidence-v6.js';
import {
  aggregateProjectEvaluation,
  PROJECT_COMPARE_EVIDENCE_VERSION_V6,
  PROJECT_SCAN_EVIDENCE_VERSION_V6,
  ProjectEvidenceV6Schema,
} from './contracts/project-evidence-v6.js';

export async function createProjectOutputV6(outBase: string) {
  await mkdir(outBase, { recursive: true });
  return mkdtemp(path.join(outBase, 'v6-project-'));
}

export async function writeProjectEvidenceV6({
  mode,
  outDir,
  baseUrl,
  requestedRoutes,
  routes,
  durationMs,
  context,
}: {
  mode: 'project-scan' | 'project-compare';
  outDir: string;
  baseUrl: string;
  requestedRoutes: Array<{ route: string; url: string }>;
  routes: Array<{ route: string; url: string; evidence: AgentEvidenceV6 }>;
  durationMs: number;
  context?: Record<string, unknown>;
}) {
  const aggregate = aggregateProjectEvaluation(
    routes.map((entry) => entry.evidence),
    durationMs,
  );
  const scan = mode === 'project-scan';
  const reportPath = path.join(
    outDir,
    scan ? 'project-results.json' : 'project-compare-results.json',
  );
  const evidencePath = path.join(outDir, 'agent-evidence.json');
  const evidence = ProjectEvidenceV6Schema.parse({
    ...aggregate,
    mode,
    ...(scan ? {} : { baselineMode: 'stored' }),
    schemaVersion: scan ? PROJECT_SCAN_EVIDENCE_VERSION_V6 : PROJECT_COMPARE_EVIDENCE_VERSION_V6,
    requestedRoutes,
    routes,
    evidence: { reportPath, format: scan ? 'project-results.v1' : 'project-compare-results.v1' },
    error:
      aggregate.exitCode === 2
        ? 'One or more routes failed due to infrastructure errors'
        : aggregate.exitCode === 3
          ? 'One or more routes have unavailable required evaluation'
          : null,
  });
  const report = {
    ...context,
    version: 1,
    mode,
    ...(scan ? {} : { baselineMode: 'stored' }),
    baseUrl,
    timestamp: new Date().toISOString(),
    ...aggregate,
    requestedRoutes,
    routes: routes.map(({ route, url, evidence }) => ({
      route,
      url,
      outcome: evidence.outcome,
      exitCode: evidence.exitCode,
      summary: evidence.summary,
      coverage: evidence.coverage,
      reportPath: evidence.evidence.reportPath,
      error: evidence.error,
    })),
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  return { evidence, evidencePath };
}

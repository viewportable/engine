import {
  ProjectCompareEvidenceV1Schema,
  type ProjectCompareEvidenceV1,
} from '@viewportable/engine/contracts/project-compare-evidence-v1';
import type { EngineMcpRun } from '@viewportable/engine/execution';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpDiagnostics } from './mcp-diagnostics.js';
import { AgentEvidenceV5Schema, type AgentEvidenceV5 } from './contracts/agent-evidence-v5.js';
import { buildCanonicalAgentEvidenceV5 } from './contracts/build-agent-evidence-v5.js';
import {
  ProjectAgentEvidenceV1Schema,
  type ProjectAgentEvidenceV1,
} from './contracts/project-agent-evidence-v1.js';

export interface EngineMcpOptions {
  widths?: number[];
  height?: number;
  waitMs?: number;
  timeoutMs?: number;
  boundary?: boolean;
  readySelector?: string;
  config?: string;
  baselineDir?: string;
  outBase?: string;
  changedFiles?: string[];
}

export type { EngineMcpRun } from '@viewportable/engine/execution';

export type CanonicalMcpResult =
  | AgentEvidenceV5
  | ProjectAgentEvidenceV1
  | ProjectCompareEvidenceV1;

function cliPath(): string {
  return fileURLToPath(new URL('./cli.mjs', import.meta.url));
}

function appendCommonArgs(args: string[], options: EngineMcpOptions): void {
  if (options.widths?.length) {
    args.push('--widths', options.widths.join(','));
  }
  if (options.height !== undefined) args.push('--height', String(options.height));
  if (options.waitMs !== undefined) args.push('--wait', String(options.waitMs));
  if (options.timeoutMs !== undefined) args.push('--timeout', String(options.timeoutMs));
  if (options.boundary === false) args.push('--no-boundary');
  if (options.readySelector) args.push('--ready-selector', options.readySelector);
  if (options.config) args.push('--config', options.config);
  if (options.baselineDir) args.push('--baseline-dir', options.baselineDir);
  for (const changedFile of options.changedFiles ?? []) {
    args.push('--changed-file', changedFile);
  }
}

export function buildEngineArgs({
  candidateUrl,
  baselineUrl,
  mode = baselineUrl ? 'compare' : 'scan',
  outDir,
  options,
}: {
  candidateUrl?: string;
  baselineUrl?: string;
  mode?: 'scan' | 'compare';
  outDir: string;
  options: EngineMcpOptions;
}): string[] {
  const args = [cliPath(), mode];
  if (candidateUrl) args.push(candidateUrl);
  args.push('--out', outDir);

  if (baselineUrl) args.push('--baseline-url', baselineUrl);
  appendCommonArgs(args, options);
  return args;
}

async function createOutDir(base: string, mode: 'scan' | 'compare'): Promise<string> {
  const absoluteBase = resolve(base);
  await mkdir(absoluteBase, { recursive: true });
  return mkdtemp(join(absoluteBase, `${mode}-`));
}

function outcome(exitCode: number): EngineMcpRun['outcome'] {
  if (exitCode === 0) return 'clean';
  if (exitCode === 1) return 'findings';
  return 'infra_failure';
}

export async function runEngineForMcp({
  candidateUrl,
  baselineUrl,
  mode = baselineUrl ? 'compare' : 'scan',
  options = {},
  spawnImpl = spawn,
}: {
  candidateUrl?: string;
  baselineUrl?: string;
  mode?: 'scan' | 'compare';
  options?: EngineMcpOptions;
  spawnImpl?: typeof spawn;
}): Promise<EngineMcpRun> {
  const outDir = await createOutDir(options.outBase ?? '.viewportable/mcp', mode);
  const defaultResultName = mode === 'compare' ? 'structural-diff.json' : 'results.json';
  const args = buildEngineArgs({ candidateUrl, baselineUrl, mode, outDir, options });

  const child = spawnImpl(process.execPath, args, {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NO_COLOR: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  const diagnostics = createMcpDiagnostics();
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    diagnostics.append(chunk);
  });

  const exitCode = await new Promise<number>((resolveExit) => {
    child.once('error', (error) => {
      diagnostics.append(`Cannot start scanner: ${error.message}`);
      resolveExit(2);
    });
    child.once('close', (code) => resolveExit(code ?? 2));
  });

  let reportPath = join(outDir, defaultResultName);
  const projectResultName =
    mode === 'scan' ? 'project-results.json' : 'project-compare-results.json';
  try {
    await readFile(join(outDir, projectResultName), 'utf8');
    reportPath = join(outDir, projectResultName);
  } catch {
    // Single-page operations keep their ordinary report path.
  }

  let report: Record<string, unknown> | null = null;
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8')) as Record<string, unknown>;
  } catch {
    report = null;
  }

  let agentEvidence: unknown;
  try {
    agentEvidence = JSON.parse(await readFile(join(outDir, 'agent-evidence.json'), 'utf8'));
  } catch {
    agentEvidence = undefined;
  }

  return {
    mode,
    exitCode,
    outcome: outcome(exitCode),
    reportPath,
    report,
    stderr: diagnostics.text(),
    agentEvidence,
  };
}

export function canonicalMcpResult(run: EngineMcpRun): CanonicalMcpResult {
  const projectCompare = ProjectCompareEvidenceV1Schema.safeParse(run.agentEvidence);
  if (
    projectCompare.success &&
    run.mode === 'compare' &&
    projectCompare.data.exitCode === run.exitCode &&
    run.report?.mode === 'project-compare'
  )
    return projectCompare.data;

  if (
    run.report?.mode === 'project-compare' ||
    (run.agentEvidence &&
      typeof run.agentEvidence === 'object' &&
      'mode' in run.agentEvidence &&
      run.agentEvidence.mode === 'project-compare')
  ) {
    return buildCanonicalAgentEvidenceV5({
      ...run,
      exitCode: 2,
      outcome: 'infra_failure',
      report: null,
      stderr: 'Missing or inconsistent project comparison evidence',
    });
  }

  const project = ProjectAgentEvidenceV1Schema.safeParse(run.agentEvidence);
  if (project.success) return project.data;

  const v5 = AgentEvidenceV5Schema.safeParse(run.agentEvidence);
  if (v5.success) return v5.data;

  return buildCanonicalAgentEvidenceV5(run);
}

export function mcpTextSummary(result: CanonicalMcpResult): string {
  const evidencePath = result.evidence.reportPath;

  if (result.mode === 'project-compare') {
    return (
      `Viewportable project compare: ${result.outcome}; ${result.summary.findingCount} introduced finding(s); ` +
      `${result.summary.routesChecked}/${result.summary.routesRequested} route(s) checked; ` +
      `${result.summary.viewportsChecked} viewport(s); evidence: ${evidencePath}`
    );
  }

  if (result.mode === 'project-scan') {
    return (
      `Viewportable project scan: ${result.outcome}; ${result.summary.findingCount} finding(s); ` +
      `${result.summary.routesChecked} route(s); ${result.summary.viewportsChecked} viewport(s); ` +
      `evidence: ${evidencePath}`
    );
  }

  if (result.mode === 'compare') {
    return (
      `Viewportable compare: ${result.outcome}; ${result.summary.findingCount} introduced finding(s); ` +
      `${result.summary.viewportsChecked} viewport(s); evidence: ${evidencePath}`
    );
  }

  return (
    `Viewportable scan: ${result.outcome}; ${result.summary.findingCount} current finding(s); ` +
    `${result.summary.viewportsChecked} viewport(s); evidence: ${evidencePath}`
  );
}

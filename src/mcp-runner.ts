import {
  ProjectCompareEvidenceV1Schema,
  type ProjectCompareEvidenceV1,
} from '@viewportable/engine/contracts/project-compare-evidence-v1';
import type { EngineMcpRun as LegacyEngineRun } from '@viewportable/engine/execution';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as z from 'zod/v4';
import { fileURLToPath } from 'node:url';
import { createMcpDiagnostics } from './mcp-diagnostics.js';
import { AgentEvidenceV5Schema, type AgentEvidenceV5 } from './contracts/agent-evidence-v5.js';
import { buildCanonicalAgentEvidenceV5 } from './contracts/build-agent-evidence-v5.js';
import {
  ProjectAgentEvidenceV1Schema,
  type ProjectAgentEvidenceV1,
} from './contracts/project-agent-evidence-v1.js';

import { AgentEvidenceV6Schema, type AgentEvidenceV6 } from './contracts/agent-evidence-v6.js';
import {
  ProjectEvidenceV6Schema,
  type ProjectEvidenceV6,
} from './contracts/project-evidence-v6.js';
import { parseEvidenceVersion, type EvidenceVersion } from './contracts/write-agent-evidence.js';

export interface EngineMcpOptions {
  evidenceVersion?: EvidenceVersion;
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

export type EngineMcpRun = LegacyEngineRun & { evidenceVersion?: EvidenceVersion };

export const McpExecutionErrorSchema = z
  .object({
    schemaVersion: z.literal('viewportable.mcp-execution-error.v1'),
    mode: z.enum(['scan', 'compare']),
    outcome: z.literal('infra_failure'),
    exitCode: z.literal(2),
    requestedEvidenceVersion: z.literal('6'),
    error: z.string().min(1),
    remediation: z.string().min(1),
  })
  .strict();

type McpExecutionError = z.infer<typeof McpExecutionErrorSchema>;

export type CanonicalMcpResult =
  | AgentEvidenceV5
  | ProjectAgentEvidenceV1
  | ProjectCompareEvidenceV1
  | AgentEvidenceV6
  | ProjectEvidenceV6
  | McpExecutionError;

function parseV6Evidence(value: unknown): AgentEvidenceV6 | ProjectEvidenceV6 {
  const single = AgentEvidenceV6Schema.safeParse(value);
  if (single.success) return single.data;
  return ProjectEvidenceV6Schema.parse(value);
}

function matchesV6Run(evidence: AgentEvidenceV6 | ProjectEvidenceV6, run: EngineMcpRun): boolean {
  return (
    (evidence.mode === run.mode || evidence.mode === 'project-' + run.mode) &&
    evidence.exitCode === run.exitCode &&
    evidence.evidence.reportPath === run.reportPath &&
    run.report !== null
  );
}

function unavailableV6Result(run: EngineMcpRun, error: string): McpExecutionError {
  return McpExecutionErrorSchema.parse({
    schemaVersion: 'viewportable.mcp-execution-error.v1',
    mode: run.mode,
    outcome: 'infra_failure',
    exitCode: 2,
    requestedEvidenceVersion: '6',
    error,
    remediation: 'Check scanner diagnostics, configuration and artifact storage before retrying.',
  });
}

async function containedFile(root: string, file: string): Promise<string> {
  const actual = await realpath(file);
  const fromRoot = relative(root, actual);
  if (!fromRoot || isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('..' + sep)) {
    throw new Error('Evidence path is outside the current MCP execution');
  }
  return actual;
}

async function readV6Artifacts(outDir: string, stdout: string) {
  const evidence = parseV6Evidence(JSON.parse(stdout));
  const root = await realpath(outDir);
  const reportPath = evidence.evidence.reportPath;
  const actualReport = await containedFile(root, reportPath);
  const actualEvidence = await containedFile(
    root,
    join(dirname(reportPath), 'agent-evidence.json'),
  );
  const disk = JSON.parse(await readFile(actualEvidence, 'utf8'));
  if (!isDeepStrictEqual(disk, evidence)) throw new Error('CLI and persisted V6 evidence differ');
  const report = JSON.parse(await readFile(actualReport, 'utf8')) as Record<string, unknown>;
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw new Error('Missing V6 execution report');
  }
  if ('routes' in evidence) {
    for (const route of evidence.routes) {
      const routeReport = route.evidence.evidence.reportPath;
      await containedFile(root, routeReport);
      const routeEvidence = await containedFile(
        root,
        join(dirname(routeReport), 'agent-evidence.json'),
      );
      if (!isDeepStrictEqual(JSON.parse(await readFile(routeEvidence, 'utf8')), route.evidence)) {
        throw new Error('Persisted V6 route evidence differs');
      }
    }
  }
  return { agentEvidence: evidence, reportPath, report };
}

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
  if (options.evidenceVersion !== undefined) {
    const version = parseEvidenceVersion(options.evidenceVersion);
    args.push('--evidence-version', version);
    if (version === '6') args.push('--json');
  }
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
    stdio: ['ignore', options.evidenceVersion === '6' ? 'pipe' : 'ignore', 'pipe'],
  });

  const diagnostics = createMcpDiagnostics();
  const canonicalOutput = createMcpDiagnostics(32 * 1024 * 1024);
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    canonicalOutput.append(chunk);
  });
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

  if (options.evidenceVersion === '6') {
    try {
      const artifacts = await readV6Artifacts(outDir, canonicalOutput.text());
      const execution: EngineMcpRun = {
        mode,
        exitCode,
        outcome: outcome(exitCode),
        stderr: diagnostics.text(),
        evidenceVersion: '6',
        ...artifacts,
      };
      if (!matchesV6Run(artifacts.agentEvidence, execution)) {
        throw new Error('V6 evidence does not match scanner mode or exit code');
      }
      return execution;
    } catch (error) {
      diagnostics.append('\nV6 evidence unavailable: ' + String(error));
      return {
        mode,
        exitCode: 2,
        outcome: 'infra_failure',
        evidenceVersion: '6',
        reportPath: join(outDir, defaultResultName),
        report: null,
        stderr: diagnostics.text(),
      };
    }
  }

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

export function canonicalMcpResult(
  run: EngineMcpRun,
  version: EvidenceVersion = run.evidenceVersion ?? '5',
): CanonicalMcpResult {
  if (version === '6') {
    try {
      const evidence = parseV6Evidence(run.agentEvidence);
      if (!matchesV6Run(evidence, run)) throw new Error('Inconsistent V6 execution evidence');
      return evidence;
    } catch {
      return unavailableV6Result(
        run,
        run.stderr || 'Missing or inconsistent V6 execution evidence',
      );
    }
  }
  if (
    ![0, 1, 2].includes(run.exitCode) ||
    (run.agentEvidence !== undefined &&
      !AgentEvidenceV5Schema.safeParse(run.agentEvidence).success &&
      !ProjectAgentEvidenceV1Schema.safeParse(run.agentEvidence).success &&
      !ProjectCompareEvidenceV1Schema.safeParse(run.agentEvidence).success)
  ) {
    return buildCanonicalAgentEvidenceV5({
      ...run,
      exitCode: 2,
      outcome: 'infra_failure',
      report: null,
      stderr: 'Unsupported or inconsistent legacy evidence version',
    });
  }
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
  if (project.success && run.mode === 'scan' && project.data.exitCode === run.exitCode) {
    return project.data;
  }

  const v5 = AgentEvidenceV5Schema.safeParse(run.agentEvidence);
  if (v5.success && v5.data.mode === run.mode && v5.data.exitCode === run.exitCode) {
    return v5.data;
  }
  if (run.agentEvidence !== undefined) {
    return buildCanonicalAgentEvidenceV5({
      ...run,
      exitCode: 2,
      outcome: 'infra_failure',
      report: null,
      stderr: 'Inconsistent legacy execution evidence',
    });
  }

  return buildCanonicalAgentEvidenceV5(run);
}

export function mcpTextSummary(result: CanonicalMcpResult): string {
  if (result.schemaVersion === 'viewportable.mcp-execution-error.v1') {
    return 'Viewportable ' + result.mode + ': ' + result.error + '; ' + result.remediation;
  }
  const evidencePath = result.evidence.reportPath;
  if ('coverage' in result) {
    const next =
      result.exitCode === 3
        ? '; inspect unavailable checks and supported capture scope'
        : result.exitCode === 2
          ? '; inspect infrastructure diagnostics before retrying'
          : '';
    return (
      'Viewportable ' +
      result.mode +
      ': ' +
      result.outcome +
      '; ' +
      result.summary.findingCount +
      ' finding(s); ' +
      result.coverage.evaluated +
      '/' +
      result.coverage.requested +
      ' checks evaluated; evidence: ' +
      evidencePath +
      next
    );
  }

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

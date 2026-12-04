import { describe, expect, it } from 'vitest';
import { createMcpDiagnostics } from '../src/mcp-diagnostics.js';
import { createViewportableMcpServer } from '../src/mcp-server.js';
import { buildCanonicalAgentEvidenceV6, ScanEvaluation } from '../src/engine.js';
import {
  buildEngineArgs,
  canonicalMcpResult,
  mcpTextSummary,
  type EngineMcpRun,
} from '../src/mcp-runner.js';

describe('Viewportable MCP runner', () => {
  it('bounds diagnostics across chunks and marks truncation', () => {
    const diagnostics = createMcpDiagnostics(8);
    diagnostics.append('error: ');
    diagnostics.append('123456789');
    diagnostics.append('ignored');
    expect(diagnostics.text()).toBe('error: 1\n[diagnostics truncated]');
  });

  it('preserves ordinary diagnostics without a truncation marker', () => {
    const diagnostics = createMcpDiagnostics();
    diagnostics.append('  setup failed\n');
    expect(diagnostics.text()).toBe('setup failed');
  });

  it('registers scan and compare tools with explicit schemas', () => {
    const server = createViewportableMcpServer();

    expect(server.toolInputSchemaJson('scan')).toMatchObject({
      type: 'object',
      properties: {
        url: { type: 'string' },
      },
      required: ['url'],
    });
    expect(server.toolInputSchemaJson('compare')).toMatchObject({
      type: 'object',
      properties: {
        baselineUrl: { type: 'string' },
        candidateUrl: { type: 'string' },
        baselineDir: { type: 'string' },
      },
    });
  });

  it('allows stored compare with a candidate URL from config', () => {
    const schema = createViewportableMcpServer().toolInputSchemaJson('compare');
    if (!schema) throw new Error('Missing compare tool input schema');
    expect(schema.required ?? []).not.toContain('baselineUrl');
    expect(schema.required ?? []).not.toContain('candidateUrl');
    const args = buildEngineArgs({
      mode: 'compare',
      outDir: '/tmp/evidence',
      options: { config: 'viewportable.config.json', baselineDir: 'approved' },
    });
    expect(args.slice(1)).toEqual([
      'compare',
      '--out',
      '/tmp/evidence',
      '--config',
      'viewportable.config.json',
      '--baseline-dir',
      'approved',
    ]);
  });

  it('builds scan CLI arguments from the MCP contract', () => {
    const args = buildEngineArgs({
      candidateUrl: 'http://127.0.0.1:3000',
      outDir: '/tmp/evidence',
      options: {
        widths: [320, 390, 768],
        height: 844,
        waitMs: 0,
        timeoutMs: 10_000,
        boundary: false,
        readySelector: '#app',
        config: 'viewportable.config.json',
        changedFiles: ['src/home/Hero.tsx', 'src/shared/theme.ts'],
      },
    });

    expect(args.slice(1)).toEqual([
      'scan',
      'http://127.0.0.1:3000',
      '--out',
      '/tmp/evidence',
      '--widths',
      '320,390,768',
      '--height',
      '844',
      '--wait',
      '0',
      '--timeout',
      '10000',
      '--no-boundary',
      '--ready-selector',
      '#app',
      '--config',
      'viewportable.config.json',
      '--changed-file',
      'src/home/Hero.tsx',
      '--changed-file',
      'src/shared/theme.ts',
    ]);
  });

  it('negotiates V6 explicitly and rejects unknown versions', () => {
    const args = buildEngineArgs({
      candidateUrl: 'http://127.0.0.1:3000',
      outDir: '/tmp/evidence',
      options: { evidenceVersion: '6' },
    });
    expect(args.slice(-3)).toEqual(['--evidence-version', '6', '--json']);
    expect(() =>
      buildEngineArgs({
        outDir: '/tmp/evidence',
        options: { evidenceVersion: '7' as '6' },
      }),
    ).toThrow('Unsupported evidence version');
  });

  it('retains required unavailable V6 evidence and rejects mismatched execution metadata', () => {
    const evaluation = new ScanEvaluation([390], 900);
    for (const check of [
      'horizontal-overflow',
      'fixed-element-collision',
      'fixed-content-occlusion',
    ] as const) {
      evaluation.recordUnavailableViewportCheck(check, 390, {
        code: 'partial_capture',
        message: 'Additional document',
      });
    }
    const run: EngineMcpRun = {
      mode: 'scan',
      exitCode: 0,
      outcome: 'clean',
      reportPath: '/tmp/evidence/results.partial.json',
      report: { summary: { viewportsChecked: 0 } },
      stderr: 'Required evaluation unavailable',
    };
    const evidence = buildCanonicalAgentEvidenceV6(run, evaluation.finish());
    const execution: EngineMcpRun = {
      ...run,
      exitCode: 3,
      outcome: 'infra_failure',
      evidenceVersion: '6',
      agentEvidence: evidence,
    };
    expect(canonicalMcpResult(execution)).toEqual(evidence);
    expect(mcpTextSummary(evidence)).toContain('0/3 checks evaluated');
    expect(canonicalMcpResult({ ...execution, exitCode: 0 })).toMatchObject({
      schemaVersion: 'viewportable.mcp-execution-error.v1',
      exitCode: 2,
    });
    expect(canonicalMcpResult(execution, '5')).toMatchObject({
      schemaVersion: 'viewportable.agent-evidence.v5',
      exitCode: 2,
    });
  });

  it('builds compare CLI arguments without inventing a second Engine path', () => {
    const args = buildEngineArgs({
      baselineUrl: 'http://127.0.0.1:3000',
      candidateUrl: 'http://127.0.0.1:3001',
      outDir: '/tmp/evidence',
      options: {},
    });

    expect(args.slice(1)).toEqual([
      'compare',
      'http://127.0.0.1:3001',
      '--out',
      '/tmp/evidence',
      '--baseline-url',
      'http://127.0.0.1:3000',
    ]);
  });

  it('returns only introduced canonical findings from compare reports', () => {
    const run: EngineMcpRun = {
      mode: 'compare',
      exitCode: 1,
      outcome: 'findings',
      reportPath: '.viewportable/mcp/compare-123/structural-diff.json',
      stderr: '',
      report: {
        summary: {
          viewportsChecked: 4,
          introducedRanges: 1,
          resolvedRanges: 1,
        },
        findings: [
          {
            id: 'introduced',
            direction: 'introduced',
            type: 'disappearance',
            exactRange: { minWidth: 350, maxWidth: 499 },
          },
          {
            id: 'resolved',
            direction: 'resolved',
            type: 'appearance',
          },
        ],
      },
    };

    const result = canonicalMcpResult(run);

    expect(result).toMatchObject({
      schemaVersion: 'viewportable.agent-evidence.v5',
      mode: 'compare',
      outcome: 'findings',
      exitCode: 1,
      summary: {
        viewportsChecked: 4,
        findingCount: 1,
        introducedCount: 1,
        resolvedCount: 1,
        durationMs: null,
      },
      findings: [
        {
          id: 'introduced',
          direction: 'introduced',
          type: 'disappearance',
          source: null,
          repair: {
            repairable: false,
            reason: 'unsupported-finding',
          },
        },
      ],
      evidence: {
        reportPath: '.viewportable/mcp/compare-123/structural-diff.json',
        format: 'structural-diff.v1',
      },
      error: null,
    });
    expect(mcpTextSummary(result)).toContain('1 introduced finding(s)');
  });

  it('returns failing viewports and canonical root causes for scans', () => {
    const run: EngineMcpRun = {
      mode: 'scan',
      exitCode: 1,
      outcome: 'findings',
      reportPath: '.viewportable/mcp/scan-123/results.json',
      stderr: '',
      report: {
        summary: {
          viewportsChecked: 3,
          failed: 1,
        },
        rootCauses: [{ id: 'root-1', type: 'horizontal-overflow' }],
        viewports: [
          { width: 320, status: 'pass', issues: [] },
          { width: 390, status: 'fail', issues: [{ id: 'issue-1' }] },
          { width: 768, status: 'pass', issues: [] },
        ],
      },
    };

    const result = canonicalMcpResult(run);

    expect(result).toMatchObject({
      schemaVersion: 'viewportable.agent-evidence.v5',
      mode: 'scan',
      outcome: 'findings',
      summary: {
        viewportsChecked: 3,
        findingCount: 0,
        introducedCount: 0,
        resolvedCount: 0,
        durationMs: null,
      },
      findings: [],
      evidence: {
        reportPath: '.viewportable/mcp/scan-123/results.json',
        format: 'results.v1',
      },
      error: null,
    });
    expect(mcpTextSummary(result)).toContain('0 current finding(s)');
  });

  it('returns the project evidence envelope without flattening per-route V5 semantics', () => {
    const routeEvidence = {
      schemaVersion: 'viewportable.agent-evidence.v5',
      mode: 'scan',
      outcome: 'clean',
      exitCode: 0,
      summary: {
        viewportsChecked: 1,
        findingCount: 0,
        introducedCount: 0,
        resolvedCount: 0,
        durationMs: 5,
      },
      findings: [],
      evidence: {
        reportPath: '.viewportable/mcp/scan-123/routes/001-root/results.json',
        format: 'results.v1',
      },
      error: null,
    } as const;

    const result = canonicalMcpResult({
      mode: 'scan',
      exitCode: 0,
      outcome: 'clean',
      reportPath: '.viewportable/mcp/scan-123/project-results.json',
      report: {
        mode: 'project-scan',
      },
      stderr: '',
      agentEvidence: {
        schemaVersion: 'viewportable.project-agent-evidence.v1',
        mode: 'project-scan',
        outcome: 'clean',
        exitCode: 0,
        summary: {
          routesChecked: 1,
          cleanRoutes: 1,
          findingRoutes: 0,
          infraFailureRoutes: 0,
          viewportsChecked: 1,
          findingCount: 0,
          durationMs: 7,
        },
        routes: [
          {
            route: '/',
            url: 'http://127.0.0.1:3000/',
            evidence: routeEvidence,
          },
        ],
        evidence: {
          reportPath: '.viewportable/mcp/scan-123/project-results.json',
          format: 'project-results.v1',
        },
        error: null,
      },
    });

    expect(result).toMatchObject({
      schemaVersion: 'viewportable.project-agent-evidence.v1',
      mode: 'project-scan',
      summary: {
        routesChecked: 1,
        cleanRoutes: 1,
      },
      routes: [
        {
          route: '/',
          evidence: {
            schemaVersion: 'viewportable.agent-evidence.v5',
          },
        },
      ],
    });
    expect(mcpTextSummary(result)).toContain('1 route(s)');
  });

  it('marks scanner/setup failures as MCP errors while retaining stderr evidence', () => {
    const result = canonicalMcpResult({
      mode: 'scan',
      exitCode: 2,
      outcome: 'infra_failure',
      reportPath: '.viewportable/mcp/scan-123/results.json',
      report: null,
      stderr: 'page did not become ready',
    });

    expect(result).toMatchObject({
      schemaVersion: 'viewportable.agent-evidence.v5',
      outcome: 'infra_failure',
      exitCode: 2,
      findings: [],
      error: 'page did not become ready',
    });
  });
});

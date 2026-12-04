import { ProjectCompareEvidenceV1Schema } from '@viewportable/engine/contracts/project-compare-evidence-v1';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { AgentEvidenceV5Schema } from './contracts/agent-evidence-v5.js';
import { ProjectAgentEvidenceV1Schema } from './contracts/project-agent-evidence-v1.js';
import { AgentEvidenceV6Schema } from './contracts/agent-evidence-v6.js';
import { ProjectEvidenceV6Schema } from './contracts/project-evidence-v6.js';
import type { CanonicalMcpResult } from './mcp-runner.js';
import {
  canonicalMcpResult,
  McpExecutionErrorSchema,
  mcpTextSummary,
  runEngineForMcp,
} from './mcp-runner.js';

const widthsSchema = z
  .array(z.number().int().positive())
  .min(1)
  .optional()
  .describe('Viewport widths in CSS pixels');

const commonShape = {
  evidenceVersion: z
    .enum(['5', '6'])
    .optional()
    .describe('Canonical evidence version; defaults to 5'),
  widths: widthsSchema,
  height: z.number().int().positive().optional().describe('Viewport height in CSS pixels'),
  waitMs: z.number().int().nonnegative().optional().describe('Delay after each resize'),
  timeoutMs: z.number().int().positive().optional().describe('Page load/readiness timeout'),
  boundary: z
    .boolean()
    .optional()
    .describe('Refine introduced findings to exact pixel boundaries; defaults to true'),
  readySelector: z
    .string()
    .min(1)
    .optional()
    .describe('Require this selector to become visible before scanning'),
  config: z.string().min(1).optional().describe('Path to viewportable.config.json'),
  outBase: z
    .string()
    .min(1)
    .optional()
    .describe('Directory under which MCP evidence directories are retained'),
  changedFiles: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('Repo-relative changed files used for conservative project route selection'),
};

const outputSchema = z.union([
  AgentEvidenceV5Schema,
  ProjectAgentEvidenceV1Schema,
  AgentEvidenceV6Schema,
  ProjectEvidenceV6Schema,
  McpExecutionErrorSchema,
]);
const compareOutputSchema = z.union([
  AgentEvidenceV5Schema,
  ProjectCompareEvidenceV1Schema,
  AgentEvidenceV6Schema,
  ProjectEvidenceV6Schema,
  McpExecutionErrorSchema,
]);

function toolResult(result: CanonicalMcpResult) {
  return {
    content: [{ type: 'text' as const, text: mcpTextSummary(result) }],
    structuredContent: result,
    isError: result.exitCode === 2 || result.exitCode === 3,
  };
}

export function createViewportableMcpServer({
  run = runEngineForMcp,
}: {
  run?: typeof runEngineForMcp;
} = {}): McpServer {
  const server = new McpServer(
    {
      name: 'viewportable',
      version: '0.1.0',
    },
    {
      instructions:
        'Use scan for one rendered application state or a bounded project route set from viewportable.config.json, including explicit routes, repo route files, same-origin sitemaps, and explicit Next.js production manifests; use compare against a stored baseline by default, or supply baselineUrl for live comparison. Stored comparison supports one page or an explicit complete project route list and reports sampled widths only. Treat exitCode 1 as product evidence, not a tool failure; exitCode 2 is scanner/setup failure. Select evidenceVersion 6 for explicit coverage; exitCode 3 is required evaluation unavailable, not an infrastructure retry. Preserve findings even when isError is true. Per-route finding.repair remains the canonical auto-repair eligibility decision; do not infer repairability from source fields independently.',
    },
  );

  server.registerTool(
    'scan',
    {
      title: 'Scan responsive UI',
      description:
        'Run deterministic Viewportable Engine responsive QA against one URL or a bounded project route set configured or discovered from viewportable.config.json, returning canonical evidence plus retained report paths.',
      inputSchema: z.object({
        url: z.string().url().describe('Application URL to inspect'),
        ...commonShape,
      }),
      outputSchema,
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ url, ...options }) => {
      const execution = await run({
        candidateUrl: url,
        options,
      });
      return toolResult(canonicalMcpResult(execution, options.evidenceVersion ?? '5'));
    },
  );

  server.registerTool(
    'compare',
    {
      title: 'Compare responsive UI',
      description:
        'Compare the candidate against an approved stored baseline by default, or an explicit live baseline URL. Stored mode supports explicit complete project routes from config and reports sampled widths only. Returns introduced findings and retains the full report.',
      inputSchema: z.object({
        baselineUrl: z
          .string()
          .url()
          .optional()
          .describe('Explicit live reference application URL'),
        candidateUrl: z.string().url().optional().describe('Candidate URL; defaults to config.url'),
        baselineDir: z.string().min(1).optional().describe('Stored baseline directory override'),
        ...commonShape,
      }),
      outputSchema: compareOutputSchema,
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ baselineUrl, candidateUrl, ...options }) => {
      const execution = await run({
        mode: 'compare',
        baselineUrl,
        candidateUrl,
        options,
      });
      return toolResult(canonicalMcpResult(execution, options.evidenceVersion ?? '5'));
    },
  );

  return server;
}

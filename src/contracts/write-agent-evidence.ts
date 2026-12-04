import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EngineMcpRun } from '../mcp-runner.js';
import { assertCompleteLegacyScanCoverage, buildCanonicalAgentEvidenceV6 } from '../engine.js';
import type { EvaluationCoverageV6 } from './agent-evidence-v6.js';
import { writeCanonicalAgentEvidenceV5 } from './write-agent-evidence-v5.js';

export type EvidenceVersion = '5' | '6';

export function parseEvidenceVersion(value: string): EvidenceVersion {
  if (value !== '5' && value !== '6') {
    throw new Error('Unsupported evidence version: ' + value + '; expected 5 or 6');
  }
  return value;
}

export async function createEvidenceOutputDirectory(
  outBase: string,
  mode: 'scan' | 'compare',
  version: EvidenceVersion,
): Promise<string> {
  if (version === '5') return outBase;
  await mkdir(outBase, { recursive: true });
  return mkdtemp(path.join(outBase, 'v6-' + mode + '-'));
}

export async function writeNegotiatedAgentEvidence(
  outDir: string,
  version: EvidenceVersion,
  run: EngineMcpRun,
  coverage: EvaluationCoverageV6,
) {
  if (version === '5') {
    assertCompleteLegacyScanCoverage(coverage);
    const evidencePath = await writeCanonicalAgentEvidenceV5(outDir, run);
    return { evidencePath, exitCode: run.exitCode, evidence: null };
  }
  const evidence = buildCanonicalAgentEvidenceV6(run, coverage);
  await mkdir(outDir, { recursive: true });
  const evidencePath = path.join(outDir, 'agent-evidence.json');
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  return { evidencePath, exitCode: evidence.exitCode, evidence };
}

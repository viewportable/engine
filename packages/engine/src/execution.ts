export interface EngineMcpRun {
  mode: 'scan' | 'compare';
  exitCode: number;
  outcome: 'clean' | 'findings' | 'infra_failure';
  reportPath: string;
  report: Record<string, unknown> | null;
  stderr: string;
  agentEvidence?: unknown;
}

import { AgentEvidenceV6Schema } from '@viewportable/engine/contracts/agent-evidence-v6';
import { ProjectEvidenceV6Schema } from '@viewportable/engine/contracts/project-evidence-v6';

const legacyVersions = new Set([
  'viewportable.agent-evidence.v5',
  'viewportable.project-agent-evidence.v1',
  'viewportable.project-compare-evidence.v1',
]);

export function parseGitHubV6Evidence(value) {
  const single = AgentEvidenceV6Schema.safeParse(value);
  return single.success ? single.data : ProjectEvidenceV6Schema.parse(value);
}

function cell(value) {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('`', "'");
}

// Return null only for a legacy invocation; never infer V6 success from raw reports.
export function renderGitHubV6Evidence(value, { exitCode, mode, version } = {}) {
  if (
    (version === undefined || version === '5') &&
    (value == null || legacyVersions.has(value.schemaVersion)) &&
    Number(exitCode) !== 3
  ) {
    return null;
  }
  try {
    if (version !== undefined && version !== '6') throw new Error('Unsupported evidence version');
    const evidence = parseGitHubV6Evidence(value);
    if (exitCode !== undefined && evidence.exitCode !== Number(exitCode)) {
      throw new Error('Mismatched exit code');
    }
    if (mode && evidence.mode !== mode && evidence.mode !== 'project-' + mode) {
      throw new Error('Mismatched evidence mode');
    }
    const title = {
      clean: 'Evaluation complete: no findings',
      partial: 'Permitted partial evaluation',
      findings: 'Findings detected',
      infra_failure: 'Infrastructure failure',
      required_evaluation_unavailable: 'Required evaluation unavailable',
    }[evidence.outcome];
    const lines = [
      '**' + title + '**',
      '',
      evidence.coverage.evaluated +
        '/' +
        evidence.coverage.requested +
        ' checks evaluated; ' +
        evidence.coverage.notEvaluated +
        ' unavailable; ' +
        evidence.summary.findingCount +
        ' finding(s).',
    ];
    if (evidence.exitCode === 2)
      lines.push('', 'Inspect infrastructure diagnostics before retrying.');
    if (evidence.exitCode === 3) {
      lines.push('', 'Review unavailable checks and supported capture scope before reevaluation.');
    }
    const entries = 'routes' in evidence ? evidence.routes : [{ route: null, evidence }];
    for (const entry of entries) {
      const route = entry.evidence;
      if (entry.route !== null) {
        lines.push('', '### Route: ' + cell(entry.route), '', cell(route.outcome));
      }
      if (route.error) lines.push('', cell(route.error));
      for (const check of route.coverage.checks) {
        if (check.status !== 'not_evaluated') continue;
        const scope =
          check.scope.kind === 'viewport'
            ? check.scope.width + 'x' + check.scope.height
            : check.scope.kind;
        lines.push(
          '- ' +
            cell(check.check) +
            ' (' +
            cell(scope) +
            '): ' +
            cell(check.reason.code) +
            ' - ' +
            cell(check.reason.message),
        );
      }
      for (const finding of route.findings) {
        lines.push(
          '- Finding: ' +
            cell(finding.type) +
            ' - ' +
            cell(finding.subject.identity) +
            '; ' +
            (finding.repair.repairable ? 'Auto-repairable' : 'Manual review') +
            ' (' +
            cell(finding.repair.reason) +
            ')',
        );
      }
    }
    return {
      title,
      summary: lines.join('\n'),
      conclusion:
        evidence.exitCode === 0
          ? 'success'
          : evidence.exitCode === 1
            ? 'failure'
            : 'action_required',
      decision:
        evidence.exitCode === 0 ? 'allow' : evidence.exitCode === 1 ? 'block' : evidence.outcome,
    };
  } catch {
    return {
      title: 'Invalid or unsupported evaluation evidence',
      summary: 'Check executor version, result metadata and evidence integrity before retrying.',
      conclusion: 'action_required',
      decision: 'infra_failure',
    };
  }
}

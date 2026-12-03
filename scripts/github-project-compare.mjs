function cell(value) {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderProjectCompare(report) {
  const summary = report.summary;
  const incomplete = summary.infraFailureRoutes > 0;
  const title = incomplete
    ? 'Project comparison incomplete'
    : summary.findingRoutes > 0
      ? 'Project structural regressions introduced'
      : 'No project structural regressions';
  const lines = [
    '**' + title + '**',
    '',
    summary.routesChecked +
      '/' +
      summary.routesRequested +
      ' routes checked; ' +
      summary.viewportsChecked +
      ' sampled viewports; ' +
      summary.findingCount +
      ' introduced finding(s).',
    '',
    '| Route | Outcome | Findings |',
    '| --- | --- | --- |',
  ];
  for (const route of report.routes) {
    lines.push(
      '| ' +
        cell(route.route) +
        ' | ' +
        cell(route.outcome) +
        ' | ' +
        route.summary.findingCount +
        ' |',
    );
  }
  lines.push('', 'Stored baseline; sampled widths only. Review the retained per-route evidence.');
  return { title, summary: lines.join('\n') };
}

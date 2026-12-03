import assert from 'node:assert/strict';
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';

// Stdout is scoped to this invocation, unlike a reused artifact directory.
const [freshPath, outDir, rawCode] = process.argv.slice(2);
let code = Number(rawCode);
let outputs = '';
try {
  const fresh = JSON.parse(await readFile(freshPath, 'utf8'));
  const project = fresh.mode === 'project-compare';
  assert.ok(code === 0 || code === 1 || (project && code === 2));
  const reportPath = path.join(
    outDir,
    project ? 'project-compare-results.json' : 'structural-diff.json',
  );
  const evidencePath = path.join(outDir, 'agent-evidence.json');
  assert.deepEqual(JSON.parse(await readFile(reportPath, 'utf8')), fresh);
  const evidence = JSON.parse(await readFile(evidencePath, 'utf8'));
  assert.equal(evidence.exitCode, code);
  assert.equal(evidence.mode, project ? 'project-compare' : 'compare');
  assert.equal(evidence.evidence.reportPath, reportPath);
  outputs = 'result_path=' + reportPath + '\nagent_evidence_path=' + evidencePath + '\n';
  if (project) {
    assert.equal(evidence.schemaVersion, 'viewportable.project-compare-evidence.v1');
    const relative = path.relative(path.join(outDir, 'routes'), fresh.routesDirectory);
    assert.match(relative, /^compare-[A-Za-z0-9]+$/);
    outputs += 'routes_path=' + fresh.routesDirectory + '\n';
  }
} catch {
  code = 2;
  outputs = '';
}
await appendFile(process.env.GITHUB_OUTPUT, 'exit_code=' + code + '\n' + outputs);

import assert from 'node:assert/strict';
import { appendFile, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseGitHubV6Evidence } from './github-evidence-v6.mjs';

const [freshPath, outDir, rawCode, mode] = process.argv.slice(2);
let code = Number(rawCode);
let outputs = '';
try {
  const evidence = parseGitHubV6Evidence(JSON.parse(await readFile(freshPath, 'utf8')));
  assert.equal(evidence.exitCode, code);
  assert.ok(evidence.mode === mode || evidence.mode === 'project-' + mode);
  const root = await realpath(outDir);
  async function contained(file) {
    assert.ok(!/[\r\n]/.test(file));
    const actual = await realpath(file);
    const rel = path.relative(root, actual);
    assert.ok(rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
    assert.ok((await stat(actual)).isFile());
    return actual;
  }
  async function verify(item) {
    const report = await contained(item.evidence.reportPath);
    const canonical = await contained(path.join(path.dirname(report), 'agent-evidence.json'));
    assert.deepEqual(JSON.parse(await readFile(canonical, 'utf8')), item);
    JSON.parse(await readFile(report, 'utf8'));
    return { report, canonical };
  }
  const { report, canonical } = await verify(evidence);
  for (const route of evidence.routes ?? []) await verify(route.evidence);
  outputs =
    'result_path=' + report + '\nagent_evidence_path=' + canonical + '\nroutes_path=' + root + '\n';
} catch (error) {
  process.stderr.write('Invalid V6 Action evidence: ' + String(error) + '\n');
  code = 2;
}
await appendFile(process.env.GITHUB_OUTPUT, 'exit_code=' + code + '\n' + outputs);

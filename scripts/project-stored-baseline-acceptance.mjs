import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const cli = resolve(process.argv[2] ?? 'dist/cli.mjs');
const cwd = await mkdtemp(join(tmpdir(), 'viewportable-project-baseline-'));
const configPath = join(cwd, 'viewportable.config.json');
const baselinePath = join(cwd, 'viewportable/baselines/chromium.project.json');
let broken = false;
let unavailable = false;
function fixture() {
  return createServer((request, response) => {
    if (unavailable && request.url === '/checkout') {
      response.writeHead(503);
      response.end('Unavailable');
      return;
    }
    response.setHeader('content-type', 'text/html');
    const hidden = broken && request.url === '/checkout';
    response.end(
      '<!doctype html><html data-viewportable-state="synthetic-project"><body><main><button id="action" style="display:' +
        (hidden ? 'none' : 'block') +
        '">Action</button></main></body></html>',
    );
  });
}
async function start(server) {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return 'http://127.0.0.1:' + server.address().port;
}
async function run(args, expected) {
  try {
    const result = await promisify(execFile)(process.execPath, [cli, ...args], {
      cwd,
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(expected, 0);
    return JSON.parse(result.stdout);
  } catch (error) {
    if (error.code !== expected) throw error;
    return error.stdout ? JSON.parse(error.stdout) : null;
  }
}
const reference = fixture();
const candidate = fixture();
try {
  const referenceUrl = await start(reference);
  const config = {
    configVersion: 1,
    url: referenceUrl,
    routes: ['/', '/checkout'],
    widths: [390, 768],
    height: 900,
    wait: 0,
    baseline: { directory: 'viewportable/baselines', state: 'synthetic-project' },
  };
  await writeFile(configPath, JSON.stringify(config));
  await run(['baseline', 'update', '--json'], 0);
  const approved = await readFile(baselinePath, 'utf8');
  const manifest = JSON.parse(approved);
  assert.equal(manifest.schemaVersion, 'viewportable.project-structural-baseline.v3');
  assert.equal(manifest.routes.length, 2);
  assert.ok(
    manifest.routes.every(
      (route) => route.schemaVersion === 'viewportable.structural-baseline.v3',
    ),
  );
  assert.ok(manifest.routes.every((route) => /^[a-f0-9]{64}$/.test(route.provenance.stateDigest)));
  assert.doesNotMatch(approved, /synthetic-project/);
  unavailable = true;
  await run(['baseline', 'update', '--json'], 2);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);
  unavailable = false;
  await new Promise((done) => reference.close(done));
  const url = await start(candidate);
  await writeFile(configPath, JSON.stringify({ ...config, url, routes: ['/checkout', '/'] }));
  broken = true;
  const red = await run(['compare', '--json'], 1);
  assert.equal(red.mode, 'project-compare');
  assert.equal(red.summary.findingRoutes, 1);
  assert.equal(red.summary.cleanRoutes, 1);
  assert.equal(red.summary.viewportsChecked, 4);
  const evidence = JSON.parse(
    await readFile(join(cwd, '.viewportable/agent-evidence.json'), 'utf8'),
  );
  assert.equal(evidence.schemaVersion, 'viewportable.project-compare-evidence.v1');
  assert.ok(evidence.routes.every((route) => route.evidence.mode === 'compare'));
  const findings = evidence.routes.flatMap((route) => route.evidence.findings);
  assert.ok(findings.length > 0);
  for (const finding of findings) {
    assert.equal(finding.range.kind, 'sampled');
    assert.equal(finding.range.minWidth, null);
    assert.equal(finding.range.maxWidth, null);
  }
  unavailable = true;
  const partial = await run(['compare', '--json'], 2);
  assert.equal(partial.summary.infraFailureRoutes, 1);
  assert.equal(partial.summary.routesChecked, 1);
  unavailable = false;
  broken = false;
  const green = await run(['compare', '--json'], 0);
  assert.equal(green.summary.cleanRoutes, 2);
  await writeFile(configPath, JSON.stringify({ ...config, url, routes: ['/'] }));
  await run(['compare', '--json'], 2);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);
  process.stdout.write(
    'Packed project stored baseline: atomic update, offline reference, route coverage and red-to-green PASS\n',
  );
} finally {
  for (const server of [reference, candidate]) {
    if (server.listening) await new Promise((done) => server.close(done));
  }
  await rm(cwd, { recursive: true, force: true });
}

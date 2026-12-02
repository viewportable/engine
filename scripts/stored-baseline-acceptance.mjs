import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve('dist/cli.mjs');
const cwd = await mkdtemp(join(tmpdir(), 'viewportable-baseline-'));
let broken = false;
const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(
    `<!doctype html><html><body><main id="main"><button id="checkout" style="display:${broken ? 'none' : 'block'}">Checkout</button><input value="do-not-commit-me"></main></body></html>`,
  );
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const url = `http://127.0.0.1:${address.port}/`;
const config = { url, widths: [375, 768], height: 667, wait: 0 };
const configPath = join(cwd, 'viewportable.config.json');
const baselinePath = join(cwd, 'viewportable/baselines/chromium.json');

function run(args) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error('CLI timed out'));
    }, 60_000);
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
  });
}

try {
  await writeFile(configPath, JSON.stringify(config));
  const missing = await run(['compare', '--json']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /baseline update/);
  const updated = await run(['baseline', 'update', '--json']);
  assert.equal(updated.code, 0, updated.stderr);
  const approved = await readFile(baselinePath, 'utf8');
  assert.doesNotMatch(approved, /do-not-commit-me/);
  const clean = await run(['compare', '--json']);
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal(JSON.parse(clean.stdout).baselineMode, 'stored');
  broken = true;
  const changed = await run(['compare', '--json']);
  assert.equal(changed.code, 1, changed.stderr);
  const report = JSON.parse(changed.stdout);
  assert.equal(report.summary.viewportsChecked, 2);
  assert.equal(report.summary.boundaryProbes, 0);
  assert.ok(
    report.findings.some(
      (finding) => finding.type === 'disappearance' && finding.exactRange === null,
    ),
  );
  assert.equal(await readFile(baselinePath, 'utf8'), approved);
  broken = false;
  const repaired = await run(['compare', '--json']);
  assert.equal(repaired.code, 0, repaired.stderr);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);
  await writeFile(configPath, JSON.stringify({ ...config, widths: [375] }));
  const mismatch = await run(['compare', '--json']);
  assert.equal(mismatch.code, 2);
  assert.match(mismatch.stderr, /viewport matrix/);
  process.stdout.write('Stored baseline red-to-green comparison and fail-closed gates OK\n');
} finally {
  await new Promise((done) => server.close(done));
  await rm(cwd, { recursive: true, force: true });
}

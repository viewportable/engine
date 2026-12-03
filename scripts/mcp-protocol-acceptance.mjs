import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const cli = resolve(process.argv[2] ?? 'dist/cli.mjs');
const missingBrowser = process.argv.includes('--missing-browser');
const env = { ...process.env, NO_COLOR: '1' };

function frame(line) {
  const message = JSON.parse(line);
  assert.ok(message && typeof message === 'object' && !Array.isArray(message));
  assert.equal(message.jsonrpc, '2.0');
  assert.ok(
    typeof message.method === 'string' ||
      (Object.hasOwn(message, 'id') &&
        Object.hasOwn(message, 'result') !== Object.hasOwn(message, 'error')),
    'Invalid JSON-RPC frame',
  );
  return message;
}

// The same decoder must reject both ordinary banners and valid non-protocol JSON.
assert.throws(() => frame('unexpected stdout banner'));
assert.throws(() => frame('{"progress":100}'));
const contaminated = spawnSync(process.execPath, ['-e', 'console.log("injected banner")'], {
  encoding: 'utf8',
});
assert.equal(contaminated.status, 0);
assert.throws(() => frame(contaminated.stdout));

let projectState = 'broken';
const server = createServer((request, response) => {
  if (projectState === 'unavailable' && request.url === '/checkout') {
    response.writeHead(503);
    response.end('Unavailable');
    return;
  }
  response.setHeader('content-type', 'text/html');
  const broken = request.url === '/broken';
  response.end(
    '<!doctype html><html><body><main id="main">' +
      (broken
        ? '<div id="wide" style="width:1200px">Wide</div>'
        : '<div id="wide" style="width:100px">Wide</div>') +
      (projectState === 'repaired' ? '<button id="checkout">Checkout</button>' : '') +
      '</main></body></html>',
  );
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const url = 'http://127.0.0.1:' + server.address().port;
const options = { widths: [390], height: 900, waitMs: 0, boundary: false };
const baselineDir = await mkdtemp(join(tmpdir(), 'viewportable-stored-protocol-'));
const config = join(baselineDir, 'candidate.json');
const projectConfig = join(baselineDir, 'project.json');
const storedOptions = { ...options, baselineDir };
let approved;
let approvedProject;
if (!missingBrowser) {
  const reference = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(
      '<!doctype html><html><body><main id="main"><div id="wide" style="width:100px">Wide</div><button id="checkout">Checkout</button></main></body></html>',
    );
  });
  await new Promise((done) => reference.listen(0, '127.0.0.1', done));
  try {
    const referenceUrl = 'http://127.0.0.1:' + reference.address().port + '/';
    await promisify(execFile)(
      process.execPath,
      [
        cli,
        'baseline',
        'update',
        referenceUrl,
        '--baseline-dir',
        baselineDir,
        '--widths',
        '390',
        '--height',
        '900',
        '--wait',
        '0',
        '--json',
      ],
      { env, timeout: 30_000 },
    );
    approved = await readFile(join(baselineDir, 'chromium.json'), 'utf8');
    const project = {
      configVersion: 1,
      url: referenceUrl,
      routes: ['/', '/checkout'],
      widths: [390],
      height: 900,
      wait: 0,
    };
    await writeFile(projectConfig, JSON.stringify(project));
    await promisify(execFile)(
      process.execPath,
      [
        cli,
        'baseline',
        'update',
        '--config',
        projectConfig,
        '--baseline-dir',
        baselineDir,
        '--json',
      ],
      { env, timeout: 60_000 },
    );
    approvedProject = await readFile(join(baselineDir, 'chromium.project.json'), 'utf8');
    await writeFile(projectConfig, JSON.stringify({ ...project, url }));
  } finally {
    await new Promise((done) => reference.close(done));
  }
  await writeFile(
    config,
    JSON.stringify({ configVersion: 1, url: url + '/', widths: [390], height: 900, wait: 0 }),
  );
}
const calls = missingBrowser
  ? [
      { name: 'scan', arguments: { url, ...options }, exitCode: 2 },
      {
        name: 'compare',
        arguments: { baselineUrl: url, candidateUrl: url, ...options },
        exitCode: 2,
      },
    ]
  : [
      { name: 'scan', arguments: { url, ...options }, exitCode: 0 },
      { name: 'scan', arguments: { url: url + '/broken', ...options }, exitCode: 1 },
      {
        name: 'compare',
        arguments: { baselineUrl: url, candidateUrl: url, ...options },
        exitCode: 0,
      },
      {
        name: 'compare',
        arguments: { config, ...storedOptions },
        exitCode: 1,
        stored: true,
      },
      {
        name: 'compare',
        arguments: {
          candidateUrl: url + '/',
          ...storedOptions,
          baselineDir: join(baselineDir, 'missing'),
        },
        exitCode: 2,
        error: /baseline update/,
      },
      {
        name: 'compare',
        arguments: { candidateUrl: url + '/', ...storedOptions, widths: [390, 768] },
        exitCode: 2,
        error: /viewport matrix/,
      },
      {
        name: 'compare',
        arguments: { config: projectConfig, ...storedOptions },
        exitCode: 1,
        project: true,
        nextState: 'unavailable',
      },
      {
        name: 'compare',
        arguments: { config: projectConfig, ...storedOptions },
        exitCode: 2,
        project: true,
        error: /route\(s\) failed to compare/,
        nextState: 'repaired',
      },
      {
        name: 'compare',
        arguments: { config: projectConfig, ...storedOptions },
        exitCode: 0,
        project: true,
      },
    ];
const child = spawn(process.execPath, [cli, 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
let stderr = '';
child.stderr.setEncoding('utf8').on('data', (chunk) => {
  stderr = (stderr + chunk).slice(-16_384);
});
let step = 0;
function send(message) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}

try {
  await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error('Protocol acceptance timed out: ' + stderr));
    }, 120_000);
    child.once('error', fail);
    child.stdin.on('error', fail);
    child.once('close', (code) => {
      clearTimeout(timer);
      try {
        assert.equal(code, 0, stderr);
        assert.equal(step, calls.length + 2);
        done();
      } catch (error) {
        fail(error);
      }
    });
    lines.on('line', (line) => {
      try {
        const message = frame(line);
        if (!Object.hasOwn(message, 'id')) return;
        assert.equal(message.id, step + 1);
        assert.ok(message.result, line);
        if (step === 0) {
          assert.ok(message.result.protocolVersion);
          send({ method: 'notifications/initialized' });
        } else if (step === 1) {
          assert.deepEqual(message.result.tools.map((tool) => tool.name).sort(), [
            'compare',
            'scan',
          ]);
        } else {
          const expected = calls[step - 2].exitCode;
          const result = message.result.structuredContent;
          assert.equal(result.exitCode, expected, line);
          assert.equal(message.result.isError === true, expected === 2);
          assert.equal(result.outcome, ['clean', 'findings', 'infra_failure'][expected]);
          const call = calls[step - 2];
          if (expected === 2) {
            assert.match(result.error, call.error ?? /viewportable install chromium/);
          }
          if (call.project) {
            assert.equal(result.mode, 'project-compare');
            assert.equal(result.schemaVersion, 'viewportable.project-compare-evidence.v1');
            assert.equal(result.summary.routesRequested, 2);
            assert.equal(result.summary.routesChecked, expected === 2 ? 1 : 2);
            assert.equal(result.summary.findingRoutes, expected === 0 ? 0 : expected === 2 ? 1 : 2);
            assert.equal(result.summary.infraFailureRoutes, expected === 2 ? 1 : 0);
            assert.ok(result.routes.every((route) => route.evidence.mode === 'compare'));
            const findings = result.routes.flatMap((route) => route.evidence.findings);
            assert.equal(findings.length, result.summary.findingCount);
            assert.equal(findings.length > 0, expected !== 0);
            for (const finding of findings) {
              assert.equal(finding.range.kind, 'sampled');
              assert.equal(finding.range.minWidth, null);
              assert.equal(finding.range.maxWidth, null);
            }
            if (call.nextState) projectState = call.nextState;
          }
          if (call.stored) {
            assert.equal(result.mode, 'compare');
            assert.ok(result.findings.some((finding) => finding.type === 'disappearance'));
            for (const finding of result.findings) {
              assert.equal(finding.range.kind, 'sampled');
              assert.equal(finding.range.minWidth, null);
              assert.equal(finding.range.maxWidth, null);
            }
          }
        }
        step += 1;
        if (step === 1) {
          send({ id: 2, method: 'tools/list', params: {} });
        } else if (step - 2 < calls.length) {
          const { name, arguments: args } = calls[step - 2];
          send({ id: step + 1, method: 'tools/call', params: { name, arguments: args } });
        } else {
          child.stdin.end();
        }
      } catch (error) {
        clearTimeout(timer);
        fail(error);
        child.kill();
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'viewportable-raw-protocol', version: '1.0.0' },
      },
    });
  });
  if (!missingBrowser) {
    assert.equal(await readFile(join(baselineDir, 'chromium.json'), 'utf8'), approved);
    assert.equal(
      await readFile(join(baselineDir, 'chromium.project.json'), 'utf8'),
      approvedProject,
    );
    process.stdout.write(
      'Packed raw MCP project comparison: red, partial failure, green and immutable baseline PASS\n',
    );
    // Keep the in-process HTTP fixture responsive while the CLI navigates.
    const scan = await promisify(execFile)(
      process.execPath,
      [
        cli,
        'scan',
        url,
        '--widths',
        '390',
        '--height',
        '900',
        '--wait',
        '0',
        '--no-boundary',
        '--json',
      ],
      { env, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
    );
    assert.ok(JSON.parse(scan.stdout).summary);
  }
  process.stdout.write(
    'Packed raw MCP protocol acceptance: ' +
      (missingBrowser ? 'setup failures' : 'clean and findings') +
      ' PASS\n',
  );
} finally {
  lines.close();
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await new Promise((done) => server.close(done));
  await rm(baselineDir, { recursive: true, force: true });
}

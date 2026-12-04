import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(process.argv[2] ?? 'dist/cli.mjs');
const cwd = await mkdtemp(join(tmpdir(), 'viewportable-baseline-'));
let broken = false;
let wrongState = false;
let protruding = false;
let projectPartial = false;
const server = createServer((request, response) => {
  if (request.url === '/redirect') {
    response.writeHead(302, { location: '/' });
    response.end();
    return;
  }
  if (projectPartial && request.url === '/unavailable') {
    response.writeHead(503);
    response.end('Temporarily unavailable');
    return;
  }
  const extraDocument =
    projectPartial && request.url === '/partial'
      ? `<script>
          const wide = matchMedia('(min-width: 600px)');
          function updateDocument() {
            if (!wide.matches || document.querySelector('iframe')) return;
            const frame = document.createElement('iframe');
            frame.srcdoc = '<!doctype html><p>Additional document</p>';
            document.body.append(frame);
          }
          wide.addEventListener('change', updateDocument);
          updateDocument();
        </script>`
      : '';
  response.setHeader('content-type', 'text/html');
  response.end(
    `<!doctype html><html data-viewportable-state="${wrongState ? 'other-state' : 'synthetic-state'}"><head><style>#probe { width: ${protruding ? 300 : 40}px; } #probe-parent { width: 100px; }</style></head><body><main id="main" class="private-class-marker" data-ready="private-ready-marker"><button id="checkout" style="display:${broken ? 'none' : 'block'}">Checkout</button><input data-testid="private-test-marker" value="do-not-commit-me" data-private="private-attribute-marker" placeholder="private-placeholder-marker"><div id="probe-parent"><div id="probe">Probe</div></div></main>${extraDocument}</body></html>`,
  );
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const url = `http://127.0.0.1:${address.port}/`;
const config = {
  url,
  widths: [375, 768],
  height: 667,
  wait: 0,
  readySelector: '[data-ready="private-ready-marker"]',
  baseline: { directory: 'viewportable/baselines', state: 'synthetic-state' },
};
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
  assert.doesNotMatch(approved, /do-not-commit-me|private-(ready|attribute|placeholder)-marker/);
  const captured = JSON.parse(approved);
  assert.equal(captured.schemaVersion, 'viewportable.structural-baseline.v3');
  assert.match(captured.provenance.stateDigest, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(approved, /synthetic-state|private-class-marker|private-test-marker/);
  assert.ok(
    captured.surfaces.every((surface) =>
      surface.nodes.every(
        (node) =>
          /^sha256:[a-f0-9]{64}$/.test(node.semanticKey.key) &&
          Object.keys(node.attributes).every((key) => key === 'aria-hidden'),
      ),
    ),
  );
  assert.match(captured.provenance.readySelectorDigest, /^[a-f0-9]{64}$/);
  assert.equal(captured.provenance.environment.devicePixelRatio, 1);
  assert.ok(captured.provenance.environment.locale);
  assert.ok(captured.provenance.environment.timezone);
  assert.equal(captured.provenance.environment.fontProbe, 'generic-font-metrics-v1');
  assert.match(captured.provenance.environment.fontMetricsDigest, /^[a-f0-9]{64}$/);
  const clean = await run(['compare', '--json']);
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal(JSON.parse(clean.stdout).baselineMode, 'stored');
  const reportPath = join(cwd, '.viewportable/structural-diff.json');
  const storedReport = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(storedReport.baselineMode, 'stored');

  protruding = true;
  const sourceRun = await run(['compare', '--json']);
  assert.equal(sourceRun.code, 1, sourceRun.stderr);
  const sourceReport = JSON.parse(sourceRun.stdout);
  assert.ok(
    sourceReport.findings.some(
      (finding) =>
        finding.type === 'protrusion' &&
        /^sha256:[a-f0-9]{64}$/.test(finding.subject.key) &&
        finding.source !== null,
    ),
    'Redacted semantic keys must resolve to live candidate CSS source evidence',
  );
  protruding = false;

  wrongState = true;
  const stateMismatch = await run(['compare', '--json']);
  assert.equal(stateMismatch.code, 2);
  assert.match(stateMismatch.stderr, /application state marker/);
  const stateUpdate = await run(['baseline', 'update', '--json']);
  assert.equal(stateUpdate.code, 2);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);
  wrongState = false;

  await writeFile(
    configPath,
    JSON.stringify({ ...config, baseline: { ...config.baseline, state: 'other-state' } }),
  );
  const declarationMismatch = await run(['compare', '--json']);
  assert.equal(declarationMismatch.code, 2);
  assert.match(declarationMismatch.stderr, /provenance differs.*stateDigest/);
  await writeFile(
    configPath,
    JSON.stringify({ ...config, baseline: { directory: config.baseline.directory } }),
  );
  const live = await run(['compare', '--baseline-url', url, '--json']);
  assert.equal(live.code, 0, live.stderr);
  assert.notEqual(JSON.parse(live.stdout).baselineMode, 'stored');
  await writeFile(configPath, JSON.stringify(config));

  const overlap = await run(['compare', '--out', 'viewportable/baselines', '--json']);
  assert.equal(overlap.code, 2);
  assert.match(overlap.stderr, /must not overlap/);
  const alias = join(cwd, 'baseline-alias');
  await symlink(join(cwd, 'viewportable/baselines'), alias, 'dir');
  const linked = await run(['compare', '--out', 'baseline-alias/nested', '--json']);
  assert.equal(linked.code, 2);
  assert.match(linked.stderr, /must not overlap/);
  await mkdir(join(cwd, 'linked-output'));
  await symlink(baselinePath, join(cwd, 'linked-output/structural-diff.json'));
  const linkedReport = await run(['compare', '--out', 'linked-output', '--json']);
  assert.equal(linkedReport.code, 2);
  assert.match(linkedReport.stderr, /ordinary, unlinked files/);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);

  const redirect = await run(['baseline', 'update', new URL('/redirect', url).href, '--json']);
  assert.equal(redirect.code, 2);
  assert.match(redirect.stderr, /navigated away/);
  assert.equal(await readFile(baselinePath, 'utf8'), approved);

  await writeFile(configPath, JSON.stringify({ ...config, routes: ['/'] }));
  const unsupported = await run(['compare', '--json']);
  assert.equal(unsupported.code, 2);
  assert.match(unsupported.stderr, /project baseline/);
  await writeFile(configPath, JSON.stringify(config));

  broken = true;
  const changed = await run(['compare', '--json']);
  assert.equal(changed.code, 1, changed.stderr);
  const report = JSON.parse(changed.stdout);
  assert.equal(report.summary.viewportsChecked, 2);
  assert.equal(report.summary.boundaryProbes, 0);
  assert.ok(report.findings.some((finding) => /^sha256:[a-f0-9]{64}$/.test(finding.subject.key)));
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
  await writeFile(configPath, JSON.stringify(config));
  const incompatible = JSON.parse(approved);
  incompatible.provenance.browserVersion = 'incompatible-build';
  const incompatibleBytes = JSON.stringify(incompatible);
  await writeFile(baselinePath, incompatibleBytes);
  const provenance = await run(['compare', '--json']);
  assert.equal(provenance.code, 2);
  assert.match(provenance.stderr, /provenance differs.*browserVersion/);
  assert.equal(await readFile(baselinePath, 'utf8'), incompatibleBytes);

  const wrongEnvironment = JSON.parse(approved);
  wrongEnvironment.provenance.environment.timezone = 'incompatible-timezone';
  await writeFile(baselinePath, JSON.stringify(wrongEnvironment));
  const environmentMismatch = await run(['compare', '--json']);
  assert.equal(environmentMismatch.code, 2);
  assert.match(environmentMismatch.stderr, /provenance differs.*environment.timezone/);

  const wrongFont = JSON.parse(approved);
  wrongFont.provenance.environment.fontMetricsDigest = '0'.repeat(64);
  const wrongFontBytes = JSON.stringify(wrongFont);
  await writeFile(baselinePath, wrongFontBytes);
  const fontMismatch = await run(['compare', '--json']);
  assert.equal(fontMismatch.code, 2);
  assert.match(fontMismatch.stderr, /provenance differs.*environment.fontMetricsDigest/);
  assert.equal(await readFile(baselinePath, 'utf8'), wrongFontBytes);

  const leaked = JSON.parse(approved);
  leaked.surfaces[0].nodes[0].attributes.id = 'unexpected-raw-identifier';
  await writeFile(baselinePath, JSON.stringify(leaked));
  const rawIdentifier = await run(['compare', '--json']);
  assert.equal(rawIdentifier.code, 2);
  assert.match(rawIdentifier.stderr, /Cannot read stored baseline/);

  const incomplete = JSON.parse(approved);
  delete incomplete.surfaces[0].nodes[0].styles.transform;
  const incompleteBytes = JSON.stringify(incomplete);
  await writeFile(baselinePath, incompleteBytes);
  const missingEvidence = await run(['compare', '--json']);
  assert.equal(missingEvidence.code, 2);
  assert.match(missingEvidence.stderr, /Cannot read stored baseline/);
  assert.equal(await readFile(baselinePath, 'utf8'), incompleteBytes);

  await writeFile(baselinePath, '{invalid-json');
  const corrupt = await run(['compare', '--json']);
  assert.equal(corrupt.code, 2);
  assert.match(corrupt.stderr, /Cannot read stored baseline/);
  assert.equal(await readFile(baselinePath, 'utf8'), '{invalid-json');
  await writeFile(baselinePath, approved);
  const projectConfig = {
    ...config,
    wait: 200,
    routes: ['/', '/partial', '/unavailable'],
  };
  await writeFile(configPath, JSON.stringify(projectConfig));
  const projectUpdated = await run(['baseline', 'update', '--json']);
  assert.equal(projectUpdated.code, 0, projectUpdated.stderr);
  const projectBaselinePath = join(cwd, 'viewportable/baselines/chromium.project.json');
  const projectApproved = await readFile(projectBaselinePath, 'utf8');

  broken = true;
  projectPartial = true;
  const project = await run(['compare', '--evidence-version', '6', '--json']);
  assert.equal(project.code, 2, project.stderr);
  const projectEvidence = JSON.parse(project.stdout);
  assert.equal(projectEvidence.schemaVersion, 'viewportable.project-compare-evidence.v2');
  assert.equal(projectEvidence.exitCode, 2);
  assert.deepEqual(projectEvidence.coverage, {
    requested: 24,
    evaluated: 12,
    notEvaluated: 12,
    complete: false,
  });
  assert.deepEqual(
    projectEvidence.routes.map((entry) => entry.evidence.exitCode),
    [1, 3, 2],
  );
  assert.ok(projectEvidence.routes[0].evidence.findings.length > 0);
  assert.ok(projectEvidence.routes[1].evidence.findings.length > 0);
  assert.equal(
    projectEvidence.routes[1].evidence.evidence.format,
    'structural-diff.partial.v1',
  );
  assert.equal(projectEvidence.summary.infraFailureRoutes, 1);
  assert.equal(projectEvidence.summary.requiredUnavailableRoutes, 1);
  assert.equal(await readFile(projectBaselinePath, 'utf8'), projectApproved);

  broken = false;
  projectPartial = false;
  const projectRepaired = await run(['compare', '--evidence-version', '6', '--json']);
  assert.equal(projectRepaired.code, 0, projectRepaired.stderr);
  assert.equal(JSON.parse(projectRepaired.stdout).coverage.complete, true);
  assert.equal(await readFile(projectBaselinePath, 'utf8'), projectApproved);
  process.stdout.write('Stored baseline red-to-green comparison and fail-closed gates OK\n');
} finally {
  await new Promise((done) => server.close(done));
  await rm(cwd, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyBrowserFailures } from './packed-browser-failures.mjs';

const root = resolve('.');
const temporary = await mkdtemp(join(tmpdir(), 'viewportable-packed-'));
const tarballs = join(temporary, 'tarballs');
const engineProject = join(temporary, 'engine-only');
const cliProject = join(temporary, 'cli-consumer');
const browserCache = join(temporary, 'unused-browser-cache');

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 240_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

function pack(workspace = []) {
  const args = ['pack', ...workspace, '--json', '--ignore-scripts', '--pack-destination', tarballs];
  const packed = JSON.parse(run('npm', args, root));
  assert.equal(packed.length, 1);
  assert.ok(packed[0].files.some((file) => file.path === 'LICENSE'));
  assert.ok(!packed[0].files.some((file) => file.path.startsWith('src/')));
  return { ...packed[0], path: join(tarballs, packed[0].filename) };
}

async function install(directory, packages) {
  await mkdir(directory);
  await writeFile(join(directory, 'package.json'), '{"private":true,"type":"module"}\n');
  const args = ['install', '--omit=dev', '--no-audit', '--no-fund', '--foreground-scripts'];
  run('npm', [...args, ...packages], directory, {
    ...process.env,
    PLAYWRIGHT_BROWSERS_PATH: browserCache,
  });
  assert.equal(existsSync(browserCache), false, 'Install must not download Chromium');
}

try {
  await mkdir(tarballs);
  const engine = pack(['--workspace', '@viewportable/engine']);
  const cli = pack();
  assert.equal(engine.name, '@viewportable/engine');
  assert.equal(cli.name, 'viewportable');
  assert.equal(cli.version, engine.version);

  await install(engineProject, [engine.path]);
  const engineRoot = join(engineProject, 'node_modules/@viewportable/engine');
  const manifest = JSON.parse(await readFile(join(engineRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.version, engine.version);
  for (const entry of Object.values(manifest.exports)) {
    assert.ok(existsSync(join(engineRoot, entry.types)), entry.types);
    assert.ok(existsSync(join(engineRoot, entry.import)), entry.import);
  }

  const probe = [
    "import assert from 'node:assert/strict';",
    "import { createRequire } from 'node:module';",
    "import { readFileSync } from 'node:fs';",
    "import { captureBrowserSurface, horizontalOverflowDetector, runDetector, AgentEvidenceV5Schema } from '@viewportable/engine';",
    'const require = createRequire(import.meta.url);',
    "assert.throws(() => require.resolve('playwright'), { code: 'MODULE_NOT_FOUND' });",
    "assert.throws(() => require.resolve('playwright-core'), { code: 'MODULE_NOT_FOUND' });",
    "const manifest = JSON.parse(readFileSync('node_modules/@viewportable/engine/package.json'));",
    'for (const key of Object.keys(manifest.exports)) {',
    "  await import(key === '.' ? '@viewportable/engine' : '@viewportable/engine/' + key.slice(2));",
    '}',
    'const surface = await captureBrowserSurface({',
    '  async send(method, request) {',
    "    assert.equal(method, 'DOMSnapshot.captureSnapshot');",
    "    const strings = ['DIV', 'static', 'visible', 'block', 'none'];",
    '    return { strings, documents: [{',
    '      nodes: { parentIndex: [-1], nodeType: [1], nodeName: [0], attributes: [[]] },',
    '      layout: { nodeIndex: [0], bounds: [[0, 0, 500, 40]], paintOrders: [1],',
    "        styles: [request.computedStyles.map(s => s === 'position' ? 1 : s === 'display' ? 3 : s === 'transform' ? 4 : 2)] }",
    '    }] };',
    '  }',
    '}, { width: 390, height: 900 });',
    'const findings = await runDetector(horizontalOverflowDetector, surface);',
    'assert.equal(findings.length, 1);',
    'assert.equal(findings[0].overflowPx, 110);',
    "assert.equal(AgentEvidenceV5Schema.safeParse({ schemaVersion: 'unknown' }).success, false);",
  ].join('\n');
  await writeFile(join(engineProject, 'probe.mjs'), probe);
  run(process.execPath, ['probe.mjs'], engineProject);
  process.stdout.write('Packed Engine imports, declarations and browser-free CDP capture OK\n');

  await install(cliProject, [engine.path, cli.path]);
  const cliRoot = join(cliProject, 'node_modules/viewportable');
  const installed = JSON.parse(await readFile(join(cliRoot, 'package.json'), 'utf8'));
  const installedEngine = JSON.parse(
    await readFile(join(cliProject, 'node_modules/@viewportable/engine/package.json'), 'utf8'),
  );
  assert.equal(installed.dependencies['@viewportable/engine'], engine.version);
  assert.equal(installedEngine.version, engine.version);
  const playwright = JSON.parse(
    await readFile(join(cliProject, 'node_modules/playwright/package.json'), 'utf8'),
  );
  const workspacePlaywright = JSON.parse(
    await readFile(join(root, 'node_modules/playwright/package.json'), 'utf8'),
  );
  assert.equal(installed.dependencies.playwright, workspacePlaywright.version);
  assert.equal(playwright.version, workspacePlaywright.version);
  process.stdout.write(`Packed CLI uses locked Playwright ${playwright.version}\n`);
  const executable = await realpath(join(cliProject, 'node_modules/.bin/viewportable'));
  assert.equal(executable, join(cliRoot, 'dist/cli.mjs'));
  assert.match(run(executable, ['--help'], cliProject), /viewportable/);

  const emptyCacheEnv = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browserCache };
  const missing = spawnSync(executable, ['doctor', '--json'], {
    cwd: cliProject,
    env: emptyCacheEnv,
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(missing.status, 2, missing.stderr);
  assert.equal(JSON.parse(missing.stdout).code, 'chromium-not-installed');
  assert.equal(existsSync(browserCache), false);
  const missingScan = spawnSync(
    executable,
    ['scan', 'http://127.0.0.1:1', '--widths', '390', '--json'],
    { cwd: cliProject, env: emptyCacheEnv, encoding: 'utf8', timeout: 30_000 },
  );
  assert.equal(missingScan.status, 2, missingScan.stderr);
  assert.match(missingScan.stderr, /viewportable install chromium/);
  assert.equal(missingScan.stdout, '');
  const smokeScript = join(root, 'scripts/mcp-stdio-smoke.mjs');
  process.stdout.write(run(process.execPath, [smokeScript, executable], cliProject, emptyCacheEnv));
  const protocolScript = join(root, 'scripts/mcp-protocol-acceptance.mjs');
  process.stdout.write(
    run(
      process.execPath,
      [protocolScript, executable, '--missing-browser'],
      cliProject,
      emptyCacheEnv,
    ),
  );
  assert.equal(existsSync(browserCache), false, 'Readiness checks must not install browsers');

  // Explicit remediation in the same isolated cache, not the workspace browser cache.
  const remediation = spawnSync(executable, ['install', 'chromium'], {
    cwd: cliProject,
    env: emptyCacheEnv,
    encoding: 'utf8',
    timeout: 330_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(remediation.status, 0, remediation.stderr || remediation.stdout);
  assert.ok(existsSync(browserCache));
  const ready = JSON.parse(run(executable, ['doctor', '--json'], cliProject, emptyCacheEnv));
  assert.equal(ready.ready, true);
  assert.match(ready.version, /^\d+\./);
  process.stdout.write(
    'Packed doctor: empty cache, no hidden downloads, explicit remediation OK\n',
  );

  await verifyBrowserFailures(executable, cliProject, emptyCacheEnv, browserCache);

  for (const script of [
    'mcp-stdio-smoke.mjs',
    'packed-config-acceptance.mjs',
    'mcp-protocol-acceptance.mjs',
    'stored-baseline-acceptance.mjs',
    'project-stored-baseline-acceptance.mjs',
    'mcp-golden-agent.mjs',
  ]) {
    const output = run(
      process.execPath,
      [join(root, 'scripts', script), executable],
      cliProject,
      emptyCacheEnv,
    );
    process.stdout.write(output);
  }
  process.stdout.write('Packed CLI and Engine lockstep acceptance PASS\n');
} finally {
  await rm(temporary, { recursive: true, force: true });
}

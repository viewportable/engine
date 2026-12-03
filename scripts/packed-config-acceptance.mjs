import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { link, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const cli = resolve(process.argv[2]);
const json = 'viewportable.config.json';
const ts = 'viewportable.config.ts';
function run(args, expected) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expected, result.stderr || result.stdout);
  return result;
}

try {
  run(['init'], 0);
  const config = JSON.parse(await readFile(json, 'utf8'));
  assert.equal(config.configVersion, 1);
  assert.equal(await readFile('.gitignore', 'utf8'), '.viewportable/\n');
  const schema = JSON.parse(
    await readFile(join(dirname(cli), 'viewportable.config.v1.schema.json'), 'utf8'),
  );
  assert.equal(schema.$id, config.$schema);
  assert.equal(schema.properties.configVersion.const, 1);
  assert.equal(schema.additionalProperties, false);
  run(['init'], 2);

  // A trusted config importing the public helper must normalize just like JSON.
  await writeFile(
    ts,
    [
      "import { defineConfig } from 'viewportable/config';",
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync('config-executed', 'yes');",
      'export default defineConfig({ configVersion: 1, widths: [390] });',
      '',
    ].join('\n'),
  );
  const args = ['scan', 'http://127.0.0.1:1', '--out', 'viewportable/baselines'];
  assert.match(run(args, 2).stderr, /Multiple configuration/);
  assert.match(run([...args, '--config', ts], 2).stderr, /TypeScript configuration is executable/);
  assert.equal(existsSync('config-executed'), false);
  assert.match(run([...args, '--config', json], 2).stderr, /must not overlap/);
  assert.match(run([...args, '--config', ts, '--allow-ts-config'], 2).stderr, /must not overlap/);
  assert.equal(existsSync('config-executed'), true);

  await writeFile(json, JSON.stringify({ configVersion: 2 }));
  assert.match(run([...args, '--config', json], 2).stderr, /supported versions: 1/);
  await writeFile(
    json,
    JSON.stringify({ configVersion: 1, baseline: { directory: '.viewportable/baselines' } }),
  );
  assert.match(
    run(['scan', 'http://127.0.0.1:1', '--config', json, '--out', 'separate-output'], 2).stderr,
    /ignored generated output/,
  );
  await writeFile(json, JSON.stringify({ configVersion: 1 }));
  await mkdir('viewportable/baselines', { recursive: true });
  await writeFile('viewportable/baselines/chromium.json', 'protected');
  await mkdir('linked-output', { recursive: true });
  await link('viewportable/baselines/chromium.json', 'linked-output/results.json');
  assert.match(
    run(['scan', 'http://127.0.0.1:1', '--config', json, '--out', 'linked-output'], 2).stderr,
    /ordinary, unlinked files/,
  );
  await rm('linked-output/results.json');
  await symlink(resolve('viewportable/baselines/chromium.json'), 'linked-output/results.json');
  assert.match(
    run(['scan', 'http://127.0.0.1:1', '--config', json, '--out', 'linked-output'], 2).stderr,
    /ordinary, unlinked files/,
  );
  assert.equal(await readFile('viewportable/baselines/chromium.json', 'utf8'), 'protected');
  await rm('linked-output', { recursive: true });
  await rm('viewportable', { recursive: true });

  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><html><body><main>Clean fixture</main></body></html>');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    const settings = { configVersion: 1, url, widths: [390, 768], height: 900, wait: 0 };
    await writeFile(json, JSON.stringify(settings));
    await writeFile(
      ts,
      "import { defineConfig } from 'viewportable/config';\nexport default defineConfig(" +
        JSON.stringify(settings) +
        ');\n',
    );
    const execute = promisify(execFile);
    const jsonRun = await execute(process.execPath, [cli, 'scan', '--config', json, '--json'], {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const tsRun = await execute(
      process.execPath,
      [cli, 'scan', '--config', ts, '--allow-ts-config', '--json'],
      { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
    );
    const first = JSON.parse(jsonRun.stdout);
    const second = JSON.parse(tsRun.stdout);
    assert.deepEqual(first.viewports, second.viewports);
    assert.deepEqual(
      first.viewports.map((viewport) => viewport.width),
      [390, 768],
    );
    assert.equal(first.url, url);
    assert.equal(second.url, url);
  } finally {
    await new Promise((done) => server.close(done));
  }
  process.stdout.write(
    'Packed config: schema, init, JSON-only safety, TS import, versions and paths PASS\n',
  );
} finally {
  for (const file of [json, ts, 'config-executed', '.gitignore']) await rm(file, { force: true });
  await rm('linked-output', { recursive: true, force: true });
  await rm('viewportable', { recursive: true, force: true });
}

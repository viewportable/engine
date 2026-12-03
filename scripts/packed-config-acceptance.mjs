import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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
  process.stdout.write(
    'Packed config: schema, init, JSON-only safety, TS import, versions and paths PASS\n',
  );
} finally {
  for (const file of [json, ts, 'config-executed']) await rm(file, { force: true });
}

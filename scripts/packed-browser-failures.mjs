import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyBrowserFailures(executable, cwd, env, browserCache) {
  if (process.platform !== 'linux') return;
  const files = await readdir(browserCache, { recursive: true });
  const shells = files.filter((file) => file.endsWith('/chrome-headless-shell'));
  assert.equal(shells.length, 1, 'Expected exactly one installed Linux Chromium headless shell');
  const shell = join(browserCache, shells[0]);
  const backup = shell + '.acceptance-original';
  await rename(shell, backup);
  try {
    for (const [diagnostic, code] of [
      [
        'error while loading shared libraries: libfixture.so: cannot open shared object file',
        'missing-system-dependencies',
      ],
      ['controlled launch failure', 'chromium-launch-failed'],
    ]) {
      // Replace only the isolated test executable, not a host or workspace browser.
      await writeFile(shell, "#!/bin/sh\nprintf '%s\\n' '" + diagnostic + "' >&2\nexit 127\n", {
        mode: 0o755,
      });
      const result = spawnSync(executable, ['doctor', '--json'], {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 2, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.ready, false);
      assert.equal(report.code, code, JSON.stringify(report));
      assert.ok(!result.stdout.includes(diagnostic), 'Raw launch diagnostics must not leak');
      assert.ok(!result.stderr.includes(diagnostic), 'Raw launch diagnostics must not leak');
      assert.match(report.message, /viewportable (?:install chromium|doctor)/);
    }
  } finally {
    await rm(shell, { force: true });
    await rename(backup, shell);
  }
  process.stdout.write('Packed doctor: controlled Linux process failure classifications OK\n');
}

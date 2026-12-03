import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineConfig, validateConfig } from '@viewportable/engine/config';
import { initializeConfig, loadViewportableConfig } from '../src/config.js';

describe('versioned config', () => {
  it('normalizes old JSON and rejects unsupported versions and nested unknown fields', () => {
    expect(validateConfig({}).configVersion).toBe(1);
    expect(defineConfig({ configVersion: 1, widths: [390] })).toEqual(
      validateConfig({ widths: [390] }),
    );
    expect(() => validateConfig({ configVersion: 2 })).toThrow('supported versions: 1');
    expect(() => validateConfig({ configVersion: 0 })).toThrow('Unsupported configVersion');
    expect(() =>
      validateConfig({ ignore: [{ type: 'wrapping', selector: '#a', typo: true }] }),
    ).toThrow('ignore.0');
  });

  it('validates explicit baseline state labels without accepting arbitrary state data', () => {
    const baseline = { directory: 'viewportable/baselines', state: 'checkout-empty-v1' };
    expect(validateConfig({ baseline }).baseline).toEqual(baseline);
    expect(() => validateConfig({ baseline: { ...baseline, state: 'token=secret' } })).toThrow(
      'baseline.state',
    );
  });

  it('refuses a linked gitignore before creating a configuration', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'viewportable-config-link-'));
    try {
      const target = path.join(cwd, 'ignore-target');
      await writeFile(target, 'untouched');
      await symlink(target, path.join(cwd, '.gitignore'));
      await expect(initializeConfig(cwd)).rejects.toThrow('linked or non-regular .gitignore');
      expect(await readFile(target, 'utf8')).toBe('untouched');
      expect((await loadViewportableConfig(undefined, { cwd })).path).toBeNull();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects ambiguity and executable config by default, and never overwrites a config', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'viewportable-config-version-'));
    try {
      await writeFile(path.join(cwd, '.gitignore'), 'node_modules/');
      const json = await initializeConfig(cwd);
      expect(await readFile(path.join(cwd, '.gitignore'), 'utf8')).toBe(
        'node_modules/\n.viewportable/\n',
      );
      expect((await loadViewportableConfig(undefined, { cwd })).config.configVersion).toBe(1);
      await expect(initializeConfig(cwd)).rejects.toThrow('already exists');
      const ts = path.join(cwd, 'viewportable.config.ts');
      await writeFile(ts, 'throw new Error("must not execute");');
      await expect(loadViewportableConfig(undefined, { cwd })).rejects.toThrow(
        'Multiple configuration',
      );
      await expect(loadViewportableConfig(ts)).rejects.toThrow(
        'TypeScript configuration is executable',
      );
      expect((await loadViewportableConfig(json)).config.configVersion).toBe(1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

import { appendFile, lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CONFIG_SCHEMA_URL,
  CONFIG_VERSION,
  validateConfig,
  type ViewportableConfig,
} from '@viewportable/engine/config';

export type {
  RouteDiscoveryConfig,
  RouteImpactRule,
  SuppressionRule,
  ViewportableConfig,
} from '@viewportable/engine/config';
export { suppressionRuleSchema } from '@viewportable/engine/config';

export const DEFAULT_CONFIG_FILENAME = 'viewportable.config.json';
export const TS_CONFIG_FILENAME = 'viewportable.config.ts';
// Read-only compatibility for existing local configs; never generate the old filename.
const LEGACY_CONFIG_FILENAME = 'slice.config.json';

export interface LoadedViewportableConfig {
  config: ViewportableConfig;
  path: string | null;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

export async function discoverConfigFiles(cwd = process.cwd()): Promise<string[]> {
  const found: string[] = [];
  for (const name of [DEFAULT_CONFIG_FILENAME, TS_CONFIG_FILENAME, LEGACY_CONFIG_FILENAME]) {
    const filename = path.resolve(cwd, name);
    try {
      await lstat(filename);
      found.push(filename);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }
  }
  return found;
}

export async function initializeConfig(cwd = process.cwd()): Promise<string> {
  const found = await discoverConfigFiles(cwd);
  if (found.length > 0) throw new Error('Configuration already exists; init will not overwrite it');
  const ignorePath = path.resolve(cwd, '.gitignore');
  let ignore = '';
  let ignoreExists = false;
  try {
    const entry = await lstat(ignorePath);
    if (!entry.isFile() || entry.nlink > 1) {
      throw new Error('Cannot initialize with a linked or non-regular .gitignore');
    }
    ignoreExists = true;
    ignore = await readFile(ignorePath, 'utf8');
  } catch (error) {
    if (!isEnoent(error)) throw error;
  }

  const filename = path.resolve(cwd, DEFAULT_CONFIG_FILENAME);
  const content = { $schema: CONFIG_SCHEMA_URL, configVersion: CONFIG_VERSION };
  await writeFile(filename, JSON.stringify(content, null, 2) + '\n', { flag: 'wx' });
  try {
    const rules = ignore.split(/\r?\n/).filter((line) => line.trim() !== '');
    if (rules.at(-1) !== '.viewportable/') {
      const prefix = ignore.length > 0 && !ignore.endsWith('\n') ? '\n' : '';
      await appendFile(ignorePath, prefix + '.viewportable/\n', {
        flag: ignoreExists ? 'a' : 'ax',
      });
    }
  } catch (error) {
    throw new Error(
      `Created ${filename}, but could not update .gitignore: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return filename;
}

export async function loadViewportableConfig(
  explicitPath?: string,
  options: { allowTypeScript?: boolean; cwd?: string } = {},
): Promise<LoadedViewportableConfig> {
  const cwd = options.cwd ?? process.cwd();
  const found = explicitPath ? [path.resolve(cwd, explicitPath)] : await discoverConfigFiles(cwd);
  if (found.length > 1) {
    throw new Error('Multiple configuration files found; use --config explicitly');
  }
  const configPath = found[0];
  if (!configPath) return { config: validateConfig({}), path: null };
  let parsed: unknown;
  if (configPath.endsWith('.ts')) {
    if (!options.allowTypeScript) {
      throw new Error(
        'TypeScript configuration is executable code; use JSON or explicitly pass --allow-ts-config for trusted local code',
      );
    }
    try {
      const module = await import(pathToFileURL(configPath).href);
      parsed = module.default;
    } catch (error) {
      throw new Error(
        `Could not load trusted TypeScript config at ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else if (configPath.endsWith('.json')) {
    let content: string;
    try {
      content = await readFile(configPath, 'utf8');
    } catch {
      throw new Error(`Could not read Viewportable Engine config at ${configPath}`);
    }
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error(`Invalid JSON in Viewportable Engine config at ${configPath}`);
    }
  } else {
    throw new Error('Configuration must be a .json or .ts file');
  }

  try {
    return { config: validateConfig(parsed), path: configPath };
  } catch (error) {
    throw new Error(
      `Invalid Viewportable Engine config at ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

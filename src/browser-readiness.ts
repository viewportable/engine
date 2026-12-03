import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export type BrowserFailureCode =
  | 'chromium-not-installed'
  | 'missing-system-dependencies'
  | 'chromium-launch-failed';

export class BrowserReadinessError extends Error {
  constructor(
    readonly code: BrowserFailureCode,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserReadinessError';
  }
}

export function browserReadinessError(error: unknown): BrowserReadinessError {
  if (error instanceof BrowserReadinessError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (
    /host system is missing|missing dependencies|shared libraries|cannot open shared object/i.test(
      message,
    )
  ) {
    return new BrowserReadinessError(
      'missing-system-dependencies',
      'Chromium system dependencies are unavailable. Run viewportable install chromium --with-deps, then viewportable doctor.',
    );
  }
  if (/executable (?:doesn't exist|does not exist)|playwright install/i.test(message)) {
    return new BrowserReadinessError(
      'chromium-not-installed',
      'Chromium is unavailable. Run viewportable install chromium, then viewportable doctor.',
    );
  }
  return new BrowserReadinessError(
    'chromium-launch-failed',
    'Chromium could not launch or initialize. Check browser permissions, resources and sandbox support; run viewportable doctor.',
  );
}

export function installChromium(withDeps: boolean): void {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('playwright/package.json')), 'cli.js');
  const args = [cli, 'install', ...(withDeps ? ['--with-deps'] : []), 'chromium'];
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    timeout: 300_000,
    killSignal: 'SIGKILL',
  });
  if (result.error || result.status !== 0) {
    throw new Error('Chromium installation failed. Review installer diagnostics and retry.');
  }
}

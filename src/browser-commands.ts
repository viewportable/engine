import { Command } from 'commander';
import { browserReadinessError, installChromium } from './browser-readiness.js';
import { launchBrowser } from './browser.js';

export async function runBrowserCommand(
  command: 'doctor' | 'install',
  args: string[],
): Promise<void> {
  if (command === 'doctor') {
    const doctor = new Command()
      .name('viewportable doctor')
      .description('Check Chromium readiness without downloading browsers')
      .option('--json', 'print machine-readable readiness')
      .exitOverride()
      .action(async ({ json }: { json?: boolean }) => {
        let result;
        try {
          const runtime = await launchBrowser({ width: 390, height: 900 });
          try {
            result = {
              ready: true as const,
              browser: 'chromium',
              version: runtime.browser.version(),
            };
          } finally {
            await runtime.browser.close();
          }
        } catch (error) {
          const failure = browserReadinessError(error);
          result = {
            ready: false as const,
            browser: 'chromium',
            code: failure.code,
            message: failure.message,
          };
        }
        if (json) {
          process.stdout.write(`${JSON.stringify(result)}\n`);
        } else {
          process.stdout.write(result.ready ? 'Chromium is ready.\n' : `${result.message}\n`);
        }
        process.exitCode = result.ready ? 0 : 2;
      });
    await doctor.parseAsync(args, { from: 'user' });
    return;
  }
  const install = new Command()
    .name('viewportable install')
    .argument('<browser>', 'browser to install (chromium)')
    .option('--with-deps', 'also install operating system dependencies')
    .exitOverride()
    .action((browser: string, options: { withDeps?: boolean }) => {
      if (browser !== 'chromium') throw new Error('Only Chromium is supported');
      installChromium(options.withDeps === true);
      process.exitCode = 0;
    });
  await install.parseAsync(args, { from: 'user' });
}

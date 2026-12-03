import { createHash } from 'node:crypto';
import type { Page } from 'playwright';

export const FONT_PROBE = 'generic-font-metrics-v1';

export async function fontEnvironmentDigest(page: Page): Promise<string> {
  // Measure only a fixed synthetic corpus in the blank browser, before app navigation.
  const metrics = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('Font metrics probe unavailable');
    const families = ['serif', 'sans-serif', 'monospace', 'system-ui'];
    const samples = ['Hamburgefontsiv 0123456789', 'Київ Åäö', '漢字かな', 'العربية', '🙂'];
    const values: number[] = [];
    for (const family of families) {
      for (const weight of [400, 700]) {
        context.font = weight + ' 32px ' + family;
        for (const sample of samples) {
          const metric = context.measureText(sample);
          values.push(
            metric.width,
            metric.actualBoundingBoxLeft,
            metric.actualBoundingBoxRight,
            metric.actualBoundingBoxAscent,
            metric.actualBoundingBoxDescent,
          );
        }
      }
    }
    return values;
  });
  if (metrics.length !== 200 || !metrics.every(Number.isFinite)) {
    throw new Error('Incomplete font environment metrics');
  }
  return createHash('sha256')
    .update(JSON.stringify([FONT_PROBE, metrics]))
    .digest('hex');
}

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const active =
  /^(?:src\/|packages\/engine\/src\/|packages\/engine\/package\.json$|scripts\/|test\/|apps\/|examples\/|\.github\/workflows\/|action\.yml$|package(?:-lock)?\.json$)/;
const retired =
  /@viewportable\/slice\b|\bSLICE_[A-Z_]+\b|\b(?:SliceConfig|LoadedSliceConfig|SliceResults|SliceCliError|loadSliceConfig|runSlice)\b|\bslice\.config\.json\b|\.slice(?:\/|['"`])|\bviewportable_(?:scan|compare)\b|\bviewportable-mcp\b|\bslice-(?:action|release|results|boundary)\b/;
const exceptions = new Map([
  ['src/config.ts', /const LEGACY_CONFIG_FILENAME/],
  ['src/compare/stored-baseline.ts', /Historical generated paths/],
  ['scripts/github-annotations.mjs', /Exclude historical generated reports/],
  ['scripts/golden-openings.mjs', /test:slice|SLICE_|brokenSource/],
]);
const failures = [];
for (const filename of files) {
  if (!active.test(filename) || filename === 'scripts/audit-naming.mjs') continue;
  if (/\.(?:png|jpg|ico|woff2?|pdf|zip)$/.test(filename)) continue;
  if (/(?:^|\/)slice(?:\.|-)/.test(filename)) failures.push(filename);
  const lines = readFileSync(filename, 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    if (retired.test(line) && !exceptions.get(filename)?.test(line)) {
      failures.push(`${filename}:${index + 1}: ${line.trim()}`);
    }
  }
}

if (failures.length > 0) {
  throw new Error(`Retired product naming in active files:\n${failures.join('\n')}`);
}
process.stdout.write('Active Viewportable naming audit passed\n');

import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { launchBrowser, type BrowserRuntime } from '../browser.js';
import { installStabilization } from '../stabilize.js';
import type { SurfaceSnapshot } from '../surface.js';
import type { LayoutNode } from '../types.js';
import { buildStructuralFindings } from './findings.js';
import { FONT_PROBE, fontEnvironmentDigest } from './font-environment.js';
import { aggregateStructuralChangeRanges } from './ranges.js';
import { redactedNodeKey, redactedNodeKeyForIndex } from './redacted-node-key.js';
import {
  navigateAndCapture,
  RequiredComparisonUnavailableError,
  type StructuralCompareReport,
  type StructuralCompareRunOptions,
} from './run.js';
import { attributeStructuralFindingSources } from './source-attribution.js';
import { compareStructuralSurfaces, type StructuralDiff } from './structural-diff.js';
import type { UnavailableReason } from '../engine.js';

export const DEFAULT_BASELINE_DIRECTORY = 'viewportable/baselines';
const BASELINE_FILENAME = 'chromium.json';
export const PROJECT_BASELINE_FILENAME = 'chromium.project.json';
const positive = z.number().int().positive();
const rect = z
  .object({
    x: z.number(),
    y: z.number(),
    width: z.number().nonnegative(),
    height: z.number().nonnegative(),
  })
  .strict();
const node = z
  .object({
    index: z.number().int().nonnegative(),
    parentIndex: z.number().int().min(-1),
    tagName: z.string(),
    attributes: z.record(z.string(), z.string()),
    rect,
    styles: z.object({ position: z.string().min(1), transform: z.string().min(1) }).strict(),
    paintOrder: z.number(),
    isVisible: z.boolean(),
    nthChild: positive,
  })
  .strict();
const surface = z
  .object({
    platform: z.literal('web'),
    viewport: z.object({ width: positive, height: positive }).strict(),
    capabilities: z.array(z.enum(['geometry', 'computed-styles', 'paint-order', 'tree'])),
    nodes: z.array(node).min(1),
  })
  .strict();
const provenanceSchema = z
  .object({
    engine: z.literal('chromium'),
    browserVersion: z.string().min(1),
    os: z.string(),
    arch: z.string(),
    collector: z.literal('cdp-structural-v1'),
    deviceScaleFactor: z.literal(1),
    targetKey: z.string().regex(/^[a-f0-9]{64}$/),
    readySelector: z.string().nullable(),
    waitMs: z.number().int().nonnegative(),
  })
  .strict();
const environmentSchema = z
  .object({
    nodeVersion: z.string().min(1),
    locale: z.string().min(1),
    timezone: z.string().min(1),
    devicePixelRatio: z.literal(1),
    stabilization: z.literal('fonts-ready-scroll-origin-v1'),
    fontProbe: z.literal(FONT_PROBE),
    fontMetricsDigest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const provenanceV2Schema = provenanceSchema
  .omit({ readySelector: true })
  .extend({
    readySelectorDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    environment: environmentSchema,
    stateDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .strict();
const baselineV1Schema = z
  .object({
    schemaVersion: z.literal('viewportable.structural-baseline.v1'),
    provenance: provenanceSchema,
    surfaces: z.array(surface).min(1),
  })
  .strict();
const baselineV2Schema = z
  .object({
    schemaVersion: z.literal('viewportable.structural-baseline.v2'),
    provenance: provenanceV2Schema,
    surfaces: z.array(surface).min(1),
  })
  .strict();
const redactedNode = node.extend({
  attributes: z.object({ 'aria-hidden': z.enum(['true', 'false']).optional() }).strict(),
  semanticKey: z
    .object({
      key: z.string().regex(/^sha256:[a-f0-9]{64}$/),
      quality: z.enum(['explicit', 'structural']),
    })
    .strict(),
});
const redactedSurface = surface.extend({ nodes: z.array(redactedNode).min(1) });
const baselineV3Schema = z
  .object({
    schemaVersion: z.literal('viewportable.structural-baseline.v3'),
    provenance: provenanceV2Schema,
    surfaces: z.array(redactedSurface).min(1),
  })
  .strict();
const baselineSchema = z.discriminatedUnion('schemaVersion', [
  baselineV1Schema,
  baselineV2Schema,
  baselineV3Schema,
]);
type Baseline = z.infer<typeof baselineSchema>;

const projectBaselineSchema = z.discriminatedUnion('schemaVersion', [
  z
    .object({
      schemaVersion: z.literal('viewportable.project-structural-baseline.v1'),
      routes: z.array(baselineV1Schema).min(1),
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal('viewportable.project-structural-baseline.v2'),
      routes: z.array(baselineV2Schema).min(1),
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal('viewportable.project-structural-baseline.v3'),
      routes: z.array(baselineV3Schema).min(1),
    })
    .strict(),
]);
type ProjectBaseline = z.infer<typeof projectBaselineSchema>;

export interface StoredProjectTarget {
  route: string;
  url: string;
  key: string;
}

export function storedProjectTargets(baseUrl: string, routes: string[]): StoredProjectTarget[] {
  targetKey(baseUrl);
  if (routes.length === 0) throw new Error('Stored project baselines require explicit routes');
  const origin = new URL(baseUrl).origin;
  const keys = new Set<string>();
  return routes.map((route) => {
    if (!/^\/(?!\/)/.test(route) || route.includes('\\')) {
      throw new Error('Stored project routes must be origin-relative paths');
    }
    const url = new URL(route, baseUrl);
    if (url.origin !== origin) throw new Error('Stored project route escaped the base origin');
    const key = targetKey(url.href);
    if (keys.has(key)) throw new Error('Duplicate normalized stored project route');
    keys.add(key);
    return { route, url: url.href, key };
  });
}

function targetKey(url: string): string {
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Stored baselines require an HTTP(S) URL without embedded credentials');
  }
  // Match the same route across different deployment origins without storing URL parameters.
  return createHash('sha256')
    .update(target.pathname + target.search + target.hash)
    .digest('hex');
}

function provenance(
  url: string,
  version: string,
  options: StructuralCompareRunOptions,
): z.infer<typeof provenanceSchema> {
  return {
    engine: 'chromium',
    browserVersion: version,
    os: process.platform,
    arch: process.arch,
    collector: 'cdp-structural-v1',
    deviceScaleFactor: 1,
    targetKey: targetKey(url),
    readySelector: options.readySelector ?? null,
    waitMs: options.waitMs,
  };
}

async function provenanceV2(
  url: string,
  runtime: BrowserRuntime,
  options: StructuralCompareRunOptions,
): Promise<z.infer<typeof provenanceV2Schema>> {
  const { readySelector, ...common } = provenance(url, runtime.browser.version(), options);
  // Read browser settings on the blank page before any candidate script can change them.
  const browserEnvironment = await runtime.page.evaluate(() => ({
    locale: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    devicePixelRatio: window.devicePixelRatio,
  }));
  return provenanceV2Schema.parse({
    ...common,
    readySelectorDigest:
      readySelector === null ? null : createHash('sha256').update(readySelector).digest('hex'),
    stateDigest:
      options.baselineState === undefined
        ? null
        : createHash('sha256').update(options.baselineState).digest('hex'),
    environment: {
      ...browserEnvironment,
      nodeVersion: process.version,
      stabilization: 'fonts-ready-scroll-origin-v1',
      fontProbe: FONT_PROBE,
      fontMetricsDigest: await fontEnvironmentDigest(runtime.page),
    },
  });
}

export function differingProvenance(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): string[] {
  return Object.keys(expected).flatMap((key) => {
    const left = expected[key];
    const right = actual[key];
    if (key === 'environment' && left && right) {
      const leftEnvironment = left as Record<string, unknown>;
      const rightEnvironment = right as Record<string, unknown>;
      const fields = differingProvenance(leftEnvironment, rightEnvironment);
      return fields.map((field) => key + '.' + field);
    }
    return left === right ? [] : [key];
  });
}

function minimalSurface(capture: SurfaceSnapshot<LayoutNode>): z.infer<typeof redactedSurface> {
  const nodesByIndex = new Map(capture.nodes.map((item) => [item.index, item]));
  // Derive identity before discarding authored identifiers, preserving matcher semantics.
  return redactedSurface.parse({
    platform: capture.platform,
    viewport: capture.viewport,
    capabilities: capture.capabilities,
    nodes: capture.nodes.map(
      ({
        index,
        parentIndex,
        tagName,
        attributes,
        rect,
        styles,
        paintOrder,
        isVisible,
        nthChild,
      }) => ({
        index,
        parentIndex,
        tagName,
        semanticKey: redactedNodeKeyForIndex(index, nodesByIndex),
        attributes:
          attributes['aria-hidden']?.toLowerCase() === 'true' ? { 'aria-hidden': 'true' } : {},
        rect,
        styles: Object.fromEntries(
          Object.entries(styles).filter(([key]) => ['position', 'transform'].includes(key)),
        ),
        paintOrder,
        isVisible,
        ...(nthChild === undefined ? {} : { nthChild }),
      }),
    ),
  });
}

function inside(first: string, second: string): boolean {
  const relative = path.relative(path.resolve(first), path.resolve(second));
  return (
    relative === '' ||
    (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
  );
}

function existingEntry(filename: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(filename);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function resolvedLocation(filename: string): string {
  const absolute = path.resolve(filename);
  if (existingEntry(absolute)) return realpathSync(absolute);
  const parent = path.dirname(absolute);
  if (parent === absolute) throw new Error('Cannot resolve baseline or output path');
  return path.join(resolvedLocation(parent), path.basename(absolute));
}

export function assertBaselineOutputSeparation(directory: string, out: string): void {
  const baselineLocation = resolvedLocation(directory);
  const outputLocation = resolvedLocation(out);
  if (
    inside(directory, out) ||
    inside(out, directory) ||
    inside(baselineLocation, outputLocation) ||
    inside(outputLocation, baselineLocation)
  ) {
    throw new Error('Baseline directory and generated output must not overlap');
  }

  const generatedDirectories = ['.viewportable', '.slice', '.release']; // Historical generated paths.
  for (const generated of generatedDirectories) {
    if (inside(generated, directory) || inside(resolvedLocation(generated), baselineLocation)) {
      throw new Error('Stored baselines must not live inside ignored generated output');
    }
  }
  for (const folder of [directory, out]) {
    const entry = existingEntry(folder);
    if (entry && !entry.isDirectory()) {
      throw new Error(`Baseline and output directories must be ordinary directories: ${folder}`);
    }
  }
  const routes = path.join(out, 'routes');
  const checkRouteArtifacts = (folder: string): void => {
    const entry = existingEntry(folder);
    if (!entry) return;
    if (!entry.isDirectory()) throw new Error(`Unsafe route artifact directory: ${folder}`);
    for (const child of readdirSync(folder)) {
      const filename = path.join(folder, child);
      const info = lstatSync(filename);
      if (info.isDirectory()) checkRouteArtifacts(filename);
      else if (!info.isFile() || info.nlink > 1) {
        throw new Error(`Unsafe linked route artifact: ${filename}`);
      }
    }
  };
  checkRouteArtifacts(routes);
  for (const filename of [
    path.join(directory, BASELINE_FILENAME),
    path.join(directory, PROJECT_BASELINE_FILENAME),
    path.join(out, 'results.json'),
    path.join(out, 'project-results.json'),
    path.join(out, 'project-compare-results.json'),
    path.join(out, 'structural-diff.json'),
    path.join(out, 'agent-evidence.json'),
  ]) {
    const entry = existingEntry(filename);
    if (entry && (!entry.isFile() || entry.nlink > 1)) {
      throw new Error(`Baseline and report files must be ordinary, unlinked files: ${filename}`);
    }
  }
}

async function readBaseline(directory: string): Promise<Baseline> {
  const filename = path.join(directory, BASELINE_FILENAME);
  try {
    return baselineSchema.parse(JSON.parse(await readFile(filename, 'utf8')));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot read stored baseline at ${filename}: ${reason}. Run viewportable baseline update on an approved revision.`,
    );
  }
}

function validateMatrix(baseline: Baseline, options: StructuralCompareRunOptions): void {
  if (baseline.schemaVersion === 'viewportable.structural-baseline.v1' && options.baselineState) {
    throw new Error(
      'V1 baseline does not attest application state; update on an approved revision',
    );
  }
  const widths = baseline.surfaces.map((capture) => capture.viewport.width);
  if (
    widths.length !== options.widths.length ||
    new Set(widths).size !== widths.length ||
    options.widths.some((width) => !widths.includes(width)) ||
    baseline.surfaces.some((capture) => capture.viewport.height !== options.height)
  ) {
    throw new Error(
      'Stored baseline viewport matrix differs from requested matrix; update on an approved revision',
    );
  }
  for (const capture of baseline.surfaces) {
    const indices = new Set(capture.nodes.map((item) => item.index));
    if (
      indices.size !== capture.nodes.length ||
      capture.nodes.some(
        (item) =>
          item.parentIndex !== -1 &&
          (!indices.has(item.parentIndex) || item.parentIndex >= item.index),
      ) ||
      ['geometry', 'computed-styles', 'tree'].some(
        (capability) => !capture.capabilities.some((value) => value === capability),
      )
    ) {
      throw new Error('Stored baseline has incomplete structural evidence');
    }
  }
}

async function captureStoredBaseline(
  url: string,
  options: StructuralCompareRunOptions,
): Promise<z.infer<typeof baselineV3Schema>> {
  const runtime = await launchBrowser({ width: options.widths[0] ?? 320, height: options.height });
  try {
    const captureProvenance = await provenanceV2(url, runtime, options);
    await installStabilization(runtime.context);
    const captures = await navigateAndCapture(runtime, url, options, true);
    const baseline = baselineV3Schema.parse({
      schemaVersion: 'viewportable.structural-baseline.v3',
      provenance: captureProvenance,
      surfaces: [...captures.values()].map(minimalSurface),
    });
    validateMatrix(baseline, options);
    return baseline;
  } finally {
    await runtime.browser.close();
  }
}

async function writeBaselineFile(
  directory: string,
  basename: string,
  baseline: Baseline | ProjectBaseline,
): Promise<string> {
  await mkdir(directory, { recursive: true });
  const filename = path.join(directory, basename);
  const entry = existingEntry(filename);
  if (entry && (!entry.isFile() || entry.nlink > 1)) {
    throw new Error('Baseline must be an ordinary, unlinked file');
  }
  const temporary = path.join(directory, `.${basename}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(baseline, null, 2)}\n`, { flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return filename;
}

export async function updateStoredBaseline(
  url: string,
  directory: string,
  options: StructuralCompareRunOptions,
): Promise<string> {
  const baseline = await captureStoredBaseline(url, options);
  return writeBaselineFile(directory, BASELINE_FILENAME, baseline);
}

export async function updateProjectStoredBaseline(
  baseUrl: string,
  routes: string[],
  directory: string,
  options: StructuralCompareRunOptions,
): Promise<string> {
  const targets = storedProjectTargets(baseUrl, routes);
  const captures: z.infer<typeof baselineV3Schema>[] = [];
  for (const target of targets) {
    captures.push(await captureStoredBaseline(target.url, options));
  }
  // Publish once, after every route has been captured successfully.
  const baseline = projectBaselineSchema.parse({
    schemaVersion: 'viewportable.project-structural-baseline.v3',
    routes: captures.sort((a, b) => a.provenance.targetKey.localeCompare(b.provenance.targetKey)),
  });
  return writeBaselineFile(directory, PROJECT_BASELINE_FILENAME, baseline);
}

export function validateProjectStoredBaseline(
  input: unknown,
  targets: StoredProjectTarget[],
  options: StructuralCompareRunOptions,
): Map<string, Baseline> {
  const baseline = projectBaselineSchema.parse(input);
  const byKey = new Map(baseline.routes.map((item) => [item.provenance.targetKey, item]));
  if (
    byKey.size !== baseline.routes.length ||
    byKey.size !== targets.length ||
    targets.some((target) => !byKey.has(target.key))
  ) {
    throw new Error('Stored project baseline route set differs; update on an approved revision');
  }
  for (const item of byKey.values()) validateMatrix(item, options);
  return byKey;
}

interface ProjectStoredCompareResult {
  route: string;
  url: string;
  report: StructuralCompareReport | null;
  error: string | null;
  diagnostic?: {
    completed: StructuralDiff[];
    unavailable: Map<number, UnavailableReason>;
    infrastructureFailure: boolean;
    durationMs: number;
  };
}

export async function runProjectStoredCompare(
  directory: string,
  baseUrl: string,
  routes: string[],
  options: StructuralCompareRunOptions,
  collectCoverage = false,
): Promise<ProjectStoredCompareResult[]> {
  const targets = storedProjectTargets(baseUrl, routes);
  const filename = path.join(directory, PROJECT_BASELINE_FILENAME);
  const entry = existingEntry(filename);
  if (!entry?.isFile() || entry.nlink > 1) {
    throw new Error(
      'Missing or unsafe project baseline; run viewportable baseline update on an approved revision',
    );
  }
  const baselines = validateProjectStoredBaseline(
    JSON.parse(await readFile(filename, 'utf8')),
    targets,
    options,
  );
  const results: ProjectStoredCompareResult[] = [];
  for (const target of targets) {
    const baseline = baselines.get(target.key);
    if (!baseline) throw new Error('Missing validated project baseline route');
    const startedAt = Date.now();
    const completed: StructuralDiff[] = [];
    const unavailable = new Map<number, UnavailableReason>();
    const routeOptions: StructuralCompareRunOptions = collectCoverage
      ? {
          ...options,
          onCompletedViewport: (diff) => completed.push(structuredClone(diff)),
          onUnavailableViewport: (width, reason) => {
            unavailable.set(width, reason);
          },
        }
      : options;
    try {
      const report = await compareStoredBaseline(baseline, filename, target.url, routeOptions);
      results.push({ route: target.route, url: target.url, report, error: null });
    } catch (error) {
      results.push({
        route: target.route,
        url: target.url,
        report: null,
        error: (error instanceof Error ? error.message : String(error)) || 'Comparison failed',
        ...(collectCoverage
          ? {
              diagnostic: {
                completed,
                unavailable,
                infrastructureFailure: !(error instanceof RequiredComparisonUnavailableError),
                durationMs: Date.now() - startedAt,
              },
            }
          : {}),
      });
    }
  }
  return results;
}

export async function runStoredCompare(
  directory: string,
  candidateUrl: string,
  options: StructuralCompareRunOptions,
): Promise<StructuralCompareReport> {
  const baseline = await readBaseline(directory);
  return compareStoredBaseline(
    baseline,
    path.join(directory, BASELINE_FILENAME),
    candidateUrl,
    options,
  );
}

async function compareStoredBaseline(
  baseline: Baseline,
  filename: string,
  candidateUrl: string,
  options: StructuralCompareRunOptions,
): Promise<StructuralCompareReport> {
  const startedAt = Date.now();
  validateMatrix(baseline, options);
  if (baseline.provenance.targetKey !== targetKey(candidateUrl)) {
    throw new Error('Stored baseline target route differs from candidate route');
  }
  const runtime = await launchBrowser({ width: options.widths[0] ?? 320, height: options.height });
  try {
    const actual =
      baseline.schemaVersion === 'viewportable.structural-baseline.v1'
        ? provenance(candidateUrl, runtime.browser.version(), options)
        : await provenanceV2(candidateUrl, runtime, options);
    const differences = differingProvenance(baseline.provenance, actual);
    if (differences.length > 0) {
      throw new Error(
        `Stored baseline provenance differs (${differences.join(', ')}); capture and compare in a matching environment`,
      );
    }
    await installStabilization(runtime.context);
    const redacted = baseline.schemaVersion === 'viewportable.structural-baseline.v3';
    const completed = new Map<number, ReturnType<typeof compareStructuralSurfaces>>();
    const compareSample = (candidate: SurfaceSnapshot<LayoutNode>) => {
      const stored = baseline.surfaces.find(
        (item) => item.viewport.width === candidate.viewport.width,
      );
      if (!stored) throw new Error('Missing stored capture');
      if (baseline.schemaVersion === 'viewportable.structural-baseline.v3') {
        const keys = new Map(
          baseline.surfaces
            .find((item) => item.viewport.width === stored.viewport.width)
            ?.nodes.map((item) => [item.index, item.semanticKey]),
        );
        return compareStructuralSurfaces(
          stored,
          candidate,
          (item) => keys.get(item.index) ?? null,
          redactedNodeKey,
        );
      }
      return compareStructuralSurfaces(stored, candidate);
    };
    const candidateCaptures = await navigateAndCapture(
      runtime,
      candidateUrl,
      options,
      true,
      (sample) => {
        const diff = compareSample(sample);
        completed.set(sample.viewport.width, diff);
        options.onCompletedViewport?.(diff);
      },
    );
    if (completed.size !== options.widths.length && options.onUnavailableViewport) {
      throw new RequiredComparisonUnavailableError('Required comparison evaluation unavailable');
    }
    const viewports = baseline.surfaces.map((stored) => {
      const diff = completed.get(stored.viewport.width);
      if (!diff) throw new Error('Missing candidate capture');
      return diff;
    });
    const ranges = aggregateStructuralChangeRanges(viewports);
    const findings = buildStructuralFindings(ranges);
    await attributeStructuralFindingSources({
      page: runtime.page,
      cdp: runtime.cdp,
      candidateCaptures,
      findings,
      height: options.height,
      waitMs: options.waitMs,
      ...(redacted ? { resolveKey: redactedNodeKey } : {}),
    });
    const introducedChanges = viewports.reduce(
      (sum, viewport) =>
        sum + viewport.changes.filter((change) => change.direction === 'introduced').length,
      0,
    );
    const resolvedChanges = viewports.reduce(
      (sum, viewport) =>
        sum + viewport.changes.filter((change) => change.direction === 'resolved').length,
      0,
    );
    return {
      version: 1,
      baselineUrl: filename,
      baselineMode: 'stored',
      baselinePath: filename,
      candidateUrl,
      timestamp: new Date().toISOString(),
      userAgent: `Chromium/${runtime.browser.version()}`,
      summary: {
        viewportsChecked: viewports.length,
        matchedNodes: viewports.reduce((sum, viewport) => sum + viewport.matchedNodes, 0),
        introducedChanges,
        resolvedChanges,
        totalChanges: introducedChanges + resolvedChanges,
        introducedRanges: ranges.filter((range) => range.direction === 'introduced').length,
        resolvedRanges: ranges.filter((range) => range.direction === 'resolved').length,
        totalRanges: ranges.length,
        exactBoundaries: 0,
        boundaryProbes: 0,
        durationMs: Date.now() - startedAt,
      },
      viewports,
      ranges,
      findings,
    };
  } finally {
    await runtime.browser.close();
  }
}

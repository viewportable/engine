import type { BrowserRuntime } from '../browser.js';
import { launchBrowser } from '../browser.js';
import { captureBrowserSurfaceForEvaluation } from '../capture.js';
import {
  assertCompleteStructuralCapture,
  StructuralCaptureUnavailableError,
  type UnavailableReason,
} from '../engine.js';
import { installStabilization, stabilizeViewport } from '../stabilize.js';
import type { SurfaceSnapshot } from '../surface.js';
import type { LayoutNode } from '../types.js';
import { refineIntroducedStructuralRangeBoundaries } from './boundaries.js';
import { buildStructuralFindings, type StructuralFinding } from './findings.js';
import { attributeStructuralFindingSources } from './source-attribution.js';
import {
  aggregateStructuralChangeRanges,
  structuralChangeFingerprint,
  type StructuralChangeRange,
} from './ranges.js';
import { compareStructuralSurfaces, type StructuralDiff } from './structural-diff.js';

export interface StructuralCompareRunOptions {
  widths: number[];
  height: number;
  waitMs: number;
  timeoutMs: number;
  boundary: boolean;
  readySelector?: string;
  baselineState?: string;
  onCompletedViewport?: (diff: StructuralDiff) => void;
  onUnavailableViewport?: (width: number, reason: UnavailableReason) => void;
}

export class RequiredComparisonUnavailableError extends Error {}

export interface StructuralCompareReport {
  version: 1;
  baselineUrl: string;
  baselineMode?: 'stored';
  baselinePath?: string;
  candidateUrl: string;
  timestamp: string;
  userAgent: string;
  summary: {
    viewportsChecked: number;
    matchedNodes: number;
    introducedChanges: number;
    resolvedChanges: number;
    totalChanges: number;
    introducedRanges: number;
    resolvedRanges: number;
    totalRanges: number;
    exactBoundaries: number;
    boundaryProbes: number;
    durationMs: number;
  };
  viewports: StructuralDiff[];
  ranges: StructuralChangeRange[];
  findings: StructuralFinding[];
}

async function captureCompleteStructuralSurface(
  runtime: BrowserRuntime,
  width: number,
  height: number,
): Promise<SurfaceSnapshot<LayoutNode>> {
  const { surface, documentsObserved } = await captureBrowserSurfaceForEvaluation(runtime.cdp, {
    width,
    height,
  });
  assertCompleteStructuralCapture(surface.capabilities, documentsObserved, surface.nodes.length);
  return surface;
}

export async function navigateAndCapture(
  runtime: BrowserRuntime,
  url: string,
  options: StructuralCompareRunOptions,
  requireComplete = false,
  onCapture?: (surface: SurfaceSnapshot<LayoutNode>) => void,
): Promise<Map<number, SurfaceSnapshot<LayoutNode>>> {
  const response = await runtime.page.goto(url, { timeout: options.timeoutMs });
  if (requireComplete && !response?.ok()) {
    throw new Error(`Could not capture page: HTTP ${response?.status() ?? 'no response'}`);
  }
  const assertRequestedPage = () => {
    if (requireComplete && new URL(runtime.page.url()).href !== new URL(url).href) {
      throw new Error('Stored baseline capture navigated away from the requested URL');
    }
  };
  assertRequestedPage();

  if (options.readySelector) {
    await runtime.page.waitForSelector(options.readySelector, {
      state: 'visible',
      timeout: options.timeoutMs,
    });
  }

  const assertState = async () => {
    if (!requireComplete || options.baselineState === undefined) return;
    const observed = await runtime.page.locator('html').getAttribute('data-viewportable-state');
    if (observed !== options.baselineState) {
      throw new Error('Stored baseline application state marker missing or incompatible');
    }
  };
  const captures = new Map<number, SurfaceSnapshot<LayoutNode>>();

  for (const width of options.widths) {
    await stabilizeViewport(runtime.page, width, options.height, options.waitMs);
    assertRequestedPage();
    await assertState();
    let capture: SurfaceSnapshot<LayoutNode>;
    try {
      capture = await captureCompleteStructuralSurface(runtime, width, options.height);
    } catch (error) {
      if (!(error instanceof StructuralCaptureUnavailableError) || !options.onUnavailableViewport) {
        throw error;
      }
      await assertState();
      assertRequestedPage();
      options.onUnavailableViewport(width, error.reason);
      continue;
    }
    await assertState();
    assertRequestedPage();
    if (requireComplete && capture.nodes.length === 0) {
      throw new Error(`Empty structural capture for viewport ${width}px`);
    }
    captures.set(width, capture);
    onCapture?.(capture);
  }

  return captures;
}

async function captureStructuralDiffAtWidth(
  baselineRuntime: BrowserRuntime,
  candidateRuntime: BrowserRuntime,
  width: number,
  options: StructuralCompareRunOptions,
): Promise<StructuralDiff> {
  await Promise.all([
    stabilizeViewport(baselineRuntime.page, width, options.height, options.waitMs),
    stabilizeViewport(candidateRuntime.page, width, options.height, options.waitMs),
  ]);

  const [baseline, candidate] = await Promise.all([
    captureCompleteStructuralSurface(baselineRuntime, width, options.height),
    captureCompleteStructuralSurface(candidateRuntime, width, options.height),
  ]);

  return compareStructuralSurfaces(baseline, candidate);
}

export async function runStructuralCompare(
  baselineUrl: string,
  candidateUrl: string,
  options: StructuralCompareRunOptions,
): Promise<StructuralCompareReport> {
  const startedAt = Date.now();
  const runtime = await launchBrowser({
    width: options.widths[0] ?? 320,
    height: options.height,
  });

  try {
    await installStabilization(runtime.context);

    const candidatePage = await runtime.context.newPage();
    const candidateCdp = await runtime.context.newCDPSession(candidatePage);
    const candidateRuntime: BrowserRuntime = {
      browser: runtime.browser,
      context: runtime.context,
      page: candidatePage,
      cdp: candidateCdp,
    };

    const baselineSamples = new Map<number, SurfaceSnapshot<LayoutNode>>();
    const candidateSamples = new Map<number, SurfaceSnapshot<LayoutNode>>();
    const completed = new Map<number, StructuralDiff>();
    const observe = (surface: SurfaceSnapshot<LayoutNode>, side: 'baseline' | 'candidate') => {
      const width = surface.viewport.width;
      (side === 'baseline' ? baselineSamples : candidateSamples).set(width, surface);
      const baseline = baselineSamples.get(width);
      const candidate = candidateSamples.get(width);
      if (baseline && candidate && !completed.has(width)) {
        const diff = compareStructuralSurfaces(baseline, candidate);
        completed.set(width, diff);
        options.onCompletedViewport?.(diff);
      }
    };
    const [baselineResult, candidateResult] = await Promise.allSettled([
      navigateAndCapture(runtime, baselineUrl, options, false, (surface) =>
        observe(surface, 'baseline'),
      ),
      navigateAndCapture(candidateRuntime, candidateUrl, options, false, (surface) =>
        observe(surface, 'candidate'),
      ),
    ]);
    // Wait for both capture loops to settle before closing the shared browser.
    if (baselineResult.status === 'rejected') throw baselineResult.reason;
    if (candidateResult.status === 'rejected') throw candidateResult.reason;
    const candidateCaptures = candidateResult.value;
    if (completed.size !== options.widths.length && options.onUnavailableViewport) {
      throw new RequiredComparisonUnavailableError('Required comparison evaluation unavailable');
    }
    const viewports = options.widths.map((width) => {
      const diff = completed.get(width);
      if (!diff) throw new Error(`Missing structural capture for viewport ${width}px`);
      return diff;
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

    let ranges = aggregateStructuralChangeRanges(viewports);
    let boundaryProbes = 0;

    if (options.boundary) {
      const diffByWidth = new Map<number, Promise<StructuralDiff>>(
        viewports.map((viewport) => [viewport.viewport.width, Promise.resolve(viewport)]),
      );
      let probeQueue: Promise<void> = Promise.resolve();

      const diffAtWidth = (width: number): Promise<StructuralDiff> => {
        const existing = diffByWidth.get(width);
        if (existing) return existing;

        boundaryProbes += 1;
        const scheduled = probeQueue.then(() =>
          captureStructuralDiffAtWidth(runtime, candidateRuntime, width, options),
        );
        probeQueue = scheduled.then(
          () => undefined,
          () => undefined,
        );
        diffByWidth.set(width, scheduled);
        return scheduled;
      };

      ranges = await refineIntroducedStructuralRangeBoundaries(
        ranges,
        viewports,
        async (width, fingerprint) => {
          const diff = await diffAtWidth(width);
          return diff.changes.some((change) => structuralChangeFingerprint(change) === fingerprint);
        },
      );
    }

    const introducedRanges = ranges.filter((range) => range.direction === 'introduced').length;
    const resolvedRanges = ranges.filter((range) => range.direction === 'resolved').length;
    const exactBoundaries = ranges.reduce((sum, range) => sum + range.boundaries.length, 0);
    const findings = buildStructuralFindings(ranges);

    await attributeStructuralFindingSources({
      page: candidateRuntime.page,
      cdp: candidateRuntime.cdp,
      candidateCaptures,
      findings,
      height: options.height,
      waitMs: options.waitMs,
    });

    return {
      version: 1,
      baselineUrl,
      candidateUrl,
      timestamp: new Date().toISOString(),
      userAgent: `Chromium/${runtime.browser.version()}`,
      summary: {
        viewportsChecked: viewports.length,
        matchedNodes: viewports.reduce((sum, viewport) => sum + viewport.matchedNodes, 0),
        introducedChanges,
        resolvedChanges,
        totalChanges: introducedChanges + resolvedChanges,
        introducedRanges,
        resolvedRanges,
        totalRanges: ranges.length,
        exactBoundaries,
        boundaryProbes,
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

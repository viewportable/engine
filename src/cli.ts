#!/usr/bin/env node
import { Command, CommanderError } from 'commander';
import type { CDPSession, Page } from 'playwright';
import pc from 'picocolors';
import {
  documentOverflowsHorizontally,
  getDocumentMetrics,
  launchBrowser,
  type DocumentMetrics,
} from './browser.js';
import { groupWrappingIssues } from './analyze/wrapping-group.js';
import { assessWrappingReflow } from './analyze/wrapping-reflow.js';
import { detectWrappingTransitions } from './analyze/wrapping.js';
import { renderStructuralCompareReport } from './compare/render.js';
import { writeStructuralCompareReport } from './compare/report.js';
import {
  runStructuralCompare,
  RequiredComparisonUnavailableError,
  type StructuralCompareReport,
} from './compare/run.js';
import { persistPartialComparisonEvidence } from './compare/partial-evidence.js';
import type { StructuralDiff } from './compare/structural-diff.js';
import {
  assertBaselineOutputSeparation,
  DEFAULT_BASELINE_DIRECTORY,
  runStoredCompare,
  updateStoredBaseline,
  updateProjectStoredBaseline,
} from './compare/stored-baseline.js';
import { compareStoredProject, compareStoredProjectV6 } from './compare/project-stored-compare.js';
import {
  initializeConfig,
  loadViewportableConfig,
  type ViewportableConfig,
  type SuppressionRule,
} from './config.js';
import { planProjectScope } from './changed-scope.js';
import { findUniqueCssSource } from './css-source.js';
import { findCssSourceLocation } from './css-source-location.js';
import { findAuthoredCssSourceLocation } from './css-source-map.js';
import {
  assertCompleteLegacyScanCoverage,
  assertLegacyScanCapture,
  captureBrowserSurfaceForEvaluation,
  ScanEvaluation,
  ComparisonEvaluation,
  SCAN_VIEWPORT_CHECKS,
  unavailableScanChecks,
  type ScanViewportCheck,
  type UnavailableReason,
  findBoundary,
  fixedElementCollisionDetector,
  fixedContentOcclusionDetector,
  horizontalOverflowDetector,
  runDetector,
} from './engine.js';
import { diagnoseHorizontalOverflowRoot } from './diagnose.js';
import { groupHorizontalOverflow } from './grouping.js';
import { writeResults } from './report.js';
import { persistPartialScanEvidence } from './partial-scan-evidence.js';
import {
  createEvidenceOutputDirectory,
  parseEvidenceVersion,
  writeNegotiatedAgentEvidence,
  type EvidenceVersion,
} from './contracts/write-agent-evidence.js';
import type { AgentEvidenceV6 } from './contracts/agent-evidence-v6.js';
import { runProjectScan, runProjectScanV6 } from './project-scan.js';
import type { ProjectEvidenceV6 } from './contracts/project-evidence-v6.js';
import { discoverProjectRoutes } from './route-discovery.js';
import { writeElementProtrusionResearch } from './research/element-protrusion-output.js';
import { writeSmallRangeOverlapResearch } from './research/small-range-output.js';
import { buildStableSelector, makePageUniquenessCheck } from './selector.js';
import { installStabilization, stabilizeViewport } from './stabilize.js';
import { partitionSuppressedIssues } from './suppress.js';
import type { SurfaceSnapshot } from './surface.js';
import type {
  BoundaryResult,
  CssSourceReference,
  HorizontalOverflowIssue,
  HorizontalOverflowRootCause,
  Issue,
  LayoutNode,
  RootCause,
  RootCauseBoundary,
  RootCauseDiagnosis,
  RootCauseObservation,
  EngineResults,
  ViewportResult,
  WrappingIssue,
  WrappingRootCause,
} from './types.js';

const DEFAULT_WIDTHS = [320, 375, 390, 430, 768, 1024, 1280, 1440];
const DEFAULT_HEIGHT = 900;
const DEFAULT_WAIT_MS = 300;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_OUT_DIR = '.viewportable';

interface CliOptions {
  widths: string;
  height: string;
  out: string;
  json: boolean;
  boundary: boolean;
  timeout: string;
  wait: string;
  researchSmallRangeOverlap: boolean;
  researchElementProtrusion: boolean;
  baselineUrl?: string;
  baselineDir?: string;
  readySelector?: string;
  config?: string;
  allowTsConfig?: boolean;
  changedFile: string[];
  evidenceVersion: EvidenceVersion;
}

interface RunOptions extends CliOptions {
  suppressions: SuppressionRule[];
  baselineState?: string;
}

interface BoundaryDisplay {
  result: BoundaryResult;
  rangeStart: number;
  rangeEnd: number;
}

interface RootCauseBoundaryResult extends RootCauseBoundary {
  rootCauseId: string;
}

interface CapturedRootCause extends RootCauseObservation {
  id: string;
  selector: string;
  tagName: string;
  side: 'right' | 'left';
  diagnosis?: RootCauseDiagnosis;
}

interface CaptureResult {
  unavailable: Map<ScanViewportCheck, UnavailableReason>;
  surface: SurfaceSnapshot<LayoutNode>;
  issues: Issue[];
  suppressedIssues: Issue[];
  rootCauses: CapturedRootCause[];
}

interface RawCaptureResult {
  issues: Issue[];
  rootCauses: CapturedRootCause[];
}

class ViewportableCliError extends Error {}
class RequiredEvaluationUnavailableError extends Error {}

function parsePositiveInteger(value: string, name: string, allowZero = false): number {
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && (allowZero ? parsed >= 0 : parsed > 0);

  if (!valid) {
    throw new ViewportableCliError(
      `${name} must be ${allowZero ? 'a non-negative' : 'a positive'} integer`,
    );
  }

  return parsed;
}

function collectChangedFile(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parseWidths(value: string): number[] {
  const widths = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => parsePositiveInteger(part, '--widths'));

  if (widths.length === 0) {
    throw new ViewportableCliError('--widths must contain at least one width');
  }

  return [...new Set(widths)];
}

function optionFromConfig<T>(
  command: Command,
  name: string,
  cliValue: T,
  configValue: T | undefined,
): T {
  return command.getOptionValueSource(name) === 'cli' ? cliValue : (configValue ?? cliValue);
}

function resolveRunOptions(
  command: Command,
  options: CliOptions,
  config: ViewportableConfig,
): RunOptions {
  return {
    ...options,
    widths: optionFromConfig(command, 'widths', options.widths, config.widths?.join(',')),
    height: optionFromConfig(
      command,
      'height',
      options.height,
      config.height === undefined ? undefined : String(config.height),
    ),
    out: optionFromConfig(command, 'out', options.out, config.out),
    boundary: optionFromConfig(command, 'boundary', options.boundary, config.boundary),
    timeout: optionFromConfig(
      command,
      'timeout',
      options.timeout,
      config.timeout === undefined ? undefined : String(config.timeout),
    ),
    wait: optionFromConfig(
      command,
      'wait',
      options.wait,
      config.wait === undefined ? undefined : String(config.wait),
    ),
    readySelector: optionFromConfig(
      command,
      'readySelector',
      options.readySelector,
      config.readySelector,
    ),
    suppressions: config.ignore,
    ...(config.baseline?.state ? { baselineState: config.baseline.state } : {}),
  };
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function renderIssue(issue: Issue): string {
  if (issue.type === 'fixed-element-collision') {
    return (
      `${truncate(issue.selector, 42)} overlaps ${truncate(issue.otherSelector, 42)} | ` +
      `${issue.overlapWidthPx}x${issue.overlapHeightPx}px`
    );
  }

  if (issue.type === 'fixed-content-occlusion') {
    return (
      `${truncate(issue.selector, 38)} covers ${truncate(issue.targetSelector, 38)} | ` +
      `${issue.targetCoveragePct}% (${issue.overlapWidthPx}x${issue.overlapHeightPx}px)`
    );
  }

  if (issue.type === 'wrapping') {
    return (
      `${truncate(issue.selector, 48)} wraps below siblings | ` +
      `${issue.evidence.stableSiblingCount} stay / ${issue.evidence.currentRowSize} wrap`
    );
  }

  return `${truncate(issue.selector, 60)} overflows ${issue.side} by ${issue.overflowPx}px`;
}

function renderTable(
  url: string,
  viewports: ViewportResult[],
  rootCauses: RootCause[],
  boundaries: BoundaryDisplay[],
  outputPath: string,
  durationMs: number,
): void {
  const colors = pc.createColors(Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);

  process.stdout.write(`\n  Viewportable Engine | ${url}\n\n`);

  for (const viewport of viewports) {
    const width = String(viewport.width).padEnd(6, ' ');

    if (viewport.status === 'pass') {
      const suppressed =
        viewport.suppressedIssues.length > 0
          ? ` | ${viewport.suppressedIssues.length} suppressed`
          : '';
      process.stdout.write(`  ${width}${colors.green('PASS')}${suppressed}\n`);
      continue;
    }

    const rootsAtWidth = rootCauses.filter((rootCause) =>
      rootCause.observations.some((observation) => observation.viewportWidth === viewport.width),
    );

    const groupedIssueIds = new Set(
      rootsAtWidth.flatMap(
        (rootCause) =>
          rootCause.observations.find((observation) => observation.viewportWidth === viewport.width)
            ?.issueIds ?? [],
      ),
    );
    const ungroupedIssues = viewport.issues.filter((issue) => !groupedIssueIds.has(issue.id));

    if (rootsAtWidth.length === 0) {
      const [first, ...rest] = viewport.issues;
      if (!first) {
        process.stdout.write(`  ${width}${colors.red('FAIL')}\n`);
        continue;
      }

      process.stdout.write(`  ${width}${colors.red('FAIL')}  ${renderIssue(first)}\n`);
      for (const issue of rest) {
        process.stdout.write(`        ${renderIssue(issue)}\n`);
      }
      continue;
    }

    let firstLine = true;

    for (const rootCause of rootsAtWidth) {
      if (rootCause.type === 'horizontal-overflow') {
        const observation = rootCause.observations.find(
          (candidate) => candidate.viewportWidth === viewport.width,
        );
        if (!observation) continue;

        const text =
          `${truncate(rootCause.selector, 60)} overflows ${rootCause.side} by ` +
          `${observation.overflowPx}px | ${observation.issueIds.length} affected elements`;

        if (firstLine) {
          process.stdout.write(`  ${width}${colors.red('FAIL')}  ${text}\n`);
          firstLine = false;
        } else {
          process.stdout.write(`        ${text}\n`);
        }

        if (rootCause.diagnosis) {
          process.stdout.write(
            `        reason: ${rootCause.diagnosis.property}: ${rootCause.diagnosis.value} | ` +
              `${observation.computedWidthPx}px wide vs ${observation.availableWidthPx}px available\n`,
          );
        }

        const evidence = viewport.issues.filter(
          (issue): issue is HorizontalOverflowIssue =>
            issue.type === 'horizontal-overflow' && issue.rootCauseId === rootCause.id,
        );
        for (const issue of evidence.slice(0, 2)) {
          process.stdout.write(`        evidence: ${renderIssue(issue)}\n`);
        }
        if (evidence.length > 2) {
          process.stdout.write(`        evidence: +${evidence.length - 2} more\n`);
        }
        continue;
      }

      const observation = rootCause.observations.find(
        (candidate) => candidate.viewportWidth === viewport.width,
      );
      if (!observation) continue;

      const reviewText =
        rootCause.assessment.classification === 'authored-reflow-candidate'
          ? ' | review: authored reflow candidate'
          : '';
      const text =
        `${truncate(rootCause.selector, 60)} wraps ${observation.wrappedSiblingCount} sibling` +
        `${observation.wrappedSiblingCount === 1 ? '' : 's'} | ` +
        `${observation.stableSiblingCount} stay${reviewText}`;

      if (firstLine) {
        process.stdout.write(`  ${width}${colors.red('FAIL')}  ${text}\n`);
        firstLine = false;
      } else {
        process.stdout.write(`        ${text}\n`);
      }

      const evidence = viewport.issues.filter(
        (issue): issue is WrappingIssue =>
          issue.type === 'wrapping' && issue.rootCauseId === rootCause.id,
      );
      for (const issue of evidence.slice(0, 2)) {
        process.stdout.write(`        evidence: ${renderIssue(issue)}\n`);
      }
      if (evidence.length > 2) {
        process.stdout.write(`        evidence: +${evidence.length - 2} more\n`);
      }
    }

    for (const issue of ungroupedIssues) {
      if (firstLine) {
        process.stdout.write(`  ${width}${colors.red('FAIL')}  ${renderIssue(issue)}\n`);
        firstLine = false;
      } else {
        process.stdout.write(`        ${renderIssue(issue)}\n`);
      }
    }
  }

  if (rootCauses.length > 0) {
    process.stdout.write('\n  Root causes\n');

    for (const rootCause of rootCauses) {
      const boundaryText =
        rootCause.boundaries.length === 1
          ? ` | breaks at ${rootCause.boundaries[0]?.boundary}px`
          : rootCause.boundaries.length > 1
            ? ` | boundaries ${rootCause.boundaries
                .map((boundary) => `${boundary.boundary}px`)
                .join(', ')}`
            : '';

      process.stdout.write(
        `    ${rootCause.id}  ${rootCause.selector}${boundaryText} | ` +
          `${rootCause.issueIds.length} evidence selectors\n`,
      );

      if (rootCause.type === 'horizontal-overflow' && rootCause.diagnosis) {
        process.stdout.write(
          `          reason: ${rootCause.diagnosis.property}: ${rootCause.diagnosis.value}\n`,
        );

        if (rootCause.diagnosis.source) {
          const sourceName = rootCause.diagnosis.source.stylesheet ?? '<inline stylesheet>';
          process.stdout.write(
            `          source: ${rootCause.diagnosis.source.selector} @ ${sourceName}\n`,
          );
        }

        process.stdout.write(`          likely fix: ${rootCause.diagnosis.suggestion}\n`);
      }

      if (rootCause.type === 'wrapping') {
        if (rootCause.evidence.authoredFlexWrap) {
          const displays = rootCause.evidence.displayValues.join(', ');
          const flexWrapValues = rootCause.evidence.flexWrapValues.join(', ');
          process.stdout.write(
            `          evidence: authored flex wrapping (${displays}; flex-wrap: ${flexWrapValues})\n`,
          );
        }
        if (rootCause.assessment.classification === 'authored-reflow-candidate') {
          process.stdout.write(
            '          review: authored reflow candidate; finding remains active\n',
          );
        }
        if (rootCause.evidence.repeatedAcrossWidths) {
          const transitions = rootCause.evidence.transitionCount;
          process.stdout.write(
            `          evidence: ${transitions} responsive wrap transitions observed\n`,
          );
        }
      }
    }
  }

  const groupedBoundaryIssueIds = new Set(rootCauses.flatMap((rootCause) => rootCause.issueIds));
  const standaloneBoundaries = boundaries.filter(
    ({ result }) => !groupedBoundaryIssueIds.has(result.issueId),
  );

  if (standaloneBoundaries.length > 0) {
    process.stdout.write('\n  Boundaries\n');

    for (const boundary of standaloneBoundaries) {
      const { result } = boundary;
      const low = Math.min(boundary.rangeStart, boundary.rangeEnd);
      const high = Math.max(boundary.rangeStart, boundary.rangeEnd);
      process.stdout.write(
        `    ${result.issueId}  ${result.issueType} | breaks at ${result.boundary}px  ` +
          `(${result.probesUsed} probes, range ${low}-${high})\n`,
      );
    }
  }

  const failures = viewports.filter((viewport) => viewport.status === 'fail').length;
  const suppressed = viewports.reduce((sum, viewport) => sum + viewport.suppressedIssues.length, 0);
  const suppressedText = suppressed > 0 ? ` | ${suppressed} suppressed` : '';
  process.stdout.write(
    `\n  ${failures} failures in ${viewports.length} viewports | ` +
      `${(durationMs / 1000).toFixed(1)}s${suppressedText}\n`,
  );
  process.stdout.write(`  ${outputPath}\n\n`);
}

function issueKey(selector: string, side: 'right' | 'left'): string {
  return `horizontal-overflow|${side}|${selector}`;
}

function collisionIssueKey(firstSelector: string, secondSelector: string): string {
  const selectors = [firstSelector, secondSelector].sort();
  return `fixed-element-collision|${selectors[0]}|${selectors[1]}`;
}

function occlusionIssueKey(selector: string, targetSelector: string): string {
  return `fixed-content-occlusion|${selector}|${targetSelector}`;
}

function wrappingIssueKey(selector: string, parentSelector: string): string {
  return `wrapping|${parentSelector}|${selector}`;
}

function rootCauseKey(selector: string, side: 'right' | 'left'): string {
  return `horizontal-overflow-root|${side}|${selector}`;
}

async function enrichIssues(
  page: Page,
  cdp: CDPSession,
  surface: SurfaceSnapshot<LayoutNode>,
  metrics: DocumentMetrics,
  issueIds: Map<string, string>,
  rootCauseIds: Map<string, string>,
  unavailable: ReadonlyMap<ScanViewportCheck, UnavailableReason>,
): Promise<RawCaptureResult> {
  const nodes = surface.nodes;
  const { width: viewportWidth } = surface.viewport;
  const detected =
    !unavailable.has('horizontal-overflow') && documentOverflowsHorizontally(metrics)
      ? await runDetector(horizontalOverflowDetector, surface)
      : [];
  const collisions = unavailable.has('fixed-element-collision')
    ? []
    : await runDetector(fixedElementCollisionDetector, surface);
  const occlusions = unavailable.has('fixed-content-occlusion')
    ? []
    : await runDetector(fixedContentOcclusionDetector, surface);
  const grouped = groupHorizontalOverflow(nodes, surface.viewport, detected);
  const byIndex = new Map(nodes.map((node) => [node.index, node]));
  const isUnique = makePageUniquenessCheck((selector) =>
    page.evaluate((value) => document.querySelectorAll(value).length, selector),
  );
  const rootCauseByLeaf = new Map<number, { id: string; captured: CapturedRootCause }>();

  for (const group of grouped) {
    const root = byIndex.get(group.rootNodeIndex);
    if (!root) continue;

    const selector = await buildStableSelector(root, nodes, isUnique);
    const key = rootCauseKey(selector, group.side);
    let id = rootCauseIds.get(key);

    if (!id) {
      id = `root-${rootCauseIds.size + 1}`;
      rootCauseIds.set(key, id);
    }

    const measurement = diagnoseHorizontalOverflowRoot(root, viewportWidth);
    let diagnosis: RootCauseDiagnosis | undefined;

    if (measurement.diagnosis) {
      const source = await findUniqueCssSource(
        page,
        selector,
        measurement.diagnosis.property,
        measurement.diagnosis.value,
      );
      const enrichedSource: CssSourceReference | null =
        source === null
          ? null
          : {
              ...source,
              location: await findCssSourceLocation(cdp, selector, source),
            };

      if (enrichedSource?.location) {
        enrichedSource.authoredLocation = await findAuthoredCssSourceLocation({
          source: enrichedSource,
          location: enrichedSource.location,
          fetchText: async (url) => {
            try {
              const response = await page.request.get(url);
              return response.ok() ? response.text() : null;
            } catch {
              return null;
            }
          },
        });
      }

      if (measurement.diagnosis.kind === 'fixed-width-constraint') {
        if (enrichedSource) {
          diagnosis = {
            ...measurement.diagnosis,
            source: enrichedSource,
          };
        }
      } else {
        diagnosis = {
          ...measurement.diagnosis,
          source: enrichedSource,
        };
      }
    }

    const captured: CapturedRootCause = {
      id,
      selector,
      tagName: group.tagName,
      side: group.side,
      viewportWidth,
      overflowPx: group.overflowPx,
      bbox: group.bbox,
      issueIds: [],
      computedWidthPx: measurement.computedWidthPx,
      availableWidthPx: measurement.availableWidthPx,
      ...(diagnosis ? { diagnosis } : {}),
    };

    for (const leafNodeIndex of group.leafNodeIndices) {
      rootCauseByLeaf.set(leafNodeIndex, { id, captured });
    }
  }

  const issues: Issue[] = [];
  const issueIdByNode = new Map<number, string>();

  for (const finding of detected) {
    const node = byIndex.get(finding.nodeIndex);
    if (!node) continue;

    const selector = await buildStableSelector(node, nodes, isUnique);
    const key = issueKey(selector, finding.side);
    let id = issueIds.get(key);

    if (!id) {
      id = `issue-${issueIds.size + 1}`;
      issueIds.set(key, id);
    }

    issueIdByNode.set(finding.nodeIndex, id);
    const rootCauseId = rootCauseByLeaf.get(finding.nodeIndex)?.id;

    issues.push({
      id,
      type: 'horizontal-overflow',
      severity: 'error',
      selector,
      tagName: finding.tagName,
      side: finding.side,
      overflowPx: finding.overflowPx,
      bbox: finding.bbox,
      viewportWidth,
      ...(rootCauseId ? { rootCauseId } : {}),
      evidence: {
        documentScrollWidth: metrics.scrollWidth,
        documentClientWidth: metrics.clientWidth,
        elementRight: node.rect.x + node.rect.width,
        computedStyles: {
          display: node.styles.display ?? '',
          position: node.styles.position ?? '',
          'overflow-x': node.styles['overflow-x'] ?? '',
        },
        nearestScrollableAncestor: null,
      },
    });
  }

  for (const collision of collisions) {
    const firstNode = byIndex.get(collision.firstNodeIndex);
    const secondNode = byIndex.get(collision.secondNodeIndex);
    if (!firstNode || !secondNode) continue;

    const firstSelector = await buildStableSelector(firstNode, nodes, isUnique);
    const secondSelector = await buildStableSelector(secondNode, nodes, isUnique);

    const ordered =
      firstSelector <= secondSelector
        ? {
            firstNode,
            secondNode,
            firstSelector,
            secondSelector,
            firstBbox: collision.firstBbox,
            secondBbox: collision.secondBbox,
          }
        : {
            firstNode: secondNode,
            secondNode: firstNode,
            firstSelector: secondSelector,
            secondSelector: firstSelector,
            firstBbox: collision.secondBbox,
            secondBbox: collision.firstBbox,
          };

    const key = collisionIssueKey(ordered.firstSelector, ordered.secondSelector);
    let id = issueIds.get(key);

    if (!id) {
      id = `issue-${issueIds.size + 1}`;
      issueIds.set(key, id);
    }

    issues.push({
      id,
      type: 'fixed-element-collision',
      severity: 'error',
      selector: ordered.firstSelector,
      otherSelector: ordered.secondSelector,
      tagName: ordered.firstNode.tagName,
      otherTagName: ordered.secondNode.tagName,
      overlapWidthPx: collision.overlapWidthPx,
      overlapHeightPx: collision.overlapHeightPx,
      overlapAreaPx: collision.overlapAreaPx,
      bbox: ordered.firstBbox,
      otherBbox: ordered.secondBbox,
      viewportWidth,
      evidence: {
        position: 'fixed',
        otherPosition: 'fixed',
        zIndex: ordered.firstNode.styles['z-index'] ?? '',
        otherZIndex: ordered.secondNode.styles['z-index'] ?? '',
      },
    });
  }

  for (const occlusion of occlusions) {
    const occluderNode = byIndex.get(occlusion.occluderNodeIndex);
    const targetNode = byIndex.get(occlusion.targetNodeIndex);
    if (!occluderNode || !targetNode) continue;

    const selector = await buildStableSelector(occluderNode, nodes, isUnique);
    const targetSelector = await buildStableSelector(targetNode, nodes, isUnique);
    const key = occlusionIssueKey(selector, targetSelector);
    let id = issueIds.get(key);

    if (!id) {
      id = `issue-${issueIds.size + 1}`;
      issueIds.set(key, id);
    }

    issues.push({
      id,
      type: 'fixed-content-occlusion',
      severity: 'error',
      selector,
      targetSelector,
      tagName: occluderNode.tagName,
      targetTagName: targetNode.tagName,
      overlapWidthPx: occlusion.overlapWidthPx,
      overlapHeightPx: occlusion.overlapHeightPx,
      overlapAreaPx: occlusion.overlapAreaPx,
      targetCoveragePct: occlusion.targetCoveragePct,
      bbox: occlusion.occluderBbox,
      targetBbox: occlusion.targetBbox,
      viewportWidth,
      evidence: {
        position: 'fixed',
        targetPosition: targetNode.styles.position ?? '',
        zIndex: occluderNode.styles['z-index'] ?? '',
        targetZIndex: targetNode.styles['z-index'] ?? '',
        paintOrder: occlusion.occluderPaintOrder,
        targetPaintOrder: occlusion.targetPaintOrder,
      },
    });
  }

  const rootCauses = [
    ...new Map(
      [...rootCauseByLeaf.values()].map(({ captured }) => [captured.id, captured]),
    ).values(),
  ];

  for (const rootCause of rootCauses) {
    rootCause.issueIds = detected
      .filter((finding) => rootCauseByLeaf.get(finding.nodeIndex)?.id === rootCause.id)
      .map((finding) => issueIdByNode.get(finding.nodeIndex))
      .filter((id): id is string => id !== undefined);
  }

  return {
    issues,
    rootCauses: rootCauses.filter(
      (rootCause) => rootCause.issueIds.length >= 2 || rootCause.diagnosis !== undefined,
    ),
  };
}

async function captureAtWidth(
  width: number,
  height: number,
  waitMs: number,
  runtime: Awaited<ReturnType<typeof launchBrowser>>,
  issueIds: Map<string, string>,
  rootCauseIds: Map<string, string>,
  suppressions: SuppressionRule[],
  allowIncomplete = false,
): Promise<CaptureResult> {
  await stabilizeViewport(runtime.page, width, height, waitMs);
  const metrics = await getDocumentMetrics(runtime.page);
  const { surface, documentsObserved } = await captureBrowserSurfaceForEvaluation(runtime.cdp, {
    width,
    height,
  });
  if (!allowIncomplete) assertLegacyScanCapture(surface.capabilities, documentsObserved);
  const unavailable = unavailableScanChecks(surface.capabilities, documentsObserved);
  if (unavailable.size === SCAN_VIEWPORT_CHECKS.length) {
    return { surface, unavailable, issues: [], suppressedIssues: [], rootCauses: [] };
  }
  const captured = await enrichIssues(
    runtime.page,
    runtime.cdp,
    surface,
    metrics,
    issueIds,
    rootCauseIds,
    unavailable,
  );
  const { issues, suppressedIssues } = partitionSuppressedIssues(captured.issues, suppressions);
  const activeIssueIds = new Set(issues.map((issue) => issue.id));
  const rootCauses = captured.rootCauses
    .map((rootCause) => ({
      ...rootCause,
      issueIds: rootCause.issueIds.filter((issueId) => activeIssueIds.has(issueId)),
    }))
    .filter(
      (rootCause) =>
        rootCause.issueIds.length > 0 &&
        (rootCause.issueIds.length >= 2 || rootCause.diagnosis !== undefined),
    );

  return {
    surface,
    unavailable,
    issues,
    suppressedIssues,
    rootCauses,
  };
}

async function addWrappingIssues(
  page: Page,
  sampleCaptures: Map<number, CaptureResult>,
  viewports: ViewportResult[],
  issueIds: Map<string, string>,
  suppressions: SuppressionRule[],
): Promise<void> {
  const findings = detectWrappingTransitions(
    [...sampleCaptures].map(([width, captured]) => ({
      width,
      nodes: captured.surface.nodes,
    })),
  );
  if (findings.length === 0) return;

  const isUnique = makePageUniquenessCheck((selector) =>
    page.evaluate((value) => document.querySelectorAll(value).length, selector),
  );

  for (const finding of findings) {
    const captured = sampleCaptures.get(finding.viewportWidth);
    const viewport = viewports.find((entry) => entry.width === finding.viewportWidth);
    if (!captured || !viewport) continue;

    const byIndex = new Map(captured.surface.nodes.map((node) => [node.index, node]));
    const node = byIndex.get(finding.nodeIndex);
    const parent = byIndex.get(finding.parentIndex);
    if (!node || !parent) continue;

    const selector = await buildStableSelector(node, captured.surface.nodes, isUnique);
    const parentSelector = await buildStableSelector(parent, captured.surface.nodes, isUnique);
    const key = wrappingIssueKey(selector, parentSelector);
    let id = issueIds.get(key);

    if (!id) {
      id = `issue-${issueIds.size + 1}`;
      issueIds.set(key, id);
    }

    const issue: WrappingIssue = {
      id,
      type: 'wrapping',
      severity: 'error',
      selector,
      parentSelector,
      tagName: node.tagName,
      parentTagName: parent.tagName,
      viewportWidth: finding.viewportWidth,
      previousViewportWidth: finding.previousViewportWidth,
      bbox: finding.bbox,
      evidence: {
        previousRowSize: finding.previousRowSize,
        currentRowSize: finding.currentRowSize,
        stableSiblingCount: finding.stableSiblingCount,
        previousRowIndex: finding.previousRowIndex,
        currentRowIndex: finding.currentRowIndex,
        verticalShiftPx: finding.verticalShiftPx,
        parentDisplay: parent.styles.display ?? '',
        parentFlexWrap: parent.styles['flex-wrap'] ?? '',
      },
    };
    const partitioned = partitionSuppressedIssues([issue], suppressions);

    captured.issues.push(...partitioned.issues);
    captured.suppressedIssues.push(...partitioned.suppressedIssues);
    viewport.status = captured.issues.length > 0 ? 'fail' : 'pass';
  }
}

function aggregateWrappingRootCauses(
  viewports: ViewportResult[],
  rootCauseIds: Map<string, string>,
): WrappingRootCause[] {
  const wrappingIssues = viewports.flatMap((viewport) =>
    viewport.issues.filter((issue): issue is WrappingIssue => issue.type === 'wrapping'),
  );
  const groups = groupWrappingIssues(wrappingIssues);
  const rootCauseIdByIssueId = new Map<string, string>();

  const rootCauses = groups.map((group): WrappingRootCause => {
    const key = `wrapping-root|${group.parentSelector}`;
    let id = rootCauseIds.get(key);

    if (!id) {
      id = `root-${rootCauseIds.size + 1}`;
      rootCauseIds.set(key, id);
    }

    for (const issueId of group.issueIds) {
      rootCauseIdByIssueId.set(issueId, id);
    }

    return {
      id,
      type: 'wrapping',
      severity: 'error',
      selector: group.parentSelector,
      tagName: group.parentTagName,
      issueIds: group.issueIds,
      observations: group.observations,
      boundaries: [],
      evidence: group.evidence,
      assessment: assessWrappingReflow(group.evidence),
    };
  });

  for (const viewport of viewports) {
    for (const issue of viewport.issues) {
      if (issue.type !== 'wrapping') continue;
      const rootCauseId = rootCauseIdByIssueId.get(issue.id);
      if (rootCauseId) issue.rootCauseId = rootCauseId;
    }
  }

  return rootCauses;
}

function aggregateRootCauses(
  observations: CapturedRootCause[],
  boundaries: RootCauseBoundaryResult[],
): HorizontalOverflowRootCause[] {
  const byId = new Map<
    string,
    {
      id: string;
      selector: string;
      tagName: string;
      side: 'right' | 'left';
      issueIds: Set<string>;
      observations: RootCauseObservation[];
      diagnosis?: RootCauseDiagnosis;
    }
  >();

  for (const observation of observations) {
    let aggregate = byId.get(observation.id);

    if (!aggregate) {
      aggregate = {
        id: observation.id,
        selector: observation.selector,
        tagName: observation.tagName,
        side: observation.side,
        issueIds: new Set(),
        observations: [],
        ...(observation.diagnosis ? { diagnosis: observation.diagnosis } : {}),
      };
      byId.set(observation.id, aggregate);
    }

    observation.issueIds.forEach((issueId) => aggregate.issueIds.add(issueId));
    if (!aggregate.diagnosis && observation.diagnosis) {
      aggregate.diagnosis = observation.diagnosis;
    }
    aggregate.observations.push({
      viewportWidth: observation.viewportWidth,
      overflowPx: observation.overflowPx,
      bbox: observation.bbox,
      issueIds: observation.issueIds,
      computedWidthPx: observation.computedWidthPx,
      availableWidthPx: observation.availableWidthPx,
    });
  }

  return [...byId.values()].map((aggregate) => {
    const boundaryByKey = new Map<string, RootCauseBoundary>();

    for (const boundary of boundaries) {
      if (boundary.rootCauseId !== aggregate.id) continue;

      const key =
        `${boundary.boundary}|${boundary.lastGoodWidth}|${boundary.firstBadWidth}|` +
        `${boundary.probesUsed}`;

      boundaryByKey.set(key, {
        boundary: boundary.boundary,
        lastGoodWidth: boundary.lastGoodWidth,
        firstBadWidth: boundary.firstBadWidth,
        probesUsed: boundary.probesUsed,
      });
    }

    return {
      id: aggregate.id,
      type: 'horizontal-overflow' as const,
      severity: 'error' as const,
      selector: aggregate.selector,
      tagName: aggregate.tagName,
      side: aggregate.side,
      issueIds: [...aggregate.issueIds],
      observations: aggregate.observations,
      boundaries: [...boundaryByKey.values()],
      ...(aggregate.diagnosis ? { diagnosis: aggregate.diagnosis } : {}),
    };
  });
}

function printV6Coverage(evidence: AgentEvidenceV6, evidencePath: string): void {
  process.stdout.write(
    'Evidence V6: ' +
      evidence.outcome +
      '; ' +
      evidence.coverage.evaluated +
      '/' +
      evidence.coverage.requested +
      ' checks evaluated; ' +
      evidence.coverage.notEvaluated +
      ' not evaluated\n' +
      'Evidence: ' +
      evidencePath +
      '\n',
  );
}

async function runCompare(
  candidateUrl: string,
  baselineUrl: string | undefined,
  options: RunOptions,
): Promise<number> {
  const widths = parseWidths(options.widths);
  const height = parsePositiveInteger(options.height, '--height');
  const timeoutMs = parsePositiveInteger(options.timeout, '--timeout');
  const waitMs = parsePositiveInteger(options.wait, '--wait', true);

  const startedAt = Date.now();
  const completed: StructuralDiff[] = [];
  const unavailable = new Map<number, UnavailableReason>();
  const captureOptions = {
    ...(options.evidenceVersion === '6'
      ? {
          onUnavailableViewport: (width: number, reason: UnavailableReason) => {
            unavailable.set(width, reason);
          },
        }
      : {}),
    onCompletedViewport: (diff: StructuralDiff) => completed.push(structuredClone(diff)),
    widths,
    height,
    waitMs,
    timeoutMs,
    boundary: options.boundary,
    ...(options.readySelector ? { readySelector: options.readySelector } : {}),
    ...(options.baselineState ? { baselineState: options.baselineState } : {}),
  };
  const evaluation = new ComparisonEvaluation(widths, height);
  const directory = options.baselineDir ?? DEFAULT_BASELINE_DIRECTORY;
  if (!baselineUrl) assertBaselineOutputSeparation(directory, options.out);
  const outDir = await createEvidenceOutputDirectory(
    options.out,
    'compare',
    options.evidenceVersion,
  );
  try {
    const report: StructuralCompareReport = baselineUrl
      ? await runStructuralCompare(baselineUrl, candidateUrl, captureOptions)
      : await runStoredCompare(directory, candidateUrl, captureOptions);
    evaluation.recordCompleted(report.viewports, report.findings);
    const outputPath = await writeStructuralCompareReport(outDir, report);
    const exitCode = report.summary.introducedChanges > 0 ? 1 : 0;
    const written = await writeNegotiatedAgentEvidence(
      outDir,
      options.evidenceVersion,
      {
        mode: 'compare',
        exitCode,
        outcome: exitCode === 0 ? 'clean' : 'findings',
        reportPath: outputPath,
        report: report as unknown as Record<string, unknown>,
        stderr: '',
      },
      evaluation.finish(),
    );
    if (options.json) {
      process.stdout.write(JSON.stringify(written.evidence ?? report, null, 2) + '\n');
    } else {
      renderStructuralCompareReport(report, outputPath);
      if (written.evidence) printV6Coverage(written.evidence, written.evidencePath);
    }
    return written.exitCode;
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)) || 'Comparison failed';
    let partialPath: string;
    let partialEvidence: AgentEvidenceV6;
    try {
      const partial = await persistPartialComparisonEvidence({
        outBase: outDir,
        baseline: baselineUrl
          ? { mode: 'live', reference: baselineUrl }
          : { mode: 'stored', reference: directory },
        candidateUrl,
        widths,
        height,
        completed,
        unavailable,
        infrastructureFailure: !(error instanceof RequiredComparisonUnavailableError),
        durationMs: Date.now() - startedAt,
        error: message,
      });
      partialPath = partial.evidencePath;
      partialEvidence = partial.evidence;
    } catch (persistenceError) {
      throw new Error(
        message + '; partial comparison persistence failed: ' + String(persistenceError),
        { cause: error },
      );
    }
    if (options.evidenceVersion === '6') {
      process.stderr.write(
        'Viewportable Engine: ' + message + '\nPartial evidence: ' + partialPath + '\n',
      );
      if (options.json) {
        process.stdout.write(JSON.stringify(partialEvidence, null, 2) + '\n');
      } else {
        printV6Coverage(partialEvidence, partialPath);
      }
      return partialEvidence.exitCode;
    }
    throw new Error(message + '\nPartial evidence: ' + partialPath, { cause: error });
  }
}

async function runScan(
  url: string,
  options: RunOptions,
  renderOutput = true,
  onEvidence?: (evidence: AgentEvidenceV6) => void,
): Promise<number> {
  const widths = parseWidths(options.widths);
  const height = parsePositiveInteger(options.height, '--height');
  const timeout = parsePositiveInteger(options.timeout, '--timeout');
  const waitMs = parsePositiveInteger(options.wait, '--wait', true);
  const startedAt = Date.now();
  const evaluation = new ScanEvaluation(widths, height);
  const outDir = await createEvidenceOutputDirectory(options.out, 'scan', options.evidenceVersion);

  let closeBrowser: (() => Promise<void>) | undefined;
  let userAgent = 'Chromium/unknown';
  let completedViewports: ViewportResult[] = [];
  const viewports: ViewportResult[] = [];
  const issueIds = new Map<string, string>();
  const rootCauseIds = new Map<string, string>();
  const rootCauseObservations: CapturedRootCause[] = [];
  const sampleCaptures = new Map<number, CaptureResult>();

  try {
    const runtime = await launchBrowser({ width: widths[0] ?? 320, height });
    closeBrowser = () => runtime.browser.close();
    userAgent = `Chromium/${runtime.browser.version()}`;
    await installStabilization(runtime.context);
    await runtime.page.goto(url, { timeout });

    if (options.readySelector) {
      await runtime.page.waitForSelector(options.readySelector, {
        state: 'visible',
        timeout,
      });
    }

    for (const width of widths) {
      const captured = await captureAtWidth(
        width,
        height,
        waitMs,
        runtime,
        issueIds,
        rootCauseIds,
        options.suppressions,
        options.evidenceVersion === '6',
      );
      for (const [check, reason] of captured.unavailable) {
        evaluation.recordUnavailableViewportCheck(check, width, reason);
      }
      if (captured.unavailable.size === SCAN_VIEWPORT_CHECKS.length) continue;
      sampleCaptures.set(width, captured);
      rootCauseObservations.push(...captured.rootCauses);

      const viewport: ViewportResult = {
        width,
        height,
        status: captured.issues.length > 0 ? 'fail' : 'pass',
        issues: captured.issues,
        suppressedIssues: captured.suppressedIssues,
      };
      viewports.push(viewport);
      for (const check of SCAN_VIEWPORT_CHECKS) {
        if (!captured.unavailable.has(check)) evaluation.recordViewportCheck(check, viewport);
      }
      completedViewports.push(structuredClone(viewport));
    }

    if (widths.length > 1) {
      if (
        sampleCaptures.size !== widths.length ||
        [...sampleCaptures.values()].some((capture) =>
          capture.unavailable.has('horizontal-overflow'),
        )
      ) {
        evaluation.recordUnavailableWrapping({
          code: 'partial_capture',
          message: 'Wrapping requires geometry, styles and tree at every sampled width',
        });
      } else {
        await addWrappingIssues(
          runtime.page,
          sampleCaptures,
          viewports,
          issueIds,
          options.suppressions,
        );
        evaluation.recordWrapping(viewports);
      }
    }
    completedViewports = structuredClone(viewports);
    const coverage = evaluation.finish();
    if (options.evidenceVersion === '6' && !coverage.complete) {
      throw new RequiredEvaluationUnavailableError('Required scan evaluation unavailable');
    }
    assertCompleteLegacyScanCoverage(coverage);

    if (options.researchSmallRangeOverlap) {
      await writeSmallRangeOverlapResearch(
        outDir,
        [...sampleCaptures].map(([width, captured]) => ({
          width,
          nodes: captured.surface.nodes,
        })),
      );
    }

    if (options.researchElementProtrusion) {
      await writeElementProtrusionResearch(
        outDir,
        [...sampleCaptures].map(([width, captured]) => ({
          width,
          nodes: captured.surface.nodes,
        })),
      );
    }

    const boundaries: BoundaryResult[] = [];
    const rootCauseBoundaries: RootCauseBoundaryResult[] = [];
    const boundaryDisplays: BoundaryDisplay[] = [];

    if (options.boundary) {
      const boundaryCaptureCache = new Map(sampleCaptures);
      const rootCauseWidthsRecorded = new Set(widths);

      const captureBoundaryWidth = async (width: number): Promise<CaptureResult> => {
        const cached = boundaryCaptureCache.get(width);
        if (cached) return cached;

        const captured = await captureAtWidth(
          width,
          height,
          waitMs,
          runtime,
          issueIds,
          rootCauseIds,
          options.suppressions,
        );
        boundaryCaptureCache.set(width, captured);
        return captured;
      };

      const recordRootCauseObservations = (width: number, captured: CaptureResult): void => {
        if (rootCauseWidthsRecorded.has(width)) return;
        rootCauseObservations.push(...captured.rootCauses);
        rootCauseWidthsRecorded.add(width);
      };

      for (let index = 0; index < viewports.length - 1; index += 1) {
        const current = viewports[index];
        const next = viewports[index + 1];
        if (!current || !next) continue;

        const currentIssueIds = new Set(current.issues.map((issue) => issue.id));
        const nextIssueIds = new Set(next.issues.map((issue) => issue.id));
        const transitionIssueIds = [...new Set([...currentIssueIds, ...nextIssueIds])].filter(
          (issueId) => currentIssueIds.has(issueId) !== nextIssueIds.has(issueId),
        );

        for (const issueId of transitionIssueIds) {
          const issue =
            current.issues.find((candidate) => candidate.id === issueId) ??
            next.issues.find((candidate) => candidate.id === issueId);
          if (!issue || issue.type === 'wrapping') continue;

          const currentBroken = currentIssueIds.has(issueId);
          const passWidth = currentBroken ? next.width : current.width;
          const failWidth = currentBroken ? current.width : next.width;

          const search = await findBoundary(
            async (width) => {
              const captured = await captureBoundaryWidth(width);
              return captured.issues.some((candidate) => candidate.id === issueId);
            },
            passWidth,
            failWidth,
          );

          const capturedAtBoundary = await captureBoundaryWidth(search.firstBadWidth);
          recordRootCauseObservations(search.firstBadWidth, capturedAtBoundary);

          const result: BoundaryResult = {
            issueId,
            issueType: issue.type,
            boundary: search.boundary,
            lastGoodWidth: search.lastGoodWidth,
            firstBadWidth: search.firstBadWidth,
            probesUsed: search.probesUsed,
          };

          boundaries.push(result);
          boundaryDisplays.push({
            result,
            rangeStart: current.width,
            rangeEnd: next.width,
          });
        }

        const currentCapture = sampleCaptures.get(current.width);
        const nextCapture = sampleCaptures.get(next.width);
        if (!currentCapture || !nextCapture) continue;

        const currentRootCauseIds = new Set(
          currentCapture.rootCauses.map((rootCause) => rootCause.id),
        );
        const nextRootCauseIds = new Set(nextCapture.rootCauses.map((rootCause) => rootCause.id));
        const transitionRootCauseIds = [
          ...new Set([...currentRootCauseIds, ...nextRootCauseIds]),
        ].filter(
          (rootCauseId) =>
            currentRootCauseIds.has(rootCauseId) !== nextRootCauseIds.has(rootCauseId),
        );

        for (const rootCauseId of transitionRootCauseIds) {
          const currentBroken = currentRootCauseIds.has(rootCauseId);
          const passWidth = currentBroken ? next.width : current.width;
          const failWidth = currentBroken ? current.width : next.width;

          const search = await findBoundary(
            async (width) => {
              const captured = await captureBoundaryWidth(width);
              return captured.rootCauses.some((rootCause) => rootCause.id === rootCauseId);
            },
            passWidth,
            failWidth,
          );

          const capturedAtBoundary = await captureBoundaryWidth(search.firstBadWidth);
          recordRootCauseObservations(search.firstBadWidth, capturedAtBoundary);

          rootCauseBoundaries.push({
            rootCauseId,
            boundary: search.boundary,
            lastGoodWidth: search.lastGoodWidth,
            firstBadWidth: search.firstBadWidth,
            probesUsed: search.probesUsed,
          });
        }
      }
    }

    const overflowRootCauses = aggregateRootCauses(rootCauseObservations, rootCauseBoundaries);
    const wrappingRootCauses = aggregateWrappingRootCauses(viewports, rootCauseIds);
    const rootCauses: RootCause[] = [...overflowRootCauses, ...wrappingRootCauses];
    const durationMs = Date.now() - startedAt;
    const failed = viewports.filter((viewport) => viewport.status === 'fail').length;
    const results: EngineResults = {
      version: 1,
      url,
      timestamp: new Date().toISOString(),
      userAgent,
      summary: {
        viewportsChecked: viewports.length,
        passed: viewports.length - failed,
        failed,
        totalIssues: viewports.reduce((sum, viewport) => sum + viewport.issues.length, 0),
        suppressedIssues: viewports.reduce(
          (sum, viewport) => sum + viewport.suppressedIssues.length,
          0,
        ),
        rootCauseGroups: rootCauses.length,
        durationMs,
      },
      viewports,
      boundaries,
      rootCauses,
    };

    // A failed browser shutdown must not leave a newly published clean result.
    await closeBrowser();
    closeBrowser = undefined;

    const outputPath = await writeResults(outDir, results);
    const exitCode = failed > 0 ? 1 : 0;

    const written = await writeNegotiatedAgentEvidence(
      outDir,
      options.evidenceVersion,
      {
        mode: 'scan',
        exitCode,
        outcome: exitCode === 0 ? 'clean' : 'findings',
        reportPath: outputPath,
        report: results as unknown as Record<string, unknown>,
        stderr: '',
      },
      evaluation.finish(),
    );

    if (written.evidence) onEvidence?.(written.evidence);
    if (renderOutput) {
      if (options.json) {
        process.stdout.write(JSON.stringify(written.evidence ?? results, null, 2) + '\n');
      } else {
        renderTable(url, viewports, rootCauses, boundaryDisplays, outputPath, durationMs);
        if (written.evidence) printV6Coverage(written.evidence, written.evidencePath);
      }
    }

    return written.exitCode;
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error);
    if (!message.trim()) message = 'Scan execution failed';
    let infrastructureFailure = !(error instanceof RequiredEvaluationUnavailableError);
    try {
      await closeBrowser?.();
    } catch (closeError) {
      infrastructureFailure = true;
      message += '; browser cleanup failed: ' + String(closeError);
    }

    let partialPath: string;
    let partialEvidence: AgentEvidenceV6;
    try {
      const observations = completedViewports.flatMap(
        (viewport) => sampleCaptures.get(viewport.width)?.rootCauses ?? [],
      );
      const rootCauses = [
        ...aggregateRootCauses(observations, []),
        ...aggregateWrappingRootCauses(completedViewports, rootCauseIds),
      ];
      const partial = await persistPartialScanEvidence(
        outDir,
        {
          version: 1,
          url,
          timestamp: new Date().toISOString(),
          userAgent,
          summary: {
            viewportsChecked: 0,
            passed: 0,
            failed: 0,
            totalIssues: 0,
            suppressedIssues: 0,
            rootCauseGroups: 0,
            durationMs: Date.now() - startedAt,
          },
          viewports: completedViewports,
          boundaries: [],
          rootCauses,
        },
        evaluation.finish(),
        message,
        infrastructureFailure,
      );
      partialPath = partial.evidencePath;
      partialEvidence = partial.evidence;
    } catch (persistenceError) {
      throw new Error(
        message + '; partial evidence persistence failed: ' + String(persistenceError),
        { cause: error },
      );
    }
    if (options.evidenceVersion === '6') {
      process.stderr.write(
        'Viewportable Engine: ' + message + '\nPartial evidence: ' + partialPath + '\n',
      );
      onEvidence?.(partialEvidence);
      if (renderOutput) {
        if (options.json) {
          process.stdout.write(JSON.stringify(partialEvidence, null, 2) + '\n');
        } else {
          printV6Coverage(partialEvidence, partialPath);
        }
      }
      return partialEvidence.exitCode;
    }
    throw new Error(message + '\nPartial evidence: ' + partialPath, { cause: error });
  }
}

function printProjectV6(evidence: ProjectEvidenceV6, evidencePath: string, json: boolean): void {
  if (json) {
    process.stdout.write(JSON.stringify(evidence, null, 2) + '\n');
    return;
  }
  for (const route of evidence.routes) {
    process.stdout.write(
      route.route +
        ': ' +
        route.evidence.outcome +
        '; ' +
        route.evidence.summary.findingCount +
        ' finding(s)\n',
    );
  }
  process.stdout.write(
    evidence.outcome +
      '; ' +
      evidence.coverage.evaluated +
      '/' +
      evidence.coverage.requested +
      ' checks evaluated; exit ' +
      evidence.exitCode +
      '\nEvidence: ' +
      evidencePath +
      '\n',
  );
}

const program = new Command();
const [subcommand, ...subcommandArgs] = process.argv.slice(2);
const explicitScan = subcommand === 'scan';
const explicitCompare = subcommand === 'compare';
const explicitBaselineUpdate = subcommand === 'baseline' && subcommandArgs[0] === 'update';

program
  .name('viewportable')
  .description('Deterministic responsive QA for coding agents')
  .addHelpText(
    'after',
    '\nCommands: scan, compare, baseline update, mcp, doctor, install chromium, init',
  )
  .argument(
    explicitScan || explicitCompare || explicitBaselineUpdate ? '[url]' : '<url>',
    'candidate URL (or config.url)',
  )
  .option('--widths <list>', 'viewport widths separated by commas', DEFAULT_WIDTHS.join(','))
  .option('--height <n>', 'viewport height', String(DEFAULT_HEIGHT))
  .option(
    '--out <dir>',
    'artifact output directory',
    explicitCompare || explicitBaselineUpdate ? '.viewportable' : DEFAULT_OUT_DIR,
  )
  .option('--json', 'print JSON to stdout instead of the table', false)
  .option(
    '--evidence-version <version>',
    'canonical evidence version (5 or 6)',
    parseEvidenceVersion,
    '5',
  )
  .option('--no-boundary', 'skip binary boundary search')
  .option('--timeout <ms>', 'page load timeout', String(DEFAULT_TIMEOUT_MS))
  .option('--wait <ms>', 'delay after resize', String(DEFAULT_WAIT_MS))
  .option(
    '--research-small-range-overlap',
    'write research-only sampled sibling-overlap candidates',
    false,
  )
  .option(
    '--research-element-protrusion',
    'write research-only parent-boundary protrusion candidates',
    false,
  )
  .option('--baseline-url <url>', 'explicit live-to-live comparison instead of a stored baseline')
  .option('--baseline-dir <dir>', 'stored baseline directory (default viewportable/baselines)')
  .option('--ready-selector <selector>', 'require a visible selector before scanning')
  .option('--config <path>', 'project config path; discovers JSON, TypeScript or legacy config')
  .option('--allow-ts-config', 'execute trusted local TypeScript configuration')
  .option(
    '--changed-file <path>',
    'repo-relative changed file used for conservative project route selection; repeatable',
    collectChangedFile,
    [],
  )
  .exitOverride()
  .action(async (urlArg: string | undefined, options: CliOptions, command: Command) => {
    const loaded = await loadViewportableConfig(options.config, {
      allowTypeScript: options.allowTsConfig === true,
    });
    const resolved = resolveRunOptions(command, options, loaded.config);
    if (resolved.evidenceVersion === '6' && explicitBaselineUpdate) {
      throw new ViewportableCliError('Baseline update does not produce V6 evaluation evidence');
    }
    resolved.baselineDir = options.baselineDir ?? loaded.config.baseline?.directory;
    assertBaselineOutputSeparation(
      resolved.baselineDir ?? DEFAULT_BASELINE_DIRECTORY,
      resolved.out,
    );
    const url = urlArg ?? loaded.config.url;
    if (!url) {
      throw new ViewportableCliError(
        'Provide a candidate URL or set url in viewportable.config.json',
      );
    }

    if (
      resolved.baselineState &&
      !explicitBaselineUpdate &&
      (!explicitCompare || resolved.baselineUrl)
    ) {
      throw new ViewportableCliError(
        'baseline.state is supported only by stored baseline commands',
      );
    }
    if (explicitScan && resolved.baselineUrl) {
      throw new ViewportableCliError('Use viewportable compare for baseline comparison');
    }
    if (explicitBaselineUpdate || (explicitCompare && !resolved.baselineUrl)) {
      if (loaded.config.routeDiscovery || resolved.changedFile.length > 0) {
        throw new ViewportableCliError(
          'Stored project baselines require an explicit, complete routes list; discovery and changed-file scope are not supported',
        );
      }
      const directory = resolved.baselineDir ?? DEFAULT_BASELINE_DIRECTORY;
      const captureOptions = {
        widths: parseWidths(resolved.widths),
        height: parsePositiveInteger(resolved.height, '--height'),
        waitMs: parsePositiveInteger(resolved.wait, '--wait', true),
        timeoutMs: parsePositiveInteger(resolved.timeout, '--timeout'),
        boundary: false,
        ...(resolved.readySelector ? { readySelector: resolved.readySelector } : {}),
        ...(resolved.baselineState ? { baselineState: resolved.baselineState } : {}),
      };
      if (explicitBaselineUpdate) {
        if (resolved.baselineUrl) {
          throw new ViewportableCliError('baseline update does not accept --baseline-url');
        }
        const filename = loaded.config.routes
          ? await updateProjectStoredBaseline(url, loaded.config.routes, directory, captureOptions)
          : await updateStoredBaseline(url, directory, captureOptions);
        process.stdout.write(
          resolved.json
            ? JSON.stringify({ baselinePath: filename }) + '\n'
            : 'Updated stored baseline: ' + filename + '\n',
        );
        process.exitCode = 0;
        return;
      }
      if (loaded.config.routes) {
        if (resolved.evidenceVersion === '6') {
          const execution = await compareStoredProjectV6(
            directory,
            url,
            loaded.config.routes,
            captureOptions,
            resolved.out,
          );
          printProjectV6(execution.evidence, execution.evidencePath, resolved.json);
          process.exitCode = execution.evidence.exitCode;
          return;
        }
        const execution = await compareStoredProject(
          directory,
          url,
          loaded.config.routes,
          captureOptions,
          resolved.out,
        );
        process.stdout.write(
          resolved.json
            ? JSON.stringify(execution.report, null, 2) + '\n'
            : 'Project comparison: ' +
                execution.report.summary.routesChecked +
                '/' +
                execution.report.summary.routesRequested +
                ' routes checked; ' +
                execution.report.summary.findingCount +
                ' finding(s); exit ' +
                execution.exitCode +
                '\n',
        );
        process.exitCode = execution.exitCode;
        return;
      }
      process.exitCode = await runCompare(url, undefined, resolved);
      return;
    }

    if (resolved.baselineUrl) {
      if (loaded.config.routes || loaded.config.routeDiscovery) {
        throw new ViewportableCliError(
          'Live comparison supports only a single page; use stored project baselines',
        );
      }
      if (resolved.changedFile.length > 0) {
        throw new ViewportableCliError('--changed-file is supported only for project scans');
      }

      process.exitCode = await runCompare(url, resolved.baselineUrl, resolved);
      return;
    }

    if (loaded.config.routes?.length || loaded.config.routeDiscovery) {
      const discovery = await discoverProjectRoutes({
        baseUrl: url,
        explicitRoutes: loaded.config.routes,
        discovery: loaded.config.routeDiscovery,
        rootDir: process.cwd(),
        timeoutMs: parsePositiveInteger(resolved.timeout, '--timeout'),
      });
      const scope = planProjectScope({
        routes: discovery.routes,
        routeImpact: loaded.config.routeImpact,
        changedFiles: resolved.changedFile,
      });
      if (resolved.evidenceVersion === '6') {
        const execution = await runProjectScanV6({
          baseUrl: url,
          discovery,
          scope,
          outDir: resolved.out,
          widths: parseWidths(resolved.widths),
          height: parsePositiveInteger(resolved.height, '--height'),
          runRoute: async (routeUrl, routeOut) => {
            let evidence: AgentEvidenceV6 | undefined;
            const exitCode = await runScan(
              routeUrl,
              { ...resolved, out: routeOut },
              false,
              (value) => {
                evidence = value;
              },
            );
            if (!evidence || evidence.exitCode !== exitCode) {
              throw new Error('Route execution did not return matching V6 evidence');
            }
            return evidence;
          },
        });
        printProjectV6(execution.evidence, execution.evidencePath, resolved.json);
        process.exitCode = execution.evidence.exitCode;
        return;
      }
      const execution = await runProjectScan({
        baseUrl: url,
        discovery,
        scope,
        outDir: resolved.out,
        runRoute: (routeUrl, routeOut) =>
          runScan(
            routeUrl,
            {
              ...resolved,
              out: routeOut,
            },
            false,
          ),
      });

      if (resolved.json) {
        process.stdout.write(`${JSON.stringify(execution.report, null, 2)}\n`);
      } else {
        process.stdout.write(`\n  Viewportable Engine project scan | ${url}\n`);
        const discovery = execution.report.discovery;
        process.stdout.write(
          `  routes: ${discovery.routeCount} | discovery: ${discovery.mode} | sources: ${discovery.sources.length}\n`,
        );
        const scope = execution.report.scope;
        const scopeText =
          scope.mode === 'full'
            ? `full scope | ${scope.selectedRoutes}/${scope.configuredRoutes} routes`
            : `changed scope | ${scope.selectedRoutes}/${scope.configuredRoutes} routes` +
              (scope.broadened ? ' | broadened by unknown impact' : '');
        process.stdout.write(`  ${scopeText}\n\n`);
        for (const route of execution.report.routes) {
          const status =
            route.status === 'pass' ? 'PASS' : route.status === 'fail' ? 'FAIL' : 'INFRA';
          process.stdout.write(
            `  ${status.padEnd(5, ' ')} ${route.route} | ` +
              `${route.summary.findingCount} finding(s) | ` +
              `${route.summary.viewportsChecked} viewport(s)\n`,
          );
        }
        const summary = execution.report.summary;
        process.stdout.write(
          `\n  ${summary.cleanRoutes} clean / ${summary.findingRoutes} findings / ` +
            `${summary.infraFailureRoutes} infra | ${summary.routesChecked} routes | ` +
            `${summary.viewportsChecked} viewports\n`,
        );
        process.stdout.write(`  ${execution.reportPath}\n\n`);
      }

      process.exitCode = execution.exitCode;
      return;
    }

    if (resolved.changedFile.length > 0) {
      throw new ViewportableCliError(
        '--changed-file requires routes or routeDiscovery in viewportable.config.json',
      );
    }

    process.exitCode = await runScan(url, resolved);
  });

try {
  if (subcommand === 'init') {
    const init = new Command()
      .name('viewportable init')
      .description('Create a versioned JSON config without overwriting existing files')
      .exitOverride()
      .action(async () => {
        const filename = await initializeConfig();
        process.stdout.write(`Created ${filename}\n`);
        process.exitCode = 0;
      });
    await init.parseAsync(subcommandArgs, { from: 'user' });
  } else if (subcommand === 'doctor' || subcommand === 'install') {
    const { runBrowserCommand } = await import('./browser-commands.js');
    await runBrowserCommand(subcommand, subcommandArgs);
  } else if (subcommand === 'mcp') {
    if (subcommandArgs.length > 0) {
      throw new ViewportableCliError('viewportable mcp does not accept arguments');
    }
    await import('./mcp.js');
  } else if (explicitBaselineUpdate) {
    program.name('viewportable baseline update');
    await program.parseAsync(subcommandArgs.slice(1), { from: 'user' });
  } else if (subcommand === 'baseline') {
    throw new ViewportableCliError('Use viewportable baseline update');
  } else if (explicitScan || explicitCompare) {
    program.name(`viewportable ${subcommand}`);
    await program.parseAsync(subcommandArgs, { from: 'user' });
  } else {
    await program.parseAsync();
  }
} catch (error) {
  if (error instanceof CommanderError && error.exitCode === 0) {
    process.exitCode = 0;
  } else {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Viewportable Engine: ${message}\n`);
    process.exitCode = 2;
  }
}

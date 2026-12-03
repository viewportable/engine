import type { SurfaceNode, SurfaceRect, SurfaceViewport } from './surface.js';

export type Rect = SurfaceRect;

export interface LayoutNode extends SurfaceNode {
  tagName: string;
  attributes: Record<string, string>;
  rect: Rect;
  styles: Record<string, string>;
  paintOrder: number;
  nthChild?: number;
}

export type Viewport = SurfaceViewport;

export interface HorizontalOverflowEvidence {
  documentScrollWidth: number;
  documentClientWidth: number;
  elementRight: number;
  computedStyles: {
    display: string;
    position: string;
    'overflow-x': string;
  };
  nearestScrollableAncestor: string | null;
}

export interface HorizontalOverflowIssue {
  id: string;
  type: 'horizontal-overflow';
  severity: 'error';
  selector: string;
  tagName: string;
  side: 'right' | 'left';
  overflowPx: number;
  bbox: [number, number, number, number];
  viewportWidth: number;
  rootCauseId?: string;
  evidence: HorizontalOverflowEvidence;
}

export interface FixedElementCollisionIssue {
  id: string;
  type: 'fixed-element-collision';
  severity: 'error';
  selector: string;
  otherSelector: string;
  tagName: string;
  otherTagName: string;
  overlapWidthPx: number;
  overlapHeightPx: number;
  overlapAreaPx: number;
  bbox: [number, number, number, number];
  otherBbox: [number, number, number, number];
  viewportWidth: number;
  evidence: {
    position: 'fixed';
    otherPosition: 'fixed';
    zIndex: string;
    otherZIndex: string;
  };
}

export interface FixedContentOcclusionIssue {
  id: string;
  type: 'fixed-content-occlusion';
  severity: 'error';
  selector: string;
  targetSelector: string;
  tagName: string;
  targetTagName: string;
  overlapWidthPx: number;
  overlapHeightPx: number;
  overlapAreaPx: number;
  targetCoveragePct: number;
  bbox: [number, number, number, number];
  targetBbox: [number, number, number, number];
  viewportWidth: number;
  evidence: {
    position: 'fixed';
    targetPosition: string;
    zIndex: string;
    targetZIndex: string;
    paintOrder: number;
    targetPaintOrder: number;
  };
}

export interface WrappingIssue {
  id: string;
  type: 'wrapping';
  severity: 'error';
  selector: string;
  parentSelector: string;
  tagName: string;
  parentTagName: string;
  viewportWidth: number;
  previousViewportWidth: number;
  bbox: [number, number, number, number];
  rootCauseId?: string;
  evidence: {
    previousRowSize: number;
    currentRowSize: number;
    stableSiblingCount: number;
    previousRowIndex: number;
    currentRowIndex: number;
    verticalShiftPx: number;
    parentDisplay: string;
    parentFlexWrap: string;
  };
}

export type Issue =
  | HorizontalOverflowIssue
  | FixedElementCollisionIssue
  | FixedContentOcclusionIssue
  | WrappingIssue;

export interface ViewportResult {
  width: number;
  height: number;
  status: 'pass' | 'fail';
  issues: Issue[];
  suppressedIssues: Issue[];
}

export interface BoundaryResult {
  issueId: string;
  issueType: Issue['type'];
  boundary: number;
  lastGoodWidth: number;
  firstBadWidth: number;
  probesUsed: number;
}

export interface CssSourceLocationPoint {
  line: number;
  column: number;
}

export interface CssSourceLocation {
  kind: 'css-property-range';
  confidence: 'deterministic';
  coordinateSpace: 'stylesheet';
  start: CssSourceLocationPoint;
  end: CssSourceLocationPoint;
}

export interface CssAuthoredSourceLocation {
  kind: 'source-map-property';
  confidence: 'deterministic';
  coordinateSpace: 'authored-source';
  source: string;
  resolvedSource: string;
  start: CssSourceLocationPoint;
  sourceContentSha256: string;
  sourceMap: {
    version: 3;
    kind: 'inline' | 'external';
    url: string | null;
  };
}

export interface CssSourceReference {
  stylesheet: string | null;
  selector: string;
  property: string;
  value: string;
  media: string | null;
  location?: CssSourceLocation | null;
  authoredLocation?: CssAuthoredSourceLocation | null;
}

export type RootCauseDiagnosis =
  | {
      kind: 'min-width-constraint';
      property: 'min-width';
      value: string;
      suggestion: string;
      source: CssSourceReference | null;
    }
  | {
      kind: 'fixed-width-constraint';
      property: 'width';
      value: string;
      suggestion: string;
      source: CssSourceReference;
    };

export type RootCauseDiagnosisCandidate =
  | Omit<Extract<RootCauseDiagnosis, { kind: 'min-width-constraint' }>, 'source'>
  | Omit<Extract<RootCauseDiagnosis, { kind: 'fixed-width-constraint' }>, 'source'>;

export interface RootCauseObservation {
  viewportWidth: number;
  overflowPx: number;
  bbox: [number, number, number, number];
  issueIds: string[];
  computedWidthPx: number;
  availableWidthPx: number;
}

export interface WrappingRootCauseObservation {
  viewportWidth: number;
  previousViewportWidth: number;
  issueIds: string[];
  wrappedSelectors: string[];
  stableSiblingCount: number;
  wrappedSiblingCount: number;
}

export interface RootCauseBoundary {
  boundary: number;
  lastGoodWidth: number;
  firstBadWidth: number;
  probesUsed: number;
}

export interface HorizontalOverflowRootCause {
  id: string;
  type: 'horizontal-overflow';
  severity: 'error';
  selector: string;
  tagName: string;
  side: 'right' | 'left';
  issueIds: string[];
  observations: RootCauseObservation[];
  boundaries: RootCauseBoundary[];
  diagnosis?: RootCauseDiagnosis;
}

export interface WrappingReflowAssessment {
  classification: 'authored-reflow-candidate' | 'unclassified';
  reasons: Array<'explicit-flex-wrap'>;
}

export interface WrappingRootCause {
  id: string;
  type: 'wrapping';
  severity: 'error';
  selector: string;
  tagName: string;
  issueIds: string[];
  observations: WrappingRootCauseObservation[];
  boundaries: [];
  evidence: {
    authoredFlexWrap: boolean;
    transitionCount: number;
    repeatedAcrossWidths: boolean;
    displayValues: string[];
    flexWrapValues: string[];
  };
  assessment: WrappingReflowAssessment;
}

export type RootCause = HorizontalOverflowRootCause | WrappingRootCause;

export interface EngineResults {
  version: 1;
  url: string;
  timestamp: string;
  userAgent: string;
  summary: {
    viewportsChecked: number;
    passed: number;
    failed: number;
    totalIssues: number;
    suppressedIssues: number;
    rootCauseGroups: number;
    durationMs: number;
  };
  viewports: ViewportResult[];
  boundaries: BoundaryResult[];
  rootCauses: RootCause[];
}

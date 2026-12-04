// Internal extraction boundary; public package exports are finalized by packed acceptance.
export type {
  CdpSnapshotRequest,
  CdpSnapshotResponse,
  CdpSnapshotTransport,
} from './cdp-transport.js';
export type { SurfaceSnapshot, SurfaceNode, SurfaceCapability } from './surface.js';
export type { LayoutNode, Viewport, EngineResults, Issue } from './types.js';
export {
  captureBrowserSurface,
  captureBrowserSurfaceForEvaluation,
  captureLayout,
} from './capture.js';
export {
  collectRequiredCapabilities,
  runDetector,
  evaluateDetector,
  finalizeDetectorEvaluation,
  type Detector,
  type DetectorEvaluation,
} from './detector.js';
export { horizontalOverflowDetector, detectHorizontalOverflow } from './detect/overflow.js';
export {
  fixedElementCollisionDetector,
  detectFixedElementCollisions,
} from './detect/fixed-collision.js';
export {
  fixedContentOcclusionDetector,
  detectFixedContentOcclusions,
} from './detect/fixed-occlusion.js';
export { findBoundary } from './boundary.js';
export { compareStructuralSurfaces } from './compare/structural-diff.js';
export { aggregateStructuralChangeRanges } from './compare/ranges.js';
export { buildStructuralFindings } from './compare/findings.js';
export { AgentEvidenceV5Schema, type AgentEvidenceV5 } from './contracts/agent-evidence-v5.js';
export {
  ProjectAgentEvidenceV1Schema,
  type ProjectAgentEvidenceV1,
} from './contracts/project-agent-evidence-v1.js';
export { AgentEvidenceV6Schema, type AgentEvidenceV6 } from './contracts/agent-evidence-v6.js';
export {
  ProjectEvidenceV6Schema,
  type ProjectEvidenceV6,
} from './contracts/project-evidence-v6.js';
export { EvaluationPlan, type EvaluationRequest } from './evaluation-plan.js';
export {
  ScanEvaluation,
  SCAN_VIEWPORT_CHECKS,
  unavailableScanChecks,
  type ScanViewportCheck,
  type UnavailableReason,
  assertLegacyScanCapture,
  assertCompleteLegacyScanCoverage,
} from './scan-evaluation.js';
export { buildCanonicalAgentEvidenceV6 } from './contracts/build-agent-evidence-v6.js';
export {
  ComparisonEvaluation,
  COMPARE_CHECKS,
  StructuralCaptureUnavailableError,
  assertCompleteStructuralCapture,
} from './compare-evaluation.js';

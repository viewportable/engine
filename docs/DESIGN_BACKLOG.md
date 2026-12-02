# Design Backlog

This document preserves valuable future directions that are **not current roadmap commitments**.

Moving an item here means "remember and revisit with evidence", not "build next".

## Platform expansion

The committed React Native adapter spike is tracked in `ROADMAP.md`; only uncommitted platform directions belong here.


### Capacitor native verification

- Status: deferred
- Start with the ordinary browser/WebView path.
- Add native/simulator capture only for failures that cannot be reproduced through the web build, such as safe-area, keyboard, or WebView-specific behavior.

### Native iOS / Android adapters

- Status: research-needed
- Prefer XCUITest/accessibility and Android accessibility/UI automation primitives.
- Do not build proprietary device-control infrastructure.

## Analysis capabilities

The benchmark-driven ReDeCheck sequence is tracked in `ROADMAP.md` and `docs/research/REDECHECK.md`. Single-version element protrusion research is complete with a no-go for generic production detection. Current priority is structural base-vs-candidate comparison; generic collision remains deferred until regression context or stronger evidence justifies its false-positive cost.


### Structural base-vs-candidate comparison

- Status: V1 complete
- Compare two internal surface/relationship representations and report meaningful layout changes without requiring pixel baselines.
- Prefer newly introduced structural changes over single-version intent inference.
- V1 intentionally starts with matched-node sibling overlap and parent containment state changes rather than a generic graph.

### Pixel/screenshot verification

- Status: deferred
- Candidate libraries: pixelmatch, ODiff.
- Only add after structural benchmark data identifies false-positive classes where visual verification materially improves precision.
- Must remain demand-driven and add zero screenshot cost when disabled.

### Accessibility adapter

- Status: candidate
- Reuse axe-core and platform accessibility semantics where possible.
- Viewportable should add visual-layout checks around accessibility, not attempt to become a replacement accessibility standard.

## Interchange and integration

### SARIF reporter

- Status: research-needed
- SARIF itself can represent results without source locations, but GitHub Code Scanning requires at least one location to display an alert.
- Use SARIF for findings with trustworthy source attribution.
- Keep GitHub Checks / Viewportable JSON / MCP as the natural path for runtime-only UI findings.
- Never fabricate source locations merely to satisfy Code Scanning.
- Research: `docs/research/SARIF_RUNTIME_UI.md`.

### MCP server

- Status: V1 complete
- Local stdio integration now exposes `viewportable_scan` and `viewportable_compare` through the official MCP TypeScript SDK.
- V1 deliberately reuses the built production CLI/report path instead of introducing a second execution implementation.
- Compact tool responses return agent-relevant evidence while full reports remain under `.viewportable/mcp/`.
- `explain` and `reproduce` remain candidates; add them only after real agent usage shows a stable semantic contract.
- Do not invent a Viewportable-specific agent transport.

### Public API

- Status: deferred
- Stabilize semantic `ScanRequest` and `ScanResult` contracts before offering a network API.
- Internal Surface IR is explicitly not the public API.

### GitHub App

- Status: architecture complete; activation deferred until backend
- Installation/repository/project/review modeling and App-owned Check semantics now live under `apps/github-app/`.
- Standalone Action mode remains the active integration path.
- Create/register the real Viewportable GitHub App through GitHub's App Manifest flow only when the production backend/control plane exists.
- Do not create temporary App credentials or webhook infrastructure solely to activate the integration early.
- User runners may continue to provide compute while the App/control plane owns orchestration and Cloud-mode GitHub state.

## Performance

### Spatial index

- Status: research-needed
- Benchmark RBush or another spatial index when generic collision/proximity analysis makes pairwise geometry measurably expensive.
- Do not add it merely because it is theoretically better than O(n^2).

### Capability execution planner

- Status: candidate
- Union capability requirements across enabled analyzers.
- Capture each expensive evidence class once per render.
- Screenshot/ARIA/text-range capture remains lazy.

## Product surface

### Locale and pseudo-localization matrix

- Status: candidate
- Support browser locale, query params, cookies, headers, paths, storage, and authenticated state.
- Add pseudo-expansion and pseudo-RTL after deterministic layout findings are stable.

### Multi-page / changed-scope scanning

- Status: explicit-route V1 and Changed-Scope Mapping V1 complete; bounded route discovery is next.
- V1 accepts a unique origin-relative route list and preserves isolated per-route reports plus V5 evidence under one project envelope.
- Changed-Scope V1 accepts explicit repo-path -> route mappings. Unknown impact broadens to the full configured route set instead of skipping verification.
- Repo route files, same-origin sitemap urlsets, and a Next.js production-manifest adapter are now implemented as bounded discovery inputs. Other framework manifests and constrained crawl remain later discovery inputs.
- Efficiency is part of product value, not only CI optimization.

## Deferred roadmap research - 2026-12-02

These preserve discussion decisions without creating near-term implementation commitments. ADR-0003 and the current roadmap govern release work.

### Desktop runtime, lifecycle and performance

- Keep Electron + React/TypeScript + Chromium/CDP. Preserve actual WebContentsView evidence, DPR/touch/coarse-pointer/hover semantics and truthful Fit, Proportional and future calibrated True 1:1 modes. No Tauri 2 migration: system webviews do not provide equivalent Chromium-specific rendering/emulation. Evaluate Tauri CEF/native Rust shell or web + local agent only after stable multi-view/runtime APIs, emulation and interaction parity, security/packaging support and meaningful end-to-end benchmarks.
- Benchmark startup, CPU, memory, responsiveness and scaling across realistic viewport counts. Investigate active/background/frozen/snapshot/unloaded lifecycle states only where platform support preserves correctness and state; never present a stale screenshot as a live viewport. Desktop capture parity, debugger detach/recovery and pinned engine integration are tracked in Desktop #3.

### Multi-engine compatibility

- After the Chromium portable DOM vs CDP parity gate (#79), experiment with Playwright WebKit on macOS and Linux, then Firefox. Label WebKit as Safari proxy, not actual iOS Safari; record browser build/OS/fonts/device configuration. Electron Chromium remains the live interactive workspace; additional engines can initially be captured previews with explicit refresh and provenance. Do not embed WebKit or synchronize cross-engine interactions before demonstrated need.
- Fixtures: viewport/DPR/touch, Grid/Flexbox/container queries, dynamic viewport units, safe-area behavior, fonts/form controls, sticky/overflow/clipping, transformed geometry, DOM capture, runtime errors and existing detector outcomes. Compare equivalent elements with labeled matching accuracy and false-discovery review; differences are not automatically defects. Keep unsupported evaluation explicit in V6. Semantic geometry/visibility/overflow/CSS support/typography/runtime/network divergences are candidate families, not commitments. Interaction replay needs equivalent state/auth and explicit capability support. Prioritize semantic evidence over screenshot/pixel diffs, which are optional supporting evidence.

### Rust performance lab (conditional)

- Profile the current TypeScript implementation first; benchmark TS vs Rust native vs WASM only for measured hot paths (snapshot parsing, tree processing, spatial index, overlap/overflow, image processing/compression, parallel throughput). Measure startup, wall-clock, CPU, peak RAM, throughput, serialization/IPC overhead, correctness and maintenance cost on representative fixtures. Candidate adoption gates: >=2x computational throughput, >=25% end-to-end improvement, or >=30% memory reduction where memory is the actual bottleneck, with full agreed correctness parity and justified maintenance cost. These are proposed gates, not benchmark results. No rewrite of Electron or Playwright orchestration.

### Reports, distribution and fidelity

- Local standalone HTML/web report viewer first if users need sharing; then project/history/team features, optional cloud workers and scheduled scans only after demand. Do not require cloud accounts for local CLI/Desktop. Cloud App ownership remains governed by ADR-0002.
- Progressive verification: Chromium emulation, Playwright WebKit on supported OS (Safari proxy), iOS Simulator/Safari on macOS, physical iOS/Android or external device provider. Verify capture/control feasibility and fidelity; no own device farm requirement. Browser provider abstractions emerge from working implementations, not speculative universal APIs.
- Future CLI/MCP capabilities such as explain/verify/inspect/capabilities, standalone HTML reports and SARIF where source evidence is trustworthy; no independent detector implementations. Agent and CI repair loops, baseline-free scan and committed semantic compare remain core. Keep user onboarding and feedback ahead of expansion.

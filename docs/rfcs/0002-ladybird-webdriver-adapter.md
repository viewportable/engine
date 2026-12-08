# RFC 0002: Experimental Ladybird WebDriver adapter

Status: Proposed (2026-12-08). Post-first-release research; no new default engine or release gate.

## Context

Ladybird released a rolling alpha for Linux and macOS on 2026-11-23 and advertises W3C WebDriver. Its independent LibWeb/LibJS engine is valuable for cross-engine responsive QA, but alpha crashes, security limitations and incomplete APIs make it unsuitable as a required engine today. It does not implement Chromium CDP DOMSnapshot; Playwright does not drive it natively.

Sources: [alpha announcement](https://ladybird.org/posts/alpha/), [upstream repository](https://github.com/LadybirdBrowser/ladybird), [independent screenshot experiment](https://screenshotone.com/blog/ladybird-browser/). The latter reports a viewport screenshot success but an incorrect element screenshot and limitations in device pixel ratio. These are external observations, not our test results.

## Proposed adapter

- Launch a pinned build and local WebDriver endpoint in an isolated disposable runner; request ladybird:headless and verify returned browser identity/version.
- Set window dimensions, then verify actual innerWidth, innerHeight and devicePixelRatio. Never infer device emulation from window dimensions.
- Execute the shared in-page collector via W3C execute/sync; normalize into SurfaceSnapshot, preserving engine, OS, viewport, build and evidence provenance.
- Capture viewport PNG and validate dimensions. Compare baseline within the same engine/build policy; do not assume cross-engine pixel equality. Treat native element screenshots as untrusted until tested.
- Map missing CDP-only evidence (paint order, authored styles, complete snapshot and other unsupported fields) to explicit capability/coverage gaps, not invented values. Required unavailable evaluation must follow V6 exit semantics; infrastructure failure remains distinct. No clean without coverage.
- Preserve the Chromium release path, dependencies, CLI defaults and stored baseline format; optional adapter only after review.

## Acceptance experiment

Use synthetic local fixtures: normal layout, known overflow, overlapping elements, clipping, responsive breakpoints (including 767/768/819/820), fonts, scroll and dynamic DOM. Compare collector bounds with independent WebDriver rects and viewport screenshots; record DPR, engine versions, per-detector evaluated/not_evaluated counts, crashes, timeout and cleanup. Reuse the Openings golden regression only if accessible and sanitized. Test macOS arm64 and Linux x64 independently. No credentials or customer URLs.

Gate: explicit pass/fail/not_evaluated with evidence, reproducible setup and no false clean. Publish raw artifacts and timings before deciding whether to implement production integration. No adoption or speed claim yet.

Related: ADR-0001, platform adapters, V6 evidence contract; [TestBench browser research](https://github.com/sergii/testbench/tree/research/ladybird-browser).

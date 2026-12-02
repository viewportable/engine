# ADR-0003: Unified product identity, shared capture, and independent distribution

- Status: Proposed
- Date: 2026-12-02
- Scope: Viewportable Engine, Desktop, CLI, MCP and standalone GitHub Action
- Related: [ADR-0001](0001-standards-first-surface-ir.md), [ADR-0002](0002-github-app-check-ownership.md), [standalone roadmap](../../ROADMAP.md)

## Context and decision

Viewportable is one brand with one canonical diagnostic engine and independently distributed interfaces. Slice is the historical CLI identifier, not a second product or implementation. The current repository already contains deterministic scanning, structural comparison, MCP and the standalone Action. Preserve the golden PR lifecycle (#44), canonical evidence V5, source attribution and repair eligibility rather than reimplementing them. The immediate objective is a functional, trustworthy Chromium-first public release, not new browser frameworks or a full platform rewrite.

| Surface | Target identity |
|---|---|
| Desktop repository | viewportable/viewportable |
| Engine repository | viewportable/engine |
| Public CLI + MCP npm package | viewportable |
| Reusable npm library | @viewportable/engine |
| CLI | viewportable scan / compare / doctor / mcp |
| MCP server name / tools | viewportable / scan, compare |
| Standalone Action distribution | viewportable/action (proposed third, thin repository) |
| Config | viewportable.config.json or viewportable.config.ts |
| Generated artifacts | .viewportable/ (ignored) |
| Project baselines | viewportable/baselines/ (tracked, configurable) |
| Environment and logs | VIEWPORTABLE_* / [viewportable] |

Do not create placeholder npm packages to reserve names. Register the npm organization separately; claim package names with a functional release. Confirm ownership and registry availability immediately before publishing. Preserve existing licensing and review distribution obligations before publication.

## Canonical capture and exact-surface correctness

Desktop must capture evidence from the exact rendered WebContentsView it overlays, not from a separately navigated Playwright page. Independent scans remain useful but must be labeled as such. Both consumers use the same engine-owned collector implementations, style selection, normalization, coordinate conventions, and diagnostic rules.

The existing Chromium capture uses DOMSnapshot.captureSnapshot (computed styles, DOM rectangles, paint order and backend node identity). Do not discard this evidence or regress existing findings by replacing CDP with a generic DOM script. Extract the CDP collector behind a small transport interface, usable with Playwright CDPSession and Electron webContents.debugger. Add a shared portable in-page collector when a concrete second capture path needs it. It is a self-contained browser-side bundle with no Node, Electron or Playwright runtime dependencies. Electron executeJavaScript (or isolated-world/CDP equivalent) and Playwright page.evaluate load the same versioned artifact, not hand-copied scripts. Prefer isolated execution where supported; return bounded serializable evidence and avoid exposing privileged APIs to page content.

Proposed package subpaths: /core, /contracts, /collector, /capture/cdp, and /capture/playwright. These are version-coupled integration boundaries, not a promise to stabilize the internal Surface IR as a public universal protocol. Preserve ADR-0001: consumers import the engine's types/validators or generated artifacts rather than owning another schema. The internal IR may evolve with exact version pinning.

Capture provenance records engine/browser version, OS, device configuration, viewport, DPR, scroll position, page/frame identity, capture time or revision, collector version and available capabilities. Explicitly distinguish CSS/document/viewport/native-display coordinates, including transforms and Fit/Proportional scaling. Invalidate stale overlays after navigation, layout or viewport changes. Unsupported capabilities, inaccessible frames/shadow roots and partial capture must be explicit; never fabricate paint order or interpret missing evidence as a clean result. Collect privileged CSS/source evidence via shared CDP enrichment where needed.

Contract tests: same fixture, comparable environment and viewport through both Chromium transports; verify normalized evidence and finding parity for common capabilities, coordinate/overlay accuracy, and provenance completeness. Separate tests for differences in actual browser revision, fonts and state; identical collector code alone does not guarantee identical rendering. Retain current golden fixtures and CDP-specific coverage. Add portable-collector comparison tests before enabling WebKit; do not introduce a speculative universal BrowserProvider before real implementations exist.

## Package and runtime dependency boundaries

The engine repo owns the reusable library and CLI package in a small package workspace, using the existing npm toolchain unless a change is independently justified. The CLI package depends on the exact tested engine version and Playwright. Playwright must not be a regular or optional install dependency of the core engine; declare it as an optional peer (peerDependenciesMeta.optional), keep it as a development dependency for engine tests, and isolate all runtime Playwright imports to the Playwright adapter. Externalize Playwright in library builds. Do not install browsers from the engine's lifecycle scripts.

Verify the packed engine in a clean consumer without Playwright: core/contracts/collector imports work, no Playwright or playwright-core dependency or browser payload is installed, no postinstall downloads occur, and the packaged Desktop dependency graph remains clean. Separately verify the CLI tarball with its exact engine and browser dependency. Desktop can retain Playwright as a development-only test dependency without bundling it in production.

Desktop releases consume an exact published engine version with lockfile. Local development uses a documented npm link or packed-tarball workflow (pnpm link/overrides only if using pnpm); never commit local paths. CI uses packed packages or published prereleases to test the real export and dependency boundary. Publish coordinated CLI/engine versions, e.g. Changesets fixed group or equivalent; publish engine first, then CLI, test the pair from a clean install. Prerelease versions such as 0.2.0-next.3 use a next dist-tag, not latest. Rollback and compatibility testing must cover partially failed releases.

## MCP and first-run browser readiness

The public CLI ships MCP as a subcommand. Maintain viewportable-mcp and prefixed tool aliases only if a compatibility audit finds consumers who need a transition. Plain scan and compare tools use the same execution and evidence policy as CLI. Preserve exit 0 = clean, 1 = findings (successful tool call with evidence), 2 = infrastructure failure (tool error). Preserve viewportable.agent-evidence.v5 unless the actual contract changes.

In stdio MCP mode stdout is exclusively valid protocol messages. Engine logger, startup messages, progress, dependency output and child-process diagnostics go to stderr or bounded captured files. CLI JSON output also keeps stdout machine-readable; human output may be explicitly selected. Test the actual packed viewportable mcp process with initialization, tools/list, scan, compare, findings and failure paths; parse every stdout message as JSON-RPC and reject stray bytes or banners. Keep existing runner isolation (child stdout ignored and stderr captured) or equivalent.

Do not require a browser to initialize the MCP server. Before scan/compare, verify the requested browser executable and launch readiness, with a bounded timeout and a structured error (e.g. BROWSER_NOT_INSTALLED, BROWSER_LAUNCH_FAILED). Provide a useful remediation: npx viewportable doctor and npx viewportable install chromium (proposed explicit installer using the CLI's pinned Playwright). Doctor diagnoses missing OS dependencies, browser binaries and launch failures without downloading by default. No hidden downloads during MCP startup or tool execution; explicit installation only. Test with an empty browser cache and install scripts disabled. Existing root postinstall downloading Chromium is to be replaced in the public distribution. Do not turn setup failures into clean scans or dump stacks into agent-facing output.

## GitHub Action distribution and security

A small public viewportable/action repository is the target user-facing distribution, with root action.yml, independent Action version tags and a pinned CLI version. It is not a new diagnostic implementation. The existing engine Action and immutable tags must keep working; retain existing release evidence and provide a migration guide. Until the dedicated repository is ready, the working engine Action remains the supported path. Do not delay a functional CLI release on Marketplace listing. The dedicated Action is a release/distribution wrapper that invokes the canonical CLI, installs pinned browser dependencies explicitly, and preserves reports, exit semantics, Check Runs and managed comments. Reuse packaging or shared publishing helpers rather than duplicate policy. Follow ADR-0002: standalone Action may publish; Cloud App remains sole Cloud evidence writer. Separate untrusted candidate execution from privileged PR publishing. Pin dependencies and provide full-SHA usage examples in addition to major tags.

GitHub Marketplace requires a public repository and one root action metadata file; a dedicated repository is a packaging recommendation and independent release decision, not a requirement that all engine source be physically separate. See https://docs.github.com/en/enterprise-cloud@latest/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace .

## Config, artifacts and compatibility

Support JSON with a published versioned $schema and TS via defineConfig, normalized by one engine validator. TS config is executable trusted code; never load untrusted PR config with privileged credentials. Keep JSON-only execution available for untrusted configuration. Reject ambiguous auto-discovery and unknown keys; when a declared config version or minimum CLI version is unsupported, return a specific upgrade message. For unknown fields without version metadata, report the path and suggest checking CLI compatibility; do not invent a required version.

Separate disposable output (.viewportable/, ignored) and approved semantic baselines (viewportable/baselines/, committed by default, configurable). Baselines should be compact, deterministic, versioned and provenance-aware. Redact sensitive data, avoid raw screenshots by default, require explicit baseline updates, and ensure baseline outputs are not accidentally ignored. CI may also compare base/candidate URLs or retrieve immutable baseline artifacts; committed baselines are not required for every comparison mode. Prevent output/baseline overlap and unsafe path traversal.

Audit all package/bin names, config aliases, env prefixes, log strings, GitHub Action input/output defaults, artifact paths/names, report schema URLs, docs, fixtures, workflows and scripts. Do not change schema IDs just for branding. Audit actual external consumers, existing tags and integrations before deciding whether a clean pre-publication rename or one documented deprecation release is safe. If aliases are required, normalize once, warn on stderr, reject conflicting old/new settings and define removal timing. Keep historical artifacts and immutable release references intact.

## Delivery order and acceptance

1. Inventory current consumers and release state; reserve npm organization only; agree package/export and compatibility policy.
2. Extract engine-owned library, shared existing CDP transport boundary, canonical contracts, CLI rename and MCP subcommand. Keep Chromium golden behavior.
3. Implement protocol-safe logging, actionable browser readiness, JSON/TS config validation, and generated-vs-baseline paths; verify package contents and clean installations.
4. Publish a functional Chromium-first release after existing release gates, golden PR and MCP repair loop pass; recruit initial users, measure actionable precision and false discoveries. Do not silently claim untested compatibility.
5. Integrate Desktop using pinned engine and exact-surface evidence; run packaged Desktop dependency and overlay parity tests.
6. Extract the thin Action distribution with independent tags and migrate docs; keep the existing functional Action available until replacement is validated.
7. WebKit lab: implement shared portable collector and extract additional abstractions from real implementations. Gate promotion on labeled matching and false-discovery review; initial proposed targets >=95% matching accuracy and <=10% false discoveries on reviewed findings, with sample sizes and corpus limitations reported. Semantic defects take priority over pixel diffs.

Rust, Tauri, cloud expansion and real device integrations are not prerequisites. No code, npm publication, Marketplace listing or repository migration is implied by acceptance of this ADR.

## Consequences

One brand and engine, two implementation repositories plus an optional thin distribution repository, two npm packages, one user-facing CLI installation. Shared collection and detection semantics eliminate avoidable drift, while different browser capabilities remain explicit. Coordinated package releases and transport parity tests introduce overhead but preserve trust. Exact pinned versions require a documented development workflow; dedicated Action releases add a small independent maintenance surface.

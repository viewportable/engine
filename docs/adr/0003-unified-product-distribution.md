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

The existing Chromium capture uses DOMSnapshot.captureSnapshot (computed styles, DOM rectangles, paint order and backend node identity). Do not discard this evidence or regress existing findings by replacing CDP with a generic DOM script. Extract the CDP collector behind a small transport interface, usable with Playwright CDPSession and Electron webContents.debugger. Implement and validate a shared portable in-page collector on Chromium before enabling any WebKit analysis; use the concrete CDP collector as the reference for overlapping capabilities. It is a self-contained browser-side bundle with no Node, Electron or Playwright runtime dependencies. Electron executeJavaScript (or isolated-world/CDP equivalent) and Playwright page.evaluate load the same versioned artifact, not hand-copied scripts. Prefer isolated execution where supported; return bounded serializable evidence and avoid exposing privileged APIs to page content.

Proposed package subpaths: /core, /contracts, /collector, /capture/cdp, and /capture/playwright. These are version-coupled integration boundaries, not a promise to stabilize the internal Surface IR as a public universal protocol. Preserve ADR-0001: consumers import the engine's types/validators or generated artifacts rather than owning another schema. The internal IR may evolve with exact version pinning.

Capture provenance records the actual browser engine and exact browser build/version (Chromium version, not merely the Electron or Playwright package version), runtime and runtime version, Viewportable Engine version, OS, device configuration, viewport, DPR, scroll position, page/frame identity, capture time or revision, collector version and available capabilities. Record fonts and other relevant environment differences where feasible. Explicitly distinguish CSS/document/viewport/native-display coordinates, including transforms and Fit/Proportional scaling. Invalidate stale overlays after navigation, layout or viewport changes. Unsupported capabilities, inaccessible frames/shadow roots and partial capture must be explicit; never fabricate paint order or interpret missing evidence as a clean result. Collect privileged CSS/source evidence via shared CDP enrichment where needed.

### Capture parity gates

Distinguish three experiments; a shared collector does not imply identical rendering.

1. **Collector parity, required before WebKit:** run portable DOM and CDP collectors against the same Chromium page/target, same stable fixture, viewport, DPR, scroll, fonts and state. Use matched semantic nodes rather than CDP backend IDs or collector-local indexes. Assert equivalent normalized Surface IR for every mutually supported field (tree, visibility, computed styles, geometry and other shared fields) and equivalent detector outcomes for shared capabilities. Define field-specific normalization, coordinate conventions and tolerances in fixtures; exact equality for discrete comparable values, explicitly bounded tolerances for numeric geometry, no blanket ignore rules. Cover intentional reflow, transforms, clipping, fixed/sticky positioning, nested scroll, fractional rectangles, display:contents, hidden elements and supported frame/shadow cases. Report field coverage, unmatched nodes, explicit exclusions and discrepancies. CDP-only paint order or source metadata must remain unavailable in the portable path, not guessed. Unexplained shared-field mismatches fail the gate; retain existing CDP golden tests.
2. **Transport parity:** exercise the shared CDP collector via Electron and Playwright on matching browser builds where feasible, otherwise report the build mismatch and qualify geometry comparisons. Verify common capture semantics, provenance completeness, finding parity under controlled comparable conditions and overlay mapping on the exact live surface.
3. **Rendering compatibility:** compare actual shipped Electron and Playwright Chromium versions, with provenance and fixtures. A version mismatch must be visible in human and machine reports (e.g. different Chromium builds; comparison qualified). Do not count legitimate rendering differences as collector bugs, nor assume a version mismatch proves causation or suppresses real defects. Reproduce on matched versions where possible; independently report semantic violations within each capture. Record font/OS/state differences separately.

### Electron debugger lifecycle gate

Electron documents that invoking DevTools for an attached WebContents can detach the debugger (https://www.electronjs.org/docs/latest/api/debugger). Do not assume persistent attachment. Test the actual supported Electron builds: attach, apply device metrics/touch/media emulation, capture, open and close DevTools on the managed target, resize/change Fit and Proportional modes, navigate/reload, and recover or report unavailable. Verify debugger attachment and actual page DPR, dimensions, pointer/hover/touch, scale, scroll sync and fresh overlay alignment before and after interruption. Handle detach events, outstanding command failures, destroyed targets and renderer replacement; invalidate in-flight/stale evidence immediately. If reattachment is possible after DevTools closes, restore the emulation and injected bridges as necessary and recapture from the actual target. If coexistence is not supported, explicitly suspend dependent diagnostics (and surface any emulation degradation) rather than repeatedly attaching in a loop, interfering with user DevTools, or silently scanning another browser. Require bounded recovery, no stale overlays, and no clean result from unavailable evidence.

Do not introduce a speculative universal BrowserProvider before real implementations exist.

### Evaluation coverage is a first-class result

Each requested detector at its relevant scope (route, viewport or comparison) reports one of found, clean, or not_evaluated. Found requires evidence of at least one violation; clean requires completed evaluation of the requested supported scope with no active findings; not_evaluated requires an explicit machine-readable reason and human explanation (e.g. missing_capability: paint-order, collector: portable-dom). Track partial coverage separately if a detector evaluated only part of its scope; an observed finding remains visible even when other requested scopes were not evaluated. Distinguish disabled-by-config checks from requested checks that could not run, and distinguish unsupported capabilities from infrastructure failures.

CLI human summaries, JSON reports, MCP structured responses and CI summaries must expose requested/evaluated/not-evaluated counts, coverage completeness and reasons. Zero findings with incomplete coverage must never be called a clean full scan. Preserve exit 1 for actionable findings and exit 2 for infrastructure failures; required-but-unavailable coverage fails closed as exit 2 (even when findings are retained), while explicitly permitted partial coverage may return 0 only with an explicit partial outcome, never a clean label. Required coverage is the default for enabled checks; optional capability-dependent checks must be declared in policy or scope. MCP must distinguish permitted partial coverage from fully clean results and preserve findings on failure. Add acceptance tests for all three evaluation states, mixed/partial coverage, missing paint order and debugger detachment, including human/JSON/MCP/CI output. Extend or version the appropriate public contract deliberately if needed: V5 is strict, so do not add unknown fields to V5 or change its semantics invisibly.

## Package and runtime dependency boundaries

The engine repo owns the reusable library and CLI package in a small package workspace, using the existing npm toolchain unless a change is independently justified. The CLI package depends on the exact tested engine version and Playwright. Playwright must not be a regular or optional install dependency of the core engine; declare it as an optional peer (peerDependenciesMeta.optional), keep it as a development dependency for engine tests, and isolate all runtime Playwright imports to the Playwright adapter. Externalize Playwright in library builds. Do not install browsers from the engine's lifecycle scripts.

Verify the packed engine in a clean consumer without Playwright: core/contracts/collector imports work, no Playwright or playwright-core dependency or browser payload is installed, no postinstall downloads occur, and the packaged Desktop dependency graph remains clean. Separately verify the CLI tarball with its exact engine and browser dependency. Desktop can retain Playwright as a development-only test dependency without bundling it in production.

Desktop releases consume an exact published engine version with lockfile. Local development uses a documented npm link or packed-tarball workflow (pnpm link/overrides only if using pnpm); never commit local paths. CI uses packed packages or published prereleases to test the real export and dependency boundary. Publish coordinated CLI/engine versions, e.g. Changesets fixed group or equivalent; publish engine first, then CLI, test the pair from a clean install. Prerelease versions such as 0.2.0-next.3 use a next dist-tag, not latest. Rollback and compatibility testing must cover partially failed releases.

## MCP and first-run browser readiness

The public CLI ships MCP as a subcommand. Maintain viewportable-mcp and prefixed tool aliases only if a compatibility audit finds consumers who need a transition. Plain scan and compare tools use the same execution and evidence policy as CLI. Preserve exit 0 = clean, 1 = findings (successful tool call with evidence), 2 = infrastructure failure (tool error). Preserve viewportable.agent-evidence.v5 unless the actual contract changes.

In stdio MCP mode stdout is exclusively valid protocol messages. Engine logger, startup messages, progress, dependency output and child-process diagnostics go to stderr or bounded captured files. CLI JSON output also keeps stdout machine-readable; human output may be explicitly selected. Test the actual packed viewportable mcp process with initialization, tools/list, scan, compare, findings and failure paths; parse every stdout message as JSON-RPC and reject stray bytes or banners. Keep existing runner isolation (child stdout ignored and stderr captured) or equivalent.

Do not require a browser to initialize the MCP server. Before scan/compare, verify the requested browser executable and launch readiness, with a bounded timeout and a structured error (e.g. BROWSER_NOT_INSTALLED, BROWSER_LAUNCH_FAILED). Provide a useful remediation: npx viewportable doctor and npx viewportable install chromium (proposed explicit installer using the CLI's pinned Playwright). Doctor diagnoses missing OS dependencies, browser binaries and launch failures without downloading by default. No hidden downloads during MCP startup or tool execution; explicit installation only. Test with an empty browser cache and install scripts disabled. Existing root postinstall downloading Chromium is to be replaced in the public distribution. Do not turn setup failures into clean scans or dump stacks into agent-facing output.

## GitHub Action distribution and security

A small public viewportable/action repository is the target user-facing distribution, with root action.yml, independent Action version tags and a pinned CLI version. It is not a new diagnostic implementation. The existing engine Action and immutable tags must keep working; retain existing release evidence and provide a migration guide. Until the dedicated repository is ready, the working engine Action remains the supported path. Once the dedicated Action is released and passes end-to-end acceptance, add a deprecation notice and migration link to viewportable/action in the old Action documentation and maintained entry points (without modifying historical immutable tags). Publish an explicit support/security-fix and end-of-maintenance policy; do not maintain two evolving Action implementations indefinitely. Do not delay a functional CLI release on Marketplace listing. The dedicated Action is a release/distribution wrapper that invokes the canonical CLI, installs pinned browser dependencies explicitly, and preserves reports, exit semantics, Check Runs and managed comments. Reuse packaging or shared publishing helpers rather than duplicate policy. Follow ADR-0002: standalone Action may publish; Cloud App remains sole Cloud evidence writer. Separate untrusted candidate execution from privileged PR publishing. Pin dependencies and provide full-SHA usage examples in addition to major tags.

GitHub Marketplace requires a public repository and one root action metadata file, and directs publishers to limit the repository to files needed by the Action. A dedicated thin repository is our chosen way to meet that constraint and independently version the distribution; GitHub does not explicitly require a separate repository from the engine source. See https://docs.github.com/en/enterprise-cloud@latest/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace .

## Config, artifacts and compatibility

Support JSON with a published versioned $schema and TS via defineConfig, normalized by one engine validator. TS config is executable trusted code; never load untrusted PR config with privileged credentials. Keep JSON-only execution available for untrusted configuration. Reject ambiguous auto-discovery and unknown keys. Use configVersion plus a CLI-owned compatibility table mapping supported config schema versions to CLI release ranges; do not add a manually maintained minimumCliVersion field. viewportable init emits configVersion and the corresponding versioned schema reference. Recommend pinning the CLI version in project devDependencies and lockfile. For an unsupported configVersion, report the detected version, supported versions, and a required CLI version only when known from the compatibility table; otherwise advise checking release documentation. For unknown fields report the exact path and suggest checking compatibility, not an invented required version. Test older/newer config versions, unknown fields and ambiguous discovery.

Separate disposable output (.viewportable/, ignored) and approved semantic baselines (viewportable/baselines/, committed by default, configurable). Baselines should be compact, deterministic, versioned and provenance-aware. Redact sensitive data, avoid raw screenshots by default, require explicit baseline updates, and ensure baseline outputs are not accidentally ignored. CI may also compare base/candidate URLs or retrieve immutable baseline artifacts; committed baselines are not required for every comparison mode. Prevent output/baseline overlap and unsafe path traversal.

Audit all package/bin names, config aliases, env prefixes, log strings, GitHub Action input/output defaults, artifact paths/names, report schema URLs, docs, fixtures, workflows and scripts. Do not change schema IDs just for branding. Audit actual external consumers, existing tags and integrations before deciding whether a clean pre-publication rename or one documented deprecation release is safe. If aliases are required, normalize once, warn on stderr, reject conflicting old/new settings and define removal timing. Keep historical artifacts and immutable release references intact.

## Delivery order and acceptance

1. Inventory current consumers and release state; reserve npm organization only; agree package/export and compatibility policy.
2. Extract engine-owned library, shared existing CDP transport boundary, canonical contracts, CLI rename and MCP subcommand. Keep Chromium golden behavior.
3. Implement protocol-safe logging, actionable browser readiness, JSON/TS config validation, and generated-vs-baseline paths; verify package contents and clean installations.
4. Publish a functional Chromium-first release after existing release gates, golden PR and MCP repair loop pass; recruit initial users, measure actionable precision and false discoveries. Do not silently claim untested compatibility.
5. Integrate Desktop using pinned engine and exact-surface evidence; run packaged Desktop dependency, matched-build transport parity, differing-build provenance, debugger lifecycle and overlay recovery tests. Require explicit evaluation coverage states before claiming unsupported or partial scans are clean.
6. Extract the thin Action distribution with independent tags and migrate docs; keep the existing functional Action available until replacement is validated, then announce deprecation and its maintenance policy.
7. WebKit lab: first pass the Chromium DOM-vs-CDP collector parity gate, then enable WebKit capture and extract additional abstractions from real implementations. Gate promotion on labeled matching and false-discovery review; initial proposed targets >=95% matching accuracy and <=10% false discoveries on reviewed findings, with sample sizes and corpus limitations reported. Semantic defects take priority over pixel diffs.

Rust, Tauri, cloud expansion and real device integrations are not prerequisites. No code, npm publication, Marketplace listing or repository migration is implied by acceptance of this ADR.

## Consequences

One brand and engine, two implementation repositories plus an optional thin distribution repository, two npm packages, one user-facing CLI installation. Shared collection and detection semantics eliminate avoidable drift, while different browser capabilities remain explicit. Coordinated package releases and transport parity tests introduce overhead but preserve trust. Exact pinned versions require a documented development workflow; dedicated Action releases add a small independent maintenance surface.

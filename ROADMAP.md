# Standalone v0.1 Roadmap

## Current execution plan - 2026-12-02

[ADR-0003](docs/adr/0003-unified-product-distribution.md) is accepted (#70). This section supersedes historical release naming and ordering below without deleting prior results. Architecture is frozen unless implementation evidence justifies a change.

**Product:** Viewportable is one brand, one canonical deterministic visual correctness engine, multiple delivery surfaces. The standalone Chromium CLI, MCP and CI are the first public distribution; Desktop is the interactive flagship. Semantic defects and regression evidence are the differentiator, not pixel differences or unsupported claims of perfect browser/device fidelity. The unified CLI and single-page stored baselines are merged (#81). The active naming migration (#84) precedes package extraction; no public packages have shipped. Historical sections below retain the names used at the time. Historical golden evidence (#44) remains public and intentionally open. September Next.js static route manifest adapter (#69) has now passed CI and merged.

| Order | Work | Issues |
| --- | --- | --- |
| 0 | Timebox September cleanup to 1-2 days: close completed work, preserve historical research, record the completed Next.js PR; keep #44 open | #15, #18, #51, #69 |
| 1 | Finish and test the unified CLI and explicit stored-baseline update; compare defaults to approved stored evidence, live URLs are opt-in | #81, #71, #73, #75, #82 |
| 2 | Complete the mechanical public and internal naming migration, preserving behavior and historical evidence; merge before package extraction | #71 |
| 3 | Extract the canonical engine package; verify packed dependencies, optional Playwright peer and exact coordinated releases; finish stderr-only MCP protocol logging and browser readiness | #72, #73, #74 |
| 4 | Versioned JSON/TS configuration, separate disposable artifacts from committed baselines; integrate the existing Action and MCP with stored compare | #75, #82 |
| 5 | Explicit coverage and version-aware outcomes: V6 adds exit 3 for required evaluation unavailable, preserving 2 for infrastructure failure permanently; complete-only V5 may ship sooner only if unavailable required evaluation fails closed and never produces a clean result | #76, #77 |
| 6 | Release acceptance, packaging, registry ownership, real-project proofs and first users; no placeholder packages | #78 |
| 7 | Desktop exact-surface integration, performance and debugger lifecycle; independently distributed Action after replacement acceptance | [Desktop #3](https://github.com/viewportable/viewportable/issues/3), #80 |
| 8 | Chromium DOM/CDP parity lab, then WebKit compatibility gated by evidence; Firefox later | #79 |

The first public interface must be `viewportable scan`, `viewportable compare`, `viewportable baseline update`, `viewportable mcp`; candidate URL from config or explicit input. `viewportable compare --baseline-url URL` retains live-to-live mode and its supported exact probing. `viewportable/baselines/` is tracked/configurable, `.viewportable/` is disposable/ignored. Compare is read-only and fails closed on absent, corrupt, incompatible or insufficient baseline evidence. Stored evidence supports sampled differences only unless exact-boundary evidence exists. CI must use an approved baseline from the trusted base revision (or an explicitly reviewed baseline-change policy), not silently accept candidate-authored baseline replacements. #82 owns the Action/MCP and multi-route baseline work. Baseline storage is compact and versioned; use the same rendering environment and preserve provenance, redact private values, test path/symlink separation. Keep historical V5 schema IDs and immutable release behavior.

### Release and customer validation

Initial users: frontend developers, developers using coding agents, and small teams wanting responsive PR checks. Start recruitment immediately in parallel with cleanup, before the release gate: aim for 5-10 external early adopters ready to try the first public release. Use direct outreach, CLI/npm documentation, MCP setup examples, the existing golden PR and GitHub Action examples. Obtain consent before collecting feedback; track recruitment separately from engineering. QA/design-system teams follow after feedback. Track actionable findings reviewed, false discoveries, supported seeded defects missed, reproducibility, repair success and time-to-first useful finding. Record corpus, denominators and known exclusions. Initial proposed quality targets (not observed results): >=90% precision on actionable reviewed findings, <=10% false discoveries, >=90% recall on supported seeded defects, >=99% stable-fixture reproducibility, complete capture provenance and zero false clean results from unavailable required checks. Cross-engine node matching target >=95% on labeled comparable fixtures, with explicit uncertainty and sample sizes. Do not treat these thresholds as universal benchmark claims. Coverage reports show counts and names/reasons, not a percentage score.

Release checks: full CI on exact head, existing Chromium golden/repair tests, packed package install and MCP stdio/failure-path acceptance, stored-baseline red-to-green CI with no base app, clean config/installation flow and licensing review (Engine AGPL distribution implications for Desktop/CLI). Register/verify the npm organization now as a parallel owner task, not a late release dependency; recheck ownership and package availability before publishing. Publish functional packages only. The standalone Action can remain in the Engine repo until the thin distribution repository is proven. No WebKit, Rust rewrite, cloud or device integration is required for the Chromium release. The complete deferred research record is in [Design Backlog](docs/DESIGN_BACKLOG.md).

## Historical v0.1 work and evidence


Viewportable Engine v0.1 is a deterministic responsive QA CLI for coding agents. Desktop UI, Viewportable integration, Figma, screenshot diffing, AI visual judgment, multi-page crawling, and generic flow-overlap detection remain explicitly out of scope for v0.1.

## Release finish line

v0.1.0 is done when Viewportable Engine can be installed, configured, run locally or in CI, produce stable actionable findings on real applications, distinguish product findings from scanner/setup failures, and reproduce its release-candidate results deterministically.

## Phase 1 - Per-issue boundaries - Complete

- Stable issue identity across adjacent sampled widths.
- Independent exact transition search per issue.
- Supported issue types:
  - `horizontal-overflow`
  - `fixed-element-collision`
  - `fixed-content-occlusion`
- Regression coverage for overlapping issue ranges where an existing issue must not hide a new one.

Merged as `b4607a2`.

## Phase 2 - Config and suppressions - Complete

- Automatic `slice.config.json` loading.
- Explicit `--config` path.
- CLI-over-config precedence.
- Exact detector-specific suppressions.
- Suppressed findings remain available in `viewports[].suppressedIssues`.
- Suppressed findings do not affect active status, boundary search, or exit code 1.

Merged as `cf63583`.

## Phase 3 - Deterministic diagnosis expansion - Complete for v0.1

- Pixel `min-width` diagnosis.
- Authored fixed pixel `width` diagnosis.
- Unique stylesheet source attribution required for fixed-width claims.
- Ambiguous or inaccessible source attribution does not produce a guessed cause.

Merged as `96f469c`.

Further flex/grid and `white-space: nowrap` diagnosis rules are deferred until they can meet the same attribution standard.

## Phase 4 - GitHub Action - Complete

- Composite action using the same CLI and report schema.
- Job summary.
- `.slice/results.json` artifact upload.
- Exit-code preservation.
- Copy-ready workflow with `cancel-in-progress: true`.
- End-to-end CI smoke using `uses: ./`.

Merged as `6b719cf`.

## Phase 5 - Package and release hygiene - RC preparation complete

Completed:

- Repository references moved to `viewportable/engine`.
- Repository/homepage/bugs package metadata.
- Explicit `AGPL-3.0-only` license.
- Full `LICENSE` file.
- `CHANGELOG.md` for v0.1.0.
- npm package identity fixed as `@viewportable/slice`.
- CLI binary remains `slice`.
- Accidental npm publication blocked with `"private": true` until release.
- Openings Golden Acceptance harness prepared around the real historical regression.
- One-command `preflight:rc` release gate.
- Release-layout validation for package identity and composite Action runtime files.
- Tagged release validation that requires immutable Action references.
- Tag-driven GitHub Release workflow with full verification and a package inspection artifact.
- npm publishing remains explicitly out of the RC workflow.

Completed for the first RC:

- Local `preflight:rc` and Openings Golden Acceptance passed on 2026-09-19.
- Package version bumped to `0.1.0-rc.1`.
- Release-facing Action examples pinned to `viewportable/engine@v0.1.0-rc.1`.
- RC changelog finalized.

Remaining:

- Merge the RC preparation commit after CI is green.
- Validate the exact tag contract on the release commit.
- Tag `v0.1.0-rc.1` only after the release commit is green.

npm scope ownership/permissions are required only before a future npm publication, not for the GitHub RC.

## Phase 6 - Real-project acceptance - Complete

Accepted on 2026-09-19 against Openings HEAD `d15848c681b4ce348b34a4ef5849ba5d1308d58a`.

- Historical broken state reproduced the known fixed-content occlusion only from 768px through 819px.
- Exact issue boundaries were reported at 768px and 819px.
- Current Openings was clean across the full golden width matrix.
- Two consecutive fixed-state reports were identical apart from `timestamp` and `summary.durationMs`.
- Full `npm run preflight:rc` completed with `RC READY`.

## Historical v0.1 exclusions

These items document what was intentionally outside the v0.1 release scope. They are not the current future-work queue; current uncommitted engine directions live in [docs/DESIGN_BACKLOG.md](docs/DESIGN_BACKLOG.md).

- Electron/Desktop viewport board.
- Viewportable product integration.
- Figma overlay/reference comparison.
- Screenshot or visual-regression diffing.
- AI-based issue detection or diagnosis.
- MCP/agent orchestration beyond consuming the existing CLI/JSON contract.
- Multi-page crawling.
- Generic overlapping-flow-element detection.


## Post-v0.1 engine direction

Viewportable Engine is expected to evolve into the Viewportable engine. Future capability work should follow the modular, capability-driven architecture in [docs/ENGINE_ARCHITECTURE.md](docs/ENGINE_ARCHITECTURE.md): disabled capabilities should add approximately zero runtime cost, expensive browser evidence should be captured at most once per viewport and shared, and detector modules should remain simple TypeScript units rather than a heavy plugin framework.

Initial responsive-layout research is tracked in [docs/research/REDECHECK.md](docs/research/REDECHECK.md). ReDeCheck's Responsive Layout Graph, small-range anomaly detection, wrapping/protrusion models, regression graph comparison, and independent failure corpus are research inputs rather than runtime dependencies.

The first post-v0.1 implementation slice is the platform-neutral `SurfaceSnapshot` and composable detector contract. It must preserve current findings and default runtime characteristics while creating a clean adapter boundary between browser capture and analysis. Platform adapter direction is documented in [docs/PLATFORM_ADAPTERS.md](docs/PLATFORM_ADAPTERS.md).

The benchmark-driven post-v0.1 sequence is:

1. **ReDeCheck baseline - complete.** Preserve the accepted 33-RLF oracle plus FP/NOI anti-oracle as an external regression suite.
2. **Horizontal-overflow precision hardening - complete.** Require document-level overflow for the `horizontal-overflow` rule and preserve connected layout ancestry across non-layout DOM nodes. The combined benchmark keeps all 5 reviewed confirmed detections while reducing raw issue volume from 8,838 to 201 and NOI negative candidates from 22 to 12.
3. **Sibling wrapping detector - complete for the current structural slice.** The implementation confirms 9/10 wrapping TP subjects inside their historical oracle ranges and independently reproduces AirBnb RLF #26 as the same 5 -> 4+1 sibling wrap at a shifted modern-Chromium boundary. Behavioral wrapping coverage is therefore 10/10. The detector still produces 2/5 wrapping FP candidates, both intentional Duolingo reflows.
4. **Wrapping canonical grouping + flow evidence - complete.** Raw sibling observations remain machine-readable evidence, while active observations sharing a parent are grouped into one canonical wrapping root cause. Existing computed styles expose authored flex wrapping, and repeated cross-width transitions are recorded without adding browser round trips. The full ReDeCheck benchmark remains green with unchanged behavioral coverage and raw issue count.
5. **Authored-reflow review policy - complete.** Explicit parent `flex-wrap: wrap|wrap-reverse` is classified as `authored-reflow-candidate` and surfaced as a review hint while the finding remains active. Repeated wrapping alone stays `unclassified` because the benchmark shows repeated transitions in confirmed failures as well as intentional reflow. No automatic suppression or corpus-specific transition threshold is applied.
6. **Sampled relationship intervals - complete.** Coalesce adjacent sampled relationship states into deterministic intervals and identify sandwiched `A -> B -> A` states as candidates. The primitive is deliberately generic and carries observed sample widths only; it does not claim exact transition boundaries or apply a small-range threshold.
7. **Small-range sibling-overlap research - complete, no-go for production.** The research gate finds sampled sibling-overlap candidates for 3/4 Small-Range oracle RLFs, but only two are strong subject/range matches; one is over-broad and one Small-Range RLF is missed entirely. The anti-oracle produces 13 matching raw reports across at least 7 unique candidate groups, including narrow candidates. Do not add exact-boundary tuning, a width threshold, or a default detector from this signal. Keep sampled intervals and the research analyzer as reusable primitives.
8. **Element protrusion research - complete / no-go for generic parent-boundary detection.** The conservative direct child-vs-parent geometry experiment matched all 3 oracle RLFs but also all 36 anti-oracle Element Protrusion reports, producing 256 unique negative candidate groups. Keep the research evidence, but do not add a default detector or rescue it with corpus-specific heuristics.
9. **Structural base-vs-candidate diff - V1 complete.** Match nodes conservatively across independent renders using stable authored identity first and structural-path fallback second. Compare selected relationships only when both subjects and their parent match. V1 reports sibling-overlap and parent-containment state changes; persistent single-version overlap/protrusion stays silent. The CLI exposes this as `slice <candidate-url> --baseline-url <baseline-url>`, writes `.slice/structural-diff.json`, and fails only on introduced changes. Repeated relationship changes are grouped into canonical sampled width ranges. Introduced ranges with clean sampled neighbors are refined to exact pixel boundaries through cached binary probes; `--no-boundary` keeps sampled-only behavior. Reparenting is reported only when the subject and both parents have unique authored identity and both parent identities persist across versions. Explicit-identity disappearance is introduced evidence; appearance is resolved evidence; duplicate authored keys stay ambiguous and silent. GitHub Action compare orchestration is complete: the existing composite Action accepts an optional `baseline-url`, switches its report/output contract to `structural-diff.json`, renders compare-aware job summaries, uploads the structural report, and preserves CLI exit semantics. A copy-ready PR workflow checks out `base.sha` and `head.sha` as separate application instances. PR Evidence V1 is also complete: canonical product-facing structural `findings[]` are derived from ranges, and the Action can opt into one managed PR comment that updates in place with exact ranges, baseline/candidate states, revision metadata, duration, and an artifact link. GitHub Check Run V1 is complete as the second PR-native surface: one managed `Viewportable Engine` check is attached to the candidate head SHA, reused on reruns of the same SHA, and maps Engine exit codes to `success`, `failure`, or `action_required` while linking to retained evidence.
10. **GitHub App Installation V1 - architecture complete; activation deferred.** Cloud mode now has an explicit server/control-plane boundary under `apps/github-app/`: `installation_id -> repository -> project -> review`, signed `pull_request` webhook ingress, installation/repository access synchronization, deterministic review IDs, server-only App/installation authentication, queued App-owned Checks, and result-driven Check completion. ADR-0002 establishes the App as the only Cloud Check writer; direct Action publishing remains standalone-only. The actual GitHub App will be created through GitHub's App Manifest flow only after a real Viewportable backend/control-plane deployment exists, so production webhook URLs, credentials, and installation state are created in their final home rather than on temporary infrastructure.
11. **Public golden PR lifecycle - complete.** PR #44 preserves a real red-to-green proof: ordinary CI stayed green while Viewportable caught two exact 350-499px structural regressions, then the fix produced a green Check and updated the same managed PR comment in place.
12. **MCP Server V1 - complete.** A local stdio MCP server exposes `viewportable_scan` and `viewportable_compare` to coding agents. It shells through the built production CLI instead of duplicating detector logic, returns compact structured evidence, preserves exit-code semantics, and retains the complete JSON report under `.slice/mcp/`.
13. **MCP Golden Agent Flow - complete.** A real official MCP client connects to the packaged stdio server, observes two exact 350-499px canonical findings on the broken golden candidate, applies the fixed candidate state, and verifies zero findings through the same MCP connection. The flow is a browser-dependent CI gate and retains before/after evidence plus an acceptance record.
14. **Canonical Agent Evidence Contract V1 - complete.** `viewportable.agent-evidence.v1` is the first strict semantic boundary between rich Engine reports and agent surfaces.
15. **Deterministic Source Attribution V1 + Agent Evidence V2 - complete.** `viewportable.agent-evidence.v2` added conservative authored CSS attribution while preserving V1 compatibility.
16. **Deterministic Source Location V1 + Agent Evidence V3 - complete.** MCP publishes `viewportable.agent-evidence.v3`. Direct attributed CSS causes can now carry a browser-proven property range from Chromium CDP. Canonical coordinates are one-based but explicitly remain in runtime stylesheet coordinate space; unsupported or ambiguous locations remain `null`, and V1/V2 remain available as compatibility contracts.
17. **GitHub Source Annotations V1 - complete.** Deterministic introduced CSS findings can be attached directly to the matching PR source line and columns through the existing managed Check Run. Standalone Action mode requires a candidate `source-root`, maps only stylesheets inside that checkout, and re-verifies the exact property/value range against the local file before publishing. Cloud/App mode accepts only normalized repo-relative annotations from the authenticated executor.
18. **Source Map Mapping V1 + Agent Evidence V4 - complete.** Runtime stylesheet coordinates can map to authored sources only through an exact Source Map v3 segment at the generated property start. V1 supports inline and same-origin external maps, requires `sourcesContent`, verifies the authored property position, carries a SHA-256 source-content proof, and lets GitHub annotations prefer the hash-verified authored checkout file. V3 stylesheet coordinates remain unchanged; unsupported mappings return `authoredLocation: null`.
19. **Real Build-Tool Source Map Acceptance V1 - complete.** CI builds a React fixture with pinned Vite 8.3.0, Dart Sass 1.104.1, CSS Modules, and a PostCSS transform. The acceptance records that Vite-native production CSS currently emits no CSS source-map asset even with `build.sourcemap: true`, while a Sass-precompiled CSS/map copied through Vite's public asset pipeline remains fully traceable. Viewportable reproduces the exact responsive protrusion through the production CLI, maps the deployed CSS back to checked-in `Candidate.source.scss`, and verifies the GitHub annotation path through unique suffix plus SHA-256 checkout matching. Ambiguous checkout matches fail closed.
20. **Real Build-Tool Agent Repair E2E - complete.** Canonical Agent Evidence V4 now drives a constrained repair loop against the same production fixture. The agent can read at most five lines around the deterministic authored location, perform exactly one single-line edit on that location, and invoke one rebuild-and-compare tool. Scripted mode is a permanent no-token CI gate; a repeatable manual workflow uses GPT-5.6 Responses API strict tools and accepts `OPENAI_API_KEY`, `OPENAI_API_TOKEN`, or `OPEN_API_TOKEN`. The accepted real-model proof on 2026-09-22 read 121/258 source bytes, performed one write and three tool calls, consumed 5,170 tokens, and reduced the exact 350-499px protrusion to a clean V4 comparison with zero findings. Raw, normalized, and resolved source-map aliases are accepted only when they map to the same fixed authored target.
21. **Agent Repair Coverage Matrix V1 - complete.** The permanent acceptance matrix proves both authored direct protrusion constraints currently supported by V4 repair evidence: responsive pixel `min-width` and responsive fixed pixel `width`. Both use the same narrow read -> one-line edit -> production rebuild -> MCP compare path and must finish clean. The same matrix proves `disappearance` and `reparenting` remain non-repairable because V4 intentionally exposes `source: null`; no repair tools are exposed and no source guess is attempted. The real GPT workflow can select either positive CSS scenario.
22. **Scan-Mode Authored Repair V1 - complete.** Scan-mode horizontal-overflow root causes now use the same Source Location V1 and Source Map Mapping V1 pipeline as deterministic compare protrusions. V3/V4 map root-cause source evidence onto grouped scan findings via `groupId`. A real Sass/Vite production acceptance uses a grouped `Scan.source.scss` root cause with multiple affected leaves, requires the scan finding to map back to that authored SCSS, permits one narrow authored-line edit, rebuilds, and verifies a clean `viewportable_scan` result.
23. **Agent Repair Policy V1 + Canonical Agent Evidence V5 - complete.** MCP now publishes a strict per-finding `repair` object instead of requiring agents to infer auto-repair eligibility from source evidence. Introduced compare protrusions and current scan horizontal-overflow findings are repairable only when deterministic CSS attribution, browser-proven stylesheet coordinates, and authored source-map coordinates all exist. Unsupported finding semantics or missing proof layers fail closed with explicit machine reasons. Existing V1-V4 contracts remain stable compatibility boundaries.
24. **Scan Repair Coverage Matrix V1 - complete.** The production Sass/Vite/MCP matrix now proves both scan-mode direct CSS constraints that V5 can authorize: pixel `min-width` and uniquely attributed fixed pixel `width`. Each case must surface an authored SCSS location, receive `repairable: true`, permit exactly one narrow authored-line edit, rebuild, and finish with a clean `viewportable_scan`. This closes the proof gap between V5 policy semantics and scan production acceptance.
25. **V5 Repair Policy Consumption V1 - complete.** The CLI emits strict `agent-evidence.json` beside the rich report. Standalone GitHub job summaries, PR comments, and Check Runs consume that sidecar, while the GitHub App result API accepts the same canonical payload for App-owned Checks. Downstream surfaces render `Auto-repairable` or `Manual review` only from V5 and fail closed when canonical policy is unavailable.
26. **GitHub App V5 Result Acceptance V1 - complete.** A fast deterministic HTTP gate now exercises the real `POST /api/reviews/:id/result` path end to end: invalid bearer credentials are rejected without mutating the Check, canonical V5 repair policy reaches the App-owned Check summary, the review persists a block decision, and duplicate executor delivery remains idempotent.
27. **Multi-page Project Scan V1 - complete.** `slice.config.json` can define a unique explicit origin-relative route set. One CLI/MCP/Action execution reuses the existing single-page scanner for every route, retains route-isolated rich reports and strict Canonical Agent Evidence V5 sidecars, emits a project-level `project-results.json` plus `viewportable.project-agent-evidence.v1` envelope, continues after individual route infrastructure failures, and applies aggregate exit precedence `2 > 1 > 0`. GitHub job summaries and Action artifacts expose the project scope without changing compare-mode publishing semantics.
28. **Changed-Scope Mapping V1 - complete.** Project config maps normalized repo-relative exact files or directory prefixes to one or more explicit routes, with `routes: "all"` for known shared-impact paths. CLI, MCP, and the composite Action accept runtime changed-file sets. Fully mapped changes execute only the union of mapped routes; any unknown-impact file deterministically broadens back to all configured routes. `project-results.json` records configured vs selected scope, unknown files, broadened state, and machine-readable reasons for every executed route.
29. **Route Discovery V2 - in progress; static sources + Next.js manifest adapter complete.** Project scans merge explicit routes, normalized repo route files, same-origin sitemap `urlset` entries, and an explicitly configured Next.js production `distDir`. The Next.js adapter uses Pages/App build manifests to emit only concrete static browser paths and skips dynamic parameters, API routes, Route Handlers, and framework infrastructure instead of guessing values. Discovery preserves provenance, deduplicates deterministically, caps each source at 1 MB and the merged set at 1000 routes, and feeds the final route set into Changed-Scope Mapping. Other framework adapters and constrained crawl remain separate evidence-gated slices; do not introduce an unconstrained crawler.
30. **Application State Matrix - planned.** Compose routes with explicit authenticated state, query/cookie/header/storage inputs, roles, and feature flags without coupling state semantics to detector logic.
31. **Locale and pseudo-localization matrix - planned.** Add browser locale and project-provided locale mechanisms first, then pseudo-expansion and pseudo-RTL once project/state execution is stable.
32. Keep screenshot/pixel verification optional until structural evidence shows where it reduces false positives enough to justify its cost.


After the structural web model proves itself, run a deliberately small React Native adapter spike: normalize one simulator-rendered screen into `SurfaceSnapshot` and prove that an existing shared geometry detector can find a real layout defect without algorithm changes. Capacitor should reuse the browser path first because its UI remains WebView-based.


## Documentation and contract architecture

The architecture knowledge model is now explicit:

- `docs/adr/` for accepted architectural decisions;
- `docs/research/` for evidence and prior art;
- `docs/rfcs/` for cross-cutting proposals and public-contract drafts;
- `docs/DESIGN_BACKLOG.md` for valuable but uncommitted directions;
- `docs/QUALITY_ATTRIBUTES.md` for architecture decision criteria;
- `docs/RISKS.md` for risks and technical debt;
- `docs/GLOSSARY.md` for shared terminology;
- this roadmap for sequenced intended work;
- `CHANGELOG.md` for implemented/shipped changes.

ADR-0001 establishes a standards-first architecture: Viewportable reuses mature protocols at external boundaries, keeps Surface IR internal, and concentrates product-specific engineering in rendered-surface normalization and analysis.

The contract work remains deliberately non-blocking. ReDeCheck benchmarking and the first new structural detector can continue while `ScanRequest` and canonical `Finding` semantics mature through additional callers.

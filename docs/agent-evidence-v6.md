# Canonical Agent Evidence V6

Refs #76, #77 and ADR-0003.

V6 adds explicit requested-check coverage to the existing V5 finding/source/repair contract. CLI, MCP, project scans/comparisons, Action and App support explicit V6 negotiation. V5 remains the default. The implementation history below records intermediate stages; the final acceptance gate verifies the coordinated contract.

## Coverage

One entry describes one requested check at a distinct viewport, comparison or route scope. Disabled checks are not requested. Required checks must be marked required by default by the future execution planner; optional checks represent explicitly permitted partial evaluation. A partially evaluated broad scope must be split into independently evaluated and missing scopes, not marked clean. Found entries reference canonical finding IDs. Missing entries contain a machine-readable reason and a human explanation. A missing capability includes the missing capability names. Counts are derived from entries, not percentages. A result with no requested checks is invalid in this initial contract.

## Execution outcomes

| Exit | Outcome | Meaning |
| --- | --- | --- |
| 0 | clean | Complete evaluation, no findings |
| 0 | partial | Only optional checks unavailable, no findings |
| 1 | findings | Findings, no unavailable required checks or infrastructure failure |
| 2 | infra_failure | Execution or infrastructure failure |
| 3 | required_evaluation_unavailable | Required check unavailable, no infrastructure failure |

Precedence: 2 > 3 > 1 > 0. Findings and their V5 source/repair evidence remain visible for mixed outcomes. Runtime schema validation checks counts, distinct scopes, finding references, exit code and outcome consistency. JSON Schema describes the shape; cross-field invariants require runtime validation.

## Release gate

The staged implementation below describes the migration history. Merge only after the coordinated V6 acceptance gate passes; publication is separate. Historical V5 and immutable release tags remain unchanged.

## Project envelopes

Project scan and stored project comparison use new v2 project envelope identifiers with nested V6 evidence. The request route list and actual route results must match exactly, including URLs and mode. Missing routes must have explicit unavailable or infrastructure evidence rather than disappearing from the result. Per-route findings and named missing checks remain intact; the project summary aggregates counts and applies the same outcome precedence. Route outcome buckets are mutually exclusive, so findingCount can be nonzero even when a route belongs to a higher-priority failure bucket. The old project v1 schemas remain unchanged. Execution is not yet wired to these contracts.

## Detector adapter and CDP capture

The separate V6 capture path validates primary-document geometry/styles/tree and reports paint-order capability only when observed. It counts additional documents without claiming to capture them. A future planner must represent inaccessible or excluded requested scopes explicitly. The detector adapter distinguishes successful raw evaluation, missing capabilities, and infrastructure failure; required defaults to true. Canonical finding IDs are assigned only after the existing enrichment/suppression pipeline has completed. The finalizer must not be called if that pipeline failed or lost evidence. It does not itself prove capture completeness or suppression correctness. Wrapping and cross-version comparison have separate scope requirements and are not instrumented here. Existing V5 capture and execution remain unchanged; its complete-only release gate still needs fail-closed coverage wiring.

## Execution plan

Construct the evaluation plan before capture, with independent requested checks and scopes. Required defaults to true. Explicit optional policy is carried into the matching result and cannot be weakened later. Duplicate requests/results and unexpected scopes fail validation. Any requested check that never reports a result is recorded as infrastructure failure, including optional work. An explicitly reported unavailable optional check can yield partial success, but silent omission cannot. The plan retains findings from successfully evaluated scopes. It is a reusable accounting primitive; production scan/compare planning and version routing still need wiring. It cannot prove that a caller supplied every enabled check.

## Scan reconciliation and canonical builder

ScanEvaluation creates the request set for the three existing viewport detectors and one cross-width wrapping check when at least two widths are requested. Single-width scans do not request wrapping; this is an explicit scope decision. Successful completion is recorded only after evaluation, enrichment and suppression. Cross-width wrapping requires exactly the planned viewport set. Missing results remain infrastructure failures. The V6 builder reuses V5 finding and repair enrichment but computes its outcome independently from coverage. It rejects unrecognized legacy execution codes. The primitives are not yet called by runScan; the next step is wiring the actual detector/capture/suppression pipeline, handling partial scopes and boundary enrichment, and adding execution acceptance. No public V6 flag is enabled.

## Complete-only V5 scan release guard

The existing CLI scan now creates ScanEvaluation before browser launch and validates observed capture capabilities on sample captures and boundary probes. The current collector can decode only one CDP document, so multiple observed documents fail closed instead of silently claiming complete evaluation. Successfully completed viewport checks are recorded after enrichment and suppression; wrapping is recorded after the full sample set is processed. The coverage guard runs before a V5 report is published. Missing capabilities, incomplete capture, or incomplete required work are legacy infrastructure failures (exit 2). This is a deliberate stricter compatibility gate, not V6 output; existing complete V5 report shape and exit codes stay unchanged. This guard does not establish full coverage of inaccessible frames or shadow roots, and it does not retain partial results when runScan throws. Comparison, project-level V6 routing and partial-evidence persistence are still separate release work.

## Partial scan artifact persistence

The isolated partial writer stores validated completed viewport evidence and coverage in a fresh execution directory, using results.partial.json and the explicit results.partial.v1 evidence format. It conservatively omits boundary claims from interrupted work, derives observed summary counts and writes the underlying report before canonical V6 evidence. It never updates a shared successful results.json or reuses a previous partial directory. The caller must supply only verified completed viewport/root-cause observations and an execution error. This writer currently handles infrastructure failure (exit 2), not optional or required unavailable execution without infrastructure failure. It is not yet called by runScan or project/MCP consumers; partial artifact routing, write-failure handling, and browser lifecycle integration remain open.

## Scan runtime failure diagnostics

runScan now snapshots completed viewport evaluations after enrichment and suppression, and replaces that snapshot only after wrapping finishes and coverage is reconciled. It closes the browser before publishing successful legacy results. On capture, navigation, wrapping, boundary, cleanup or output failure it attempts to persist a fresh V6 partial diagnostic and reports its exact path on stderr, retaining legacy exit 2. Root-cause observations come from completed sample widths, not interrupted boundary probes. A failed diagnostic write preserves the original error and reports the write failure. Previously written success artifacts in a reused output directory are not removed; the exit code and explicit diagnostic path are authoritative. The new integration fixture introduces a same-origin document at the second sampled width after an overflow finding at the first. This is diagnostic persistence only: project and MCP consumers do not yet load that partial V6 artifact, nor does the legacy path distinguish exit 3.

## Structural comparison coverage foundation

ComparisonEvaluation plans overlap, protrusion, reparenting and disappearance regression checks at comparison scope because canonical findings span sampled ranges. Appearance is currently a resolved change, not an introduced regression. It requires the exact requested viewport matrix before recording completion and associates introduced finding IDs by type. Live and stored candidate captures now require a nonempty single captured document with geometry, computed styles and tree, including live boundary probes. Stored baseline matrix and provenance rules remain unchanged; existing baseline fixtures are not regenerated. Legacy compare output is still V5 and completion-only. This does not establish coverage for every DOM node or ambiguous identity match, nor track exact-boundary or source attribution as independent checks. Partial comparison persistence, project routing and explicit V6 output remain open.

## Partial comparison persistence

Superseding the initial comparison-scope plan, each regression check now has independent viewport scope. Complete reports map aggregated finding IDs to their actual sampled widths. Live comparison records a completed pair as soon as both captures for a width exist and waits for both capture loops to settle before closing the browser. Stored comparison records each validated candidate/stored pair. Single-page CLI comparison failures during capture, comparison, range refinement, attribution or browser shutdown preserve sampled findings in a fresh partial-compare directory. No exact boundaries or source attributions are claimed in the conservative diagnostic; each completed width is reported separately, avoiding inferred continuity across missing samples. The V6 evidence uses structural-diff.partial.v1 and legacy exit 2 remains unchanged. Project/MCP routing, comparison output-write failures and full V6 negotiation remain open. Approved baseline fixtures are untouched.

## Explicit single-page CLI negotiation

Use --evidence-version 6 to opt into canonical V6 for scan, live compare or stored single-page compare. Version 5 is the default and preserves raw --json output and ordinary output paths. V6 allocates a fresh v6-scan- or v6-compare- execution directory under --out. With --json it prints canonical evidence, including coverage, exit code, and the raw report path; on failure it prints the canonical partial diagnostic when persistence succeeds. Human output includes coverage and the canonical artifact path. Unknown versions are rejected. Project commands and baseline updates reject V6 until migrated. This stage does not yet classify missing capabilities as exit 3 at runtime: the complete-only capture guards still produce infrastructure exit 2. V6 is opt-in; MCP and GitHub consumers are not yet migrated. No conversion of incomplete V6 evidence into V5 is performed.

## V6 scan runtime outcome classification

Explicit V6 scans continue over requested widths when a known capability is absent or capture includes multiple documents. Only dependent checks are unavailable for missing paint order; multi-document captures are omitted from completed viewport evidence and recorded as partial_capture. Wrapping requires all widths and its geometry/style/tree inputs. Incomplete scans skip boundary refinement and research output, preserve completed findings, and return exit 3 for required unavailable checks, unless an infrastructure or cleanup failure takes precedence with exit 2. V5 retains the existing complete-only guard and exit 2 behavior. Invalid CDP responses and unexpected execution errors remain infrastructure failures. Comparison runtime classification and consumer migration are still open. No changes to the release scope or approved baseline fixtures.

## V6 comparison runtime outcome classification

Live and stored single-page V6 comparisons continue sampling after a known unavailable structural capture. Each unavailable width is recorded for all four regression checks, with an explicit missing-capability or partial-capture reason. Both live capture loops settle before classifying the run: unexpected execution or cleanup errors retain exit 2 precedence. When only required samples are unavailable, the partial diagnostic preserves completed sampled findings and returns exit 3. V5, baseline update and unmigrated project consumers remain complete-only. An unavailable exact-boundary probe still fails closed as exit 2, since it is outside the sampled coverage matrix; no exact boundary is claimed in the partial artifact. No baseline fixtures were regenerated.

## V6 project scan runtime

Explicit V6 project scan uses the existing discovery and changed-file scope plan, allocates a fresh v6-project- directory, and retains each selected route's canonical V6 evidence including partial diagnostics. The project envelope records the exact requested routes, aggregate checks and outcomes with precedence 2 > 3 > 1 > 0. The JSON stdout is the strict project evidence envelope; route diagnostics and the project report remain on disk. A route execution that throws before returning evidence is represented by an infrastructure failure with its full planned checks unavailable. Discovery/configuration errors before a route plan exists remain ordinary exit 2 errors. V5 project scan is unchanged. Stored project comparison and downstream consumers are not yet migrated.

## V6 stored project comparison runtime

Explicit V6 stored project comparison validates the full approved baseline and route set before running. Each route receives its own capture diagnostics; completed sampled findings survive unavailable widths and route failures. The project envelope aggregates all requested routes with precedence 2 > 3 > 1 > 0 and publishes in a fresh v6-project- directory. JSON stdout contains canonical project evidence. Invalid baseline setup before route execution remains a plain exit 2. V5 project comparison and baseline update remain unchanged; no baseline fixtures were regenerated. The stored baseline acceptance script exercises mixed findings, required unavailable and infrastructure failures, then a clean rerun with unchanged approved baseline bytes. Downstream consumers remain to be migrated.

## MCP negotiation

MCP scan and compare accept evidenceVersion as the string "5" or "6" (default "5"). V6 invokes CLI JSON mode, validates the canonical schema and mode/exit metadata, and checks the persisted evidence and report paths within the fresh execution directory, including route evidence. Exit 1 remains product evidence; exit 2 and exit 3 are MCP tool errors with structured evidence retained. Missing/invalid evidence before a valid result exists returns a distinct viewportable.mcp-execution-error.v1 diagnostic (exit 2), never a synthesized V5 success or invented coverage. Text summaries distinguish retryable infrastructure diagnostics from unavailable required checks. V6 output is bounded to 32 MiB-equivalent string capture; truncated output fails closed. V5 remains the default. GitHub consumers still require migration.

## Standalone Action negotiation

Set evidence-version: '6' to opt in. Both scan and compare use canonical JSON, verify mode, exit code, schema, persisted evidence and report paths in a fresh invocation directory, then publish only current artifacts. Partial and project evidence is retained. Job summaries, managed PR comments and Check Runs distinguish exit 3 from infrastructure failure and show coverage, unavailable checks and findings. Check conclusion is action_required for either exit 2 or 3; exit 1 is failure. V5 remains the default. App ownership of Cloud Check Runs is unchanged. App result ingestion is the remaining part of this migration.

## GitHub App result ingestion

The existing authenticated review result endpoint accepts evidenceVersion: "6" and canonical single-page or stored project comparison V6 evidence. The App validates the schema and submitted exit code and renders the same coverage/finding summary as the standalone Action. Exit 3 completes the existing App-owned Check Run as action_required and persists the distinct required_evaluation_unavailable decision, including on idempotent duplicates. Unknown or inconsistent V6 results fail closed as infra_failure. Existing V5 result submissions remain compatible. No new Check Run owner, executor, deployment or external service is introduced.

## Coordinated final acceptance

Full CI verifies contract and mixed outcome tests, real Chromium CLI scan and comparison, project aggregation, MCP stdio and golden agent flow, standalone Action outputs and authenticated App result transport. A mixed live comparison passes its actual Action-generated exit 3 canonical artifact to the App HTTP endpoint; coverage, findings, unavailable reasons and idempotent App-owned decisions must survive. A mismatched exit code and unsupported evidence version must fail closed; stale artifacts must not be published. The committed baseline checksum gate remains mandatory. No production App deployment or npm publication is part of this gate.

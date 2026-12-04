# Canonical Agent Evidence V6 - foundation

Refs #76, #77 and ADR-0003.

V6 adds explicit requested-check coverage to the existing V5 finding/source/repair contract. The initial schema and pure outcome resolver are not yet wired into execution. The CLI, MCP, project reports, Action and App remain V5 until the coordinated migration is tested.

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

## Remaining migration

Project V6 envelopes, real detector/capture coverage instrumentation, required-scope planning, explicit version selection, fail-closed V5 behavior, CLI/MCP/Action/App propagation, compatibility and mixed-scope acceptance are separate implementation steps. Do not enable V6 or publish until the coordinated contract is verified. Historical V5 and immutable release tags are unchanged.

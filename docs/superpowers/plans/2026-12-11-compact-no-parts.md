# Compact No-Parts Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans. Scope: #317 only; reviewed selection/placement blockers remain outside this slice.

**Goal:** Distinguish “no part selected” from “selected a part, but there are no candidates,” without changing any move or token semantics.

**Architecture:** The existing `planCompact` no-frames path already knows which parts were selected. Add the explanation to its text report and structured extra fields, leaving `noChanges`, exit code 0, the plan and all gates intact.

**Tech Stack:** TypeScript, Bun, existing evidence planner and golden replay.

**Spec:** §4.4 of [session draft and review disposition](../specs/2026-12-11-session-test-layout-and-compaction-design.md). Use the rc=0 alternative. No change to selection, default operation, archive content or compatibility.

## Global Constraints

- `compact FILE --dry-run` with no `--bodies`, `--section`, `--criteria-manifest` or `--close-notes`: preserve stdout `(no changes)`, explain selectable parts in stderr/report, `reason: "no-parts"`, `selectedParts: []`.
- With a selected part but no candidates keep existing output. A normal non-preview invocation still requires the plan gate. Invalid flags and stale plans still take precedence.
- No real writes; use isolated tests. Re-record only a proven affected, non-retired case, with all other expectations frozen.

## Review Focus

- An empty ledger and one holding compactable rounds both get the same no-selection explanation.
- `--keep` without `--bodies`, a missing ledger and an invalid plan must still refuse via their original paths.
- With `--bodies`, confirm the same preview and subsequent byte-exact restoration as before.

## Task

- [ ] In `tests/compact/compact-no-options.test.ts`, assert text report and JSON `reason`/`selectedParts` for a bare dry run on a movable fixture; assert no write. Run it and observe RED.
- [ ] In `src/write/planners/compact.ts`, compute the no-selection predicate from existing normalized inputs and populate the no-frames report and extra fields. Do not skip the existing guard and token calculations.
- [ ] Run targeted compact suite and typecheck. Replay the affected golden case with existing baseline and new build; if exactly the intended fields differ, record case `e0746a4ae8958906` only after confirming it is not retired. Verify the new bytes and check that other cases did not change.

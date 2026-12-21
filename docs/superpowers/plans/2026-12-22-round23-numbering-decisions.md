# Numbering Decisions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent a default allocation from absorbing an unresolved existing citation and make explicit-reclaim advice reflect known evidence.

**Architecture:** At an exact candidate consult hard reservations first, then an indexed exact prose reference. Keep the legacy eligibility for creating a reclaimable marker separate from mere collision avoidance. Share known skipped-marker provenance with diagnostics; leave the full archive proof on the explicit path.

**Tech Stack:** TypeScript; Node 22+, Bun; existing number and interval indexes.

**Spec:** `docs/superpowers/specs/2026-12-22-round23-numbering-decisions-design.md`, including independent review constraints.

## Global Constraints

No new ledger format, no weakening existing archive or numbering proofs, no full archive check per diagnostic, no user ledger edits. Preserve exact ID key, stable order, snapshots, and existing `skipped` JSON semantics. Audit golden differences against `.dist-round23-base`.

## Review Focus

Range goes past frozen ceiling; bare then explicit same-number citation; mixed hidden and standalone skip; archive already known unreadable; a prior manifest item has a reference with synthetic coordinates. Test each on the owning CLI path instead of only a helper.

### Task 1: Shared allocation rule and receipts

**Files:** `src/issue-allocation.ts`, `src/write/planners/issue.ts`, `src/write/planners/new-manifest.ts`, `tests/write/new-manifest.test.ts`, `tests/check/table-reservations.test.ts` and targeted single-new test.

- [ ] Add CLI regressions: `See #2 and #3` after #1 allocates #4 and only #2 enters `skipped`; `2–10` held + bare #11 allocates #12 without redundant marker; external #3 and solitary #90000 do not block; sequential and manifest produce identical files and the latter can cite a prior item's body without a pseudo-ledger line. Assert both text and JSON provenance. Existing overlapping structural/prose fixture must assert structural evidence and unchanged write permissions.
- [ ] Run the targeted Bun tests and confirm the old selected IDs and overlap marker (not a fixture error) cause the failures.
- [ ] Move the two first-reference lookups into one `allocationReferences()` index with `add(references)` and candidate lookup with cutoff. Combine them through `nextIssueAllocation()`; each step yields structural hold, reclaimable prose skip, or conservative avoidance. Retain actual origin and use the existing monotone range index for single automatic allocation too. Thread the new decision through both receipts and marker writes; numeric alignment, source ordering, and manifest prefix behavior are observable.
- [ ] Run new and adjacent targeting tests and typecheck; collect the accepted changes in a scoped commit.

### Task 2: Match W271 advice to explicit-reclaim prerequisites

**Files:** `src/ledger.ts`, `src/issue-allocation.ts`, `src/ledger-check.ts`, `src/write/planners/issue.ts`, `src/write/planners/sync.ts`, `tests/check/preamble-marker-placement.test.ts`, `tests/check/missing-ids.test.ts`, `docs/spec.md`, `CHANGELOG.md`.

- [ ] Add cases: hidden-only and mixed marker cite #2, stable actual origin for `check` and `new`; standalone marker succeeds, or missing referenced archive means restore first; local hard reservations take priority. When an ambiguous avoidance advances high-water, a follow-up explicit new reports W211 and retirement preview uses neutral wording.
- [ ] Observe baseline failures with `TZ=UTC bun test tests/check/preamble-marker-placement.test.ts tests/check/missing-ids.test.ts` and the explicit reclaim regressions.
- [ ] Share cached skipped provenance and the blocker's wording; move known local hard claims ahead of archive reclaim checks. W271 uses known W277/W278 and loss provenance collected in the same check; it does not rerun archive validation. Keep `registeredRemoved` compat field, revise text that used to assert the weaker history heuristic as fact. Update public docs and CHANGELOG.
- [ ] Run targeted numbering/reclaim/retirement tests, typecheck and independent review. Then proceed to the reviewed source-block plan. At combined gate audit intended golden and run read, growth, platform, and post-merge checks.

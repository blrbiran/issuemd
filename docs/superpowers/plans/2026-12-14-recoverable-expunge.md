# Recoverable issue retirement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refuse unreadable export dependencies and correctly distinguish an already retired exact ID from an ID about to be released.

**Architecture:** `planExpunge` proves the precise leaving attachment set before target preparation. Shared reservation difference applies safe retirement coverage as intervals. The target remains one user-chosen Markdown file; a stronger self-contained format is an independently testable follow-up to the safety gate.

**Tech Stack:** TypeScript, Bun, existing plan/executor and indexed archive readers.

**Spec:** `docs/superpowers/specs/2026-12-14-recoverable-expunge-design.md` (reviewed); this plan explicitly covers its first safety delivery. The end-state export format is not implied by tests for this delivery.

## Global Constraints

Never write the tester ledger or reclaim source frames. A refusal occurs before target publication. Never claim self-contained or verified content solely from the presence of a Markdown table. Preserve platform and retry guard semantics and old records without inventing new evidence. Corpus tests and retired coverage are not dropped.

## Review Focus

Exact retirement cannot cover a suffix sibling; no per-member traversal of a large citation range; preamble id records must parse as valid evidence; cite-only gaps still protected; unrelated missing companion frames must not be hidden and must not block a target that does not depend on them. Verify body/criteria/close-note and nested evidence ownership separately from moving current text.

---

### Task 1: Safety gate and retirement coverage

**Files:** `src/expunge.ts`, `src/drop.ts`, `src/write/planners/maintenance.ts`, `tests/archive/retirement-safety.test.ts`.

**Interfaces:** Existing `planExpunge(ledger, file, ids, readArchive)` and `freedIdList` remain; use exact retirement markers from the candidate ledger to subtract only IDs already reserved from a disappearing reference span. `verifyRemovedPointers` applies equally to numeric, suffix and mixed target sets and identifies the blocking pointer. Referenced claims only are subject to the new gate.

- [ ] Write CLI regressions: missing numeric `kind=criteria` and `kind=body` preserve W278 and no target on preview; retired #3 in #6’s body/citation table is not freed, unretired ID remains a refusal; exit and ledger/target bytes asserted. Include sibling suffix and cited interval tests or explicit limitations.
- [ ] Run `bun test tests/archive/retirement-safety.test.ts` and confirm failures for missing-pointer and existing-retired cases.
- [ ] Replace suffix-only checks with one ownership proof; account for exact retired IDs in the common comparison using `IdSet` overlap and safe interval subtraction. Remove redundant planner post-filter only after proving all original tests and negative controls.
- [ ] Exercise `bun test tests/archive/retirement-safety.test.ts tests/archive/expunge.test.ts tests/archive/expunge-evidence.test.ts tests/archive/expunge-to.test.ts tests/archive/expunge-target-binding.test.ts`; run source/type gates.
- [ ] Review any changed refusal and no-write corpus effects; retain legacy dependencies in docs and receipt. Gate full frozen and both platforms before commit.

### Follow-up boundary

Use the proof returned by the first delivery to implement a closed owner/frame graph, self-contained readback and per-ID digest tied to the ledger before promising complete recoverability. Reuse generated target attachment syntax; do not flatten distinct authority/provenance levels into `verified`. An intentionally conservative proof failure remains closed rather than dropping the only recovery pointer.

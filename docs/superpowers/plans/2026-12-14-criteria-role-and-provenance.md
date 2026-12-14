# Criteria role and provenance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** English and Chinese ledgers share a consistent criteria role; legacy fallback text is not proof of item count or authority to replace, and lost items require a reviewed input.

**Architecture:** Use one canonical label predicate and per-profile rendering at generation, one proven itemization classifier and one planner/executor gate. Visible role recognition does not imply authority to overwrite archived criteria.

**Tech Stack:** TypeScript, Bun tests, existing write planner, criteria record and archive.

**Spec:** `docs/superpowers/specs/2026-12-14-criteria-role-and-provenance-design.md` (independent spec review incorporated).

## Global Constraints

No translation of structural H2s or external test ledger writes. Both canonical spellings parse in either profile; English is only the default rendering for the starter. Preserve existing close/reopen and guard compatibility for operations outside these changes. All bytes unchanged on refusal; missing authoritative archived text is never synthesized from a short summary.

## Review Focus

Check both spellings in both orders including equal/empty conflicts; a fenced heading must not count; typed `criteria` writes into an English body should keep its spelling; count justification and overwrite authorization differ; a no-credential stale or absent token cannot partly write a narrow status+note.

---

### Task 1: Role and rendering (#367)

**Files:** `src/ledger-edit.ts`, criteria-role vocabulary, `src/ledger-read.ts`, `src/write/planners/issue.ts`, `src/write/planners/criteria.ts`, `src/reopen-workflow.ts`, direct consumers, `tests/check/english-criteria.test.ts`.

- [ ] Test English localized starter skeleton and an explicitly supplied English two-item `Acceptance criteria`; assert `show`/`check`/body-derived close/reopen, `criteria` updates without adding a Chinese block, and preserved legacy Chinese. Add mixed canonical before deduplication and fenced/inline controls.
- [ ] Run the focused test with `bun test tests/check/english-criteria.test.ts` on old code; prove intended failures.
- [ ] Introduce shared exact-visible criteria-role predicate and known English skeleton labels; replace exact old canonical tests by semantic predicate where the comparison is not intentional historical detection. Route skeleton generation and write-target name selection through the existing language profile, preserving the existing block label. Add a shared mixed-canonical check before any automatic selection.
- [ ] Re-run targeted suites, typecheck and CLI help examples.

### Task 2: Proof of itemization and of explicit override (#354)

**Files:** `src/criteria-source.ts`, `src/criteria-items-record.ts`, `src/close-workflow.ts`, `src/reopen-workflow.ts`, `tests/archive/criteria-archive.test.ts`, `tests/close/reopen-criteria.test.ts`.

- [ ] Reproduce single-line historical prose counted as a real item, including manifest and readable backing body; three explicit listed items remain three; missing frame stays refused.
- [ ] Share proven counting logic on the closed source and record inventory. For the reopen portion, record explicit authoritative new overrides and keep conflicting legacy payloads visible and non-authoritative until resolved; pin #237 with old and new fixtures. Never change opaque old-cell roundtrip in the absence of a competing kept body.

### Task 3: Verified lost-item replacement (#308)

**Files:** `src/write/text.ts`, `src/write/executor.ts`, `src/write/types.ts`, `src/write/planners/criteria.ts`, `tests/write/reviewed-contracts.test.ts`, focused criteria/narrow tests.

- [ ] Test `criteria` and `narrow` including note+status against missing/bare/full token; explicit removed/reworded/duplicate count, addition and reorder controls. Confirm no change on refused transaction.
- [ ] Reuse exact pre/post multiset loss in the plan and enforce a post-plan preview-required policy in the common executor before any write without double planning. Use identical diff facts for receipts, retain similarity only for presentation.
- [ ] Run source/type tests and full/frozen, preserve tested moved-body and Windows policies, and review intentional corpus changes per ID. Do not claim same-issue auto-merge implemented by this task.

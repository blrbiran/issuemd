# Evidence and Criteria Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Permit provably exclusive moved evidence to accompany an expunged row, and separate trailing example fences from current criteria without changing history.

**Architecture:** Reuse the expunge target publication path, attach a strictly proven ledger range, and bind the archive read set. Introduce an explicit current-only criteria projection; keep raw history and invariant checks unchanged.

**Tech Stack:** TypeScript, synchronous Node filesystem APIs, Bun tests, frozen golden fixtures.

**Spec:** `docs/superpowers/specs/2026-12-12-dogfood-evidence-and-criteria-design.md`, after independent design review.

## Global Constraints

- No new persisted format, sidecar journal, CLI flag, or npm publication. Real ledgers are read-only.
- Target first; do not bypass the ledger lock, source-byte comparison, or attachment/ID conservation.
- Maintain existing read/write behavior outside the selected shapes. Audit intended golden and frozen oracle changes per case.

## Review Focus

- Target published before ledger; retry with a fresh preview reuses the single identical row/attachments, altered target refuses.
- Owner link in an archive rather than kept body; retained/duplicate evidence reference rejects before publishing.
- Archive changing after preview and under the lock; neither destination nor source changes on refusal.
- Malformed generated shape, wrong owner anchor or trailing prose; don't move an unverifiable range.
- List continuation and historical criteria; explicit nested examples stay in items and a closed row's criteria are unchanged.

### Task 1: Exclusive evidence and interrupted expunge

**Files:** `src/expunge.ts` (range integration and recovery), `src/expunge-evidence.ts` (pure ownership proof), `src/commands/maintenance.ts` (read set), `src/write/planners/maintenance.ts` (shared archive facts), `tests/archive/expunge-to.test.ts` and `tests/archive/expunge-evidence.test.ts`.

- [x] Write regressions: kept and default close → preview returns 0, attachment includes the exact anchor through close fence, apply returns 0 and removes the original definition with no W289. Extra anchor occurrence in retained text/frame, invalid evidence framing, missing relied-on archive and post-review or lock-time archive drift must return 3/4 with zero source and destination writes. Interrupt via `ledger-write` test hook after target publication. New preview reuses exact row and attachment; changed same-id row/section or foreign generated header refuses.
- [x] Run `TZ=UTC bun test tests/archive/expunge-evidence.test.ts tests/archive/expunge-to.test.ts`; verify the existing refusal and target reuse gap fail the new tests.
- [x] Implement `expungeEvidence(ledger, selected: ReadonlySet<string>, readArchive: () => ArchiveRead)` returning owner-indexed ranges or a named refusal. Use verified kept-body ranges and the uniquely matched owner body archive frame for proof of a visible generated link. Scan for competing raw mentions in the ledger and parsed payloads; unknown shapes fail closed. Add these ranges before final candidate assembly. One archive read for ownership and reservations; wire archive read-set capture, including locked recheck, in the existing executor policy. Reject same-ID conflicting or duplicate target rows on recovery, while preserving exact replay and legacy targets.
- [x] Re-run targeted tests, typecheck, frozen executor pins, and audit affected golden cases before committing.

### Task 2: Current criteria projection

**Files:** `src/ledger-edit.ts` (projection and shared boundary), `src/ledger-read.ts` (open show/list), `src/close-workflow.ts` (current promotion), `src/reopen-workflow.ts` (exact record match for keeping the original body), `tests/check/fence-criteria.test.ts`.

- [x] Test that open show/list project `['甲。','乙。']` when a detached fence follows; `--keep-body` promotes the same list and retains the fenced bytes. Default close still refuses, an indented example and a fence followed by another list item still count, and a historical closed row keeps its old items. Test that the raw replacement guard still sees the removed fenced bytes.
- [x] Run the fence suite and observe the old open view and kept close include `code line`.
- [x] Add explicit `currentCriteriaOccurrences(occurrences)` that truncates a canonical block only at the existing detached-fence rule and derives its cell and items from the remaining lines. Call it only when projecting an open row or closing with a body-derived cell; don't change legacy extraction or the guard inputs. Keep the W268 signal and document the retained fence.
- [x] Re-run fence, show/list, close/reopen and write-guard tests. Verify and record authorized golden byte changes before committing.

### Integration

- [x] Run typecheck, test/layer gates, the full suite, golden and the final build. Review the code and reconcile failures. Fast-forward local `main`, rebuild installed `dist`, and record the evidence in `docs/handoff/handoff.md` without a hard-coded HEAD. Keep the testers' ledger read-only.

Remote delivery uses this session's approval only; see the handoff's live Git and CI commands for status.

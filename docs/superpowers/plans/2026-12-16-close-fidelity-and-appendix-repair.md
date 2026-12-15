# Close Fidelity and Appendix Repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make ordinary closure lossless, exercise real directory reopen placement, and make provably safe W284 runs mechanically repairable.

**Architecture:** A pure no-backup reopen renderer also proves that a planned close can omit a body frame. Legacy and catalog body sources feed shared reopen candidate construction. Appendix repair consumes the same run inventory as W284, generates only insertions, and applies through the existing reviewed executor.

**Tech Stack:** TypeScript, Bun tests, existing Node ≥20 CLI and archive frame publisher.

**Spec:** `docs/superpowers/specs/2026-12-16-close-fidelity-and-appendix-repair-design.md`

## Global Constraints

No new persistent format, compatibility copy, side index, journal, global token contract, or catalog production writer. Tester ledger readonly. Preserve authorized legacy edits and existing archive/write gates. Default close falls back to existing inline storage only for known unsupported archive writes. Use a fresh `.dist-close-fidelity` build and keep the linked CLI and default golden input untouched during development.

## Review Focus

Verify plain close doesn't need a new archive open; nested whitespace survives both body storage forms; replay after changing known platform policy cannot silently switch storage; real headerless archive evidence transfers at its final ID/offset; a generated H3 cannot capture an H4 or next managed pointer.

---

### Task 1: Decide whether close can omit a backup by actually rendering what reopen can restore

**Files:** `src/close-workflow.ts`, `src/reopen-workflow.ts`, a focused pure renderer module, `src/write/planners/close.ts`, `src/commands/close.ts`, `tests/close/close-fidelity.test.ts`, `tests/archive/archive-unsupported.test.ts`, close/spec references.

**Interfaces:** shared pure `reopenSkeletonBody(id, title, words, label, cell, items): string[]`, using only proven item records. Private close storage mode chosen after existing criteria validation. Default and batch call `planOpenClose`; explicit keep/drop semantics remain separate.

- [ ] RED: Add CLI round trips that assert nested `printf 'a  b\\n'` and inline `a  b` keep exact payload; add simulator fallback, ordinary fast path, no archive on preview, and failed apply no writes. Run `bun test tests/close/close-fidelity.test.ts`; expect failures at the missing backup/unsupported storage.
- [ ] Extract renderer; compare original payload against what planned closed cell + proven items can render at most once. Reuse current backup when any author lines differ. Reuse inline when platform lacks external writes, without bypassing criteria gates; bind and report storage policy and preserve idempotent matching closes.
- [ ] GREEN: `node scripts/build.mjs --out .dist-close-fidelity` and `ISSUEMD_BUILD_DIR=.dist-close-fidelity bun test tests/close tests/archive/archive-unsupported.test.ts` → zero failures. Prove explicit drop/keep, batch preserving and real storage exception zero-write. Update current docs/contract tests then commit code with checked diff.

### Task 2: Validate actual catalog reopen placement and evidence ownership

**Files:** `src/reopen-workflow.ts`, `src/write/closed-catalog-reopen.ts`, `tests/archive/closed-issue-catalog-reopen.test.ts` and related regression fixtures.

**Interfaces:** supply actual `EditSource` plus `ArchivePhysicalFacts` and id to `prepareClosedCatalogReopen`; feed a verified body and `ClosedCriteriaSource` to existing reopen construction through an optional internal source, not production dispatch. Reopen returns candidate body/position for proof.

- [ ] RED: Actual `narrow`, `body --to-archive`, `close`, then upgrade isolated fixture to a valid read-only catalog using the untouched frames. Assert `prepareClosedCatalogReopen` returns original headerless payload with the same live evidence that ordinary reopen restores. Run `bun test tests/archive/closed-issue-catalog-reopen.test.ts`; expect the current `cannot take a live evidence claim` failure.
- [ ] Reuse the actual reopen candidate and its normalized line records. Keep the physical SHA and uniqueness proof. Verify live marker at the restored original line or uniquely mapped final line after permitted criteria/history transformations, then stage residual membership. Prove whole restored body bounds/unused history; don’t change the write block on any catalog ledger.
- [ ] GREEN: `bun test tests/archive/closed-issue-catalog-reopen.test.ts tests/archive/closed-issue-catalog-read.test.ts tests/archive/closed-catalog-expunge-export.test.ts tests/close` → zero failures. Test lost, shifted or ambiguous evidence and unaffected unattached history. Commit scoped changes after review.

### Task 3: Repair W284 with a batch of proved in-place insertions

**Files:** `src/stray-appendix.ts`, focused write planner, `src/commands/sync.ts`, `src/cli-shared.ts`, `src/cli-help.ts`, `src/ledger-check.ts`, skill/docs, `tests/archive/stray-appendix.test.ts`.

**Interfaces:** `sync FILE --appendix-strays (--dry-run | --if-unchanged TOKEN)`; JSON has structured moved/kept runs with exact line range and skip reason. Diagnostic facts and candidate share structural inventory; repair does not publish any frames.

- [ ] RED: Use `withNote` fixtures; assert W284 is repaired by one reviewed apply with original prose/frames unchanged. Also assert visible H4 and managed frame captures are skipped, stale gate writes nothing, repeats have no next. `bun test tests/archive/stray-appendix.test.ts` → new option/repair tests fail before code.
- [ ] Add guarded mode to command table, select physical spans from run inventory and H3 boundaries, deterministic unique safe titles, candidate from all original lines + inserts. Revalidate W284 using line remap and ensure no changed custody. Keep existing structural failure/retirement guards.
- [ ] GREEN: `bun test tests/archive/stray-appendix.test.ts tests/archive/section-retirement-cli.test.ts tests/cli/recovery-advice.test.ts` → zero failures. Document the command and unchanged unsafe cases. Commit scoped diff.

### Final verification and integration

- [ ] Full typecheck, frozen suite, targeted Windows strategy, golden against isolated build, growth against existing clean `.dist-test`. Audit every expected golden delta and preserve metadata/retirement/original corpus; no unauthorized corpus overwrite.
- [ ] Fresh branch reviewer checks the three paths and review-focus cases. Resolve important findings with RED→GREEN. Record the existing `/dev/fd` flaky baseline separately. Commit handoff without hardcoding HEAD. Only merge and push an accepted complete result; otherwise leave recoverable branch and exact blocker, no package release.

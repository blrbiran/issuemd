# Scoped nearby criteria repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A W264 recovery preview safely fixes the affected issue without touching unrelated issues.

**Architecture:** Extract a pure, shared candidate proof for scoped merging and explanatory relabel. Render actionable W264 from that proof at the CLI boundary; retain independent diagnostic facts and ordinary write validation.

**Tech Stack:** TypeScript/Node 20+, Bun tests, existing write executor and golden replay, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-17-nearby-criteria-repair-design.md`

## Global Constraints

Keep W264 detection, advisory class and diagnostic field shape; no automatic prose interpretation, no new persistent format or archive reads for advice. Unscoped merge behavior remains compatible. Explicit selected edits require S-I and commit all or none. Test only fixtures; never change tester ledgers. Preserve retired oracle cases and byte-level persistence proofs, verify default golden before integration.

## Review Focus

- Existing continuation/new continuation and a non-empty merge which leaves W264: refuse the scoped command and recommend no merge (Task 1).
- Unknown, closed, shared, suffixed IDs and normalized ranges; crossed or stale tokens never write (Task 1).
- A repeated source with an earlier unreported occurrence, existing Explanation, qualified source, and shell-sensitive path: only the intended block is offered (Task 2).
- Selected scope has no confirmed work; unrelated issues remain byte-identical and no next command is printed when there is no work (Tasks 1–2).
- Mixed list and prose and multiple close IDs: do not promise merge or imply `--keep-body` fixes continuation (Task 2).

---

### Task 1: Prove a scoped merge and apply via the existing executor

**Files:** `src/ledger-edit.ts`, `src/write/planners/sync.ts`, `src/commands/sync.ts`, `src/cli-help.ts`, `tests/check/criteria-prose-repair.test.ts` (or a new nearby-merge suite).

- [x] Write RED checks for `sync FILE --merge-nearby --ids 3 --dry-run`: only #3 is previewed, `nextCommand` executes, #2 remains unchanged. Exercise multiple/suffixed IDs, conflicting selection, bare and stale token, mixed safe and blocked IDs, both W281 directions, and valid no-op.
- [x] Reuse the bounded `--ids` parser and unique owner validation; bind the sorted selection into operation digest and require complete S-I. Reuse `mergeNearbyCriteria` and actual body assembly in `planScopedNearbyMerge(body, offset, parsedBlocks?)`; reject remaining W264 or unsafe criteria boundaries. Update lookup sets incrementally and assemble disjoint ranges once; keep unscoped output order and byte semantics.
- [x] Run scoped tests, existing merge tests, and typecheck. Check dense-input growth and confirm legacy golden fixture effects are unchanged.

### Task 2: Derive W264 recovery from proved body edits

**Files:** `src/criteria-repair.ts`, `src/ledger-check.ts`, `src/ledger-read-use-cases.ts`, `src/close-workflow.ts`, `src/write/text.ts`, `src/write/planners/body.ts`, `src/ledger-edit.ts`, `tests/check/criteria-prose-repair.test.ts`, `docs/spec.md`, `skills/issuemd/references/check-codes.md` and relevant help/reference entries.

- [x] Write RED CLI tests for `check`/`close` offering the same quoted scoped preview, no merge when list+prose blocks it, unused target, exact `--occurrence`, qualifier preservation, and no executable command to an ambiguous owner. Test POSIX execution and stdin fallback.
- [x] Extract the current pure relabel proof from the writer. At the presentation boundary build one issue recovery using `planScopedNearbyMerge` or the existing prose proof. Keep path-independent warnings for guard comparisons; render known blocking facts rather than unverified commands. Exercise write-side pending advice as well. Keep W261-specific suggestion work explicitly outside this change.
- [x] Run targeted regression, typecheck and independent code review. Document scoped behavior and blocking cases. Review diff before a phase commit.

### Task 3: Audit, install, verify and integrate

**Files:** `golden/corpus/expectations.jsonl`, `golden/corpus/meta.json`, `docs/handoff/handoff.md`.

- [x] Build into a new ignored directory. Run the full frozen suite and candidate golden verify. Compare each discrepancy against the frozen previous branch build and replay changed views twice, admitting only the W264/criteria guidance and help deltas with unchanged exit and persistent effects. Preserve every input, case and retirement; create and compare the default backup.
- [x] After explicit confirmation, install only `golden/corpus/expectations.jsonl` and `golden/corpus/meta.json` from the audited candidate, preserving both input streams.
- [x] Verify the installed default golden corpus without `--corpus` (9,346/9,346), and rerun typecheck and the full frozen suite (3,608 passed, 3 skipped, 0 failed).
- [ ] Commit the audited files, document verified state, verify clean and integrate to `main`, resolve conflicts if needed, then push per this round’s permission. Verify Linux and native Windows by the actual pushed commit; record result or blocker without hard-coding the moving handoff HEAD. Do not activate #385 or write the tester ledger.

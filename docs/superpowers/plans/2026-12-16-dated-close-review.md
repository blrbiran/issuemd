# Dated close review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed close preserves the date it presented without weakening legacy direct close or archive replay.

**Architecture:** Reuse exact r1 on ordinary closing plans that actually write a date. Build the projection from the gated ledger result and selected companion frame facts; never serialize a second write plan.

**Tech Stack:** TypeScript, Node 20+, Bun, existing archive publication and compare-and-swap.

**Spec:** [关单预演的持久日期](../specs/2026-12-16-dated-close-review-design.md), independently reviewed.

## Global Constraints

Keep single/batch semantics equal. No new command, persistence format, or `--if-plan v4`. No close-specific copy of the executor. Existing v2 CLI remains valid when it proves the append date. Do not report the main companion use case fixed using only inline evidence.

## Review Focus

- Historical archive frame selected before preview: preserve its actual date (§1).
- Partial publish before source CAS: identical frames reuse with no duplicate; different date is not an identical frame (§1).
- Current v2 alternate, stdin and one-shot guidance: apply the same date or explicitly re-preview (§2).
- A deliberately bare explicit `--keep-body` CAS remains non-reviewed; unsafe omissions still reject (§2).
- Close that writes no date, including existing closed-table corrections: no new token contract (§2).

### Task 1: Project the actual companion selection

**Files:** `src/archive-file.ts` (publication projection and `planFrames`); `tests/archive/close-archive.test.ts` or a focused new archive test.

**Interface:** `planArchiveAppend` optionally exposes an ordered list of exact selected `{kind,key,sha256,date}` facts, independent of `appended`, alongside its unchanged public `described` list. Make `PreparedPublication` retain date for the selected-frame proof, without introducing a second archive read or changing published JSON. Distinguish ambiguous prior copies from a unique frame.

- [ ] Add failing tests: with a historical body frame dated `2026-12-14` and a proposed same-payload frame dated `2026-12-15`, proof records `2026-12-14`; fresh `2026-12-15` and identical already-published `2026-12-15` give identical logical proof; duplicate ambiguous identities cannot sign.
- [ ] Make the existing frame-selection pass retain the evidence; stale or ambiguous projection identifies a refusal. Prove both supported archive scan paths.
- [ ] Run the archive and frame reuse suites; typecheck and diff-check before phase commit.

### Task 2: Exact proof for single and batch close

**Files:** `src/cli.ts`, `src/commands/close.ts`, `src/close-workflow.ts`, `src/write/planners/close.ts`, `src/write/{types,executor,reviewed-ledger}.ts`, `src/cli-preview.ts`.

**Interfaces:** `ApplyPolicy.reviewedDate?: true` permits r1 only, and `WritePlan.reviewedDate?: string` means this candidate actually writes dated payload. Use `reviewLedgerEffect` with a `close-date` exact domain and the final gated content + selected frames when any. A dated plan does not allow rebasing. `snapshotNote` retains an exact `previewToken` even when it renders an applicable legacy `--if-plan` suggestion.

- [ ] CLI tests: single plain companion with `--archive-patch`, batch companion, inline dated criteria record and Windows inline -- keep 12-15 proof when applying 12-16. Assert exact output files and old S-I/date tamper `rc=4` zero write. Add original bare `--keep-body` and no-date controls, archived old-date fixture, repeated failed commit reuse, and true v2 path.
- [ ] Run tests and observe the existing date drift. Connect `given ?? today` through both close planners; derive the dated property from actual record/note/frame construction, not flags alone. Apply exact verification immediately after the ledger or archive candidate gate and before lock/publication. Old S-I for dated preview cannot downgrade, exempt deliberate bare write and already verified v2 according to the spec. Unsupported policy remains zero-write, no fallback on archive failure.
- [ ] Test r1 on irrelevant verbs and v2 historical-frame evidence. One-shot commands use the bound r1 or require a new preview. Candidate JSON carries the complete token and `nextCommand`; inherited next path does not hide the date binding.
- [ ] Run close and Windows strategy regressions, audit every expected golden delta, run full suite/growth, and request independent review before release.

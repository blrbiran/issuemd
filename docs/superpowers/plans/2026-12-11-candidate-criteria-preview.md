# Candidate Criteria Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make W261 in a pending `new` or `body --body-file` preview tell a user when a suggested ledger action will actually work (#324).

**Architecture:** Existing criteria analysis identifies the label and repair; the write receipt chooses wording by committed versus pending state. Only preview receipt wording changes; the suggested operation and `nextCommand` remain distinct.

**Tech Stack:** TypeScript, Bun, existing CLI/write planners.

**Spec:** [独立审阅后的判据边界](../specs/2026-12-11-criteria-repair-boundaries.md#独立审阅处置覆盖范围冲突)

## Global constraints and review focus

No new CLI flag, body rewrite, extra scan, or persistent state. Preserve the corrective command for applied changes and the qualifier-loss explanation. A pending `body` replacement has an existing ID on disk but not the proposed label. Input may come from stdin. Guard frozen corpus and only re-record proven live cases if required. Don't conflate a previewed write with a previewed fix.

## Task 1: Make W261's candidate advice conditional on application

- [ ] In `tests/check/criteria-copy.test.ts`, run `new --dry-run` and `body --body-file --dry-run` with a unique list-valued `**验收标准**`; assert both mention applying the write first or editing incoming text and re-previewing. File bytes unchanged. Test the existing qualified `**验收判据**（全局）` suggestion in a candidate; preserve its qualifier note and applying behavior.
- [ ] Run `TZ=UTC bun test tests/check/criteria-copy.test.ts` and observe the false immediate advice.
- [ ] In `src/write/text.ts`, adapt `criteriaAliasWriteHint(file, lines, id, pending: boolean)` to qualify `sync`, `body --relabel` and `criteria` suggestions using the same condition. Pass `snap.dryRun` from both existing call sites. Do not alter post-apply wording or change no-action branches.
- [ ] Run the targeted tests, `npm run typecheck`, and replay affected corpus cases. Check the diff and commit by path after review.

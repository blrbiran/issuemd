# Protected Review Head Receipt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement the task below.

**Goal:** Tell `body --append` callers why a leading, dated stop label stayed unstamped, without changing compaction or stamping (#306).

**Architecture:** The existing stamp scan already sees the first written label and classifies it. Return the protected head's label and one-based candidate line as a separate fact. Only `body --append` prints it; a later stamped round is not described as unstamped.

**Tech Stack:** TypeScript, Bun, existing `stampWrittenRound` and CLI receipts.

**Spec:** [压缩升级独立审阅处置](../specs/2026-12-11-compaction-selection-upgrade.md#独立审阅处置覆盖初稿)

## Global constraints and review focus

Keep existing bytes, `issuemd:seq` trust/re-signing, `--keep-latest`, W201, and plan tokens. Ordinary undated structural labels do not get added noise. Distinguish zero stamped heads from a protected head followed by a stamped one. Candidate line numbers are labeled as such in preview, not claimed as current disk locations. No new option or output field. Do not re-record frozen expectations.

## Task 1: Carry the protected-head fact through the append receipt

- [ ] In `tests/compact/append-stamped.test.ts`, add a fixture for dated `口径订正` alone and followed by `复核记录`. Assert preview and apply identify the protected label; subsequent review heads receive stamps; the protected head never does. Preserve `show` criteria and the no-candidate outcome when nothing is eligible.
- [ ] Verify RED with `TZ=UTC bun test tests/compact/append-stamped.test.ts`.
- [ ] In `src/write/text.ts`, have `stampWrittenRound` return optional `protectedHead: {label: string; line: number}` from its existing scan. Use existing date/stop classification, never mark a stop as stamped. In `src/write/planners/body.ts`, render just one explicit reason and advise a separate review heading for archive-eligible evidence. Preserve incidental stamp error notes.
- [ ] Verify targeted tests, typecheck, golden claims and path-scoped diff. Do not change sorting or pointer formats if any scope issue appears in review.

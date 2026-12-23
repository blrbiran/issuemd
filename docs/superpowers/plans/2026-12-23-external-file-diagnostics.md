# External File Diagnostics Implementation Plan

> Executed inline with superpowers:executing-plans; TDD per task.

**Goal:** One unavailable external file is one diagnostic with an accurate reason and a next step that works; only ledger damage is an error.

**Spec:** [design](../specs/2026-12-23-external-file-diagnostics-design.md), including the review section.

**Constraints:** no disk format, token or write-gate change; `--strict` never loosens; tester ledgers are read-only; golden differences are audited case by case.

## Task 1: Refused criteria append names the one-write command (#475)
- [x] RED, change `src/write/append-edit.ts`, spec.md line, commit.

## Task 2: Export content is W291
Files: `src/expunge-proof.ts`, `src/ledger-check.ts`, `src/diagnostic-classes.ts`, `src/ledger.ts` (type), `src/cli-format.ts`, `src/api-types.ts`.
- [x] RED: `tests/check/external-file-diagnostics.test.ts` (missing, mixed reasons, renamed with intact / missing / damaged export, ledger record damage, mixed v1/v2, writes unaffected).
- [x] File-level state wins in `status()`; check verifies under the recorded owner; group by recorded path and reason; one sentence builder shared with W287.
- [x] Update tests whose criteria assert E134 for content.

## Task 3: Companion unavailable is one W278
Files: `src/ledger-check.ts`, `src/section-retirement-claims.ts`, `src/commands/read.ts`, `src/ledger.ts`.
- [x] RED: missing, unreadable, one lost frame, section marker, retirement slot, stdin, `find`.
- [x] One collector in `checkArchiveFile`; remove `MISSING_ARCHIVE_ADVICE`; text lists shared causes first.

## Task 4: Contracts and gates
- [x] Docs: spec.md, check-codes, navigation, writing, reading, CHANGELOG, api snapshot.
- [x] Independent code review; dispose findings with tests first.
- [x] Full suite, win32 simulation, golden audit and re-record, Node 22/24, growth gate, real-ledger comparison, pack check.
- [x] Merge, rebuild, verify on main, push once, check every CI job, handoff.

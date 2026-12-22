# Round 24 Evidence and Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Preserve proven historical IDs, report unverified closed records honestly, and recognize the two demonstrated literal Markdown boundaries.

**Architecture:** Frame metadata yields exact issue ownership; record resolution separately proves the availability of a record and its members. Reuse source-token boundaries for Markdown and existing transactional dependencies for writes.

**Tech Stack:** TypeScript, Bun tests, Node 22+ CLI, two-platform golden replay.

**Spec:** [2026-12-22-round24-evidence-markdown-design.md](../specs/2026-12-22-round24-evidence-markdown-design.md)

## Global Constraints

No new on-disk formats or Windows capabilities; no corpus input changes or edits to tester-owned files. Preserve historical ID protection, no whole-document AST replacement, no silently weakened write guards.

## Review Focus

- Foreign archive and an unrelated suffixed owner are not exact holds.
- Swapped companion after preview must not silently change the candidate.
- Record exists but a member does not; healthy idempotence is distinct from a skip.
- Empty bullet followed by a blank is not the owner of the next fence.
- Escaped opening run and raw closing run use different widths; exposed hash still repairs.

### Task 1. Allocation evidence

Files: `src/issue-allocation.ts`, `src/archive-gap-proof.ts`, `src/ledger-check.ts`, `src/write/planners/issue.ts`, `src/write/planners/new-manifest.ts`, archive read adapters only as needed. Tests: `tests/archive/reservation.test.ts`, `tests/write/new-manifest.test.ts`, `tests/check/preamble-marker-placement.test.ts`.

- [x] Write a real archive fixture with orphan `record #1`, matched and foreign controls, and suffix `#1b`. Assert automatic `id === "2"` and batch `ids === ["2"]` for the matching bare case, explicit `#1` refuses, and bare `#1` and `#1c` do not inherit the suffix hold. Check `skipped` stays empty for the owner. Cover mutable companion and gap diagnostics.
- [x] Run the targeted Bun files and verify failure on the historical owner cases.
- [x] Implement one exact `archivedIssueOwners(frames)` index using `frameIssueId`. Feed existing archive metadata, allocation owner callback, explicit check and jump, W271 and gap proof. Keep strict history checks separate and use existing archive guards. Preserve table ranges and ordinary missing-archive policy.
- [x] Run the targeted files plus `tests/check/missing-ids.test.ts`; check type/contract changes and commit the slice.

### Task 2. Record evidence and compact binding

Files: `src/closed-record.ts`, `src/ledger-check.ts`, `src/write/planners/closed-records.ts`, `src/write/record-source.ts` and shared archive/dependency plumbing as needed. Tests: `tests/close/closed-record-write.test.ts`, `tests/close/closed-record-coexist.test.ts`, `tests/archive/closed-record-check.test.ts`.

- [x] Test record/no companion and record/no member: full preview gives `migrated: []` and a precise `skipped` entry; explicitly selecting this id returns 3; healthy control yields empty skips. Move an independent valid legacy item if publication is provably safe. Test restore/replace of companion under the same ledger bytes, including rejected plan replay and actual good idempotence.
- [x] Confirm red via the three targeted test files.
- [x] Factor out shared record resolution (unique entry, payload parse, direct member lookups) and use it before treating a row as complete. Validate legacy pointers against archive plus pending frames and keep existing append/protection checks. Capture a snapshot of the consulted companion in the `--closed-records` token and commit-time dependency; don't change other compact modes.
- [x] Run the three targeted files and lifecycle/write-executor regressions; commit the slice.

### Task 3. Markdown boundaries

Files: `src/scan.ts`, `src/hash-scan.ts`, `src/container-prefix.ts`, related consumers only where needed. Tests: `tests/check/scan-equivalence.test.ts`, `tests/body/raw-html-view.test.ts`, `tests/body/body-manifest-cli.test.ts`, `tests/compact/preview-hashes.test.ts`.

- [x] Add span/CLI tests: `\\`` as escaped first of two, raw closing inside code, one escaped tick and same-line visible `cafebabe2`, true unmatched control; compare original UTF-16 ranges. Add an empty list item before a relative unclosed fence, with blank-line/top-level and Setext controls, visible hash after the container, and existing-byte checks.
- [x] Confirm red for escaped first tick and empty-list relative fence with targeted Bun files.
- [x] Share raw runs and effective opening offsets across same-line/multiline code span indexing and hash repair; use a length-indexed next closer and a forward sweep. Update `OrderedContainers` to track only an item's pending empty state and keep scope, layout and existing compatibility rules.
- [x] Run focused scan, reference, body, archive and append tests, then commit.

### Task 4. Integration

- [x] Have an independent code review of the completed diff; verify every reported defect before accepting or rejecting it.
- [x] Audit the frozen versus candidate golden differences and install only authorized expectations/meta after input byte comparison. Compare the three real copies, including six dry-run operations, and classify any intended differences.
- [x] Fast-forward local main. Verify the build, typecheck, full suite, win32 policy replay, Node 24/22 golden verification and growth gate; keep existing thresholds. Record results in handoff.
- Push once under the current explicit authorization, without bypassing a denial. Track the outcome in handoff and deliver tester-ready plain text in the session.

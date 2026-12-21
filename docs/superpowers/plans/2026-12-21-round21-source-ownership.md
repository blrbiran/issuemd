# Round 21 Source Ownership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect literal Markdown and legacy allocation facts while making read and write receipts consistent.

**Architecture:** Project physical source ownership from Markdown scanning. Keep historical reservations and actual write coordinates separate. Reuse checked candidates and existing read projections in CLI formatting.

**Tech Stack:** TypeScript, Node.js 22+, Bun tests.

**Spec:** `docs/superpowers/specs/2026-12-21-round21-source-ownership-design.md`, §4 controls any conflicting detail.

## Global Constraints

Preserve unaffected input bytes, L1, and structural recovery. No new runtime dependencies. Avoid per-item rescans or archive reads. Do not edit tester data. Test each behavior red then green. Review code and assess all golden differences before integration.

## Review Focus

- Hidden skipped numbers still exist after a visible row disappears, so they cannot grant a consumable backfill.
- A visible retired number cannot validate the v2 export route of a different hidden suffixed ID.
- Reconstruction can move the only record of a retired ID past the first H2.
- Four whitespace columns can be literal code or a paragraph continuation. Containers can nest and a prefix inside fenced content is literal.
- Archive placeholders and inherited closed bodies must show the table criteria even if the archive payload happens to match.

### Task 1: Numbered preamble facts

Files `src/ledger.ts`, `src/expunge-to.ts`, `src/expunge-routes.ts`, `src/expunge.ts`, `src/write/planners/{issue,new-manifest,adopt,expunge,sync,skipped}.ts`, `tests/check/preamble-marker-placement.test.ts`, `tests/archive/expunge-v2-routes.test.ts`.

- [ ] Pin hidden high-water 900 → 901 with the hidden bytes retained, a visible+hidden marker pair without E133, and exact `7b` retirement. Pin hidden skipped backfill refusal, clean standalone backfill, and a selected live closed row retired into a visible record despite hidden retirement mentioning it.
- [ ] Observe CLI assertions fail on the original main. Add the same guards to single and manifest new.
- [ ] Extend marker records with source ownership; keep `allocatedMax`, `expungedIds`, `skippedIds` effective while writing only managed lines and managed IDs. Use exact managed membership for route validation. Enforce conservation on `adopt` candidates. Keep existing route lexer where compatibility requires it.
- [ ] Run `TZ=UTC bun test tests/check/preamble-marker-placement.test.ts tests/check/missing-ids.test.ts tests/archive/expunge-v2-routes.test.ts tests/archive/expunge-to.test.ts tests/write/new-manifest.test.ts`. Record results and commit the owned paths after showing the diff.

### Task 2: Markdown literal source

Files `src/markdown-blocks.ts`, `src/scan.ts`, `src/ledger-search.ts`, `src/ledger-check.ts`, `src/write/planners/sync.ts`, `tests/body/raw-html-view.test.ts`.

- [ ] Pin the three container behavior failures and `sync --fix-hashes` in independent indented code. Pin the unchanged paragraph continuation and normal heading recovery. Run the new tests against old behavior.
- [ ] Use scanner-provided code and comment facts for label reading and hash repairs. Carry exact hash position facts into the repair planner. Resolve relative margins by tracking list/quote boundaries and original source coordinates. Keep old reservations where a new reading would release them. Leave W240 and history boundaries intact.
- [ ] Run `TZ=UTC bun test tests/body/raw-html-view.test.ts tests/check/comment-lexer.test.ts tests/check/closed-hash-tokens.test.ts tests/check/scan-work.test.ts` and commit the reviewed slice.

### Task 3: Receipts and selectors

Files `src/write/text.ts`, `src/write/planners/new-manifest.ts`, `src/cli-help.ts`, `src/cli-arg-advice.ts`, `src/commands/read.ts`, `src/ledger-read.ts`, `tests/write/new-manifest.test.ts`, `tests/cli/contract-consistency.test.ts`.

- [ ] Add failing assertions for an oversized pipe-title manifest item (`itemDiagnostics[0]`) and a normal item with no extra field, `list --open` equal to the unfiltered default with selector conflicts, and one copy of a closed issue’s exactly matching displayed criteria for each body location.
- [ ] Share budget measurement and advice text while retaining the single-new JSON fields. Keep `itemDiagnostics` in manifest order. Add `--open` to list validation and help and document the note-label limit. Reuse the already read body criteria facts for text-only display deduplication.
- [ ] Run the exact touched test files and related archive read tests. Show and commit path-limited diffs.

### Task 4: Integration

- [ ] Independent code review and verify all confirmed findings. Run typecheck, default full suite, Windows simulation, golden differential on both platforms, real-ledger read comparison and growth against `.dist-round21-base`. Keep the approved corpus inputs and case list. Record audit classifications and any pending corpus approval.
- [ ] Update `docs/handoff/handoff.md` and move its older round section to `docs/handoff/history.md`. Show diff, commit, fast-forward verified changes, and build on main. Attempt the authorized main push once and inspect all applicable jobs and the latest scheduled result. Return the Chinese summary, plain-text tester handoff, and numbered executive summary in chat only.

# Round 47 Archive Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read one archived section without retaining unrelated payloads, and establish the safe seam for full-command streaming.

**Architecture:** Share the counted-frame grammar, validation ordering and damage recovery between the buffered parser and a seekable file cursor. Keep descriptor work scoped, and make section restore and read use one pointer matcher over verified frames.

**Tech Stack:** TypeScript, Node ≥20, Bun tests, no new runtime dependencies.

**Spec:** [Reviewed archive read pilot](../specs/2026-12-04-round47-archive-reader-design.md)

## Global Constraints

- No `.idx`, repairs, on-disk format changes or changes to public package exports and `ArchiveRead` input shape. Publication, locks and disk readback remain in place. Write only generated test fixtures.
- Preserve CLI diagnostics, order, exit codes, raw output, and public/disk contracts. Commit only passing, reviewed slices. Build separately from the installed CLI for comparisons.

## Review Focus

- A valid outer frame can contain a nested candidate that becomes visible only if the outer frame fails. A malformed candidate can consume the next frame heading as its metadata.
- A truncated EOF slice and a complete but invalid frame have different error precedence and reporting; unknown-kind duplicates still diagnose every valid occurrence.
- Test invalid UTF-8 inside a verified payload, a chunk-spanning multibyte code point/CRLF and missing final LF. A selected payload hash is over decoded text, not raw bytes.
- A future change must not emit selected text if the archive changes before the final descriptor snapshot check or replace a stable old descriptor with a new path read.
- An unrelated large frame must not contribute to retained output. Keep declared size and actual input/output bounds separate.

### Task 1: Shared decoder and file selection

**Files:** `src/archive-file.ts`, `src/archive-file-lines.ts`, `src/io.ts`, `src/archive-file.test.ts`, `src/archive-reader.test.ts`.

**Interface:** `withArchiveManifest<T>(ledgerPath, consume: (archive: ArchiveManifest, payload: (frame: FrameMeta) => string[]) => T)` returns a value or the existing `name`/`missing`/`problem` diagnostics; a caller never receives an open descriptor. `parseArchive(Buffer)` retains the original shape.

- [x] Test manifest-backed selection with nested/crossing failed starts, a torn tail, replacement-decoded invalid UTF-8, BOM/CRLF across chunk boundaries, duplicate and unknown kinds, and positional-read instability. Assert exact expected line/order/fields and output.
- [x] Check RED, then implement `withRegularFileNoFollow` in `io.ts` and reuse it in `readBytesNoFollow`. Add a seekable cursor and share frame validation and recovery with the in-memory parser. Keep the original in-memory frame shape, without offsets on those frames.
- [x] Check GREEN and compare 5,000 deterministic mutated archives against the baseline parser; preserve full-hash and short-prefix selection via the generic matcher and the existing lookup tests.

### Task 2: Use the manifest for `read --archived`

**Files:** `src/cli.ts`, `src/compaction.ts`, `src/archive-reader.test.ts`, `scripts/refactor-probe.mjs`.

- [x] Add executable CLI cases for a valid nested recovery, ordered multiple pointers, missing and foreign files, a dangling sidecar symlink, and guard failures in marker order.
- [x] Extract the shared generic section marker matcher from `sectionSwaps`; bind the read command to one verified manifest and selected payload access. Preserve read failure strings and drop unused sibling scanning in `read --archived` (also in `find`, under Task 3).
- [x] Run typecheck, UTC npm test (2,984/2,984), probe script tests (5/5) and `node scripts/refactor-probe.mjs BASE CANDIDATE parity` (127 comparisons). Compare `100mb-archive-read`, `100mb-archive-siblings`, `100mb-archive-check`, and `5mb-archive-find-dense` in alternating, five-round `e2e` and `bench` runs. Record results and independent review in the handoff.

### Task 3: Continue independent seams and handoff

- [x] Isolate sibling identity hints behind internal `ArchiveCheckRead`; preserve `checkLedger` inputs and reuse hints in archive advice. Benchmark the full missing-own command. Keep the full primary-file consumers until payload-based checks and advisories can migrate together; high-hit `find` now has a measured fixture but no output migration.
- [x] Advance the read and write seams: section-owner binary search, two dependency edges removed, same-source warning reuse in simple edits, and shared no-change proof on the candidate. Consolidate five scratch fixtures without deleting unique assertions.
- [ ] Verify final branch, review disk-safety boundaries, record results and remaining work in `docs/handoff/handoff.md` without embedding a current HEAD. Merge completed work only; the one `origin main` push is conditional on completing the round.

## Execution rulings

- Independent review found potentially quadratic buffered replays on impossible counts and a changed owner-lookup error. Restore constant-time buffered boundary rejection before payload traversal and the prior owner error category; keep disk cursor replays for recoverable overlap. Tests also cover a changed/truncated selected payload and scope-escaped loader.
- Archive metadata no longer keeps headings for this pilot. Materialized API still retains headings, and the CLI computes line count from selected payload. The file scanner still decodes individual lines, including a single unusually long line; its space claim excludes the largest line, diagnostics and returned payloads.
- The full candidate and publication transaction plan, whole-archive `check`, high-hit `find` renderer and full platform/concurrency matrix remain open. No push under the condition that they be finished first.

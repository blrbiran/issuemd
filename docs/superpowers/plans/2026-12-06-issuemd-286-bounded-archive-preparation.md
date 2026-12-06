# Bounded Archive Preparation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop decoding and splitting the complete existing archive for ordinary write preparation on clean input.

**Architecture:** Scan the raw byte witness already captured by `prepareArchiveWith`. Keep the shared archive grammar, exact decoded SHA semantics, and indexed recovery; do not change file lifetime or the transaction. Measure work separately from timing before keeping the fast path.

**Tech Stack:** TypeScript, Node 20+, Bun test runner, existing local probes.

**Spec:** [Production architecture, independently reviewed slice A](../specs/2026-12-06-issuemd-286-production-architecture-design.md#A-普通写准备先减少分配)

## Global Constraints

- Keep CLI/API/format, receipts, diagnostic order, tokens and output and written bytes unchanged. No `.idx`, no runtime dependency.
- `prepareArchive` and `prepareArchiveForPublish({ selected })` retain full frames. Unselected `PreparedPublication` still retains only `{ kind, key, sha256 }` identities.
- Keep raw witness, SHA, path and inode checks, locks, archive-before-ledger ordering, fsync and exact new-fd readback. No change to selected comparison or file offset lifetimes.
- Use generated fixtures for writes; test real ledgers read-only. Use a fresh repo-relative `ISSUEMD_BUILD_DIR` with the matching build, never replace linked `dist`.

## Review Focus

- A long UTF-8 line, LF/no LF at EOF, and multibyte data retain exact frame identity and tail diff.
- Bad counted framing may hide valid inner frames; switch to indexed recovery at the first failure without repeated speculative resync. Preserve notes and torn line.
- Invalid byte sequence, BOM+CRLF and a bare CR preserve refusal precedence and old diagnostics.
- Duplicate full hashes, valid unknown kinds, and short-pointer matching retain the old ordered frame/refusal shape.
- A selected snapshot, including equal bytes on another inode, retains existing comparison and notes without taking the new branch.

### Task 1: Fast clean scan and indexed fallback

**Files:** `src/archive-file.ts`, `src/archive-file-lines.ts` (internal cursor contract if needed), `src/archive-publish.test.ts`.

**Interfaces:** Keep `prepareArchiveForPublish(ledgerPath, options?)`, `PreparedPublication`, and `parseArchive(raw)` unchanged. Add private `scanPublicationArchive(raw: Buffer): PublicationArchive`; add `archive-buffered-scan` at `scanBufferedArchive` entry. The shared scanner may take a named fail-fast policy; callers on the old policy must see the same return and stages.

- [ ] Add `publication prepares healthy bytes without decoding the whole history`: capture stages in preparation then compare `bytes`, SHA, diagnostics, identity order, duplicate count, final LF and `archiveTailDiff` to `prepareArchive`. Use a long Unicode line over 256 KiB, both LF endings, duplicate and unknown-kind valid frames. Pass through one actual archive append in each LF variant or reuse existing EOF readback test. Assert `archive-frame-payload` executes and `archive-buffered-scan` does not. Add a damaged middle case with many wrong counts, a valid later frame, and torn footer; assert one buffered fallback, original first problem/line, no speculative resync before switching, and no change in installation/runtime APIs. Compare legacy/BOM+CRLF/invalid UTF-8/bare CR and pointer ambiguity/absence to buffered preparation. Keep the selected test and exact phase-count readback test.
- [ ] Run `bun test src/archive-publish.test.ts`; expect RED on the new fast-path/observability assertions, not setup. Instrument the old buffered path first if needed to make that exact assertion RED.
- [ ] Implement `scanPublicationArchive` on raw bytes with a bounded line cursor (native `Buffer.indexOf` + range decoding or the existing cursor with equivalent work). Validate encoding once with `encodingOf` for the raw witness; fall back to indexed scanner for invalid encoding. Aggregate only needed identities, do not leave entire decoded text or large decoded line arrays live. For `ok` encoding, hashing the validated raw byte span between payload start and end is equivalent to SHA of decoded lines joined by LF; keep the original decoded hashing on all other paths. Before a bad counted frame can trigger repeated speculative scanning, stop the new scan at the first frame failure and fall back to existing indexed recovery on the same bytes. Preserve `countedEnd` early-phase behavior for bad framing (check exact closing fence/end marker before payload using positional LF lookahead if needed). No change to preparation’s permission and selected-byte checks. Do not add a full line-index allocation on the clean path. Line count for tail diff and archive SHA may remain independently computed if measuring does not justify touching the storage shape.
- [ ] Run `npm run typecheck` and `bun test src/archive-publish.test.ts src/archive-reader.test.ts src/archive-check-facts.test.ts src/round43-frame-reuse.test.ts`; expect zero failures. Build in a fresh output and run `TZ=UTC ISSUEMD_BUILD_DIR=<relative-build> bun test src tests`, `ISSUEMD_BUILD_DIR=<relative-build> node --test scripts/*.test.mjs`, `node scripts/refactor-probe.mjs BASE CANDIDATE parity` for the slice parent and frozen history, and `node scripts/refactor-probe.mjs BASE CANDIDATE declarations` for the parent. Compare internal `cli.d.ts` too. Expect zero failures and no changed declaration. The crash/fault matrix must run against the candidate bin.
- [ ] With the 100 MB `close` preview and apply fixtures, run the existing `work-count` and five alternating e2e/in-process pairs against frozen round 56; confirm expected output/bytes, unchanged logical read and write sizes, one less buffered scan in ordinary preparation, and reduced peak RSS without material latency regression. Failure to show improvement means do not land the candidate. Record benchmark parameters and retain samples in ignored scratch.
- [ ] Show scoped diff and commit the accepted slice with its tests, or record why the experiment was not adopted.

# Round 48 Implementation Plan — streaming check, streaming find, shared read index, EditPlan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make whole-command `check` payload-free and streaming over the primary archive, stream `find` output after full verification, share one read index across read commands, and begin the `EditPlan` migration — all without changing any user-visible byte.

**Architecture:** A payload-free `ArchiveFacts` projection over `withArchiveManifest` replaces materialized `ParsedArchive.frames` inside check consumers; `checkLedger`/`checkParsedLedger` keep their public shapes via a `factsFromMaterialized` adapter. `find` keeps building its verified hit list, but the bin writes it in chunks. Read commands derive masks and inventories once per `LedgerDocument`.

**Tech Stack:** TypeScript, Node ≥20, Bun tests, no new runtime dependencies.

**Spec:** [Round 48 design](2026-12-05-round48-command-slices-design.md), [parent spec](2026-12-04-architecture-performance-design.md).

## Global Constraints

- Preserve exit codes, stdout/stderr bytes, ordered diagnostics, JSON fields, `nextCommand`, preview tokens, and ledger/archive/destination bytes. Archive and ledger stay the only facts.
- No `.idx`, no archive format change, no new runtime dependency, no second parser. Reuse `scanFrames`/`readFrame` grammar and `withArchiveManifest` descriptor scoping.
- Every timed measurement must check exit code and output bytes; never report a failed or empty run as a speedup. Baseline and candidate alternate, five rounds, medians; `e2e` and `bench` reported separately.
- Generated scratch fixtures only. Never write the tester's ledger or the three local ledgers.
- Each stage: targeted RED→GREEN, typecheck, full suite, `parity` against the frozen baseline, then commit.

## Review Focus

- `framesByKind` bytes are decoded-text bytes (`Buffer.byteLength(payload.join("\n"))`), not raw offsets: invalid UTF-8 replacement can change byte length. Accumulate during the scan.
- Section frames must keep their heading, or W278 section-placement changes.
- `claimedFrameIdentities` is a global fold over all payload lines; a forward-only single pass cannot classify before claims are known. Two phases are required.
- `inBackup` may need a payload that file order places before its candidate. Prefilter by line count and first-line hash; do not retain all body payloads.
- W201 advice must keep its own archive probe (it verifies the same snapshot it advises on). Compaction and size hints may share one.
- `checkLedger(src, file, options)` must still accept a materialized `ArchiveRead` and produce identical output.

### Task 1: Facts types, materialized adapter, and lazy body backups — DONE (97bc82f, d936f59)

**Files:** `src/archive-check-facts.ts` (new), `src/archive-check-facts.test.ts` (new), `src/ledger-check.ts`.

**Interface:** `frameFacts(materialized)` / `archiveFactsOf(read)` return `ArchiveFacts`; `checkParsedLedger` accepts `archiveFacts?: ArchiveFacts` and converts `options.archive` through the adapter when only that is given. Public signatures unchanged.

- [ ] Write the differential test first: for the existing archive fixtures, `archiveFactsOf(materialized)` fed to the refactored `archiveFrameDiagnostics` produces the same `orphanFrames`/`unclaimedFrames` and warnings as the materialized path. Cover nested/crossing damage, duplicates, unknown kinds, torn tail, BOM/CRLF/invalid UTF-8, missing/foreign.
- [ ] Introduce `FrameFacts`/`ArchiveFacts`; implement `archiveFactsOf` from a `ParsedArchive` (no behavior change yet). Add the internal `archiveFacts` option; `checkParsedLedger` prefers it, else adapts `options.archive`.
- [ ] Make body backup materialization lazy and bounded: build the `backups` list only when the `inBackup` branch is reached, and only for body frames that pass a line-count/first-line prefilter against a pending non-body candidate. Add a count guard asserting no backup index is built when no candidate survives `inLedger`.
- [ ] RED→GREEN, `bun test tests/ledger-check.test.ts src/round43-unclaimed.test.ts src/round40-close-note-archive.test.ts src/round36-check-archive.test.ts`, then `parity`.

### Task 2: Streaming facts producer and `check` wiring — DONE (7238148, 8788682, 969a79c)

**Files:** `src/archive-file.ts`, `src/archive-file-lines.ts`, `src/archive-check-facts.ts`, `src/ledger-read-use-cases.ts`, `src/cli.ts`, `src/archive-check-facts.test.ts`.

- [ ] Test `withArchiveFacts` against `archiveFactsOf(parseArchive(bytes))` on 2,000 deterministic mutated archives; assert identical facts (frames, claims, bytes, problems, duplicates, tornTail, encoding) and that only needed payloads are loaded (`archive-frame-payload` stage count ≤ expected).
- [ ] Extend `scanFrames` with an optional per-payload-line observer (claims, byte count, first-line hash) and retain `heading` only for `section` frames; expose `bytes` from `stat.size`; keep `parseArchive` byte-identical (golden test).
- [ ] Implement `withArchiveFacts(ledgerPath, consume)` on `withArchiveManifest`: phase 1 folds observations; `loadPayload(frame)` stays descriptor-scoped and caches **one payload array per frame per callback**. Project claims, per-frame `bytes`, `heading?`, and membership booleans computed with the ledger line index and prefiltered body reads.
- [ ] Phase 2 must also load close-note payloads (`readMovedNote`, W273) and evidence payloads (`archivedCitations`, W271/W282); never skip them.
- [ ] Rewire `inspectLedger`/`cmdCheck` to consume facts: `archiveFile`/`framesByKind` from accumulated byte counts (`Buffer.byteLength(payload.join("\n"))` basis); text/JSON byte parity against the baseline build on the canonical, CRLF+BOM, invalid-UTF-8, missing-archive, sibling-archive, and damaged fixtures.
- [ ] Required adversarial cases: two criteria frames of one key differing only in the last 8 sha hex (newest wins); a section frame whose heading title ≠ marker location (W278 text); missing archive + four large siblings (opens ≤1, W278 roll-up identical); programmatic `checkLedger` with a materialized `ArchiveRead`.
- [ ] `bun test src/archive-reader.test.ts src/archive-file.test.ts tests/ledger-check.test.ts`, full suite, `parity`.

### Task 3: Metadata-only probe and open-count budget — DEFERRED (advice probes still full; see handoff)

**Files:** `src/archive-file.ts`, `src/cli.ts`, `src/archive-check-probe.test.ts` (new).

- [ ] Test that `check` opens the primary archive no more than: 1 full scan + 1 shared probe (compaction/size) + 1 per W201 advice; instrument `openSync` on the archive path and assert the count on a fixture with an oversized open body. Assert the recursive `checkParsedLedger` inside `checkBodyAdvice` opens no archive.
- [ ] Add `probeArchive(ledgerPath, { pointers, siblings })` sharing `prepareArchive`'s file-level checks and refusal strings (device, links, writability, torn tail, dangling pointers, encoding, owner) without retaining payloads; prove streamed `encodingFacts()` equals buffered `encodingOf` on a fault matrix (BOM/CRLF/invalid UTF-8, torn tail, foreign, missing).
- [ ] Thread one probe explicitly between `compactionReport` and the size hint inside `cmdCheck`; leave each W201 path on its own fresh probe. `prepareArchive` write path unchanged.
- [ ] `bench` `100mb-archive-check` before/after; record open count and RSS in the handoff.

### Task 4: Streaming `find` scan — DONE (0699b24); chunked bin output DEFERRED

**Files:** `bin/issuemd.ts`, `src/cli.ts`, `tests/bin.test.ts`.

- [ ] Test: a consumer closing stdout after the first chunk of a dense result exits without error and without truncated JSON when it reads fully; the exact 11,239,355 B dense output stays byte-identical on `run()` and the bin.
- [ ] Keep `run()` returning the full string. Add an internal `writeChunks(stdout)` path for the bin that writes the verified result in bounded chunks, handles `EPIPE` as today, and sets `exitCode` after the write flushes.
- [ ] `e2e` `5mb-archive-find-dense`: assert first-byte ratio improves and bytes/exit unchanged. `bench` RSS must not increase.

### Task 5: Shared read index in `LedgerDocument` — DEFERRED

**Files:** `src/ledger-document.ts`, `src/ledger.ts`, `src/close-notes.ts`, `src/ledger-search.ts`, `src/ledger-document.test.ts`.

- [ ] Test: repeated `derived()` queries on one document return the same arrays and do not recompute (`scanFences`/`endsInFence`/`inventoryCloseNotes` stage or call counts on a 5k fixture: `scanFences` ≤100, `endsInFence` ≤100).
- [ ] Add a per-document lazy `derive()` holding fenced masks, body visibility, body blocks, section owner lookup, close-note inventory, archive pointer inventory. Cache key includes scanner, line range, initial state, external mask; `bodyVisibility` and archive masks stay distinct.
- [ ] Route read commands (`check`, `list`, `show`, `counts`, `find`) through the document's derived view; keep the existing WeakMaps as fallback. No command-level re-derivation.
- [ ] Full suite; assert byte parity of the five read commands on the fixed corpus.

### Task 6: `EditPlan` migration — PARTIAL (08cb19b, bc7166e, e806463, 9e821bf): structural candidate views cut close/compact/reopen parses; shared EditPlan type not yet extracted

**Files:** `src/cli.ts` (extracted modules `src/use-cases/edit-plan.ts`), `src/round45-parse-counts.test.ts`, existing write suites.

- [ ] Test parse counts on the 5k fixture: `status`/`rename`/`priority` ≤2; single `close --dry-run` ≤2 (source + final candidate), batch `close` ≤ source + one per genuinely distinct intermediate snapshot; apply ≤2. Keep each count as a named assertion.
- [ ] Extract a shared `EditPlan` type and builder used by both preview and apply for `status`/`rename`/`priority`, then single `close`, then batch `close`, then `compact`. Preserve per-item sequential decisions, lock-time byte/identity recheck, archive-publish-then-readback, and exit-4 reasons.
- [ ] Delete the superseded per-verb planning code as each verb migrates. No dual path.
- [ ] Fault matrix: lock lost, same-byte new inode, publish failure, reverse batch, compact v3 out-of-plan change — all existing suites green; `parity` write cases green.

### Task 7: CLI extraction, tests, skill — DEFERRED

**Files:** `src/cli.ts`, new `src/commands/*.ts` + `src/render/*.ts`, `src/skill-navigation.test.ts`, `skills/issuemd/`.

- [ ] Move `cmdCheck` and `cmdFind` adapters and their rendering into modules; `cli.ts` dispatch calls them. Assert `cli.ts` line count drops and no new runtime import cycle (`hash-scan → round-stamps → ledger-edit`), breaking that cycle by moving label-line parsing into a small `src/labels.ts` and the pure stamp grammar into `src/stamps.ts`.
- [ ] Retire `round*` cases only with a named-contract mapping recorded in the plan progress; merge duplicate fixture helpers; every skill example executes in a test.
- [ ] Full suite; report test file/line counts and skill budget.

### Task 8: Verify, merge, handoff — DONE this round

**Files:** `docs/handoff/handoff.md`.

- [ ] `npm run typecheck`; isolated build; `TZ=UTC npm test` all green; `node --test scripts/refactor-probe.test.mjs`; `parity` against the frozen baseline; `e2e`/`bench` for `100mb-archive-check`, `100mb-archive-read`, `100mb-archive-siblings`, `5mb-archive-find-dense`, `68k-similar-frame-check`.
- [ ] Read-only `check --json` on the three local ledgers: SHA unchanged, 0 errors (missing archives not counted as verified).
- [ ] Update `docs/handoff/handoff.md` (no hard-coded HEAD), prefixed with the current state and what remains; fast-forward merge to `main`; push only after the round is complete (owner authorized this round).
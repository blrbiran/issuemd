# Selection Witness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avoid materializing unrelated history during reuse selection, and avoid allocating a second raw archive for exact selected-byte comparison.

**Architecture:** Keep the single captured buffer as the first witness. Share the clean byte scanner with publication preparation. Selected frames retain their original byte ranges and lazily provide compatible `Frame.payload`; only successful, first-accepted frames supply claim markers. Repeat preparation compares the same witness through a freshly guarded fd without moving any checks or disk publication.

**Tech Stack:** TypeScript, Node 20+, Bun and existing probes.

**Spec:** [Independently reviewed selection-witness design](../specs/2026-12-06-issuemd-286-selection-witness-design.md)

## Global Constraints

- Keep 15 package-root reachable declarations and internal `cli.d.ts` byte-identical. New exports in those files use `@internal`. Do not change `PreparedArchive`/`Frame` or `PayloadObserver` declarations.
- No persistent index, storage format, archive reads' ordering, lock, fsync, real readback, output/receipt/token, API or written byte changes. All writes use generated fixtures.

## Review Focus

- Full identity deduplication across mixed frame kinds and keys; preserve first section heading and short-prefix ambiguity.
- An accepted historical payload can claim an otherwise reusable frame. An invalid nested draft cannot affect claims unless the indexed fallback accepts it.
- A getter survives virtual append, preserves an empty last payload line, and gives one stable array attached to the original witness.
- Damaged-history fallback uses the original grammar and supports repair across append boundary.
- Selected absent/appeared, length changes, same length changes, inode-only replacement and unreadable/nonregular paths preserve existing refusals and order.

### Task 1: On-demand selection over captured bytes

**Files:** `src/archive-file.ts`, `src/archive-edit-plans.ts`, `src/ledger-check.ts`, `src/round43-frame-reuse.test.ts`.

**Interfaces:** `prepareArchiveForSelection(path: string): { prepared: PreparedArchive; claimLines?: string[] } | ArchiveRefusal` (internal). `claimedFrameIdentitiesFrom(ledger: Ledger, frames: readonly FrameIdentityLike[], payloadLines: Iterable<string>): Set<string>` (internal), with legacy `claimedFrameIdentities` delegating to it. `reuseSnapshot` remains the single entry for all three callers.

- [ ] RED: extend the frame-reuse suite with a generated archive of a body holding an exact claim marker for a candidate evidence frame, duplicate section headings with the first selected correctly, and unrelated data. Check claims against materialized baseline while no payload access occurs during claim projection; explicitly load one frame with a trailing empty line twice and assert equality and identity, plus one `archive-selection-payload` stage. A malformed-count fixture must materialize and produce same result. Run the focused test; old mode must fail on missing lazy load event or buffered decode.
- [ ] GREEN: extract a private `scanCleanArchive<T>(raw, project): (FrameScan<T> & encoding facts) | undefined` from A. Keep `scanPublicationArchive` using it then buffered fallback. New internal selection runs the same clean scanner, maps accepted spans to `Frame` getters that memoize decoded/rehash-verified lines, and collects exact-prefix claim lines within spans only. Discard captured claims on fallback and let old `claimedFrameIdentities` fold materialized frames. Share claim parsing and map assembly; retain old ledger-side semantics. Do not edit read APIs or alter final recheck.
- [ ] Verify three command paths with focused reuse, archive reader, reservation and criteria tests; include CLI parity on body race, section ambiguity and compact criteria cases. Run exact declarations, double parity, full tests and 100 MB body/compact measurement against Task 1 parent. Commit only with parity and measurable memory improvement or justified CPU benefit.

### Task 2: Exact streaming comparison at second preparation

**Files:** `src/archive-file.ts`, `src/archive-publish.test.ts`, `scripts/work-count.test.mjs` if needed for file counters.

**Interfaces:** Private `prepareArchiveWith` may use an internal branch returning `{ raw: witness, stat, equal }` from `withRegularFileNoFollow`. No option type changes. Use existing `matchesFile` and EOF behavior.

- [ ] RED: assert selected prepare returns the original buffer for exact bytes, hits `archive-selected-byte-compare` once, still checks relied-on pointers, and refuses same-size content changes, short data and an equal full byte replacement on another inode. Absent→absent remains valid. Watch new compare assertion fail before implementation.
- [ ] GREEN: when `reuseSelected && selected.current`, compare over the new guarded fd with the selected bytes and an empty suffix. Otherwise retain `readBytesNoFollow`, absent behavior and existing equality logic. Reuse preserved raw/parsed/sha only after all unchanged conditions. Test stage may observe the complete comparison; it may not create filesystem effects.
- [ ] Verify targeted refusal, phase/failure tests, full suite, dual parity/declarations and same 100 MB benchmarks, measured separately against Task 1. Count bytes and no new I/O. Commit if gates pass and record both outcomes in handoff.

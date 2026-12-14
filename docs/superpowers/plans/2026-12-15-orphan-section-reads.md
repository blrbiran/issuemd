# Exact orphan section reads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make orphaned section-frame contents discoverable and readable by exact frame identity without guessing ownership or changing the ledger/archive.

**Architecture:** Extend `check`'s existing orphan metadata and add a read-only exact-frame selector. Count the requested physical `(section, key, full SHA-256)` identity before archive manifest de-duplication; determine claimed state from valid visible top-level section pointers, not from W279 suppression alone.

**Tech Stack:** TypeScript, existing streaming archive manifest/frame readers, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-14-section-husk-lifecycle-design.md` (independently reviewed).

## Global Constraints

- No write, reattachment, retirement marker, physical deletion or new archive header format.
- Frame title and line are display metadata, not authenticated ownership.
- Only complete, checksum-valid section frames count toward physical multiplicity.
- Unrelated duplicate frames and fake references do not affect the selected orphan.
- Preserve W278/W279 and strict behavior.

## Review Focus

- W279 suppression from a fence/backup marker does not imply a live section claim; test Task 1.
- Duplicate physical identities must be counted before parser de-duplication; test Task 2.
- A different or malformed frame tail must not cause a partial frame to be read; test Task 2.
- Windows reads remain read-only and create no sidecar index; test Task 2.

---

### Task 1: Expose full orphan metadata and parse exact read arguments

**Files:**
- Modify: `src/ledger-check.ts`
- Modify: `src/commands/read.ts`
- Modify: `src/cli-help.ts`
- Test: `tests/archive/section-archive.test.ts`
- Create: `tests/archive/orphan-section-read.test.ts`

**Interfaces:**
- Extend each JSON `archive.orphanFrames` section entry additively with `sha256`, optional `title`, `frameLine` and diagnostic `code`; preserve `kind`, `key` and `sha16`.
- Add `read FILE --orphan-section KEY SHA256` as a mutually exclusive read mode.

- [ ] Add tests for check metadata and read option parsing, including malformed key/hash and no-write behavior.
- [ ] Run focused tests and confirm the fields/command are not present.
- [ ] Populate fields from the already verified orphan frame facts; keep `line` as the ledger diagnostic anchor and `frameLine` as the archive coordinate.
- [ ] Run `bun test tests/archive/section-archive.test.ts tests/archive/orphan-section-read.test.ts`.
- [ ] Commit the metadata/CLI stage.

### Task 2: Count physical identities and return exact orphan payload

**Files:**
- Modify: `src/archive-file.ts`
- Modify: `src/compaction.ts` or a focused section-archive reader module
- Modify: `src/commands/read.ts`
- Modify: `src/cli-envelope.ts` if JSON output needs explicit frame identity
- Test: `tests/archive/orphan-section-read.test.ts`
- Test: `tests/archive/archive-file.test.ts`

**Interfaces:**
- Add a streamed archive lookup that returns `matchCount`, verified `FrameIdentity`/coordinates and payload loader for one exact `section + key + sha256`; counting occurs before logical duplicate de-duplication and only for complete frames.
- Claimed predicate: a visible, position-valid, labelled top-level section marker with same key and matching `sha16` prefix, outside kept-body/archive payloads.

- [ ] Add tests for one exact orphan, a physical duplicate of the requested identity, an unrelated duplicate, same key/different digest, valid live pointer, in-fence fake pointer, backup-only reference, changed payload, changed heading and truncated tail.
- [ ] Run tests and confirm requested duplicates are not distinguishable with the current de-duplicated manifest.
- [ ] Implement one streamed identity count and load payload only when there is exactly one complete match and no live valid claim.
- [ ] Return text as LF-joined payload plus one CLI newline; JSON returns exact `payloadLines`, full identity and informational title/frame location. Keep title explicitly non-authoritative.
- [ ] Run host and Windows read-only policy tests; compare ledger/archive bytes before and after.
- [ ] Commit this read-only stage.

### Task 3: Documentation and verification

**Files:**
- Modify: `skills/issuemd/references/reading.md`
- Modify: `skills/issuemd/references/compaction.md`
- Modify: `docs/spec.md`
- Test: `tests/tools/skill-consistency.test.ts`

- [ ] Document exact read and the limits of title/heading evidence; state that this command does not reattach or retire a frame.
- [ ] Run typecheck, focused tests, full frozen suite, golden verification and build at the commit boundary. Keep all current orphan diagnostics and corpus records.
- [ ] Commit the documentation stage.

## Deferred work

Husk retirement, byte-exact restoration, reattachment and archived-claim write protection remain out of scope for this delivery. They require a separate reviewed write design.

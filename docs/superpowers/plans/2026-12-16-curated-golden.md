# Curated golden corpus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a smaller default corpus, with Git-diffable reviewed cases and no loss of retired oracles.

**Architecture:** One loader reconstructs the existing replay model from stable text rows. Curation is deterministic and independent of writing and replay. Acquisition and recording emit scratch candidates, verification reads the checked-in tree.

**Tech Stack:** Node ESM, Bun, built-in filesystem/crypto, Git text.

**Spec:** `docs/superpowers/specs/2026-12-16-curated-golden-design.md`

## Global Constraints

No `.gz` writes, dependencies, history mutation, live-text test removal, or in-place rebaseline. Check exact former expectations for all retained cases. Keep both platform policies. Keep the first tracked v3 corpus already reduced.

## Review Focus

A missing old or new oracle; same digest under a different ordered context; dangling fixture or malformed third-party row; excluded calls mistaken for complete retirement proofs; text update silently changing an unapproved policy.

### Task 1: Corpus storage and safe CLI

**Files:** `scripts/golden-corpus.mjs`, `scripts/golden.mjs`, `scripts/golden-{lib,retire,mutation-check,approval}.mjs`, `scripts/test-inventory.mjs`, `tests/tools/golden-{storage,tools,approval}.test.ts`, README.

- [ ] Add RED cases for `saveCorpus(dir, corpus)`/`loadCorpus(path)` round-trip, bad format, lost fixture bytes, already existing destination and changed policy digest. Add a process-level read-only `record` test with missing `--out` and absent `--only`/`--source`/`--all`.
- [ ] Implement the v3 directory reader and exclusive writer. Retain explicit legacy gzip reading only. Freeze retired rows during record and refuse a mismatch before saving. Resolve the default path once across scripts and bind approvals to real file bytes, no fallback or partial-collection approval.
- [ ] Test omitted discovery sources and retained unseen selections, review and preserve nightly diagnostic entry. Run golden-tool tests before continuing.

### Task 2: Curation and initial text import

**Files:** `scripts/golden-curate.mjs`, `scripts/golden-{replay,lib}.mjs`, `tests/tools/golden-storage.test.ts`, `golden/corpus/`, `docs/handoff/handoff.md`.

- [ ] Pin replay-equivalent class with two cases differing only in effective env or unused identity value; pin token/fixture/path changes and retired rows as non-removable. Cover individually approved live workload IDs and a refused attempt on retired ID. Run RED.
- [ ] Implement a pure curation helper, exclusive local report/candidate output and no inferred case changes. Re-run existing audited full baseline after changing replay substitution order; verify every retained output in the reduced directory. Compare exact approved retirement records/blob keys. Preserve POSIX policies via text representation, not a smaller verification command.
- [ ] Compare worker count, wall clock and text/packed size. Keep the two old gzip inputs unchanged; untrack the legacy path without deleting bytes after validation. Run default replay without override and frozen suite, review the new diff and commit only the already reduced corpus and tooling together. Keep history rewrite for a separate reviewed ref migration.

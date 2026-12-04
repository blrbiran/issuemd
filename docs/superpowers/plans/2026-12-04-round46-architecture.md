# Round 46 ledger and archive implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make #286’s next read/write slice measurable and eliminate avoidable archive work without changing public behavior.

**Architecture:** Read-only consumers share one captured ledger and lazily computed views. Archive lookup and preview share an exact frame plan; publication retains its independent archival identity checks and readback. Move only computations whose inputs and equivalence are demonstrated.

**Tech Stack:** TypeScript, Node ≥20, Bun tests, no new runtime dependencies.

**Spec:** [#286 architecture design and review rulings](../specs/2026-12-04-architecture-performance-design.md#独立审阅后的裁定本节优先于前文).

## Global Constraints

- Preserve exit codes, stdout/stderr, ordered diagnostics, JSON, `nextCommand`, tokens, API/declarations, and ledger/archive/destination bytes. Source ledger and archive remain the only facts. No cache files or `.gitignore` changes.
- Keep UTF-8 replacement, BOM, CRLF, read/write hash distinctions, distinct visibility contexts, pointer ambiguity, and the original publication/lock checks. Use generated scratch fixtures for writes, never the tester's ledger.
- A stage’s verification is targeted RED→GREEN, typecheck, full suite, two-version parity when changing runtime, and a final independent review. Compare wall time sequentially. Report coverage gaps rather than certifying unmeasured platforms or workflows.

## Review Focus

- Byte hashes differ between original bytes and original decoded text for invalid UTF-8; the write-normalized text is a third view.
- An empty or short hash prefix can match multiple distinct valid frames; preserve physical frame order and independent synthetic frame arrays.
- Patch output must stay exact for new/missing archives, final-newline variants, duplicate planned frames, and complete tail patches.
- Same-byte archived inputs with changed identity remain subject to the existing lock/publish contract.
- A failed spawned CLI or an empty stream cannot be reported as measured speedup; report bytes actually drained.

### Task 1: Real CLI timing and repeatable baseline

**Files:** `scripts/refactor-probe.mjs`, `scripts/refactor-probe.test.mjs`.

- [ ] Add a test for `BASE CANDIDATE e2e` with small mock executables (standalone Node CLI output, no repository internals), fixture `ISSUEMD_PROBE_CASE=5k-check`, one `ISSUEMD_PROBE_ROUNDS=1`. Require one valid measurement per arm; stdout/stderr lengths must reflect bytes drained; both streams and exit codes are checked. Verify the existing script rejects the new mode.
- [ ] Add `e2e` runner to the existing case generator, launching the actual `bin/issuemd.js`. Measure elapsed from launch to `close`, first stdout byte (null for no stdout), byte counts and process status; drain chunks without retaining them. Report CPU/RSS from the separate existing in-process probe, not from the parent. Keep the original parity interface and fixed test clock. Add targeted/broad 100 MB archive arms and a many-similar-frame arm selectable individually.
- [ ] `node --test scripts/refactor-probe.test.mjs` and run parity and a sequential baseline/candidate sample; record environment and exact arms. Stage only reviewed paths.

### Task 2: Shared read snapshot and diagnostics (#288–#290)

**Files:** `src/ledger-document.ts`, `src/cli.ts`, `src/ledger-document.test.ts`.

- [ ] Test `ledgerDocument(raw)` has exact `raw`, original decoded `src`, writer-normalized `writeText`, and returns the same parsed ledger on repeated `parsed()` queries. Use BOM+CRLF and invalid UTF-8 and ensure diagnostics/snapshot behavior does not interchange these views.
- [ ] Implement an internal factory using the current parser and captured bytes. No second parser, no eager archive decode, no changed package exports. Migrate `check`, `list`, `show`, `find`, `counts` to consume it; then move shared read assessments as structured functions when there is no circular dependency. Keep existing archive-aware diagnostics arguments and early refusal sequence.
- [ ] Test stdin, legacy/ambiguous table, missing archive, BOM/CRLF, and public types/parity against the unmodified builds.

### Task 3: Archive frame lookup and append preview (#291/#292)

**Files:** `src/archive-file.ts`, `src/archive-file.test.ts`, `src/cli.ts`.

- [ ] Add tests for many unrelated keys, ordered ambiguity, duplicate planned frames, patch byte equivalence for LF/no-LF, and no complete archive buffer materialization in preview. Assert that synthetic `{frames}` inputs remain legal and do not inherit indexes from another snapshot.
- [ ] Build a lazy identity/prefix lookup for internally parsed snapshots, leaving synthetic callers exact and ordered. Use the same serialized fresh-frame append plan for CLI summary, complete tail patch and publish byte construction. Count existing LF bytes without materializing decoded lines; preserve old final-newline/separator rules. Do not reduce live publication checks for this task.
- [ ] `bun test src/archive-file.test.ts src/archive-commit.test.ts src/archive-publish.test.ts src/round40-close-batch.test.ts`; parity and staged performance samples including `--archive-patch`.

### Task 4: Remove provably redundant write work (#294)

**Files:** `src/cli.ts`, `src/round45-parse-counts.test.ts` (or a new write-plan case in the same suite).

- [ ] Compare parse sites on normal, `--keep-body`, `--drop-body`, and batch preview. Test each optimization with a count guard plus final candidate/disk parity. Start with the redundant `parseLedger(source)` in `commitWithArchive`: expect one less full parse on canonical `close` compared to the 10-parse pre-change sample.
- [ ] Use the existing `writeSource(loaded.doc)` only when its representation matches the parse otherwise requested; later, share candidate analysis only where contents, phases and order match. Do not drop close-note/criteria-history proofs simply to reach a target count. No new cross-snapshot memoization.
- [ ] Test same-byte swaps, archive publication failure, and reverse batching with existing suites and replay actual tokens in both directions.

### Task 5: Test/skill consolidation and release gates (#295/#296)

**Files:** `skills/issuemd/`, representative `src/*.test.ts`, `tests/`, `docs/handoff/handoff.md`.

- [ ] Progressively migrate repeated scenarios to named contracts and shared fixture helpers; retain distinct historical failures. Verify executable examples against the command registry and use the complete preview token in examples.
- [ ] Run the full suite and a fresh build, verification against an independently built baseline, an isolated package-install smoke, and independent final code review. Recheck all rollout decisions and update handoff with measured values, not an embedded current HEAD. Only push when the round is complete and explicitly authorized.

## Remaining high-risk slice

A universal bounded-memory archive reader/publisher needs a separate executable slice with payload validation, corruption resynchronization, sibling scanning, full `find`, lock loss and readback all covered. Prove the no-index path first; do not leave a second parser or persist an incomplete index. If untouched, explicitly carry this and the full `EditPlan` migration in the handoff. Other dogfooding issues remain deferred.

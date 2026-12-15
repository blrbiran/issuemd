# Closed Archive Evaluation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decide whether an ordered packed-page candidate merits production design for #385, without enabling it.

**Architecture:** A repeatable note-history harness compares equal memberships with carrier frames and drives the existing archive publisher on disposable snapshots. The release gate stays with the production pipeline, separate from the benchmark.

**Tech Stack:** Node 20+ ESM, built issuemd modules, no added dependencies.

**Spec:** `docs/superpowers/specs/2026-12-16-catalog-evaluation-and-cli-recovery-design.md` (#385 sections).

## Global Constraints

- No production format, archive write guard, ledger, export proof, Windows archive policy or tester data changes.
- Each member is the same original close-note identity across arms. Flat and packed share the compact leaf encoding. Report all frame envelopes and retained history.
- Only generated fixtures; no parallel timing arms; no claim of kernel bytes or production CLI throughput.

## Review Focus

- A corrupt or duplicate reachable control cannot satisfy independent verification.
- A sequential history is not a fresh batch for publisher fixtures.
- Source/companion/parent-directory isolation is stronger than a wrapper or even strict check.
- Multi-owner notes must never be attributed to the hot owner.
- Benchmark performance cannot prove publication or export compatibility.

### Task 1: Reproducible bounded directory experiment

**Files:** `scripts/closed-catalog-bench.mjs` (experiment and assertion paths); `docs/superpowers/specs/2026-12-16-catalog-evaluation-results.md` (outcome).

**Interfaces:** `node scripts/closed-catalog-bench.mjs BUILD [--rounds N] [--structure-only]` prints JSON with arm/checkpoint/members, freshly reachable and cumulative control frame/byte counts, max control line bytes, physical archive size, and publication samples. Keep experimental format local to the script. Use `catalog.editClosedCatalog`, `catalog.verifyClosedCatalog`, and `archive.prepareArchiveForPublish`/`publishFrames` from `BUILD/src/`.

- [ ] Pin independent model checks in the harness: decode the 1/64/512/1,024-note roots from serialized lookup, compare full ordered note identities, force a missing or duplicate root in every arm, and verify the multi-owner archive exposes exactly all members. Run `--structure-only` before timing.
- [ ] Generate fixed-length digests from identical original note envelopes. Implement a compact flat control and bounded-paged rightmost append (copy the last leaf/ancestor path and split on capacity, old full pages immutable); use shipped Patricia for the third arm. Use compact digest entries in both flat and packed. Separately measure one-shot batch and distinct history frames; never delete unreachable records to improve the incremental result. Reuse actual current frame envelope serializer under a neutral carrier kind for all control arms; verify this benchmark projection is explicitly synthetic.
- [ ] Time a fresh-process prepare/publish on incremental 512-note, small/multi-owner, and unrelated 8-MiB cases after warmup, alternating arm order and with index writes disabled. Confirm final bytes consist exactly of preimage bytes and independently serialized suffix. Capture process RSS, logical staged/read lengths (three old-prefix reads and one new length in publisher, separate prep), and payload equality. Use a hard per-worker timeout.
- [ ] Record source-derived I/O separately from measured timing/RSS; label prototype decode and budget differences; apply the spec decision rule. Describe exact external deployment and matching companion inputs needed to release. Commit benchmark, spec, evidence and this plan, while preserving the production refusal.

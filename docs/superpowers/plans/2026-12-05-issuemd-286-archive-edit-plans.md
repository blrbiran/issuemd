# Archive Edit Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give close criteria, section and compact a common import boundary for archive planning and inverse proofs.

**Architecture:** `archive-edit-plans` owns read-only snapshot selection, candidate and proof calculations. CLI owns the invocation, lazy archive fallback and commit. No calls return from the module into the CLI.

**Tech Stack:** TypeScript, Node, Bun.

**Spec:** `docs/superpowers/specs/2026-12-05-issuemd-286-archive-edit-plans-design.md`

## Global Constraints

Keep output bytes, manifests, locking, frame selection and archive readback semantics, and generated declarations. Test writes go to generated fixtures only.

## Review Focus

Duplicate headings and ambiguous frame reuse keep their fallbacks. Candidate BOM/CRLF/EOF use the original document. Compact inverse proofs stay outside the lock, preserve order, and reuse only the selected snapshot for that attempt.

### Task 1: Extract shared planning code

**Files:** `src/archive-edit-plans.ts`, `src/cli.ts`, `tests/runtime-dependencies.test.ts`.

- [x] Add the new module to the existing emitted-bin graph contract and confirm RED in the prior build.
- [x] Move `planCriteriaBatch(ledger, doc, items, date, quotedFile, readArchive)`, `planSectionCandidate`, `reuseSnapshot` with its helpers, and `compactConservation` with `CompactStep`. Use `Document` for serialization, pass a fresh memoizing loader for each criteria batch when no snapshot was selected, and remove `CompactStep.after`.
- [x] Check emitted graph, compact v3 faults, reuse and criteria-manifest tests. Run declaration and dual baseline gates, independent review, and final full suite.
- [x] Review and commit only files from this slice.

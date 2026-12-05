# Explicit Run Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the ambient CLI invocation state while preserving preview, input and retry semantics.

**Architecture:** `runCommand` owns one `RunContext` after option validation, and passes it to commands and downstream helpers that use it. The archive commit test entry supplies its own context. Stat and archive evidence remain scoped to an edit attempt.

**Tech Stack:** TypeScript, Node, Bun.

**Spec:** `docs/superpowers/specs/2026-12-05-issuemd-286-explicit-run-context-design.md`

## Global Constraints

Preserve disk formats, output bytes except for the re-entry fix, CLI entry signatures, package-root declarations, and the lock, retry and archive publication contracts.

## Review Focus

Exercise full-token re-entry in both wrappers, stdin capture, lock cleanup before a snapshot, standalone `openFailure`, v3’s three-attempt cap and the archive test entry. Reuse existing output and EPIPE tests.

### Task 1: Pass context explicitly

**Files:** `src/cli.ts`, `src/run-context.test.ts`.

- [ ] Compare full preview results and ledger bytes with and without a nested read in `run` and `runForBin`. Show the complete operation token differs at the pre-context baseline.
- [ ] Replace stack setup and lookup with a local `RunContext`. Thread it through context-dependent commands and helper callbacks. Keep `retryResult(message, reason, snapshot, detail?)` pure, `retry(context, message, reason, detail?)` responsible for the original CLI file fallback, and use the pure builder for already sampled snapshots within standalone exported or shared helpers.
- [ ] Run the re-entry test, retry, compact, archive commit and preview suites. Compare CLI and package declarations and dual baseline parity after an isolated build. Independently review the migration, then commit named files.

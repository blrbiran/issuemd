# Diff Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound the diff renderer’s allocation for unchanged outer context.

**Architecture:** Keep the current Myers search and absolute file boundaries. Carry the number of omitted unchanged prefix lines with the edit script and keep at most three common lines on each outer edge.

**Tech Stack:** TypeScript, Node, Bun.

**Spec:** `docs/superpowers/specs/2026-12-05-issuemd-286-diff-context-design.md`

## Global Constraints

Exact patch bytes, public signature, fallback alignment and EOF semantics remain stable.

## Review Focus

BOM+CRLF with no final newline, zero-length sides, duplicate lines, hunks near merging, and 2,000 versus 2,001 stripped edits.

### Task 1: Render only the needed outer context

**Files:** `src/write.ts`, existing `src/write.test.ts`.

- [x] Run a deterministic generated one-million-line replacement under a 64 MiB Node heap against the prior build. Record the resource failure and verify the intended absolute hunk offsets in the fixture.
- [x] Return `{ ops: Op[], start: number }` from `editScript`. Use three as both retention and hunk context. Set the two absolute counters to `start`, retain existing inner alignment, and leave the original file lengths available for boundary handling.
- [x] Verify the large fixture succeeds and has identical patch bytes compared with the unbounded prior build. Compare repeated-line cases, BOM/CRLF/EOF and both fallback boundaries. Run write, patch application, dual parity, declarations and full suite. Report focused wall time and peak RSS separately from full CLI timing.
- [x] Obtain independent code review and commit the production change, design and plan.

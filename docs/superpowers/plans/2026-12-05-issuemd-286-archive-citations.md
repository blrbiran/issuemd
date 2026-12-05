# Archive Citations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate pseudo-ledger parses for pipe-free evidence when only table citations are requested.

**Architecture:** Keep the existing ordered frame loader, apply the negative check to the loaded payload, and use the existing parser for all candidates. Materialized and streaming callers share the guard.

**Tech Stack:** TypeScript, Node, Bun.

**Spec:** `docs/superpowers/specs/2026-12-05-issuemd-286-archive-citations-design.md`

## Global Constraints

Preserve public declarations, on-disk formats, archive load and verification, ordering, and diagnostics. No tester ledger writes.

## Review Focus

Visible and masked pipes use the parser. Unavailable payloads produce no citations and loader errors still propagate. The combined reservation pass keeps pipe-free prose.

### Task 1: Guard the citations-only path

**Files:** `src/ledger-search.ts`, `src/archive-reservations.test.ts`.

- [ ] Add the workload regression on `archivedCitationsOf` with fresh payloads, asserting one load per evidence frame, ordered citations and two parses for two payloads with pipes. Check that the offline reservation projection still finds pipe-free prose and that loader exceptions propagate.
- [ ] Run `bun test src/archive-reservations.test.ts` and confirm the additional pseudo-ledger parse makes it fail.
- [ ] Add the ASCII pipe check after `load(frame)` in `archivedCitationsOf`, keeping its signature and parser fallback.
- [ ] Run the focused test and `src/round39-table-reservations.test.ts`, then do independent review, byte parity and five alternating samples separately in `e2e` and `bench` for both archive sizes.
- [ ] Review the diff, then commit only the named files and the review-backed design and plan.

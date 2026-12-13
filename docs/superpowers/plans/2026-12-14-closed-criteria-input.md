# Explicit close criteria Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve reliable explicit item boundaries when closing or correcting a closed row, without writing guessed splits into new history.

**Architecture:** The shared flat-cell classifier protects literal delimiters and checks list continuity. Close and sync use the existing v1 record and review gates. Recovered exact-body evidence still outranks inferred or optional records.

**Tech Stack:** TypeScript, Bun, Markdown, golden corpus.

**Spec:** `docs/superpowers/specs/2026-12-14-closed-criteria-input.md`.

## Global Constraints

Do not introduce a storage format, bypass write gates, apply to real ledgers, or discard historic coverage. Keep one-line criteria-file semantics and same-body promotion.

## Review Focus

Mixed real and protected separators, unmatched quoting (no partial split), an exact recovered body with disagreeing boundaries, and accepting flat text with competing or stale records or the wrong review token.

## Task 1: Classify, record and verify

- [x] Add tests in `tests/close/explicit-criteria-record.test.ts` for overrides, corrected cells, one-line criteria files, matched quotes/code and an ambiguous cell accepted as a single item. Confirm each regression fails before the relevant production change.
- [x] In `src/criteria-items-record.ts`, centralize one flat-list decision: legal marker sequence and only visible, unambiguous cuts. Use it in close and existing readers/repair. Use shared v1 serialization and candidate verification for first close and replacement.
- [x] In `src/write/planners/sync-criteria-items.ts` and CLI options, add reviewed `--accept-flat ID` for one inline closed singleton. Recheck eligible cell, old frame, body precedence, record readback, and operation/input snapshot. Keep confirmation and exact write guard.
- [x] Run the focused tests and typecheck, replay changed cases against the prior build and verify pointwise effects. Show diff and commit only after verification.

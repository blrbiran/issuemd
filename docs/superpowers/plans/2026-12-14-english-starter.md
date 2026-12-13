# English starter statuses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Default new starter ledgers to English statuses without rewriting or changing existing ledgers.

**Architecture:** Parse a validated profile in `src/statuses.ts` and expose its marker and semantic defaults on the parsed vocabulary. Write planners, guide regeneration and archive analysis consume the same selection.

**Tech Stack:** TypeScript, Bun, Markdown ledgers, golden corpus.

**Spec:** `docs/superpowers/specs/2026-12-14-english-statuses-and-build-provenance.md`, status vocabulary.

## Global Constraints

Legacy marked and undeclared ledgers retain their prior bytes and semantics. Only status values change in the new template and demo; structural headings stay compatible. No real ledger writes.

## Review Focus

A missing required English word must not downgrade to legacy silently. Guide/adopt preserve the marker. The archive cache must not assume equal-sized maps are equivalent. English `Fixed` must restore criteria, not a closure reason.

## Task 1: Starter profile and demo

- [ ] Add CLI tests in `tests/write/english-starter.test.ts`: packaged template files `Open`; implicit close writes `Fixed`; reopen returns to `Open` and restores acceptance criteria; `adopt` and `sync --guide` preserve the marker. Include rejection of an incomplete English vocabulary.
- [ ] Run the test against unchanged code and confirm the new English expectations fail.
- [ ] Add the English profile selection and profile defaults/marker to `StatusDeclaration`; update the status-dependent commands, adopt regeneration, diagnostics with runnable status arguments, and archive lookup. Preserve legacy behavior.
- [ ] Move tests requiring legacy template bytes to `tests/fixtures/legacy-template.md`, leaving standalone tests of opening and using the actual `TEMPLATE.md`. Add a public English demo, update README commands and run them in a fresh fixture.
- [ ] Run the English and legacy status, close, archive and adopt tests, typecheck, and differential replay. Verify the new profile changes only planned help text on legacy corpus inputs. Show the diff and commit.

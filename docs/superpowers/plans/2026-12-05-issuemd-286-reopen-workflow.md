# Reopen Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put closed-row restoration and candidate construction behind a separately importable workflow.

**Architecture:** CLI validates and opens the source. `planReopen` returns either a refusal or an `EditPlan` and facts for the existing CLI receipts. Layout helpers have one implementation.

**Tech Stack:** TypeScript, Node, Bun.

**Spec:** `docs/superpowers/specs/2026-12-05-issuemd-286-reopen-workflow-design.md`

## Global Constraints

Preserve validation order, archive sourcing and restoration, EOF bytes, output, and public declarations. Work only on generated write fixtures.

## Review Focus

Keep criteria lookup before body ambiguity. Keep foreign archive refusal with `--skeleton`, V2/V3 restore proof before promotion, legacy archive fallback, both appendix-blank rules, and promotion/skeleton/W261 receipt order.

### Task 1: Extract closed-row planning

**Files:** Create `src/reopen-workflow.ts`; modify `src/cli.ts`, `src/ledger.ts`, `src/ledger-edit.ts`, `tests/runtime-dependencies.test.ts`.

- [x] Add a production graph check for the bin entry and the reopened workflow leaf, with no reverse CLI import. Run it first against the old build to establish the missing boundary. Use existing reopen tests for behavior.
- [x] Implement `planReopen(input: ReopenInput): ReopenPlan | ReopenRefusal`. Input names are `source`, `found`, `file`, `quotedFile`, `idText`, `reopenStatus`, `skeleton`, and lazy `readCriteriaArchive`. Read body frames via the existing validated `readArchivedFrame` with `source.loaded.path`. Return passthrough refusal details or the original `EditPlan` with layout and receipt facts.
- [x] Move shared helpers under `@internal` so no public declaration changes. Keep the CLI's existing `REOPEN_HISTORY_LABEL` export and declaration. Run reopen/restore tests, build, both parity oracles and declarations; independently review the cut before integration.
- [x] Review diff and commit the named files.

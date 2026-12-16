# Review with status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Review a note and transition an open issue in one safe write without rewriting criteria.

**Architecture:** Make the status edit an optional component of the existing reviewed insertion effect. The commit guard proves both exact edits before selection of local or snapshot scope.

**Tech Stack:** TypeScript, Node.js, Bun.

**Spec:** `docs/superpowers/specs/2026-12-16-review-with-status-design.md`

## Global Constraints

No new token family; existing review/close semantics stay unchanged. Apply must carry the full reviewed effect token.

## Review Focus

The requested state already holds, another writer lands that state, unrelated issue changes, the source races after proof, non-LF or no final newline.

### Task 1: Composite reviewed insertion

**Files:** `src/{cli,cli-help}.ts`, `src/commands/criteria.ts`, `src/write/{local-append-effect,executor,review-note}.ts`, `src/write/planners/criteria.ts`, `tests/{close/narrow-note-only,write/reviewed-narrow-round}.test.ts`, writing/concurrency reference and spec.

- [ ] Test preview/readback, status no-op and no-criteria rewrite, changing target/input, unrelated write original apply, competing same-row status, CAS interleave and LF/CRLF/EOF; use real `nextCommand`/`ifUnchanged`. Run RED before code.
- [ ] Accept note+status but not status-only in `cmdNarrow`; route combination through `reviewedLedger` plus preview requirement, preserve old grammar otherwise. Use the same independent status vocabulary and `replaceCell`. Carry the requested status and insertion in the planner proof proposal; validate both expected outcomes in final candidate.
- [ ] In the verifier prove the two edited byte spans without full reserialization. When status actually changes cap at exact r2; when status is identical use existing rebasing rules. Keep explicit refusal for ineligible local applies; whole-file r1 still checks conservation. Update top-level flag admissibility and usage.
- [ ] Run focused and gateway tests, typecheck and golden audit. Commit after review.

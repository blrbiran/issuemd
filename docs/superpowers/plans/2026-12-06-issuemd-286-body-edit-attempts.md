# Body Edit Attempts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use the existing edit attempt for body writes and stop repeating equivalent baseline checks and manifest parses.

**Architecture:** Pass the existing `EditSource` to `commitEditPlan`. Reuse `openLedger`'s warnings only for the same parsed ledger; the candidate gate remains authoritative. The manifest binds captured bytes directly and can donate its candidate parse only on exact terminal-content equality.

**Tech Stack:** TypeScript, Node 20+, Bun, existing differential probe.

**Spec:** [Independently reviewed #286 production architecture, target architecture §3](../specs/2026-12-06-issuemd-286-production-architecture-design.md#目标架构).

## Global Constraints and Review Focus

- Keep preview/apply validation order, stdout/stderr, byte preservation, token binding and inputs. Missing bodies, no-op replacements, fenced and hidden labels, W201, W270, legacy BOM/CRLF and unaffected text stay as before.
- Use `commitEditPlan` with `source: opened` and materialized candidate for normal `body`, drop and restore. Relabel as `LineEdit` once the local updated body proof passes. Keep archive moves and per-command notices outside this change.
- Keep the manifest's existing separate preflight and refusal/token order. Only the final apply enters the common gate. Original parser is `parseLedger(joinDocument(lines, doc))`; comparison is against the exact finalized bytes, not raw array identity. A terminal mismatch uses the gate's current reparse. Existing no-op applies still avoid writing.

### Task 1: Body and manifest attempt reuse

**Files:** `src/cli.ts`, `src/body-manifest-cli.test.ts`, `src/body-block-receipt.test.ts`, `scripts/refactor-probe.mjs`.

- [ ] RED: add a checked-stage budget for a normal replacement preview (two `check-parsed-ledger` events, still no write). For a successful manifest apply on the canonical layout, assert two `parse-ledger` and two `check-parsed-ledger` events while verifying the `--if-plan` receipt and bodies. Run both tests before the implementation to establish the baseline fails the budgets.
- [ ] GREEN: replace eligible calls of `commit` by `commitEditPlan`; use `opened.warnings` for the body fence and move-evidence W201 prechecks. Relabel validates a sliced local body rather than cloning the full ledger twice. Manifest stores `sourceContent` and `candidateContent` alongside their parses, binds the former with `bindWriteSource`, and passes the latter as `candidateParse`. Do not replace parsing of separately interpreted views (including hints and preservation proof) just to reduce a counter.
- [ ] Extend probe parity with body replace, append-before, relabel and manifest replay, including BOM+CRLF and dual token sources when successful on both baselines. Verify each real invocation, preview and applied bytes. Run targeted tests, macOS full suite, both historical and slice-parent parity builds, declaration comparison and `cli.d.ts` comparison. Report exact observed work separately from elapsed time; commit after review.

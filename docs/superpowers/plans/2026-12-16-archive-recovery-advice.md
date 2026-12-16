# Archive recovery advice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use the existing verified archive adoption as the normal missing-companion recovery and never record loss after a concurrent recovery.

**Architecture:** A bounded scan projects possible holders and eligible preview candidates. One renderer receives physical location facts; adopting and loss recording keep their own write proofs.

**Tech Stack:** TypeScript, Node.js, Bun, golden replay.

**Spec:** `docs/superpowers/specs/2026-12-16-archive-recovery-advice-design.md`

## Global Constraints

No additional discovery scan or payload materialization. No format or warning-code changes. Windows cannot publish a companion. Keep tester ledgers read-only.

## Review Focus

Quoted real paths, a copied ledger reached via symlink, invalid/ambiguous sibling, Windows fallback, concurrent companion publication without ledger changes.

### Task 1: Share recovery facts and protect loss

**Files:** `src/archive-file.ts`, `src/commands/archive.ts`, `src/ledger-check.ts`, `src/commands/read.ts`, `src/write/planners/sync.ts`, `tests/archive/{archive-adopt,archive-lost}.test.ts`, advice assertions and skill reference.

- [ ] Add a built or in-process check→preview→apply case with spaces and apostrophes, and a loss test with a competing companion after planning; expect strict 0 and original bytes unchanged for adoption; expect exit 4 and preservation for the loss race.
- [ ] Run focused cases RED. Add candidate classification to the same sibling scan; index pointer keys for matching. Use shared owner/header eligibility where the scanner has the facts. Let missing-archive advice take location + already matched source facts; reuse it for W278, write refusal and loss refusal. Avoid suggesting a candidate known to fail.
- [ ] Recheck absent destination via snapshot-provided under-lock guard before the loss rewrite; keep no-op and ordinary writes unchanged. Exercise wrong-owner blocker, multiple plausible, no candidate/kept-body, Windows and existing target.
- [ ] Run targeted tests and typecheck. Update affected assertions/references only for intended messages. Audit golden differences on a preserved copy; only install after approval criteria and digest checks. Show diff and commit stage when green.

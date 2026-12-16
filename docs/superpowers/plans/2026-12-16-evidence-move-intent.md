# Shared evidence move intent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify the reviewed behavior of the two evidence-moving entrances without widening the approved effects.

**Architecture:** Project proof items from shared evidence facts, compare the complete current selection, and reuse the existing schema, budget and frame publication. Keep provider-specific dependencies as bound witnesses rather than new token families.

**Tech Stack:** TypeScript, Node.js, Bun.

**Spec:** `docs/superpowers/specs/2026-12-16-evidence-move-intent-design.md`

## Global Constraints

No new disk format or sidecar. Do not weaken archive/CAS/reservation safeguards or permit silent re-selection. Keep a 16 KiB bounded v3 preview token and exact fallback.

## Review Focus

Previously idle ID now eligible, identical content at different seams, replaced pointer prefix, read-set drift during staging, retry before versus after publication.

### Task 1: Shared owned-effect projection and closed selection

**Files:** `src/{compact-intent,compact-workflow,evidence-workflow}.ts`, `src/write/planners/compact.ts`, `tests/compact/{compact-plan,compact-intent-contract}.test.ts`.

- [ ] Add a test previewing only issue 2 with an eligible move, then add two ordered rounds to issue 3 with keep-latest 1; compact old plan must return 4 `added` and no writes, while with one new round still succeeds. Add retained pointer layout and repeated label/seam cases. Run RED.
- [ ] Lift the evidence move-item projection out of compact, grouping pointers and layout by owner in one pass. Re-evaluate all bodies under the reviewed rule; other compact modes keep their explicit targets. Bind the verified logical and physical effects without absolute coordinates. Version evidence proofs independently of related compact modes.
- [ ] Run targeted tests; existing restored-frame reuse must still succeed when exact witnessed effects match.

### Task 2: Use the same gate for single and batch body archive moves

**Files:** `src/{commands/body,cli-help,compact-intent}.ts`, `src/write/{executor,planners/body,planners/compact}.ts`, focused archive/compact tests and skill/spec.

- [ ] Test JSON next execution after unrelated updates, same-target conflicts, v3 cross-verb/target refusal, empty/stale selection, old gate refusal, oversized fallback and archive dependency drift. Run RED.
- [ ] Reuse canonical v3 encoder/comparator with command domain and normalized arguments. Issue v2 exact whole-ledger/read-set proof if over budget. Reuse the current snapshot's archive witness and publication guards; keep from-archive unchanged. Share a refusal and envelope across entrypoints. No new text-only comparator.
- [ ] Add race tests at the first publish seam; gate recheck source and dependencies there before publishing (including index paths). Retry only pre-publish ledger changes. Keep zero-write behavior, body/criteria bytes, deterministic diagnostics and owned frame conservation.
- [ ] Run targeted, typecheck, full frozen, Windows policy, growth, and default golden replay after per-case audit. Commit and document integration.

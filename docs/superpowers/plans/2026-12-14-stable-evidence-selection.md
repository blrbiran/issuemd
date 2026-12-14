# Stable evidence selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve active structural content and ensure an automatic evidence move cannot unlock another move merely by erasing its own ordering evidence.

**Architecture:** Deepen `compaction.ts`'s body partition and evidence plan, not the adapter. An optional deferred missing-keep check allows compiling global protection matches during one scan; `evidence-workflow.ts` owns batch validation/reporting. Use in-place pointer presence as the conservative mixed history veto; no new archive reads or layout.

**Tech Stack:** TypeScript, Bun tests, existing Node CLI build and golden replay.

**Spec:** `docs/superpowers/specs/2026-12-14-stable-evidence-selection-design.md` (independent review incorporated).

## Global Constraints

Do not write the tester ledger, change stamp allocation, change published frame syntax, iterate commits, or reselect archived frames. Keep same-append and same-logical-round groups atomic after deduplication; exact named moves retain existing managed/structural protection, inverse proof and byte offsets. Direct write/lock/recovery semantics and non-body compact tokens are unchanged. No new storage or mandatory archive scan.

## Review Focus

A conservative stop must not break the explicit `--block` escape for the named structural block. A match only on a retained issue must not make compact intent replay reject the original authorized selection. A lost mixed witness must not unlock a block whose date is equal to the earlier stamp. An identical payload in two disjoint ranges must not publish half of a logical group. Column-1 anchors and protected criteria are still checked after candidate serialization.

---

### Task 1: Body model and stable selection

**Files:** `src/compaction.ts`, `src/evidence-workflow.ts`, `tests/compact/stable-evidence.test.ts`, existing `tests/compact` contract fixtures.

**Interfaces:** Extend `roundBlocks`/`EvidencePlan` with per-plan label/line facts consumed by protection and report adapters. Continue returning `ranking.move` and `ranking.keep`; optional history flag defaults to current proof for pure/live histories. `planEvidenceMove` has direct validation by default; batch receives seen keep names while deferring per-ID unmatched refusal. Treat classification of safe automatic review as narrower than write-time stamp/explicit hard-stop syntax.

- [ ] Write CLI regressions: unknown `写权威分区` stands apart from `复核记录`, named both single and batch, after apply normal show retains it, and `--block` for the structural label still previews; `编号对照` with valid stamp remains. `expect` selected blocks contain only old review in that fixture and restored body equals original. Add mixed dates old/uncertain/new, same-date veto, body/compact drive one reviewed apply and then zero selected, and test intentional continuation movement.
- [ ] Run `bun test tests/compact/stable-evidence.test.ts`; assert new regressions fail for the observed previous behavior, not setup.
- [ ] Add positive automatic classification, free-standing label boundaries and named protection across the scan; match requested labels before deciding skips. Scope replayed batch to intent without requiring matches in retained-only issues. Keep unknown actual targets of explicit `--block` addressable. Add in-place pointer veto to mixed chronology, linear precomputed date/round bounds, and verify whole selected groups after deduplication including a single append.
- [ ] Re-run `bun test tests/compact` and `npm run typecheck`; intentional old fixture assumptions are updated only to keep testing their original purpose, with regressions for the replaced behavior.

### Task 2: Tokens, receipts and compatibility

**Files:** `src/write/planners/body.ts`, `src/write/planners/compact.ts`, existing selection token helpers, `skills/issuemd/references/compaction.md`, `docs/spec.md`, `golden/corpus.json.gz`, `docs/superpowers/specs/2026-12-14-stable-evidence-golden-migration.json` if needed.

- [ ] Pin old vs new auto-selection token behavior (body S-I and both compact token modes; non-body unchanged), including an old token whose existing snapshot still matches. Assert candidate/retained reason visibility and `check` bytes equal selected-source bytes. Assert byte-faithful inverse including stacked pointers.
- [ ] Run focused tests, establish the expected RED for migration/receipt changes, then bind selection policy version without weakening target/operation/date binding or existing exact mode.
- [ ] Reuse selection facts for explanatory preview; update help/spec and golden only for reviewed per-ID differential effects, retaining every fixture and retirement case.
- [ ] Run archive-disabled focus, typecheck, full/frozen, growth gate, golden, and commission independent code review. Show diff and path-scoped commit this phase only after verification.

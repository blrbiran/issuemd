# Reviewed round insertion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply independent explicitly numbered `narrow` reviews from their original previews.

**Architecture:** Candidate byte-splice verification and proof of distinct generated rounds remain in the reviewed-write executor's existing local-effects module. A position-specific projection binds both immutable slices before the criteria anchor.

**Tech Stack:** TypeScript, Bun and Node; existing CLI token and CAS.

**Spec:** `docs/superpowers/specs/2026-12-15-shared-reviewed-round-insertion.md`.

## Global Constraints

- Preserve the existing body r2/r3 preimages, ordinary APIs, criteria placement, and safe whole-ledger fallback.
- Use full input/operation binding, exact localized mutation, legal generated metadata and the existing final CAS. No change after a refusal.

## Review Focus

- Review padding changes after the first insertion. Check zero, one and multiple original separator lines.
- An unchanged criteria suffix can change meaning under a list item. Restrict relocation to a flush-left visible unique label.
- Existing later sequence numbers affect the first new stamp. Test the original suffix as part of the baseline.
- A previously reviewed body or note token must never gain a second verb or placement.
- A malformed or excessive merge must refuse even when source warnings are advisory.

### Task 1: Prove and apply review-only narrow

**Files:** `src/write/local-append-effect.ts`, `src/write/review-note.ts`, `src/write/planners/criteria.ts`, `src/cli.ts`, `tests/write/reviewed-narrow-round.test.ts`.

**Interfaces:** Narrow returns a proposal with `id`, `at`, inserted `lines` and an explicit review site from its existing planner. `localAppendEffect` still returns the existing `{ exact, rebased }` shape, with the exact fallback omitted for a narrow proposal that has no valid rebase. `reviewLedgerEffect` continues to select or compare r1/r2/r3 through the existing executor.

- [ ] Add CLI tests where two `narrow` reviews for issue 2 are previewed before either applies, then both apply in either order. Assert exit codes, actual sequence, exact original criterion and Markdown bytes. Test static separators and CRLF/BOM with multibyte source text.
- [ ] Run `bun test tests/write/reviewed-narrow-round.test.ts` and see exit 4 on the second apply and no r3 token on the baseline.
- [ ] Route only pure `narrow` review through the proposal path. Verify the canonical insertion site, exact splice, original prefix and criteria suffix, block sequence, padding and leaves using `padBlock`, calendar dates and a shared round-run verifier. Keep historic body preimages and graceful r1 fallback. Bind and report the finalized sequence through the existing executor.
- [ ] Add refusal tests for duplicate logical round, replay, changed criteria, altered inputs, invalid sequence date, detached history, shifted placement and budget. Ensure zero write after refusal and no source/archive drift. Exercise note-only at EOF, pre-existing stamp in the immutable suffix and indented criteria fallback.
- [ ] Run `bun test tests/write/reviewed-narrow-round.test.ts tests/write/reviewed-same-issue-append.test.ts tests/write/reviewed-local-append.test.ts tests/close/narrow-note-only.test.ts tests/close/narrow-review-input.test.ts`, `npm run typecheck` and default golden. Independent review before commit, with existing date/format fixtures preserved.

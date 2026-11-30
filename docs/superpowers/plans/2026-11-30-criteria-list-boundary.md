# Criteria List Boundary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Prevent automatic close from silently dropping a later criteria list when bold sentence and list format change.

**Architecture:** Keep existing read projection and existing W268 behavior. Add a conservative diagnostic-only scan that detects sentence-shaped boundaries and visible later lists, using existing masking primitives and preserving explicit review-section boundaries.

**Tech Stack:** TypeScript, Bun tests, Node CLI.

**Spec:** `docs/superpowers/specs/2026-11-30-criteria-list-boundary-design.md`

## Global Constraints

- External ledgers stay read-only; existing close explicit overrides retain semantics.
- Never weaken an existing W268; avoid flagging examples inside hidden content.

## Review Focus

- An HTML pseudo-label may truncate the old read view before a visible list.
- A visible list item may precede an HTML comment on the same line.
- An indented `非目标` is not the same boundary as a top-level one.
- A sentence may follow ordinary prose instead of touching canonical criteria.
- A list-looking thematic break or code example is not a list.

### Task 1: Guard criteria list boundaries

**Files:** Modify `src/ledger-edit.ts`; test `src/sentence-label-guard.test.ts` and relevant criteria boundary tests; update `docs/spec.md` and `skills/issuemd/SKILL.md`.

**Interfaces:** `criteriaBoundaryHints(lines, offset, fenced, visibility, blocks)` retains its existing signature and W268 diagnostics.

- [ ] Add real CLI tests for ordered-to-unordered, unordered-to-ordered, numbering reset, standalone punctuated sentence and sentence after prose: assert W268 with ID/absolute line, strict exit 3, close and dry-run exit 2 and unchanged bytes. Verify both default close and `--criteria-from-body`.
- [ ] Add focused tests for fenced/raw HTML/comment pseudo-list, comment after visible item, HTML pseudo-label followed by visible list, thematic break, four-space code, nested list, review boundaries and indented versus top-level `非目标`. Include `--keep-body` and explicit reviewed criteria paths.
- [ ] Run `bun test src/sentence-label-guard.test.ts` and confirm new real-loss cases fail against the original implementation.
- [ ] Extend only the diagnostic scanner: preserve old W268 results, detect an omitted visible list after a sentence-shaped boundary even when markers change, and honor the boundaries/masks in the spec. Keep `show`/criteria extraction unchanged.
- [ ] Run `bun test src/sentence-label-guard.test.ts src/criteria-boundaries.test.ts src/criteria-termination.test.ts`; then `npm run typecheck` and `npm test`.
- [ ] Update the documentation, review the final diff independently, fix confirmed data-loss regressions with RED/GREEN tests, and run the full suite before integration.

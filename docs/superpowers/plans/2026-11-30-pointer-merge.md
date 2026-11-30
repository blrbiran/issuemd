# Pointer Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Fix multiline criteria pointers while preserving all meaningful source text during `sync --merge-nearby`.

**Architecture:** Keep existing W264 classification; make deletion stricter using the original supplement lines before each removal. Reuse existing label blocks and merge pipeline, preserving per-issue atomic skipping.

**Tech Stack:** TypeScript, Bun tests, Node CLI.

**Spec:** `docs/superpowers/specs/2026-11-30-pointer-merge-design.md`

## Global Constraints

- External ledgers remain read-only. Preserve existing stdout and exit-code conventions.
- W264 classification remains unchanged; all changes must be tested before merging.

## Review Focus

- A comma-prefixed condition is never dropped.
- Comments or fences in a duplicate or merged block survive unchanged.
- A pointer label containing `#N` retains its reference.
- Multiple blocks in one issue fail together; other issues still proceed.
- Dry-run and real apply identify identical changed or skipped blocks.

### Task 1: Preserve source when merging criteria

**Files:** Modify `src/ledger-edit.ts`; test `src/merge-nearby.test.ts`; update `docs/spec.md` and `skills/issuemd/SKILL.md` for conservative skips.

**Interfaces:** `mergeNearbyCriteria(body: string[], offset?: number)` keeps its existing return type and interface.

- [ ] Add regression tests using `withBody` and `state`: inline, next-line and blank-separated `**判据（不变）**` with `同上。` are removed with identical canonical criteria; dry-run leaves bytes unchanged.
- [ ] Add tests requiring unchanged file and a skipped diagnostic for `必须离线通过，判据不变。`, `同上，但需离线。`, `判据（同 #2）`, and duplicate or new list blocks containing HTML comments or fences. Include a second safe issue to confirm issue-level isolation.
- [ ] Add a test for the existing `第三轮复测，判据不变。` pointer and for a deceptive `第三轮复测必须离线通过，判据不变。` prefix; allow only the former.
- [ ] Run `bun test src/merge-nearby.test.ts` and confirm new behavior tests fail against the original code.
- [ ] Implement strict pointer source classification and raw deletion guards for pointer, duplicate and merged blocks. Accept a no-change statement alone or a prefix matching `第[一二三四五六七八九十百0-9]+轮(?:复测|重测|复核)` followed by a Chinese or ASCII comma; skip other prefixes. Reject comments, fences, or any line that cannot be shown retained in additions before deleting a block. Report the unsafe label and line.
- [ ] Run `bun test src/merge-nearby.test.ts src/criteria-pointers.test.ts` and verify all pass; run `npm run typecheck` and `npm test`.
- [ ] Update documentation with the conservative skip rules. Obtain independent code review and address confirmed findings before integration.

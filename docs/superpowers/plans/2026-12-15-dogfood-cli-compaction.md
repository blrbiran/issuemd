# Dogfooding CLI and compaction fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete #347/#364/#369/#355/#358 with typed CLI receipts, explicit single-line title validation, status-safe close-note compaction, and truthful final-pointer coordinates.

**Architecture:** Reuse `CliResult.meta` and the existing JSON envelope to project domain facts. Keep title validation in the shared new/rename adapter. Keep close-note scope/status proof in `planCloseNoteArchive` and use a whole-ledger v2 plan for zero retention. Derive pointer receipts from the final candidate, not planner run ordinals.

**Tech Stack:** TypeScript, Bun test, existing CLI JSON envelope and write executor.

**Spec:** `docs/superpowers/specs/2026-12-14-dogfood-cli-and-compaction-design.md` (independently reviewed).

## Global Constraints

- Do not edit the tester ledger.
- Preserve current text output and exit codes except new explicit stale `--if-plan` use for zero-retention compact plans.
- Preserve existing r1/r2/r3 semantics for operations without `keep-latest=0`.
- Never claim a JSON line number unless its source coordinate is known.
- Do not physically delete archive frames or renumber historical pointer labels.

## Review Focus

- `/dev/fd`, FIFO, stdin and no-change previews must not imply replayability; test in Task 1.
- Duplicate input labels may be reordered or synthesized by normalization; omit unprovable source lines; test in Task 1.
- Open, reopened, custom-status and range-row close-note owners must not be treated as currently closed; test in Task 3.
- A zero-frame or mixed compact preview must not apply under v3 or move a newly eligible ID; test in Task 3.
- A reused/merged pointer label may differ from the planner's proposed `k`; assert final candidate marker coordinates in Task 4.

---

### Task 1: Structured one-shot and duplicate-label results

**Files:**
- Modify: `src/cli-preview.ts`
- Modify: `src/write/append-edit.ts`
- Modify: `src/write/planners/body.ts`
- Modify: `src/write/text.ts`
- Modify: `src/cli-envelope.ts`
- Test: `tests/write/replayable-input.test.ts`
- Create: `tests/write/append-duplicate-json.test.ts`

**Interfaces:**
- Produces one-shot JSON `unreplayable: {sources: {flag: string; path: string}[]; recovery: "replace-with-regular-files" | "re-preview"}`.
- Produces append conflict JSON `conflict: {kind: "duplicate-label"; label: string; existingLedgerLines?: number[]; incomingInputLines?: number[]}`.

- [ ] Add tests for fd/FIFO, stdin, regular-file and plan-gated one-shot results. Assert replayable stdin still has `nextCommand`; one-shot has the recovery enum and preserves text/exit behavior.
- [ ] Add duplicate-label tests for input self-duplicates, an incoming duplicate inserted before an existing label, and normalized/synthetic input heads. Assert source-specific coordinates only when they can be proven.
- [ ] Run the focused tests and confirm the new JSON assertions fail.
- [ ] Refactor `appendedDuplicate` to return a typed fact and preserve input-origin coordinates through body normalization; project failure `conflict` explicitly from `jsonWriteResult`.
- [ ] Run `bun test tests/write/replayable-input.test.ts tests/write/append-duplicate-json.test.ts` and inspect exact text output plus JSON.
- [ ] Commit this task's files.

### Task 2: Reject multiline titles before normalization

**Files:**
- Modify: `src/commands/issue-edit.ts`
- Test: `tests/write/title-input.test.ts`

**Interfaces:**
- A shared raw-title validator used by both `cmdNew` and `cmdRename`; rejects CR/LF with exit 2 before trimming, while preserving current single-line normalization.

- [ ] Add tests for CR, LF, CRLF, newline-only, leading/trailing newline and valid single-line titles (`a b`, Chinese, `|`, `C#`). Assert refusal leaves bytes unchanged.
- [ ] Run the focused test and confirm multiline inputs currently change silently.
- [ ] Add the shared validation before empty-after-trim and whitespace folding in both entry points.
- [ ] Run `bun test tests/write/title-input.test.ts` and the existing new/rename tests.
- [ ] Commit this task's files.

### Task 3: Status-safe close-note `keep-latest=0`

**Files:**
- Modify: `src/commands/close.ts`
- Modify: `src/commands/maintenance.ts`
- Modify: `src/compact-workflow.ts`
- Modify: `src/write/planners/compact.ts`
- Modify: `src/compaction.ts`
- Test: `tests/archive/close-note-archive.test.ts`
- Test: `tests/compact/compact-intent-contract.test.ts`
- Create: `tests/compact/close-note-zero.test.ts`

**Interfaces:**
- Extend `planCloseNoteArchive(ledger, ids, keepLatest, date, verb)` to accept an explicit selected-owner set and a status resolver from the full parsed ledger; ambiguous owner/status never moves at zero.
- For zero mode, `compact` accepts/signs only a matching v2 whole-ledger token; v1/v3 tokens are stale with `reason: "plan-changed"`.

- [ ] Add failing tests for single open/reopened refusal; batch skips of open/reopened owners; custom closed status; range owner; v3-token rejection including zero-frame preview; new eligible ID after preview; stale precedence before candidate refusal; and mixed-mode atomicity.
- [ ] Run the focused tests and confirm the failures.
- [ ] Resolve each note ID to one current row using the complete ledger/status vocabulary. Single open/reopened zero returns exit 2; batch zero selects only unique current closed rows with inline notes and reports the others as skipped.
- [ ] Make the zero-mode v2 effect bind the complete current owner scope, options and manifest before candidate refusal; issue and accept only this version, including no-frame previews. Do not alter positive keep counts or ordinary compact token paths.
- [ ] Group note and pointer inventory by owner once; preserve `ID.N`, supersedes and byte-conservation proofs. Recheck source/archive dependencies under the existing write lock.
- [ ] Run `bun test tests/archive/close-note-archive.test.ts tests/compact/compact-intent-contract.test.ts tests/compact/close-note-zero.test.ts tests/close/close-note-open.test.ts`.
- [ ] Commit this task's files.

### Task 4: Report final evidence-pointer locations

**Files:**
- Modify: `src/write/planners/body.ts`
- Modify: `src/write/planners/compact.ts`
- Modify: `src/compaction.ts`
- Modify: `src/ledger.ts`
- Test: `tests/compact/evidence-plan.test.ts`
- Test: `tests/compact/frame-reuse.test.ts`
- Test: `tests/archive/section-archive.test.ts`

**Interfaces:**
- Additive successful JSON field `pointers: {id: string; k: number; line: number; key: string; sha16: string}[]`; `line` is the 1-based marker line in the final candidate. Include newly added markers only; when an existing visible label is rewritten, report the `k` actually attached to each new marker.

- [ ] Add tests for a new run, reuse/split, merge under an existing label, and insertion between older pointers. Assert `candidateLines[line - 1]` is the marker with the reported key/hash and `k` is read from its owning label.
- [ ] Run focused tests and confirm preview JSON has no such final-position receipt.
- [ ] Build the receipt from the final candidate's live evidence markers and labels; preserve existing `items[].runs`, `archive.frames`, numbering and text receipts.
- [ ] Run `bun test tests/compact/evidence-plan.test.ts tests/compact/frame-reuse.test.ts tests/archive/section-archive.test.ts`.
- [ ] Commit this task's files.

---

### Final verification

- [ ] Run `npm run typecheck`.
- [ ] Run the complete frozen suite and golden replay at the commit boundary; retain all fixtures, corpus cases and retirement records.
- [ ] Run the changed tests on the Windows policy simulation and verify native Windows in CI after push.
- [ ] Build the package and verify the CLI JSON examples from the spec.

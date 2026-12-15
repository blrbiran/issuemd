# CLI input and help Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix CLI inputs that silently lose parts or alter their representation, make reviewed operations discoverable, and differentiate retired from known-unused IDs.

**Architecture:** Validate common input-source choices before dispatch, then normalize explicitly typed domain inputs at their seams. Existing planners, write gate, checked stamp and archive interpretations remain authoritative.

**Tech Stack:** TypeScript, Bun, Node CLI, existing frozen golden corpus.

**Spec:** `docs/superpowers/specs/2026-12-15-cli-input-and-help-contract-design.md`.

## Global Constraints

No breaking legacy plain-input token changes, no silent migration of historic bytes, no real dogfood writes, no new package exports, no generic parser engine. Validate the actual serialized content where changed, and every intentional golden difference.

## Review Focus

- A second dash cannot trigger even an input read. An explicit blank note can never be an absent note.
- A legacy S-I for prefixed item text must not apply the changed interpretation.
- Copied stamp cannot import a number or continue on an unverifiable archive.
- `sync --skipped` cannot clear an unknowable history or cite-bearing archive gap without proof and explicit acknowledgement.
- App help covers flags without incorrectly promising all combinations or moving the replay instruction into stdout.

### Task 1: Unambiguous write inputs and criteria items

**Files:** `src/cli.ts`, `src/commands/criteria.ts`, `src/commands/criteria-item-input.ts`, `src/ledger-edit.ts` or shared criterion grammar, `tests/write/cli-write-inputs.test.ts`, `tests/check/criteria-item-edit.test.ts`.

**Interfaces:** `inputStdinConflicts(values)` over existing `INPUT_FLAGS`; `criteriaItemInput` successful descriptor carries mutation plus whether the input was reinterpreted; retain planner types.

- [ ] RED for open stdin, both flags/verbs/order, no next and no write; single stdin + file round-trip and stale input; blank mixed note; prefixed add/set produces literal plain item and refuses ambiguous double prefix; old operation digest manually reconstructed with baseline `operationDigest` before change yields exit 4.
- [ ] Run `bun test tests/write/cli-write-inputs.test.ts tests/check/criteria-item-edit.test.ts`; expect old bug assertions to fail.
- [ ] Validate repeated dash before acquiring a stream; forbid blank explicitly supplied note after the existing reviewed input digest check. Share narrow list marker grammar with existing physical single item, and domain-separate the changed operation digest only when that normalization applies. Preserve raw input separation and note parsing.
- [ ] Rebuild test build and rerun tests plus `tests/write/input-snapshot.test.ts` and `tests/write/preview-operation.test.ts`; verify green.

### Task 2: Self-contained review drafting

**Files:** `src/write/review-note.ts`, `src/write/planners/criteria.ts`, `src/write/snapshot.ts`, `src/stamp-advice.ts`, `src/commands/criteria.ts`, `tests/close/narrow-review-input.test.ts`.

**Interfaces:** `reviewNoteInput(lines, reviewOnly)` produces normalized content lines, optional author label and `copiedStamp`; existing `stampSequenceLookup` can take a strict check for a copied stamp; no public stamp helper changes.

- [ ] RED for author topic, duplicate canonical copy, pasted old seq reset, criteria/state/neighbors exact, missing or unavailable relevant archive refuses pasted stamp, plain notes retain normal numbering, invalid comment and second heading refused.
- [ ] Run new tests and see failures on baseline. Reuse existing tail grammar, strip only a stamp anchored to a supported author review head. Keep positional output choice unchanged for other usages. Refuse where the next stamp cannot be proved; ensure the actual candidate contains the new stamp and correct content before replacing.
- [ ] Run new tests plus `tests/compact/review-heads.test.ts`, `tests/close/review-fixes.test.ts`, typecheck.

### Task 3: Usage, machine guidance and known-unused gaps

**Files:** `src/cli-help.ts`, `src/cli-shared.ts`, `src/commands/sync.ts`, `src/write/planners/sync.ts`, `src/write/planners/issue.ts`, `tests/check/missing-ids.test.ts`, `tests/cli/help-contract.test.ts`, and skill/docs.

- [ ] RED for missing `new`/`list`/`close` usage by mode, all allowed flags represented, same string/dedicated streams, optional report truthfulness; selected W282 preview/apply/reclaim, nonselected gap, W271, archive-only reservations/changed read set, gap unknown indication in preview, suffix/retired refusal.
- [ ] Run RED for help and skip mode. Reuse syntax and remove singleton help override; use one reviewed `sync --skipped --ids` planner bound to archive and literal selection, returning `knownGaps { ids, before, after }`; require archive reservation evidence before marking and safe reclaim. Preserve existing `sync --expunged` actions. Reference the precise input, stream and gap semantics in docs.
- [ ] Build, run focused and forced suite, authenticate golden per case (only allowed diagnostic/help changes, no unintended files/exit changes), then typecheck, Windows-policy, and review. Commit verified scope.

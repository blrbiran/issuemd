# Reviewed same-issue appends Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let two previews append independent top-level review blocks to the same issue without re-previewing, while refusing same-round, structurally ambiguous or over-limit merges.

**Architecture:** Add an r3 content-based append witness beside existing r1/r2. It binds an exact body prefix and logical append, then validates/rebases safe, top-level, blank-separated stamped suffix units. It reuses the current body planner, gate, archive reader and atomic source CAS; no generic PlanDTO or token consumption record is introduced.

**Tech Stack:** TypeScript, Bun test, existing `localAppendEffect`, write executor and round stamp/order parsers.

**Spec:** `docs/superpowers/specs/2026-12-14-reviewed-same-issue-append-design.md` (independently reviewed).

## Global Constraints

- Preserve all r1/r2 behavior and token parsing; r3 is additive.
- Content shape proves eligibility, not which process wrote a suffix; exact restored state may make a token usable again.
- Every r3 block starts with a column-one bold label paragraph and is blank-line separated.
- Same explicit logical round/date, prefix drift, W201 overflow, ordinal exhaustion or relevant archive drift returns exit 4 with no write.
- No journal, sidecar, token-consumption database or universal write-plan format.

## Review Focus

- Two previews must succeed in both application orders only when labels/round identities are independent; test Task 1.
- A list-ending suffix plus an indented bold label must not pass r3 or become nested Markdown; test Task 1.
- Existing stamps are preservable by body normalization, so witness validation must prove the whole suffix structure, not stamp presence alone; test Task 2.
- Combined body size and sequence ceilings are evaluated after rebase; test Task 3.
- Unrelated archive changes must not be confused with target issue archive facts; test Task 3.

---

### Task 1: Reproduce commutable and conflicting reviews

**Files:**
- Test: `tests/write/reviewed-local-append.test.ts`
- Test: `tests/compact/append-stamped.test.ts`

**Interfaces:**
- No production changes. Pin two eligible previews, the safe suffix grammar and explicit conflicts.

- [ ] Add paired-preview tests for two distinct top-level labels in the same issue, applied in both orders. Assert both logical blocks survive, generated stamps are unique and reflect actual commit order, and unrelated bytes remain exact.
- [ ] Add the list-ending/indented-bold-label counterexample in both orders; it must never receive r3.
- [ ] Add failures for same explicit round/date under distinct labels, same-label auto-relabel, replay, close/reopen with changed bytes, combined W201 overflow, sequence exhaustion, relevant archive drift and unsafe syntax.
- [ ] Run `bun test tests/write/reviewed-local-append.test.ts tests/compact/append-stamped.test.ts` and confirm new assertions fail.
- [ ] Commit RED tests as a focused checkpoint.

### Task 2: Encode and validate an r3 local effect

**Files:**
- Modify: `src/write/local-append-effect.ts`
- Modify: `src/preview-operation.ts`
- Modify: `src/cli-preview.ts`
- Modify: `src/cli-commit.ts`
- Modify: `src/write/reviewed-ledger.ts`
- Modify: `src/write/types.ts`
- Test: `tests/write/reviewed-local-append.test.ts`

**Interfaces:**
- Extend local effect versions with `r3`; payload carries owner ID/row, baseline body prefix byte length + SHA-256, exact seam, logical label/order identity, incoming input digest, command options, format, and target-specific archive state/facts.
- Keep r2 exact/local comparison unchanged. `r3` is selected only when its dependency set is provable; otherwise emit r2.

- [ ] Add codec tests for canonical r3 payload, corruption, replay and old r1/r2 acceptance.
- [ ] Implement the prefix/suffix witness parser using current visibility, label and round-order parsers. Require top-level column-one label and blank-line separation for every suffix unit.
- [ ] Bind relevant target-specific archive facts (or explicit unread/absent state); do not hash unrelated issue frames into the semantic effect.
- [ ] Run focused codec and planner tests; verify legacy token corpus expectations are unchanged.
- [ ] Commit the token/witness stage.

### Task 3: Rebase and commit against current ledger bytes

**Files:**
- Modify: `src/write/planners/body.ts`
- Modify: `src/write/append-edit.ts`
- Modify: `src/write/executor.ts`
- Modify: `src/write/local-append-effect.ts`
- Test: `tests/write/reviewed-local-append.test.ts`

**Interfaces:**
- `rebaseLocalAppend(source, witness, currentBody, input) -> RebasedAppend | EffectRefusal` validates the witnessed prefix, parses complete suffix units, verifies logical conflict keys and normal write gates, and returns candidate lines plus actual stamp assignment.

- [ ] Rebuild the original body prefix from the current serialized body using the witness's byte length and digest; refuse if absent or ambiguous.
- [ ] Parse all intervening suffix units and the pending insertion; require distinct logical identities and preserve existing bytes/order.
- [ ] Allocate the next stamp from current validated body/archive facts; report the actual sequence. Refuse overflow and post-rebase size/gate failures with exit 4.
- [ ] Use the current whole-ledger lock/CAS for commit. Run expensive dependency verification before final source CAS and preserve final read-set checks. Retry only proven pre-publication source CAS races with no active archive witness, at most three attempts.
- [ ] Run focused tests in both operation orders and each conflict case; compare ledger/archive bytes after refusals.
- [ ] Commit the rebase stage.

### Task 4: Documentation and verification

**Files:**
- Modify: `skills/issuemd/references/writing.md`
- Modify: `docs/spec.md`
- Test: `tests/tools/skill-consistency.test.ts`

- [ ] Document when r3 is eligible, that it is content-based, what a managed sequence means, and why other appends still produce r2.
- [ ] Run typecheck, focused tests, full frozen suite, golden verification and build at the commit boundary; compare parse count, lock time and token size to r2.
- [ ] Commit documentation and verified output changes.

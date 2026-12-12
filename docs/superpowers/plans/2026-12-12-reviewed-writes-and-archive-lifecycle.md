# 受审写入与历史出口实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkboxes.

**Goal:** Refuse unreviewed file inputs, describe candidates accurately, edit criteria items without rewriting their neighbors, and make export verification agree with export writing.

**Architecture:** Extend the existing read-set guard, planner, and executor. Keep existing receipt rendering and archive publication; do not introduce a second commit pipeline. Archive reclamation is not part of these implementation slices.

**Tech Stack:** TypeScript, Node, Bun, frozen CLI corpus.

**Spec:** [受审写入、判据条目与归档生命周期](../specs/2026-12-12-reviewed-writes-and-archive-lifecycle.md), including the independent review disposition.

## Global constraints

- Keep ordinary direct writes and valid reviewed plan paths. No journal, new dependency, or generic serialized plan.
- Preserve user bytes outside the selected edit. Use isolated fixtures for all writes and failures.
- Preserve Windows policy, existing unrelated output and write-gate behavior. For intended changes compare frozen expectations against the old build before recording the new expectation.

## Review focus

- Missing or changed input under a bare S must fail before attempting the input read; no-op content CAS without a source file still works.
- An actionable preview names the operation without saying the files have already changed; actual apply wording remains unchanged.
- A byte improvement must not increase a line overage; moving a short block may increase both costs.
- Removing or replacing one numbered item must preserve neighbor bytes and use JSON item position even after a numbering gap.
- A real singleton range written by expunge is searchable and counted, with its original row bytes.

## Task 1: Input guard, preview text, and help

- [ ] Pin `tests/write/input-snapshot.test.ts`: bare snapshot with changed or missing body input → exit 4 before input read; old full token after byte change → exit 4 `inputs-changed`; fresh full token succeeds; direct append unchanged. Pin corresponding criteria/note and batch read-set entry behavior. Add refusal for ordinary `body --if-plan`.
- [ ] Pin `tests/write/preview-envelope.test.ts`: text and JSON for `prune`, `prune --to-archive`, `rename`, closed-row criteria correction report the proposed change; actual apply receipt still reports the completed action.
- [ ] Run those focused cases on the old code and confirm the expected red results.
- [ ] In `src/cli-preview.ts` put the early full-token check alongside `checkPreviewInputs`. Share it with batch-note input capture in `src/commands/close.ts`. Keep old-token and full-token byte checks. Add the ordinary body guard in `src/commands/body.ts`.
- [ ] Use planner phase information for the identified action reports in `src/write/planners/{maintenance,issue,close}.ts`; no downstream regex rewriting. Update `src/cli-help.ts`, spec and skill references.
- [ ] Run input, receipt, close, frozen executor and architecture gates. Record intended golden differences and commit the stage once verified.

## Task 2: Budget advice and local criteria edits

- [ ] In `tests/compact/budget.test.ts` change the short-block regression to require trim advice and no archive command. Add a candidate with strictly improved overage but still over budget, and a two-dimensional conflict. Keep existing probe-count tests.
- [ ] In `src/body-advice.ts` compare `(byteOver, lineOver)` before and after the same gated candidate, using effective limits. Preserve exact safe advice when it clears the limit. Add remaining overage and trim recipe if it helps but does not clear both limits. Never recommend an unhelpful archival plan.
- [ ] Add `tests/check/criteria-item-edit.test.ts`: prove `--add-item TEXT`, `--set-item N --item-text TEXT`, `--remove-item N`. Verify pre/post JSON item arrays, unrelated raw lines, last-item label, duplicate text, numbering gaps, ambiguous boundaries, stale token and zero-write refusal.
- [ ] In `src/ledger-edit.ts` share a unique criteria target resolver with the existing replacement and add a pure `editOpenCriteriaItem(body, mutation, offset)`. Return candidate text and one `{index, before?, after?}` fact. In `src/commands/criteria.ts`, parse item options separately from replacement, requiring preview or full S-I. In `src/write/planners/criteria.ts` keep one owner/planner/executor path; derive `criteriaItemChange` and the text report from that fact. Wire help and public types as needed.
- [ ] Run red→green focused tests, CRLF/BOM, read-back and structure gates. Record intended golden differences and commit.

## Task 3: Prove export and repair boundaries

- [ ] Add a CLI fixture in `tests/archive/expunge-to.test.ts`: expunge `1-1` then `check --json` counts one closed row in verified target and `find --include-expunged` matches its unedited row. Reject a genuine range as one issue. Prove each refusal before changing code.
- [ ] Reuse the numeric singleton `parseIds` result for reader row attribution and bounded row count in `src/expunge-to.ts` while preserving the raw line. Verify the ordinary target and cross-platform expectations.
- [ ] Before enabling self-contained export or W289 repair, verify the stronger per-ID manifest, pointer reachability, chronological failure states and equality conditions in the spec with fixtures. If those gates cannot be met here, record the specific unimplemented constraints and leave historical data untouched. No archive-v1 frame reclamation in this stage.
- [ ] Verify and commit any supported export improvement and its tests.

## Integration

- [ ] Compare changed outputs on both replay platforms against the verified old `dist`. Audit IDs, exit codes, candidate and sidecar effects; only update explicitly covered golden expectations. Do not retire tests as part of this change.
- [ ] Run `npm run typecheck`, `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test` and `npm run golden` serially. Run the Windows-policy focused set. Request independent code review and incorporate verified findings before final integration.
- [ ] Fast-forward local `main` or resolve real merge conflicts without discarding work. Rebuild `dist`, do a CLI smoke check, update handoff and check the actual remote CI. Push only under the user's one-round authorization. Keep the executive handoff summary in chat only.

# Reviewed Inputs and Review Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make review previews and issue review operations actionable without weakening writes or adding another test runner.

**Architecture:** Capture input replayability with the input bytes; keep token logic unchanged. Extend the existing narrow and relabel planners and derive diagnostics from shared criteria facts. The Bun probe runs before the development build.

**Tech Stack:** TypeScript, Node.js 20+, Bun, two-platform frozen corpus.

**Spec:** [Reviewed inputs and review notes](../specs/2026-12-14-review-loop-and-replayable-inputs-design.md).

## Global Constraints

Preserve archive and token layouts, legacy statuses, frozen cases and retirement entries. Real feedback ledgers are read-only. Run full checks only at integration boundary. Push only after local fast-forward and verification under this session's authorization.

## Review Focus

Process-local alias wrapping a regular descriptor, close's path-bound plan alternative, second note under a review with no canonical, inline-listed/covered supplement, absent or broken Bun before building.

### Task 1: One-shot direct input previews

- [ ] In `tests/write/next-command.test.ts` or `tests/write/replayable-input.test.ts`, run a real child CLI with `/dev/fd/3` (backed by an open regular file), assert successful preview lacks `next:` and JSON `nextCommand`, holds an S-I, refuses different bytes, and applies identical bytes provided via a regular file. Add stdin, regular symlink and close path-bound-plan cases. Run it against the old build; expect a printed fd next command.
- [ ] In `src/cli-preview.ts`, use the opened input for type evidence on a preview and record an optional `oneShot` on direct `InputRead`. `withNextCommand` suppresses replay only for captured one-shot inputs and emits same-bytes S-I or fresh-preview guidance. Preserve read error versus digest mismatch. Update README, `skills/issuemd/SKILL.md` and concurrency reference.
- [ ] Run focused next-command and reviewed-effect tests; stage explicit paths.

### Task 2: Review note without criteria replacement

- [ ] In `tests/close/narrow-note-only.test.ts` assert two previews/applies each insert one review with an independent sequence, original canonical lines/items and status unchanged, including issues with no canonical. Assert blank note, status-only/with-status and protected authored label refuse. Update single and batch close hint tests to invoke the new preview. See RED first.
- [ ] Change `src/commands/criteria.ts`, `src/write/planners/criteria.ts`, `src/write/planners/close.ts`, and command help. Keep the old replacement branch, share its note placement and stamping, check raw canonical projection for the note-only branch, use existing reviewed ledger policy for that branch, and point both close hints at a runnable `narrow` preview. Update the skill and writing reference.
- [ ] Run `bun test tests/close tests/compact/stamp-writes.test.ts` or a focused subset before the final full suite; stage explicit paths.

### Task 3: Prose-supplement relabel and merge receipts

- [ ] In `tests/check/criteria-prose-repair.test.ts` exercise W264's preview suggestion, then apply, asserting canonical source bytes, parsed items and rest of body are unaffected. Exercise mixed apply/skips, inline lists, pointer labels, unsafe replacement labels, and kept-body close/reopen. See RED first.
- [ ] Share prose-candidate facts in `src/ledger-edit.ts` and use them from `src/ledger-check.ts`, `src/write/text.ts`, and `src/write/planners/body.ts`. Compare pre/post label blocks (line, payload and scope) and require a full reviewed token on demotion only. In `src/write/planners/sync.ts` attach structured optional `skipped` rows even on no-op. Preserve merge mutation rules. Update W264 and writing references and `docs/spec.md` for changed CLI behavior.
- [ ] Run affected check/body/close tests; stage explicit paths.

### Task 4: Fail before a missing Bun can trigger a build

- [ ] In `tests/tools/test-runner.test.ts`, exercise `npm run pretest` with a PATH that lacks Bun: expected useful stderr and nonzero status. Exercise a broken and a valid Bun on controlled paths. See RED first.
- [ ] Add `scripts/check-test-runner.mjs`, `package.json` `pretest`, README Development and CONTRIBUTING; keep the existing test script exactly as-is.
- [ ] Run watcher-free focused tool tests and check the homepage/README demo.

### Integration

- [ ] Review implementation independently; fix and add regressions for confirmed findings. Run TypeScript, frozen full suite, build and golden in series on the final tree. For intentional corpus differences, verify against the previous build, classify by ID across both platforms, and prove exits/files unchanged except named intentional changes. Keep all corpus and inventory entries.
- [ ] Update the main handoff without a fixed HEAD. Show diff, commit explicit paths, fast-forward main, rebuild actual CLI, verify and push once, then query Linux and native Windows CI by the pushed SHA. Report any unverified step instead of claiming it passed.

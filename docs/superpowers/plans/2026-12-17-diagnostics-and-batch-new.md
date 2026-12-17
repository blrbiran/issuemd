# Diagnostic facts and atomic intake implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the observed repair workflow executable and faithful, and let the CLI file a reviewed batch of new issues atomically.

**Architecture:** Keep diagnostic facts separate from their CLI projections and archive scope; derive advice from verified domain facts. An automatic allocator is shared with single new, while the manifest planner captures stable inputs, walks their logical prefixes, and gates one candidate.

**Tech Stack:** TypeScript, Node.js CLI, Bun tests, existing golden replay.

**Spec:** [Independent design](../specs/2026-12-17-diagnostics-and-batch-new-design.md)

## Global Constraints

- Never modify tester ledgers or enable a new archive format.
- Preserve existing write safety, legacy read support, single CLI behavior and the public package API. Keep migrations of output oracles reviewable, without erasing tests or live/retired cases.
- No external runtime dependency, generic v4 token, automatic archive migration, push-time CI wait, or npm release.

## Review Focus

- A companion holds a table citation or close-note owner that is missing in the main bytes (task 1).
- W250 names a preserve-history preview even when ordinary deletion is refused; names a known platform blocker (task 2).
- Existing canonical spelling disagrees with the configured starter profile; English aliases must create English when there is none (task 2).
- Within-batch a cited range skips an ID without advancing the current item's ceiling; later citation of an earlier item is allowed, own table citation is not (task 3).
- A previous body or the insertion context can flow Markdown into the next body, and an input or archive can change after preview without source bytes changing (task 3).

### Task 1: Diagnostic schema and W282 scope

**Files:** `src/cli-format.ts`, `src/commands/read.ts`, `src/ledger.ts`, `src/ledger-check.ts`, `tests/read/diagnostic-facts.test.ts`, diagnostic documentation.

- [ ] Test `check`'s aliases and `list`/`counts`/`show`/`find` JSON retain the W271 code-point `column` and full W282 `missingIds`; show a fixture with `[3,4,5]`. Cover named companion versus ledger-only inputs, an archive-only note and large sparse output directing to the canonical JSON field. Verify expected red with `bun test tests/read/diagnostic-facts.test.ts`.
- [ ] Use a single explicit projection and warning advisory policy, preserving well-formed known fields. Classify W282 by the actual inspection, never imply historical proof; emit short complete `formatIdRanges` output, bounded fallback to named `check --json`. Account for known companion owners, without an archive read in cheap read commands or weakening skip/retirement gates.
- [ ] Run focused read/check/retirement tests. Update the W282 and diagnostics contracts.

### Task 2: Safe guidance, criteria vocab and recovery

**Files:** `src/ledger-check.ts`, `src/ledger-edit.ts`, `src/criteria-repair.ts`, `src/cli-format.ts`, `src/cli-text.ts` or a small advice module, `src/write/planners/{close,maintenance,sync}.ts`, `src/write/text.ts`, targeted tests and skill docs.

- [ ] Red tests: a kept body containing a moved marker gives an executable preserve-history preview with a quoted file path; ordinary dry-run still refuses and neither file changes. A simulated unsupported platform receives an explanation. English W281/W290 and nearby repair use `Acceptance criteria`; alias repair without a canonical writes `Acceptance criteria`, existing opposite-profile spelling remains intact, mixed labels do not merge. Test by running commands against isolated templates.
- [ ] Share the `prune` preview or blocker selector among W250/W272 and corresponding write reports; use one named-file POSIX quoting helper in affected hints. Do not re-read the archive for per-issue reporting. Preserve old pointer bytes. Thread vocabulary into the criteria reporters and real alias repair; keep authorization and boundary checks in their owning planner.
- [ ] Run focused archive and criteria tests. Clarify plain-text recovery vs managed history, W274's reviewed command, ownership/backup requirements and stable placeholder convention. Update specs/Skill for the changed behavior only.

### Task 3: Automatic batch issue intake

**Files:** `src/commands/issue-edit.ts`, `src/cli-help.ts`, `src/body-manifest.ts` or new intake capture module, `src/write/{snapshot,types}.ts` if required, `src/write/planners/issue.ts` plus dedicated allocation/intake helpers, `tests/write/new-manifest.test.ts`. Docs can be integrated centrally.

- [ ] In `new-manifest.test.ts`, first prove absence with a 5-item reviewed apply. Add red cases for `[1,3]` with a prior table range and bare `#3`, the explicit reference forcing `[1,3]`, own cited-table collision, a hidden/unclosed Markdown boundary, a middle invalid/duplicate item, and stale input/companion. Include final source equality with sequential single writes for ordinary BOM/CRLF input and skipped markers. No real tester data.
- [ ] Share an automatic allocation step with single `new`. Index baseline references by ID before ceiling filtering and evaluate each logical item's fixed ceiling; add per-item standalone body facts after assigning its ID. Keep explicit single-ID recovery separate. Enforce reviewed manifest mode, item and byte bounds, exact input and companion witness, single candidate and ordinary write gate. On dry-run report ordered `ids` and applicable `nextCommand`; apply uses the same scope, strict 0/2/3/4 behaviors, all-or-nothing. Use appropriate before-replace verification instead of relying on a check before temporary-file preparation.
- [ ] Run typecheck and targeted tests. Measure 1, 5, and 100 items on identical generated input versus sequential single writes; observe startup, scans and I/O separately from wall clock and state measured limits.

### Task 4: Integrated verification and handoff

- [ ] Request independent code review, resolve material findings, and run full tests on a fresh isolated build, typecheck, platform probes and growth gate as appropriate. Verify default golden; if it differs, replay old and candidate for every reported case, audit intentional output changes, preserve case/input/file effects, install only backed-up expectations and metadata, verify default again.
- [ ] Path-scope commits so unrelated and concurrent changes cannot be staged. Preserve the preexisting handoff edits. Update handoff with current branch/verification and unresolved external prerequisites without hardcoding the moving HEAD. Fast-forward into `main` after gates, resolve conflicts safely, then push only under this round's authorization. Do not hard wait for CI. Provide Chinese tester feedback in paragraphs and separately a numbered, chat-only handoff of at most 10 lines.

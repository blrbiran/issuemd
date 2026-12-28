# Safe Section Ranges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make section writes honor the literal blocks they actually edit, and align the documented read contract with the CLI.

**Architecture:** Keep physical section selection and existing read compatibility. Source section writers use the existing document masks before loading archive data; restored bytes are checked against retained text and the selected physical section. Keep the existing archive/ledger input witness and write gates.

**Tech Stack:** TypeScript, Node 22+, Bun tests, checked-in golden CLI corpus.

**Spec:** [Safe section ranges](../specs/2026-12-29-round38-section-ranges-design.md).

## Global Constraints

Keep ledger/archive formats, tokens and heading model. Do not write tester ledgers, follow or recover their missing companions, tag or publish. Use fixtures, preview guarded writes, audit golden changes individually. No parallel full suite and golden replay.

## Review Focus

- A heading opens a comment on its own line; deletion can take it whole but moving content cannot strand the opener.
- A nested raw HTML mask has no entry in the normal hidden-heading diagnostic; deny the cut anyway.
- A source with a visible legacy pointer below a render-hidden heading is still readable and may be restored.
- A restored literal opener can hide retained prose or displace a neighboring heading even with correct frame bytes.
- A rejected move must not hash existing companion bytes; a successful old S-I remains valid when nothing changed.

### Task 1: Source cuts and archive preflight

**Files:** `src/drop.ts`, `src/compaction.ts`, `src/archive-edit-plans.ts`, `src/write/planners/close.ts`, `src/commands/close.ts`, `src/compact-workflow.ts`, `tests/archive/section.test.ts` or new `tests/archive/section-safety.test.ts`.

- [ ] Add tests for hidden `<pre>` at EOF and before another H3, line-start and title-line comments, nested raw HTML, same-name occurrence, entire contained block, no-op move, and old preview application. Assert exit 3 with no next command and no writes on invalid previews; preserve visible #2 occurrence. Observe both archive read-set digest and archive scans for an existing valid companion.
- [ ] Run `TZ=UTC bun test tests/archive/section-safety.test.ts` and confirm the previous preview leaks and/or reads the archive before refusal.
- [ ] Add `sectionStartProblem(ledger: Ledger, from: number): DropRefusal | undefined` on a one-based start line using the source masks. Call it for destructive source selection (not read or restore; actual moved payload after trim also checks its start). Keep existing end guarding and use cached masks instead of recomputing. Check that moved pointer blocks are visible in the parsed candidate before accepting the plan.
- [ ] Make `planSectionDrop` accept lazy reservation reads. Let `planSectionCandidate` take a lazy snapshot and invoke it only after source proof and no-op checks. Memoize `compact`'s snapshot per candidate run, and for single move defer `captureReadSet` at the planner's call before reading frames. Preserve `inputsRefusal`, S-I contents and lock-time equality; retain existing verification on successful/no-op apply as needed.
- [ ] Run the new, section, drop, compact, appendix-strays and compatibility suites.

### Task 2: Restore checks

**Files:** `src/compaction.ts`, `src/drop.ts`, and the section safety/compatibility tests.

- [ ] Add historical visible pointers under a hidden title, and self-built historic payloads with `<div>` before retained prose, an open `<pre>` at EOF, and a top-level heading that would displace a neighbor. Assert only the safe one restores; all remain readable via `read --archived`, and every unsafe write is byte-identical on disk. Verify normal multiple-pointer round trips.
- [ ] Run the targeted file and confirm policy differences. In `planSectionRestore` keep existing selection and identity checks. Use `swappedLines` to check old vs candidate masks on retained lines, preserve the selected section's physical following heading, and guard formerly safe tail closure. Do not choose a new scope when the source had a legitimate legacy pointer.
- [ ] Run `TZ=UTC bun test tests/archive/section* tests/archive/drop-section.test.ts tests/compact/compact-plan.test.ts` and `npm run typecheck`.

### Task 3: #528 and round gates

**Files:** `src/index.ts`, `api/issuemd.d.ts.snap`, `docs/spec.md`, `docs/architecture.md`, `skills/issuemd/references/{reading,compaction}.md`, `CHANGELOG.md`, `docs/handoff/{handoff,history}.md`.

- [ ] Remove the empty-list example from `QueryResult`; keep `ListJson` and runtime tests. Align `--body-only`, missing/damaged companion and unknown-record descriptions. Update the active spec and skill references without copying warning strings unnecessarily.
- [ ] Build `.dist-test`, regenerate by `ISSUEMD_UPDATE_API_SNAPSHOT=1 bun test tests/cli/bin.test.ts -t 'the package resolves as a library entry'`, then run unmodified declaration, API and skill tests. Repeat the manual-reference scenarios against the revised docs.
- [ ] Get independent implementation review. Run affected tests and typecheck, then full, simulated Windows and golden sequentially. If verify reports differences, audit against `.dist-round38-base`, record approved IDs only and verify again. Capture timing growth in CI if local load makes it unreliable.
- [ ] Record outcomes and limitations, commit in reviewed portions, fast-forward into `main`, build and verify installed CLI. Push only the completed round, per the user's explicit authorization; record any denial without retry. Verify `test`, `windows`, and `node-min` by pushed SHA if available.

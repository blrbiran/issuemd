# Round 37 Archive Reads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound the work of a read to its requested content, keep gap actions consistent across storage locations, and make close frame order independent of batch implementation.

**Architecture:** Select rows first, resolve actual companion dependencies with the existing same-descriptor scanner, and report from physical input plus observed outcomes. Derive gap actions from shared reference and history facts; compose each issue's close frames once, independent of batching.

**Tech Stack:** TypeScript, Bun 1.3.14 tests, Node >=22 CLI, Markdown ledger and counted archive frames.

**Spec:** `docs/superpowers/specs/2026-12-28-round37-archive-reads-design.md` (including independent review in §8).

## Global Constraints

- Keep ledger, companion and command syntax compatible; no cache, persistent index, new file format, flag, or new count field.
- Keep linked paths, filename conflict detection, verified frame identities, existing review/CAS and writing gates; `archive-destination.ts` owns where a close puts new content.
- Missing tester companion is normal. Tester ledger stays read-only; use generated ledgers and companions for experiments. Never run `--archive-lost` on the tester ledger.
- No versions, tags or publishing. Stage explicit files and show the diff before each authorized commit. Run full tests and golden separately.

## Review Focus

- Physical versus projected coordinates: appendix before the closed table, archived row, nested note, selected payload.
- Identical physical frames versus conflicting frames, and renamed archive whose ownership is proven by an unselected frame.
- A cited suffix in prose versus an actual suffixed family, and damaged/unknown archive history on skip/reclaim.
- A successful batch with existing identical frames, reverse ID order, and notes; rejection still means no publication before the commit gate.
- Empty open table with invalid `--keep-latest 0`; a no-op must not be mistaken for a missing-archive write.

### Task 1: Read by request (#531, #534, #535)

**Files:** `src/commands/read.ts`, `src/archive-body.ts`, `src/closed-record.ts`, `src/archived-row.ts`, `src/ledger-read.ts`, `src/ledger-read-use-cases.ts` as needed; add a focused companion read module if it replaces logic in multiple callers. Tests: `tests/read/requested-archive.test.ts` and existing read/archive/expunge tests.

**Interfaces:** Keep `cmdShow`, `cmdList` and their public JSON fields. Reuse `withArchivePhysicalFacts<T>(ledgerPath, consume, options)`, `FrameLookup<F>`, `frameDependencies` and the scoped `recordMembers`/coordinate mapper. An archive resolver/read-scope helper supplies observed frames or typed unavailable outcomes, not a partial archive masquerading as a global source. Use physical ledger/row marker locations in diagnostics.

- [ ] Add fixtures with a large unrelated closed body and an unrelated corrupt frame. Assert no `archive-buffered-scan` or `archive-manifest-read` for `show` of a local open issue and plain `list --open --with-body`; one manifest read for a selected record; unaffected closed body continues to read; `check` still reports corruption.
- [ ] Add tests for legacy missing/damaged body (`bodyUnavailable`, W294 / W277+W278), unreadable record root (`recordUnavailable`, no invented criteria pointer, empty unavailable items, incomplete notes), readable root with missing criteria member, and independently readable legacy content. Keep precise body/label failures and note completeness. Assert original snapshot, `recordPointerLine`, moved row origin and body `payloadLine` with appendix before closed table. Add shared/borrowed body, moved note after reopen, status filter across archived rows, duplicate identity and owner checks.
- [ ] Run `TZ=UTC bun test tests/read/requested-archive.test.ts` and verify failures are the current bugs, not fixture construction or platform constraints.
- [ ] Split selection from enrichment (status filters may match moved rows despite declaration). Open one descriptor only when required, use the complete physical frame index for lookup and lazily load/cache only the frames selected. Prefer existing dependency detection and projection. Normal read accepts a stable old descriptor across atomic replacement, never a changed descriptor or invalid payload. Reuse a frame result if both warning and output need it.
- [ ] Produce structured request diagnostics from dependency outcomes (and physical structure check) after selection. Do not globally validate a subset as `ParsedArchive`. Root/record member/legacy criteria reasons distinct. W294 points to actual claim; never infer missing appendix pointers from a failed expansion. Preserve `find`, `counts` and plain list outside explicit scope.
- [ ] Run targeted archive body/notes, diagnostics and moved-row tests. Probe logical I/O with `scripts/work-count.mjs` and `scripts/archive-fixture.mjs`; prove one full scan followed by selected loads for single closed issue, and no companion I/O when no dependency. Review diff and commit the task once green.

### Task 2: Shared numbered evidence (#527)

**Files:** `src/ledger-search.ts`, `src/ledger-check.ts`, `src/archive-gap-proof.ts`, `src/write/planners/skipped.ts` and `sync.ts`; reuse `src/issue-allocation.ts` and existing `archiveReservationFactsOf`. Add cases to `tests/read/diagnostic-facts.test.ts` or `tests/archive/reservation.test.ts`.

**Interfaces:** A typed `gap` fact in the internal report/calculation provides `missing`, `registeredRemoved`, which gaps are eligible for `--skipped`, and why history cannot support those actions; public diagnostic/receipt fields are projected explicitly, not used as proof. Preserve `archiveReservationFactsOf` as the archive fact extractor, with explicit source for archived prose when emitting W271. Keep `registeredRemovedIds` as the classification of currently referenced bare missing IDs if reusable.

- [ ] Pin before/after moving valid evidence: naked `#7` gives W271, not W282; `--skipped` refuses it, explicit `--expunged` and `new --id 7` remain possible under the same existing gates. `#8b` alone does not block `--skipped --ids 8`; an actual archived suffix or cited/owned number gives its own reservation. Retain source location, test movable `section`/criteria coverage where applicable, and prove residual damaged history or unresolved dependencies never get false skip advice.
- [ ] Run `TZ=UTC bun test tests/read/diagnostic-facts.test.ts tests/archive/reservation.test.ts tests/archive/retirement-safety.test.ts` and confirm new tests fail before changes.
- [ ] Derive observed gaps and eligible actions from one input of local scan, archival fact scan, ownership and relation evidence. Apply the same precise-ID and suffix family rules regardless of source. Scan each relevant selected payload once for table and prose. Include full history checks and actual action blockers; keep marker binding, recorded loss, duplicate and stale checks. Do not alter `new` behavior for normal auto-allocation.
- [ ] Repeat above with archive check facts and allocation/relations tests. Compare old and new expiry/retirement receipts; change only documented behavior. Review diff and commit.

### Task 3: Archive warnings and copyable command guidance (#526, #532, #536)

**Files:** `src/write/collapse-closed.ts`, `src/evidence-workflow.ts`, `src/compact-workflow.ts`, `src/write/planners/body.ts`, `src/commands/body.ts`, `src/absent-companion.ts` as needed. Tests: `tests/archive/absent-companion.test.ts`, `tests/archive/body-archive-cli.test.ts`.

- [ ] With a synthetic legacy body pointer, assert `compact --closed-records` skip and `expunge` refusal name W294, not W278; physical file with broken frame still reports damage. For an existing evidence marker with a real move, both `compact` and `body --to-archive` say companion absent and use the correct verb; no new file. Test also valid no-op and invalid batch N on an empty table.
- [ ] Run targeted tests, verify the new failures. Detect the absence before an existing-frame lookup has to call it missing, but only when an actual plan requires it. Format through `absent-companion.ts`; preserve old operation gates, including reviewed stale cases and relevant damage. Put batch N check in the batch argument path, leave single `--block` suggestion valid.
- [ ] Re-run body/compact/expunge tests and their executor snapshots; audit intended wording-only differences. Review diff and commit.

### Task 4: Authoritative close frame order (#533)

**Files:** `src/write/planners/close.ts`, `tests/close/close-together.test.ts`, `docs/spec.md`.

- [ ] Add a real single-ID reference: fresh same-basename directories with the same input and pinned date, `run` separately for each single close, then compare bytes to one batch. Test fresh, existing companion with reusable frames, reverse order with `--status … --note …`. Both must succeed; also assert reference includes body/criteria/record so legacy mode won't mask the bug.
- [ ] Run `TZ=UTC bun test tests/close/close-together.test.ts` and confirm frame order is the only new expected failure.
- [ ] Share a `closeFrames(frame: FrameInput | undefined, recordFrames: readonly FrameInput[]): FrameInput[]` rule between `planOne` and `planCloseBatch`. Collect groups in `steps` order, leaving `bodiesOut` as a property of body backups (not frame count). Preserve all existing guards, plans, check, actual publication and fallback.
- [ ] Re-run tests and `TZ=UTC ISSUEMD_CLOSE_SEEDS=1-2000 bun test tests/close/close-together.test.ts`. Check same stderr/gates on fast and per-step batch paths. Review diff and commit.

### Task 5: Public docs, verification and handoff (#528–#530, #537, #538)

**Files:** `src/cli-help.ts`, `docs/spec.md`, `docs/architecture.md`, `skills/issuemd/SKILL.md`, `skills/issuemd/references/reading.md`, `CHANGELOG.md`, `docs/superpowers/audits/2026-12-28-round37-summary.md`, `docs/handoff/handoff.md`, `docs/handoff/history.md`.

- [ ] Confirm `close --criteria` with default status exits 0, `close --note` without required status does not; pin the help distinction. `list` count/coverage and W282 documentation distinguish observed output from ledger-wide totals and checks. Extend skill links for `relate`, `section`, `limits` within 8 KiB. Document scoped warnings and close order with acceptance edges.
- [ ] Independent implementation review and disposition, then `npm run typecheck`. Build working `.dist-test`, run `node scripts/golden.mjs verify --report <review-file>` apart from full tests. Audit diff against `.dist-round37-base`, install only checked re-recorded expectations/meta and re-verify. Keep snapshots ordered; no unrelated churn. Run the public/build growth and packaging gates, native/Windows-simulated affected contracts.
- [ ] Record actual results and accepted limitations; move the older visible handoff section to history without rewriting it. Review only this round's diffs and commit, fast-forward merge locally, `npm run build`, and run full suite apart from golden with the machine load checked. If user-authorized verified work passes, push `origin main`; check `test`, `windows`, `node-min` for actual pushed commit and nightly separately. No tag, no release. Provide the plain-text issue updates and numbered executive summary in chat, not in repository.

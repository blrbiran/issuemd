# Ledger Content Authority Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix measured authority and read-view divergences without allowing historical issue IDs to be silently allocated again.

**Architecture:** Shared Markdown facts give source coordinates, separate from ledger rules for recovery and authorization. Existing edit plans still splice reviewed intervals and validate candidates; no new file format or dependency.

**Tech Stack:** TypeScript, Node 22+, Bun tests, Golden CLI replays.

**Spec:** `docs/superpowers/specs/2026-12-21-ledger-content-authority-design.md`, especially independent-review §6.

## Global Constraints

- No full container stack, new dependency, public TypeScript facade changes, or edits to tester data.
- Plain structural headings remain a recovery aid; Markdown content, historical reservation, and write authority have separate predicates.
- Test red → green; no unexplained golden exit or landed-byte changes. First use the approved side-branch corpus; track any additional proposed corpus changes separately before final integration.
- Full verification from main only when integrating: build, typecheck, npm test, win32, golden, growth against `.dist-round20-base`, real-ledger differential.

## Review Focus

- Valid exact retirement IDs including suffixes, missing companions, and skipped-ID reclaim (Task 4).
- Pipe lines inside closed HTML versus legacy cited rows, plus same-section adopt discovery and source-range authorization (Task 4).
- Inline comments versus type-2 closing lines and tab-indented literal comment openers (Task 2).
- Standalone metadata versus closing a previous comment; hidden status marker cannot enable fallback writes (Task 3).
- Closed sibling body extraction and an empty but readable open body (Task 5).

### Task 1: Integrate the reviewed #455 side branch

**Files:** `src/scan.ts`, existing scanner tests, round-19 audits, only `golden/corpus/expectations.jsonl` and `meta.json` as the already audited changes.

- [x] Earlier review and main/side controlled reproduction: `<pre>` and type 2 block break the span; true multiline span stays code.
- [x] Replay side commits onto a new branch from main without rewriting the remote branch.
- [x] Run scanner tests, typecheck and default golden; commit with the four-case audit.

### Task 2: Establish comment and literal block recognition (#453/#454; #457 when consumers can share it)

**Files:** `src/scan.ts`, `src/ledger.ts`, `src/ledger-search.ts`, `src/write/planners/sync.ts`, tests `tests/body/raw-html-view.test.ts` and `tests/check/comment-lexer.test.ts`.

- [ ] Assert `show` sees empty criteria on a closed type-2 line with a fake label; real next-line criteria still parse. Assert `new --body-file` accepts isolated 4-column/tab `<!--` but refuses an unclosed inline comment in a live paragraph. Assert `check` and repair distinguish a type-2 tail hash from a hash after a true inline tag. Test empty short comments and `--!>`/reopening as controls.
- [ ] Run both files; observe false criteria and false open comment before implementation.
- [ ] Reuse `commentBlockEnd(line)` to retain the whole block, including the close line; leave render-comment continuation distinct. Track paragraph before deciding `indentWidth(line) >= 4`, and use a shared test for the independent code case in the document/body consumers. Do not teach structural headings to disappear. Feed the new real block classification into reference and hash consumers only where it replaces their divergent mask; keep tag-attribute spans uneditable.
- [ ] Run the same files, mention and repair suites affected by the actual change, and typecheck; commit green paths.

### Task 3: Front matter without ID changes, then guide/status authority (#468 limits, #469)

**Files:** `src/ledger.ts`, `src/statuses.ts`, `src/vocabulary.ts`, `src/ledger-edit.ts`, `src/ledger-check.ts`, `src/adopt.ts`, `src/write/planners/sync.ts`, `tests/check/preamble-marker-placement.test.ts`, `tests/write/status-vocabulary.test.ts`.

- [ ] `check` with `> text <!--` above a limits marker returns default 20480/300; `limits --clear` keeps example bytes, `limits --body-bytes N` creates an independent real marker. Pair this with valid limits, an unsafe real malformed limits record and #399.
- [ ] Add a visible and hidden guide pair and closed raw status sample. Hidden pair alone must not authorize sync or adopt of damaged canonical status; extra hidden example must not stop valid declaration. A hidden English declaration outside the status section cannot select English. Check hidden W203 and no overwrite of examples within editorial/legacy content.
- [ ] Reuse original line facts for marker eligibility and safe insertion. Bind guide/status consumption to one original interval. Leave allocation marker compatibility to Task 4. Run targeted tests, typecheck, independent review and commit only whole verified behavior.

### Task 4: Tables and historical allocation (#467, #468 IDs, L1)

**Files:** `src/ledger.ts`, `src/adopt.ts`, `src/expunge-to.ts`, `src/write/planners/{issue,new-manifest,sync}.ts`, `tests/cli/adopt-table-discovery.test.ts`, `tests/check/preamble-marker-placement.test.ts`.

- [ ] Assert hidden #99 cannot become a formal issue, does not change the genuine table, and no sync/adopt edit touches its source bytes. Explicitly test a separate cited table under the same heading as a table opted in by header. Verify intact and damaged legacy reservation both in live ledger and evidence frames.
- [ ] Bind table candidate spans to original coordinates; canonical parse, structural candidate, `adopt` and separator repair share those candidates, with independent authorization. Make identical-layout `sync` edits in one splice pass. Leave reservation as a separate recovery fact.
- [ ] Before changing high-water, expunged or skipped interpretation, compare auto, explicit/suffix and manifest allocation and archive-proof handling against the original build; if legacy history cannot be distinguished from an example, do not release IDs. Keep unresolved combinations as an explicit partial outcome rather than merging a new reuse path.
- [ ] Targeted guard tests, dual golden and real-ledger output audit, then commit safe slices.

### Task 5: Independent CLI contracts (#456/#459/#465)

**Files:** `src/ledger-read.ts`, `src/commands/{read,criteria-text-input}.ts`, `tests/read/with-body-ranges.test.ts`, `tests/archive/archive-edge.test.ts`, `tests/cli/contract-consistency.test.ts`; reading reference.

- [ ] Tests: `list --json --with-body` reports `criteria:"", criteriaItems:[]` for a readable open body with no criteria. `show --json` reports `body.inherited:true` and true owner for both closed sibling sources; `--body-only` returns 1/empty. `new/criteria/narrow --criteria-file` invalid content names its own flag. Exact owner and closed empty criteria remain unchanged.
- [ ] Observe wrong CLI outputs, then adapt current view and input boundaries. Keep whole-row, criteria resolution and existing unavailable-body contracts separate. No extra whole-ledger read.
- [ ] Run tests with those exact names, typecheck, audit, review and commit.

### Task 6: Label interpretation and small owner-facing improvements

**Files:** `src/ledger-edit.ts`, `src/foreign-spellings.ts`, `src/ledger-check.ts`, `src/adopt.ts`, `src/reopen-workflow.ts`, `src/write/append-edit.ts`, `src/ledger-read.ts`, `src/write/review-note.ts`, and tests for each verb.

- [ ] Pin #462 visibility and write conservation, #463 singleton history retention, #461 colon-in-bold append, #458 all-indented closed labels, #460/#464 duplicate/conflicting translations, #450 single-block review contract. Use the same parsed-label source location and proven rewrite span; preserve original non-owned contents.
- [ ] Only after the above, test and implement #452 safe display deduplication, #466 explicit CLI selector, #470 bounded per-item shared receipts if they can be independently verified. See §4 of spec for exact compatibility boundaries. No partial command path under a claimed fix.

### Task 7: Integrate and hand off

Execution status: Tasks 2/3 and 5 shipped to the reviewed branch. Task 4 implements formal table eligibility and maintains legacy reservations; the ID marker transition and L1 remain open (spec R1/R2). Task 6 implements the label and note changes; #452/#466/#470 remain follow-up. Handoff records integration and command counts independently of the implementation checklists.

- [ ] Independent TypeScript/code review of comparisons with base; reproduce any finding before acting.
- [ ] Audit golden and exact bytes; run relevant gates, update `docs/spec.md` and changelog with shipped behavior only; update handoff and move old round verbatim into history.
- [ ] Fast-forward main, run required verification from main, rebuild linked CLI. Push `origin main` once authorized checks are green; check all native CI jobs. Wait for tester migration preflight before any npm release.

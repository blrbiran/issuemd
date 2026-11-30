# Close Review Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** Let a close operation preserve a compact, independently readable review note without storing the whole issue body.

**Architecture:** Use a versioned counted, fenced appendix record with a stable owner/sequence key. A shared inventory protects visible, hidden and damaged records across all writes and prevents owner IDs from being reused; close and read views use that same inventory. An optional preview token binds a previously reviewed note and candidate without making ordinary `close --note` require a preview.

**Tech Stack:** TypeScript, Node 20 filesystem, Bun tests.

**Spec:** `docs/superpowers/specs/2026-11-30-close-review-note-design.md`

## Global Constraints

- External ledgers stay read-only; keep-body v2/v3/legacy bytes and close criteria contracts must not change.
- Notes are frozen history; shared writers must use the current lock protocol. Invalid or hidden boundaries fail closed.
- All changed input tests fail on the preceding implementation before code is changed.

## Review Focus

- A note containing fake headings, fences or markers must not corrupt surrounding Markdown.
- Unclosed HTML added to a body cannot hide existing notes or archives.
- A legacy archive immediately next to a note cannot swallow the note on prune/reopen.
- Both automatic and explicit new IDs must reserve orphan note owners.
- A direct close with lost receipt cannot prove which identical historical note was committed.

### Task 1: Counted note serialization and inventory

**Files:** Create `src/close-notes.ts`, `src/close-notes.test.ts`; add only the minimal shared visibility exports needed in `src/ledger.ts`.

**Interfaces:** Export `type CloseNote = {id:string; key:string; date:string; line:number; lines:string[]; start:number; end:number}`; `serializeCloseNote(id:string, date:string, sequence:number, lines:string[]):string[]`; `inventoryCloseNotes(ledger:ReturnType<typeof parseLedger>): {notes:CloseNote[]; problems:{line:number; id?:string; message:string}[]; reservedIds:string[]}`. `start`/`end` are 1-based inclusive raw framing ranges. The inventory must distinguish visible valid records from hidden, malformed or ambiguous signatures, reserve every determinable ID, and return problems rather than guessing.

- [ ] Write pure tests for the exact versioned marker, unique ID/sequence, count, dynamic tilde fence, zero/empty input rejection, multiline payload, literal fake headings/markers, malformed/truncated/hidden frames, duplicate keys and nearby v2/v3/legacy archives.
- [ ] Run `bun test src/close-notes.test.ts` and confirm tests fail because the module does not exist.
- [ ] Implement only pure serialization and inventory; no CLI changes. Verify source payload and framing are never silently normalized or swallowed; unprovable ranges are problems.
- [ ] Run focused tests and `npm run typecheck`; independently review the diff before proceeding.

### Task 2: Shared note protection and read view

**Files:** Modify `src/ledger-check.ts`, `src/ledger-read.ts`, `src/ledger-search.ts`, `src/cli.ts`, `src/adopt.ts`; create `src/close-note-protection.test.ts`.

**Interfaces:** Use Task 1 inventory unchanged. `show --json` exposes `closeNotes: [{key,date,text,line}]` and `closeNotesComplete`; check emits W273 for damaged/hidden history even when E120 would normally short-circuit. Note owners participate in automatic and explicit ID reservation; note payload does not generate W271 references.

- [ ] Write failing tests for owner reservation (including orphan #8 with max row #7), hidden/malformed history, show complete/incomplete, existing note bytes preserved by all writers, an unclosed HTML body masking notes, and legacy archive adjacency with reopen/prune.
- [ ] Run focused tests to see the old CLI fail.
- [ ] Add inventory comparisons to shared final candidate validation and independent adopt path; reject any new ambiguity or changed frozen record. Protect all note ranges from `sync --fix-hashes`. Preserve existing no-op behavior.
- [ ] Run focused tests, `npm run typecheck`, and `npm test`; independently review data preservation before proceeding.

### Task 3: Close with notes and optional preview binding

**Files:** Modify `src/cli.ts`, `src/close-notes.ts`, `src/ledger-read.ts`, CLI help, `docs/spec.md`, `skills/issuemd/SKILL.md`; create `src/close-note-cli.test.ts`.

**Interfaces:** `close FILE ID [existing flags] [--note TEXT | --note-file PATH|-] [--if-plan TOKEN]`; a preview outputs note key, digest and versioned token. A direct close can omit `--if-plan`; an opted-in token mismatch exits 4.

- [ ] Write failing end-to-end tests for one-line and file/stdin notes, invalid UTF-8/control/oversize/empty inputs, `--keep-body` and no-criteria choices, no appendix/handwritten appendix/duplicate appendix, close-reopen-close-prune and same-day identical notes, stale snapshots, two processes and lost-receipt semantics.
- [ ] Run focused tests and confirm missing options fail against the previous implementation.
- [ ] Normalize and validate input; derive unique key/date; compute one candidate with criteria promotion, closed row, optional kept body and note, using the shared guard. Keep already-closed requests with a note as exit 2; existing close no-ops remain unchanged.
- [ ] Implement optional plan token binding original snapshot, exact options, note digest, date, key and final serialized candidate; preview remains side-effect free. On partial or uncertain results explain what can and cannot be inferred.
- [ ] Run focused tests, `npm run typecheck`, `npm test`, real-ledger `check --json` and SHA-256 comparisons; obtain independent full diff review and address data-loss findings.

## Controller rulings for Task 3

- `--note`: one line, no CR; `--note-file`/stdin: strict UTF-8, optional BOM stripped, CRLF→LF, reject bare CR and control characters except tab, trim blanks, non-empty, at most 300 lines / 16 KiB. Notes are fenced, so label/heading syntax inside them is literal; no extra label ban.
- Date uses the local date like `narrow`; the token binds that date string, so applying after midnight in a different date is a conflict (exit 4 when `--if-plan` is Opted in).
- Sequence is the smallest unused positive integer for that ID among valid inventory records; if inventory reports any problem for that ID, refuse the note (exit 3) instead of guessing.
- Insert the note at the start of the `## 附录` payload (after its heading and a blank line, before existing content and kept-body archives), creating the auto appendix when absent. Refuse duplicate/hidden appendix (W266/W270-style) and an appendix ending inside an unclosed fence; never place the note where a legacy archive's payload could grow.
- `close` with a note on an already-closed id exits 2 naming `--note`; no-note close semantics (including #156 no-ops) are unchanged. `--note` may combine with `--keep-body` and with explicit criteria; missing-criteria refusals still apply.
- `--if-plan` is optional and only valid with `--note`/`--note-file`; preview prints diff plus `note: <key>` and `plan: v1:<sha256>`; apply recomputes the token from the captured snapshot, options, note digest, key/date and the final candidate, mismatch exits 4. Use `manifestPlanToken` from `body-manifest.ts`.
- Show/SKILL/spec examples must state that a direct close without `--if-plan` cannot prove which identical historical note was committed when the receipt is lost.

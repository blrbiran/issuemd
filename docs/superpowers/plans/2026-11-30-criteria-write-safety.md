# Criteria Write Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Stop `--fix-hashes` from splitting identifiers; make criteria text inputs lossless across `criteria` / `narrow` / `close`; recover criteria item boundaries for closed rows; gate criteria deletion in `body --body-file`; make write-side hints match `check`; fix append injection, note rules, and docs.

**Architecture:** All checks live next to the existing parsers in `ledger-edit.ts` / `ledger-read.ts`; `cli.ts` only wires options and messages. No ledger format changes. One shared `bodyCriteriaDiagnostics()` serves both `check` and write verbs.

**Tech Stack:** TypeScript, Node 20, Bun tests (`bun test src tests`).

**Spec:** `docs/superpowers/specs/2026-11-30-criteria-write-safety-design.md`

## Global Constraints

- External ledgers stay read-only; `check` errors/warnings and snapshots for untouched inputs must not change.
- Every write refusal exits non-zero with the file bytes unchanged.
- Tests are written first and confirmed failing for the right reason.
- `check` remains the single adjudicator: write-side hint sets equal `check`'s W261/W264 set.

## Review Focus

- `；` splitting must not split a single criterion that merely contains a semicolon without a following list marker.
- `close --criteria` must refuse (not fold) newlines; the fold-to-space path disappears.
- reopen of a 3-item cell must round-trip byte-for-byte through close again.
- `--drop-criteria` must be the only escape hatch; the default must be a hard refusal.
- Supplement blocks that are pointers/duplicates stay silent in both check and write verbs.

---

### Task 1 (C): `sync --fix-hashes` skips identifier-embedded hashes — #179

**Files:** Modify `src/hash-scan.ts`, `src/cli.ts`; add `src/hash-identifier.test.ts`.

**Interfaces:** `hashRepairSkipReason(line, span)` gains the identifier-adjacency rule and returns `part of a longer identifier: <token>`.

- [ ] Write failing tests: `组 g-a4533921`、`orca/g-7bc46b3e`、`v1.2.3-abcdef1`、`src/abc1234.ts`、`sha256:deadbeef` → `sync --fix-hashes` leaves the file unchanged, stderr lists 5 `skipped` with the reason, `--require-complete` exits 3; standalone `01a207f9` still wrapped; already-backticked `g-a4533921` not reported.
- [ ] Run `bun test src/hash-identifier.test.ts`; confirm the current build wraps them (fails).
- [ ] Implement the adjacency rule; keep `hashSpans()` unchanged so W202 counts do not move.
- [ ] Re-run test, `npm run typecheck`, and check W202 counts on the three real ledgers are unchanged.

### Task 2 (A1): `--criteria-file` and one-line `--criteria` — #168 / #174

**Files:** Modify `src/cli.ts`, `src/ledger-edit.ts` (`editOpenCriteria` accepts a list block); add `src/criteria-input.test.ts`.

**Interfaces:** `readCriteriaFile(spec, verb)` returns `{lines}` or a `CliResult`. `editOpenCriteria(body, lines: string[], offset)` writes a list block when `lines.length > 1`, rejects mixed prose/list shapes.

- [ ] Failing tests: `criteria FILE ID --criteria-file three-lines` writes a 3-item list and `criteriaItems` reads back 3; `narrow --criteria-file` same; `close --criteria` with a newline exits 2 and the file is unchanged; `close --criteria-file` with two lines exits 2; `--criteria` + `--criteria-file` exits 2; a non-list second line exits 2 naming 「one item per line」; `--criteria-file /nope` exits 2.
- [ ] Confirm failures.
- [ ] Implement the reader, the shared newline refusal, `editOpenCriteria` list mode, and `--drop`-free cell refusal.
- [ ] Verify `#111` `\|` refusal and W205 notices are unchanged; run targeted tests.

### Task 3 (A2/A3): marker-aware item recovery and reopen — #169 / #173

**Files:** Modify `src/ledger-read.ts` (`criteriaItemsFallback`), `src/cli.ts` (`reopen` skeleton), `src/ledger-edit.ts` (`bodySkeleton` list variant); update `src/criteria-items.test.ts`; add `src/criteria-roundtrip.test.ts`.

**Interfaces:** `criteriaItemsFromCell(cell: string)` → `{items: string[], joined?: true}`; `bodySkeleton(id, title, items?: string[])`.

- [ ] Failing tests: 3-item close → `criteriaItems` length 3, `[1] === "乙；乙里含分号"`, `criteriaJoined` undefined; reopen → `--body-only` has a 3-line list, `criteriaItems` still 3; close again → identical cell bytes; single criterion containing `；` → not joined; `甲；乙` (no markers) → joined true; plain text → not joined; empty cell → neither key.
- [ ] Confirm failures.
- [ ] Implement `criteriaItemsFromCell` per spec §4, wire into `criteriaItemsFallback`, and rebuild reopen bodies from recovered items (hash-wrapping each item).
- [ ] Run `src/criteria-items.test.ts` + new test; `npm run typecheck`.

### Task 4 (A4): `body --body-file` criteria-deletion gate — #182

**Files:** Modify `src/cli.ts` (`cmdBody` replace branch, OPTIONS, help), `src/ledger-edit.ts` (item multiset helper); add `src/body-criteria-gate.test.ts`.

**Interfaces:** `criteriaItemKeys(lines)` → normalized multiset keys; the gate compares pre/post canonical blocks.

- [ ] Failing tests: 2 criteria → 0 exits 2, bytes unchanged, stderr names `would remove 2 of 2` and lists items; 2 → 1 exits 2; same items reordered exits 0; `--drop-criteria` exits 0 with a receipt line; `--append` unaffected; `--body-file /dev/null` still `(no changes)`.
- [ ] Confirm failures.
- [ ] Implement the gate before `commit`, plus `--drop-criteria` (body only) and its help line.
- [ ] Verify `#112`, `#131`, `#133` append guards still pass.

### Task 5 (A4b): open-issue JSON criteria fields — #182 judge 5

**Files:** Modify `src/ledger-read.ts` (`viewIssue`, `withBody`); update the four tests asserting `criteria` is undefined.

- [ ] Failing tests: an open issue with no criteria has `criteria === ""` and `criteriaItems === []`; a closed issue without criteria still omits both.
- [ ] Implement `criteria: ""` + `criteriaItems: []` for open rows only; update existing assertions.
- [ ] Confirm `list --json --with-body` matches.

### Task 6 (B1): shared write/check criteria diagnostics — #178

**Files:** Modify `src/ledger-edit.ts` (new `bodyCriteriaDiagnostics`), `src/ledger-check.ts`, `src/cli.ts`; add `src/write-hint-parity.test.ts`.

- [ ] Failing tests: body with identical `**判据**` block (duplicate of canonical) → write stderr has no W264-style line **and** `check` has none; body with a genuinely new supplement → both name the same line; body with no canonical → both point at the same label line.
- [ ] Confirm failures (write side currently reports, check does not).
- [ ] Implement the shared function and call it from both sides; keep the `--criteria-labels` rename hint in the missing-branch text.
- [ ] Regression: `#138` and `#167` fixtures unchanged.

### Task 7 (B2/B3): append injection and SKILL text — #172 / #177

**Files:** Modify `src/cli.ts` (`body --append` injection), `skills/issuemd/SKILL.md`; add `src/append-injection.test.ts`.

- [ ] Failing tests: incoming starting with `**第 46 轮补充 root cause：…**（2026-11-30）` produces no empty `**复测记录**：` parent; plain prose still gets the wrapper; `--dry-run` diff shows the choice.
- [ ] Confirm failures.
- [ ] Implement the bold-first-line check; update SKILL line ~105 to describe the actual rule.
- [ ] Regression: `#131`/`#133` criteria guards unchanged.

### Task 8 (B4): note text unified — #170 / #163 judge 3

**Files:** Modify `src/cli.ts` (`cmdNarrow`, `closeNoteInput`), `src/ledger-edit.ts` if needed; add `src/note-rules.test.ts`; update `src/narrow.test.ts`.

- [ ] Failing tests: `narrow --note '**复核记录**：结论'` exits 0, body has exactly one such line, `labels` has `复核记录`; `--note-file` same; plain note with a date appears once; `close --note '**复核记录**：结论'` and `narrow --note` agree; author label colliding with an existing one is renamed with a receipt.
- [ ] Confirm failures.
- [ ] Implement `validateNoteText` + author-label branch + date de-duplication.
- [ ] Regression: `narrow.test.ts`, `close-note*.test.ts`, `#140` note placement.

### Task 9 (B5 + docs): priority semantics and documentation

**Files:** Modify `docs/spec.md`, `skills/issuemd/SKILL.md`; OPTION_HELP for `criteria`, `criteria-file`, `drop-criteria`, `priority`.

- [ ] Add: `priority --help` states issuemd stores the value and defines no tiers; spec/SKILL carry the optional mapping labelled as advice.
- [ ] Document `--criteria-file`, `--drop-criteria`, new `criteriaItems`/`criteriaJoined` semantics, reopen list rebuild, write/check hint parity.
- [ ] Run `npm run typecheck && npm test && npm run build`; read-only re-check the three real ledgers (0 errors, unchanged SHA-256).
# Round 38 Round-Order Stamps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `--keep-latest N` orders review rounds by tool-written stamps (`<!-- issuemd:seq N YYYY-MM-DD -->` at the end of a label line), falls back to evidence-based inference for unstamped legacy blocks, and never archives a block that might be the newest.

**Architecture:** A new pure module `src/round-stamps.ts` owns the stamp grammar. `src/compaction.ts` owns classification and ranking; every planner (`--keep-latest`, `--all-open`, `compact`, `--block`, `--keep`) calls one ranking function. Write paths (`body --append`, `narrow --note`, body replace, manifest) stamp, restore or strip through `round-stamps.ts`. `check` (CLI path only) reports compaction candidates.

**Tech Stack:** TypeScript (ESM), bun test, Node ≥ 20. Build: `node scripts/build.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-02-round38-round-stamps-design.md` — §9 overrides §8, which overrides §4–§7. Read §9 then §8 first. Where this plan's task text disagrees with §9 (block stamp = max inside block; R2 without the direction gate; stamp identity by label), §9 wins: block order = head-line stamp only (Q1); unstamped movable needs direction + evidence (Q2); stamped classification by `classifyLabel(label,false)` (Q3); stamp identity = stamp text multiset (Q4); narrow label dated (Q5); next seq also counts in-ledger evidence frames (Q6).

**Precondition:** batches 1/2 (`fix/round38-batch1`, `-b`, `-c`, `-d`) are merged into `feat/round38` before Task 4: Task 4 depends on the #228 unclosed-fence refusal in `cmdBody` and on #215's `warnings[]`/`blocks` changes.

## Global Constraints

- Stamp text exactly: one space + `<!-- issuemd:seq N YYYY-MM-DD -->` at end of the label line; N positive integer; date = local date of the write.
- Stamps never enter the round-37 marker-loss guard; stamp loss never refuses a write.
- Byte-faithful writes (BOM, line endings, mode) unchanged; `--to-archive` then `--from-archive` restores bytes exactly, stamps included.
- No new commands, no new required options. `check` warning counts and `--strict` results do not change.
- Stamp changes are reported in `--json` as `stamps: {restored, dropped, stripped}` (counts) and one stderr line when non-zero; never in `warnings[]`.
- Injected label on append after criteria: `**复测记录（YYYY-MM-DD）**`, duplicate → ` 2`, ` 3` suffix (spec R8).
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verification per task: `npm run typecheck`; targeted `node scripts/build.mjs --out .dist-test && bun test src/<file>.test.ts`; full `TZ=UTC npm test` before each commit.

## Review Focus

1. Reverse-ordered issue (newest round at top, written by an older client) gains one stamped append at the bottom: keep-latest 1 must keep the stamped block AND every unstamped block that is not provably older (R2) — Task 3 test `reverse legacy keeps undated blocks`.
2. Agent rewrites a body from `show --body-only` but drops all stamps (e.g. pastes from a rendered view): labels unique → stamps restored; labels duplicated → dropped and counted; keep-latest never promotes an old block (Task 5 test `replace without stamps`).
3. Stamp-shaped text inside a fence or HTML comment in the body (someone quoting a ledger): ignored for numbering and ordering (Task 1 + Task 3 tests `quoted stamp is inert`).
4. `--all-open` on a ledger where most issues are unstamped and unordered: skipped issues are named with a reason, the run still exits 0, `check --json.compaction.unordered` lists the same ids (Task 6 test).
5. Older client (round 36/37 dist) operating on a stamped ledger: reads fine, `drop --block` refuses (exit 3), round-37 `--to-archive` skips stamped blocks (Task 7 compat script).

---

### Task 1: Stamp grammar module

**Files:**
- Create: `src/round-stamps.ts`
- Test: `src/round38-stamps.test.ts`

**Interfaces:**
- Produces:
  - `type Stamp = { seq: number; date: string }`
  - `parseStamp(line: string): Stamp | undefined` — only a trailing stamp matching the exact grammar.
  - `stripSeqStamp(line: string): string` — removes a trailing stamp and its single leading space; identity otherwise.
  - `isSeqStampComment(text: string): boolean` — true for the comment text `<!-- issuemd:seq … -->` (used by managed-content exemptions).
  - `stampLine(line: string, stamp: Stamp): string | undefined` — appends the stamp; `undefined` when unsafe (R5): line already has a stamp, contains an unclosed `<!--`, an unclosed inline-code span (odd backtick run count outside matched spans), or ends with two spaces or `\`.
  - `maxStampSeq(lines: readonly string[]): number` — max seq over lines that are NOT fenced or inside HTML comments (use `fencedLines`/`bodyVisibility` from ledger-edit); 0 when none.

- [ ] **Step 1: Write failing tests** — `parseStamp("**复测记录** <!-- issuemd:seq 7 2026-12-02 -->")` → `{seq:7,date:"2026-12-02"}`; `parseStamp` on `seq 0`, `seq x`, missing space, stamp not at end → `undefined`; `stripSeqStamp` round-trips (`stripSeqStamp(stampLine(l,s)!) === l`); `stampLine` returns `undefined` for `**a** <!-- x`, ``**a** `x``, `**a**  ` (two spaces), `**a**\`, and an already-stamped line; `maxStampSeq` ignores stamps inside a ```` ``` ```` fence and inside `<!-- … -->` spanning lines.
- [ ] **Step 2: Run** `bun test src/round38-stamps.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `src/round-stamps.ts` per Interfaces. Regex for the trailing stamp: ` <!-- issuemd:seq ([1-9]\d*) (\d{4}-\d{2}-\d{2}) -->$`.
- [ ] **Step 4: Run** → PASS; `npm run typecheck` clean.
- [ ] **Step 5: Commit** `feat(stamps): stamp grammar module`.

### Task 2: Stamps are inert for parsing and managed-content checks

**Files:**
- Modify: `src/ledger-edit.ts` (every use of `LABEL_LINE` on raw lines: ~L805 `blockHasVisibleContent`, ~L1188, ~L1318, ~L1386, ~L1423, ~L1455, and any other raw-line label match found by `grep -n LABEL_LINE`)
- Modify: `src/compaction.ts` `managedReason` (~L167); `src/drop.ts` `managedProblem` (~L66)
- Test: `src/round38-stamps.test.ts`

**Interfaces:**
- Consumes: `stripSeqStamp`, `isSeqStampComment` (Task 1).

- [ ] **Step 1: Write failing tests** on a ledger whose body has `**第66轮复测** <!-- issuemd:seq 3 2026-12-02 -->` followed by text:
  - `show --json` → `labels` has key `第66轮复测`; `sentenceLabels` unchanged vs. the unstamped body.
  - `show --label 第66轮复测` → rc 0, output contains the stamp line verbatim (read views do not strip).
  - `body --drop-block 第66轮复测` → rc 0 (was exit 3 "managed").
  - `body --to-archive --block 第66轮复测 --dry-run` → rc 0 and plans the block.
  - `sync --merge-nearby` on `**验收判据**\n\n1. a\n\n**补充** <!-- issuemd:seq 2 2026-12-02 -->\n\n- b\n` behaves exactly as on the unstamped equivalent (same report kind).
  - `criteriaItems` unchanged when a stamp sits on a non-criteria label directly after the criteria list.
- [ ] **Step 2: Run** → FAIL on drop/merge/managed cases.
- [ ] **Step 3: Implement**: apply `stripSeqStamp` before each raw-line `LABEL_LINE` match; in `managedReason`/`managedProblem` ignore `<!-- issuemd:` occurrences that are seq stamps (`isSeqStampComment`) and still treat every other issuemd marker as managed.
- [ ] **Step 4: Run** targeted + full suite → PASS.
- [ ] **Step 5: Commit** `fix(stamps): stamps do not change label parsing or managed checks`.

### Task 3: Line-aware classification and the ranking function

**Files:**
- Modify: `src/compaction.ts` (`classifyLabel` callers, `roundBlocks`, `planEvidenceMove`, `compareRoundOrder`/`comparable` users)
- Test: `src/round38-order.test.ts`

**Interfaces:**
- Consumes: `parseStamp`, `stripSeqStamp` (Task 1).
- Produces:
  - `RoundBlock` gains `stamp?: number` and `stampDate?: string`, taken from the round-head line only (spec §9 Q1).
  - `classifyLabelLine(label: string, line: string): LabelClass` — the only classifier; stamped label: `other` → `round`; stop only-because-sentence → `round`; families 1–4 stop stay stop; `continue` stays `continue` (R1).
  - `type OrderSource = "stamps" | "parsed" | "inferred-forward" | "inferred-reverse" | "unordered"`
  - `rankRoundBlocks(blocks: RoundBlock[], keepLatest: number, keep: Set<string>): { keep: Map<RoundBlock, string>; move: RoundBlock[]; order: OrderSource; unorderedReason?: string }` — implements spec §4.3 + R2 + R12 + rule 4. Reasons: `latest N`, `--keep`, `may be newer`, `stop label`.
  - `EvidencePlan` gains `order: OrderSource` and `orderReason?: string`.

Ranking algorithm (the one non-obvious part):
1. Stamped blocks S (stamp taken from the round-head line only, spec §9 Q1) sorted by (stamp, document position). Unstamped U.
2. Direction D: if S has ≥2 distinct stamps, D = forward when the higher stamp is later in the document, reverse otherwise (mixed → unknown); if |S| = 1, D = evidence direction of all comparable unstamped pairs (forward/reverse/unknown); if |S| = 0, skip this step (step 4 handles it).
3. For each u in U, `provablyOlder(u)` requires BOTH (spec §9 Q2): u lies on the old side of every stamped block under D (D unknown → false); AND one of (a) `u.order.date < min(stampDate over S)`, (b) `u.order.round` < some stamped block's parsed `order.round`, (c) all comparable unstamped pairs agree with document order in direction D. Not provably older → kept `may be newer`, excluded from N.
4. Candidates = S ∪ {u provably older}. If |S| ≥ N: keep the newest N of S; every other candidate moves; order `stamps`.
5. Else (|S| < N, including S = ∅): need order among provably-older U only for the boundary: apply round-37 comparability; if not totally comparable, apply rule 2c inference (all comparable pairs agree with document order → forward, all disagree → reverse, else unordered). Unordered → move nothing, `order:"unordered"`, reason `conflicting evidence` or `no evidence`.
6. `--keep` labels and stop labels never move; managed blocks are skipped as today.
Note for step 5 when 0 < |S| < N: all S are kept; among provably-older U apply the round-37 order/inference to pick the remaining N−|S| newest; unordered → move nothing.

- [ ] **Step 1: Write failing tests** (ledgers built with literal stamped lines):
  - `stamps order regardless of label text`: three stamped blocks with labels `**复测记录（2026-12-01）**`, `**它依赖 PATH 里有 node。**`, `**x**` (seq 1,2,3) → keep-latest 1 keeps seq 3 only, `order:"stamps"`.
  - `continuation rides`: stamped rounds S1 (seq 1), S2 (seq 2); a `**补充**` line with a seq 3 stamp inside S1 → S1 still ranks by 1; keep-latest 1 keeps S2 (spec §9 Q1, Q8).
  - `older client late append kept`: forward issue, stamped S1 (2026-12-02), then unstamped `**复测（2026-12-01）**` after it → kept `may be newer`.
  - `stamped 结论 stays stop`.
  - `reverse legacy keeps undated blocks` (Review Focus 1): undated unstamped block at top, older dated unstamped blocks, one stamped block at bottom → with one stamp the direction comes from the legacy evidence (reverse), so the old side is below the stamp and nothing above it is provably older (§9 Q2): every unstamped block is kept `may be newer`, nothing moves. Companion test: with the stamp in the middle (undated block above it, dated-older blocks below), the dated-older blocks below the stamp move and the undated block above it is kept.
  - `same-day and later-dated unstamped blocks kept`.
  - `boundary inside stamps ignores legacy conflict`: 2 stamped + conflicting unstamped, keep-latest 1 → plans, does not report unordered.
  - `inferred reverse`: unstamped only, all comparable pairs reversed vs document order with one incomparable block → `order:"inferred-reverse"`, oldest by inference moves.
  - `conflicting evidence unordered`: mixed directions → no runs, reason `conflicting evidence`.
  - `quoted stamp is inert` (Review Focus 3): stamp text inside a fence in a block does not set `stamp`.
  - `--block on stamped sentence label` → rc 0 (line-aware classification shared).
  - Dry-run text contains `order: stamps` / `order: inferred (reverse document order)` / `order: unordered (conflicting evidence)`; `--json` plans carry `order`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** per Interfaces; replace the pairwise-comparable early return in `planEvidenceMove` with `rankRoundBlocks`; `--block`/`--keep` validation uses `classifyLabelLine`. Keep `classifyLabel(label, sentence)` only as the unstamped core called by `classifyLabelLine`.
- [ ] **Step 4: Run** targeted + full (round-37 compaction tests must stay green; update only expectations that print the new `order:` line).
- [ ] **Step 5: Commit** `feat(compaction): rank rounds by stamps, infer legacy order, keep blocks that may be newer`.

### Task 4: Stamping on append and narrow --note

**Files:**
- Modify: `src/cli.ts` `cmdBody` append branch (~L5041-5118), `cmdNarrow` note path (~L5791-5840)
- Test: `src/round38-stamp-writes.test.ts`

**Interfaces:**
- Consumes: `stampLine`, `maxStampSeq` (Task 1); `classifyLabelLine` (Task 3); `readArchiveFor`, pointer helpers (`archivedPointers`/`pointerBlocks`).
- Produces: `nextStampSeq(ledger, id, file): { seq: number } | { skip: string }` in `src/round-stamps.ts` or `src/cli.ts` — R3: body max; archive read only when the id has evidence/body pointers; unreadable/unparseable archive → `skip` (note text), absent → body only.

- [ ] **Step 1: Write failing tests**:
  - Three `body --append` calls with label-less text after criteria → labels `**复测记录（<today>）**`, `**复测记录（<today>） 2**`, `… 3`, stamped seq 1,2,3; `body --to-archive --keep-latest 1 --dry-run` → keeps the third, `order: stamps` (spec acceptance 1).
  - `--before` the topmost label → that new block ranks newest (acceptance 2).
  - Append whose first label is `**结论**` followed by `**第9轮复测**` → stamp lands on `第9轮复测` (R6).
  - Append with two round-class labels → both carry the same seq.
  - Label-less continuation after a non-criteria block → no stamp written.
  - `narrow --note` writes `**复核记录**：…` with a stamp.
  - Seq continues past archived blocks: append ×3, `--to-archive --keep-latest 1 --if-unchanged`, append → new seq is 4.
  - Corrupt archive file (truncate a frame) → append succeeds without stamp, stderr `note: … not stamped`.
  - Label line ending with two spaces in the appended text → not stamped, file otherwise as before.
  - Stamp loss degrade (R8): remove the stamp by hand from an injected `**复测记录（date）**` block → keep-latest still treats it as a round (not riding).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: compute the candidate body first (after the #228 refusal and all existing append guards), then stamp per R6 on the candidate lines using visibility masks of the candidate body; injected label per Global Constraints. `narrow --note`: stamp its label line.
- [ ] **Step 4: Run** targeted + full (update existing tests that assert the old undated `**复测记录**` injection).
- [ ] **Step 5: Commit** `feat(body): stamp appended review rounds`.

### Task 5: Replace and manifest keep stamps honest

**Files:**
- Modify: `src/cli.ts` replace branch (~L5119-5166) and `cmdBodyFromManifest` (~L5494)
- Modify: `src/round-stamps.ts`
- Test: `src/round38-stamp-writes.test.ts`

**Interfaces:**
- Produces: `reconcileStamps(oldBody: readonly string[], newBody: readonly string[]): { lines: string[]; restored: number; dropped: number; stripped: number }` — R7: restore by label name only when the name is unique in both; old stamps whose name is duplicated or gone count as dropped; stamps in new body not present (same seq+date+label) in old body are stripped. Runs before `criteriaLoss`, marker guard, #215 block comparison and the `--if-plan` digest.
- Envelope: `stamps: {restored, dropped, stripped}` in `--json` (omitted when all zero); stderr line `stamps: restored R, dropped D, stripped S` when non-zero.

- [ ] **Step 1: Write failing tests**: round trip from `show --body-only` → no change, `(no changes)`; replace with stamps removed and unique labels → stamps restored, `stamps.restored` = count; duplicated label → `dropped`; foreign stamp `<!-- issuemd:seq 99 … -->` added → stripped; renamed old label loses its stamp and is not ranked newest (Review Focus 2); manifest path same counts; #215 shrink warnings not triggered by restoration (A3).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `reconcileStamps` and call it at the top of both replace paths on the incoming lines.
- [ ] **Step 4: Run** targeted + full.
- [ ] **Step 5: Commit** `feat(body): restore, drop or strip stamps on body replacement`.

### Task 6: `check --json.compaction` candidates

**Files:**
- Modify: `src/cli.ts` `cmdCheck` (~L860) only — not `checkParsedLedger`
- Modify: `src/ledger.ts` `inPlaceMarkers` (~L787) — cache keyed on the `lines` array (same pattern as commit 932b9b1)
- Test: `src/round38-compaction-check.test.ts`

**Interfaces:**
- Consumes: `planEvidenceMove` with `{keepLatest:1, keep:[]}` (Task 3).
- Produces: `check --json` top-level `compaction: {keepLatest:1, candidates:[{id, blocks, bytes, order}], unordered:[{id, reason}], bytes}`; text `check` adds at most one line `compaction: N issue(s) hold X KiB of older rounds — issuemd body FILE --all-open --to-archive --keep-latest 1 --dry-run` when candidates exist.

- [ ] **Step 1: Write failing tests**: candidates/bytes equal the totals of `body --all-open --to-archive --keep-latest 1 --dry-run --json`; ledger without candidates → no text line and `candidates: []`; warning counts and `--strict` rc identical with and without candidates; unordered ids listed (Review Focus 4).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; cache `inPlaceMarkers`.
- [ ] **Step 4: Run** targeted + full; time `issuemd check` on a copy of the orca ledger (`../orca_archived_files/issue-20261023.md`) before/after: increase ≤ 10%; record numbers in the commit body.
- [ ] **Step 5: Commit** `feat(check): report compaction candidates in check --json`.

### Task 7: Docs, compatibility and real-ledger rehearsal

**Files:**
- Modify: `docs/spec.md`, `skills/issuemd/references/compaction.md`, `skills/issuemd/references/writing.md`, `docs/adr/` ADR-0006 (append one paragraph), `GLOSSARY.md` (term 轮次章 / round stamp)
- Create: `docs/superpowers/plans/2026-12-02-round38-rehearsal.md`

- [ ] **Step 1:** Document: stamp grammar, which writes stamp, ranking rules (R1/R2/R12), `order:` line, `stamps` envelope, injected dated label, `check --json.compaction`, older-client behaviour (`drop --block` exit 3; round-37 `--to-archive` skips stamped blocks). SKILL guard tests (core ≤ 8,000 B, index, commands exist) stay green.
- [ ] **Step 2: Compat** — build round-36 and round-37 dists from tags/commits into the scratchpad (round 37 = `322327e`; round 36 = the last `main` commit before the round-37 branches, find it with `git log --oneline --first-parent main` and the handoff; `git worktree add <scratch> <commit>`, link node_modules, `node scripts/build.mjs`) and run on a stamped copy: `check` 0 error, `show --label` ok, `body --to-archive --keep-latest 1 --dry-run` skips stamped blocks, `body --drop-block <stamped>` exit 3. Record results in the rehearsal doc.
- [ ] **Step 3: Rehearsal** on copies of the three real ledgers (dogfood `../issuemd_dogfooding/issue-20261124.md`, cafe `../cafe_dogfooding/issue-20261119.md`, orca `../orca_archived_files/issue-20261023.md`): `--all-open --to-archive --keep-latest 1 --dry-run` before/after this branch — count of `unordered` ids, bytes movable, and hand-check 5 inferred issues; then `--if-unchanged` apply + `--from-archive` all → byte-identical. Record in the rehearsal doc. Real ledgers stay read-only (SHA before/after equal).
- [ ] **Step 4:** Full `TZ=UTC npm test`, `npm run typecheck`, `npm run build`.
- [ ] **Step 5: Commit** `docs(stamps): spec, skill, ADR and rehearsal for round stamps`.

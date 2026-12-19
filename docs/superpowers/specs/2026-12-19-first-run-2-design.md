# First run, second pass — status words by evidence, table discovery, starting a ledger

Date: 2026-12-19 (round 8). Supersedes the parts of
`2026-12-19-first-run-design.md` §1 (adopt status words) and §3 (`new` hints)
named below; everything else there stands.

Source: tester ledger #415 (P2), #416, #417, #418 (P3), and one first-run
problem found while reproducing them (N1). Owner approved the direction on
2026-12-19 ("按你的建议"): the class of a word comes from the word's own
evidence, an issue's state from the table it sits in, a closed-synonym list,
`close` repairing its own misplaced row, a fallback for issue tables under
unknown headings, and one "can a ledger start here" predicate.

## Problems

1. **#415.** `| 2 | 开发中 |` in the index and `| 2 | 已修 | … |` in 已关闭:
   adopt adds `开发中 | closed` and writes `| 2 | 开发中 |` in 已关闭; 已修
   disappears from the output. Cause: a coined word's class is "every issue
   using it has a copy in 已关闭" (issue evidence, not word evidence), and the
   merge then lets the index copy win.
2. **#418.** Case-only and emphasis-only cells are treated inconsistently:
   `open` in an English ledger writes `原状态：open` and an "去掉格式后…需人工确认"
   decision; `fixed` in a Chinese ledger gets the decision but no note; `p2` in
   a named 状态 column is coined as a status (priority check is case-sensitive).
   Cause: two independent flags (`keepRaw`, `rawStatus`) decide the note and
   the decision.
3. **#416.** After a direct `adopt` (no preview), the receipt says "预览时加
   --status-class …", which the now-canonical ledger refuses. Worse, the manual
   route also fails: changing the word's class in 状态口径 makes the row E112
   ("belongs in the closed table"), and `close` refuses to "make an existing
   error disappear". Common words are also guessed wrong: `已完成` is open.
4. **N1.** A table `| # | 状态 | 摘要 |` under `## 问题列表`, `## Bugs`, `## 任务`
   or directly under the H1 is not read: adopt says "no table with a '#'
   column", which is false. Only H2 titles matching 索引/总览/待处理/待办/已关闭/
   closed/open/issue(s) hold issue tables (`isTableSection`).
5. **#417.** `new` on a missing file suggests `--create` even when it must
   fail: with `--from-manifest` (declared incompatible), when the parent
   directory is missing, or when the path is an archive/lock name.

## Design

### 1. Reading a status cell (fixes #418)

Each declared status cell is read once into a word and a *fidelity*:

- **neutral** — the cell is the word, or differs from it only by Markdown
  emphasis (`**`, `__`, backticks) and letter case. Nothing was lost.
- **lossy** — reading it removed something else: a leading check mark, a
  trailing （note）, or a reason after the word (`延后：等 v2`).
- **coined** — not a known word after the neutral/lossy readings, in a
  header-named 状态 column, and word-shaped (`coinable`): a candidate for a new
  word of this ledger. Its fidelity is neutral or lossy by the same rule.
- **fallback** — anything else (a sentence, a priority, a guessed column).

Known = in the ledger's vocabulary, or a starter word of either profile (any
case; takes the starter spelling — unchanged).

One rule then decides both the note and the decision, per row:

- A row's cell is written as `原状态：<cell>` **iff the cell does not read
  neutrally as the issue's final status** (§2–3). So a neutral winner writes
  nothing; a lossy winner, a fallback, and a losing copy with a different word
  write the note.
- The `unknown-status` decision "状态格「X」去掉格式后按「W」处理，需人工确认" is
  reported **iff the deciding row's reading is lossy**. Neutral readings
  (emphasis, case) report nothing. Fallback keeps its own decision text.

`coinable` compares priorities case-insensitively (`p0`–`p3` are never
words).

### 2. The deciding row (fixes #415; review B1)

Every issue's state comes from one row, its **deciding row**, chosen without
any class information:

- an issue with a copy in a 已关闭-type section: the first closed copy whose
  cell reads as a word (§1); if none does, the first other copy that does
  (the cafe shape: the index carries the status, 已关闭 the criteria);
- any other issue: its first row whose cell reads as a word (as today);
- no row reads as a word: the first row that declares anything (its cell is
  a fallback: the default word, with the fallback decision).

(Implementation refinement: a closed copy with an unreadable cell does not
outrank a readable index word.)

Only deciding rows coin words. A coined word is added to 状态口径 iff it is
the final status of some issue (§3). Rows that do not decide never add a word:
their cell is a note (§1). #415's `开发中` decides nothing (the closed copy
declares `已修`), so it is not added and `已修` stays.

### 3. Class and final status

**Class of a coined word**, in order: `--status-class NAME=…` → starter word
class → **common-word list** (below) → **closed iff every issue it decides has
a copy in 已关闭**, else open. Candidates are folded by case to their first
spelling (`Doing`/`doing` is one word, review M2).

**Final status and table** of an issue, from its deciding row's word W:

1. No closed copy: W, in the table of W's class (a closed-class W moves the
   issue to 已关闭, as today).
2. Closed copy, W closed-class: W, closed.
3. Closed copy, W open-class:
   - (3a) the closed copy itself declares W and W's class is *known* (vocabulary,
     starter, common list or `--status-class`): the ledger says in so many
     words that the issue is open, so it opens with W (moved to the index,
     as today), with a decision (a wrong open stays visible; review I2);
   - (3b) otherwise (W comes from the index, or its class was only inferred from
     tables): the issue stays closed with the profile's 未分类 word; the
     first-run rule "a word coined as open never reopens a closed issue".
4. No status anywhere: unchanged ("这一行没有声明状态").

Whenever the final status is not the neutral reading of the deciding cell
(cases 3b, fallback, a closed-class word in an open table and so on), an
`unknown-status` decision says so (review I1): 「在已关闭表里，「未决」是开放状态；按
未分类 处理」. The `duplicate-row` text "状态与优先级取索引" becomes "状态取
已关闭表那一行" or "状态取索引" by where the deciding row is; priority still
comes from the index.

Behaviour change, intended: index `未决` + closed `已修` used to reopen the
issue (index authoritative); it now stays closed with `原状态：未决`, and the
conflict is still reported (`duplicate-row … 两处状态矛盾，需人工确认`). Hand-kept
ledgers drift by copying a row to 已关闭 and forgetting the index row far more
than the other way round. Golden scan: 2 adopt cases have this conflict
(`ce13ceed933e1a7d`, `cea5419c076bdeb4`), 1 more is near (`9e2b22f7bcdc2887`).

**Common-word list** (`src/statuses.ts`, next to the starter vocabularies;
the whole word after the neutral reading, case-insensitive, never a substring
— `未完成`/`未解决`/`待解决` do not match `完成`/`解决` (review M4); it
classifies only, the ledger keeps its own spelling):

- closed: 已完成 完成 已解决 已关闭 关闭 已取消 取消 作废 不修 重复 /
  done closed resolved completed complete cancelled canceled duplicate
  wontfix invalid rejected
- open: 进行中 处理中 开发中 待处理 待办 新建 待验证 /
  todo doing pending blocked new "in progress" wip

A word classed by the list is still a guess: its `added-status` decision says
"常见的关闭词/开放词" and carries the override hint (§4). Starter words carry
none. The list stays short; every entry is a permanent guess.

`--status-class` names are checked against the candidate words (every
coinable deciding or non-deciding word read in the file): a typo is still a
usage error. A name that ends up deciding nothing is accepted and named in
the report ("「开发中」没有决定任何 issue 的状态，--status-class 未生效",
review M3).

### 4. Correcting a guessed class after an apply (fixes #416)

- **Receipt by mode.** The `added-status` decision for a guessed class
  (common-word list or table evidence) carries the word, the guessed class and
  the ids that use it, structured; the report renders the hint by mode:
  - preview: "若它表示关闭，预览时加 --status-class 已完成=closed" (as today);
  - apply: "若它表示关闭：把「## 状态口径」里「已完成」的分类改成 closed，再预览
    issuemd close FILE 1 3 --status 已完成 --no-criteria --dry-run" (one batch
    command; legacy rows rarely have 验收判据, review I3). For closed→open:
    "…改成 open，再对 #1 运行 issuemd reopen FILE 1 --status 已完成" (reopen
    takes one id).
  Decisions reach only the rendered report (stdout and `--report`), which
  already knows the mode (`renderAdoptReport(…, dryRun)`).
- **`close` repairs its own misplaced row.** After the class edit, the index
  row is E112 "Status X belongs in the closed table". Closing that issue is
  the repair, so `close` (single and batch) may drop the E112 of the ids it
  closes (an E112 with an `id` is always the misplaced-row form; the other
  E112s carry no id). `reopen` has no lost-error gate; a test pins that the
  symmetric path works.

### 5. Finding issue tables under other headings (fixes N1)

`isTableSection` stays the rule wherever it is used (check E124/W225, section
claims, drop). adopt alone gains a **first-conversion** rule, decided once on
the source before any rewrite (review I4a — `legacyGroups`, count stripping
and `pipeBlocks` all read it):

- A file with no canonical `## 索引` or `## 已关闭` section is a first
  conversion. In it, besides the `isTableSection` headings, every block whose
  header names an id column **and** a 状态 column is an issue table, unless it
  sits under `## 正文`/`## 附录`/`## 状态口径`/`## 怎么用` or inside an
  `### Issue N:` body. Its H2 (or none, when the table sits under the H1 or
  at the top) is a table heading for the rest of the conversion; the one
  predicate `tableHeading(title)` replaces adopt's direct `isTableSection`
  calls (matched after count stripping, so `## Bugs（3）` is the same heading).
  This takes such tables even when another keyword heading also has a table
  (`## Open questions` + `## 问题列表`, review I4b).
- A file that already has a canonical index or closed table keeps the keyword
  rule: check and adopt agree on it exactly as before.
- Each heading taken by the header rule is named under 机械改动 ("按表头识别为
  issue 表：「## 问题列表」", review I4d).
- When nothing is found, the error names what it saw: tables with an id
  column and the heading each sits under, and how to make one readable (move
  it under a heading such as `## 索引`, or give it a 状态 column); the
  `new … --create` pointer for notes-only files stays.
- English column names (`Status`, `Title`) are out of scope (review I4c):
  `mappingFor` is shared with check, and English legacy tables are a separate
  story.

The 状态 column requirement keeps citing tables (`| # | 摘要 |` under
`## 复核记录`, #54) out.

### 6. Whether a ledger can start here (fixes #417)

One predicate in `src/start-ledger.ts`, `startBlocker(file, path, absent)`,
returns the refusal (message and exit code) or nothing: directory-shaped path,
missing or non-directory parent (absent files only), archive/lock reserved
name, existing archive companion. `absentLedger` and `freshLedger` refuse
through it; `startedLedger` offers `--create` only when it returns nothing,
and otherwise appends "This path cannot start a ledger: <reason>" with no
`nextCommand`.

`new --from-manifest` accepts `--create` (it already lays out an empty file):
`create` leaves the conflict list; the absent-file path and its preview token
are the ones single `new` uses.

## Not done

- No verb to change a word's class (`close`/`reopen` after a one-line edit is
  the path; a verb would still have to handle each issue's criteria).
- adopt does not refuse an apply with guessed classes: most guesses are right,
  and the apply receipt now says how to correct one.
- The keyword list of `isTableSection` is not extended.

## Tests and gates

- Tester criteria #415–#418 as regression tests (CLI level), plus N1 fixtures
  (`## 问题列表`, `## Bugs`, H1-only, no heading, citing table not read,
  body table not read) and the #416 apply → edit → close round trip.
- Existing adopt-status-words tests whose expectations follow the old rules
  are rewritten with the reason in the test name (single-table `已完成` now
  closed by the list; `搁置`/`未决` conflict now closed).
- Golden: re-record with `golden.mjs audit` case by case (expected: the
  2–3 conflict cases, emphasis/case-only decisions, lexicon-classed words,
  no-rows message).
- `real-ledger-probe`, four real ledgers `adopt --dry-run` unchanged
  (canonical); growth gate; win32 simulation; full suite.

## Review (2026-12-19, independent subagent)

1 blocking, 4 important, 4 minor; all folded in.

- B1 §2's per-row word evidence broke cafe-shaped ledgers (index carries a
  custom closing word, 已关闭 has no 状态 column): replaced by the deciding-row
  model (§2) and class by the issues a word decides (§3).
- I1 a table overriding the word is reported (`unknown-status`).
- I2 a closed copy that itself declares a known open word reopens, with a
  decision (a wrong open stays visible); the earlier draft closed it.
- I3 the apply hint uses one batch `close … --no-criteria --dry-run`; reopen's
  turning criteria into `**关闭理由**` is pre-existing and pinned by the
  round-trip test.
- I4 fallback decided on the source; taken in every first conversion, not only
  when no keyword table exists; named in the report; English headers out of
  scope.
- M1 emphasis-only decisions go away (#418 criterion 2 named them unchanged:
  told to the tester). M2 case-folded candidates. M3 unused `--status-class`
  named. M4 whole-word matching, `已处理`/`解决`/`打开`/`待定` dropped.

## Code review (2026-12-19, independent subagent)

0 blocking, 2 important, 7 minor.

- I1 a table inside an `### Issue N:` body was read as issue rows under a
  heading the header made readable (and, pre-existing, under keyword
  headings): `pipeBlocks` now skips every block inside an issue body (by the
  body section's extent), so step tables stay the issue's content.
- I2 the no-rows error named tables that are read and header-only tables:
  it now lists only unread tables that have issue ids, labels a table before
  the H1 「文件开头」, and offers "give it a 状态 column" only in a first
  conversion.
- M1 the apply hint addresses a multi-id row by its first id and, past 20
  ids, points at `list --all --status WORD` instead of spelling them out.
- M2 id lists are appended in place (no copy per append).
- M4 3b's duplicate-row text says the issue stays closed.
- M6 `--status-class` matches a candidate in any letter case; a given class
  whose word ends up nobody's status is named as not applied.
- Accepted limitations:
  - M3 "first conversion" is decided by canonical headings: a legacy file
    that already has `## 索引` (even `## 索引（1）`) keeps the keyword rule, so
    a `## Bugs` table with 状态 there stays text (reported as W225 /
    `cited-table`, never silent).
  - M5 in a first conversion any `| # | 状态 | … |` table outside the excluded
    sections is an issue table, review logs included; the report names each
    heading read by header, and conflicting rows are reported as
    `duplicate-row`.
  - M7 test gaps are closed by the tests added with these fixes.

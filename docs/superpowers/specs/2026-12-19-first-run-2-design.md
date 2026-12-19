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
  neutrally as the issue's final status** (§3). So a neutral winner writes
  nothing; a lossy winner, a fallback, and a losing copy with a different word
  write the note.
- The `unknown-status` decision "状态格「X」去掉格式后按「W」处理，需人工确认" is
  reported **iff the deciding row's reading is lossy**. Neutral readings
  (emphasis, case) report nothing. Fallback keeps its own decision text.

`coinable` compares priorities case-insensitively (`p0`–`p3` are never
words).

### 2. A coined word's class: the word's own evidence (fixes #415's class half)

In order: `--status-class NAME=…` → starter word class → **common-word list**
(new, below) → the tables its rows sit in: **closed iff every row whose cell
reads as this word sits in a 已关闭-type section**, else open.

The rows considered are all rows whose cell reads as the word (any fidelity),
whether or not they end up deciding. The class is fixed before any issue's
state is decided, so there is no circularity.

**Common-word list** (`src/statuses.ts`, next to the starter vocabularies,
matched case-insensitively after the neutral reading; classifies only — the
ledger keeps its own spelling):

- closed: 已完成 完成 已解决 解决 已关闭 关闭 已处理 已取消 取消 作废 不修 重复 /
  done closed resolved completed complete cancelled canceled duplicate
  wontfix invalid rejected
- open: 进行中 处理中 开发中 待处理 待办 待定 新建 打开 待验证 /
  todo doing pending blocked new "in progress" wip

A word classed by the list is still a guess: its `added-status` decision gives
the reason "常见的关闭词/开放词" and the override hint (§4). Starter words keep
no hint.

`--status-class` names are checked against the **candidate words** (every
coinable word read in the file), not only the words finally added: a typo is
still a usage error, but naming a word that ends up deciding nothing (e.g.
`开发中=closed` in #415) is accepted and changes nothing.

### 3. An issue's state: the table it sits in (fixes #415's merge half)

For each issue id (all its rows, in file order):

- **Has a copy in a 已关闭-type section → closed.** Its status is the first
  closed-class word among the closed copies, then among the other copies.
  None → the profile's 未分类 word; every declared cell is a note.
- **Otherwise →** the first index copy with a status, as today; a
  closed-class word there makes it closed (moved to 已关闭), as today.
- No status anywhere → unchanged ("这一行没有声明状态").

A coined word is added to 状态口径 **iff it is some issue's final status**.
The old special case "an open-coined word never reopens a closed issue" and
the "winner" pre-pass are gone: both follow from the rules above.

Behaviour change, intended: an index copy with a *known* open word and a
closed copy (`未决` / `已修`) used to reopen the issue (index authoritative);
it now stays closed with `原状态：未决`. Hand-kept ledgers drift by copying a
row to 已关闭 and forgetting the index row far more than the other way round,
and the conflict is still reported as `duplicate-row … 两处状态矛盾，需人工确认`.
The duplicate-row text "状态与优先级取索引" becomes "状态取已关闭表（在已关闭表里有一份）"
or "状态取索引" as applicable; priority still comes from the index. Golden scan:
2 adopt cases have such a conflict (`ce13ceed933e1a7d`, `cea5419c076bdeb4`),
1 more is near (`9e2b22f7bcdc2887`).

### 4. Correcting a guessed class after an apply (fixes #416)

- **Receipt by mode.** The `added-status` decision for a guessed class
  (common-word list or table evidence) carries the word, the guessed class and
  the ids that use it, structured; the report renders the hint by mode:
  - preview: "若它表示关闭，预览时加 --status-class 已完成=closed" (as today);
  - apply: "若它表示关闭：把「## 状态口径」里「已完成」的分类改成 closed，再对
    #1、#3 运行 issuemd close FILE ID --status 已完成" (for closed→open:
    "…改成 open，再对 … 运行 issuemd reopen FILE ID --status 已完成").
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
claims, drop). adopt alone gains one fallback, decided once per conversion:

- If **no** block under an `isTableSection` heading maps to an issue table,
  adopt reads the blocks that (a) have a header naming an id column **and** a
  状态 column, (b) are not under `## 正文`/`## 附录`/`## 状态口径`/`## 怎么用`,
  and (c) are not inside an `### Issue N:` body. Their H2 (or none, when the
  table sits under the H1 or at the top) is treated as a table section for the
  rest of the conversion — the one predicate adopt's later steps use instead
  of calling `isTableSection` directly.
- A canonical ledger always has an index table, so the fallback never fires
  there; check and adopt still agree on every canonical file.
- When nothing is found, the error names what it saw: "no issue table found;
  tables with an id column under 「## 复核记录」(L12) are not read as issue
  tables — move the issue table under a heading such as `## 索引`, or give it
  a 状态 column" — and keeps the `new … --create` pointer for notes-only files.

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

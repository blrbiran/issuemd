# First run: a ledger's own status words survive adopt, and `new` starts a ledger

Status: reviewed 2026-12-19, owner-approved direction (D1–D4 of the round-7 triage).
Independent review: 1 blocking, 5 important, 8 minor — all folded in (see "Review follow-ups").

## Problem

Three things a first-time user meets before the first issue is filed.

**P1. adopt rewrites the user's status words.** A hand-written ledger

```
| # | 状态 | 摘要 |
| 1 | 已完成 | 甲 |
| 2 | 进行中 | 乙 |
```

is converted to `| 1 | 未决 | … |` and `| 2 | 未决 | … |`: a finished issue is
reopened, and both rows get `**原表格判据**：原状态：…` appended to their bodies.
The same row is then reported twice (`unknown-status`, and `extra-columns`
"表格里带有判据/附加列" although the table has no extra column), and the
converted ledger carries warnings adopt itself caused: W264 ("possible
additional criteria block … **原表格判据**") and W261 hints that point the
reader at a block that only holds a status word. `待处理` — a word the skill
itself lists as a trigger — takes the same path. `a0f11ab` fixed this for
*decorated known* words (`✅ 已修`) only.

The ledger already treats statuses as data: `## 状态口径` declares each word
and its class, `sync --statuses --add NAME --class` extends it, and a row's
table already decides where it is listed. Rewriting a word is the one place
the tool treats the vocabulary as fixed.

**P2. E120 has no next step.** An empty file, or a Markdown ledger in an
older layout, answers every command with `Canonical ledger sections missing:
索引, 已关闭` and nothing else.

**P3. Starting a ledger needs a shell one-liner.** `new` on a missing file
prints a `node -e "…copyFileSync…"` command (POSIX quoting, or base64
operands on Windows; `withTemplateHint`, `src/cli.ts`). `touch issues.md &&
issuemd new issues.md --title …` meets E120.

## Design

### 1. adopt keeps unknown status words (P1)

**Rule.** Words are coined only from a named status column (a header cell
the table mapping reads as `状态`). Group headings, the header-less 3-column
guess and a status word at the head of a verdict column keep recognising
known words only: they are too weak to coin vocabulary.

A status cell adopt does not find in the vocabulary is resolved in this order:

1. *Known word in costume.* The neutral wrappers (Markdown emphasis, a leading
   check mark, a trailing （note）) are removed, and a case-insensitive match
   against the vocabulary is accepted (`fixed` → `Fixed`). A leading known
   word with a reason (`延后：等 v2`, the existing `statusVerdict` rule) is
   that word. When more than emphasis was removed the cell is kept as a note.
2. *No letters at all* (`-`, `—`, `?`): the row declares no status; the
   heading or default path applies, as for an empty cell.
3. *A new word.* The normalised text becomes a word of this ledger when it is
   a valid status name (`validStatusName`) **and** looks like a word: at most
   12 characters, at least one letter, and none of `：:，,；;。/`. Sentences
   (`部分完成，等 B 合入后再验`), pairs (`已修 / 待验证`) and the like are not
   coined.
4. *Fallback.* Anything else keeps today's behaviour: the default word plus
   the cell as a note, reported as `unknown-status`.

Negated or doubtful spellings (`❌ 已修`, `已修？`) are no longer forced into
`未决`: they are distinct words and are added as such. Their class follows the
class rule, so `❌ 已修` in an open table is open, which is what it says.

**Class of an added word**, first match wins:

1. `--status-class NAME=open|closed` given on the command line;
2. the word is a built-in of a starter vocabulary (`Fixed` in a
   Chinese-vocabulary ledger → closed);
3. every **issue** carrying the word (rows are grouped by id first: an index
   copy and a closed-table copy of the same issue are one issue) has a copy
   in a closed table → closed;
4. otherwise → open.

A word split across both sides (rule 4 with some of its issues having a
closed-table copy) is open, but those issues are not reopened: they keep
today's fallback (`未分类` with the cell as a note) and the word's decision
names them. Moving an issue out of `已关闭` is never a side effect of coining
a word.

Open is the default because a wrong open stays visible in `list`; a wrong
closed hides an issue. No synonym list (`完成`/`done` → closed) is built in:
a guessed class that hides work is worse than a reported default, and the
vocabulary is the user's.

**Report.** One `added-status` decision per word (not per row), in the
"按默认处理、请复核" group:

```
added-status x1
  L… 状态「已完成」不在词表里：已加入「状态口径」，分类 open（它所在的行都不在已关闭表里）；
     若它表示关闭，预览时加 --status-class 已完成=closed
```

The reason names which of rules 1–4 applied; the hint is given only for a
guessed class (rules 3–4), per word, with the name shell-quoted when needed.

**`--status-class NAME=open|closed`** (repeatable) is an adopt option. A NAME
that is not a word this conversion adds is refused (exit 2) with the list of
words it does add, so a typo cannot pass silently; a NAME given twice with
different classes is refused. NAME and class split at the last `=`. The option is part of the operation digest
(`operationDigest` hashes every non-presentation option), so an
`--if-unchanged` token from a preview without it does not apply a run with
it.

**What a row's notes become.** The three kinds of leftover text are kept
apart instead of sharing `**原表格判据**`:

| leftover | open row (body) | closed row (判据 cell) |
|---|---|---|
| criteria column text not already in the body | `**原表格判据**：…` | the criteria (unchanged) |
| extra columns, overflow cells | `**原表格列**：列名：值；…` | `；`-joined after the criteria (unchanged) |
| original status cell, when normalising removed more than emphasis, or the fallback above | `**原表格列**：原状态：…` | `；原状态：…` (unchanged) |

`extra-columns` is reported only when real extra columns or overflow cells
exist (its message names `**原表格列**`); the original-status note is
reported by the status decision. `**原表格列**` is not a criteria label, so
W264 does not read it as a possible criteria block.

**A canonical ledger with W220.** adopt already converts a ledger whose only
problem is an undeclared status (W220). The same rule adds the word, with the
class of the table its rows are in, which is exactly the repair W220 asks for.

**Where it lives.** `rowsOf` records the declared cell and no longer decides
what an unknown word becomes. One step after the rows are read,
`extendVocabulary(rows, statuses, classes)` computes the added words and
their classes and returns the vocabulary the rest of adopt uses (`classOf`,
entries for the `状态口径` block). Every later use of the vocabulary (merge
category, defaults, the block) reads this one value; the special-casing of
unknown words at the merge step (`declared`/`原状态` branches) goes away.
The starter class lookup and "the same declaration plus these words" are
small exports of `src/statuses.ts`, next to the profiles they read. The
`状态口径` block is always regenerated from the extended entries (source rows
first, added words in order of first appearance).

The adopt `no-rows` refusal stops pointing at TEMPLATE.md and names
`issuemd new FILE --title … --create` for a notes-only file.

### 2. E120 says what to do (P2)

The E120 message is built in one place (`parseLedger`) and gets a next step,
using the `LEDGER` placeholder like the other parse-level hints:

- whitespace-only file: `the file is empty; issuemd new FILE --title "…" lays out a new ledger in it`
- otherwise: `Canonical ledger sections missing: 索引, 已关闭; to convert an existing Markdown ledger, preview issuemd adopt FILE --dry-run`

(`FILE` is the rendered path.) Reads keep failing on E120: an empty file is
not silently a valid ledger for `check`/`list`, so a truncated ledger stays
loud, and only the verb that is meant to start a ledger acts on it.

### 3. `new` starts a ledger (P3)

**Empty file.** When `new` (single issue and `--from-manifest`) opens a file
whose decoded text is only whitespace, it plans against the packaged
`TEMPLATE.md` instead of the empty text: the candidate is the template with
the new issue(s), the diff is against the real (empty) file, and the
receipt adds `note: laid out a new ledger from TEMPLATE.md; rename its
'<项目名>' title`. The template stays the single source of the starter
layout; nothing about it is copied into code. The H1 placeholder is not
guessed from the directory name (a guess like `docs Issue 台账` is worse than
an explicit placeholder the note points at).

Refused instead (exit 3, nothing written):

- the ledger's companion `<stem>.archive.md` exists: an empty ledger with an
  archive was most likely truncated —
  `the file is empty but its archive '<name>' exists; it was probably truncated — restore it (for example from git)`;
- the packaged template cannot be read (a library embedding without
  `TEMPLATE.md`): the message names the path it looked for.

Other verbs keep E120 on an empty file.

**Missing file: `new --create`.** Without the flag a missing file is still
refused (a mistyped path must not start a second ledger that the next `list`
does not show). The refusal says, in prose, to rerun the command with
`--create`; it prints no command line (re-rendering a title in a shell-safe
way for cmd.exe is the problem the old `node -e` hint needed base64 for), and
`withTemplateHint` is removed.

With `--create` and a missing entry (`lstat` ENOENT; a dangling symlink is
not missing and is refused as today):

- the companion check above runs first (a missing ledger with a live
  `<stem>.archive.md` was most likely moved or deleted);
- preview **and apply** plan against the template with a virtual empty
  source — one code path, so a preview token applies (the snapshot is that
  of empty content, and the ledger identity of a missing entry is computed
  from its real parent directory and its name, which is what the created file
  resolves to; today a missing path's identity has no parent and would never
  match);
- the file is created only at commit, inside the ledger lock: claim the name
  exclusively (`wx`, mode from the umask), then atomically replace the claimed
  empty file with the content. If the replace fails the claimed empty file is
  removed (it is ours: created under the lock moments before). A crash in
  between leaves an empty file, itself a valid start.
- a missing parent directory or a directory path is refused; `--create`
  never creates directories.

With `--create` and an existing file it is a no-op (create-if-missing), so a
script may always pass it.

`--create` is accepted by single-issue `new` only (`--from-manifest` gets the
empty-file path but not `--create`: its plan token flow has no use for it yet).

## Not done

- TEMPLATE.md uses the English status profile while adopt's default output is
  Chinese, so `new` on an empty file starts with `Open` and adopt with `未决`.
  Unchanged here (both are documented starters).

- Empty-file-as-ledger for read verbs (see §2).
- Guessing a status class from synonyms.
- Changing an existing word's class after adopt (edit the `状态口径` row and
  move the row; no current consumer has asked for a verb).

## Compatibility

- adopt output changes for ledgers with unknown status words (words kept,
  block extended, `原表格列` label). Golden cases that exercise them are
  rewritten intentionally and audited case by case.
- E120 text changes (golden audit).
- `new` on an empty file used to fail E120; it now writes. `new` on a missing
  file keeps exit 2 but the hint changes.
- The library API (`api/issuemd.d.ts.snap`) is unchanged unless `adopt`'s
  exported signature is part of it (check; the facade freezes only the
  facade).

## Verification

- adopt unit/CLI tests: the four class rules; `--status-class` accepted,
  unknown NAME refused, conflicting NAME refused, token binding; decorated
  unknown word keeps its note under `原表格列`; fallback for an invalid name;
  `extra-columns` only for real columns; no W264/W261 caused by the status
  note; W220 ledger gets the word declared.
- E120 messages for empty and non-empty files (text and `--json`).
- `new`: empty file → template + issue (diff, receipt note, `check` 0 errors
  afterwards); companion archive present → refused; missing without
  `--create` → exit 2 with `next:` = same command + `--create`; with
  `--create`: dry-run creates nothing, apply creates, preview token applies,
  failed apply leaves no file; `--from-manifest` on an empty file.
- Windows policy simulation; golden audit; real ledgers (`check --json`
  unchanged; adopt of real ledgers unchanged unless they carry unknown
  words).

## Review follow-ups

Independent review of the draft (1 blocking, 5 important, 8 minor):

- B1 class judged per row would reopen closed issues listed in both tables →
  rule 3 is per issue; split words keep closed issues closed (fixture added).
- I1 `validStatusName` alone would coin sentences and placeholders → word
  shape test, letterless cells are undeclared, `statusVerdict` on the cell.
- I2 create at the start forced cleanup after any refusal → plan both modes
  on a virtual source, create at commit under the lock.
- I3 re-rendering the command with `--create` re-introduces cmd.exe quoting →
  prose hint only.
- I4 the block is regenerated from entries (already the case; stated).
- I5 words are coined only from a status column (stated).
- M1 case-insensitive match; M2 last `=`, quoted hint; M3 label split sound,
  docs listed; M4 no-rows message; M5 E120 text has no parser (kept two-step
  for a truncated file: E120 → `new` refuses with the reason); M6 identity of
  a missing entry through its real parent, symlinked parent tested; M7 profile
  mismatch noted; M8 manifest operation digest is computed from the same
  effective (template) content in preview and apply.

## Code review follow-ups

Independent review of the implementation (0 blocking, 3 important, 7 minor):

- I1 `new` could lay a ledger out at an archive or lock name → refused with
  the same `reservedCompanionName` rule adopt's `--report` uses.
- I2 `new --create` warned that the archive next to the not-yet-created
  ledger could not be read → no warning when the ledger itself is missing.
- I3 header-less 4/5-column tables coined words from a positional guess →
  only a header-named 状态 column coins; guessed columns fall back.
- M1 the held-issue decision named the wrong result → it names the status the
  issue ends with. M2 a word only on a losing copy was added → only the copy
  that decides an issue's status coins; a losing copy's word is a note.
  M3 starter words match in any case and take the starter's spelling.
  M4 `--status-class` on an already canonical ledger is refused.
  M5 one `directoryShaped`, `existsEntry` uses `currentFile`, and
  `writeAtomically` has one replace path for an existing or an absent file
  (`readSource` / `claimAbsent`). M6 a failed claim removal never hides the
  write's own result.
- M7 accepted: an archive companion that appears between planning and the
  commit of `new --create` is not re-checked under the lock (the window is the
  length of one write; the next `check` reports the pair).

# First run: a ledger's own status words survive adopt, and `new` starts a ledger

Status: draft 2026-12-19, owner-approved direction (D1–D4 of the round-7 triage).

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

**Rule.** A status cell adopt does not find in the vocabulary is *normalised*
by the existing neutral wrappers (Markdown emphasis, a leading check mark, a
trailing （note）) — the same function that recognises decorated known words.
If the normalised word is a valid status name (`validStatusName`), it is
added to the converted ledger's `## 状态口径` and the row keeps it. Only a
word that cannot be a status name (`~~已修~~`, a cell with `|`/`*` left after
normalising) keeps today's fallback: the default word plus the original cell
as a note (below).

Negated or doubtful spellings (`❌ 已修`, `已修？`) are no longer forced into
`未决`: they are distinct words and are added as such. Their class follows the
class rule, so `❌ 已修` in a single table is open, which is what it says.

**Class of an added word**, first match wins:

1. `--status-class NAME=open|closed` given on the command line;
2. the word is a built-in of the *other* starter vocabulary (`Fixed` in a
   Chinese-vocabulary ledger → closed, `已修` in an English one → closed);
3. every row that carries the word sits in a closed table (`已关闭` and the
   other closed-section names adopt already recognises) → closed;
4. otherwise → open.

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

The reason names which of rules 1–4 applied. When several words are added the
hint lists them all in one example command.

**`--status-class NAME=open|closed`** (repeatable) is an adopt option. A NAME
that is not a word this conversion adds is refused (exit 2) with the list of
words it does add, so a typo cannot pass silently; a NAME given twice with
different classes is refused. The option is part of the operation digest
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
The other-profile class lookup is a small export of `src/statuses.ts`, next
to the profiles it reads.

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
does not show). The refusal's next step is the same command with `--create`
(`next:` line and `meta.nextCommand`), replacing the `node -e` copy command
and its platform-specific quoting.

With `--create` and a missing file:

- `--dry-run` plans against the template as above, with a virtual empty
  source (no file is created; the diff shows every line as added; the
  snapshot is that of empty content).
- apply creates the file exclusively (`wx`, default mode through the umask),
  then runs the ordinary empty-file path on it, so the write is the usual
  locked compare-and-replace. If that write does not succeed, the empty file
  it created is removed when it is still empty and still the same inode; a
  crash in between leaves an empty file, which is itself a valid start.
- `--if-unchanged S-I` from the preview applies: the snapshot is of empty
  content both times, and the ledger identity of a missing file is computed
  from its real parent directory and name, which is what the created file
  resolves to. (Today a missing path's identity has no parent and would never
  match.)
- a missing parent directory, a dangling symlink, or a directory path is
  refused as today; `--create` never creates directories.

With `--create` and an existing file it is a no-op (create-if-missing), so a
script may always pass it.

`--create` is accepted by single-issue `new` only (`--from-manifest` gets the
empty-file path but not `--create`: its plan token flow has no use for it yet).

## Not done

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

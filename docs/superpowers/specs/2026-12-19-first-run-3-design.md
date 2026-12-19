# First run, third pass — misplaced rows say how to move, a missing ledger is an empty source

Date: 2026-12-19 (round 9). Amends `2026-12-19-first-run-2-design.md` §4
(reclass hints) and §6 (`--create` offers), and `2026-12-19-first-run-design.md`
§3 (a missing file without `--create`). Everything else there stands.

Source: tester ledger #419 (P2), #420, #421, #422 (P3), all reproduced on
`760dcc9`. Owner approved the direction on 2026-12-19 ("按你的建议"),
including the change to round 7's D3 (a `new --dry-run` on a missing file
now previews instead of exiting 2).

## Problems

1. **#419.** After a direct `adopt`, the reclass hint for a guessed word
   (`已上线` guessed open) is "改「状态口径」→ `close FILE 1 2 --status 已上线
   --no-criteria --dry-run`". It is wrong on three shapes:
   - criteria: adopt wrote the table's 判据 column into the body's
     `**验收判据**`, and `--no-criteria` throws it away (the default close
     would promote it);
   - a multi-id row `| 1, 2 | … |`: the hint addresses it by its first id;
     `close` refuses ("split the row first") and `split` is refused too, by
     the E112 its pieces carry;
   - a range row `| 7–20 | … |`: the same, and the open direction prints a
     literal `ID`.
   Underneath: a row whose status's class disagrees with its table is E112
   (`Status 已上线 belongs in the closed table`) with no next step at all —
   for anyone who edits 状态口径 or a status cell by hand, not just after
   adopt — and the adopt hint was a second, partial copy of "how to move it".
2. **#422.** `new missing.md --title T --status nonsense` (also an invalid
   manifest, an unreadable `--body-file`) prints `next: … --create`, which
   then fails on the input. The `--create` offer is appended after a failure
   and guesses that the failure was the missing file.
3. **#420.** `--status-class shipped=closed --status-class Shipped=open` is
   accepted (last one wins), though names match in any letter case. The
   "names a word this conversion does not add" error lists every word read
   from any cell as "the words it adds", including words of losing copies
   that no class could make added.
4. **#421.** A first conversion of `| # | 状态 |` (no summary column) under
   `## 问题列表` fails with "no table with a '#' column and issue ids", which
   is false: the table is dropped before the error looks for unread tables.

## Design

### 1. E112 for a misplaced row carries its move (fixes #419)

The `checkRows` E112 (a row's status class differs from its table) appends
the command that moves the row, decided from the row alone:

- the row holds one id, in the index, its class closed:
  `; preview the move with issuemd close LEDGER N --status W --dry-run`,
  with ` --no-criteria` inserted before `--dry-run` iff the issue's body has
  no non-empty criteria block (or there is no body) — the same predicate as
  W261, factored into one function both use, so the hint never drops
  criteria and never names a close that refuses for lack of them;
- one id, in 已关闭, its class open:
  `; preview the move with issuemd reopen LEDGER N --status W --dry-run`;
- several ids (`1, 2`) or a range (`7–20`):
  `; the row holds several ids: split it first with issuemd split LEDGER N`
  (N = the id E112 already names), after which `check` names each piece's
  own move.

`LEDGER` is the usual placeholder (rendered with `ledgerArgument`). The text
is computed in `checkRows`, which runs in both check scopes, so the errors
scope and the full scope keep producing identical errors (the criteria
predicate reads the body directly; it does not depend on W261 having run).
Cost: one body read per misplaced row, which is rare.

`split` inherits the row's errors: its gate already lets the row's E102
reappear on each piece; E112 joins it (same `tolerate`, same id set). A
split changes no status, so a piece's E112 is the row's, not a new error.
`close`'s existing rule (it may make its own issue's E112 disappear) is
unchanged; `reopen` gets the mirror rule if it lacks it (to be verified in
the plan).

The adopt receipt's after-write hint shrinks to: 「…若它表示关闭：把「## 状态口径」
里「W」的分类改成 closed，再运行 issuemd check FILE，每条 E112 给出移动它的命令」.
The preview hint (`--status-class`) is unchanged. `reclass` no longer
carries ids; `reclassHint` loses the id listing, the 20-id cut and the
`list --status` fallback.

**Review B1 (folded in).** The move is not part of the message: the write
gate compares errors by `code|id|message`, and a move that depends on the
body's criteria would make `criteria`/`body` writes on a misplaced issue
"introduce" an error. The move goes in a new `Diagnostic.next` field: the
renderers (`check` text, `formatDiagnostics`, the close lost-error refusal)
print it after the message through one helper, `--json` carries it as
`next`, and `diagnosticKey` ignores it. The E112 message itself is
unchanged.

Review I5/M2/M4: when W is the ledger's merge status (`并入`/`Merged`), the
move is `close … --status W --criteria "并入 #N" --dry-run` (close needs the
target; W210). A range wider than split's limit (`SPLIT_ID_LIMIT`) says to
split the row by hand. The criteria predicate is W261's (close's own
promotion can still refuse a body W261 accepts — mixed labels — and then
close names its next step); the hint never names `--no-criteria` for a body
that has criteria.

Rejected: a reclass verb (`sync --statuses --set W --class closed`) that
edits the vocabulary and moves every row in one step. It would re-implement
close's criteria and body handling and split's row handling for a rare path,
and leave hand edits without a next step.

### 2. A missing ledger is an empty source; `--create` permits the commit (fixes #422)

`new` (one issue or `--from-manifest`) on a missing file always plans on the
virtual empty source that `--create` already uses (template laid out, absent
snapshot, identity through the real parent directory). `startBlocker` still
refuses first (directory-shaped path, missing parent, reserved name, a live
archive companion: the existing `cannot start a ledger at …` error, exit 2/3).
Then:

- planning fails (unknown status, unreadable body file, invalid manifest…):
  that error is the result, with no `--create` offer;
- `--dry-run` (or a manifest preview), with or without `--create`: the
  preview is shown (exit 0); its `next:` / `nextCommand` always carries
  `--create` before the apply gate; without `--create` a note says
  `note: 'FILE' does not exist; applying creates it (the next command carries --create)`;
- an apply without `--create`: refused before the lock (exit 2) by the same
  pre-write check that refuses a read-only file:
  `issuemd: 'FILE' does not exist; to start a new ledger here, rerun with --create`
  with `next:` / `nextCommand` = the command plus `--create`.

So a `--create` offer exists only after the whole command planned
successfully on that path: it succeeds by construction, for every present
and future input. `--create` becomes an apply permission like `--confirm`:
it is not part of the operation digest (a preview with or without it yields
the same token) and the replayed next command drops and re-adds it.

The `startedLedger` failure branch (append a hint to any failure) is
deleted; `startedLedger` only adds notes to a success.

Review I2–I4, M5, M7 (folded in): `loadWritable` uses the virtual source
whenever `context.startsLedger` is set (only `new` sets it), so other verbs
still report "not found". `readOnlyRefusal` takes the context: it is the one
pre-write check of all three commit paths, and the refusal needs the argv
and `startsLedger.create`. `--create` joins `APPLY_GATE_SWITCHES` (dropped
from the replay; `replayCommand`'s drop set is for value flags) and
`PRESENTATION` (out of the operation digest); `nextCommandFor` re-adds it
before the gate when the plan ran on the virtual source. The preview's
`--json` meta carries `creates: true`, and the note is the first stderr
line, so an agent sees that the path is new before following
`nextCommand` (a mistyped path is visible, never silent). `ledgerMissing`
loses its last reader and is removed. An absent file's snapshot equals an
empty file's (`e3b0c442…`); harmless, both are laid out from the template.
Docs to update: `docs/spec.md` (开账), `skills/issuemd/SKILL.md`,
`skills/issuemd/references/format-and-adopt.md`, README.

### 3. `--status-class` folds case in one place (fixes #420)

The parser checks syntax only and returns the pairs in order. In
`resolveStatuses`, which already folds names by letter case:

- names that fold together and give different classes: usage error (exit 2)
  `--status-class gives 「shipped」 and 「Shipped」 two classes`; the same class
  is accepted;
- a name may still be any new word the conversion reads (round 8 M3: one
  that ends up deciding nothing is accepted with the 「未生效」 change; the
  tester's #420 criterion 3 keeps this). A name that folds to none of them is
  the existing usage error, now checked after the final statuses are known
  so it tells the two lists apart: `the words it adds: …` (or `it adds no
  status words`) and `(other new words it reads: …)`. A losing copy's word is
  never called a word the conversion adds.

### 4. A summary-less issue table is named (fixes #421)

A table whose header has an id column and a 状态 column but no summary
column cannot become issue rows (every issue needs a title); it is not
migrated. When adopt finds no rows, the error names such tables (outside
正文/附录/状态口径/怎么用 and issue bodies, with issue ids in their rows) with
their heading and line, and says to add a 摘要 column with each issue's
title. The false generic sentence is used only when there is no table with
an id column at all. One extra parameter of `pipeBlocks` collects these
tables; the no-rows path makes one pass for both lists.

Review I1 (folded in): a conversion that succeeds while such a table sits
elsewhere reports it too, as a `titleless-table` decision (「…的表有编号和
状态列但没有摘要列，没有迁移；加「摘要」列后重跑」), from the same collection —
the main `pipeBlocks` pass collects these tables under any heading but
正文/附录/状态口径/怎么用 and issue bodies, independent of which headings
hold issue tables.

## Out of scope

- A batch `reopen`; titles borrowed from `### Issue N:` headings for a
  summary-less table; a reclass verb (all rejected above).

## Tests and gates

TDD per item. Golden cases whose E112 text or `new` missing-file output
changes are audited one by one and re-recorded (`golden.mjs audit` →
`record --rebless-retired`); the frozen round-75 baseline gets a normalizer
for the E112 suffix if a contract test compares it. Growth gate, the three
real ledgers (`real-ledger-probe`, `adopt --dry-run`), full suite and win32
simulation at the end.

## Code review (independent, after implementation)

0 blocking. Fixed: I1 — `titleless-table` fired on a citing `| # | 状态 |`
table next to a real index (its advice could not work there); a summary-less
table is now named only under a heading where a table with a title column is
read (keyword headings; in a first conversion any heading but
正文/附录/状态口径/怎么用), and the no-rows error gives both reasons instead
of one hiding the other. M1 comment placement (`hintWord` also quotes a
leading `=`), M2 one table-location helper, M3 `startsLedger.absent` reset on
each load, M4 stale comments, M6 the merge move says what N is and the W210
refusal names the ledger's own merge status. Accepted: M5 (the new messages
quote the path like the existing `cannot open '…'` ones, #405), M7 (one body
scan per misplaced row).

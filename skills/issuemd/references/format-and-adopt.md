# Installing, ledger format rules, and adopting an old ledger

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes.

## Installing, and starting a new ledger

If it is missing:

- `npm install -g @blrbiran/issuemd` (Node.js 22+; release 0.1.0 runs on 20+).
- **Inside an issuemd checkout**: `npm ci && npm run build && npm link` (or run `node dist/bin/issuemd.js` directly).

If neither works, fall back to `lilmd` + a manual consistency pass, and say so once. Don't burn turns reinstalling.

Starting a brand-new ledger? `issuemd new FILE --title "…" --criteria "…" --create` lays out the starter ledger and files the first issue — the English starter (`TEMPLATE.md`: `## Index`, `## Closed`, `## Details`, `## Appendix`, English statuses, labels and generated text), or the Chinese starter. A `--status` word decides, then the labels in the `--body-file` (`**验收判据**` or `**Acceptance criteria**`), then Chinese text in the title or `--criteria`.

An existing empty file needs no `--create`. `new FILE --from-manifest M --create` starts one with a batch. On a missing FILE a preview shows the ledger it would start and says first that the path is new (`creates: true` in `--json`) — check the path before you run its `next:` command, which carries `--create`; an apply without the flag is refused (a mistyped path never starts a second ledger silently). An input error is reported as itself; a path where no ledger can start names what blocks it (missing directory, an archive or lock name, an existing archive). An empty ledger whose `<stem>.archive.md` exists is refused as probably truncated: restore it instead.

## Format rules that will bite you

<a id="e120"></a>
- **A ledger needs `## 索引`, `## 已关闭` and `## 正文`** (plus `## 怎么用` / `## 状态口径`). Missing any of the three core sections is `E120` — "not a ledger". Its message names the next step: `issuemd new FILE --title "…"` for an empty file, `issuemd adopt FILE --dry-run` for a Markdown ledger in another layout.
<a id="e124"></a>
- **Issue rows live only in `## 索引` and `## 已关闭`.** An issue table under an old ledger-table heading (`## 待处理`, `## 总览`) is not read: `check` reports `E124` per row, its ids are reserved, and `show` exits `3`. Run `issuemd adopt FILE` to move the rows in. Under any other heading (`## 复核记录`), a table whose header names an id column plus `摘要`/`标题` — or only an id column and one other (`| # | 说明 |`) — is treated as text: `check` warns `W225` once per table, adopt leaves it alone and says so (`cited-table`), and its ids are reserved (default numbering steps over them when it gets there; `new --id N` on one exits `2`; `list --json` lists them under `citedRows`). Move real issues into the tables by hand, or rename the `#` column if they are not issues. A row above the separator counts as a data row, not a header, only when it is plainly an issue row: an id, then a status word (`| 7 | 未决 | 甲 |`), or nothing below the separator.
<a id="w225"></a>
- **Foreign tables with an ID and `状态` column can reserve IDs without W225.** In a table with a matching separator and no title column, a row with a ledger status such as `未决` or `已修` reserves its ID. Values outside the ledger’s vocabulary leave the ID available. See `list --json` → `citedRows`.
- `## 正文` and `## 附录` remain free-form and their tables are not parsed as issues. Visible issue-shaped rows there reserve IDs and appear in `citedRows`; this prevents `close --keep-body` from making an ID reusable. Tables inside properly closed HTML comments and the controlled `怎么用` / `状态口径` sections do not reserve IDs. If a comment is unclosed, W262 warns and following free-form tables still reserve their IDs.
- **The visible `## 状态口径` section owns the status vocabulary.** Its marked two-column table keeps all eleven built-ins and can add project-specific names classified `open` or `closed`. Use the reviewed `sync --statuses` flow in [writing.md](writing.md#status) to add a name.
<a id="e122"></a>
- **Every table needs a `|---|` separator row.** A block of `|`-lines without it is not a table — it renders as one paragraph of literal pipes (`E122`).
- **Count issues by id, not by row.** One cell may hold several ids (`| 20, 24, 29 |` is three) or a retired range (`| 1–199 |`).
<a id="e110"></a>
- **No headings inside an issue body.** Use `**bold labels**`; `####` inside a body is `E110`. Read one labelled block with `show --label`.
<a id="e111"></a>
- **A closed issue must have no body block.** Closing moves it out of 正文 (by default backed up to `<stem>.archive.md` when it has prose, `--keep-body` to 附录, `--drop-body` deleted) and promotes `**验收判据**` into the table; a leftover block is `E111`.
<a id="e121"></a>
- **Never put counts in headings** (`## 待处理（16）`). Every count change then invalidates every reference, and stale ones fail silently (`E121`).
<a id="e107"></a>
- **Status lives only in the table.** A `**状态**` line in a body is an error (`E107`).
- **The summary and the body title are the same string.** Don't shorten one; `rename` changes both.
<a id="e108"></a>
- **Escape pipes inside cells** as `\|` — including inside backticks. Too many cells is `E108`, whose message says so.
- **A title may not end with ` #` or a count like `（2）`** — Markdown strips a trailing hash from the body heading, and counts in headings are `E121` (a four-digit year such as `（2025）` is not a count). `new` / `rename` refuse both up front; `reopen` of an old closed row with such a summary tells you to `rename` it first. `new` / `rename` also refuse raw HTML comment delimiters in titles (`&lt;!--` / `-->`); use a spaced or entity spelling when referring to them.
- **Writes respect a read-only file** (`chmod 444`): exit `2`, nothing written; `--dry-run` still previews.
- **Writes refuse files they would corrupt.** A ledger that is not valid UTF-8, or that mixes LF and CRLF, gets exit `2` with an explanation instead of a silently re-encoded rewrite.
<a id="w211"></a>
- **Ids are `\d+[a-z]?`** (`393b` is real) and are never recycled. `new` stores the highest allocated number in a preamble marker; deleting the highest closed row does not make that number available again. On an old ledger without a marker, the first `new` can only start from the highest row still present. Explicit `new FILE --id N` at or below the current visible/high-water maximum prints `W211`. Ids in the preamble `<!-- issuemd:expunged: 3,5-9 -->` marker (written by the tool, next to high-water) left the tables on purpose: `new` never allocates them and `new --id N` exits 2. Where the next line, `<!-- issuemd:archived-rows: 5=… -->`, also names the id (or was lost, and the archive file holds one row for it), its row is in the archive file: `show N` reads it and `reopen N` brings it back. For the others `reopen N` exits 2 and `show N` exits 1, with the export file an older build recorded, if any. A malformed or duplicated expunged/skipped marker is `E133`.
- **`--body-file` may not contain `#` / `##` headings** (they would end the issue block while `check` still passed) and may not end inside an open fence; `###` or Setext headings are refused by the write gate (`E110`). A leading BOM and leading blank lines are stripped, so writing back `body.text` minus its heading changes nothing. A v3 archive's line count preserves literal `kept-body:*` lines in the payload; they are not treated as internal boundaries.
- **`read` matches a top-level `##` heading exactly** — no regex, no substring, no chain. A duplicate or missing title exits `2` and lists the candidates; duplicate `## 附录` specifically reports W266.
- **A row that holds several ids, or a range, is read-only for per-id verbs.** `close`, `reopen`, `status`, `rename`, `body` and `priority` all refuse it with exit `2` and the same message:

  ```text
  issuemd reopen: #20 shares a row with other ids (20, 24, 29); split the row first: issuemd split FILE 20
  ```

<a id="e102"></a>
  `issuemd split FILE 20` gives every id its own row (fields copied). Missing bodies keep their E102 diagnostics. See stderr for the summary and use `issuemd body` to add them. Ranges over 1000 ids are refused.

<a id="adopt"></a>
## Adopting an old ledger

```bash
issuemd adopt OLD.md --dry-run --report decisions.md   # review first; the ledger is not touched
issuemd adopt OLD.md --report decisions-applied.md     # then convert, using a fresh report path
```

It does the mechanical part (add missing sections, merge a duplicated closed table, drop closed rows from the index, strip `（N）` from headings, add missing table separators, demote body `####` to bold labels, archive closed issues' bodies in the appendix) and **keeps everything else verbatim**: the H1's own prose stays in place, text around the controlled blocks stays, and notes, narrative sections and unmapped tables move to `## 附录`. It refuses to write if any input line would disappear, or if the result would still fail `check` (errors then name **source** lines). A ledger that already passes `check` with known statuses is left untouched; if its text still fails `--strict`, the report says how many warnings remain. Conversion carries a valid declaration forward, applies the built-in vocabulary when the declaration is absent, and refuses to overwrite a malformed declaration.

**Duplicate sections.** A role that is there twice (`## Appendix` and `## 附录`, two `## 正文`) is merged into the first, its text in order; two `## 状态口径` are refused. E112/W266 for a duplicate section name this preview as their next step. A heading that a comment or raw HTML block hides is not merged; the next step says how to unhide it first, after which one `adopt` merges the whole group. A literal `<!-- issuemd:appendix:auto -->` that a fence, comment or raw HTML block hides is text and is kept.

Which tables it reads: tables under ledger-table headings (`## 索引`, `## 待处理`, `## 总览`, `## 已关闭`, `issues`…), and, in a first conversion (no canonical `## 索引`/`## 已关闭` yet), any table whose header has an id column and a `状态` column, whatever heading it sits under (or none). The report names such headings. When no rows are found, the error names the id-column tables it skipped.

The report has three parts: mechanical changes, content kept verbatim, and the semantic defaults it applied (title conflicts, closed statuses inferred from group headings or `决定不改：…` cells, status words it added, multi-id rows).

**Language.** One marker declares a ledger's language: `<!-- issuemd:statuses:begin english -->` means English, its absence Chinese. Writes spell generated text (archive pointers, close reviews, criteria records, `Criteria at close`) in that language; reads accept both spellings. A heading or label is the same in either spelling in any ledger, so a second `## Index` next to `## 索引` is E112. `adopt` writes the declared language; an undeclared input becomes English unless an H1/H2, a table header cell or a status cell is Chinese. Its report is English for every ledger and quotes the ledger's own words. Format words in the other language get the advisory W293; `adopt` gives them the ledger's spelling.

**Status words.** A word in the status column that the vocabulary does not have (`待处理`, `已上线`) is kept on its row and added to `## 状态口径` (one `added-status` decision per word) when it decides some issue's status. One row decides each issue: for an issue with a copy in a closed table, that copy (else the index copy, when the closed copy has no status); otherwise its first row. A word's class: `--status-class NAME=open|closed` if given (any letter case; two cases of one name with different classes are refused); else the starter vocabulary's class (`Fixed`); else a common word's class (`已完成`/`done` closed, `进行中`/`todo` open); else closed when every issue it decides has a closed copy; else open. Case and `**emphasis**` are neutral; any other rewrite keeps the cell as `原状态：…`.

Check each `added-status` line: a guessed class carries the fix. Before the write, preview again with the printed `--status-class`; after it, change the word's class in `## 状态口径` and run `issuemd check FILE`: each misplaced row's E112 names its move (`split` first for a row of several ids, then `close … --dry-run` or `reopen … --dry-run`). A table with `#` and `状态` but no summary column is not migrated and is named (`titleless-table`, or the no-rows error): add a `摘要` column and re-run. A closed issue is reopened only by a known open word written in its closed copy.

Decorated, differently cased or annotated known words (`**未决**`, `fixed`, `已修（v2）`, `延后：等 v2`) are read as that word. Cells that cannot be a word (a sentence, `已修 / 待验证`, `~~已修~~`) fall back to `未决` / `未分类`, with the cell kept as `原状态：…`. Open rows keep leftover criteria under `**原表格判据**` and extra columns plus the original status cell under `**原表格列**`. Read the last part and fix what you disagree with. `--report` creates a new file exclusively; an existing path (including an older report) is never overwritten, so choose a fresh name. Names reserved for issuemd locks are refused.

# Reading a ledger: list, show, find, counts

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes.

<a id="list"></a>
## Survey

The status filters below use the English starter. For an existing ledger, pass its own status names (for example `未决` or `已修` in a legacy Chinese ledger).

```bash
issuemd list FILE               # open issues: id, status, priority, summary
issuemd list FILE --open        # explicitly select the open table
issuemd list FILE --status Open
issuemd list FILE --closed      # the closed table; text output includes 判据
issuemd list FILE --all         # both tables from one parse: `## 索引` + open section, a blank line, `## 已关闭` + closed section
issuemd list FILE --status Fixed # a closed-category status reads the closed table by itself
issuemd find FILE '关键词' --json  # search summaries, closed criteria, bodies, readable archives,
                                  # close notes and moved evidence; column/columns locate all
                                  # non-overlapping matches in the source line
issuemd find FILE '关键词' --positions  # add source columns to text output
issuemd find FILE -- '--file'      # a pattern that starts with '-' must follow '--' (else it reads as an option;
                                  # `find FILE -file` is refused and prints the full `-- '-file'` command)
issuemd list FILE --json        # each entry has ids[] and count; top level rowCount/issueCount
issuemd list FILE --json --with-body   # + body.content/criteria per issue, from the same parse (one snapshot)
issuemd list FILE --expand      # one entry per id (`20, 24` and `7–20` rows are expanded)
issuemd counts FILE             # per-status counts, computed (never stored)
issuemd read FILE 附录          # any top-level section, verbatim
```

`list --status` uses the vocabulary and table classes declared in `## 状态口径`. `counts` follows the declaration order for open statuses. A status that appears in a row without a declaration remains searchable and is reported with `W220`.

`list` counts rows, `counts` counts ids: a `7–20` row is one row and 14 issues. Use `--json` (`count`, `issueCount`) or `--expand` when you need ids.

## Counts by priority

Set `FILE` to the ledger path. With `jq` installed, this prints the two priority distributions in one read.

```bash
issuemd counts FILE --json | jq '.counts.byPriority'
```

The `open` and `closed` objects use priority labels as keys. A missing priority key means zero, and `""` counts issues with no priority set. Each distribution counts issue IDs, including all IDs in a shared row.

## Reading bodies in one snapshot

`--with-body` reads every issue from one snapshot; use it instead of one `show` call per issue. By default each entry carries only:

- the row fields (`id`, `ids`, `count`, `status`, `priority`, `summary`);
- `body.content` (ready for `body --body-file -`) plus `body.line`, `body.end` and `body.id`; a unique kept-body archive adds `body.archived` and `body.lineCount`; a body backed up to `<stem>.archive.md` instead carries `body.source: "archive-file"`, `body.archiveFile`, `body.sha256` and archive-file coordinates `body.frameLine`, `body.payloadLine`, `body.payloadEnd` — no `body.line`/`body.end`, which always mean ledger lines, and a pointer whose frame cannot be read gives `bodyUnavailable {source, id, archiveFile, pointerLine, problem}` instead;
- `criteria`, `criteriaItems` and `criteriaSource` (and `criteriaJoined` when it applies).

The other views are opt-in: `--fields labels,labelBlocks,criteriaBlocks,preamble,bodyText` (any subset; `bodyText` adds `body.text`), or `--fields all`. `--fields` needs `--json --with-body`. On an 867 KB ledger the default output went from 3.1 MB to 0.87 MB, so ask only for the views you will read.

An unknown `--status` word is exit `2` (with the vocabulary listed). A closed-category `--status` (alone, or all values closed) reads the closed table without `--closed`; a mix of open and closed statuses is exit `2` and asks for `--all`; an open status with `--closed` is exit `2` (`drop --closed`).

`--all` lists both tables (text mode puts a `## 索引` line before the open rows and a `## 已关闭` line before the closed rows; a table with no rows prints neither its header nor rows; `--json`: `table:"all"`, every issue has `table: "open"|"closed"`, one `snapshot`, `rowCount`/`issueCount` summed; `--status`/`--priority`/`--expand`/`--with-body` apply to both) and `--all --closed` is exit `2`.

A read command that accepts `--json` prints `{ok:false, code, command, error}` when it fails without a view. `check --json` keeps its diagnostic view when the ledger fails validation. A `list` with no matching rows exits `1` with an empty list in its usual JSON shape.

An undeclared status that actually appears in the ledger is still filterable so you can inspect it, but stderr warns W220. `check` / `counts` text summaries include every open-table status, including undeclared words, so the buckets do not silently omit them. A priority that occurs only in the other table gets the parallel `add --closed` / `drop --closed` hint (`add --all` when the closed table was chosen by a closed `--status`). If stderr says some table rows **could not be read**, the result is incomplete — run `check` and fix those rows first. If `check` itself would fail, `list`/`counts`/`show` still exit 0/1 but print a `note: 'issuemd check' reports N error(s) …` line. The full JSON views include `diagnostics: {errors, warnings}` arrays, including empty arrays. `check --json` and `counts --json` expose `citedRows` when present, with the same shape as `list --json`.

**Feeding `list` back into per-id commands:** an `id` is the cell as written. A comma cell (`30, 31`) is not a single issue: use `ids[]` (or `--expand`) and pass one id, or you get exit `2` naming the ids. A pure range cell (`7–20`) is accepted by `show` and renders the whole row.

`issuemd FILE` is not a shortcut: it exits `2` with `unknown command`. Every command takes only its own options (`issuemd <command> --help`); a stray option is exit `2`, not silently ignored.

<a id="show"></a>
## Read one issue

Default text `show` prints matching closed criteria once when the issue’s own displayed body already contains them. JSON and body-only reads keep both source views available.

### Two ways to read one issue

Use `list` to find the row and `show` to read its criteria. Use `list --with-body` to inspect several bodies in one read. Replace `F` with the ledger path and `ID` with an issue ID.

| Get | Command |
| --- | --- |
| Row IDs from the full list | `issuemd list F --json \| jq -r '.issues[].id'` |
| The same row IDs in a compact view | `issuemd list F --json --ids-only \| jq -r '.ids[]'` |
| Criteria for one issue | `issuemd show F ID --json \| jq -r '.criteriaItems[]'` |
| Row ID and `0` when `body.text` is absent | `issuemd list F --json --with-body \| jq -r '.issues[] \| "\(.id)\t\(.body.text \| length)"'` |
| Row ID and body text length | `issuemd list F --json --with-body --fields bodyText \| jq -r '.issues[] \| "\(.id)\t\(.body.text \| length)"'` |

`--ids-only` returns `{file, snapshot, ids}` with one ID cell per matching row. It requires `--json` and is mutually exclusive with `--with-body`, `--fields` and `--expand`.

```bash
issuemd show FILE 65                 # read with table row, line range and heading
issuemd show FILE 65 --body-only     # extract editable body text
issuemd show FILE 65 --label 'Acceptance criteria'  # English starter, if this is the body's actual label
issuemd show FILE 65 --label 验收判据                # Chinese canonical label
# For either label, a closed issue reads the table criteria; add --archived for the pre-close body.
issuemd show FILE 65 --json          # id/status/priority/summary/line/end + body.text (heading-inclusive) + body.content (body-only) + labels/labelBlocks + criteria/criteriaItems/criteriaBlocks
issuemd show FILE 65 --archived      # open or closed: the whole body, moved rounds (**外移记录** pointers) put back in place
issuemd show FILE 65 --label '复核记录（2026-12-01）' --archived  # one round, wherever it is now
```

`show --json` has no `row` object: the table fields (`id`, `table`, `status`, `priority`, `summary`) sit at the top level, so use `jq -e '.id'`, not `.row.id`. The full key list: `closeNotes`, `closeNotesComplete`, `id`, `table`, `status`, `priority`, `summary`, `line`, `end`, `body`, `labels`, `labelBlocks`, `sentenceLabels`, `criteriaBlocks`, `criteria`, `criteriaSource`, `criteriaItems`, `snapshot`, `diagnostics`, plus optional keys that appear only when they apply (for example `archivedEvidence`, `bodyUnavailable`, `criteriaUnavailable`).

The `snapshot` is always of the original ledger bytes, even when `show` or `list --with-body` expands a closed record in memory. Ledger `line`/`end` coordinates point into the ledger. A criterion block read from the archive carries `archiveFile` and `payloadLine` instead of a ledger `line`. A close note read through a closed-row record uses `recordPointerLine` instead of `line`; readers should check which field is present. When the record itself cannot be read, `show` and `list --with-body` report `recordUnavailable` and `closeNotesComplete: false`, rather than passing off unavailable history as empty.

A closed row's default criteria view is a single authoritative occurrence. `--occurrence 1` selects it; use `--archived --label NAME` to read and select occurrences in the archived body instead.

Each `closeNotes` item includes its owner's `id`. `show FILE '7–20' --json` lists all notes covered by the range row, in ID and key order. `show FILE 9 --json` lists #9's notes. `list --json --with-body` reports `closeNotes` and `closeNotesComplete` per entry, for the whole row by default or per ID with `--expand`. On an open issue, `beforeReopen: true` marks notes from before the latest reopen. Text `show` titles those notes `关闭复核记录 KEY（DATE，Ln，重开前）`.

A correction written with `close --supersedes` (round 40, #264) carries `supersedes: "ID.N"`, and the note it replaces carries `supersededBy: "ID.M"`; both frames are listed. Text `show` titles them `关闭复核记录 1.2（DATE，Ln，取代 1.1）` and `关闭复核记录 1.1（DATE，Ln，已被 1.2 取代）`, after `，重开前` when both apply. A relation `check` reports as W273 (other id, missing or later key, a key superseded twice) is not shown as a link: no `supersedes`/`supersededBy`, and `closeNotesComplete` is false. Read the latest unsuperseded note as the current conclusion.

`show FILE ID --archived` (no `--label`, text only: for JSON drop `--archived` and read `body.content`) prints the body, open or closed, exactly as `--body-only` did before its old rounds were moved to `<stem>.archive.md`; stderr names each expansion (`note: L<n> expanded from x.archive.md frame L<m>`). A pointer whose frame is missing exits `3` and names the check code; `--body-only` still prints what stayed.

With `--label NAME`, `--archived` searches that same whole body. Without it, a label that only a moved round has exits `1` and prints the command to run (`movedToArchive: true` in JSON). If some round cannot be read, a label found elsewhere is still printed, with a warning and `archivedIncomplete` in JSON.

`show --json` with moved evidence adds `archivedEvidence: [{file, sha256, lines, bytes, line}]` (`line` = the marker's ledger line, or `payloadLine` in the archive file for a closed body kept there; the text is not inlined). `find` also searches moved evidence, section and criteria frames (`where: "archive-file"`, `kind`); a section frame's hit has `id: null` and `section: "<title>"`.

A labelled block starts with a standalone `**标签**` line or a line that separates the bold label from its text with `:` / `：`; it ends at the next recognized label or heading.

- A bold sentence such as `**必须**先完成 A` is content, not a label.
- A whole bold sentence that opens a line (`**根因 A 已验证是「纯环境」**：…`, `**它依赖 PATH 里有 node。**`) still ends the block before it (criteria stop there), but it is not an addressable label: `show --json` (and `list --json --with-body` with label fields) lists it in `sentenceLabels`, and its lines fold into the previous non-criteria block. After a criteria block, or before any label, it keeps its own key, so `labels.验收判据` always equals the criteria. `--label` on it still reads it, with `note: **X** is a sentence, not a label`; `body --append --before` on it exits `2` (`'X' is a sentence, not a label; --before needs a label`). A sentence label carrying a round stamp (`<!-- issuemd:seq N … -->`) is a review head and stays a label. Sentence-like means: ends with `。！？.!?`, or, ignoring a trailing copy number (` 2`) and one trailing `（…）`, is longer than 12 characters or contains clause punctuation (`，,；;：:` etc.).
- **Never reuse a label within one body.** Appending `**复核记录**` every round is refused on the second append; give each round a dated or numbered label (`**复核记录（2026-12-01）**`, `**第三轮复核**`).
- A blank line followed by a list belongs to the current block; after a list item, prose ends the block unless a later item continues the same list (ordered number increasing, or the same bullet kind). W290 points out a possibly omitted later list without changing `criteriaItems`; `show` and `list --with-body` report it on stderr and include candidate locations in JSON `diagnostics.warnings`.
- `--label` on a label with nothing under it is exit `1` with "exists but is empty". A near miss (prefix, or ≤ 2 edits — ≤ 1 for names under four characters) prints `did you mean **X**?` and a pointer to `show FILE ID --json` (at most three lines); otherwise the body's labels are listed one per line. With `--json` both failures print an error envelope on stdout: `{ok:false, code:1, command:"show", id, label, error, candidates, suggestion?}`.
- `--label X` on a label that occurs more than once prints the first copy and says so on stderr: `note: **X** occurs N times in #ID (Lx, Ly); showing the first (Lx)…`, followed by the rename round trip. `--occurrence N` (1-based) reads the Nth copy of exactly that name instead (a second review of one day is named `… 2`: ask for that name); the same flag picks a copy for `body --before`, `--drop-block` and `--move-evidence`, whose duplicate refusals name it. `--json` adds `labelOccurrences: [lines]`.

The JSON views:

- `labels` and `paragraph` are flattened one-line summaries; `labelBlocks` and `paragraphLines` preserve the original Markdown lines, including fences and blank lines. `paragraph`/`paragraphLines` remain `--label`-only.
- `criteriaBlocks` is an occurrence-based array with 1-based absolute `line`, `label`, `kind`, and raw `lines`; it preserves repeated/empty canonical blocks and non-empty later supplements.
- `criteria` remains a flat compatibility string with `criteriaSource` (`table` for closed issues, `body` for open ones). `criteria` never changes.
- `criteriaItems` is the same content split into the original list items (semicolons stay inside an item).
- A flattened closed cell is split only when it starts with a list marker and every `；`-separated part continues the same list: all bullets, or numbers counting up by 1 with the same delimiter (`1. a；2. b`). A `；` inside a backtick code span never splits.
- Anything else (`甲；乙`, `1. a；3. b`) is one item, marked `criteriaJoined: true`.
- `preamble` and `preambleLines` are the body text **before** the first label (heading excluded, interior blank lines kept), which `labelBlocks` alone would drop.

Use `--body-only` when you need text ready for `--body-file`. For an open issue it emits the body without the heading or separator blank lines, ending with one newline. For a closed issue with one recognized kept-body archive, it emits the same normalized view (byte-identical to the open state), so the payload's framing blanks are trimmed; `show --json`'s `body.text` still carries the raw payload. `body.content` matches `--body-only` minus the final newline. A missing or borrowed body gives exit `1` with empty stdout. This mode cannot be combined with `--json` or `--label`.

A multi-id row may keep one body under any of its ids (a comma row under any listed id, a range row under any id it covers). `show` still finds it for the other ids, but says so: `body.id` is the issue the text belongs to, `body.inherited: true` marks a borrowed body, `criteriaFrom` names the owner, and text mode prints `note: the body shown belongs to #N`. `check` still reports E102 for an id with no body of its own.

<a id="explicit-dependencies"></a>
## Explicit dependencies

`issuemd relate FILE 2 --depends-on 8 --dry-run` previews an edge meaning **#2 depends on #8**. Apply the full S-I; add `--remove` to remove that precise edge. New edges require exact, live IDs and may not create a cycle. Closing, reopening and retiring issues do not erase their edges. A retired endpoint is not the same as a missing one.

```bash
issuemd list FILE --all --json --relations | node scripts/dependency-graph.mjs | dot -Tsvg -o dependencies.svg
```

Run the example from the issuemd checkout (or copy the script beside your project). Graphviz is optional and is not part of issuemd. `--relations` adds `relations` and `relationNodes` to the same `snapshot`; it does not require `--expand` and works with large shared rows. Status and priority filters apply to rows; edges stay visible, and their exact endpoints say whether they were selected. A damaged block or cycle is refused; see E135 in `check --json`. Edges come only from `relate`, not prose `#ID` references or priority.

## Read an orphaned section frame

When `check --json` lists a section in `archive.orphanFrames`, use its `key` and full `sha256`:

```bash
issuemd read FILE --orphan-section KEY SHA256 --json
```

JSON returns `payloadLines` and the archive location. Without `--json`, stdout is the payload itself, with a final LF. The frame heading supplies `title` as a hint; it does not prove where the section used to sit. This is read-only: no pointer is created or removed. A duplicate frame or a live section pointer with that identity is refused; for the latter use `read FILE "TITLE" --archived`.

### Read retired sections

`check --json` lists verified slots in `archive.retiredSections`, with their original titles, current lines, and exact proof keys and digests. Read the archived prose with `issuemd read FILE --retired-section KEY SHA256 [--json]`; JSON returns the ordered payload arrays in `parts`. For a unique title, `issuemd read FILE "### TITLE" --archived` also reads the retired content when there is no ordinary H3 match. With duplicate retired titles, it prints the exact choices. Ordinary headings and their `--occurrence` behavior retain priority.

<a id="counts"></a>
## Counts, filters and versions

- **`counts --markdown`** prints the same counts as one pasteable bullet (`- open N (…) · closed M`); `counts --json` also carries `byPriority: {open: {P0: n, …}, closed: {…}}` (each side sums to its table; "" is unset). `check --json` carries `references: {ceiling, tableMax, highWater}` — a bare `#N` counts as this ledger's reference (W271, reservation) only when `N ≤ ceiling`. `list` accepts repeated or comma-separated `--priority`/`--status` (a union); an unknown value is exit 2. **`--version`** prints the package version and the running build directory.

<a id="find"></a>
## find

`find` also searches close-note frames (`where:"close-note"`) and moved-evidence frames (`where:"evidence"`), reported under their owner id, and the frames in `<stem>.archive.md` (`where:"archive-file"`, with `kind`, `file`, and `line` counted in the archive file). With no hits it still exits `0` (an empty result, not an error); text output then prints `(no matches; scanned N rows, N bodies, N archives, N note/evidence frames, skipped N)` and `--json` carries `scope: {summaries, criteria, bodies, archives, archivesSkipped, frames, framesSkipped, archiveFrames, archiveFileSkipped, complete}` (the text line adds `N archive-file frames`). `complete:false` means an unreadable row, an unowned archive, a skipped frame or an unreadable archive file went unsearched — not that every line of the file was scanned (hand-written appendix prose, the preamble and the guide sections are out of `find`'s scope).
If a referenced companion is missing, cannot be located from stdin, or cannot be read at all, `archiveFileSkipped` is true. With partially searchable content (for example a bad frame, missing record member, or torn tail), verified hits remain and `archiveFilePartial` is true instead. Both set `complete:false`. Exit 0 means the search returned results, not that its coverage was complete. Companion gaps are reported even when there are hits: use stderr in text mode or W277/W278 in JSON `diagnostics`. No companion is needed for a ledger that does not refer to one.

Use `find FILE PATTERN --include-expunged` to search exact, uniquely recorded rows and their generated attachments. V2 hits are released after content and ownership verification. V1 hits use the legacy structural check; `searched` and `scope.complete` report coverage, and a v1 hit carries no content proof. Use `check --json` to inspect a v2 destination's per-ID proof states. Hits carry `where: "expunge"`, the recorded path as `file`, and the issue ID. `scope.expungeTargets` reports searched (with a match count), missing, skipped, or not searched. Missing and skipped exports make the scope incomplete, as does stdin, which supplies no ledger directory. The default search reports `scope.expungedTargetsNotSearched` when there are recorded exports. `check --json` can report the bounded table row count separately. An empty closed table is legal.
Export hits use `table: "expunged"`. Archive-file hits use that value for an exact retired owner after its row is gone. If a row still exists, its table determines the archive hit's category. `list` and `counts` read the tables. `check --json` reports bare destination IDs as numbers and suffix IDs as strings, for example `[27, "27b"]`.

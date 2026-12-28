# Changelog

## 0.2.0 — unreleased (draft)

> Draft release notes, kept current on `main` until the release is cut. The
> `latest` package is still `0.1.0`; release candidates (`0.2.0-rc.N`) go to
> the `next` tag. The 0.1.0 README and skill live at tag
> [`v0.1.0`](https://github.com/blrbiran/issuemd/tree/v0.1.0).

0.2.0 is a large release (more than 1,100 commits since 0.1.0). The ledger
format stays plain Markdown, and 0.1.0 ledgers read without conversion, but
several command, exit-code and library contracts changed. Read **Upgrade
notes** before you upgrade scripts or agents.

### Markdown boundaries and read views

- Blank list items can contain a following fenced block without taking ownership of the next top-level paragraph. Escaping the first backtick of a run no longer hides its remaining code opener or blocks repair of prose hashes next to literal backticks.
- A matching archive's historical frames reserve their exact issue numbers, including suffixes. `compact --closed-records` reports unreadable records and members as skips and binds its plan to the companion it inspected.
- A list item can contain a quoted fence, comment or raw HTML block without making its payload a hash repair target. A closed `<pre>` containing a literal fence delimiter can be supplied as an issue body without hiding the following issue or appendix.
- Body imports and appends recognize closed list-item fences and literal text in closed `textarea`, `script`, and `style` blocks. Hash repair preserves raw HTML in lists and quotes, and guide checks read real code spans. Allocation errors point to malformed hidden numbering records without releasing old IDs.

- A line-start HTML comment remains an HTML block through its closing line. A label on that line does not become a criterion, and hash repair preserves it. Standalone indented code does not open comments. Text around inline tags still participates in reference reservation and hash repair, unlike tag attributes and real HTML blocks.
- Hidden table examples are not index rows and are not repaired or converted by `adopt`. The legacy reservation read still protects IDs the older table scan reserved. Limits, guide boundaries and status declarations cannot be activated by a marker inside an enclosing literal block.
- `list --json --with-body` reports empty criteria explicitly on readable open bodies. `show --body-only` refuses a closed sibling's borrowed body; a normal `show` identifies its owner. Invalid criteria-file contents name their actual option.
- Status checks, conversion, dated review appends and reopening recognize the same supported label variants as the read views. `narrow` explains how to keep a review as one block or append several blocks separately.
- Default allocation avoids exact, unresolved existing references without jumping to faraway numbers or making an ambiguous skipped number reclaimable. A cited table or close history takes priority over prose. W271 shows the actual hidden record or incomplete archive before suggesting a refile preview.
- Number markers inside examples keep their historical reservations without becoming write locations. If a skipped ID is recorded only in a hidden example, verify its history and repair the marker before reclaiming it. The newer CLI should own writes to ledgers using the new archive and numbering rules.
- Standalone indented code is protected from hash repair. Closed HTML comments in supported list and quote forms cannot supply acceptance criteria. `list --open` selects the open table explicitly, `show` elides a proven duplicate criteria line on closed issues, and manifest receipts identify escaped titles and body overages per item.

### Reading moved rounds

- `show ID --archived` reads a body as if none of its rounds had been moved, for closed issues as well as open ones, and `--label NAME --archived` finds a moved round in it. Without `--archived`, a label that only a moved round has is reported as moved, with the command that prints it; it used to suggest another round's name.
- `show --json` lists a closed issue's moved rounds in `archivedEvidence` too, with `payloadLine` when the body is in the archive file.

### Archives that lack a frame

- `find` and `show` report evidence that a closed issue's archived body lost (W278, `scope.complete: false`), as `check` does. `check` no longer reads such bodies back when every frame is there, which makes it faster on large archives.
- When the companion is missing, `check` and `sync --archive-lost` judge the archives beside it by everything the ledger relies on: a record's members and the evidence frames an archived body names, not only the frames the ledger points to. They name what a sibling lacks. A sibling that lacks only such a frame blocks `--archive-lost`, and the message says how to keep the rest.
- `reopen` refuses (exit 3) when a record's criteria frame or a body's evidence frame cannot be read. A lost close note is named and keeps its pointer and W278, and no longer stops other issues from being archived. `close ID --criteria TEXT --replace-archived-criteria` drops a dead criteria pointer even when TEXT is the current cell.
- `check` no longer tests whether this process may write the archive: `compaction.probeDenied` is gone and `compaction.blocked` speaks only of the files. Writes still test it and exit 2.
- An `--occurrence` out of range, or a missed name, lists the same day's numbered reviews (`… 2`). An unknown option is answered for its command with the usage line.

### Changes since 0.2.0-rc.1

- Section deletion and archival refuse to cut an open Markdown HTML block or comment, including when the opening line is outside the selected range. Section restoration refuses to hide retained text or change the section's extent. The archived text is still readable.
- **Issue reads load only the companion content they need.** `show` and `list --with-body` skip the companion for locally available open issues and use one verified scan when they need it. Their companion diagnostics describe the requested content; `check` gives the full inspection. An unreadable closed record no longer looks like a missing appendix pointer.
- Archived prose keeps the same missing-ID and skip rules as inline prose. `check` locates archived references, and `sync` uses the same ID evidence instead of inferring actions from warning text.
- Batch close appends each issue's frame group in argument order, matching successful independent closes that select the same frames. A missing companion no longer looks like a missing member to the legacy record and evidence movers.

- **A ledger works without its archive file.** `close` used to refuse (and to
  offer flags that failed too); it now keeps the body, criteria record and note
  in the appendix, and `compact --closed-records` files them once the archive
  file is back. `check` reports the absence as the new advisory **W294**, so
  `--strict` passes. It stays W278 when the file is within reach: a matching
  archive beside the ledger, or a file git tracks that was deleted from the
  work tree (the message has the command that restores it).
- **No message recommends `sync --archive-lost` any more.** It cannot be undone;
  its help and the documentation still describe it.
- **A refused `close` names only flags that work** when the archive file is
  damaged.
- **An empty `list` exits 0** (was 1), in text, `--json` and `--ids-only`, as an
  empty `find` does. Read `rowCount` to tell whether anything matched.
- **A lost `archived-rows` marker no longer hides a moved row.** `show`,
  `reopen` and `new --id` find it in the archive file, and the next `expunge`
  or `reopen` writes the marker back. If the archive file holds several
  different rows for the id, none is picked: `check` (W278), `show` and
  `reopen` list them.
- **One damaged marker is one E133**, and `reopen` reports it instead of
  calling the row's destination unknown. An old `expunged-to` route no longer
  speaks for a row that is in the archive file or was reopened.
- **A name that cannot be a ledger's is refused by the preview too.** That is
  `.issuemd-*`, `*.archive.md`, `-->` or a control character in the name, and a
  name too long for the lock file beside it (over 233 bytes on most file
  systems). These used to fail only when applied, or with a stack trace.
  Reading such a file still works.
- **`unlock` and `check --verify-commits` follow a linked ledger** to the file
  itself, as every other command did.
- **`list --status` finds the rows wherever they stand.** It searches both
  tables (JSON `table` is `"all"`, each issue has its own `table`), also for an
  undeclared status; `--open`/`--closed` only narrow it. The refusals that asked
  for `--all` or `--closed` are gone. `expunge` no longer takes a closed row
  whose status is an open one (E112).
- **An id on the command line has one spelling.** `01` is refused everywhere
  (`expunge 01` used to move #1), and so is a list with an empty item
  (`1,,5`). A ledger that spells `| 01 |` itself is still read.
- **Options are read once.** `list` unites repeated `--status`/`--priority`
  wherever they stand; `--id -1` reaches the command's own check; an option
  without its value says so. A title that starts with one dash needs no `=`.
- **A backed-up body that cannot be read exits 3** from `show --body-only` and
  `--archived`, as `--label … --archived` did (was 1).
- **`find` is not complete over a damaged ledger.** `scope.complete` is false
  for errors found after parsing too (E106, E112, E131, E133, E135).
- **A manifest string with half a surrogate pair is refused** instead of being
  written as U+FFFD.
- `check` no longer suggests `compact --closed-records` for export records it
  would leave alone. `new` with a closed status names a `close` command that
  fits the criteria given. The help lists every manifest key.
- **The archive index is gone.** issuemd no longer writes or reads
  `<ledger>.archive.md.idx`; delete one an older build left. The
  `archive-index` ledger marker and `ISSUEMD_ARCHIVE_INDEX` have no effect.
  `counts` on a large archive is faster without it (398 → 274 ms at 23 MB).
- **An id is never retired on half a history.** `sync --expunged` refuses, as
  `--skipped` does, while the companion the ledger points into is missing or
  damaged; it used to accept ids only the companion accounts for. `check`
  (W282) then offers neither command.
- **`sync --fix-hashes` wraps hashes in titles**, in the table and in the
  heading at once.
- **Closing many issues at once no longer slows with the size of the ledger.**
  300 issues in one `close FILE ID ID…`: 22 s and 1.3 GB before, about 1 s and
  190 MB now; same bytes. Issues that need the whole ledger around them (notes
  already in the appendix, a comment left open) still go one by one.
- **The "no longer reserved" note of such a close is one line**, and its line
  numbers are those of the ledger as it is, not of a file nobody has seen.
- **An issue with only a heading can be closed.** `--criteria` or
  `--no-criteria` used to end in an exception.
- **A close with a note and several criteria is always filed.** With the
  appendix above the closed table the two records used to stay in the ledger;
  `compact --closed-records` files those already there.
- **`check` notes a companion that git does not know** while the ledger is
  tracked, with the `git add` command. A note only: `--strict` is unchanged.
- **Long criteria of a fixed issue are kept once.** Closing files them in the
  companion and the closed row says `3 criteria (full text in archive)`.
  `show`, `list --with-body`, `reopen` and corrections read the whole text;
  plain `list` gives the short one. Criteria up to 120 bytes and closing
  reasons stay in the table. `compact --closed-records` shortens the rows of an
  older ledger, and `check` prints that command while it would save 4 KiB or
  more (`compaction.closedRowBytes`). Without the companion the criteria cannot
  be read, as was already true of bodies: commit both files.
- **`expunge` takes ranges.** `expunge FILE 450-498` moves the closed rows in
  the range and names what it left (`leftInRange`).
- **Quieter reads.** Missing issue numbers (W282) are reported by `check` only,
  and a deleted rc.1 export file no longer raises W287.
- **Rename or copy the two files and you are done.** The companion belongs to
  the ledger that names its frames; line 2 (`ledger=…`) is a record that the
  next archive write updates. Nobody edits a header by hand any more, and
  `archive --adopt` is gone. When only the ledger was moved, `check` names the
  file to copy. A row without a record is no longer reported as "not one table
  row" there.
- **A moved row is still a closed issue.** `list --closed`, `list --all`,
  `counts` and `check` include the rows `expunge` moved, with `archiveFile` in
  JSON; `show` and `find` call them `closed`. When the companion cannot be read
  the total still holds and `counts.closedUnreadable` and `unreadableRows` name
  the gap.
- **A new ledger takes the language of the body's labels.** `new --body-file …
  --create` (and a manifest) with `**Acceptance criteria**` under a Chinese
  title starts an English ledger, so it no longer opens with W293. A `--status`
  word still decides first; without labels the title and criteria do.
- **The first `compact --closed-records` no longer slows with the square of the
  ledger.** 800 kept bodies: 57 s before, under 3 s now; same bytes. `expunge`
  shares the code.
- **One companion file.** `expunge FILE ID…` moves closed rows into
  `<stem>.archive.md` beside their closed records. `show` reads such a row,
  `reopen` puts it back, and other writes print that `reopen` command. It
  takes no `--to`, and `expunge --relocate`, `sync --repair-export` and
  `find --include-expunged` are gone with the export files. rc.1 does not
  know the new `row` frames (its `check` reports W277): upgrade every writer
  before you run `expunge`.
- **Files rc.1 exported stay yours.** They are plain Markdown; keep them. The
  ledger still names the file for each id. issuemd no longer opens, verifies or searches them, so W291 and
  E134 are gone. `compact --closed-records` shortens the long
  `expunged-to:v2` lines.
- **One command migrates an old ledger.** `compact --closed-records` also
  moves bodies that `close --keep-body` left in the appendix.

### Compatibility promise

Stable 0.2 releases read two formats: the one 0.1.0 wrote, and the 0.2 closed
records with their companion file. Formats only development builds and release
candidates wrote are readable now without a long-term promise; `issuemd
compact FILE --closed-records --dry-run` moves a ledger off them.

### Upgrade notes (breaking)

- **Node.js 22 or later.** `engines` is `>=22` (0.1.0: `>=20`). CI runs Node
  24 and replays the golden corpus on Node 22.
- **Library API is a small facade.** The package root exports `run(argv)`,
  `query(command, file, options)`, `VERSION` and the JSON result types. The
  0.1.0 parser, checker, ID and I/O exports (`parseLedger`, `checkLedger`,
  `scan`, `IdSet`, `writeAtomically`, …) are internal now. `query` returns
  `{ ok, data | error, stderr, code }` and refuses stdin inputs. See
  [docs/library.md](docs/library.md); the public declarations are frozen in
  [api/issuemd.d.ts.snap](api/issuemd.d.ts.snap).
- **`check --json` reports diagnostics once.** The top-level `errors` and
  `warnings` arrays are gone; read `diagnostics.errors` and
  `diagnostics.warnings`, as in every other read view.
- **`sync --criteria-items` and W274 are gone.** `close` records the item list
  itself, and `compact --closed-records` files the records an older ledger
  keeps in its appendix: a valid one unchanged, one whose cell changed since
  is dropped and named (`staleCriteriaRecords` in `--json`). To change item
  boundaries, use `close ID --criteria` or reopen the issue.
- **`close --notes-to-archive` and `compact --close-notes` are gone.** `close`
  files every note of a closed issue in its record, and `compact
  --closed-records` does so for issues closed earlier. An ID that shares its
  closed row with others is skipped and named with the `split` command that
  gives it a row of its own; one with lost-archive lines is skipped too. Notes an older build
  moved on their own stay readable and are merged by the same command.
- **`close --criteria-to-archive`, `--criteria-manifest` and `--summary`, and
  `compact --criteria-manifest` are gone.** A closed row keeps its criteria
  cell; shorten a long one with `close ID --criteria "TEXT"`. Cells an older
  build moved keep reading in full, and `compact --closed-records` files them
  in the row's record.
- **Exit codes.**
  - `1` now means the named target does not exist (issue ID, section, heading,
    archived frame), and every command decides this before it reads other
    inputs. A missing `--body-file` for a missing ID is exit `1`, not `2`.
  - `4` now covers a stale preview as well as changed content: the ledger
    changed (E130), or the preview token, file, operation or inputs no longer
    match (E132), or the write lock changed. The JSON envelope carries a
    `reason`; see the
    [exit 4 recovery table](skills/issuemd/references/concurrency.md#exit-4-recovery).
- **Reviewed writes use the preview's token.** `--dry-run` prints a `next:`
  command whose `--if-unchanged S-I` binds the file identity, the operation,
  its target and its input bytes (`--if-plan TOKEN` for manifest and
  multi-step plans). A preview of one copy of a ledger no longer applies to
  another copy. A bare `S` still checks ledger content only. Destructive
  forms (`prune`, `expunge`, `compact`, batch manifests,
  `sync --expunged`, …) require a preview first.
- **`close` keeps records in a companion file.** Where archive writes are
  supported (not on native Windows, where companions are read-only), the
  default `close` writes the body backup, criteria record and close notes as
  frames in `<stem>.archive.md` next to the ledger and leaves one hidden
  pointer in the closed row. Commit the companion with the ledger. `show`,
  `list --with-body`, `read` and `find` read it back; `reopen` restores the
  body byte for byte. Older ledgers: `issuemd compact FILE --closed-records
  --dry-run`.
- **Write gate.** A write that would introduce a new structural-integrity
  problem is refused with exit `3` and no change. A new content warning is
  written and printed (`warning:` lines in text mode). The classes live in one
  registry; `check --strict` fails on everything except the advisory set
  listed in `issuemd --help`.
- **Diagnostic messages no longer repeat their own line number.** Text output
  prints `Lnn` in front, and JSON has `line` (and `column` where it applies).
  Parse the fields, not the message.
- **Raw HTML in a body is not Markdown structure.** Lines inside a raw HTML
  block (`<pre>`, `<div>`, `<details>`, …) are not labels, status lines or
  criteria items, but the block still ends a criteria list. A body input that
  ends inside an unclosed comment or raw HTML block is refused (exit `2`).
- **Only a code fence hides a heading.** A Markdown heading outside a fence is
  ledger structure for every command, even inside raw HTML or a comment. When
  a renderer would hide such a heading, `check` reports W292 (raw HTML) or
  W262 (comment) and names it; `adopt` refuses a source with such a block.
  Quote example headings in a fenced code block.

- **One unavailable file is one diagnostic.** A missing or unreadable
  companion archive is a single W278, in text and `--json` alike. Such an
  entry has `file` and `ids` (all affected issues) instead of `id`;
  `strict.failures` carries them too.

### New commands and options

- Reading: `find` (search, including archived frames),
  `list --all`, `list --json --with-body [--fields]`, `list --json --ids-only`,
  `list --relations`, `show --archived`, `show --body-only`,
  `read FILE "TITLE" --archived`, `counts --markdown`, `--version` (prints the
  build directory and source commit).
- Editing: `criteria` (set, add, edit or remove items), `narrow` (record a
  review, optionally with new criteria or status), `body --append`,
  `body --move-evidence`, `body --relabel`, `body --drop-block`,
  `status` and `priority` on several IDs at once, `relate --depends-on`.
- Batches: `new --from-manifest`, `body --from-manifest`,
  multi-ID `close` with notes manifests.
- Size and history: `limits` (per-ledger W201 thresholds), `body --to-archive`
  / `--from-archive`, `section --to-archive | --from-archive | --drop`,
  `compact` (one previewed plan for bodies and sections, or for
  closed records), `prune`, `expunge` (move closed rows into the companion;
  `show` still reads them, `reopen` brings them back).
- Maintenance: `sync --criteria-labels`, `--merge-nearby`, `--fix-hashes`,
  `--blank-lines`, `--archive-lost`, `--expunged`, `--skipped`,
  `--statuses --add`, `--appendix-strays`; `unlock` for a
  stale write lock.
- Every write accepts `--json` and returns a one-line receipt envelope.
- Starting a ledger: `new FILE --title T --create` lays out the starter
  ledger and files the first issue — English (`TEMPLATE.md`), or Chinese when
  the title, `--criteria` or `--status` is Chinese; an existing empty file needs no
  flag; `new FILE --from-manifest M --create` starts one with a batch. On a
  missing file, a preview shows the ledger it would start (noting first that
  the path is new; `creates: true` in `--json`) and its next command carries
  `--create`; an apply without `--create` is refused with the same command
  plus `--create`. An input error is reported as itself, and a path where no
  ledger can start names what blocks it (a missing directory, an archive or
  lock name, an existing archive). 0.1.0 printed a template copy command.
- `adopt --status-class NAME=open|closed` sets the class of a status word the
  conversion adds (see Ledger compatibility).
- `new --criteria TEXT | --criteria-file PATH|-`, and `criteria` in a
  `new --from-manifest` item (a string or an array of strings), write the
  acceptance criteria at creation.

### Diagnostics

- Many new codes (W2xx for content, integrity and advisory findings; E1xx for
  errors). Every code, its class and its fix are listed in
  [check-codes.md](skills/issuemd/references/check-codes.md).
- `check` reports ID gaps (W282), unknown references (W271) and why a number
  is taken (expunged, skipped, registered). A suffixed reference such as
  `#646e` names a part of #646 and is not reported when #646 is tracked and
  has no suffixed rows (dogfood #320).
- E120 names the next step: `new` for an empty file, `adopt --dry-run` for a
  Markdown ledger in another layout.
- E112 for a row in the wrong table (its status's class) names the command
  that moves it: `split` first for a row of several ids, then `close` (with
  `--no-criteria` only when the body records no criteria) or `reopen`. The
  command is a separate `next` field (`--json`), not part of the message.
- `check` summarises warnings by bucket (`format`, `artifacts`, `strict`,
  `other`) and prints ledger size and body budget.

### English ledgers

- The starter is English throughout: `## How to use`, `## Statuses`,
  `## Index`, `## Closed`, `## Details`, `## Appendix`, the `Status | P |
  Summary | Criteria` headers, English status words and body labels, and
  English text for everything issuemd writes (archive pointers, close
  reviews, criteria records, `(full text in archive)`, `Criteria at close`).
- Two layers: what the CLI says is English for every ledger (including
  `adopt`'s report and `list`/`show` notes); every word that names something
  in the ledger — a section, column, status or label — is spelled the way the
  ledger spells it. Diagnostics and receipts in an English ledger say
  `Appendix`, `Details`, `**Archive pointer**`.
- One declaration decides a ledger's language: the
  `<!-- issuemd:statuses:begin english -->` marker. Writes spell generated
  text in that language; reads accept both spellings, so older and mixed
  ledgers keep working.
- A heading, column or label is the same in either spelling, in any ledger:
  `## Appendix` in a Chinese ledger is its appendix, and a second heading of
  the same role, however spelled, is E112.
- Format words spelled in the other language (the 2026-12-14 template's
  Chinese headings, English labels in a Chinese ledger) read as before;
  `check` notes them with the advisory W293, and `adopt` gives headings,
  table headers, the guide block and body labels the ledger's spelling. Tool
  records (archive frames, kept bodies, pointers) keep theirs.
- `adopt` on a ledger without a declaration writes English unless the input
  reads as Chinese (Chinese in an H1/H2, a table header or a status cell).
- `new` on an empty or missing file chooses the starter's language from
  everything it was given: title, status, `--criteria`, `--criteria-file`
  and manifest items. A starter status word decides first.
- `show --label` reads a closed issue's criteria from the table for the
  label or column name in either spelling.
- Text issuemd writes into an English ledger or its companion is English on
  every path: `rename` of a closed issue whose body stays in the Appendix,
  a companion's header, and the frame headings a `close` or
  `compact` preview shows.
- A message names a section as the ledger spells it, so a ledger with an
  English declaration and Chinese headings reads `## 附录` in `sync`, `close`
  and `list --all` output, as `check` does.

### Duplicate sections

- `adopt` merges a role that is there twice — `## Appendix` and `## 附录`,
  two `## Details`, two `## How to use` — into the first: the later text
  moves to the end of the first section, in order, and the heading goes. It
  used to call a ledger with two appendices canonical, or refuse the second
  section's text as lost. Two status sections are still refused.
- `check`'s E112 `Duplicate section` and W266's duplicate appendix carry
  `next: preview the merge with issuemd adopt FILE --dry-run`. When a
  comment or raw HTML block hides one of the headings, the step first says
  how to unhide it (adopt does not move a hidden heading), then the preview.
- Every write into the appendix takes its target from one gate: `close`,
  `reopen`, `prune`, `body --move-evidence` and `sync --archive-lost`
  refuse two appendices, or a hidden one, with the
  same sentence and exit 3 (`reopen`, `prune` and `close --keep-body` used
  exit 2; `sync` used to write into the first appendix). A
  plain `close` that writes nothing into the appendix is no longer stopped by
  a second one (it used to fail with "Archive pointers need exactly one
  visible ## Appendix").
- `adopt` keeps a literal `<!-- issuemd:appendix:auto -->` that a fence,
  comment or raw HTML block hides when it merges a duplicate appendix (it
  was dropped as if it were the marker).
- On a ledger that needs no conversion, `adopt` says how many `--strict`
  warnings remain in its text instead of "already a canonical ledger".
- With two appendices, or a hidden one, everything under an appendix is
  still read: `check` no longer reports intact close notes as W273
  or their companion frames as orphans (W279), and
  `show` lists the close notes. Instead, every write that would change the
  appendix is refused at commit with the appendix sentence, exit 3 — moving
  close notes out, `compact --closed-records` (it used to skip each id)
  and the rest. `rename` still retitles kept bodies in
  every appendix; `sync --fix-hashes` skips the appendix's lines and repairs
  the bodies. `body --move-evidence` refuses an ambiguous appendix with exit
  3 (it used 2).
- A close note a comment or raw HTML block hides is reported once, by
  W262/W292 with how to unhide it, not again as W273; writers held up by a
  close note say the same: how to unhide it, or
  `W273 at Lx (#N): close note history is damaged (…); repair it first`.
- When an ambiguous appendix also holds damaged close notes or moved
  evidence that does not prove itself, writers give the appendix sentence
  first (merging may move the lines the damage would name). `expunge` and
  `sync --appendix-strays` refuse a second appendix with that sentence too
  (they reported evidence damage, or skipped with `ambiguous-appendix`).
- `expunge` is no longer held up by another issue's damaged close note.
  Moving notes that lie after damaged history names the damage (W273)
  instead of a bare conservation failure.
- `sync --fix-hashes` repairs the bodies above damaged close-note history
  and skips the rest (it refused); it still refuses damage outside every
  appendix.
- `show` reads a closed record's body while a `<pre>` or comment hides the
  appendix heading (it said "no body kept"); a record that cannot be read
  says so instead of "(closed, no body kept)".
- Damaged close-note history is protected on the bytes a write produces:
  `compact --closed-records` no longer moves another issue's close-note or
  body pointers out of it (it did, exit 0). Moves above the damage, closes
  whose notes go into records, and writes that tidy blank lines at the end
  of the file are no longer refused. A refusal names the damage in one
  sentence (`W273 at Lx (#N): …`) instead of a bare conservation failure.
- A whole close note a raw HTML block or comment hides is named W292/W262 in
  write receipts and `sync --fix-hashes` skip reasons, as `check` names it
  (it said W273).
- A comment that opens a line (`<!--` after at most three spaces) is an HTML
  block: a lone tag right after it starts a raw HTML block that hides what
  follows (it was taken as paragraph text). A comment opened after paragraph
  text is inline: a lone tag after it stays paragraph text (it hid what
  followed).
- `<!-->` and `<!--->` are complete (empty) comments: they no longer hide
  everything after them. A line that closes a comment and opens another
  (`b --> x <!-- c`) leaves the new one open, as any other line does. Every
  reader decides this with one rule.
- `--!>` ends a comment, as browsers end it. A line-start comment it ends on
  a line without `-->` leaves its HTML block open up to the next `-->`.
- A code span cannot cross an HTML block: a line that starts one (a `<div>`,
  a line-start `<!--`, …) ends the paragraph, as CommonMark parses blocks
  before inline code. A `<!--` line inside what looked like a multi-line code
  span now opens a comment that hides what follows up to its `-->`.
- A lone closing raw-text tag (`</pre>`, `</script>`, …) is read as the start
  of an HTML block by every reader (one of them read it as text).
- reopen: a criteria label on a line that closes an earlier comment is
  promoted; the new criteria block goes above that comment (it fell back to
  keeping both blocks).

### Smaller companions

- A close with one plain criterion writes no criteria items record: the
  closed table's cell is the whole record. Several items, `；`-joined items or
  a cell that cannot read back the same item still get one.
- An empty generated body skeleton is not backed up on close.
- `reopen` fills a body without criteria (or with one empty criteria block)
  from the closed table, with no history line; `Criteria at close` is added
  only when the body keeps different criteria.
- A closed cell means criteria after `Fixed` and a closing reason after any
  other closed status. `reopen` brings a reason back as `**Closing reason**`
  (`**关闭理由**`), never as criteria history, so it no longer raises W285;
  `close` reports a criteria override only for criteria.
- A close without criteria is refused with two commands: record a
  conclusion with `--criteria 'TEXT'`, or close without one with
  `--no-criteria`. W261 suggests `issuemd criteria FILE ID --criteria 'TEXT'
  --dry-run`.
- Review tokens of `close` with an open ID and `--note` changed with the
  smaller plan; previews made by an older build are refused as stale (exit
  4) and must be re-run.

### Ledger compatibility

0.1.0 ledgers open unchanged. issuemd adds hidden markers (`<!-- issuemd:… -->`)
only when a command needs them: allocation high-water, expunged and skipped
IDs, limits, archive pointers and review stamps. Do not edit them by hand. A
0.1.0 writer does not understand companion frames: keep every writer on one
version.

`adopt` keeps a ledger's own status words. A word in the status column that
the vocabulary lacks (`待处理`, `进行中`, `已上线`) stays on its row and is
added to `## 状态口径`. Its class comes from `--status-class`, a starter
word (`Fixed`), a short list of common words (`已完成`/`done` closed,
`进行中`/`todo` open), or else the tables: closed when every issue it decides
has a closed copy, otherwise open. One row decides each issue's status: a
copy in a closed table outranks the index, so an issue already in 已关闭 is
not reopened by a stale index row (only a known open word written in its
closed copy reopens it, with a decision). Letter case and emphasis are
neutral; any other rewrite keeps the cell as `原状态：…`. A guessed class
comes with its correction: `--status-class` before the write (names match in
any letter case); after it, the 状态口径 row, then `check`, whose E112 names
each row's move (close repairs its own issue's misplaced row; split keeps
the row's E112 on its pieces). 0.1.0 rewrote such words to `未决` /
`未分类`, which reopened finished issues. Leftover table columns now go
under `**原表格列**`; only criteria go under `**原表格判据**`.

A first conversion reads a table with an id column and a `状态` column under
any heading (`## 问题列表`, `## Bugs`, under the H1, or none), not only
under `## 待处理`-style headings; files that already have a canonical index
keep the heading rule. A table with an id and a `状态` column but no summary
column is named (it needs a `摘要` column) instead of passing silently.

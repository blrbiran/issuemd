---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

`issuemd` keeps three places in agreement: the status table, the body blocks, and the criteria. It is a ledger tool only — it has no generic Markdown editing verbs, so every command below is about issues.

The rule that matters: **never hand-edit a ledger.** A ledger has structure; use the command that changes all affected places at once, then prove it with `check`. That includes body prose: `issuemd body` replaces an open issue's body through the same gate.

## Check the tool first

```bash
command -v issuemd && issuemd --help >/dev/null
```

If it is missing:

- `npm install -g @blrbiran/issuemd` (Node.js 20+).
- **Inside an issuemd checkout**: `npm ci && npm run build && npm link` (or run `node dist/bin/issuemd.js` directly).

If neither works, fall back to `lilmd` + a manual consistency pass, and say so once. Don't burn turns reinstalling.

Starting a brand-new ledger? Copy the packaged `TEMPLATE.md` (it already passes `check`) and add the first issue with `issuemd new`.

## The loop

### 1. Survey

```bash
issuemd list FILE               # open issues: id, status, priority, summary
issuemd list FILE --status 未决
issuemd list FILE --closed      # the closed table; text output includes 判据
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

`list` counts rows, `counts` counts ids: a `7–20` row is one row and 14 issues. Use `--json` (`count`, `issueCount`) or `--expand` when you need ids.

`--with-body` reads every issue from one snapshot; use it instead of one `show` call per issue. By default each entry carries only:

- the row fields (`id`, `ids`, `count`, `status`, `priority`, `summary`);
- `body.content` (ready for `body --body-file -`) plus `body.line`, `body.end` and `body.id`; a unique kept-body archive adds `body.archived` and `body.lineCount`; a body backed up to `<stem>.archive.md` instead carries `body.source: "archive-file"`, `body.archiveFile`, `body.sha256` and archive-file coordinates `body.frameLine`, `body.payloadLine`, `body.payloadEnd` — no `body.line`/`body.end`, which always mean ledger lines, and a pointer whose frame cannot be read gives `bodyUnavailable {source, id, archiveFile, pointerLine, problem}` instead;
- `criteria`, `criteriaItems` and `criteriaSource` (and `criteriaJoined` when it applies).

The other views are opt-in: `--fields labels,labelBlocks,criteriaBlocks,preamble,bodyText` (any subset; `bodyText` adds `body.text`), or `--fields all`. `--fields` needs `--json --with-body`. On an 867 KB ledger the default output went from 3.1 MB to 0.87 MB, so ask only for the views you will read.

An unknown `--status` word is exit `2` (with the vocabulary listed); a closed status on the open table tells you to add `--closed`. An undeclared status that actually appears in the ledger is still filterable so you can inspect it, but stderr warns W220. `check` / `counts` text summaries include every open-table status, including undeclared words, so the buckets do not silently omit them. A priority that occurs only in the other table gets the parallel `add --closed` / `drop --closed` hint. If stderr says some table rows **could not be read**, the result is incomplete — run `check` and fix those rows first. If `check` itself would fail, `list`/`counts`/`show` still exit 0/1 but print a `note: 'issuemd check' reports N error(s) …` line. Their JSON always includes `diagnostics: {errors, warnings}` arrays, including empty arrays. `check --json` and `counts --json` expose `citedRows` when present, with the same shape as `list --json`.

**Feeding `list` back into per-id commands:** an `id` is the cell as written. A comma cell (`30, 31`) is not a single issue: use `ids[]` (or `--expand`) and pass one id, or you get exit `2` naming the ids. A pure range cell (`7–20`) is accepted by `show` and renders the whole row.

`issuemd FILE` is not a shortcut: it exits `2` with `unknown command`. Every command takes only its own options (`issuemd <command> --help`); a stray option is exit `2`, not silently ignored.

### 2. Read one issue

```bash
issuemd show FILE 65                 # read with table row, line range and heading
issuemd show FILE 65 --body-only     # extract editable body text
issuemd show FILE 65 --label 验收判据  # just that labelled block (closed issue: the table criteria;
                                      # add --archived to read the archived pre-close body)
issuemd show FILE 65 --json          # row + criteria + body.text (heading-inclusive) + body.content (body-only) + labelBlocks + criteriaBlocks
```

A labelled block starts with a standalone `**标签**` line or a line that separates the bold label from its text with `:` / `：`; it ends at the next recognized label or heading.

- A bold sentence such as `**必须**先完成 A` is content, not a label.
- A whole bold sentence that opens a line (`**根因 A 已验证是「纯环境」**：…`, `**它依赖 PATH 里有 node。**`) still parses as a label key — the syntax is unchanged — but `show --json` (and `list --json --with-body` with label fields) lists it in `sentenceLabels`, and `--label`/`--before` on it print `note: **X** is a sentence, not a label`. Sentence-like means: ends with `。！？.!?`, or, ignoring one trailing `（…）`, is longer than 12 characters or contains clause punctuation (`，,；;：:` etc.).
- **Never reuse a label within one body.** Appending `**复核记录**` every round is refused on the second append; give each round a dated or numbered label (`**复核记录（2026-12-01）**`, `**第三轮复核**`).
- A blank line followed by a list belongs to the current block; after a list item, prose ends the block unless a later item continues the same list (ordered number increasing, or the same bullet kind).
- `--label` on a label with nothing under it is exit `1` with "exists but is empty". A missing label lists the body's labels and, for a near miss (prefix or ≤ 2 edits), `did you mean **X**?`. With `--json` both failures print an error envelope on stdout: `{ok:false, code:1, command:"show", id, label, error, candidates, suggestion?}`.
- `--label X` on a label that occurs more than once prints the first copy and says so on stderr: `note: **X** occurs N times in #ID (Lx, Ly); showing the first (Lx)…`, followed by the rename round trip. `--occurrence N` (1-based) reads the Nth copy instead; the same flag picks a copy for `body --before`, `--drop-block` and `--move-evidence`, whose duplicate refusals name it. `--json` adds `labelOccurrences: [lines]`.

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

### 3. Change state — only with a ledger verb

```bash
issuemd new    FILE --title "…" --priority P2              # id defaults to max+1; status 未决
issuemd new    FILE --title "…" --body-file body.md        # body.md: text *under* the heading
issuemd criteria FILE 57 --criteria "New acceptance criterion" # edit an open issue without closing it
issuemd criteria FILE 57 --criteria-file list.md           # several criteria: a list, one item per line
issuemd narrow FILE 57 --criteria "Narrowed" --status 部分解决 --note "retest passed"
                                            # narrow criteria + status + dated review note in one write
issuemd body   FILE 16 --append --body-file retest.md      # append a paragraph atomically
issuemd body   FILE 16 --append --before 验收判据 --body-file retest.md
                                                          # insert before that label, criteria untouched
issuemd close  FILE 57                                     # the usual close: promote 验收判据; a prose body is backed up to FILE's <stem>.archive.md, then deleted
issuemd close  FILE 57 --keep-body                         # keep the body in 附录 instead (reopen restores it)
issuemd close  FILE 57 --drop-body                         # delete the body with no backup, on purpose (git keeps history)
issuemd close  FILE 57 --status 延后 --criteria "owner: 转设计" --keep-body
issuemd close  FILE 57 --no-criteria --drop-body           # empty criteria cell and delete the body, deliberately
issuemd close  FILE 57 --note "Review passed" --dry-run     # preview note key, digest and plan
issuemd close  FILE 57 --note "Review passed" --if-plan TOKEN # apply that exact plan
issuemd close  FILE 57 --note-file review.md               # multiline review, or - for stdin
issuemd limits FILE --body-bytes 40960 --body-lines 600     # project-specific W201 thresholds
issuemd limits FILE --clear                                # restore defaults
issuemd status FILE 56 部分解决                            # open→open or closed→closed only
issuemd status FILE 56 57 58 观察                          # several ids: one write, one snapshot; any bad id → nothing written
issuemd reopen FILE 57 --status 观察                       # default 未决; restores a kept or backed-up body
issuemd reopen FILE 57 --skeleton                          # only when the backed-up frame is missing: reopen with a skeleton
issuemd rename FILE 16 "new summary"                       # table + body title + archive heading
issuemd body   FILE 16 --body-file new-body.md             # replace an open issue's body text
issuemd body   FILE 16 --append --body-file retest.md      # append a paragraph atomically
issuemd priority FILE 16 P1                                # P0–P3 or ""
issuemd priority FILE 16 17 P1                             # several ids in one write (ids already at P1 are skipped)
issuemd split  FILE 24                                     # `20, 24, 29` → three rows (no bodies invented)
issuemd prune  FILE 57 --dry-run                          # preview deleting one kept-body archive
issuemd prune  FILE 57 --confirm --if-unchanged SNAPSHOT  # then delete exactly that archive
issuemd prune  FILE 57 --to-archive --dry-run             # or move that kept body into <stem>.archive.md (reopen still works)
issuemd read    FILE "复核记录" > review.md                # export a custom section verbatim…
issuemd section FILE "复核记录" --drop --dry-run           # …preview deleting it (lines, bytes, guide refs)
issuemd section FILE "复核记录" --drop --if-unchanged S    # …then delete exactly that preview
issuemd section FILE "### 旧小节" --drop --dry-run         # one H3 subsection inside 附录
issuemd body    FILE 57 --drop-block 根因                  # delete one non-criteria label block
issuemd body    FILE --from-manifest m.json --dry-run      # several bodies, one plan (see below)
```

Every one of these is atomic and supports `--dry-run` (a unified diff, one hunk per changed region). Use `--dry-run` first whenever the file is not a scratch copy.

Writes preserve the source file's BOM, line endings and final-newline byte exactly — an existing file without a trailing newline keeps that. `TEMPLATE.md` ends with one newline, so a ledger copied from it is POSIX text from the first write; a ledger created by hand without a final newline is left as-is rather than silently gained one.

- **`criteria` edits the acceptance criteria of a single open issue.** `--criteria` takes one nonempty Markdown line as body text; `\|` remains two literal characters in the body. For several criteria use `--criteria-file PATH|-` with a list (one item per line). Use `--dry-run` to review the exact replacement. If criteria ownership is unclear, review and replace the body with `body --body-file` instead.
- **`narrow` does the three semantic edits of a review round at once** — replace the criteria (`--criteria` or `--criteria-file`), move the issue to another open status (`--status`), and leave a dated `**复核记录**` before the criteria (`--note` or `--note-file`). It refuses closed issues (use `close`), competing/ambiguous criteria, closed statuses, and notes that contain labels or headings. All three are one atomic write with `--dry-run`.
- **Removed criteria items are always named (W276).** `criteria` and `narrow` never refuse narrowing, but report what went:
  - text mode prints `warning: removed N of M criteria items for #ID: …`;
  - `--json` adds `{code:"W276", id, line, message, removed:[…], from, to}` to `warnings`;
  - `--dry-run` also prints `criteria items: A → B` when the count changes.
  - "Removed" means no counterpart: W276 appears only when the item count drops. Rewording an item (same count) prints `note: reworded N criteria item(s) for #ID: 'old' → 'new'` and `--json` adds `criteriaChanged: [{id, from, to}]`; it is not a W276.
  - Feeding `show --json`'s `.criteria` (the flat `；`-joined string) back into `criteria --criteria`/`narrow --criteria` is safe only when the split is provable by the same rule as `sync --criteria-items` (starts with a list marker, every part continues the same list, no cut inside inline code): then it is written as the list and the report says `note: split flat criteria into N items` (also on `--dry-run`). Anything else is one item, and W276 names what the collapse removed — prefer writing the items to a file and passing `--criteria-file`.
  - W276 exists only at write time; `check` never reports it.
- **`body --append --before LABEL`** inserts a block before a unique visible label without touching the criteria. Give the incoming block its own label (`**复核记录**：…`); unlabeled text is wrapped in a `**复测记录**：` label when it goes in with `--before`, or at the end of the body right after the criteria block (at the end after any other block it simply continues that block), and a bold heading on the first line is folded into that label (never left as an empty parent). A missing label lists the nearest candidate (`did you mean …`) and the available labels one per line; an ambiguous label is refused. An append that would make an existing label appear a second time is refused — that would leave the label unaddressable for every later `--before`; rename it, use a different label before the block, or replace the body. `Q`/`A` dialogue is exempt (it may repeat).
- **`body --body-file` names what it drops.** A whole-body replacement reports, in both `--dry-run` and the real write:
  - `body blocks: +a -b (labels…)`, and for any non-empty block that disappeared a `removed non-empty block(s)` warning — visibility, not a gate: a deliberate trim still works;
  - removed criteria items as W276 (`warning: removed N of M criteria items for #ID: …`; the `--json` shape is above);
  - `warning: duplicate label **X** in #ID (Lx, Ly)` when the new body repeats a label.
  - Removing **all** criteria items is refused (exit `2`) unless you pass `--drop-criteria`; that write still emits W276 with an "on purpose" message.
  - `body --append` never drops blocks.
- **`body FILE --from-manifest PATH`** replaces several bodies in one commit. Every id must be a unique open issue with one body. The batch is proved to touch nothing outside the selected bodies (archives and link-reference targets included) and writes nothing when it fails. One plan covers the batch.
  - Each item takes `id`, `file` (relative to the manifest), and optionally `"dropCriteria": true` and `"allowRemove": ["LABEL", …]`.
  - Removing or emptying a non-empty block other than the criteria needs its label in that item's `allowRemove`; otherwise the whole batch exits `2` naming `#id` and the labels.
  - Unlabelled prose before the first label counts as the block `(preamble)`: list `"(preamble)"` in `allowRemove` to drop it. One `body --body-file` names the same loss as `warning: #ID loses text in …` and still writes.
  - Removing all criteria items needs `"dropCriteria": true` (W276 still reports it).
  - `--json` (dry-run and apply) carries `items: [{id, bytes, blocks:{added, removed:[{label, lines, bytes, emptied?}]}, criteria:{from, to, removed, changed?}}]`.
  - `--if-unchanged` is refused here (exit `2`): the `--if-plan` token from `--dry-run` is the guard.
  - Errors name the item file once, e.g. `issuemd body --from-manifest: #2: item file 'x.md' may not contain…`.
  - Moving text between files (cross-file section moves) is not provided; export with `issuemd read`, then drop.

  ```bash
  cat > m.json <<'EOF'
  {"version": 1, "items": [
    {"id": "12", "file": "12.md"},
    {"id": "15", "file": "15.md", "allowRemove": ["根因"]},
    {"id": "18", "file": "18.md", "dropCriteria": true}
  ]}
  EOF
  issuemd body FILE --from-manifest m.json --dry-run        # whole diff + `plan: v1:…`
  issuemd body FILE --from-manifest m.json --if-plan TOKEN  # apply exactly that plan
  ```
- **`counts --markdown`** prints the same counts as one pasteable bullet (`- open N (…) · closed M`); `counts --json` also carries `byPriority: {open: {P0: n, …}, closed: {…}}` (each side sums to its table; "" is unset). `check --json` carries `references: {ceiling, tableMax, highWater}` — a bare `#N` counts as this ledger's reference (W271, reservation) only when `N ≤ ceiling`. `list` accepts repeated or comma-separated `--priority`/`--status` (a union); an unknown value is exit 2. **`--version`** prints the package version and the running build directory.
- **`close` never drops criteria silently.** With no flag it promotes the body's `**验收判据**`; if there is none it refuses (exit `2`) — pass `--status S --criteria TEXT`, `--keep-body`, or `--no-criteria` to choose deliberately.
  - On an already closed id, `close FILE ID --criteria TEXT` updates only the table cell; status, summary, and body stay untouched, and stderr reports the old and new values.
  - Repeating a close that already matches the row (same status and criteria) is `(no changes)`, so timeout retries are safe. With `--criteria-from-body` (or `--no-criteria`) that holds only when the id has an archive pointer — resuming an interrupted backup close; otherwise it exits `2` `#N is already closed` (someone else closed it).
  - `--criteria-from-body` refuses when the block is missing or empty.
  - A fence *under* the label is part of the criteria (its content is promoted); a `**验收判据**` line *inside* a fence is just text and never starts a block of its own.
  - Lists in one block are joined with `；` in the cell. The flat cell cannot recover literal `；` boundaries; use `criteriaBlocks` or keep the body for source structure.
  - Multiple non-empty canonical blocks (W206), later non-empty criteria aliases (W264), or a sentence-shaped bold boundary in a criteria list (W268) block automatic close if it would delete the body. Review every source line and pass complete `--status S --criteria TEXT`, choose `--no-criteria` intentionally, or use `--keep-body`.
  - An empty `--criteria ""` is refused (an unset variable, usually); say `--no-criteria` if you mean it.
  - `close --criteria` accepts table-cell text: `\|` spells a literal pipe, while the separate `criteria --criteria` command writes body text literally. If `close` normalizes an escaped pipe or backslash sequence, stderr shows the stored value.
  - A criteria lifted from the body that a table cell cannot store — a backslash directly before `|`, as in a shell `echo a \| b` inside a fence — is refused (exit `2`) instead of being silently rewritten; close with `--status S --criteria TEXT`, or `--no-criteria` (the default backs the body up verbatim to `<stem>.archive.md`; `--keep-body` keeps it in 附录). `criteria`/`narrow` warn at write time when an item has such a `\|`.
  - Close also refuses if it would make any pre-existing error disappear, except the selected issue's own E102; repair E106 or other errors before closing.
- **`close` backs a prose body up before deleting it.** If the body holds anything besides empty skeleton labels and the criteria being promoted — prose, fenced logs, comments — a close without `--keep-body`/`--drop-body` first appends the body as a frame to the archive file `<stem>.archive.md` beside the ledger (`issue-x.md` → `issue-x.archive.md`), then deletes it from 正文 and leaves one pointer comment at the top of `## 附录` (`<!-- issuemd:archived kind=body key=57 sha256=… -->`). `reopen` restores the body from that frame.
  - The receipt says `#57 body backed up to issue-x.archive.md (N lines, M bytes, sha256 1a2b3c4d); reopen restores it`. When this close created the file it adds `note: created issue-x.archive.md — commit it together with the ledger` — do that (see "The archive file" below).
  - `--json` adds `archive: {file, kind, key, sha256, lines, bytes, appended, created, durable}`; `appended:false` means the same frame was already there and was reused. `--dry-run` prints the ledger diff, then the archive-file diff (`+++ b/issue-x.archive.md`).
  - `--keep-body` keeps the body in 附录 as before (W250; `prune` or `prune --to-archive` it later). `--drop-body` deletes it with no backup and no pointer (git history keeps it) — a deliberate choice; do not add it by reflex.
  - Every close path first removes a stale pointer for that id; only the default backup writes a new one.
  - **It never falls back to a silent delete.** When the archive file cannot take the frame (a torn tail, another ledger's header, read-only, a pointer whose archive file is missing, pointers to frames the file does not hold — e.g. an older checkout, Windows), close exits `2` or `3`, says why, and offers `Choose: --keep-body … or --drop-body …`. If the archive file changed while closing (exit `4`, a race) nothing was deleted: retry the same command — do not reach for `--drop-body`.
  - A skeleton-plus-criteria body still closes with no flag and no backup. `--drop-body` is a no-op on already-closed rows. If prose `#N` references in the body reserved ids, the receipt notes they are no longer reserved.
  - Reopening, appending evidence and re-closing appends a new frame for the new body; or add a review note to the *already closed* row directly with `close FILE ID --note TEXT` (or `--note-file`), which appends a new note key without touching the row or criteria — no reopen needed.
  - `close ID --note X --status <the current status>` also appends; a *different* `--status`, or combining `--note` with `--criteria`/`--keep-body`/`--no-criteria`, is refused.
- **Close review notes** are independent frozen appendix records; they do not replace acceptance criteria and may be combined with `--keep-body`. `--note` is one line; `--note-file` accepts UTF-8, including stdin.
  - A preview reports the note key, digest, and a `plan: v1:…` token (`--json` field `plan`) — also for a note on an already-closed issue. Reapply the same note and options with `--if-plan TOKEN`.
  - A token from another snapshot, date or candidate, or one already applied, exits `4` and never writes a second note.
  - If a direct close without `--if-plan` loses its receipt, inspect `show --json` but do not claim which of several identical notes proves that call succeeded.
- **`status` refuses to cross the open/closed boundary** — that is a `close`/`reopen`, because crossing changes three places, not one. It also repairs a typo'd status word (`W220`) inside the same table.
- **`reopen`** puts the issue back as `未决` (or `--status 观察` / `部分解决`); the old open status is not recorded. Reopen of an already-open issue is a no-op unless explicit `--status` names a different open status.
  - With no kept-body archive, only `已修` restores the closed-table cell as `**验收判据**`; other closed statuses restore it as `**关闭理由**`.
  - If the cell is empty, reopen succeeds but stderr says to add acceptance criteria; W261 remains, so `--strict` fails until you add them.
  - If the body was kept with `--keep-body`, its archived `**验收判据**` stays current; a different closed-table value is preserved as `**关闭时判据**`.
  - For a closed issue, duplicate `## 附录` sections make `reopen` refuse with exit `2` (W266). Duplicate archives within one section still give exit `3`. `close --keep-body` can create a missing appendix and refuses duplicate sections.
  - `reopen` reclaims an empty, tool-created appendix carrying `<!-- issuemd:appendix:auto -->`, while preserving pre-existing appendices and any user content.
  - **Reading a backed-up body** needs no reopen: `show`, `show --body-only`, `show --label` (and `--archived`) and `list --json --with-body` resolve the pointer to its frame (sha checked as reopen does). Text views say `note: #57 body read from issue-x.archive.md (frame L…, sha256 …)` on stderr; `--body-only` prints exactly what a kept body would. A missing or mismatched frame is named on stderr (`… cannot be read: …; see W277/W278 in: issuemd check FILE`); `--body-only` then exits `1`.
  - **Restore order**: a kept-body archive in 附录 *and* a pointer for the same id → exit `3` naming both (remove the stale one by hand); only a kept-body archive → restored as before; only a pointer → the matching frame in `<stem>.archive.md` is restored line for line and the pointer removed (the frame stays); neither → skeleton.
  - A pointer whose frame is missing or unreadable (or two pointers for one id) is exit `3`; restore the archive file (for example from git) and retry, or reopen with `--skeleton` on purpose — that drops the pointer and leaves the archive file as it is. An archive file that exists but records another ledger (a rename) is also exit `3`, with no `--skeleton` offer: fix its header (see "The archive file").
  - **With nothing to restore (a `--drop-body` close or an older ledger), the reopened body is a skeleton rebuilt from the row** (criteria and closure reason included); reopen says so on stderr and names the recovery path (`git log -p -- FILE`).
- **`prune` removes one archived body, not the issue.** Preview with `--dry-run`, then repeat with `--confirm --if-unchanged SNAPSHOT`. Re-run the preview after each prune because each write changes the snapshot.
  - The closed row and its criteria stay; a unique valid v2/v3 archive or a *safe markerless legacy* archive is removed, including one in the middle or at the end of the appendix.
  - A markerless legacy archive is prunable only when its payload carries no other `kept-body:` marker and its boundary does not overlap a fenced/hidden archive or archive heading (otherwise deleting it would swallow a neighbor); unsafe ones stay refused.
  - Duplicate/malformed archives, duplicate appendices, and ids also owned by open ranges or unreadable rows are refused.
  - **On an open id, a merged-id closed row, or a range id the refusal says which it is and how to proceed** (split the row first, or that only a closed issue has an archive); W250 points at `split` first on a merged row.
  - The operation protects surviving archive payload and framing and refuses changes to existing check errors. It never removes the `## 附录` heading or neighboring prose.
  - It also removes the block's own separator blank lines and keeps exactly one between surviving neighbors, so repeated prunes do not accumulate blank lines at the end of the appendix or file.
  - The snapshot guards the file revision; it does not bind the id, so confirm the same id you previewed.
  - **`prune FILE ID --to-archive`** (same `--dry-run` → `--confirm --if-unchanged S` gate, one id) moves that kept body out of 附录 into `<stem>.archive.md` as a frame and leaves a pointer, so the ledger shrinks and `reopen` still restores it. The receipt names the archive file and, when it was created, says `note: created … — commit it together with the ledger`. It refuses (exit `3`) a torn archive tail or a move that would free ids reserved by prose in the body.
  - Plain `prune` on an id that has only a pointer exits `2` (`#57's kept body is in issue-x.archive.md; frames there are never pruned (v1)`): frames are never deleted.
- **`--body-file`** (for `new` and `body`) is the text that goes *under* `### Issue N: <title>` — never include the heading yourself. An `### Issue N:` heading anywhere in the file is refused (exit `2`, `contains an issue heading at input LN`). Minimal file: `printf '**现象**：…\n\n**验收判据**：…\n' > body.md`. To edit a paragraph, use `show FILE ID --body-only`, edit the text, then pass it to `issuemd body FILE ID --body-file -`. To add a retest note, pass just the new paragraph to `body --append --body-file PATH|-`.
- **`body` and `new` take no inline text.** `--body` (and `--text`, `--body-text`, `--content`) or extra positional words exit `2` and name `--body-file -`, e.g. `printf '%s\n' 'text' | issuemd body FILE ID --append --body-file -`.
- **A title starting with `-`** must be attached with `=`: `--title="--body-file 的语义"`; otherwise you get `Option '--title' argument is ambiguous`.
- **Priorities are `P0`–`P3` or empty.** `new` refuses anything else; `check` warns `W221` about existing ones. `issuemd` stores the value and defines no tiers: it does not check whether a priority matches the issue's state. A team may adopt a mapping (a common one is `P0` data loss or security, `P1` the main path is blocked, `P2` usable with a workaround, `P3` experience or documentation), but that is a convention, not something the tool enforces.
- **`split` never invents a body.** Use `issuemd body FILE ID --body-file -` to add missing bodies. For more than three missing bodies, stderr shows the count, first and last id, and how many ids were omitted. Get the complete E102 list from `issuemd check FILE --json`. If splitting creates W212 duplicate-summary warnings, split succeeds but stderr names the affected IDs and recommends renaming one after splitting.
- **A no-op write says so.** If the verb would leave the bytes identical, stdout is one line `(no changes)` and the exit code is 0 — the same words `--dry-run` uses. A real change keeps stdout empty (`new` prints only the id). On success, stderr includes `wrote FILE <operation> (snapshot S)`. Use the new snapshot for the next `--if-unchanged` write. An `adopt` that changes nothing prints `(no changes)` and then its report; a real conversion prints the report starting with `adopt: FILE`.
- **`new` checks its own incoming references.** A *table* in the proposed body that cites the ID `new` would assign is refused (exit `2`, naming the cited row and its IDs). A prose mention of the issue's own new number (`见 #21` inside #21's body) is fine, with or without `--id`.
- **`rename` reports changed title copies on stderr.** Both preview and a successful write show the old and new values for each affected summary or title.
- **`new` prints the id it filed** — one line on stdout (`ID=$(issuemd new FILE --title "…")`). Use that; don't re-`list` to guess the newest row while others may be writing.
- `new` refuses (exit `2`) a summary that an **open** issue already has (compared after NFKC/case/space folding) and names that issue — after a timed-out retry, that usually means your first call landed. `rename` and `reopen` refuse the same way when another open issue already has that summary. Add `--allow-duplicate-title` only when it really is a second issue; `check` then keeps reporting the pair as `W212`.

### 4. Prove it

```bash
issuemd check FILE                # exit 0 ok / 2 usage or I/O / 3 found errors (never 1)
issuemd check FILE --json         # machine-readable
issuemd check FILE --strict       # warnings fail, except W201/W202/W203/W250/W264/W271/W272/W274/W275 (advisory); the summary's `strict N` group and a `--strict fails on:` line name the blockers
```

Exit code **3** means structural errors. Fix them before reporting anything as done.

`check` warnings worth knowing:

- `check --json` also reports `size.rawBytes` and an ordered `size.sections` breakdown by visible H2. `preambleBytes`, `unsectionedBytes`, `unattributedBytes`, and section bytes sum to `rawBytes`; `sectionsComplete: false` means an unclosed fence or explicitly terminated HTML/comment block leaves part of the file unassigned. The older `bytes` field counts the decoded UTF-8 string and may differ for malformed input. This is a size report, not an instruction to delete content.
- `W201` — a live body or retained archive payload exceeds 300 lines or 20 KiB (20,480 UTF-8 bytes) by default. It does **not** fail `--strict`; move long evidence to a linked file or use `body FILE ID --move-evidence LABEL` to clear it. Write previews and applied `body` changes report a first crossing, and `close --keep-body` reports an oversized archive. The line limit describes reading length; the byte limit tracks input size. Text density varies: English is about 34 B/line, so 300 lines is roughly 10 KiB; Chinese prose is about 113 B/line, so 300 lines is roughly 33 KiB. Keep conclusions and acceptance criteria in the body and move long evidence to a linked file when appropriate. `limits` changes the thresholds in that ledger only. `check --json` shows the effective `limits` and the `size` breakdown.
- `W266` — duplicate `## 附录` headings. Resolve the headings before archive writes. Read-only per-ID access still works when the archive is unique.
- `W267` — invalid or duplicate `issuemd:limits` metadata. Defaults apply. Use `limits` to rewrite or clear the preamble marker.
- `W203` — the guide refers to a heading that no longer exists. `sync FILE --guide --dry-run` previews rewriting the controlled guide; after that rewrite the command reports any remaining W203 lines on stderr, including on a no-op. Correct or remove references outside the controlled block by hand, or restore the heading. W203 is advisory: deleting or renaming a section is a legal edit, so it does not fail `--strict` — but fix the reference by hand so the guide stays accurate.
- `W273` — a close review note is malformed, hidden, duplicated, or has an ambiguous appendix boundary. `show --json` reports `closeNotes` with `closeNotesComplete`; an incomplete result means the note history cannot be trusted, not that it is empty. `check --strict` fails. Any write that would alter an ambiguous note history is refused; review the reported line by hand. Inside a code fence in an issue body, a close-note-shaped line (heading, marker or end marker) is a quoted example and can be written; outside a fence it is still refused.
- `W202` — a short hash pinned in visible body/appendix text, including raw HTML text or attributes (it rots). Each occurrence is reported with line, column, and an open-body id when available. Commits in the closed table's 判据 column are expected and are not W202; `--verify-commits` checks them and reports W240 for a commit the repo does not have. Hashes in inline code (including multiline code spans) and fences are literal evidence and do not trigger W202. `sync FILE --fix-hashes --dry-run` previews safe backtick wrapping in open bodies and ordinary appendix text; table cells, Markdown link destinations/titles, bare URLs/autolinks, email autolinks, raw HTML blocks and attributes, headings, and kept-body archives are skipped with reasons. Wrapping can increase size, so review W201/size afterward. The stderr summary includes `wrapped`, `skipped`, and `remaining` occurrence counts. Add `--require-complete` to refuse the entire write if any W202 would remain.
- `W275` — an ordinary label (not criteria) appears twice in one body; advisory. `show --label` returns the first copy and `--before`/`--move-evidence`/`--drop-block` refuse it unless given `--occurrence N`. W275 and each refusal spell out the rename round trip: `issuemd show FILE ID --body-only > b.md`, edit that label in `b.md`, then `issuemd body FILE ID --body-file b.md`. A repeated *criteria* label is still `W206` and fails `--strict`.
- `W274` — advisory, about closed-table criteria cells flattened with `；`:
  - one summary warning when cells could be split but have no criteria-items record (preview with `sync FILE --criteria-items`);
  - per record, a record that is stale (the cell changed after it was written);
  - per record, "record matches an unproven split of its cell": an older issuemd split a cell the current rule would keep whole. Check the record against the cell; if the cell is one criterion, delete the record by hand.
- `W276` is never reported by `check`: it exists only in write receipts (see `criteria` / `body --body-file` above).
- `W277` — the archive file `<stem>.archive.md` has a problem: a missing header or one naming another ledger (after a rename: see "The archive file"), a torn tail (`the tail from here is not a complete frame`), a malformed frame or stray text between frames, or a BOM/CRLF/invalid UTF-8. It fails `--strict`. An archive name that cannot be derived (a hard-linked ledger, a name differing only in case or Unicode normalization) is reported as W278 on the pointers that rely on it. A torn tail blocks only writes that append to the archive (default close, `prune --to-archive`); issuemd never truncates it — delete or complete the tail by hand (or restore the file from git), then retry. `--keep-body`/`--drop-body` closes still work meanwhile.
- `W278` — a pointer in 附录 has a problem: its frame is missing or not unique, the archive file is missing or unreadable, it sits on an open or unknown id, one id has two pointers, or the id also has a kept-body archive. It fails `--strict`. This is the only signal that a backup is gone: restore the archive file from git. For a pointer on an *open* id, W278 names the frame sha and file: compare that frame with the open body (`issuemd find FILE <text>`) before restoring text by hand or removing the pointer. A pointer deleted by hand is *not* reported (the frame is still there; `--drop-body` leaves no marker either), and `reopen` then rebuilds a skeleton.
- `check --json` → `size.archiveFile: {name, bytes, frames}` when the archive file exists. `check -` (stdin) does not read the archive file and never reports W277/W278.
- `W212` duplicate summary · `W220` undeclared status · `W221` undeclared priority · `W225` issue-shaped table outside the ledger tables (kept as text) · `W261` an open issue whose body has no non-empty `**验收判据**` (a bare `new` skeleton, or criteria deleted — it cannot be closed until one is written). A block holding only HTML comments (outside a fence) does not count; text beside a comment, and fenced content, do. If the body has a similarly named label such as `**验收判据（复测用）**`, W261 and `close` point to its line. Use `**验收判据**` for criteria that `close` should promote.
- `W262` — an HTML comment remains open at the next ledger section, managed issue heading, archive boundary, or EOF. Same-line code spans, fences, and pipe-table rows treat comment delimiters as literal text. Finish a multiline comment with a line starting with `-->` in the same section or issue. Issue-shaped tables in an unclosed comment remain reserved and visible in `citedRows`.
- `W263` — `--verify-commits` was skipped because the ledger is outside a Git worktree. Normal `check` may succeed with this warning; `--strict` fails. In a Git worktree, a missing commit remains W240.
- `W264` — a body has canonical criteria followed by a non-empty candidate such as `补充判据` or `验收标准`. Each warning carries its source line and does **not** fail `--strict`. Earlier descriptive labels, empty/comment-only blocks, and prose that merely mentions `判据` do not trigger it. A pure pointer such as `**判据（不变）**` followed by a no-change sentence (`同上。`, `第三轮复测，判据未变。`) is covered; a pointer that adds a condition, or any block with a list, still warns. Close refuses automatic promotion when it would delete the body, and the text warns that renaming the extra block would create a duplicate label. Use `--keep-body` to preserve the source or pass reviewed `--criteria` text.
- `W268` — a bold boundary may separate two criteria list items. A sentence-shaped bold boundary followed by another visible list can warn even when the list changes type or numbering restarts; review-section headings such as `**非目标**`, `**复测记录**`, `**诚实边界**`, `**补充实测（…）**`, and headings ending in `复测`/`复核` are separate sections. A prose paragraph before a later list or fence can still be ambiguous; the read view preserves the existing criteria text. Use `**复核记录**：` for review notes or close with reviewed `--status S --criteria TEXT`. Choose `--keep-body` to retain the full source.
- `W269` — malformed or hidden v2/v3 archive framing, including a visible archive heading whose envelope marker is hidden inside a fence, comment, or raw HTML. `check --strict` fails. `show --body-only`, `reopen`, and `prune` refuse; close/adopt validate candidate archives before writing.
- `W270` — an unclosed code fence in an issue body or visible appendix. Close it at the reported opener before modifying the section: `close --keep-body` and `reopen` refuse while the fence is open.
- `W271` — visible prose references an ID missing from this ledger. **W271 is advisory (does not fail `--strict`)**, because the source judgement is heuristic; the id is still reserved.
  - An explicit external prefix exempts it: `Orca 台账 #558`, `cafe 台账 #999`, `ledger #12`, `Orca 的 #446` (an ASCII proper name plus `的`; a Chinese possessor such as `本台账的`/`上一轮的` is not a source), or an external ledger file path immediately followed by `#N`.
  - A source declaration carries to the next line **within the same paragraph** (`Orca 台账的体积分解如下。` then `- #446 21,970`); a blank line ends it. A period still ends a *local* same-line declaration.
  - `本台账 #N`, `this ledger #N`, and verb-prefixed forms such as `见本台账 #N`, `登记在本台账 #N` remain local.
  - A bare `#N` is local only while it is plausibly this ledger's own number — at or below high-water + 1 — and is otherwise treated as a historical or foreign reference (no warning, no reservation).
  - An explicit `new --id N` for a number reserved only by prose registers it (stderr names the reference); a body citing its own new id is accepted with or without `--id`.
  - Code examples and link destinations do not reserve IDs.
- `W265` — the allocation high-water marker is malformed/duplicated or exceeds the highest visible table ID, which may mean a historical row was removed. `new` always allocates above the persisted mark.

- `W250` — an appendix archive left by `close --keep-body` (or `adopt`). Current writers use `kept-body:v3` with `kept-body:lines:N`; the line count defines payload records, including empty lines and literal marker text, followed by one empty frame record and the end marker. `W201` excludes metadata and frame lines. Readers keep v2 and markerless legacy semantics; W269 identifies malformed envelopes. Use `issuemd prune FILE ID` after confirming `reopen` will no longer be needed, or `prune FILE ID --to-archive` to move it into the archive file and keep `reopen`. Prune accepts verified v2/v3 archives and safe markerless legacy archives (payload free of other `kept-body:` markers, no overlap with a hidden archive); an unsafe legacy archive is refused with the gate that failed. The archive is a frozen snapshot, not a second copy of the criteria. `W251`/`W252` mean someone hand-edited it out of step. `W253` means a second copy of the same body sits in 附录.

### 5. Fix drift mechanically

Preview moving a unique evidence label out of an open issue with `issuemd body FILE ID --move-evidence LABEL --dry-run` (`LABEL`, `**LABEL**` and `LABEL：` are the same; a miss suggests the nearest label and lists the available ones). Apply the reviewed diff with `--if-unchanged SNAPSHOT`. The source stays in the same ledger under `## 附录`; the active body retains a link. This can clear W201 by shortening the active body, but it does **not** reduce the ledger's total size and may make it larger. `limits` changes only the warning thresholds; it also does not remove content.

**Deleting a section or a block.** `section FILE "TITLE" --drop` deletes one custom H2 section (heading included); it requires a `--dry-run` preview and `--if-unchanged SNAPSHOT`.

- It refuses core sections (`索引`/`已关闭`/`正文`/`附录`/`怎么用`/`状态口径`). A title that occurs more than once (H2 or H3) is exit `2` listing each line; pick one with `--occurrence N` (the Nth heading with that title, 1-based, in document order — the same selector labels use). Dropping `## 附录` itself points you to `prune` (for archives) and `"### TITLE"` (for one subsection).
- It refuses anything the ledger manages inside the section: issue headings (exit `2`), kept-body archives, close notes, criteria records, `issuemd:` markers, link definitions/anchors/footnotes or a heading linked from elsewhere, and a table or reference whose ids are still reserved (exit `3`).
- `section FILE "### TITLE" --drop (--dry-run | --if-unchanged S)` drops one H3 subsection inside the visible `## 附录`. It ends at the next visible H1–H3 or the end of 附录.
  - issuemd's own frames are refused: kept-body archives (use `prune`), close notes, criteria records and moved evidence.
  - A bare title with no H2 match but an H3 match in 附录 is exit `1`, and the error suggests `"### TITLE"`.
- `body FILE ID --drop-block LABEL` deletes one visible, unique, non-criteria label block of an open body with the same protections, keeping the criteria read exactly as before.
- To move a section to another file, export it with `issuemd read FILE "TITLE" > other.md`, check it, then drop it — cross-file moves in one command are not provided yet.

**Which verb records a note.** They differ on purpose:

| Verb | Where the text goes | Label added to unlabeled text | Refuses |
|---|---|---|---|
| `body --append` | end of the open body (or `--before LABEL`) | `**复测记录**：` (after criteria / with `--before`) | duplicate labels, criteria labels |
| `narrow --note` | before the criteria, while narrowing them | `**复核记录**：<date>` | headings and comments on any line; an inner label from line 2 on |
| `close --note` | a counted, frozen frame in 附录 | none (stored verbatim) | nothing in the text; one line for `--note`, any for `--note-file` |

**Write cost grows with the file.** Every write re-parses, re-checks and rewrites the whole ledger: one `body --append` took 0.5–0.7 s on a synthetic 803 KiB ledger and on an 847 KiB real one (round 37, idle machine), about twice a full `check`; budget roughly 1 s per write on ~850 KiB ledgers. To change many bodies, use one `body FILE --from-manifest PATH` batch (10 bodies: 0.74 s, against 5.5 s for 10 single writes).

To reduce the file, first inspect `check --json` → `size.sections` and back up or export evidence you still need. `prune FILE ID --to-archive` moves a kept body out of the ledger without losing `reopen`. Preview each safe `prune` and apply it only after deciding the retained body is no longer needed for `reopen`; use a fresh snapshot after each write. For an open body, preserve needed evidence in a separate file, then review a `body --body-file ... --dry-run` replacement that keeps the current criteria and a clear link. Re-run `check` and compare `size.rawBytes` afterward. To rewrite several open bodies at once, use `body FILE --from-manifest PATH` (one reviewed plan, one commit).

```bash
issuemd sync FILE --titles --prefer=body --move-progress --dry-run
issuemd sync FILE --fix-tables --dry-run
issuemd sync FILE --criteria-labels --dry-run
issuemd sync FILE --fix-hashes --dry-run
issuemd sync FILE --guide --dry-run
issuemd sync FILE --criteria-items --dry-run   # record item boundaries of flattened closed cells (W274)
```

`--criteria-items` only records cells it can prove (see `criteriaItems` above) and skips the rest by name. A real write needs `--confirm --if-unchanged S`. Without `--confirm`, `--json` returns `ok:false` with a top-level `snapshot`, `report` and `nextCommand` (the exact apply command). A `--dry-run --json` envelope carries the diff only in `diff`, not again in `stdout`.

A record an older build split wrongly (W274 `matches an unproven split`) is removed with `issuemd sync FILE --criteria-items --drop-record ID` — same protocol: preview (exit `2`) or `--dry-run`, then `--confirm --if-unchanged S`; afterwards `criteriaItems` reads the cell as one item. While such a record exists, `--criteria-items --confirm` refuses (exit `2`) and names the id and the cut offset, so the ledger never looks "verified" around a wrong record.

`sync` never moves a row and never changes a status; `--merge-nearby` is the one mode that removes a body block (a merged or pointer criteria block whose text is folded into `验收判据`). `--merge-nearby` folds each criteria supplement after `**验收判据**` into the canonical block: a pointer (no list, no inline condition) or an item-identical block is removed, new list items are appended after a verified re-read, and prose-shaped or contradictory blocks ("labelled unchanged" but adding items not in the canonical block) are skipped by name. Pointers with issue-number references, uncertain conditions, comments, fences, or other markup are retained for review; unsafe blocks cause that issue to be skipped without blocking other issues.

A body with **two or more `**验收判据**` blocks** (#123) is merged into the first when every extra block is a plain list under a bare label: its items are appended in order (an ordered list continues the numbering, `1. A；2. B；3. C`), exact duplicates are dropped, and the extra block is removed; an extra block with inline text, prose or markup is skipped with `not a plain list`, and one whose list markers differ from the first block (bullet vs ordered, or another delimiter) with `list markers differ; merge by hand`. Run `--dry-run` first.

`--criteria-labels` renames one non-empty recognized alias (`判据`, `验收判据…`, `追加判据…`, `修复判据…`, or a label ending with `的判据`) only when no canonical criteria label exists; it leaves historical labels such as `关闭时判据` unchanged and skips ambiguous cases. By default the block must contain a visible list item, so a status sentence is not promoted to criteria; a single-line alias is skipped (`… has no list items (prose is not criteria); write real criteria with issuemd criteria FILE ID --criteria-file -`) and renamed only with `--force`. When a canonical label already exists the skip names `issuemd sync FILE --merge-nearby`. Each change is reported with its source line, including in dry-run. Rows it cannot fix (several ids in one row) are listed on stderr.

The closed table column is named `判据`, but open bodies must use the exact label `**验收判据**` for criteria that close should promote. After `new` or `body`, issuemd reports a nearby criteria alias and its line. When exactly one alias can be renamed safely it suggests `issuemd sync FILE --criteria-labels` when the alias block is a list; for a prose-only block it suggests writing real criteria with `issuemd criteria FILE ID --criteria-file -` instead of `--force`; if an exact label already exists, the alias is empty, or several aliases compete, inspect and resolve the body manually.

When `--titles` finds different table and body titles, choose which side to keep. `--prefer table` keeps the table summary and updates the body title. To choose the body title, specify `--prefer body` plus `--move-progress` (preserve the old summary in the body) or `--drop-progress` (discard it). A bare `--titles` or `--prefer body` refuses to write. Each title change is named on stderr in both dry-run and real runs. W260 protections still apply: `--prefer table` refuses progress wording.

A write verb that cannot find the id exits `1` with the message on stderr, so a `--dry-run` diff on stdout is never mixed with it (with `--json`, this becomes `{ok:false, code:1, …}` on stdout).

When `new` fills a gap a prose reference reserved (`见本台账 #21`), it steps over the number and says so on stderr (`note: skipped #21 (reserved by a prose reference at L88); filed #22`), on both `--dry-run` and the real write. An explicit `--id N` for a number only a prose reference reserves *registers* it — that is what W271's advice means — and says so: `note: registers #21 referenced at L88 ('…')`. Numbers held by a row, a close note or a cited table are still refused.

## Several agents, one ledger

Writes are optimistic: each command re-checks the file just before replacing it. If someone else wrote in between, it refuses with **exit `4`** (`E130 … changed after it was read`) and changes nothing. Then: re-read (`show` / `list`), decide again, retry the command. A read that races another writer's replace also exits `4` (`E130 … changed while it was being read`). Exit `4` is the only retryable code — `2` is your usage error, `3` is the ledger.

A successful write (exit `0`) is never lost to another cooperating CLI writer using the same path and lock protocol: the final check-and-replace runs under a lock file `.FILE.issuemd-lock` beside the ledger, which records the holder's pid, host, start time and a token. Writers never remove an existing lock themselves, even when old or naming a dead process. A successful write whose lock cannot be released reports the committed snapshot and warns that the lock may remain; re-read before retrying. This guarantee excludes older CLI versions, non-cooperating editors, direct library writes and hard-link aliases.

- `--dry-run` previews the file *as it is now*; it is not a lock. It prints `snapshot: S` on stderr. To apply exactly what you reviewed, run the real command with `--if-unchanged S`: if anyone wrote in between, it exits `4` and changes nothing — re-run the dry-run and review again.
  - A snapshot means "the content is still exactly what you reviewed"; it is not tied to a path, so a preview made on a copy can be applied to the original on purpose. `--if-plan` tokens do bind the path.
  - Every `--json` read view (`show`, `list`, `counts`, `check`) carries the same `snapshot` field, so "read, decide, write" works the same way: `show --json` → decide → `close … --if-unchanged S`.
  - Write commands also take `--json`: stdout is one envelope `{ok, code, command, id?, snapshot, report?, warnings[], …}` whose `snapshot` is the value for your *next* `--if-unchanged`, so a chain of writes never has to scrape stderr. Each notice appears once in `report`; on failure stdout is still the envelope (`ok:false`) and stderr keeps the human text, so do not merge the two streams with `2>&1` if you parse stdout.
- Don't have two agents edit the same issue at once; if a `close` says "already closed", someone else closed it — re-read before acting.
- Use one path for a shared ledger. A symlink is fine (writes go through to the target); a hard link is not (the other name keeps the old content after a write — you get a warning).

### A write says the lock is held

A writer that waits too long for `.FILE.issuemd-lock` exits `4` and says who holds it: pid, host, age, and whether that pid is running on this host. If the holder is still running, wait and retry. If it is a leftover:

```bash
issuemd unlock FILE --dry-run     # list each check; nothing removed
issuemd unlock FILE --confirm     # remove the lock only if every check passes
```

`unlock` (also `--json`) removes the lock only when all of these hold:

- it is a regular file;
- its host is this host;
- its pid is not running;
- it is at least 60 s old;
- its bytes are unchanged right before removal.

Otherwise it exits `3` and lists the failed checks (a ledger path that does not exist exits `1`). Removal renames the lock aside first and puts it back if its bytes changed, so it never deletes a lock a writer took meanwhile. A legacy pid-only lock (from an older issuemd) records no host, so a writer on another machine sharing the disk cannot be ruled out; it is removed only with the explicit opt-in `unlock FILE --confirm --legacy` (preview with `--dry-run --legacy`), and only when its pid is not running on this host, its mtime is at least 10 minutes old, and its bytes are unchanged right before removal. Plain `unlock` refuses it and names `--legacy`; `--legacy` on a lock that records a host exits `2`. If a check fails and you are sure no writer is running anywhere, stop all writers and get explicit permission before removing the lock by hand.

## The archive file

`close` (default) and `prune --to-archive` write `<stem>.archive.md` next to the ledger. It belongs to that one ledger:

- It starts with `# issue-x.md 归档` and `<!-- issuemd:archive-file:v1 ledger=issue-x.md -->`. A file without that header, or naming another ledger, is never taken over (exit `3`, W277). Passing it as FILE to any command exits `2` (`… is the archive file of 'issue-x.md'; pass the ledger`).
- **Renaming the ledger**: rename the archive file with it (`git mv x.md y.md` and `git mv x.archive.md y.archive.md`), then edit its line 2 to `ledger=y.md`. Only line 2 names the owner and no frame sha covers it. Until then writes exit `3` with `'y.archive.md' records ledger 'x.md'; after renaming the ledger, rename the archive and edit its line 2 to \`ledger=y.md\``.
- **Frames are written only by issuemd; never edit them by hand** (`### #57 关闭正文（issuemd 外置，勿手改）`). issuemd only appends and never rewrites existing bytes; an identical frame is not written twice. A hand edit breaks the frame's sha256 and shows up as W277/W278.
- **Commit it together with the ledger.** If it is ignored or left out of a commit, the backups exist only on this machine.
- **Merge it as ordinary text; never set `merge=union` for it** — union merges interleave lines and cut frames apart. On a conflict keep both sides' whole frames; identical frames from both sides are de-duplicated on read.
- It is LF-only (no BOM, no CR). Add `*.archive.md text eol=lf` to `.gitattributes` so a checkout never turns it into CRLF; a CRLF/BOM file is W277 and refuses appends.
- **A crash is recovered by rerunning the same command**: a frame already written is reused, then the ledger is updated. A leftover `.issuemd-*.tmp` beside it is harmless and may be deleted by hand; a leftover lock is cleared with `issuemd unlock` (above). If another writer changed the ledger first you get exit `4` saying the frame was written (harmless; a retry reuses it) — re-read and retry. If the ledger write itself fails after the frame landed (disk full, I/O error), the exit is `2` with `backup frame written to … (harmless; a retry reuses it); the ledger was not changed: <error>`.
- `note: written; durability not confirmed (directory fsync: CODE)` (`--json` `durable:false`) means the write succeeded but the directory fsync was not supported; the exit code is unchanged.
- **On Windows, archive writes exit `2`** (`use --keep-body or --drop-body`); reading (`check`, `find`, `reopen`) still works. A filesystem without hard links also exits `2` when the file would be created.

## Format rules that will bite you

- **A ledger needs `## 索引`, `## 已关闭` and `## 正文`** (plus `## 怎么用` / `## 状态口径`). Missing any of the three core sections is `E120` — "not a ledger"; start from `TEMPLATE.md`.
- **Issue rows live only in `## 索引` and `## 已关闭`.** An issue table under an old ledger-table heading (`## 待处理`, `## 总览`) is not read: `check` reports `E124` per row, its ids are reserved, and `show` exits `3`. Run `issuemd adopt FILE` to move the rows in. Under any other heading (`## 复核记录`), a table whose header names an id column plus `摘要`/`标题` — or only an id column and one other (`| # | 说明 |`) — is treated as text: `check` warns `W225` once per table, adopt leaves it alone and says so (`cited-table`), and its ids are reserved (default numbering steps over them when it gets there; `new --id N` on one exits `2`; `list --json` lists them under `citedRows`). Move real issues into the tables by hand, or rename the `#` column if they are not issues. A row above the separator counts as a data row, not a header, only when it is plainly an issue row: an id, then a status word (`| 7 | 未决 | 甲 |`), or nothing below the separator.
- **Foreign tables with an ID and `状态` column can reserve IDs without W225.** In a table with a matching separator and no title column, a row with a ledger status such as `未决` or `已修` reserves its ID. Roadmap-specific values such as `进行中` leave the ID available. See `list --json` → `citedRows`.
- `## 正文` and `## 附录` remain free-form and their tables are not parsed as issues. Visible issue-shaped rows there reserve IDs and appear in `citedRows`; this prevents `close --keep-body` from making an ID reusable. Tables inside properly closed HTML comments and the controlled `怎么用` / `状态口径` sections do not reserve IDs. If a comment is unclosed, W262 warns and following free-form tables still reserve their IDs.
- **Every table needs a `|---|` separator row.** A block of `|`-lines without it is not a table — it renders as one paragraph of literal pipes (`E122`).
- **Count issues by id, not by row.** One cell may hold several ids (`| 20, 24, 29 |` is three) or a retired range (`| 1–199 |`).
- **No headings inside an issue body.** Use `**bold labels**`; `####` inside a body is `E110`. Read one labelled block with `show --label`.
- **A closed issue must have no body block.** Closing moves it out of 正文 (by default backed up to `<stem>.archive.md` when it has prose, `--keep-body` to 附录, `--drop-body` deleted) and promotes `**验收判据**` into the table; a leftover block is `E111`.
- **Never put counts in headings** (`## 待处理（16）`). Every count change then invalidates every reference, and stale ones fail silently (`E121`).
- **Status lives only in the table.** A `**状态**` line in a body is an error (`E107`).
- **The summary and the body title are the same string.** Don't shorten one; `rename` changes both.
- **Escape pipes inside cells** as `\|` — including inside backticks. Too many cells is `E108`, whose message says so.
- **A title may not end with ` #` or a count like `（2）`** — Markdown strips a trailing hash from the body heading, and counts in headings are `E121` (a four-digit year such as `（2025）` is not a count). `new` / `rename` refuse both up front; `reopen` of an old closed row with such a summary tells you to `rename` it first. `new` / `rename` also refuse raw HTML comment delimiters in titles (`&lt;!--` / `-->`); use a spaced or entity spelling when referring to them.
- **Writes respect a read-only file** (`chmod 444`): exit `2`, nothing written; `--dry-run` still previews.
- **Writes refuse files they would corrupt.** A ledger that is not valid UTF-8, or that mixes LF and CRLF, gets exit `2` with an explanation instead of a silently re-encoded rewrite.
- **Ids are `\d+[a-z]?`** (`393b` is real) and are never recycled. `new` stores the highest allocated number in a preamble marker; deleting the highest closed row does not make that number available again. On an old ledger without a marker, the first `new` can only start from the highest row still present. Explicit `new FILE --id N` at or below the current visible/high-water maximum prints `W211`.
- **`--body-file` may not contain `#` / `##` headings** (they would end the issue block while `check` still passed) and may not end inside an open fence; `###` or Setext headings are refused by the write gate (`E110`). A leading BOM and leading blank lines are stripped, so writing back `body.text` minus its heading changes nothing. A v3 archive's line count preserves literal `kept-body:*` lines in the payload; they are not treated as internal boundaries.
- **`read` matches a top-level `##` heading exactly** — no regex, no substring, no chain. A duplicate or missing title exits `2` and lists the candidates; duplicate `## 附录` specifically reports W266.
- **A row that holds several ids, or a range, is read-only for per-id verbs.** `close`, `reopen`, `status`, `rename`, `body` and `priority` all refuse it with exit `2` and the same message:

  ```text
  issuemd reopen: #20 shares a row with other ids (20, 24, 29); split the row first: issuemd split FILE 20
  ```

  `issuemd split FILE 20` gives every id its own row (fields copied). Missing bodies keep their E102 diagnostics. See stderr for the summary and use `issuemd body` to add them. Ranges over 1000 ids are refused.

## Writing issues an owner can act on

Each open issue must stand alone: environment (`file:line`, command, raw output), reproduction steps, expected behaviour, acceptance criteria. Never pin a commit hash in prose — give the lookup command instead (`git log --oneline -3`). The closed table's 判据 column is the one place a commit belongs.

Don't write status into the body. The table is the only place status exists, which is why the table and the body can never contradict each other on that axis.

## Adopting an old ledger

```bash
issuemd adopt OLD.md --dry-run --report decisions.md   # review first; the ledger is not touched
issuemd adopt OLD.md --report decisions-applied.md     # then convert, using a fresh report path
```

It does the mechanical part (add missing sections, merge a duplicated closed table, drop closed rows from the index, strip `（N）` from headings, add missing table separators, demote body `####` to bold labels, archive closed issues' bodies in the appendix) and **keeps everything else verbatim**: the H1's own prose stays in place, text around the controlled blocks stays, and notes, narrative sections and unmapped tables move to `## 附录`. It refuses to write if any input line would disappear, or if the result would still fail `check` (errors then name **source** lines). A ledger that already passes `check` is left untouched.

The report has three parts: mechanical changes, content kept verbatim, and the semantic defaults it applied (title conflicts, closed statuses inferred from group headings or `决定不改：…` cells, unknown statuses as `未分类`, multi-id rows). Read the last part and fix what you disagree with. `--report` creates a new file exclusively; an existing path (including an older report) is never overwritten, so choose a fresh name. Names reserved for issuemd locks are refused.

## Quick reference

| Task | Command |
|---|---|
| See what's open | `issuemd list FILE --status 未决` · `issuemd show FILE 65` |
| New issue | `issuemd new FILE --title "…" --body-file body.md` (prints the id) |
| Review round | `issuemd narrow FILE 57 --criteria-file list.md --status 部分解决 --note "…" --dry-run`, or `issuemd body FILE 57 --append --body-file retest.md` |
| Close | `issuemd close FILE 57` (criteria come from the body; prose is backed up to `<stem>.archive.md` — commit it with the ledger); `--keep-body` keeps it in 附录, `--drop-body` deletes it; a later note: `close FILE 57 --note "…" --dry-run`, then `--if-plan TOKEN` |
| Compact (kept body) | `issuemd prune FILE 57 --to-archive --dry-run`, then `--confirm --if-unchanged S` (moves it to `<stem>.archive.md`; reopen still works) |
| Compact | `issuemd check FILE --json` → `size.sections`; `issuemd prune FILE 57 --dry-run`; `issuemd body FILE 16 --move-evidence 取证 --dry-run`; `issuemd section FILE "### TITLE" --drop --dry-run` |
| Batch edit | `issuemd body FILE --from-manifest m.json --dry-run`, then `--if-plan TOKEN` |
| Several agents | `--dry-run` (or any `--json` read) → `--if-unchanged S`; exit `4` = re-read and retry |
| Lock held | `issuemd unlock FILE --dry-run`, then `--confirm` if every check passes |
| Verify | `issuemd check FILE --json` (exit `3` = errors) |
| Fix drift / adopt | `issuemd sync FILE --titles --dry-run` · `issuemd adopt OLD.md --dry-run` |
| Options | `issuemd <command> --help` |

Exit codes: `0` ok · `1` no such issue / empty result · `2` usage or I/O error · `3` ledger validation failed · `4` file changed concurrently (retry). Read-only commands are safe anywhere. Write commands modify the file in place; `--dry-run` prints a diff instead.

`find` also searches close-note frames (`where:"close-note"`) and moved-evidence frames (`where:"evidence"`), reported under their owner id, and the frames in `<stem>.archive.md` (`where:"archive-file"`, with `kind`, `file`, and `line` counted in the archive file). With no hits it still exits `0` (an empty result, not an error); text output then prints `(no matches; scanned N rows, N bodies, N archives, N note/evidence frames, skipped N)` and `--json` carries `scope: {summaries, criteria, bodies, archives, archivesSkipped, frames, framesSkipped, archiveFrames, archiveFileSkipped, complete}` (the text line adds `N archive-file frames`). `complete:false` means an unreadable row, an unowned archive, a skipped frame or an unreadable archive file went unsearched — not that every line of the file was scanned (hand-written appendix prose, the preamble and the guide sections are out of `find`'s scope).

**Write commands accept `--json`.** `new`, `close`, `reopen`, `status`, `rename`, `body`, `criteria`, `narrow`, `priority`, `split`, `prune`, `sync`, `adopt`, `limits`, `section` and `unlock` return one JSON object on stdout instead of text: `{ok, code, command, id?, dryRun, snapshot, receipt?, report?, plan?, diff?, warnings[], stdout?, error?}`. `snapshot` is what you pass to the next `--if-unchanged` (the post-write hash, or the current hash for `--dry-run`/no-op). `warnings` holds only the warnings this write *added*, plus write-time W276 entries for removed criteria items. On failure the exit code is unchanged (1/2/3/4), stdout is `{ok:false, code, command, error}`, and stderr keeps the human text. `--dry-run --json` carries `diff`; `close --note --dry-run --json` carries `plan`, so a script can preview then apply with `--if-plan`. Without `--json` every command prints exactly what it did before.

# Writing: new, body, criteria, narrow, close, reopen

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes. Archive-file details are in [compaction.md](compaction.md); snapshots and locks in [concurrency.md](concurrency.md).

<a id="limits"></a>
## The write verbs

Use the command that changes all affected places at once, then prove it with `check`. That includes ordinary body edits: `issuemd body` replaces an open issue's body through the same gate. If a damaged ledger needs an edit that no verb can make, follow the separate [recovery procedure](check-codes.md#manual-recovery).

The examples use the English starter. On an existing ledger, pass the status names it declares. A legacy Chinese ledger, for example, uses `未决` in place of `Open` and `已修` in place of `Fixed`. Titles passed to `new` or `rename` must be one line; CR or LF causes an exit `2` before any write.

```bash
issuemd new    FILE --title "…" --priority P2              # assigns an ID; starter status Open
issuemd new    FILE --title "…" --body-file body.md        # body.md: text *under* the heading
issuemd criteria FILE 57 --criteria "New acceptance criterion" # edit an open issue without closing it
issuemd criteria FILE 57 --criteria-file list.md           # several criteria: a list, one item per line
issuemd criteria FILE 41 --criteria "Verified on 0.2.0"    # closed issue: corrects its table cell (list items join with ；)
issuemd narrow FILE 57 --criteria "Narrowed" --status "Partially Resolved" --note "retest passed"
                                            # narrow criteria + status + dated review note in one write
issuemd body   FILE 16 --append --body-file retest.md      # append a paragraph atomically
issuemd body   FILE 16 --append --before 验收判据 --body-file retest.md
                                                          # insert before that label, criteria untouched
issuemd close  FILE 57                                     # the usual close: promote 验收判据; a prose body is backed up to FILE's <stem>.archive.md, then deleted
issuemd close  FILE 57 --keep-body                         # keep the body in 附录 instead (reopen restores it)
issuemd close  FILE 57 --drop-body                         # delete the body with no backup, on purpose (git keeps history)
issuemd close  FILE 57 --criteria "Verified by hand"         # closes with the default closed status
issuemd close  FILE 57 --status Deferred --criteria "Deferred for design review" --keep-body
issuemd close  FILE 57 --no-criteria --drop-body           # empty criteria cell and delete the body, deliberately
issuemd close  FILE 57 --status Fixed --note "Review passed" --dry-run     # open issue: closes it; --status required
issuemd close  FILE 57 --status Fixed --note "Review passed" --if-plan TOKEN # apply that exact plan
issuemd close  FILE 57 --note-file review.md               # closed issue: append a review (multiline, or - for stdin)
issuemd limits FILE --body-bytes 40960 --body-lines 600     # project-specific W201 thresholds
issuemd limits FILE --clear                                # restore defaults
issuemd status FILE 56 "Partially Resolved"                 # open→open or closed→closed only
issuemd status FILE 56 57 58 Watching                      # several ids: one write, one snapshot; any bad id → nothing written
issuemd reopen FILE 57 --status Watching                   # default Open in the starter; restores a kept or backed-up body
issuemd reopen FILE 57 --skeleton                          # only when the backed-up frame is missing: reopen with a skeleton
issuemd rename FILE 16 "new summary"                       # table + body title + archive heading
issuemd body   FILE 16 --body-file new-body.md             # replace an open issue's body text
issuemd body   FILE 16 --append --body-file retest.md      # append a paragraph atomically
issuemd priority FILE 16 P1                                # P0–P3 or ""
issuemd priority FILE 16 17 P1                             # several ids in one write (ids already at P1 are skipped)
issuemd split  FILE 24                                     # `20, 24, 29` → three rows (no bodies invented)
issuemd prune  FILE 57 --dry-run                          # preview deleting one kept-body archive
issuemd prune  FILE 57 --confirm --if-unchanged S-I       # full token from the preview
issuemd prune  FILE 57 --to-archive --dry-run             # or move that kept body into <stem>.archive.md (reopen still works)
issuemd expunge FILE 3 5b --to expunged.md --dry-run      # move closed singleton IDs to a plain Markdown file
issuemd expunge FILE 3 5 --to expunged.md --if-unchanged S-I # ids go into <!-- issuemd:expunged: … -->, never reused
issuemd read    FILE "复核记录" > review.md                # export a custom section verbatim…
issuemd section FILE "复核记录" --drop --dry-run           # …preview deleting it (lines, bytes, guide refs)
issuemd section FILE "复核记录" --drop --if-unchanged S-I  # full token from the preview
issuemd section FILE "### 旧小节" --drop --dry-run         # one H3 subsection inside 附录
issuemd body    FILE 57 --drop-block 根因 --dry-run        # preview deleting one non-criteria block
issuemd body    FILE 57 --drop-block 根因 --if-unchanged S-I # full token from the preview
issuemd check   FILE --strict                              # after deleting evidence links, look for W289
issuemd body    FILE --from-manifest m.json --dry-run      # replace several bodies in one plan
issuemd body    FILE --append --from-manifest m.json --dry-run # append to several existing bodies in one plan
```

Every one of these is atomic and supports `--dry-run` (a unified diff, one hunk per changed region). Use `--dry-run` first whenever the file is not a scratch copy.

Writes preserve the source file's BOM, line endings and final-newline byte exactly — an existing file without a trailing newline keeps that. `TEMPLATE.md` ends with one newline, so a ledger copied from it is POSIX text from the first write; a ledger created by hand without a final newline is left as-is rather than silently gained one.

## new, body, criteria, narrow

<a id="criteria"></a>
- **`criteria` edits the acceptance criteria of a single open issue.** `--criteria` takes one nonempty Markdown line as body text; `\|` remains two literal characters in the body. For several criteria pass `--criteria-file PATH|-` with Markdown list markers, such as `1. …` or `- …`, not several unmarked prose lines. Use `--dry-run` to review the exact replacement. If criteria ownership is unclear, review and replace the body with `body --body-file` instead.
  - **Edit one criterion without copying the list (#327).** `criteria FILE ID --add-item TEXT`, `--set-item N --item-text TEXT`, or `--remove-item N` selects one item; repeating `--add-item` appends the ordered batch in one reviewed write. `N` is the 1-based `show --json.criteriaItems` order, not the printed list number. Preview and apply its full S-I. The tool preserves other item lines and their numbering, including gaps after a removal; deleting the last item keeps the label. JSON adds `criteriaItemChange: {index, before?, after?}` for a single item; repeated additions add an ordered `criteriaItemChanges: [{index, after}]` array. This mode supports one provable single-line item per line, or an existing single inline item. For nested/multiline items, fences or competing criteria, use a reviewed whole-block replacement; the tool names that exit rather than guessing boundaries.
<a id="narrow"></a>
- **To record a review and change only the open status**, add `--status OPEN` to `narrow FILE ID --note TEXT --dry-run` (or use `--note-file`). Apply its printed command. Both changes happen together, with the criteria unchanged. For a status-only change use `status`; to close use `close`.
- **To record a review without changing criteria or status**, run `issuemd narrow FILE ID --note-file review.md --dry-run` and apply the preview. Use `--note "..."` for one line. Each nonblank note gets a dated `**复核记录**` label unless it starts with an explicit review heading such as `**复核记录（2026-12-15 CLI verification）**`. An exact copied `issuemd:seq` stamp on that heading is regenerated only when the target history can be verified; other comments are rejected. The note goes before criteria, or at the end if there are none. This mode takes neither criteria nor a status; use `status` to change only status.
- A `narrow` note is one block: only its first line may be a standalone bold label. Write `Evidence: …` instead of `**Evidence**: …` inside that block. To append several separate labels without changing status or criteria, preview `issuemd body FILE ID --append --before LABEL --body-file review.md --dry-run`; use the actual criteria label for `LABEL`, or omit `--before LABEL` if there is no criteria block.
- To replace criteria while reviewing the issue, pass `--criteria` or `--criteria-file` to `narrow`. It can also set another open `--status` and add a `--note` or `--note-file` in the same write. Preview it with `--dry-run`. Use `close --note` for a note on an already closed issue.
- To append criteria while reviewing, pass one or more `--add-item TEXT` to `narrow` with `--note` or `--note-file` (and optionally `--status OPEN`). Preview and apply the full r1 token; the review, additions and status land together or nothing is written. For additions without a review, use `criteria --add-item TEXT …`.

  For example, put `1. Preserve the selected width.` and `2. Restore it after restart.` on separate lines in `criteria.md`. Put `**复核记录（2026-12-15 restore check）**` and the review text in `review.md`. Run `issuemd narrow FILE ID --criteria-file criteria.md --note-file review.md --dry-run`. Either file can be `-`, but not both; a supplied blank note is an error. Each `--add-item` accepts one pasted list marker, such as `--add-item '4. Check the restored width'`; the CLI chooses the stored marker.
- **Review a removal or replacement of existing criteria.** `criteria` and `narrow` require `--dry-run` and the full preview token when any existing item would no longer be present. Additions, reorders and no-op changes need no new round of review. The receipt names removed items (W276):
  - text mode prints `warning: removed N of M criteria items for #ID: …`;
  - `--json` adds `{code:"W276", id, line, message, removed:[…], from, to}` to `warnings`;
  - `--dry-run` also prints `criteria items: A → B` when the count changes.
  - W276 names unmatched removals, even if unrelated additions leave the total unchanged. A matched rewording instead prints `note: reworded N criteria item(s) for #ID: 'old' → 'new'` and adds `criteriaChanged: [{id, from, to}]` to JSON.
  - Feeding `show --json`'s `.criteria` (the flat `；`-joined string) back into `criteria --criteria`/`narrow --criteria` is safe only when the split is provable by the same rule as `sync --criteria-items` (starts with a list marker, every part continues the same list, no cut inside inline code): then it is written as the list and the report says `note: split flat criteria into N items` (also on `--dry-run`). Anything else is one item, and W276 names what the collapse removed — prefer writing the items to a file and passing `--criteria-file`.
  - W276 exists only at write time; `check` never reports it. Before sharing a ledger that records an explicit closure override (`criteria-items:v2`), upgrade all writers. Earlier records remain readable.
- **Rename one label line with `body --relabel` (round 40, #216).** `issuemd body FILE ID --relabel "OLD" --to "NEW" [--occurrence K] (--dry-run | --if-unchanged S)` changes the name inside `**…**` on the Kth line whose label is OLD; the colon, the text after it and a trailing `<!-- issuemd:seq … -->` stamp stay byte-identical, as does every other byte of the ledger.
  A qualified `**X**（…）` is one name, `X（…）`: pass it whole as OLD; it becomes `**NEW**`, so the qualifier is part of the name and NEW must restate it to keep it (`--relabel "根因（初判）" --to "原因（初判）"` writes `**原因（初判）**`).
  Exit 2, nothing written, when: OLD is missing (the listing is the `--before` one) or repeats without `--occurrence` (lines listed), K is out of range, NEW is already a label of that body, OLD is a criteria label and NEW is not (except uncovered explanatory prose when the criteria and block boundaries are proven unchanged; use its full S-I), NEW would turn prose into criteria, NEW is empty, has `**` or a newline, or the issue is closed. It is the way out of W275 (duplicate label).
- **Append refusals name the way out.** A refused `body --append` (the text would change or obscure criteria) ends with both exits: start the text with a label line, or `--before 验收判据`; a first line that is a sentence-form bold (`**…。**`) is called out as "reads as a sentence, not a label"; a first line that already is a plain label is told to start with a review label (`**复核记录（YYYY-MM-DD）**：…`) instead.
  - The gate judges the text as written, stamp included (round 41, #262): a stamped round such as `**现场**：补充。` followed by a bullet list is its own round, so it appends without W268. A hand-written (unstamped) `**结论**：数据已失真。` before a list still warns W268 and blocks `close`, and appending `**结论**：数据已失真。` (or a standalone `**现场**`) followed by an item that continues the criteria numbering (`3. 丙。`) is still refused.
  - **Which label gets the stamp (round 41, F4).** The stamp goes on the first label of the appended text that is not in the stop family; if the text starts with a stop-family label, that label is skipped, not stamped, and the stamp lands on the first later non-stop label. The stop family is the skeleton words (`现象`, `根因`, `期望`, `影响`, `诚实边界`), the criteria family (labels containing `判据`, `判定`, `验收`, `完成标准`, `现状`, `答案`, …), the decision words (labels starting with `结论`, `建议`, `修法`, `优先级`, `档位`, `范围`, or containing `裁定`/`口径`) and the pointer labels (`外置`, `外移`, `历史`, `历轮`, `更早`). `决定` is not in the stop family, so `**决定**：…` is stamped. So `**结论**：…` followed by `**现场**：…` stamps `现场`; to stamp the round yourself, lead with a non-stop label such as `**复核记录（YYYY-MM-DD）**：`.
  - Append each new round in its own call. For example, start the first input with `**复核记录（2026-12-10）**：基线结果`, then start the next input with `**复核记录（2026-12-11）**：回归验证`. Put that round's evidence beneath its own header. A second round on the same day can use the same dated review head: the tool adds a suffix rather than requiring you to invent a new label. Do not begin the round with `**状态**` (the status belongs in the table) or a protected decision label such as `**结论**` if you want the head stamped.
  - `--dry-run` prints the same W281 note a real write does. A `--before` miss lists each label once, in body order, with its lines (`(L86, L88) — ×2, add --occurrence N`, `(criteria)`). `close --criteria-file` with several lines is refused after the ledger opens, so the copy depends on whether the body already holds criteria.
<a id="body"></a>
- **`body --append --before LABEL`** inserts a block before a unique visible label without touching the criteria. Give the incoming block its own label (`**复核记录（YYYY-MM-DD）**：…`); unlabeled text is wrapped in a dated `**复测记录（YYYY-MM-DD）**：` label (` 2`, ` 3` on a clash) when it goes in with `--before`, or at the end of the body right after the criteria block (at the end after any other block it simply continues that block), and a bold heading on the first line is folded into that label (never left as an empty parent).
  - A missing label with a near candidate prints at most three lines: `did you mean **X**?`, the `--before` hint and the `show FILE ID --json` pointer; with no near candidate it lists the available labels one per line; an ambiguous label is refused. An append that would make an existing label appear a second time is refused — that would leave the label unaddressable for every later `--before`; rename it, use a different label before the block, or replace the body. `Q`/`A` dialogue is exempt (it may repeat).
- **`body --body-file` names what it drops.** A whole-body replacement reports, in both `--dry-run` and the real write:
  - `body blocks: +a -b (labels…)`, and for any non-empty block that disappeared a `removed non-empty block(s)` warning — visibility, not a gate: a deliberate trim still works;
  - removed criteria items as W276 (`warning: removed N of M criteria items for #ID: …`; the `--json` shape is above);
  - `warning: duplicate label **X** in #ID (Lx, Ly)` when the new body repeats a label.
  - W280 (write-time only, never from `check`, never a gate): one `warnings` record per block that was removed, emptied, or kept its label but lost non-empty lines, and for shrunk `(preamble)` text: `{code:"W280", id, line, message, label, occurrence?, change:"removed"|"emptied"|"shrunk", lines:{before, after}, bytes:{before, after}}` (`lines` counts non-empty lines; `occurrence` only for a duplicated label). Text mode adds one line for shrinks: `warning: W280 #ID blocks shrank (non-empty lines): **根因** 5 → 1`. Rewording that keeps the line count is quiet; renaming one copy of a duplicated label (`复核记录` → `复核记录 2`) is reported as renamed, not removed, when the content is the same or keeps the old block's first non-empty content line; unrelated content under the numbered label is a removal (W280 `removed`; the manifest needs `allowRemove`).
  - Removing **all** criteria items is refused (exit `2`). Keep the original `**验收判据**` block in the new body, edit the criteria with `criteria FILE ID --criteria TEXT`, or pass `--drop-criteria` to empty it deliberately. `show FILE ID --body-only` prints the original block. A single-issue replacement that omits the block when emptying it leaves an empty `**验收判据**` heading for the next edit. The W276 write receipt reports the removal.
  - `body --append` never drops blocks.
  - A repeated dated review label is renamed, not refused (round 41, #265): appending `**复核记录（YYYY-MM-DD）**：…` (or `复测记录`/`复跑记录`) a second time the same day becomes `**复核记录（YYYY-MM-DD） 2**`, then ` 3`, with a stderr `note: renamed …` and `relabeled: {from, to}` in `--json`. Any other repeated label (`**现象**`) is still refused.
- **Round stamps (`<!-- issuemd:seq N YYYY-MM-DD -->` at the end of a label line) are kept for you; never write or edit one by hand.** `body --body-file` and `--from-manifest` keep every stamp the old body had, even on a renamed or moved label, put a lost stamp back on a label whose name is unique in both bodies, and strip any stamp the old body did not have (a hand-written or copied one); `new --body-file` strips copied stamps the same way. Stamps quoted inside a fence or HTML comment are left alone. Counts come as `stamps: restored R, dropped D, stripped S` on stderr and `stamps: {restored, dropped, stripped}` in `--json` (omitted when all zero; never a warning); a manifest item left unchanged still lists its counts with `noChanges: true`. A dropped stamp only weakens `--keep-latest` ordering.
  - **Which writes stamp.** `body --append` (also with `--before`, and when the append creates a missing body) and `narrow --note` stamp the round they write: the first non-stop label of the written text gets the stamp, N one above the id's highest stamp (open body, its in-ledger evidence frames, and archive frames when the id has a pointer). Any stamp in the written text is stripped first (counted as `stripped`). An append whose first non-stop label is a continuation (`本轮…`, `补充…`, `同轮…`) continues the current round and gets no stamp, so put a new round in its own append, starting with its own label. When a round cannot be stamped (the archive file exists but cannot be read, or the label line ends inside an open comment or code span, or in a hard break), stderr says `note: #ID round not stamped: …` and the write goes ahead.
  - `new --body-file`, whole-body replacement and `--from-manifest` never add a stamp: renaming an old round must not make it the newest. **To add a review round, use `body --append`.** How stamps order rounds for `--keep-latest`: compaction.md.
- **`body FILE --from-manifest PATH`** replaces several bodies in one commit. Every id must be a unique open issue with one body. The batch is proved to touch nothing outside the selected bodies (archives and link-reference targets included) and writes nothing when it fails. One plan covers the batch.
  - A manifest item that differs from the current body only by trailing blank lines is `(no changes)` (no `replaced` receipt); a change in a middle line still replaces.
  - Each item takes `id`, `file` (relative to the manifest), and optionally `"dropCriteria": true` and `"allowRemove": ["LABEL", …]`.
  - Removing or emptying a non-empty block other than the criteria needs its label in that item's `allowRemove`; otherwise the whole batch exits `2` naming `#id` and the labels.
  - Unlabelled prose before the first label counts as the block `(preamble)`: list `"(preamble)"` in `allowRemove` to drop it. One `body --body-file` names the same loss as `warning: #ID loses text in …` and still writes.
  - Removing all criteria items needs `"dropCriteria": true` (W276 still reports it).
  - Shrinking a block needs no `allowRemove`; removed, emptied and shrunk blocks are W280 records in `warnings`, exactly as for `body --body-file`.
  - `--json` (dry-run and apply) carries `items: [{id, bytes, blocks:{added, removed:[{label, lines, bytes, emptied?}], renamed?}, criteria:{from, to, removed, changed?}}]`.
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
  issuemd body FILE --from-manifest m.json --dry-run        # whole diff + `plan: v2:DATE:…`
  issuemd body FILE --from-manifest m.json --if-plan TOKEN  # apply exactly that plan
  ```

## close

Use the ledger’s status names; the new English template defaults to `Open` and `Fixed`. For a list, prefer `--criteria-from-body`, which reads its original item boundaries. Explicit one-line criteria such as `1. A；2. B` record a proven split; a separator inside quotes, brackets or code is literal. To confirm that an existing closed cell is one item, preview `issuemd sync FILE --criteria-items --accept-flat ID --dry-run` and run its `next:` command. A preserved body with conflicting boundaries takes precedence.

- **`close` never drops criteria silently.** With no flag it promotes the body's `**验收判据**`; if there is none it refuses (exit `2`) — choose a closed status (for example `--status Fixed`) and pass `--criteria TEXT`, or use `--keep-body` / `--no-criteria` to choose deliberately.
  - On an already closed id, `close FILE ID --criteria TEXT` updates only the table cell; status, summary, and body stay untouched, and stderr reports the old and new values.
  - If that cell was moved to `<stem>.archive.md` (`…（全文已外移）` with a `kind=criteria` pointer), the rewrite exits `2` and writes nothing: it would drop the pointer and orphan the frame. Read the text with `show FILE ID --archived`, `reopen` to get it back into the body, or add `--replace-archived-criteria` to rewrite anyway (`check` then reports the frame as W279). See `compaction.md`.
  - Repeating a close that already matches the row (same status and criteria) is `(no changes)`, so timeout retries are safe. With `--criteria-from-body` (or `--no-criteria`) that holds only when the id has an archive pointer — resuming an interrupted backup close; otherwise it exits `2` `#N is already closed` (someone else closed it).
  - `--criteria-from-body` refuses when the block is missing or empty.
  - A fence *under* the label is part of the criteria (its content is promoted); a `**验收判据**` line *inside* a fence is just text and never starts a block of its own.
  - Lists in one block are joined with `；` in the cell. The flat cell cannot recover literal `；` boundaries; use `criteriaBlocks` or keep the body for source structure.
  - Multiple non-empty canonical blocks (W206), later non-empty criteria aliases (W264), or a sentence-shaped bold boundary in a criteria list (W268) block automatic close if it would delete the body. Review every source line and pass complete criteria with a chosen closed status (for example `--status Fixed --criteria TEXT`), choose `--no-criteria` intentionally, or use `--keep-body`.
  - An empty `--criteria ""` is refused (an unset variable, usually); say `--no-criteria` if you mean it.
  - `close --criteria` accepts table-cell text: `\|` spells a literal pipe, while the separate `criteria --criteria` command writes body text literally. If `close` normalizes an escaped pipe or backslash sequence, stderr shows the stored value.
  - A criteria lifted from the body that a table cell cannot store — a backslash directly before `|`, as in a shell `echo a \| b` inside a fence — is refused (exit `2`) instead of being silently rewritten; choose a closed status and pass `--criteria TEXT`, or use `--no-criteria` (the default backs the body up verbatim to `<stem>.archive.md`; `--keep-body` keeps it in 附录). `criteria`/`narrow` warn at write time when an item has such a `\|`.
<a id="e106"></a>
  - Close also refuses if it would make any pre-existing error disappear, except the selected issue's own E102; repair E106 or other errors before closing.
- **`close` backs a prose body up before deleting it.** If the body holds anything besides empty skeleton labels and the criteria being promoted — prose, fenced logs, comments — a close without `--keep-body`/`--drop-body` first appends the body as a frame to the archive file `<stem>.archive.md` beside the ledger (`issue-x.md` → `issue-x.archive.md`), then deletes it from 正文 and leaves one pointer comment at the top of `## 附录` (`<!-- issuemd:archived kind=body key=57 sha256=… -->`). `reopen` restores the body from that frame.
  - The receipt says `#57 body backed up to issue-x.archive.md (N lines, M bytes, sha256 1a2b3c4d); reopen restores it`. When this close created the file it adds `note: created issue-x.archive.md — commit it together with the ledger` — do that (see "The archive file" in [compaction.md](compaction.md)).
  - `--json` adds `archive: {file, kind, key, sha256, lines, bytes, appended, created, durable}`; `appended:false` means the same frame was already there and was reused. `--dry-run` prints the ledger diff, then the archive-file diff (`+++ b/issue-x.archive.md`).
  - `--keep-body` keeps the body in 附录 as before (W250; `prune` or `prune --to-archive` it later). `--drop-body` deletes it with no backup and no pointer (git history keeps it) — a deliberate choice; do not add it by reflex.
  - Every close path first removes a stale pointer for that id; only the default backup writes a new one.
  - **It never falls back to a silent delete.** When the archive file cannot take the frame (a torn tail, another ledger's header, read-only, a pointer whose archive file is missing, pointers to frames the file does not hold — e.g. an older checkout, Windows), close exits `2` or `3`, says why, and offers `Choose: --keep-body … or --drop-body …`. If the archive file changed while closing (exit `4`, a race) nothing was deleted: retry the same command — do not reach for `--drop-body`.
  - A skeleton-plus-criteria body still closes with no flag and no backup. `--drop-body` is a no-op on already-closed rows. If prose `#N` references in the body reserved ids, the receipt notes they are no longer reserved.
  - Reopening, appending evidence and re-closing appends a new frame for the new body; or add a review note to the *already closed* row directly with `close FILE ID --note TEXT` (or `--note-file`), which appends a new note key without touching the row or criteria — no reopen needed.
  - On an *open* issue `--note` closes it, so it needs an explicit `--status` (round 40, #265): without one, `close` exits `2`, writes nothing (also under `--dry-run` and `--if-plan`) and prints two alternatives: `to close it:` adds the ledger’s fixed status; `to only record a review:` previews `narrow` without changing the status or criteria.
  - `close ID --note X --status <the current status>` also appends; a *different* `--status`, or combining `--note` with `--criteria`/`--keep-body`/`--no-criteria`, is refused.
- **Close review notes** are independent frozen appendix records; they do not replace acceptance criteria and may be combined with `--keep-body`. `--note` is one line; `--note-file` accepts UTF-8, including stdin.
  - A preview reports the note key, digest, and a `plan: v2:DATE:…` token (`--json` field `plan`) — also for a note on an already-closed issue. Reapply the same note and options with `--if-plan TOKEN`.
  - A token from another snapshot, date or candidate, or one already applied, exits `4` and never writes a second note.
  - Replaying a note on an already-closed issue writes nothing when its text equals that id's latest note frame (a retry after a lost receipt is safe): stdout `(no changes)`, stderr `note: already recorded as K` (K is that frame's key, e.g. `2.1`), `--json` adds `duplicate: true` and `noteKey: K`, and a preview has no `plan:`/`next:`. Only the latest frame is compared, so notes A, B, A still record the second A; the dedupe applies only when nothing else changes (no other `--status`, `--criteria`, `--keep-body`), not to `close --note` on an open issue, and not to an `--if-plan` apply, which is judged by its plan alone.
  - Notes outlive a reopen: `reopen` leaves every `### 关闭复核记录 #N` frame in 附录 as history, `show` of the reopened (open) issue still lists them marked as earlier (`关闭复核记录 1.1（date，Lnn，重开前）`; `show --json` adds `beforeReopen: true` to each `closeNotes` item of an open issue, never on a closed one), and a later close + `close --note` continues the numbering (`note: 1.2`).
  - Correct an earlier note without touching it (round 40, #264): `close FILE ID --note TEXT --supersedes ID.N` (or `--note-file`) appends a frame marked `<!-- issuemd:close-note:v1 key=ID.M supersedes=ID.N lines=L -->`; the old frame stays byte for byte. It works on a closed row and in an open row's real close (`--status` given, e.g. superseding a note from before a reopen). One id, one key, and a note are required (else exit `2`).
  - KEY must be a note of the same id that nothing supersedes yet, else exit `2` naming the keys you can supersede (`available: 1.2`). It always writes a new frame, even with the latest note's text, except a replay: the latest frame already supersedes the same KEY with the same text → `(no changes)`, `duplicate: true` (checked before "already superseded"). The plan token binds the key.
  - A hand-edited `supersedes=` pointing to a missing key, another id or a later key, or a note superseded twice, is `W273` for that id; builds before round 40 read the new marker as `W273` too (the safe direction).
  - If a direct close without `--if-plan` loses its receipt, inspect `show --json` but do not claim which of several identical notes proves that call succeeded.
- **Several ids in one write** (round 40, #261): `close FILE 3 5 7 [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|- | --notes-manifest PATH | --notes-dir DIR] (--dry-run | --if-unchanged S[-I])`.
  - Each id is planned, in the order given, exactly as `close FILE ID` would plan it on the result of the ids before it (criteria from the body, body backup, W264/W268/W281 refusals, note frame, criteria items record); the result is byte for byte what closing them one at a time on the same day writes. The ledger is replaced once and every body backup frame is appended to `<stem>.archive.md` in id order.
  - The apply needs the preview's gate: `--dry-run` prints `next:` with the file- and input-bound `--if-unchanged S-I` token; without `--dry-run` or `--if-unchanged` the batch exits `2`. A single-id close still needs no gate.
  - Every id must be an open single-id row: a repeated id, a closed id or a merged/range row exits `2`. `--criteria`, `--criteria-file`, `--criteria-to-archive`, `--criteria-manifest`, `--if-plan` and `--supersedes` take one id and exit `2` with several.
  - `--note`/`--note-file` writes the same note to every id, one frame each (`3.1`, `5.1`, …), and needs `--status` (the refusal names the first open id and replays the whole command).
  - Any id refused: nothing is written (ledger and archive file untouched). Every refused id is listed as `#ID: <its own refusal>`, then `issuemd close: nothing written (k of n refused)`; the exit code is the largest; `--json` carries `ids`.
  - Receipt: `wrote FILE #3, #5, #7 closed as Fixed (snapshot …)`, with each id's body backup line. `--json` adds `closed: [ids]`, `archive: {file, created, frames: [{key, sha256, lines, bytes, appended}]}` (the single-id shape is unchanged) and `notes: [{id, key}]` with a note.
  - Frames go to the archive file before the ledger is replaced: if the ledger write fails or the process dies in between, the frames stay (harmless); re-run the same batch (a fresh `--dry-run`, then its `--if-unchanged`) and every frame is reused (`appended:false`). An archive file that changed while closing exits `4`: retry the same command, never `--drop-body`.
  - Frames are dated the day of the apply: a preview before midnight applied after it dates them the next day.

To add different notes in one batch, choose `--notes-dir DIR` or `--notes-manifest PATH`.

```bash
issuemd close FILE 3 5 7 --status Fixed --notes-dir review-notes --dry-run
issuemd close FILE 3 5 7 --status Fixed --notes-manifest notes.json --dry-run
```

- In a notes directory, use one `<id>.md` file per note, such as `3.md`. Every `.md` filename must match a batch ID. Other extensions are ignored.
- A manifest has the shape `{"version":1,"items":[{"id":"3","file":"review-notes/3.md"}]}`. Relative note paths start at the manifest's directory. IDs are strings and each may appear once.
- A batch ID with no entry closes without a note. Use one note source per batch and pass `--status` when it supplies a note.
- Note files use UTF-8 and the usual close-note limit of 300 lines and 16 KiB. The per-ID sources require safe no-follow file reads, which are unavailable on Windows.
- Run the preview's printed `next:` command with its full `--if-unchanged` token. If the manifest, directory's note list or any note file changes, the batch exits `4` before writing the ledger or archive.

<a id="status"></a>
## status and reopen

To register a project status in the existing `## 状态口径` block, preview the addition and review the one-row diff.

```bash
issuemd sync FILE --statuses --add 待复测 --class open --dry-run
```

Run the preview’s `next:` command, then use the name with `new --status`, `narrow --status`, `reopen --status`, or `status` for an open issue. Use `--class closed` for a status that belongs in the closed table. Names are case-sensitive and allow internal spaces. ASCII commas, Markdown markup, and control characters are reserved. Use a writer that supports custom declarations, including for `adopt` and `sync --guide`.

- **`status` refuses to cross the open/closed boundary** — that is a `close`/`reopen`, because crossing changes three places, not one. It also repairs a typo'd status word (`W220`) inside the same table.
<a id="reopen"></a>
- **`reopen`** uses the ledger’s default open status (`Open` for the starter, `未决` for a legacy Chinese ledger). Use `--status Watching` or `--status "Partially Resolved"` to choose another starter status. The old open status is not recorded. Reopen of an already-open issue is a no-op unless explicit `--status` names a different open status.
  - With no kept-body archive, only `Fixed` (`已修` in a legacy ledger) restores the closed-table cell as `**验收判据**`; other closed statuses restore it as `**关闭理由**`.
  - If the cell is empty, reopen succeeds but stderr says to add acceptance criteria; W261 remains, so `--strict` fails until you add them.
  - A restored body (kept or backed up) whose closed-table criteria differ: for `Fixed` (`已修` in a legacy ledger) the table's items become `**验收判据**` and the old block is kept as `**重开前的验收条件**`; for other statuses the cell is a closing reason: the body's `**验收判据**` stays and the cell is added as one `**关闭理由**` line (a later reopen updates that last line in place instead of adding a second).
  - If that `**关闭时判据**` differs from the actual canonical criteria, `check` reports [W285](check-codes.md#w285) (advisory). Close from the body exits `2` even with `--keep-body`. Read the whole body and preserve the historical line. To update unambiguous current criteria, preview `issuemd criteria FILE ID --criteria-file PATH --dry-run`, with PATH replaced by the reviewed criteria file. To close with an explicit reviewed result, choose a closed `--status` and preview with `--criteria TEXT`.
  - For a closed issue, duplicate or hidden `## 附录` sections make `reopen` refuse with exit `3` (W266); `issuemd adopt FILE --dry-run` previews the merge. Duplicate archives within one section still give exit `3`. `close --keep-body` can create a missing appendix and refuses duplicate sections.
  - `reopen` reclaims an empty, tool-created appendix carrying `<!-- issuemd:appendix:auto -->`, while preserving pre-existing appendices and any user content.
  - **Reading a backed-up body** needs no reopen: `show`, `show --body-only`, `show --label` (and `--archived`) and `list --json --with-body` resolve the pointer to its frame (sha checked as reopen does). Text views say `note: #57 body read from issue-x.archive.md (frame L…, sha256 …)` on stderr; `--body-only` prints exactly what a kept body would. A missing or mismatched frame is named on stderr (`… cannot be read: …; see W277/W278 in: issuemd check FILE`); `--body-only` then exits `1`.
  - **Restore order**: a kept-body archive in 附录 *and* a pointer for the same id → exit `3` naming both (remove the stale one by hand); only a kept-body archive → restored as before; only a pointer → the matching frame in `<stem>.archive.md` is restored line for line and the pointer removed (the frame stays); neither → skeleton.
  - A pointer whose frame is missing or unreadable (or two pointers for one id) is exit `3`; restore the archive file (for example from git) and retry, or reopen with `--skeleton` on purpose — that drops the pointer and leaves the archive file as it is. An archive file that exists but records another ledger (a rename) is also exit `3`, with no `--skeleton` offer: fix its header (see "The archive file" in [compaction.md](compaction.md)).
  - **With nothing to restore (a `--drop-body` close or an older ledger), the reopened body is a skeleton rebuilt from the row** (criteria and closure reason included); reopen says so on stderr and names the recovery path (`git log -p -- FILE`).

## Input files, titles, priorities and receipts

- **`--body-file`** (for `new` and `body`) is the text that goes *under* `### Issue N: <title>` — never include the heading yourself. An `### Issue N:` heading anywhere in the file is refused (exit `2`, `contains an issue heading at input LN`). Minimal file: `printf '**现象**：…\n\n**验收判据**：…\n' > body.md`. To edit a paragraph, use `show FILE ID --body-only`, edit the text, then pass it to `issuemd body FILE ID --body-file -`. To add a retest note, pass just the new paragraph to `body --append --body-file PATH|-`.
- **`body` and `new` take no inline text.** `--body` (and `--text`, `--body-text`, `--content`) or extra positional words exit `2` and name `--body-file -`, e.g. `printf '%s\n' 'text' | issuemd body FILE ID --append --body-file -`.
- **A title starting with `-`** must be attached with `=`: `--title="--body-file 的语义"`; otherwise you get `Option '--title' argument is ambiguous`.
<a id="priority"></a>
- **Priorities are `P0`–`P3` or empty.** `new` refuses anything else; `check` warns `W221` about existing ones. `issuemd` stores the value and defines no tiers: it does not check whether a priority matches the issue's state. A team may adopt a mapping (a common one is `P0` data loss or security, `P1` the main path is blocked, `P2` usable with a workaround, `P3` experience or documentation), but that is a convention, not something the tool enforces.
<a id="split"></a>
- **`split` never invents a body.** Use `issuemd body FILE ID --body-file -` to add missing bodies. For more than three missing bodies, stderr shows the count, first and last id, and how many ids were omitted. Get the complete E102 list from `issuemd check FILE --json`. If splitting creates W212 duplicate-summary warnings, split succeeds but stderr names the affected IDs and recommends renaming one after splitting.
- **A no-op write says so.** If the verb would leave the bytes identical, stdout is one line `(no changes)` and the exit code is 0 — the same words `--dry-run` uses. A real change keeps stdout empty (`new` prints only the id). On success, stderr includes `wrote FILE <operation> (snapshot S)`. Use the new snapshot when a later write needs only a content comparison. For a reviewed write, preview it and run the new `next:` command. An `adopt` that changes nothing prints `(no changes)` and then its report; a real conversion prints the report starting with `adopt: FILE`.
  - A no-op return still checks `--if-unchanged S-I`: a file identity or input digest mismatch exits `4` with E132 even when nothing would be written; a bare `S` behaves as before.
- **`new` checks its own incoming references.** A *table* in the proposed body that cites the ID `new` would assign is refused (exit `2`, naming the cited row and its IDs). A prose mention of the issue's own new number (`见 #21` inside #21's body) is fine, with or without `--id`.
<a id="rename"></a>
- **`rename` reports changed title copies on stderr.** Both preview and a successful write show the old and new values for each affected summary or title.
- **`new` prints the id it filed** — one line on stdout (`ID=$(issuemd new FILE --title "…")`). Use that; don't re-`list` to guess the newest row while others may be writing.
- `new` refuses (exit `2`) a summary that an **open** issue already has (compared after NFKC/case/space folding) and names that issue — after a timed-out retry, that usually means your first call landed. `rename` and `reopen` refuse the same way when another open issue already has that summary. Add `--allow-duplicate-title` only when it really is a second issue; `check` then keeps reporting the pair as `W212`.

A write verb that cannot find the id exits `1` with the message on stderr, so a `--dry-run` diff on stdout is never mixed with it (with `--json`, this becomes `{ok:false, code:1, …}` on stdout).

When `new` fills a gap a prose reference reserved (`见本台账 #21`), it steps over the number, records it in the preamble `skipped` marker, and says so on stderr (`note: skipped #21 (cited at L90); if #21 is this new issue, use --id 21`, with the line number `check` shows after the write; `--json`: `skipped: [{id, cited: [{line}]}]`), on both `--dry-run` and the real write. An explicit `--id N` past the next free id records the ids it jumps over in the same marker (`note: skipped #21–23 (jumped over by --id 24); …`), so W282 does not report them and they stay fileable with `new --id`; a suffixed id (`--id 5a`) jumps by its integer part. An explicit `--id N` for a number only a prose reference reserves *registers* it — that is what W271's advice means — and says so: `note: registers #21 referenced at L88 ('…')`. Numbers held by a row, a close note or a cited table are still refused.

If `new --id N` is refused because a table in an archived evidence frame of an open issue cites N, the refusal names the way out: `issuemd body FILE K --from-archive --dry-run` (then `--if-unchanged S`) puts that round back, then edit the table or pick another id. A closed owner keeps the plain `pick another id`.

## Which verb records a note

**Which verb records a note.** They differ on purpose:

| Verb | Where the text goes | Label added to unlabeled text | Refuses |
|---|---|---|---|
| `body --append` | end of the open body (or `--before LABEL`) | `**复测记录（YYYY-MM-DD）**：` (after criteria / with `--before`) | duplicate labels, criteria labels |
| `narrow --note` | before the criteria, or at the end if none exist in review-only mode | `**复核记录（YYYY-MM-DD）**：` | headings and comments; an inner label from line 2 on |
| `close --note` | a counted, frozen frame in 附录 | none (stored verbatim) | nothing in the text; one line for `--note`, any for `--note-file` |

<a id="expunge"></a>
## expunge: closed rows out of the ledger

`issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S-I)` moves closed single-id rows, byte for byte, into a plain Markdown file and adds their ids to the preamble's `<!-- issuemd:expunged: … -->` marker (a high-water marker is written first if there is none). `27`, `27a`, and `27b` are independent IDs. Retiring `27b` permanently reserves that exact ID even if the export is lost. Its numeric base still counts toward the allocation high-water mark.

The same write records grouped `issuemd:expunged-to:v2` routes and the exact IDs that require proofs. Each proof checks the row and its owned attachments against the digest in the ledger. `--to` itself is relative to your current working directory; the recorded path is relative to the resolved ledger directory. A large export names the number of closed rows it removes and leaves behind. `show N`, `new --id N`, `reopen N`, and a second `expunge` name the recorded destination when refusing an expunged id. The JSON failure includes `expungedTo` when a destination is recorded. `check` reports damaged, missing or incompletely inspected v2 exports as W291, which fails `--strict` only. Older v1 records retain advisory W287 and are reported as unverified. Upgrade all writers before producing v2 routes.

- The export carries the id's original inline attachments and all the archive frames its pointers depend on, including nested evidence. The blocks are fenced under `## Attachments of #ID` and the original companion frames remain intact. You can read the v2 export without the companion file. Tool-generated moved evidence follows if this issue owns its only proved link. Shared, missing, explicitly lost or otherwise unverifiable evidence prevents retirement. Commit the ledger and export together, with the companion archive that the ledger still uses.
- Each target begins with the generated owner heading, blank separator, and matching closed-table header and separator. Append to a compatible generated file or choose a new file. The preview verifies the actual candidate against all active v2 claims at that target. Its full `S-I` binds the ledger, resolved target, planned operation, and the source archive identity and bytes or its absence. If a dependency changes, preview again.
<a id="w210"></a>
- Exit 2 covers an open or already retired ID, a shared or range row, and a move that would leave a remaining `并入 #ID` row without its exact target (W210). Include a dependent closed singleton by its full ID. Use `split` on shared rows of up to 1,000 members, or separate larger rows by hand while preserving each ID. A closed suffix singleton can be expunged directly. A missing unretired ID returns exit 1.
- Exit 3 covers ambiguous row ownership, invalid retirement or skipped markers, unverifiable archive pointers (including evidence inside a backed-up body), a body still under 正文, and attachment bounds or ownership the planner cannot prove. A symlink, hard-linked or other-device target and a move that would free another ID's reservation also return exit 3. Choose a separate plain Markdown target for `--to`.
- If the target was written but the ledger was not, preview again against the same target. The retry reuses identical rows and attachments, but refuses conflicting or duplicate rows for the selected id, changed attachments, and targets explicitly headed for another ledger. Numeric and suffix retirement both keep the source row if target durability cannot be confirmed or if the export fails verification before replacing the ledger. A refused write may leave a published export behind; inspect it and run a new preview. The two files are not updated atomically together. `check` reports an id that is in the marker but still has a row as W265.

**Relocating verified exports.** `issuemd expunge FILE ID [ID…] --relocate --to NEW.md --dry-run` checks the selected v2 IDs using their recorded owners and moves their routes to a distinct target. This also works on a renamed or copied ledger whose original exports are still at the recorded relative paths. Apply with the preview's full token. The old files and unselected routes stay intact. After renaming a ledger, relocate each affected route before expecting `check --strict` to verify it under the new owner. A fresh preview can reuse byte-identical output from an interrupted write.

<a id="repair-evidence-left-behind-by-an-older-export"></a>
## Repair evidence left behind by an older export

`issuemd sync FILE --repair-export ID --dry-run` previews moving an orphan W289 definition for a retired integer ID into its recorded export. The tool checks the export's owner, original body pointer, and surviving links before offering an apply command. A missing archive, another reference, or ambiguous ownership prevents the move. This command does not remove any companion archive frames.

On POSIX, review both diffs and run `next:`. If publication stops after the export lands, preview again against the same ledger and export; an identical complete attachment can be reused. On Windows, the command previews without an apply token because it cannot confirm export directory durability.

## Write cost grows with the file

**Batch append:** `body FILE --append --from-manifest PATH --dry-run` reviews all items together. Supply only `id` and `file` per item, for existing open bodies. Apply the printed `--if-plan`; the preview date and input are bound, and an invalid or changed input prevents all writes. A batch replacement names rewritten or removed blocks from the latest review round (including its attached labels), in the preview and the apply report. It still requires `allowRemove` for removal or emptying of a non-empty block.

**Write cost grows with the file.** Every write re-parses, re-checks and rewrites the whole ledger: one `body --append` took 0.5–0.7 s on a synthetic 803 KiB ledger and on an 847 KiB real one (round 37, idle machine), about twice a full `check`; budget roughly 1 s per write on ~850 KiB ledgers. To change many bodies, use one `body FILE --from-manifest PATH` batch (10 bodies: 0.74 s, against 5.5 s for 10 single writes).

## Fix a criteria label on one issue

For a numbered or bulleted list under an unambiguous alias such as `**验收标准**`, run `issuemd sync FILE --criteria-labels --ids ID --dry-run`. Review the change, then run `next:`. To repair several named issues, use a comma list or repeat `--ids`. With a qualified label such as `**验收判据**（全局）`, use the `body --relabel` preview named by W261. It shows the qualifier that would be removed. If competing labels are named, review their contents and explicitly write the current criteria.

## Write receipts in JSON

**Write commands accept `--json`.** `new`, `close`, `reopen`, `status`, `rename`, `body`, `criteria`, `narrow`, `priority`, `split`, `prune`, `expunge`, `sync`, `adopt`, `limits`, `section` and `unlock` return one JSON object on stdout instead of text: `{ok, code, command, id?, dryRun, snapshot, receipt?, report?, plan?, diff?, warnings[], stdout?, error?}`.

Two agents can apply separate reviewed tail appends to the same open issue when both are single top-level review blocks with distinct labels and explicit round number/date pairs (for example, `**复核记录（第7轮 2026-12-14）**`). An `r3` token allows independent tails to land first and fixes the reviewed content, not its generated stamp ordinal (`roundSeq` on an applied JSON receipt). The original body prefix and all existing bytes must still match the proof; a conflicting round requires another preview. Issues with detached evidence or archive-backed stamps keep their existing `r2`/exact-review behavior.

A duplicate-label refusal from `body --append --json` adds `conflict.kind: "duplicate-label"`, `label`, and any positions it can prove: `existingLedgerLines` in the source ledger and `incomingInputLines` in the original body input, both 1-based. The command still exits `2` and does not write.

`snapshot` is the content baseline. Do not pass it to `--if-unchanged` for a write whose preview binds what was reviewed: apply with `ifUnchanged` (the S-I token), `nextCommand`, or `plan` (`--if-plan`) when the envelope carries one. The preview `receipt` describes the proposed action, and the applied `receipt` records the completed action. A bare `snapshot` is enough only where the verb allows content-only CAS without external input, such as `status`. Even for `body --append`, use the full token when applying conditionally.

`warnings` holds only the warnings this write *added*, plus write-time W276 entries for removed criteria items and W280 entries for removed, emptied or shrunk body blocks. On failure the exit code is unchanged (1/2/3/4), stdout is `{ok:false, code, command, error}`, and stderr keeps the human text. `--dry-run --json` carries `diff`; `close --note --dry-run --json` carries `plan`. Without `--json` every command prints exactly what it did before.

## Writing issues an owner can act on

Each open issue must stand alone: environment (`file:line`, command, raw output), reproduction steps, expected behaviour, acceptance criteria. Never pin a commit hash in prose — give the lookup command instead (`git log --oneline -3`). The closed table's 判据 column is the one place a commit belongs.

Don't write status into the body. The table is the only place status exists, which is why the table and the body can never contradict each other on that axis.

<a id="batch-new"></a>
## File several issues at once

 Use one reviewed manifest, not several independent previews against the same snapshot:

```json
{"version":1,"items":[{"title":"Document the setup","file":"setup.md","priority":"P3"},{"title":"Verify the default configuration"}]}
```

```bash
issuemd new FILE --from-manifest intake.json --dry-run --json
# Review the diff and ids, then run nextCommand.
```

When a batch escapes a pipe or exceeds a body budget, `itemDiagnostics` lists affected IDs in manifest order, with `titleEscaped` and/or `budget: {after, limit, over}`. The report gives a repair preview to run after the new ID exists.

`title` is required; `file` is relative to the manifest unless absolute, and may be omitted for a skeleton. `status` defaults to the ledger's open status, `priority` to `P2`. The CLI prints `ids` in input order in both JSON receipts; IDs need not be consecutive. An earlier body's references can reserve numbers for later items. Use single `new` for explicit IDs. There is no manifest-local reference syntax. An invalid item refuses the whole batch. An old preview cannot be applied when the ledger, inputs or companion used to allocate IDs changed.

The manifest must be replayable JSON (1–1,000 items, up to 1 MiB and 32 MiB of body inputs in total). Use regular non-symlink files and independently delimited Markdown bodies. Safe capture is not available on native Windows; use single `new` or run the batch in WSL. Missing or damaged companions needed for allocation must be recovered first.

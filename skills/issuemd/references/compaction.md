# Compaction: the workflow, compact, body / section --to-archive, close --criteria-to-archive, close --notes-to-archive, the archive file, prune, section --drop, --move-evidence

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes. Batch body rewrites (`body --from-manifest`) are described in [writing.md](writing.md).

## Reducing the file

Start with `issuemd check FILE --json` and inspect `size.sections`. To shrink the main ledger while keeping its history, use the operation that owns the content.

| Content | Preview |
|---|---|
| Old reviews in an open body | `issuemd body FILE ID --to-archive --keep-latest 1 --dry-run` |
| A body kept in the appendix | `issuemd prune FILE ID --to-archive --dry-run` |
| Long closed criteria | `issuemd close FILE ID --criteria-to-archive --summary none --dry-run` |
| Old close notes | `issuemd close FILE ID --notes-to-archive --keep-latest 1 --dry-run` |
| An independent closed row and its eligible attachments | `issuemd expunge FILE ID --to closed.md --dry-run` |

Review the quoted ranges and apply the printed `next:` command. Re-run `check` and compare `size.rawBytes`. Frame moves into `<stem>.archive.md` reduce the main file while retaining those bytes in the companion archive. Store that file with the ledger. `expunge` retires the ID from active ledger workflows. Read its [retirement and export rules](writing.md#expunge) before applying.

## Where the bytes are

In a big ledger the open bodies are usually most of the file. `check --json` reports `size.openBodies` with `bytes`, `share` and `largest` (up to five `{id, bytes}` entries, biggest first). It uses the same UTF-8 byte count as W201, excluding each issue heading. Text `check` adds a `size:` line when the ledger is at least 128 KiB and the reported share is at least 0.5. The biggest lever is closing finished issues: `close` moves their bodies to `<stem>.archive.md`. Moving older review rounds out (`body --to-archive`, below) comes second. When archive writes are blocked, the line says closing will not shrink the ledger and refers to the `compaction:` line above for the reason; with no `compaction:` line it gives the reason itself, once (for a missing archive file that reason already names `issuemd sync FILE --archive-lost --dry-run`, with the real file).

Use `size.sections` for the main ledger's closed table and appendix. Use `size.archiveFile` for the readable companion archive's file bytes, frame count, and `byKind` breakdown. When the archive cannot be verified, inspect the diagnostics before interpreting an absent `archiveFile` field as zero. Frame restoration operates on the ledger and leaves the source frames in the archive. [Missing and unclaimed frame diagnostics](check-codes.md) explain how to recover pointers or verify gaps.

<a id="compact"></a>
## Compaction workflow

Moving history into `<stem>.archive.md` leaves a pointer block where the text was. A block consists of a visible label and one or more frame markers. The text can be restored in place. One reviewed preview, one write:

```bash
# 1. Preview. Nothing is written; stderr lists each move and prints `plan: v3:DATE:…`.
issuemd compact x.md --bodies keep-latest=1 --section "复核记录" --criteria-manifest m.json --dry-run
#    m.json (optional): [{"id": "191", "summary": null}]   (null = "N 条判据")

# 2. Review the excerpts: each "#ID move …" line shows the round's label, its first line and
#    its riding labels; "keep"/"skip" lines say what stays and why. Rounds that cannot be
#    ordered are skipped ("#ID skip: unordered — …"); move them by name with --block.

# 3. Apply exactly that preview.
issuemd compact x.md --bodies keep-latest=1 --section "复核记录" --criteria-manifest m.json --if-plan v3:…

# 4. Prove it and commit both files together.
issuemd check x.md
git add x.md x.archive.md && git commit -m "compact issue ledger"
```

- Reading moved text: `issuemd show x.md 120 --archived` (an open body with its old rounds expanded in place), `issuemd read x.md "复核记录" --archived` (a section), `issuemd show x.md 191 --archived` (a closed body plus its original criteria). On a closed id, `show --archived` prints the body frame as it was closed: evidence pointer blocks nested in it are not expanded. To read those rounds, `reopen` first, then `show ID --archived`. `find` searches every frame.
- A crash mid-write can leave an archive frame unclaimed while its text still stands in the ledger (`check` W288, advisory). A deliberate restore can leave the same state. A retry reuses an identical frame. For evidence and sections it can also reuse an unclaimed block-aligned slice and publish only the remaining text. Look for `reused unclaimed frame sha256 …` in the report. A larger frame or an ambiguous slice is not reused; competing slices prefer the longest non-overlapping match. An unreferenced frame whose text was moved by other frames can remain as W279. If the planned payload changed, review the new preview before applying.
- One part at a time works the same way: `body --to-archive` (below), `section --to-archive`, `close --criteria-to-archive`. `compact` gives the same bytes as running them in its fixed order.

**Undoing each kind** (every frame stays in the archive file; undoing only rewrites the ledger):

| Moved with | Pointer | Undo |
|---|---|---|
| `body --to-archive`, `--all-open`, `compact --bodies` | `**外移记录**` + `kind=evidence` in the open body | `issuemd body FILE ID --from-archive --dry-run`, then the printed `next:` command |
| `section --to-archive`, `compact --section` | `**外移记录**` + `kind=section` under the heading | `issuemd section FILE "TITLE" --from-archive --dry-run`, then the printed `next:` command |
| `close --criteria-to-archive`, `--criteria-manifest`, `compact --criteria-manifest` | cell `…（全文已外移）` + `kind=criteria` in the 附录 pointer block | `issuemd reopen FILE ID` restores the original cell (and the body); without reopening there is no criteria `--from-archive`: read the text with `show FILE ID --archived`; `close FILE ID --criteria "TEXT" --replace-archived-criteria` rewrites the cell and orphans the frame (W279) |
| default `close`, `prune --to-archive` | `kind=body` in the 附录 pointer block | `issuemd reopen FILE ID` |
| `close --notes-to-archive`, `compact --close-notes` | `**外移记录**` + one `kind=close-note` marker per note, in 附录 | none: close notes are history; `show` reads them back |

Restoring evidence and sections is byte-for-byte: after `--from-archive` the ledger equals the one before the move. A closed issue's evidence pointers travel inside its body frame: `reopen` first, then `body --from-archive`.

## Moving old review rounds to the archive file

`body FILE ID --to-archive (--keep-latest N [--keep LABEL …] | --block LABEL … [--occurrence N]) (--dry-run | --if-plan TOKEN)` moves old review rounds of an open body into `<stem>.archive.md`.

- **A round head** declares a review and its order (`第N轮`, date or a tool-written stamp on a recognized review head). An unrelated structural label ends the round and stays in the body. Only recognized continuations such as `本轮实测`, `同轮`, `补充` or `复测结果` can ride; the preview names them.
- **Stop labels never move** and end the round before them: the skeleton (`现象`, `根因…`, `期望`, `影响`, `诚实边界`), criteria words (`判据`, `验收`, `未达标`…), conclusions/decisions (`结论`, `建议`, `修法`, `裁定`, `口径`…), and pointer words (`外置`, `外移`, `历史`, `历轮`, `更早`).
- `--keep-latest N` (N ≥ 1) keeps the newest N rounds. `--keep LABEL` protects that label (including its enclosing round if it rides); a named round is in addition to N. An absent name is an input error for one issue or when no eligible batch issue matches. A matched protection with no moves is a successful no-op. An id whose rounds cannot be ordered is `unordered` — exit `3` for one id, skipped and named under `--all-open`. Use `--block LABEL` to move a specific eligible block. A round holding a `--move-evidence` link, a managed line other than a round stamp, or an unclosed fence stays in place (`--block` on it is exit `3`).
- **How rounds are ordered.** `body --append` and `narrow --note` may write `<!-- issuemd:seq N YYYY-MM-DD -->` (see writing.md). A stamp on a recognizable review head orders that review; it does not make a structural label eligible. Add reviews using a review label such as `**复测记录**`, or let `body --append` supply one for unlabeled prose. Never hand-edit or delete a stamp.
  - Stamped rounds rank by N and rank above unstamped ones, except unstamped blocks kept as `may be newer` (below). Every round head one append writes gets the same stamp. The heads in that append count as one unit.
  - Consecutive stamped units with the same explicit round number and the same label date count as one round when only blank lines or separators are between them. Date-only labels and write dates do not establish a shared round. The preview reports each merged round in `items[].rounds`; the member entries carry `roundKey` and `group` within the issue’s preview. Keep any member with `--keep` to keep the whole round. If a barrier separates matching units and the cut would split them, a single-issue preview refuses and the batch skips that issue.
  - After a selection upgrade, preview `body --to-archive --keep-latest` and `compact --bodies` again before applying. Existing plans without `--bodies` keep their previous token behavior.
  - An unstamped block can move only when it is provably older. Two or more distinct stamps establish direction when they all increase or all decrease in document order. With one distinct stamp, comparable unstamped rounds can establish direction.
    - **Known direction.** The unstamped block must sit on the old side of all stamped blocks. If its label has a date, that date must be earlier than the earliest stamp date. Without a label date, a round number above every stamped round keeps the block, and a round number below any stamped round makes it eligible to move. Otherwise, the unstamped rounds' comparable pairs must support that direction.
    - **One distinct stamp, unknown direction.** Use the unstamped block's own evidence regardless of document position. A round number must be strictly below the smallest round number on a stamped block. When no stamped block has a round number, the unstamped round number supplies no evidence. A label date must be strictly earlier than the earliest stamp date. At least one comparison must be possible, and every possible comparison must point older.
    - Keep an unstamped block as `may be newer` when its evidence is absent, contradictory, or insufficient under these rules. It does not count toward N.
  - With no stamps: rounds whose dates/round numbers all compare are ranked by them (`parsed`); otherwise, when every comparable pair agrees, by document order or its reverse (`inferred`); conflicting or no evidence is `unordered`. A total order is needed only when the N-th newest falls among unstamped blocks.
  - The preview starts each id with `#ID order: stamps | parsed | inferred (document order) | inferred (reverse document order) | unordered (conflicting evidence|no evidence)`; `--json` items carry `order` (`stamps`, `parsed`, `inferred-forward`, `inferred-reverse`, `unordered`) and `orderReason` when unordered.
  - A `narrow --note` lands above `验收判据`, so it can sit before older stamped rounds while holding the highest N. The stamps then point both ways, no direction is known, and every unstamped block stays `may be newer` (the note itself is the newest round) until the older stamped rounds below it have moved.
  - Not bugs: an issue whose only old block has neither date nor round number never compacts; after `reopen` without a restored body, stamp numbers may restart at 1.
  - Older builds (rounds 36/37) read stamped ledgers fine (`check`, `show --label`), but treat a stamp as managed: their `body --drop-block` on a stamped block is exit `3`, and round 37's `--to-archive` skips stamped rounds (and a stamped label riding an old round) instead of moving them. Use the current build to compact.
- Each contiguous run has one frame. A new position gets a numbered `**外移记录**` label and an archive marker. A run separated from an existing compatible pointer by exactly one empty line can extend that block. The block keeps its number and adds a marker. Text between runs, including a line with spaces or tabs, keeps the positions separate. Leave these lines in place for byte-for-byte restore. A run identical to an already selected or moved run stays in the ledger with reason `identical to …`.
- **`runs` counts contiguous source ranges, not applies or passes.** One apply can move several ranges in the same transaction. Keep each in-place pointer: combining pointers at another location would lose the information needed to put intervening content back in its original order.
- The dry-run prints `#ID move La-Lb (N lines, B bytes) **LABEL** [round n, date]` with the first line and riding labels, `keep`/`skip` lines with reasons, and `#ID total: …`; stdout has the ledger diff and only the new frames' headings. Under the lock the write proves that putting each pointer block back gives the original ledger byte for byte and that the id's criteria read the same; otherwise exit `3`, nothing written. Ids cited only in moved text stay reserved for `new`; if the archive file is missing or unreadable while the ledger has archive markers, `new` still allocates but warns that those ids are not reserved.
- **`--all-open`** (`body FILE --all-open --to-archive --keep-latest N [--keep LABEL …]`) runs `--keep-latest` on every open id in one snapshot and one write. Per-id skips never fail the batch and are named in the preview: unordered ids, a split round, merged open rows whose body has rounds (`split` first; a merged row without rounds is not mentioned), rounds holding managed content. A batch `--keep` matches eligible issues wherever the label occurs; absence in an individual issue is not an error. The receipt (`wrote …`) lists the first 10 moved ids and `… and N more`; `--json` lists them all. **Batch exit codes**: an input error in any id (for example an id with two bodies) is exit `2`; a structural one (a moved round's label cannot become a frame heading, the conservation proof fails under the lock) is exit `3`; either way nothing is written. Nothing to move is `(no changes)`.
- An id whose move would free ids its rounds reserve by reference (a cited table, for example) is skipped too: `#ID skip: moving its older rounds would free ids they reserve by reference (#485, …)`, and its `--json` item has no runs and `skip: {reason: "would free referenced ids", ids}`. The single-id `body FILE ID --to-archive` still refuses with exit `3`.

Batch previews and applies put a `batch: move …` line after the per-issue details and before the final `next:` line (applies print none, so it ends stderr). The top-level JSON `batch` gives `ids` (issues with runs to move), `runs` (run count), `bytes` (total payload bytes), and `skipped`. The skip count sums the blocks in `items[].skipped` and counts each whole-issue skip recorded by `unordered` or `skip` once. Merged rows are named in the text report. The text’s unchanged count covers items with no runs or skips.

Each entry in `items[]` contains:

| Field | Meaning |
|---|---|
| `id` | Issue ID as a string |
| `order` | How the rounds were ranked, when available |
| `orderReason` | Why the order is `unordered`, when applicable |
| `runs[]` | Contiguous payloads to move. Each run has `from` and `to` (inclusive source lines), `lines` (line count), `bytes` (UTF-8 payload bytes), `sha256`, and `blocks` with the source text and round details. `runs` is empty = this id does not move. |
| `selectedBytes` | Selected source bytes when reuse splits a run. Use this field when comparing with `check --json.compaction.bytes`, with the sum of `runs[].bytes` as the fallback. |
| `retainedLabels` | On a move, the source labels that stay visible, in order; excludes newly generated pointers. |
| `kept[]` | Labels kept in the body and their reasons (`{label, reason}`) |
| `skipped[]` | Blocks skipped and their reasons (`{label, reason}`) |

Replace `FILE` with the ledger path to read each issue's selected source bytes. Check `compaction.blocked` in `check --json` if the preview cannot write to the companion archive.

```sh
issuemd body FILE --all-open --to-archive --keep-latest 1 --dry-run --json | jq -c '.items[] | select(.runs | length > 0) | {id, bytes: (.selectedBytes // ([.runs[].bytes] | add))}'
```

- **`check` names the candidates.** `check --json` has a top-level `compaction: {keepLatest: 1, candidates: [{id, blocks, bytes, order}], unordered: [{id, reason}], skipped: [{id, reason, ids}], bytes, blocked?}`, planned exactly as `body FILE --all-open --to-archive --keep-latest 1 --dry-run` would: the same ids, block counts and bytes, and the same skipped `unordered` ids; Ids skipped for freeing reserved ids or because a cut would split a round appear under `skipped`. Text `check` adds one line before the final summary only when there are candidates: `compaction: N issue(s) hold X KiB of older rounds — issuemd body 'FILE' --all-open --to-archive --keep-latest 1 --dry-run` (`check -` reading stdin stops before the dash). It is advisory, not a warning: counts, exit codes and `--strict` do not change.
- When the archive file would refuse the write (the ledger has pointers but the archive file is missing, or it is damaged, foreign or hard-linked), the batch still exits `3`; `check` sets `compaction.blocked` to the reason and its text line ends `, but archive writes are blocked: <reason>` instead of naming the command.
- `body FILE ID --from-archive (--dry-run | --if-unchanged S)` puts every evidence pointer block of the open body back in place. A missing frame, an ambiguous sha or an unreadable archive file is exit `3` and nothing is restored (see W278); a closed id is exit `2`.
- Other writes that would drop an evidence pointer are refused (exit `2`): `--move-evidence`/`--drop-block` on the pointer block (with `--occurrence N`, only the chosen copy counts), a `--body-file` rewrite without it (opt in with `--allow-archived-drop`, or `allowRemove: ["(archived)"]` in a manifest item), and `adopt`. Keeping the marker line but dropping the `**外移记录**` line above it counts as dropping it, and so does moving the pointer block into another issue's body. `close --drop-body` deletes it with a warning naming the orphaned frames (W279). `check` reports W278 for a marker whose `**外移记录**` line is gone: put the label line back right above the marker.
- Merged open rows (`| 3, 4 |`, ranges) and closed ids are exit `2`; `split` or `reopen` first.

<a id="prune"></a>
## prune

- **`prune` removes one archived body, not the issue.** Preview with `--dry-run`, then run the preview’s `next:` command with `--confirm --if-unchanged S-I`. Re-run the preview after each prune because each write changes the snapshot.
  - The closed row and its criteria stay; a unique valid v2/v3 archive or a *safe markerless legacy* archive is removed, including one in the middle or at the end of the appendix.
  - A markerless legacy archive is prunable only when its payload carries no other `kept-body:` marker and its boundary does not overlap a fenced/hidden archive or archive heading (otherwise deleting it would swallow a neighbor); unsafe ones stay refused.
  - Duplicate/malformed archives, duplicate appendices, and ids also owned by open ranges or unreadable rows are refused.
  - **On an open id, a merged-id closed row, or a range id the refusal says which it is and how to proceed** (split the row first, or that only a closed issue has an archive); W250 points at `split` first on a merged row.
  - The operation protects surviving archive payload and framing and refuses changes to existing check errors. It never removes the `## 附录` heading or neighboring prose.
  - It also removes the block's own separator blank lines and keeps exactly one between surviving neighbors, so repeated prunes do not accumulate blank lines at the end of the appendix or file.
  - The full preview token binds the file, id and operation. A bare content snapshot is not enough.
  - **`prune FILE ID --to-archive`** (same `--dry-run` → `--confirm --if-unchanged S-I` gate, one id) moves that kept body out of 附录 into `<stem>.archive.md` as a frame and leaves a pointer, so the ledger shrinks and `reopen` still restores it. The receipt names the archive file and, when it was created, says `note: created … — commit it together with the ledger`. It refuses (exit `3`) a torn archive tail or a move that would free ids reserved by prose in the body.
  - Plain `prune` on an id that has only a pointer exits `2` (`#57's kept body is in issue-x.archive.md; frames there are never pruned (v1)`): frames are never deleted.

## Moving evidence

Preview moving a unique evidence label out of an open issue with `issuemd body FILE ID --move-evidence LABEL --dry-run` (`LABEL`, `**LABEL**` and `LABEL：` are the same; a miss suggests the nearest label and lists the available ones). Apply the reviewed diff with `--if-unchanged SNAPSHOT`. The source stays in the same ledger under `## 附录`; the active body retains a link. This can clear W201 by shortening the active body, but it does **not** reduce the ledger's total size and may make it larger. `limits` changes only the warning thresholds; it also does not remove content.

<a id="section"></a>
## Deleting a section or a block

When order cannot be proven (`may be newer`), the block stays. A mixed stamped/unstamped history with an existing evidence pointer may have lost an earlier comparison witness, so unstamped blocks stay without scanning the companion. This prevents a second identical run from moving them merely because the first moved a witness. Use `--block LABEL --dry-run` to review an exact visible label instead, with `--occurrence N` when it repeats. Do not assume a structural candidate is writable if `check` reports an archive obstacle. When recovery reuses an existing frame and splits a run, JSON `items[].selectedBytes` gives the original selection measured by `check.compaction.bytes`; `runs[].bytes` still counts physical frame payloads.

**Deleting a section or a block.** `section FILE "TITLE" --drop` deletes one custom H2 section (heading included); it requires a `--dry-run` preview and the full `--if-unchanged S-I`.

- It refuses core sections (`索引`/`已关闭`/`正文`/`附录`/`怎么用`/`状态口径`). A title that occurs more than once (H2 or H3) is exit `2` listing each line; pick one with `--occurrence N` (the Nth heading with that title, 1-based, in document order — the same selector labels use). Dropping `## 附录` itself points you to `prune` (for archives) and `"### TITLE"` (for one subsection).
- It refuses anything the ledger manages inside the section: issue headings (exit `2`), kept-body archives, close notes, criteria records, `issuemd:` markers, link definitions/anchors/footnotes or a heading linked from elsewhere, and a table or reference whose ids are still reserved (exit `3`).
- `section FILE "### TITLE" --drop (--dry-run | --if-unchanged S-I)` drops one H3 subsection inside the visible `## 附录`. It ends at the next visible H1–H3 or the end of 附录.
  - issuemd's own frames are refused: kept-body archives (use `prune`), close notes, criteria records and moved evidence.
  - A bare title with no H2 match but an H3 match in 附录 is exit `1`, and the error suggests `"### TITLE"`.
- `body FILE ID --drop-block LABEL (--dry-run | --if-unchanged S-I)` deletes one visible, unique, non-criteria label block of an open body with the same protections, keeping the criteria read exactly as before. Preview first, then apply the printed command. After applying, run `issuemd check FILE --strict` to catch a moved-evidence anchor left without a reference (W289).
<a id="read"></a>
- To move a section to another file, export it with `issuemd read FILE "TITLE" > other.md`, check it, then drop it — cross-file moves in one command are not provided yet.

## Moving a section to the archive file

`section FILE "TITLE" --to-archive` (or `"### TITLE"` for an H3 inside `## 附录`) moves a section's content into `<stem>.archive.md` and keeps the heading, so guide references still resolve (no W203). Preview with `--dry-run`, then run its printed `next:` command.

- The heading is followed by a two-line pointer block: `**外移记录**：本节 N 行（B 字节）已外移到归档文件（逐字保留；…可读）` and `<!-- issuemd:archived kind=section key=s-… sha256=… -->`. Do not edit or move these two lines: the marker's position ties it to its section.
- What moves: from the first non-blank line after the heading (or after the section's last pointer block) to the last non-blank line before the next heading of the same or a higher level. An H2 takes its H3/H4 with it. Blank lines around the run stay, so restoring is byte-for-byte.
- Run it again on a growing section to move the text after its last pointer. One empty line lets the new frame join that pointer block. Other separators leave a separate numbered block. A section holding only pointer blocks gives `(no changes)`. Run a fresh preview before applying older body or section move plans. Use a version that supports stacked pointers when writing to a ledger that contains them.
- Refusals are `--drop`'s: core sections including `## 附录` itself, and table sections (exit `2`); issue headings (exit `2`); kept-body archives, close notes, criteria records, other `issuemd:` markers, an unclosed fence (exit `3`). Duplicate titles need `--occurrence N`.
- The dry-run prints `section "TITLE": move La–Lb (N lines, B bytes) as **外移记录 k**`, the issue ids the section cites and the guide lines that mention it; the archive part shows frame headings only. Ids cited only inside the moved text stay reserved (the frame still counts for `new`).
- `read FILE "TITLE" --archived [--occurrence N]` prints the moved content frame by frame in marker order (one blank line between frames). `find` searches it too; a section-frame hit has `id: null`, `section: "<title>"` and no `table`.
- `section FILE "TITLE" --from-archive` puts every pointer block of the section back in place (the frames stay in the archive file). A missing frame is exit `3` and nothing is restored.
- Any other write that would drop a section marker is refused (exit `2`) and names `issuemd section FILE "TITLE" --from-archive`; dropping only its `**外移记录**` line, or moving the pointer block under another section, counts as dropping it. `check` reports W278 for a marker whose frame is gone, one without its `**外移记录**` line, or one sitting under the wrong heading (a ledger section, or a section whose title differs from the frame's).

<a id="closed-records"></a>
Beside an archive file of 1 MiB or more, `<stem>.archive.md.idx` is a rebuildable read cache (a smaller write removes a stale one): delete it any time, never commit it (`check` prints a `note:` with the `git rm --cached` command when it is tracked; add `*.archive.md.idx` to `.gitignore`).

## Closed records

A default `close` files everything a closed issue leaves behind that the closed row cannot hold (a body with prose, a criteria items record for several or `；`-joined items, close notes) as one `kind=record` frame in `<stem>.archive.md`, and the closed row's criteria cell ends with one hidden `<!-- issuemd:archived kind=record key=ID sha256=… -->`. 附录 keeps nothing for that id. A close that leaves nothing — one plain criterion and an empty generated skeleton — writes no frame and no pointer: the cell is the whole record. `show`, `list --with-body`, `reopen` and `expunge` read through the record; `close FILE ID --note` adds a note and files a new record.

- Older ledgers: `issuemd compact FILE --closed-records --dry-run`, then run its printed `next:`. `--ids LIST` limits it. Ids that cannot take a record, or whose existing record still cannot be read in full, are listed as skipped. Selecting one with `--ids` refuses the run. `(no changes)` means no edits are proposed; also check the skipped list. If the companion changes after the preview, re-run the preview. Use `issuemd check FILE` independently before a migration; a compact preview does not verify unrelated history.
- Upgrade every writer first: an older issuemd does not see records (its `check` reports the frames as W277, an unknown kind), and one that rewrites the criteria cell drops the pointer. A close note an older issuemd adds to a recorded issue lands in 附录 beside the record: `check` reports W278, writes on that id refuse, and `compact FILE --closed-records --ids ID` merges both into one record, renumbering a reused note key (`renumbered` in its report). `check` gives that merge command only when the merge would succeed; otherwise it says what to fix by hand first (for example two pointers of one kind naming different frames). An exact duplicate pointer merges away. `check` reports W278 for a missing, duplicated or unreadable record; `show` warns instead of showing an empty history. `sync --criteria-items` files a recorded row's items into its record, and `--drop-record ID` drops them from it. `--criteria-to-archive` leaves a recorded row as it is.
- Windows (no archive writes) expands a record back to the 附录 form when it writes that id.
- If the archive file is lost for good, `sync FILE --archive-lost` turns the row pointer into a `kind=record` lost-record line.

## Moving closed criteria to the archive file

A closed row's last cell can hold pages of criteria. `close FILE ID --criteria-to-archive [--summary TEXT | --summary auto | --summary none]` moves that cell, with its criteria-items record when it has one, into a `kind=criteria` frame in `<stem>.archive.md`. Preview with `--dry-run`, then run its printed `next:` command.

- The cell becomes a short summary plus the fixed suffix `（全文已外移）`. The default `--summary auto` writes `N 条判据` only when a valid record, matching kept body, or provable cell list establishes the count; otherwise only the moved suffix is stored. `--summary none` keeps only `（全文已外移）`, so `check` can still detect a missing pointer. A custom summary must fit on one line. A `|` is escaped, and a summary longer than the original cell prints a warning.
- A marker `<!-- issuemd:archived kind=criteria key=ID sha256=… -->` joins the pointer block at the top of `## 附录`. The `### 关闭判据记录 #ID` record leaves 附录; it is in the frame.
- Only closed single-id rows: an open id is exit `2`; a merged row (`| 3, 5 |` or a range) is exit `2` — `split` it first; a `并入` row's cell is a merge pointer, not criteria (exit `2`). A stale or unproven-split criteria items record is exit `3` — `issuemd sync FILE --criteria-items --drop-record ID` first. Running it again is `(no changes)`; two criteria pointers for one id are exit `3` (W278).
- `check --verify-commits` does not see commit hashes inside moved cells.
- Nothing reads differently: `show --json` and `list --json --with-body` keep `criteriaItems` exactly as before (and add `criteriaArchived: {file, sha256}`), reopen restores the original criteria (and drops the marker), and `show FILE ID --archived` prints the body, a blank line, then `**判据（外移原文）**：<original cell>`. `sync --criteria-items` and W274 skip moved cells.
- If the archive file or the frame is gone, `criteriaItems` is `[]` with `criteriaUnavailable` and a warning — the short summary is never split into items — and `check` reports W278. Restore the archive file (for example from git); reopen refuses (exit `3`) until then. If the frame is lost for good, rewrite the cell with `issuemd close FILE ID --criteria "TEXT" --replace-archived-criteria`, then reopen (`--skeleton` does not cover criteria). The same holds when the cell still ends with `（全文已外移）` but its `kind=criteria` pointer is gone from 附录: the summary is never read as criteria, `check` reports W278, and reopen exits `3` until the pointer is back or the cell is rewritten.
- `close FILE ID --criteria "TEXT"` (or a one-line `--criteria-file`) on a moved cell exits `2` and writes nothing (round 40, dogfood #249): rewriting it would drop the pointer and orphan the frame. The message names `show FILE ID --archived` (read the text) and `reopen` (put it back into the body). Add `--replace-archived-criteria` to rewrite anyway: the marker goes, the note says `#ID criteria were archived; the new cell replaces the short summary, the archived frame <sha16> stays and is now an orphan (W279)`, and `check` reports W279 at once.
- Moving the same criteria again later claims that frame instead of appending a second copy: when the id has no criteria pointer and its newest criteria frame has the same items (record items, else the cell heuristic; item-wise, so whitespace and joiner bytes do not matter), the pointer goes back to that frame and no frame is written (the preview line ends `reuses archived frame <sha16> …, no new frame`; `--json` items carry `claimed`). A cell with a criteria items record does not claim a frame that has none. Different items append a new frame as before; the older frame is history and W279 does not report it.
- Batch: `close FILE --criteria-manifest m.json (--dry-run | --if-plan TOKEN)`, where `m.json` is `[{"id": "191", "summary": "TEXT"}, {"id": "192", "summary": null}]` (`null` = auto; `{"version": 1, "items": [...]}` also works). Any bad item writes nothing. The dry-run prints `plan: v2:DATE:…`; the token binds the ledger, the manifest bytes and the items, so a change to either since the preview — including one made while the write waits for the lock — is exit `4`.
  - Items are computed in order, each on the ledger the previous item produced, but the line numbers they report are the input ledger's: the preview's `the criteria items record at Lx-Ly moves with it` and `--json` `items[].recordLines: [start, end]` give that id's close-criteria record (its heading line through the `criteria-items:end` line) as it sits in the file you previewed, whatever the item order. `compact --criteria-manifest` reports them the same way.

## Moving older close notes to the archive file

An id that was closed and reviewed many times collects `### 关闭复核记录 #ID（日期）` frames in 附录. `close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S-I)` moves every note of that id except the newest `N` (by key) into `kind=close-note` frames in `<stem>.archive.md`; `compact FILE --close-notes keep-latest=N` does it for every id. `N` is required (no default). Positive values keep the newest `N` inline. Use `0` on a currently closed issue to move all its inline notes. A single currently open issue (including a reopened issue) refuses `0` with exit `2`; batch `0` leaves such histories and unproved owners untouched and names them in its report (`skippedCloseNotes` in JSON).

- Each frame's payload is the note frame verbatim, its heading, `<!-- issuemd:close-note:v1 key=ID.N [supersedes=ID.M] lines=L -->` marker, fence and end marker included, so `supersedes` relations travel with it. The archive frame heading is `### #ID.N 外移的关闭复核记录（issuemd 外置，勿手改）`.
- Where the first moved frame of the id was (file order), 附录 gets one pointer block: `**外移记录**：N 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE ID 可读）` and one `<!-- issuemd:archived kind=close-note key=ID.N sha256=<16 hex> -->` marker per moved frame, in file order. The other moved frames go, each with one blank line next to it. A later run on the same id extends that block: the label's count is rewritten and the new markers follow the old ones. Unlike evidence pointers (which sit in an open body), this block sits in 附录; unlike `body`/`criteria` pointers it has a label line, one marker per frame and several markers per id.
- Nothing reads differently: `show FILE ID` lists the same notes in the same order (text); `show --json` `closeNotes` is the same plus `archived: true|false` on each note. A moved note's `L<n>` (and `line`) is its pointer marker's line in the ledger. `supersedes`/`supersededBy` and `beforeReopen` (a reopened id) are kept. `find` searches the moved frames (`where: "archive-file"`, `kind: "close-note"`, the owner id).
- Keys stay reserved: the next `close --note` on the id is max + 1 over the ledger's and the moved keys (1.4 after 1.1–1.3, whichever moved), and `--supersedes` may name a moved key — but while a moved note of that id cannot be read (archive file missing or the frame gone, W278), `--supersedes` is exit `3`: the corrections recorded in the moved frames are unknown. Restore the archive file first. A moved frame keeps its id reserved for `new` too. With the archive file present, `check` validates `supersedes` across moved and in-ledger notes alike (W273).
- Write safety is the same as for the other moves: the history (ledger frames ∪ the frames the pointers name) must stay byte-identical, before and under the lock; the frame is read back from the archive file before the ledger changes; a crash is recovered by rerunning (frames are reused). Damaged note history (W273) for the id is exit `3`. `close --notes-to-archive` takes one id (several ids exit `2` and name `compact --close-notes`) and is its own mode (no `--note`, `--status`, `--criteria…`).
- `compact --close-notes keep-latest=N` runs after the bodies part; the plan token binds `N`. Any plan that includes `keep-latest=0` uses a v2 whole-ledger token. A change to the ledger or other reviewed inputs requires a fresh preview, even when the previous preview moved nothing.
- If the archive file is gone, `check` reports one W278 naming every affected issue and `show` drops the moved notes and says `关闭复核记录不完整`; restore it (for example from git). A moved frame no pointer names is W279. There is no move back: a note is history, and `show` reads it where it is.
- `compact --section 附录`, `section 附录 --to-archive` and a `"### 关闭复核记录 …"` title refuse a note frame and name these two verbs.
- Upgrade all readers and writers to a build with close-note pointer support before using `keep-latest=0`. Builds from before round 40 read only inline close notes; without any inline notes, they cannot infer the next note key safely.

<a id="retiring-pointer-only-appendix-subsections"></a>
### Retiring pointer-only appendix subsections

`issuemd section FILE "### TITLE" --retire [--occurrence N] --dry-run` previews replacing a pointer-only appendix H3 with one managed line in its original position. The same companion archive stores its layout proof and keeps the original content frames. Use the emitted `--if-plan` command and commit both files together. `check --json` shows the exact active proof, title and line. `read FILE "### TITLE" --archived` can read a unique retired title without a write; use `read FILE --retired-section KEY SHA256` to pick one exact proof.

`issuemd section FILE KEY SHA256 --restore-retired --dry-run` previews putting the original heading, labels, pointers and whitespace back. Apply the printed plan token. This changes only the ledger; `section --from-archive` can subsequently put the prose inline. Windows can read and restore with the companion open for reading, while retirement needs the archive-write platform support. A missing, damaged or ambiguous dependency blocks unsafe restoration. After an interrupted retirement, preview again and the same proved layout can be reused.

<a id="compacting-in-one-commit"></a>
## Compacting in one commit

`compact FILE [--criteria-manifest m.json] [--section TITLE …] [--bodies keep-latest=N [--keep LABEL …]] [--close-notes keep-latest=N] (--dry-run | --if-plan TOKEN)` runs the four moves above as one reviewed plan and one write.

- Fixed order: criteria (as `close --criteria-manifest`), then each `--section` in the order given (as `section --to-archive`), then bodies (`--bodies keep-latest=N` is `body --all-open --to-archive --keep-latest N`; `--keep` as there), then close notes (`--close-notes keep-latest=N` is `close --notes-to-archive --keep-latest N` for every id). Each part is planned on the ledger the previous part produced, so its line numbers refer to that intermediate ledger.
- Any refusal in any part writes nothing and lists every refusal; exit `3` if one of them is structural, else `2`. Ids whose rounds cannot be ordered, ids whose move would free reserved ids and merged open rows are skipped and named, as with `--all-open`.
- The dry-run prints the merged list and a plan. Apply with its `next:` command or `--if-plan TOKEN`. Evidence-only compaction and `body --to-archive` use `e1:DATE:PAYLOAD:HASH`, binding the file, selection and exact effect. A batch recomputes the full open-issue selection: an issue with no reviewed moves can be edited freely as long as no new move becomes eligible. Selected text or pointer changes, missing moves and newly eligible moves refuse with exit `4` (`reason: "plan-changed"`; `changed: [{id, label, why}]` when the token carries the old move list). Mixed compaction retains v3, which also binds the manifest and applies the existing selection rules for other parts.
- For successful evidence-move JSON previews, `pointers` lists the new markers in candidate document order: `{id, k, line, key, sha16}`. `k` is the assigned label value (unnumbered means `1`); it need not rise with document position, and several markers may share a label. `line` is the marker's 1-based line in the final preview candidate, not a source coordinate.
- `e1` and v3 accept today's or yesterday's preview and keep its frame date. For a large `e1` batch only the diagnostic move list is omitted; the same effect check still applies. A changed unrelated companion does not require a new `e1` preview. A mixed v3 plan exceeding 16 KiB still falls back to exact v2. The optional same-day S-I from `body` remains exact, including the companion. Re-preview if a legacy guard no longer matches. `section --to-archive` still uses its whole-ledger `--if-unchanged` gate.
- Compaction re-plans selected content and proves byte conservation before locking. Under the lock it rechecks the ledger, manifest and archive before publishing. A ledger conflict **before** publication can retry the same intent up to three total attempts; a failure **after** publication is always returned to you. Unclaimed archive frames appearing after preview may be reused only if their physical layout still matches the reviewed evidence move.
- With no part selected, `compact` reports which selectors to add and exits `0` without moving anything (`--json`: `reason: "no-parts"`, `selectedParts: []`). With a selected part but nothing eligible to move it reports `(no changes)` and exits `0`. `--json` adds `plan`, `archive` and `items: [{kind: "criteria" | "section" | "evidence" | "close-note", …}]` (each kind keeps its verb's item fields; a close-note item is `{id, keys, kept}`).

## Expunging closed rows

When the closed table itself is what grew, `issuemd expunge FILE ID [ID…] --to PATH --dry-run` moves closed single-id rows and their verified evidence into a self-contained Markdown export. The main ledger permanently reserves the exact IDs and records their v2 content proofs. The companion archive keeps its original frames. See [writing.md](writing.md#expunge).

<a id="archive"></a>
## The archive file

`close` (default) and `prune --to-archive` write `<stem>.archive.md` next to the ledger. It belongs to that one ledger:

- It starts with `# issue-x.md 归档` and `<!-- issuemd:archive-file:v1 ledger=issue-x.md -->`. A file without that header, or naming another ledger, is never taken over (exit `3`, W277). Passing it as FILE to any command exits `2` (`… is the archive file of 'issue-x.md'; pass the ledger`).
- **Renaming the ledger**: rename the archive file with it (`git mv x.md y.md` and `git mv x.archive.md y.archive.md`), then edit its line 2 to `ledger=y.md`. Only line 2 names the owner and no frame sha covers it. Until then writes exit `3` with `'y.archive.md' records ledger 'x.md'; after renaming the ledger, rename the archive and edit its line 2 to \`ledger=y.md\``.
- **Copying or renaming the ledger**. Leave the source archive under its original name and run `issuemd archive y.md --adopt x.archive.md --dry-run`. The preview names the source owner and verifies that every ledger pointer resolves to one frame. Run its `next:` command (`nextCommand` with `--json`) to create `y.archive.md` with the new owner header and all original frame bytes. Apply rechecks the reviewed files and requires the destination archive to be absent. The command refuses damaged source archives and archive writes are unavailable on Windows. Finish with `issuemd check y.md --strict`. A missing archive still triggers the W278 sibling search, which can help locate SOURCE.
- **The archive file is lost for good** (no git history, no copy): `issuemd sync FILE --archive-lost --dry-run`, then apply with `--if-unchanged SNAPSHOT`. Every pointer into the missing file becomes one visible line `> 外移内容已丢失：kind=<kind> key=<key> sha256=<16 hex>（<stem>.archive.md 缺失，<date> 由 issuemd sync --archive-lost 记录）` in its place; a moved criteria cell's `（全文已外移）` becomes `（全文已丢失）`. Nothing else changes, W278 for that file goes away, and the next archive write creates a new `<stem>.archive.md`. It exits `3` while the file exists (or is unreadable or foreign) and `2` when a `*.archive.md` beside the ledger holds the frames (copy that one instead).
- `--archive-lost` leaves some pointers. A marker inside a kept body: `prune` cannot help while the archive is missing, so reopen the id (`issuemd reopen FILE ID`), rerun `--archive-lost`, then `close ID --keep-body` again if you still want it kept; when only such markers remain, check and the `(no changes)` result give that reopen command instead. Also left are stray, unlabelled or duplicate markers and pointers on open or unknown ids, whose W278 is about more than the missing file.
- After `--archive-lost`: `reopen` of an id whose body was recorded as lost rebuilds a skeleton (with or without `--skeleton`); an id whose cell ends in `（全文已丢失）` exits `2` until you write its criteria (`issuemd close FILE ID --criteria "TEXT"`), and `show --json` gives it `criteriaLost: true` with `criteriaItems: []`. A lost close-note key is never handed out again; `issuemd expunge` moves the id's lost lines into the target with its other attachments. `show` lists the id's lost lines on stderr. **Irreversible**: if the old archive turns up later, restore the ledger from git instead of putting the file back — its frames would all be orphans (W279).
- **Frames are written only by issuemd; never edit them by hand** (`### #57 关闭正文（issuemd 外置，勿手改）`). issuemd only appends and never rewrites existing bytes; an identical frame is not written twice. A hand edit breaks the frame's sha256 and shows up as W277/W278.
- **Commit it together with the ledger.** If it is ignored or left out of a commit, the backups exist only on this machine.
- **Checking after an external deletion.** `check` reads the current ledger and archive. A pointer that still names a missing row or frame can trigger W278. An unaccounted numeric ID within the allocation bounds can trigger W282. A gap in close-note keys can trigger W283.
- If someone deletes the newest or only close note, or removes a row or frame together with its remaining traces, the surviving files can still pass `check`. `show --json` can return `closeNotesComplete: true` when all visible notes and pointers resolve, even if an earlier version had more notes. Compare against version control or a backup to recover what disappeared. See [concurrency.md](concurrency.md#e130) for the recovery boundary.
- **Merge it as ordinary text; never set `merge=union` for it** — union merges interleave lines and cut frames apart. On a conflict keep both sides' whole frames; identical frames from both sides are de-duplicated on read.
- It is LF-only (no BOM, no CR). Add `*.archive.md text eol=lf` to `.gitattributes` so a checkout never turns it into CRLF; a CRLF/BOM file is W277 and refuses appends.
- **After an interrupted write**, review the new preview before retrying. A retry reuses an identical frame, then updates the ledger. An unchanged ledger can normally take the same plan; if the ledger changed, the new preview may select different text. A leftover `.issuemd-*.tmp` is harmless; a provably stale lock is recovered as described in [concurrency.md](concurrency.md). Exit `4` after publication, or an I/O error (exit `2`), tells you whether the backup landed while the ledger stayed unchanged.
- `note: written; durability not confirmed (directory fsync: CODE)` (`--json` `durable:false`) means the write succeeded but the directory fsync was not supported; the exit code is unchanged.
- **On Windows, archive writes exit `2`** (`use --keep-body or --drop-body`); reading (`check`, `find`, `reopen`) still works. A filesystem without hard links also exits `2` when the file would be created.

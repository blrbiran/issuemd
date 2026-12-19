# New + close: the short path

Part of the [issuemd skill](../SKILL.md); see [writing](writing.md). Preview: diff on stdout, `next:` on stderr’s last line; scripts read `--json.nextCommand`.

<a id="new"></a>
**New.** Write the text *under* the heading (never `### Issue N:`), one label per block, criteria last:

```bash
printf '**现象**：…\n\n**根因**：…\n\n**验收判据**：\n- …\n' > body.md
issuemd new FILE --title "…" --body-file body.md --dry-run
# Apply its printed next: command and keep the ID it prints.
```

Blank input is refused; omit `--body-file` for a skeleton, or allow one with `--allow-empty-body`. Criteria only? `issuemd new FILE --title "…" --criteria "…"` (several: `--criteria-file PATH` with a Markdown list) writes them into the skeleton; a manifest item takes `criteria` as a string or an array.

`new` prints the id. A duplicate open title exits `2` with a `show` command. Override a skipped id in the preview.

<a id="close"></a>
**Close.** Plain `close` promotes the body's `**验收判据**` into the closed-table cell (`--criteria-from-body` is the default):

```bash
issuemd close FILE "$ID" --dry-run        # ledger diff, archive frame summary, next: …
# Run that next: command.
```

- `close` files what the row cannot hold — a body with prose, a criteria record for several or `；`-joined items, later notes — in `<stem>.archive.md` (commit it with the ledger) behind one hidden row pointer; inline where the archive cannot be written. One plain criterion with an empty skeleton leaves no companion at all. `show`/`reopen` read them.
- W290: review the list omitted from criteria before closing; `--keep-body` does not fix the closed row.
- No criteria in the body: exit `2`. Pass `--criteria TEXT` (the default closed status applies; add `--status` for another), or use `--no-criteria` on purpose. Do not add `--drop-body` by reflex.
- `--note` on an open issue closes it: choose a closed `--status`. To only record a review, use `body --append`.
- Several ids: `close FILE 3 5 7`, same steps in one write.
- Exit `4`: file changed since S; re-run `--dry-run`.

**Verify.**

```bash
issuemd check FILE    # exit 0; 3 = errors, fix before reporting done
issuemd show FILE "$ID" # closed row + criteria; body from the archive
```

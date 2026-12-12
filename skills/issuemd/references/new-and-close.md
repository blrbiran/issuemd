# New + close: the short path

Part of the issuemd skill; [SKILL.md](../SKILL.md) rules apply. Anything else: [writing.md](writing.md).

<a id="new"></a>
**New.** Write the text *under* the heading (never `### Issue N:`), one label per block, criteria last:

```bash
printf '**现象**：…\n\n**根因**：…\n\n**验收判据**：\n- …\n' > body.md
issuemd new FILE --title "…" --priority P2 --body-file body.md --dry-run
ID=$(issuemd new FILE --title "…" --priority P2 --body-file body.md)
```

Explicit blank input is refused; omit `--body-file` for a skeleton, or use `--allow-empty-body` to file it intentionally.

`new` prints the id. An equivalent open title exits `2` and gives a `show` command. Override a skipped id in the preview.

<a id="close"></a>
**Close.** Plain `close` promotes the body's `**验收判据**` into the closed-table cell (`--criteria-from-body` is the default):

```bash
issuemd close FILE "$ID" --dry-run        # ledger diff, archive frame summary, next: …
# Apply the preview by running its printed next: command.
```

- A prose body is backed up to `<stem>.archive.md` beside the ledger first; `reopen` restores it. On `note: created <stem>.archive.md`, commit that file with the ledger.
- Previews summarize archive frames; `--archive-patch` shows the full diff.
- W290: review the list omitted from criteria before closing. `--keep-body` does not fix the closed row.
- No criteria in the body: exit `2`. Choose a closed status (for example `--status 决定不改`) and pass `--criteria TEXT`, or use `--no-criteria` on purpose. Do not add `--drop-body` by reflex.
- `--note` on an open issue closes it: add a closed status (for example `--status 已修`). To only record a review, use `body --append`.
- Several ids: `close FILE 3 5 7`, same steps, one write.
- Exit `4`: file changed since S; re-run `--dry-run`.

**Verify.**

```bash
issuemd check FILE    # exit 0; 3 = errors, fix before reporting done
issuemd show FILE "$ID" # closed row + criteria; body read from the archive
```

# New + close: the short path

Part of the [issuemd skill](../SKILL.md); see [writing](writing.md). Preview: diff on stdout, `next:` on stderr’s last line; scripts read `--json.nextCommand`.

<a id="new"></a>
**New.** Write the text *under* the heading (never `### Issue N:`), one label per block, criteria last:

```bash
printf '**现象**：…\n\n**根因**：…\n\n**验收判据**：\n- …\n' > body.md
issuemd new FILE --title "…" --body-file body.md --dry-run
# Apply its printed next: command and keep the ID it prints.
```

Blank input is refused; omit `--body-file` for a skeleton, or allow one with `--allow-empty-body`.

`new` prints the id. A duplicate open title exits `2` with a `show` command. Override a skipped id in the preview.

<a id="close"></a>
**Close.** Plain `close` promotes the body's `**验收判据**` into the closed-table cell (`--criteria-from-body` is the default):

```bash
issuemd close FILE "$ID" --dry-run        # ledger diff, archive frame summary, next: …
# Run that next: command.
```

- `close` skips a body backup only when the closed record can reconstruct the body (apart from generated empty scaffolding). Otherwise it first saves the original, including any Markdown lost by flattening criteria, in `<stem>.archive.md` beside the ledger. On a platform that does not support writing the companion, it keeps the body in the ledger's appendix instead. `reopen` restores it either way. On `note: created <stem>.archive.md`, commit that file with the ledger.
- Previews summarize archive frames; `--archive-patch` shows the full diff.
- W290: review the list omitted from criteria before closing; `--keep-body` does not fix the closed row.
- No criteria in the body: exit `2`. Choose a closed status and pass `--criteria TEXT`, or use `--no-criteria` on purpose. Do not add `--drop-body` by reflex.
- `--note` on an open issue closes it: choose a closed `--status`. To only record a review, use `body --append`.
- Several ids: `close FILE 3 5 7`, same steps in one write.
- Exit `4`: file changed since S; re-run `--dry-run`.

**Verify.**

```bash
issuemd check FILE    # exit 0; 3 = errors, fix before reporting done
issuemd show FILE "$ID" # closed row + criteria; body from the archive
```

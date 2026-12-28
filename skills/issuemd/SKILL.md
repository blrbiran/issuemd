---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

> **How to load this skill.** Read this file whole; open a `references/` file only when needed.

Use the verb that changes all affected places, then run `check`. Hand repair is a recovery procedure.

## Check the tool first

Run `issuemd --version`; use the matching skill. Missing CLI: `npm install -g @blrbiran/issuemd` (Node 22+; 0.1.0 runs on 20+) or `npm ci && npm run build && npm link`. If unavailable, read with `lilmd` and report before any write. Start with `issuemd new FILE --title "…" --create` (omit `--create` for an existing empty file).

## Non-negotiable rules

1. Use issuemd for all normal edits. For a damaged ledger with no suitable verb, use the [recovery procedure](references/check-codes.md#manual-recovery). An external whole-file save can lose writes or reuse IDs; issuemd cannot detect or undo a full rollback.
2. Check after writing: `issuemd check FILE`; exit `3` = errors; fix them first. `check FILE --strict` — warnings fail, except W201/W202/W203/W250/W264/W271/W272/W275/W279/W282/W283/W285/W286/W287/W288/W293/W294 (advisory) (`references/check-codes.md`).
3. Read with `list`, `show` or `check` and add `--json` for structured output. Preview writes with `--dry-run`, then run stderr’s final `next:` (stdout is the diff); scripts use `--json.nextCommand`. Keep its complete `--if-unchanged S-I…` or `--if-plan TOKEN`. For exit `4`, use the `reason` in the [recovery table](references/concurrency.md#exit-4-recovery).
4. Commit the archive file with the ledger. Default `close` files the closed issue's body backup, long criteria and notes in `<stem>.archive.md` and leaves one hidden pointer in its row; never hand-edit the pointer or the frames. Older ledgers: `issuemd compact FILE --closed-records --dry-run`. A ledger without that file is fine (W294); only a sure loss calls for `sync --archive-lost` (`references/compaction.md`).
5. Status lives only in the table; retain the ledger's criteria label (`**Acceptance criteria**` in the English starter, `**验收判据**` in the Chinese starter). Do not mix those spellings in one body. No headings in a body, no repeated label (`references/format-and-adopt.md`).
6. `--body-file` is the text under the `### Issue N:` heading, never the heading; use `--body-file -` for stdin (`references/new-and-close.md`).
7. A multi-id or range row is read-only for per-id verbs: `issuemd split FILE ID` first (`references/format-and-adopt.md`).
8. Keep the ID printed by `new` or ordered `ids` from [batch new](references/writing.md#batch-new).
9. `narrow --note` records one block: only the first line can be a label. See [writing](references/writing.md#narrow). Never edit `issuemd:seq` stamps.
10. `criteria --add-item TEXT` appends; repeat for an atomic batch; `--criteria-file` replaces. `narrow --note ... --add-item ... --dry-run` reviews and appends.

## Quick reference

Use the ledger’s status names. In examples replace `FILE` with the current path, quoting it for your shell, and `ID` with the issue number. Commands issuemd prints already name your path (`FILE` only for stdin); pointer text stored in a ledger keeps `FILE`.

| Task | Command | Read |
|---|---|---|
| Read | `issuemd list FILE` (`--closed`, `--all`) · `issuemd show FILE 65` | `references/reading.md` |
| All bodies | `issuemd list FILE --json --with-body` | `references/reading.md` |
| Search | `issuemd find FILE '词' --json` | `references/reading.md` |
| Counts by status and priority | `issuemd counts FILE --json` → `counts.byStatus`, `counts.byPriority` | `references/reading.md#counts-by-priority` |
| New issue | `issuemd new FILE --title "…" --criteria "…"` · `--body-file body.md` | `references/new-and-close.md` |
| Body / criteria | `issuemd body FILE 16 --append --body-file r.md` · `issuemd criteria FILE 57 --criteria-file l.md` | `references/writing.md` |
| Review only | `issuemd narrow FILE 57 --note-file review.md --dry-run` | `references/writing.md` |
| Close | `issuemd close FILE 57 --dry-run`, then run the printed `next:` line | `references/new-and-close.md` |
| Reopen / closed-row notes | `issuemd reopen FILE 57` · `issuemd close FILE 57 --note "…"` | `references/writing.md` |
| Status / title / priority | `issuemd status FILE 56 STATUS` · `issuemd rename FILE 16 "…"` · `issuemd priority FILE 16 P1` | `references/writing.md` |
| Batch bodies | `issuemd body FILE --from-manifest m.json --dry-run` | `references/writing.md` |
| Verify, codes, drift | `issuemd check FILE --json` · `issuemd sync FILE --titles --dry-run` | `references/check-codes.md` |
| Compact | `issuemd compact FILE --closed-records --dry-run` · `issuemd compact FILE --bodies keep-latest=1 --dry-run` · `issuemd prune FILE 57 --to-archive --dry-run` | `references/compaction.md` |
| Move closed rows out of the table | `issuemd expunge FILE 1-200 27b --dry-run` (`show`, `reopen` still work) | `references/writing.md#expunge` |
| Record a dependency | `issuemd relate FILE ID --depends-on ID --dry-run` | `references/reading.md#explicit-dependencies` |
| Move or restore a section | `issuemd section FILE TITLE --to-archive --dry-run` | `references/compaction.md#section` |
| Inspect body limits | `issuemd limits FILE --id ID` | `references/writing.md#limits` |
| Several agents / lock | `issuemd unlock FILE --dry-run` | `references/concurrency.md` |
| Old ledger format | `issuemd adopt OLD.md --dry-run --report d.md` | `references/format-and-adopt.md` |

Exit codes: `0` ok · `1` no such issue · `2` usage or I/O error · `3` ledger validation failed · `4` reviewed inputs, ledger or lock changed.

## Reference index

- [references/new-and-close.md](references/new-and-close.md) — short path.
- [references/navigation.md](references/navigation.md) — commands and diagnostics.

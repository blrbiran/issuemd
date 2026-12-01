---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

> **How to load this skill.** Read this file whole; it is the core (rules, task → command table, index). The detail lives in `references/*.md`. Open a reference only when the task needs it — the "Read" column below and the index at the end say which one. Do not load every reference up front.

`issuemd` keeps three places in agreement: the status table, the body blocks, and the criteria. It is a ledger tool only — it has no generic Markdown editing verbs, so every command below is about issues.

The rule that matters: **never hand-edit a ledger.** A ledger has structure; use the command that changes all affected places at once, then prove it with `check`. That includes body prose: `issuemd body` replaces an open issue's body through the same gate.

## When to use

Any task that reads or changes a ledger: a file with `## 索引` / `## 已关闭` / `## 正文`, a `| # | 状态 | … |` table and `### Issue N:` bodies. Filing, reviewing, narrowing, closing or reopening an issue; counting; searching; fixing a failed `check`; shrinking a large ledger. For ordinary Markdown use another tool.

## Check the tool first

```bash
command -v issuemd && issuemd --help >/dev/null
```

If it is missing:

- `npm install -g @blrbiran/issuemd` (Node.js 20+).
- **Inside an issuemd checkout**: `npm ci && npm run build && npm link` (or run `node dist/bin/issuemd.js` directly).

If neither works, fall back to `lilmd` + a manual consistency pass, and say so once. Don't burn turns reinstalling.

Starting a brand-new ledger? Copy the packaged `TEMPLATE.md` (it already passes `check`) and add the first issue with `issuemd new`.

## Non-negotiable rules

1. **Never hand-edit the table and a body together.** Status, title, criteria and body move only through a ledger verb (`new`, `body`, `criteria`, `narrow`, `close`, `reopen`, `status`, `rename`, `priority`, `split`, `sync`). Each verb is atomic and rewrites every affected place at once.
2. **Check after writing.** Run `issuemd check FILE` after every write session. Exit `3` means structural errors: fix them before reporting anything as done. `issuemd check FILE --strict` — warnings fail, except W201/W202/W203/W250/W264/W271/W272/W274/W275 (advisory).
3. **Preview, then apply exactly what you reviewed.** Every write takes `--dry-run` (a diff plus `snapshot: S` on stderr). Apply it with `--if-unchanged S`; `close --note` and `body --from-manifest` print a `plan: v1:…` token instead, applied with `--if-plan TOKEN`. Every `--json` read and write carries `snapshot` for the next `--if-unchanged`. Exit `4` is the only retryable code: re-read, decide again, retry. Details: [references/concurrency.md](references/concurrency.md).
4. **Commit the archive file with the ledger.** A default `close` backs a prose body up to `<stem>.archive.md` beside the ledger (`issue-x.md` → `issue-x.archive.md`). Commit it in the same commit as the ledger, never edit its frames by hand, never set `merge=union` for it. `--drop-body` deletes with no backup: a deliberate choice, not a reflex. Details: [references/compaction.md](references/compaction.md).
5. **Status lives only in the table**; a body never says `**状态**`. Criteria that `close` should promote use the exact label `**验收判据**`. No `#`/`##`/`###`/`####` headings inside a body — use `**bold labels**`, and never reuse a label within one body.
6. **`--body-file` is the text *under* `### Issue N: <title>`**, never the heading. `body` and `new` take no inline text: pipe with `--body-file -`.
7. **A row holding several ids (`20, 24`) or a range (`7–20`) is read-only for per-id verbs**: `issuemd split FILE 20` first.
8. **`new` prints the id it filed** (`ID=$(issuemd new FILE --title "…")`); use it instead of re-listing while others may be writing.

## Quick reference

| Task | Command | Read |
|---|---|---|
| See what's open | `issuemd list FILE --status 未决` · `issuemd show FILE 65` | `references/reading.md` |
| Read every body at once | `issuemd list FILE --json --with-body` (one snapshot) | `references/reading.md` |
| One labelled block | `issuemd show FILE 65 --label 验收判据` | `references/reading.md` |
| Search | `issuemd find FILE '关键词' --json` | `references/reading.md` |
| Count | `issuemd counts FILE` (counts ids, not rows) | `references/reading.md` |
| New issue | `issuemd new FILE --title "…" --body-file body.md` (prints the id) | `references/writing.md` |
| Replace or append body text | `issuemd body FILE 16 --body-file new.md` · `issuemd body FILE 16 --append --body-file retest.md` | `references/writing.md` |
| Edit criteria | `issuemd criteria FILE 57 --criteria-file list.md --dry-run` | `references/writing.md` |
| Review round | `issuemd narrow FILE 57 --criteria-file list.md --status 部分解决 --note "…" --dry-run`, or `issuemd body FILE 57 --append --body-file retest.md` | `references/writing.md` |
| Close | `issuemd close FILE 57` (criteria come from the body; prose is backed up to `<stem>.archive.md` — commit it with the ledger); `--keep-body` keeps it in 附录, `--drop-body` deletes it; a later note: `close FILE 57 --note "…" --dry-run`, then `--if-plan TOKEN` | `references/writing.md` |
| Reopen | `issuemd reopen FILE 57 --status 观察` (restores a kept or backed-up body) | `references/writing.md` |
| Status / title / priority | `issuemd status FILE 56 部分解决` · `issuemd rename FILE 16 "…"` · `issuemd priority FILE 16 P1` | `references/writing.md` |
| Batch edit | `issuemd body FILE --from-manifest m.json --dry-run`, then `--if-plan TOKEN` | `references/writing.md` |
| Verify | `issuemd check FILE --json` (exit `3` = errors) | `references/check-codes.md` |
| A W/E code you don't know | `issuemd check FILE --json` | `references/check-codes.md` |
| Fix drift | `issuemd sync FILE --titles --dry-run` (also `--fix-tables`, `--criteria-labels`, `--fix-hashes`, `--guide`, `--criteria-items`, `--merge-nearby`) | `references/check-codes.md` |
| Compact (kept body) | `issuemd prune FILE 57 --to-archive --dry-run`, then `--confirm --if-unchanged S` (moves it to `<stem>.archive.md`; reopen still works) | `references/compaction.md` |
| Compact | `issuemd check FILE --json` → `size.sections`; `issuemd prune FILE 57 --dry-run`; `issuemd body FILE 16 --move-evidence 取证 --dry-run`; `issuemd section FILE "### TITLE" --drop --dry-run` | `references/compaction.md` |
| Several agents | `--dry-run` (or any `--json` read) → `--if-unchanged S`; exit `4` = re-read and retry | `references/concurrency.md` |
| Lock held | `issuemd unlock FILE --dry-run`, then `--confirm` if every check passes | `references/concurrency.md` |
| Format error (E1xx) or old ledger | `issuemd adopt OLD.md --dry-run --report decisions.md` | `references/format-and-adopt.md` |
| Options | `issuemd <command> --help` | — |

Exit codes: `0` ok · `1` no such issue / empty result · `2` usage or I/O error · `3` ledger validation failed · `4` file changed concurrently (retry). Read-only commands are safe anywhere. Write commands modify the file in place; `--dry-run` prints a diff instead.

`issuemd FILE` is not a shortcut, and every command takes only its own options: a stray option is exit `2`, not silently ignored.

## Reference index

Each file is self-contained for its task; open one when the task needs it.

- [references/reading.md](references/reading.md) — read this when you survey, read one issue, search, count, or parse `--json` output (`list --with-body` fields, `show --json` views, labels, `find` scope).
- [references/writing.md](references/writing.md) — read this before any write: `new`, `body` (append, `--before`, replace, `--from-manifest`), `criteria`, `narrow`, `close` (criteria gate, archive backup, `--note`), `status`, `reopen`, `rename`, `priority`, `split`, and the JSON write receipt.
- [references/check-codes.md](references/check-codes.md) — read this when `check` reports an E/W code, when `--strict` fails (strict vs advisory), or when you run `sync` to fix drift.
- [references/compaction.md](references/compaction.md) — read this when a ledger is too large or a body trips W201: `prune`, `prune --to-archive`, `section --drop`, `body --drop-block`, `--move-evidence`, and the archive file `<stem>.archive.md` (rename, merge, crash recovery).
- [references/concurrency.md](references/concurrency.md) — read this when several agents share a ledger, a write exits `4`, or a lock is held: snapshots, `--if-unchanged`, `--if-plan`, `unlock`.
- [references/format-and-adopt.md](references/format-and-adopt.md) — read this when `check` reports a format error (E1xx), before writing table cells or titles by hand, or when converting an old ledger with `adopt`.

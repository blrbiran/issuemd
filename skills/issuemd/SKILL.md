---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

> **How to load this skill.** Read this file whole; open a `references/` file only when the task needs it.

`issuemd` keeps the status table, the body blocks and the criteria in agreement. It is a ledger tool only. The rule that matters: **never hand-edit a ledger**; use the verb that changes every affected place at once, then prove it with `check`.

## When to use

Any task that reads or changes a ledger (`## 索引` / `## 已关闭` / `## 正文`, a `| # | 状态 | … |` table, `### Issue N:` bodies): file, review, close, reopen, count, search, fix a failed `check`, shrink a ledger.

## Check the tool first

Run `command -v issuemd`. Missing: `npm install -g @blrbiran/issuemd` (Node.js 20+), or in an issuemd checkout `npm ci && npm run build && npm link` (or `node dist/bin/issuemd.js`). If neither works, fall back to `lilmd` + a manual consistency pass and say so once. A new ledger starts from the packaged `TEMPLATE.md`.

## Non-negotiable rules

1. Write only through issuemd. An external whole-file save can lose writes or reuse IDs; issuemd cannot detect or undo a full rollback (`references/concurrency.md`).
2. Check after writing: `issuemd check FILE`; exit `3` = errors; fix them first. `check FILE --strict` — warnings fail, except W201/W202/W203/W250/W264/W271/W272/W274/W275/W279/W282/W283/W285/W286/W287/W288 (advisory) (`references/check-codes.md`).
3. Preview with `--dry-run`, then run the preview's last `next:` line (`--json`: `nextCommand`); it carries `--if-unchanged S` or `--if-plan TOKEN`. Exit `4` = re-read, retry (`references/concurrency.md`).
4. Commit the archive file with the ledger: a default `close` backs prose up to `<stem>.archive.md`; never hand-edit its frames; if it is truly lost: `issuemd sync FILE --archive-lost --dry-run` (`references/compaction.md`).
5. Status lives only in the table; criteria use `**验收判据**`; no headings in a body, no repeated label (`references/format-and-adopt.md`).
6. `--body-file` is the text under the `### Issue N:` heading, never the heading; use `--body-file -` for stdin (`references/new-and-close.md`).
7. A multi-id or range row is read-only for per-id verbs: `issuemd split FILE ID` first (`references/format-and-adopt.md`).
8. `new` prints the id it filed; use it rather than re-listing (`references/new-and-close.md`).
9. Add a review round with `body --append` (it stamps the round's order); never edit `issuemd:seq` stamps (`references/writing.md`).

## Quick reference

| Task | Command | Read |
|---|---|---|
| Survey / read | `issuemd list FILE --status 未决` · `issuemd show FILE 65` | `references/reading.md` |
| All bodies, one snapshot | `issuemd list FILE --json --with-body` | `references/reading.md` |
| Search / count | `issuemd find FILE '词' --json` · `issuemd counts FILE` | `references/reading.md` |
| New issue | `issuemd new FILE --title "…" --body-file body.md` | `references/new-and-close.md` |
| Body / criteria | `issuemd body FILE 16 --append --body-file r.md` · `issuemd criteria FILE 57 --criteria-file l.md` | `references/writing.md` |
| Review round | `issuemd narrow FILE 57 --criteria-file l.md --status 部分解决 --note "…"` | `references/writing.md` |
| Close | `issuemd close FILE 57 --dry-run`, then `--if-unchanged S` | `references/new-and-close.md` |
| Reopen / closed-row notes | `issuemd reopen FILE 57` · `issuemd close FILE 57 --note "…"` | `references/writing.md` |
| Status / title / priority | `issuemd status FILE 56 观察` · `issuemd rename FILE 16 "…"` · `issuemd priority FILE 16 P1` | `references/writing.md` |
| Batch bodies | `issuemd body FILE --from-manifest m.json --dry-run` | `references/writing.md` |
| Verify, codes, drift | `issuemd check FILE --json` · `issuemd sync FILE --titles --dry-run` | `references/check-codes.md` |
| Compact | `issuemd compact FILE --bodies keep-latest=1 --dry-run` · `issuemd prune FILE 57 --to-archive --dry-run` · `issuemd section FILE "T" --drop --dry-run` | `references/compaction.md` |
| Several agents / lock | `--if-unchanged S` · `issuemd unlock FILE --dry-run` | `references/concurrency.md` |
| Format error / old ledger | `issuemd adopt OLD.md --dry-run --report d.md` | `references/format-and-adopt.md` |

Exit codes: `0` ok · `1` no such issue / empty result · `2` usage or I/O error · `3` ledger validation failed · `4` file changed concurrently (retry). Options: `issuemd <command> --help`.

## Reference index

- [references/reading.md](references/reading.md) — when you list, show, find, count, or parse `--json` fields.
- [references/new-and-close.md](references/new-and-close.md) — to file an issue and close it (`new --body-file`, plain `close`, the archive file).
- [references/writing.md](references/writing.md) — before any other write, or a close with options (body, criteria, narrow, reopen, status, rename, priority, split, receipts).
- [references/check-codes.md](references/check-codes.md) — when `check` reports an E/W code, `--strict` fails, or you run `sync`.
- [references/compaction.md](references/compaction.md) — when a ledger is too large (W201); the compaction workflow (`compact`) and how to undo it; old review rounds, sections, closed criteria, close notes; prune, section --drop, the archive file.
- [references/concurrency.md](references/concurrency.md) — when agents share a ledger, a write exits `4`, or a lock is held.
- [references/format-and-adopt.md](references/format-and-adopt.md) — installing; on format errors (E1xx), hand-written cells or titles, or `adopt`.

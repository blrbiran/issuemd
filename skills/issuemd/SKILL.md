---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

> **How to load this skill.** Read this file whole; open a `references/` file only when needed.

`issuemd` keeps the status table, the body blocks and the criteria in agreement. The rule that matters: **never hand-edit a ledger**; use the verb that changes every affected place at once, then prove it with `check`.

## Check the tool first

Run `issuemd --version`; use the skill from that release tag or the checkout that built it. Missing: `npm install -g @blrbiran/issuemd` (Node.js 20+) or `npm ci && npm run build && npm link` in a checkout. If neither works, read with `lilmd` and report the missing CLI before any write. Start a new ledger from the packaged `TEMPLATE.md`.

## Non-negotiable rules

1. Write only through issuemd. An external whole-file save can lose writes or reuse IDs; issuemd cannot detect or undo a full rollback (`references/concurrency.md`).
2. Check after writing: `issuemd check FILE`; exit `3` = errors; fix them first. `check FILE --strict` — warnings fail, except W201/W202/W203/W250/W264/W271/W272/W274/W275/W279/W282/W283/W285/W286/W287/W288 (advisory) (`references/check-codes.md`).
3. Read with `list`, `show` or `check` and add `--json` for structured output. Preview writes with `--dry-run`, then run the last `next:` line (`nextCommand` in JSON). Use its complete `--if-unchanged S-I…` or `--if-plan TOKEN`. For exit `4`, use the `reason` in the [recovery table](references/concurrency.md#exit-4-recovery).
4. Commit the archive file with the ledger: a default `close` backs prose up to `<stem>.archive.md`; never hand-edit its frames; if it is truly lost: `issuemd sync FILE --archive-lost --dry-run` (`references/compaction.md`).
5. Status lives only in the table; criteria use `**验收判据**`; no headings in a body, no repeated label (`references/format-and-adopt.md`).
6. `--body-file` is the text under the `### Issue N:` heading, never the heading; use `--body-file -` for stdin (`references/new-and-close.md`).
7. A multi-id or range row is read-only for per-id verbs: `issuemd split FILE ID` first (`references/format-and-adopt.md`).
8. `new` prints the id it filed; use it rather than re-listing (`references/new-and-close.md`).
9. Add a review round with `body --append` (it stamps the round's order); never edit `issuemd:seq` stamps (`references/writing.md`).

## Quick reference

Choose status names from the ledger’s `## 状态口径`. The English starter uses `Open`, `Partially Resolved`, `Watching`, and `Fixed` where legacy examples use `未决`, `部分解决`, `观察`, and `已修`.

| Task | Command | Read |
|---|---|---|
| Survey / read | `issuemd list FILE --status 未决` · `issuemd show FILE 65` | `references/reading.md` |
| All bodies, one snapshot | `issuemd list FILE --json --with-body` | `references/reading.md` |
| Search | `issuemd find FILE '词' --json` | `references/reading.md` |
| Counts by status and priority | `issuemd counts FILE --json` → `counts.byStatus`, `counts.byPriority` | `references/reading.md#counts-by-priority` |
| New issue | `issuemd new FILE --title "…" --body-file body.md` | `references/new-and-close.md` |
| Body / criteria | `issuemd body FILE 16 --append --body-file r.md` · `issuemd criteria FILE 57 --criteria-file l.md` | `references/writing.md` |
| Review round | `issuemd narrow FILE 57 --criteria-file l.md --status 部分解决 --note "…"` | `references/writing.md` |
| Close | `issuemd close FILE 57 --dry-run`, then run the printed `next:` line | `references/new-and-close.md` |
| Reopen / closed-row notes | `issuemd reopen FILE 57` · `issuemd close FILE 57 --note "…"` | `references/writing.md` |
| Status / title / priority | `issuemd status FILE 56 观察` · `issuemd rename FILE 16 "…"` · `issuemd priority FILE 16 P1` | `references/writing.md` |
| Batch bodies | `issuemd body FILE --from-manifest m.json --dry-run` | `references/writing.md` |
| Verify, codes, drift | `issuemd check FILE --json` · `issuemd sync FILE --titles --dry-run` | `references/check-codes.md` |
| Compact | `issuemd compact FILE --bodies keep-latest=1 --dry-run` · `issuemd prune FILE 57 --to-archive --dry-run` · `issuemd section FILE "T" --drop --dry-run` | `references/compaction.md` |
| Retire a closed singleton | `issuemd expunge FILE 27b --to closed.md --dry-run` | `references/writing.md#expunge` |
| Several agents / lock | `issuemd unlock FILE --dry-run` | `references/concurrency.md` |
| Old ledger format | `issuemd adopt OLD.md --dry-run --report d.md` | `references/format-and-adopt.md` |

Exit codes: `0` ok · `1` no such issue · `2` usage or I/O error · `3` ledger validation failed · `4` reviewed inputs, ledger or lock changed.

## Reference index

- [references/navigation.md](references/navigation.md) — one row per command and E/W code, with its rule link.
- [references/reading.md](references/reading.md) — to list, show, find, count, or parse `--json` fields.
- [references/new-and-close.md](references/new-and-close.md) — file and close an issue.
- [references/writing.md](references/writing.md) — other writes and receipts.
- [references/check-codes.md](references/check-codes.md) — when `check` reports an E/W code, `--strict` fails, or you run `sync`.
- [references/compaction.md](references/compaction.md) — compaction, restoration, pruning, and archive files.
- [references/concurrency.md](references/concurrency.md) — when agents share a ledger, a write exits `4`, or a lock is held.
- [references/format-and-adopt.md](references/format-and-adopt.md) — installing; format errors (E1xx), hand-written cells or titles, `adopt`.

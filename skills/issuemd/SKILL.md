---
name: issuemd
description: |
  Read and edit a single-file issue ledger (issue 台账) with structural guarantees: one status table, one body block per open issue, criteria stored once. Use this skill whenever a task touches an issue ledger — 台账 / issue 文档 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / 改 issue 状态 / 修台账漂移 — or when you are about to hand-edit a `| # | 状态 | … |` table and a `### Issue N:` body in the same file. Also trigger when a ledger check fails or when titles/status/counts disagree. Use issuemd for ledgers; use lilmd or any text editor for ordinary Markdown — issuemd is deliberately not a general Markdown tool.
---

# issuemd — an issue ledger that cannot drift

> **How to load this skill.** Read this file whole; open a `references/` file only when needed.

`issuemd` keeps the status table, the body blocks and the criteria in agreement. The rule that matters: **never hand-edit a ledger**; use the verb that changes every affected place at once, then prove it with `check`.

## When to use

Any task that reads or changes a ledger (`## 索引` / `## 已关闭` / `## 正文`, a `| # | 状态 | … |` table, `### Issue N:` bodies): file, review, close, reopen, count, search, fix a failed `check`.

## Check the tool first

Run `issuemd --version` to identify the active build. Use the skill from that release tag or the checkout that built it. If the command is missing, install the npm release with `npm install -g @blrbiran/issuemd` (Node.js 20+), or follow the checkout's source build instructions. If neither works, use `lilmd` for reads and report the missing CLI before attempting a ledger write. A new ledger starts from the packaged `TEMPLATE.md`.

## Ledger workflow

1. Read the target with `list`, `show` or `check` and add `--json` for structured results. Use the command reference below for the task at hand.
2. Change the ledger through issuemd. Run the intended write with `--dry-run` and review its effect. Apply using the last `next:` line or JSON `nextCommand`, with the complete token as emitted. A no-op preview has no command to apply.
3. Handle exit `4` using the [recovery table](references/concurrency.md#exit-4-recovery). For a stale review, inspect a fresh preview. For stdin, supply the same input bytes again on apply.
4. After a successful write, run `issuemd check FILE`. Resolve errors, and use `check --strict` when blocking warnings must fail the task. See the [diagnostics reference](references/check-codes.md) for each code.

## Ledger rules

1. Keep the ledger and `<stem>.archive.md` together in version control. Default `close` backs up prose there. Use the [archive recovery commands](references/compaction.md) if a frame is missing.
2. Keep status in the table. Write criteria under `**验收判据**` and use unique bold labels for body blocks. Leave Markdown headings for the ledger structure (`references/format-and-adopt.md`).
3. Pass the content below `### Issue N:` to `--body-file`, or use `--body-file -` for stdin (`references/new-and-close.md`).
4. Before a per-ID write to a multi-ID or range row, use `issuemd split FILE ID` (`references/format-and-adopt.md`).
5. Use the ID reported by `new`. Add review rounds with `body --append` and leave the generated `issuemd:seq` stamps intact (`references/writing.md`).

## Quick reference

| Task | Command | Read |
|---|---|---|
| Survey / read | `issuemd list FILE --status 未决` · `issuemd show FILE 65` | `references/reading.md` |
| All bodies, one snapshot | `issuemd list FILE --json --with-body` | `references/reading.md` |
| Search | `issuemd find FILE '词' --json` | `references/reading.md` |
| Counts by status and priority | `issuemd counts FILE --json` → `counts.byStatus` and `counts.byPriority` | `references/reading.md#counts-by-priority` |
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
| Shared ledger / exit `4` | Review the refusal's `reason` (use `--json`) | `references/concurrency.md#exit-4-recovery` |
| Format error / old ledger | `issuemd adopt OLD.md --dry-run --report d.md` | `references/format-and-adopt.md` |

Exit codes: `0` ok · `1` no such issue / empty result · `2` usage or I/O error · `3` ledger validation failed · `4` reviewed inputs, ledger or lock state needs attention.

## Reference index

- [references/navigation.md](references/navigation.md) — one row per command and E/W code, with its rule link.
- [references/reading.md](references/reading.md) — to list, show, find, count, or parse `--json` fields.
- [references/new-and-close.md](references/new-and-close.md) — file and close an issue.
- [references/writing.md](references/writing.md) — other writes and receipts.
- [references/check-codes.md](references/check-codes.md) — when `check` reports an E/W code, `--strict` fails, or you run `sync`.
- [references/compaction.md](references/compaction.md) — compaction, restoration, pruning, and archive files.
- [references/concurrency.md](references/concurrency.md) — when agents share a ledger, a write exits `4`, or a lock is held.
- [references/format-and-adopt.md](references/format-and-adopt.md) — installing; format errors (E1xx), hand-written cells or titles, `adopt`.

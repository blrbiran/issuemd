# 附录复核帧接缝空行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给真实 #271 的 38 连空提供安全、可预演的清理出口。

**Architecture:** 保留 W286 与 `sync --blank-lines` 共用的 `appendixBlankRuns`。新增有严格保护的已解析帧边界条件，仍经原写入闸门提交。

**Tech Stack:** TypeScript、Bun、Node CLI。

**Spec:** `docs/superpowers/specs/2026-12-04-appendix-note-seams-design.md`

## Global Constraints

- 不改真实测试者台账；回归用隔离夹具。
- 保留 W286 advisory、写入闸门、已有列表/围栏/legacy 等失败安全条件。`appendixBlankLines` 不扩张。

## Review Focus

1. 结构形似的伪帧和重复 key 不可作证；用损坏/重复 fixture。
2. 有 W273 或 lost 同 key 时不给新增路径上的不可用建议；单独用例。
3. 行偏移不等于正文改变：比较两帧载荷和最终完整字节。LF 和 CRLF 均测。
4. 不能因为右侧是 H3 或左侧是合法帧结束就放宽；单侧是仿冒界限不触发。
5. `sync` 只能清理指定 run，不新添空行，`check` 与预演长度一致；清理后复查。

### Task 1: 验证过的关闭复核帧之间可清理

**Files:** `src/blank-lines.ts`、`src/cli.ts`、`src/round42-blank-lines.test.ts`、`docs/spec.md`、`skills/issuemd/references/check-codes.md`。

**Interfaces:** 在 `appendixBlankRuns(ledger): BlankRun[]` 的现有安全 mask 条件内新增对相邻 parsed 内联帧的判定。仅在遇到形状匹配的非 prose run 时惰性取得一次 `inventoryCloseNotes(ledger)`；取 `.notes` 的 `start` / `end`（均一基、inclusive）集合，当前 run 的零基 `[start, end)` 需要左帧 `end = start`、右帧 `start = end + 1`；仅允许同附录内全帧，排除 `.problems` 非空及 `.lost` 同 key。

- [x] 写并运行 RED：用已关闭两条 issue 的 close-note 命令生成真实的相邻帧，将 1 空行扩展到 38。`check --json` 断言单条 W286、准确行数，`--strict` 不因其失败，预演 `38 → 1` 并返回令牌。应用后文件 Buffer 等于扩展前；按 key 比较两帧 payload，忽略行号偏移；复查 `blankRunLines=0`。
- [x] 用真实帧变体测试隐藏 / 错尾标记 / 重号 / unrelated W273 / lost 同 key 均不走新路径；用 CRLF Buffer 重跑阳性用例。
- [x] 实现最小边界判定，保留 `appendixBlankLines`/删除的判断；同步三个文案位置。
- [x] `TZ=UTC bun test src/round42-blank-lines.test.ts src/close-notes.test.ts`、`npm run typecheck`；在全轮终审前跑完整 `TZ=UTC npm test`。按路径提交并独立 task review。
- [x] 全轮 build 后对真实台账只读验证原 38 连空预演可用；未应用，SHA 前后相同。

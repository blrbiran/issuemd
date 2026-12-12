# 逻辑轮与判据修复 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for inline implementation. Track verification per task.

**Goal:** 阻止自动压缩拆开有明确证据的同一轮，完善判据修复与受审写入的操作指引。

**Architecture:** 在共享证据规划层计算轮次保留和归档范围，写入入口版本化预演绑定。判据继续用既有读取规则，通过显式单条修复更新标签。

**Tech Stack:** TypeScript、Node.js 20+、Bun、GitHub Actions。

**Spec:** [独立审阅后的设计](../specs/2026-12-12-logical-rounds-and-criteria-entry-design.md)。

## Global Constraints

真实台账只读。使用夹具验证写入。原位指针和归档格式保持兼容。黄金迁移需要原构建重放和文件效果对账。

## Review Focus

- 同轮编号跨日期复用时不合并。
- 跨原位隔断、遇到受管内容、复用帧时保留逻辑轮完整性。
- 旧 v3 计划即使载荷相同也不跨选择版本。
- scoped repair 使用不同 ID 或裸快照时零写入。
- 两个无冒号的限定判据不会被合为当前判据。

### Task 1 · 逻辑轮与令牌

- [ ] 在 `tests/compact/keep-latest.test.ts` 钉住同轮双 append 保留、不同日期和非连续场景。
- [ ] 在 `src/compaction.ts` 让 `rankRoundBlocks` 接收原文，按轮号、标签日期和物理边界合并 stamped units。`planEvidenceMove` 拒绝部分保留，逐块附归属给 `evidence-workflow.ts`。原位指针与证据守卫仍在原位置验证。
- [ ] 在 `src/commands/body.ts` 和 `src/commands/close.ts` 只为自动选轮路径加入选择版本。
- [ ] 用 `tests/compact/selection-token.test.ts` 和冻结执行器证明新票成功、旧票拒绝、零写及选轮以外路径兼容。

### Task 2 · 判据修复

- [ ] 在 `tests/check/criteria-copy.test.ts` 复现目标改变、潜在竞争和第二个 ID 的保全。
- [ ] `src/commands/sync.ts` 支持 `--criteria-labels --ids`，复用 `planSyncCriteriaLabels` 交付定向预演。`ledger-edit.ts` 与 `write/text.ts` 给出当前 ID 的命令和清晰的落盘时序。
- [ ] `planBodyRelabel` 检查竞争的限定判据并保留原有的读回守卫。运行判据与关闭测试。

### Task 3 · 文案和验收

- [ ] 用 `tests/check/refusal-text.test.ts` 验证关闭拒绝。同步 skill、CLI 帮助和 `docs/spec.md`。
- [ ] 重放并逐 ID 迁移黄金差异。执行 typecheck、全量、黄金、构建及隔离冒烟。
- [ ] 独审通过后按阶段提交，快进本地 `main`，更新交接后按本轮授权推送并查询 Linux/原生 Windows。

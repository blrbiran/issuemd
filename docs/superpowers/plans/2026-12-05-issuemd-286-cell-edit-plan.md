# #286 台账编辑计划首批迁移 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `status` / `priority` / `rename` 的预演和应用共享一次尝试的替换行计划，并退出重复 cell 查询与检查。

**Architecture:** `edit-plan.ts` 协议保存原稿和替换行，生成新候选；`cli.ts` 保留命令诊断和既有提交闸门，外部归档不迁移。批量用同一次写快照的 `ParseIndex`。

**Tech Stack:** TypeScript、Node ≥20、Bun、现有跨构建对照工具。

**Spec:** [独立审阅后的首批设计](../specs/2026-12-05-issuemd-286-cell-edit-plan-design.md)。

**Status:** 第五十轮已迁移。删除单条 `cmdStatus`、`cmdPriority` 和独立的批量 `cmdCellBatch`，收敛到一个处理器。`rename` 只从计划获得有序替换及旧标题；候选、锁和回执仍由既有执行器处理。正常批量完整检查 3 → 2；双 BOM 等表示不等价的边界保留回退。此切片 `cli.ts` −89 行、运行时总量 −33 行。全量 3,016 通过、父提交和历史两份基线各 171 项 parity。下一刀为 `close` 单条与批量的规划/提交分界。

## Global Constraints

- 公开导出、声明、CLI 输出字节、退出码和落盘字节不变。无 `.idx`、无归档格式变更、不写测试者台账。
- 保留输入/身份/令牌绑定、BOM/EOL、既有锁和 fsync；不改 archive/expunge/compact 的提交边界。无新运行时依赖。
- 独占构建、typecheck、全量 `TZ=UTC npm test`、历史和父提交 parity，e2e 与 bench 分开。

## Review Focus

- 先于精确行的单个范围仍能遮住它；损坏重叠/重复退回顺序规则。
- 批量全跳过时 JSON 报告与文本的故意差异，原 `nextCommand` 和错误顺序保持。
- 序列化原稿和规范化视图不同（尤其双 BOM）只复用身份相同的检查。
- 同摘要 rename 必须仍修复 body/归档漂移；W205 与逐项 stderr 在成功回执后。
- 物化不得改动原行数组；实际应用落盘与预演补丁一致，合并行保持拒绝。

### Task 1: 替换行计划与 cell 命令

**Files:** 新 `src/edit-plan.ts`、`src/edit-plan.test.ts`；修改 `src/cli.ts`、`src/parse-index.ts`、`src/ledger-document.test.ts`、`src/round45-parse-counts.test.ts`、`scripts/refactor-probe.mjs`。

**Interfaces:** `Loaded` 从 `cli.ts` 原样迁到 `edit-plan.ts`；`EditSource = { loaded: Loaded; ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[]; warnings: Diagnostic[] }`；`LineEdit = { line: number; text: string }`，`EditPlan = {source: EditSource; edits: readonly LineEdit[]}`；`materializeEdits(plan: EditPlan): string[]`。内部 `commitEditPlan(file, plan, dryRun, options)` 将基线检查结果传给 `commit`。

- [x] 先补 `range→exact` 和 `exact→range` 的无范围/范围重叠夹具；再为较大 `status` / `priority` 批量实命令断言 `parse-ledger` 两次、`check-parsed-ledger` 两次且行索引一次、候选内容和所有更新实际生效；旧批量重复检查应 RED。
- [x] 补纯计划测试：源含两个待改行，按计划得到新数组，原稿逐字不变；添加无变化和只生成预演时-零写入对照。补批量全跳过、混合、拒绝并按输入顺序报错。
- [x] 实现 `materializeEdits` 及 `commitEditPlan`。把原 `gateCandidate` 结果改名 `GatedCandidate`。合并 `cmdStatus`、`cmdPriority`、`cmdCellBatch` 为 `cmdCell`，值与 per-ID 拒绝仍由 CLI 映射；行更新及 `baselineWarnings` 通过计划。保留单条即使语义相等仍走原 `replaceCell` 序列化。批量全跳过仍过闸门。
- [x] 两基线 parity 扩充单／批量 `status`、`priority`、LF/BOM+LF/BOM+CRLF 与全跳过。独立构建验证后记录并提交。

### Task 2: 迁移 rename

**Files:** `src/cli.ts`、`src/edit-plan.ts`、编辑计划测试、跨构建对照。

**Interfaces:** Task 1 的 `EditPlan`，`renameEdits(source: EditSource, row: FoundRow, id: string, next: string): {edits: LineEdit[]; changes: {copy: string; old: string}[]}`。写候选只通过 `commitEditPlan`。

- [x] 先加表格摘要已匹配但正文或管理中保留归档标题漂移的夹具、预演/真写 stderr 顺序和 W205、BOM/换行和零写入断言；纯 planner 测试 RED。
- [x] 迁移生成替换行和旧标题的领域逻辑。保持数据源和遍历顺序，渲染仍在 `cli.ts` 成功结果之后附加；原标题解析、重复保护、警告、退出码原样。
- [x] 跑范围和标题故障矩阵、typecheck、全量、双基线 parity 与逐字声明检查，命令测试的真实落盘证据。独立审阅后提交；记录删掉的 handler、检查和行数。

# 历史证据修复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal** 为可证明属于旧导出的 W289 原地残留提供受审修复出口。

**Architecture** 对已有导出严格核验唯一 ID 及附件边界，证明留存链接与原附录框架属于同一条。只在目标写入并验真后替换台账，沿已有 publisher 重试。

**Tech Stack** TypeScript、Bun、现有导出与归档格式。

**Spec** `docs/superpowers/specs/2026-12-13-export-evidence-repair-design.md`，独立审阅处置优先。

## 全局约束

- 首个切片限单一整数 ID 和已有登记的生成导出。真实台账只读，不回收源伴随归档。
- 原证据框架逐字携带，证明绑定预演，不猜测属主。只交付能覆盖故障重试的写入口。

## 审阅重点

仅同名的错误目标、物理重帧、跨属主引用、目标发布后更换、共享冲突/中断重试。

### Task 1: Strict owner proof

- [ ] 在 `tests/archive/expunge-evidence.test.ts` 或相邻文件构造旧构建等价的台账、导出和伴随归档。证明唯一原行和现有指针可追到原正文的 `移动证据` 链接。反例覆盖重叠行、仿造附件、重复匹配和跨 ID 链接。
- [ ] 把精确目标事实放在 `src/expunge-to.ts` 的共享读模型，受审入口校验明确边界和字节。沿用 `src/expunge-evidence.ts` 的生成定义与引用判断，共用归档载荷哈希。验证结果仅对捕获的本地文件成立。
- [ ] 在严格验证边界跑 RED→GREEN，再用全套旧普通 expunge 测试证明兼容。

### Task 2: Reviewed repair publication

- [ ] 写一次 CLI 级预演、执行、搜索正例，及目标先发布后中断/换档从而主台账未动的反例。重新预演须精确复用一次目标附件。
- [ ] 在现有维护命令族接显式修复入口，复用 `WritePlan.target`、publisher、按读集的 S-I 和最终原子替换 guard。验证任何不兼容目标都不能触发源删除。Windows 契约按独立审阅处置，未能证明发布能力的平台保留预演和清晰拒绝。
- [ ] 独立代码审阅、类型检查、全量和黄金回放。完成前确认 CLI 可使用，具体只读调查、未启用的写能力和平台分歧写入交接。

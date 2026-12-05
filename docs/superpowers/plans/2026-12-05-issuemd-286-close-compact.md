# #286 close 与 compact 工作流实施计划

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** 从现有入口迁移开放项关闭规划与压缩尝试编排。

**Architecture:** `close-workflow.ts` 产出关闭候选及证明，CLI 持有输入验证、写入闸门、提交及回执。`compact-workflow.ts` 持有一次压缩尝试和 v3 重规划资格。

**Tech Stack:** TypeScript，Node，Bun 测试。

**Spec:** [总路线图](../specs/2026-12-05-issuemd-286-architecture-roadmap-design.md)及[写尝试设计](../specs/2026-12-05-issuemd-286-close-attempt-design.md)。

## Global Constraints

维持公开声明、输出字节、退出码、令牌和文件格式。保留逐项及最终闸门、原子发布、锁内身份与内容复核、归档持久化及实际回读。

## Review Focus

关闭复核令牌使用加指针前的终止视图，kept-body 守恒使用加指针后的原始候选。批量保留逐步拒绝及原稿闸门。压缩只在 v3 的发布前竞争中重试，重试重新取证，已发布的失败返回原结果。

### 1. 单条及批量开放项关闭

- [x] 扩展 `tests/runtime-dependencies.test.ts`，断言发射 bin 到达 `close-workflow.js` 且无环。先看基线在新增断言失败。
- [x] 从 `src/cli.ts` 迁移 `planOpenClose` 和仅用于关闭的辅助函数。参数收窄到本用例的选项；输入与即时重试事实通过 CLI 接入。复用已扫描的同一正文判据。
- [x] 在 `close-workflow.ts` 维护 `planCloseBatch`，逐个在上一份经闸门的候选上规划。拒绝按 argv 顺序聚合。CLI 持有批量参数和提交回执。
- [x] 运行关闭、复核与归档定向测试，完成类型检查、全量、双基线行为差分和声明验证后按文件提交。

### 2. compact 尝试编排

- [x] 迁移 v3 解码与至多三次的尝试编排，保留解析失败和竞争资格。扩展发射依赖测试，并以已有并发和守恒测试验证新入口。
- [x] 候选规划只消费本次选择的归档快照。锁内回调和发布顺序保持原状。完成类型检查、全量、双基线差分和声明验证后按文件提交。

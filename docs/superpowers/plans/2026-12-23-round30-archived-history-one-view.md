# 第三十轮计划

规格：`docs/superpowers/specs/2026-12-23-round30-archived-history-one-view-design.md`。

1. **A 依赖遍历**：`namesEvidence` 帧头事实（`archive-file.ts`、`.idx`）、`CheckFrameSource.dependencies`、`scannedSource`；`check`／`find` 改走 `resolveDependencies`。测试 `tests/archive/nested-evidence-coverage.test.ts`（先失败）。全量、黄金零差异、性能对照。
2. **B 展开读取**：`frame-dependencies.ts` 出一个指针定位函数；`archive-body.ts` 用它给出「没搬走过」的正文与行来源，`show --archived`、`--label`、`archivedEvidence` 共用，删 `expandEvidence`。测试 `tests/read/unmoved-body.test.ts`（先失败）。
3. **文档**：`docs/spec.md`、`docs/architecture.md`、skill 的 reading／compaction、`--help`、CHANGELOG。
4. **审阅与门禁**：独立实现审阅；全量、win32 模拟、Node 24／22 黄金（审计后重录）、增长门禁。
5. **收尾**：审计小结、handoff／history、合入 `main`、build、推送、核对三个 CI job。

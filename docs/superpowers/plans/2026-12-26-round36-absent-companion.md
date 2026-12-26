# 第三十六轮实现计划

规格：`docs/superpowers/specs/2026-12-26-round36-absent-companion-design.md`。每步先有失败测试（`tests/archive/absent-companion.test.ts`），一步一笔提交。

1. **空 `list` exit 0**：`src/commands/read.ts` 的三处出口，help、spec、参考文档、CHANGELOG。（已完成）
2. **去处判断**：新建 `src/archive-destination.ts`（`absentCompanion`、说明文字）；`WriteSnapshot.archive().newText()` 按快照记忆并用 `capturePreviewArchive(…, "absent")` 绑定；`close-workflow.ts`（自动留附录、提示原因）、`planners/close.ts`（`recordClosed`、批量）、`close-batch.ts`（`mayBatch`）、`record-source.ts`（只对关闭类动词）改问它。
3. **「Choose」只在能成功时出现**：单条与批量共用一个函数。
4. **诊断**：`diagnostic-classes.ts` 加 W294；`ledger-check.ts` 的缺失分支与 `findArchiveCoverage`；`companion-tracking.ts` 回答「git 是否跟踪着不在的伴档」，由 `check` 惰性传入；`archive-gap-proof.ts` 改看事实；W271/W282 文案。
5. **文案**：`missingArchiveRecovery` 去掉 `--archive-lost`；`read.ts`、`reopen-workflow.ts`、`close-workflow.ts`、`record-source.ts`、`planners/close.ts` 共用说明。
6. **文档**：`docs/spec.md`、`docs/architecture.md`、`skills/issuemd/**`、`README.md`、`CHANGELOG.md`。
7. **独立实现审阅**，发现先写失败测试再修。
8. **门禁**：类型、全量、win32 模拟、黄金审计重录、增长、打包、`ISSUEMD_CLOSE_SEEDS=1-2000`；台账副本新旧对比。
9. 合入 main、构建、推送、核对 CI；更新 `docs/handoff/handoff.md`。

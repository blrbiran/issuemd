# 第三十五轮计划：各只有一处规则

规格：`docs/superpowers/specs/2026-12-26-round35-one-place-design.md`。每步先写失败的测试，全绿后一笔提交。

1. **按状态找行（§3）**：`src/commands/read.ts` 的 `cmdList` 选表；`expunge` 的 `selectRows` 拒绝开放类状态。测试 `tests/read/list-status.test.ts`；改写旧的跨表拒绝断言。
2. **台账路径（§2）**：新叶子 `src/ledger-target.ts`（`ledgerFilePath`、`ledgerNameProblem`、保留名）；`loadWritable`、`startBlocker`、`archiveNameFor`、`unlock`、`checkHashes` 使用它。测试 `tests/write/ledger-target.test.ts`。
3. **搬走的行（§1）**：`movedRowOf` 带可选的伴档；`rowFrameChoices` 供 `check`、自愈、查找共用；标记读取拆成叶子供 `legacyExports` 过滤。测试 `tests/expunge/lost-marker.test.ts`。
4. **收尾**：spec、architecture、skill、CHANGELOG；独立代码审阅并修复；全量门禁、黄金审计与重录、真实台账副本、合入、推送、CI、交接。

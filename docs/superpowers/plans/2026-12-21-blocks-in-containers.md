# 计划：围栏一处、`--!>`、代码跨度停在 HTML 块、`htmlBlockLines`（第十九轮）

规格：`docs/superpowers/specs/2026-12-21-blocks-in-containers-design.md`（以 §4 为准；容器支持不在本轮）。分支 `fix/round19-fences-and-edges`。L2 已提交。

1. **围栏**：`scan.ts` 加 `fenceOpener(line, at)`、`closesFence(line, at, fence)`、`FenceTracker`；`scanFences`、`walkBody`、`openTopLevelFence`/`closesTopLevelFence`、`ledger-check.ts` `ignoredFenceLines` 改用。新旧差分随机测试（旧代码取自 main）零差异；黄金零差异。提交。
2. **`--!>`**：`commentCloseAt`、`commentEnd`；所有找关闭符处与预过滤；L1 正则；行首注释被 `--!>` 关掉后第 2 类块开到 `-->`（两处遍历）。先写失败测试。提交。
3. **代码跨度停在 HTML 块**：`inlineCodeSpanEnds` 的词法块状态与开关参数；删 `markdownBlockMasks` 的死分支。先写失败测试；黄金审计。提交。
4. **`htmlBlockLines` 建在 `rawHtmlBlockEnd` 之上**；`limitsRecords`、`preambleVisibility` 用 `commentCloseAt`。差分随机测试，差异逐条解释。提交。
5. 门禁（全量、win32、黄金、增长门禁对 main、真实台账探针）→ 独立代码审阅 → 处理 → spec.md/CHANGELOG → 交接 → 合入 → 推送 → CI。

# 第十五轮实施计划：先说结构，再说内容

规格：`docs/superpowers/specs/2026-12-21-appendix-content-refusals-design.md`。分支 `fix/round15-appendix-content`。每个阶段先跑定向测试再提交。

## 阶段 0：回归测试（先失败）

- `tests/cli/appendix-ambiguity.test.ts` 追加第十五轮一节：写入方矩阵（4 种歧义 × 完好/损坏）、附录唯一时 W273 照旧、N7、#442 两条路径与合并后成功、N6 三条、§2.3 两条。
- 确认失败原因：损坏矩阵报 W273（#441）；N7 报 W273；#442 报证据/跳过；N6 显示 no body kept；§2.3 exit 3。

## 阶段 A：#442 残留与 N6 落点

1. `expunge-evidence.ts`：删 `appendices.length !== 1 ||`。
2. `write/planners/appendix-strays.ts`：删 `singleAppendix`、`ambiguous-appendix`。
3. `closed-record.ts` `insertAtAppendixTop`：锚点在延续的遮挡里时顺延到遮挡结束；顺延到附录末尾仍遮住且门有 problem → 抛 `AppendixRefusal`。
4. `commands/read.ts` `withRecordsExpanded`：接住 `AppendixRefusal`，把记录记为读不出来（理由 = 门的句子）。
5. 定向：`appendix-ambiguity`、`tests/archive/stray-appendix.test.ts`、expunge 相关、closed-record 相关测试。提交 `fix(archive): …（#442, N6）`。

## 阶段 B：规则 D、范围函数、`--fix-hashes`

1. `ledger.ts`：`appendixContentRefusal(ledger, text)`。
2. `close-notes.ts`：`closeNoteHistoryRefusal(ledger, inventory, inScope)`；`closeNoteProblemText` 的问门分支移入规则 D。
3. 五个调用点改用它（compaction、close `--note`、`collapseRecord`、`renumberLaterNotes`、expunge——N7 的范围改为选中的号）。
4. `expunge-evidence.ts` 的 `refuse` 走 `appendixContentRefusal`。
5. `close-note-protection.ts`：抽出 `damagedHistoryStart`，`closeNotesPreserved` 改用；`sync.ts` `planSyncFixHashes` 跳过保护区，问题在附录外才拒绝。
6. 改两条旧测试判据（`close-note-protection.test.ts`）。
7. 定向：上面各文件的测试、`tests/close/*`、`tests/compact/*`、expunge、sync。提交 `fix(archive): …（#441, N7）`。

## 阶段 C：文档

`docs/spec.md` §3.9 后补 §3.10；W273 / W284 / `--fix-hashes` 参考文档（`skills/issuemd/references/`）如有说法变化同步；`CHANGELOG.md`。提交 `docs: …`。

## 阶段 D：门禁与审阅

typecheck → 全量（同时派独立代码审阅子代理）→ win32 模拟 → `node scripts/build.mjs --out .dist-test` 后黄金（差异逐例审计、`record --rebless-retired`）→ 增长门禁 → 三份真实台账 `real-ledger-probe` 与 `adopt --dry-run` → 处理审阅意见（规格 §6 记录）→ 合入 main、`npm run build`、handoff、推送、CI。

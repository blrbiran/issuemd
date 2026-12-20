# 第十三轮计划：遮住的重复小节与附录写入门

规格：`docs/superpowers/specs/2026-12-20-hidden-duplicates-design.md`（§5 为审阅修订）。分支 `fix/round13-hidden-duplicates`。回归测试 `tests/cli/hidden-duplicates.test.ts` 先写、先失败。

## 阶段 1：可见性命名与内容遮挡判定（#432）

1. `parseLedger` 结果字段 `visible` → `unfenced`；`ledger.ts` 内同名参数一并改名；外部 5 处跟改（tsc 引导）。
2. 导出 `contentHidden(masks, index)`（原私有 `renderHidden`）；替换全部逐字相同的三项内联判断与 `archiveMarkerScope().hidden`。
3. 导出 `isAutoMarker(lines, masks, line)`；stray-appendix、section-claims、merge-sections 共用。
4. 验证：`hidden-duplicates.test.ts` 的 #432 组通过；`tests/cli/adopt-merge-sections.test.ts`、stray-appendix/section-claims 相关测试；typecheck；黄金（预期零差异）。提交。

## 阶段 2：重复小节的下一步（#433）

1. `renderHiddenStructure` 按 `sections` 数组 WeakMap 缓存。
2. `unhideStep(masks, opener, target)`；W262、W292、adopt 拒绝改用（W262/W292 字面不变）。
3. `duplicateSectionsNext(lines, hidden, group)`；E112（`parseLedger`）与 W266（`ledger-check`）的 `next` 用它。
4. merge-sections 的显示判定改为「不在 `renderHiddenStructure` 结果里」。
5. 验证：#433 组；check 相关测试；黄金审计（预期：遮住重复的 E112/W266 `next`、adopt 对 `<div>` 的拒绝措辞）。提交。

## 阶段 3：写附录的目标只从一处拿（N1）

1. `writableAppendix(source, planned)` 与 `AppendixRefusal`；`rewritePointers` 先判「无可删」。
2. 改写全部写入方：rewritePointers、insertAtAppendixTop、insertCloseFrames、close 的 keep-body 路径与 `keptBodyRefusal`、关闭备注 planner、sync-criteria-items、move-evidence、reopen、prune（`prunableArchive`）。删除 `hiddenAppendixGuard`、`duplicateAppendixRefusal`、`duplicateAppendixProblem`。
3. catch 点原样转出 `AppendixRefusal`（close 指针、maintenance、criteria-source）。
4. 退出码统一为 3。
5. 验证：N1 组；close/reopen/prune/move-evidence/sync 相关测试；黄金审计（退出码、措辞、默认 close 成功）。提交。

## 阶段 4：文档与收尾

1. `docs/spec.md` §3.8、`CHANGELOG.md`、技能参考（check-codes 的 W266/E112 next 说法）。提交。
2. 全量、win32 模拟、增长门禁、`real-ledger-probe`、三份真实台账 `adopt --dry-run`。
3. 独立代码审阅，按结论修订并在规格 §6 记录。提交。
4. 快进合入 main、`npm run build`、推送、逐个 job 看 CI；更新 handoff。

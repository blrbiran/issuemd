# 第十六轮计划：损坏历史的保护区（#447、N8、#445）

规格：`docs/superpowers/specs/2026-12-21-damaged-region-design.md`（§6 为审阅修订，以 §6 为准）。分支 `fix/round16-damaged-region`。

## 任务 1：保护区一处定义（`close-notes.ts`）

- `damagedHistoryStart` 返回保护区的第一行：最后一个完好边界之后的第一个非空行（≤ 第一条问题的行）。文档注释改写。
- `closeNoteHistoryRefusal` 去掉 `moves` 参数与位置分支；四个调用点（`compaction.ts`、`expunge.ts`、`closed-record.ts` ×2）去掉第四个实参。
- 新增 `closeNoteProblemName(ledger, problem)`：`{ code, line }`（W273 / W262 / W292，遮挡块开头行）。
- 测试：`tests/cli/appendix-ambiguity.test.ts` 第十五轮「code review 2」改为放行（边界帧可以搬）。

## 任务 2：保护区证明拆分（`close-note-protection.ts`）

- `damagedRegionChange(before, after, removed?)`：返回 `Problem | undefined`；内容为原 `closeNotesPreserved` 有问题时的后半段，锚点用新的 `damagedHistoryStart`。
- `closeNoteHistoryKept(before, after, expunged?, lostNotes?)`：并集、保留帧、标签、不新增问题；写前有问题时 `reservedIds` 按集合比较。
- `closeNotesPreserved` = 两者组合（adopt 用）。

## 任务 3：提交门（`cli-commit.ts`）

- 复核历史检查：先 `damagedRegionChange(diskSource, writtenParsed, expunged)`，拒绝句 `issuemd: refusing to write; ${closeNoteProblemText}`，真损坏时接 `damagedHistoryHint`；再在 `judged` 视图上调 `closeNoteHistoryKept`（strip、批量、普通三条路径）。
- 回执：在 `writtenParsed` 上按 `closeNoteProblemName` 分码去重，每码一行 `note: existing CODE left unchanged (L…)`。

## 任务 4：写入方

- `compaction.ts` `closeNoteMoveProblem` 改调 `closeNoteHistoryKept`。
- `write/planners/closed-records.ts`：写前有问题时，逐号比较本号折叠前后（`structuralView`），有改动则该号跳过，理由 `appendixContentRefusal(closeNoteProblemText(...))`。
- `write/planners/sync.ts` `--fix-hashes` 跳过理由用 `closeNoteProblemName`：damaged / hidden from rendering。

## 任务 5：回归与门禁

- 新测试（已写，修复前失败）+ 审阅补充：标题边界台账 `close --note`、批量 close 放行；W292 遮住帧之后的指针说解除遮挡；expunge 保护区里的号给门的句子。
- typecheck、全量、win32 模拟、黄金审计重录、增长门禁、真实台账探针、adopt dry-run。
- 代码独立审阅，处理后记入规格 §7。
- 文档：`docs/spec.md` §3.11 与 W273 行、W273 参考、CHANGELOG。

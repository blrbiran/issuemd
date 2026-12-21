# 计划：一个注释词法（第十八轮）

规格：`docs/superpowers/specs/2026-12-21-comment-lexer-design.md`（以 §5 为准）。分支 `fix/round18-comment-lexer`。

1. **失败测试**（`tests/check/comment-lexer.test.ts`）：`commentEnd`、`scanComments` 单元（空注释、接续关闭后再开、`skip(at, from)` 的调用顺序与 `from`）；两处遍历对拍缺陷 1、2；CLI：附录 `<!--> x` 后的结构 H3 不报 W262，`b --> x <!-- c` 后的报 W262。
2. **词法**：`scan.ts` 加 `commentEnd`、`scanComments`、`openerSkip`；`unclosedCommentOpener`、`commentOpenAfter` 改为包装。
3. **两处遍历**：`walkBody`（含 `renderComments`，`visibilityPass` 改调同一个渲染函数）、`markdownBlockMasks`（接续关闭行再开、L1127 第一个 opener）、`multilineCommentLines`。
4. **其余调用方**：`ledger.ts` 表格扫描与代码候选、`markdown-comments.ts`、`hash-scan.ts`、`round-stamp-syntax.ts`、`reopen-workflow.ts`（只换关闭位置）、`expunge-to.ts` `preambleVisibility`、`compaction.ts`/`ledger-edit.ts`（`withoutComments`）、`ledger-search.ts`（`blankComments`）。
5. **门禁**：typecheck、定向测试、黄金逐例（有差异就 `golden.mjs audit` 审计）、全量与 win32、增长门禁对 main、真实台账探针。每步提交。
6. **代码审阅**（独立子代理）→ 处理 → 规格 §6 → spec.md / CHANGELOG → 交接。

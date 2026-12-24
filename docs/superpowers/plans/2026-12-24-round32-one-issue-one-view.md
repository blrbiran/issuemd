# 第三十二轮实现计划（规格：specs/2026-12-24-round32-one-issue-one-view-design.md）

每步先写会失败的测试，再改代码，跑相关测试，提交。

1. A1 归属：`archiveOwnerProblem` 按内容认领（读看摘要串，写看活指针），`x`/`x.md` 例外；追加时换归属头，预演说明。测试 `tests/archive/archive-ownership.test.ts`。
2. A2 删除 `archive --adopt`，缺伴档提示改为“复制过来”，`dependencies` 必填。删 `tests/archive/archive-adopt.test.ts` 中只测该命令的部分，改其余断言。
3. B1 `putRowsBack` 与共用的“放回再读”；`show`、`list`、`find` 的 `table`/`archiveFile`。
4. B2 `countIssues`；`counts`、`check`。
5. B3 过滤例外与 `--relations`。测试集中在 `tests/expunge/moved-rows-read.test.ts`，以“expunge 前后读到的相同”为主。
6. D `inputLanguage` 读正文标签。
7. 文档：spec.md、ADR 0006、architecture.md、README、CHANGELOG、skill、help、类型快照。
8. C 按自己的规格另做；最后独立实现审阅与全套门禁。

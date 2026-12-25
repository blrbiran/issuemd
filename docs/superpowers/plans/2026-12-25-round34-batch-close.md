# 第三十四轮：批量关闭一次完成，实施计划

规格：`docs/superpowers/specs/2026-12-25-round34-batch-close-design.md`。每步先写失败测试，步末提交。

1. **搬移，不改行为。** `planCloseBatchSteps` 从 `close-workflow.ts` 移到 `src/write/close-batch.ts`；小台账外壳从 `collapseAlone` 抽成 `ownLedger`；`othersIn`、`settledPointerBlock` 导出。现有 close、compact 测试不变。
2. **占号提示整批一行；伴档读一次。** `planOpenClose` 单独返回提示，批量在规划末尾算一次。测试：提示行号等于原台账行号；读取次数不随条数增长。
3. **成批。** 测试 `tests/close/close-together.test.ts`：阶段钩子计数、定向用例（审阅的五处差异各一例）、随机差分、解析字符数。实现 `closeAlone`、`closeTogether`、主循环。
4. **量耗时与内存**，与基线构建比较，数字写进交接。
5. **独立审阅实现**，对真实问题先写失败测试。
6. **门禁**：类型、全量测试、黄金（审计后重录有意变化）、增长、win32 模拟、打包检查；更新 `architecture.md`、`spec.md`、CHANGELOG、交接。

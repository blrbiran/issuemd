# 第三十三轮黄金审计

旧构建为本轮前的 `main`，新构建为本轮分支。8,644 例中 424 例（posix 与 win32 合计 848 份差异）不同，其余逐字节不变。用例和输入未改，只重录期望。把下面的已知文案归一后，差异只剩列出的几类；没有退出码变化，落盘字节不变。

- **只有文字（694 份）。** 关闭回执 `criteria promoted into the table` → `criteria kept with the closed row`；骨架重开的说明改为“行里原有的内容（判据或关闭理由）已恢复”；`expunge` 用法行加区间；`1 item is now` 语法。
- **读取视图不再带 W282（72 份）、旧导出文件不在不再报 W287（14 份）。**
- **`close --criteria-file` 多行拒绝（38 份）** 直接给出 `issuemd criteria FILE ID --criteria-file PATH`。
- **`sync --archive-lost`（22 份）** 点名要重写判据的号，改正“找回后怎么办”的说法。
- **帮助（8 份）** `--replace-archived-criteria` 的适用范围。

语料里没有超过 120 字节的“已修”判据，所以判据缩短不在这份差异里；它由 `tests/close/criteria-once.test.ts` 与 `tests/compact/collapse-batch.test.ts` 覆盖。

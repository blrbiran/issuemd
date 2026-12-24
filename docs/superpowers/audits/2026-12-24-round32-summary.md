# 第三十二轮黄金审计

旧构建为本轮前的 `main`，新构建为本轮分支。8,644 例中 46 例（posix 与 win32 合计 84 份差异）不同，其余逐字节不变，包括所有收拢用例。用例和输入未改，只重录期望。

- **改名或复制后的伴档直接可用（退出码有变）。** `close`、`reopen`、`read --archived`、`show --body-only` 由 exit 3／1 变为 0，正文照常给出；`reopen --skeleton` 由 3 变为 2，理由变为“备份可读，会丢弃它”。
- **W278 与拒绝文案。** 不再提 `archive --adopt` 或改第 2 行，改为“把原伴档复制成新名字”。`check`、`sync --archive-lost`、`close`、`body`、`compact` 共用同一句。
- **帮助与开账提示。** `--create` 与开账后的说明列出新的语言判定次序。

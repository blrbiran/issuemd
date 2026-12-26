# 第三十六轮黄金审计

旧构建为本轮前的 `main`，新构建为本轮分支。8,644 例中 108 例（posix 与 win32 合计 209 份差异）不同，其余逐字节不变。用例和输入未改，只重录期望。已归类逐类看过，都来自规格里的改动：

- **空 `list` exit 0**（原 1），以及各命令 `--help` 里退出码一行。stdout 不变。
- **缺伴档时 `close` 成功**：六例从 exit 3 变为 exit 0，正文留在附录。另一例是开放项自己带着一条旧指针：以前会新建伴档，现在正文也留在附录。
- **缺伴档报 W294（advisory）**，`check --strict` 的两例从 exit 3 变为 exit 0；JSON 的 `strict`、`diagnostics` 随之改变。
- **关闭去掉旧指针时说出来**：伴档不在时，回执多一行 `note:`，写出 sha 与文件名（三例）。
- **措辞**：「is missing」改为「is not beside the ledger」；不再推荐 `sync --archive-lost`；不确定是哪种原因的提示只指向 `check`，不写诊断码。

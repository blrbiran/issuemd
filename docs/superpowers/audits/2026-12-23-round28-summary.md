# 第二十八轮审计：退役旧归档写入口

规格：`docs/superpowers/specs/2026-12-23-retire-legacy-archive-writes-design.md`。基线构建来自本轮改源码之前的 `main`。

## 黄金语料

9,346 例删去 517 例，余 8,829 例。删去的例子，其参数（或令牌来源的预演）用了已退役选项：`close` 的 `--criteria-to-archive`、`--summary`、`--criteria-manifest`、`--notes-to-archive`，`compact` 的 `--criteria-manifest`、`--close-notes`，`sync` 的 `--criteria-items`、`--drop-record`、`--accept-flat`。

余下 8,829 例中 1,011 例有变化（含 Windows 模拟共 2,021 份差异）。逐份比较：退出码差异 0，落盘文件差异 0。归类：

| 类别 | 份数 |
|---|---|
| 只去掉 `check --json` 顶层 `errors`/`warnings`（删前已核对与 `diagnostics` 逐项相同） | 1,868 |
| 去掉别名和 W274 | 32 |
| 只去掉 W274 | 16 |
| 帮助、用法与建议文字（29 种写法，含写入回执里少一条 W274；逐种看过） | 105 |

用当前测试重新采集观察值后安装；Node 24、Node 22 各 8,829/8,829。`scripts/retirements.json` 同步去掉已删的例号，两行只以这些例子为依据的登记随之删除。

## 实现审阅之后

审阅修复改了 `--replace-archived-criteria` 帮助里的一句话，重录 4 例（`close`／`criteria` 的帮助输出，两种平台策略，共 8 处差异），退出码不变；`cases` 与 `inputs` 逐字节不变。随后 Node 24.22.3 与 22.23.4 各 8,829/8,829。

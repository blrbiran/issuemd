# 第三十轮审计：已关闭项的旧复核

规格：`docs/superpowers/specs/2026-12-23-round30-archived-history-one-view-design.md`。基线构建来自本轮改源码之前的 `main`。

## 黄金语料

8,829 例中 3 例有变化（含 Windows 模拟共 6 份差异），退出码与落盘文件差异 0：

| 类别 | 例数 |
|---|---|
| `--help` 里 `--archived` 的说明 | 1 |
| `show --archived --json` 的拒绝文案（`archivedEvidence` 不再限开放项） | 1 |
| 伴档缺失时 `show --archived` 指向 W277/W278，并给出 `--body-only` | 1 |

只重录这 3 例，`cases` 与 `inputs` 逐字节不变。随后 Node 24.22.3 与 22.23.4 各 8,829/8,829。

## 对照

- 主反馈台账副本（没有伴档）：`check`、`find`、`counts`、`list` 与每条 issue 的四种 `show` 共 257 条命令，新旧输出逐字相同。没有伴档，所以不覆盖展开行为，那部分由测试证明。
- 独立审阅：2,071 对随机损坏的台账与伴档，新旧 `check` 的输出和退出码逐字相同，其中 716 对丢了嵌套 evidence；`find` 对这些都报出同样的 W278。

## 性能（7 次中位数，毫秒，旧 → 新）

| 归档 | `check` | `find` |
|---|---|---|
| 49 MB，600 条，正文带 evidence | 1,284 → 419 | 395 → 418 |
| 49 MB，600 条，无 evidence | 395 → 393 | 381 → 386 |
| 3 MB，600 条，正文带 evidence | 249 → 191 | 136 → 140 |

# 第二十九轮审计：帧闭包、命令行措辞与发布

规格：`docs/superpowers/specs/2026-12-23-round29-archive-closure-and-release-design.md`。基线构建来自本轮改源码之前的 `main`。

## 黄金语料

8,829 例中 255 例有变化（含 Windows 模拟共 510 份差异）。退出码差异 0，落盘文件差异 0。归类：

| 类别 | 例数 |
|---|---|
| 令牌占位统一写成 `S-I` | 231 |
| 未知选项：按命令给用法，不再转述 Node 的“位置参数”提示 | 21 |
| `--occurrence` 越界时补出行号 | 1 |
| `--help` 里剩下的 `S[-I]` | 1 |
| `show --archived --json` 改指 `body.content` | 1 |

实现审阅的修复之后重新审计，差异文件与第一次逐份相同。只重录这 255 例，安装 `expectations.jsonl` 与 `meta.json`；`cases` 与 `inputs` 逐字节不变。随后 Node 24.22.3 与 22.23.4 各 8,829/8,829。

## 真实副本

三份真实台账的副本（都没有伴档），新旧构建的 `check --json` 逐字段相同，退出码均为 0，告警 5／2／5 条。因此这组对照不覆盖本轮的伴档行为，那部分只由 `tests/archive/frame-closure.test.ts` 等测试证明。

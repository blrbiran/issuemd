# 第二十七轮审计：外部文件诊断合并

规格：`docs/superpowers/specs/2026-12-23-external-file-diagnostics-design.md`。基线构建来自本轮改源码之前的 `main`。

## 黄金语料

9,346 例中 43 例（× 两平台，共 86 份差异）变化，逐例归类，没有未归类项：

| 类别 | 例数 | 变化 |
|---|---|---|
| `body --append` 遇判据标签 | 8 | 仅 stderr 措辞：点名一次写完的 `narrow … --add-item` 与 `criteria --add-item` |
| 缺失或不可读伴档的 W278、v1 导出的 W287 | 35 | 仅 stdout：合并为一条，带 `file`、`ids`，消息写出编号；计数随之变化 |

退出码、写入字节、`cases.jsonl`、`inputs.jsonl` 全部不变，只安装 `expectations.jsonl` 与 `meta.json`。语料里没有 v2 导出缺失或损坏的 `check` 例，这部分由 `tests/check/external-file-diagnostics.test.ts` 与归档测试覆盖。安装后 Node 24、Node 22 各 9,346/9,346。

## 三份真实台账副本

副本只带台账，不带伴档和导出。

| 台账 | 诊断条数 旧 → 新 | `check --json` 字节 旧 → 新 | `check` 退出码 旧 → 新 | `--strict` |
|---|---|---|---|---|
| cafe issue-20261119 | 241 → 2 | 171,270 → 43,024 | 3 → 0 | 3 → 3 |
| issuemd issue-20261124 | 213 → 5 | 155,163 → 49,859 | 3 → 0 | 3 → 3 |
| orca issue-20261023 | 200 → 5 | 187,616 → 60,393 | 3 → 0 | 3 → 3 |

51 次读对照有 26 处差异（按输出流计）。去掉诊断字段后，`check`、`list --with-body`、`find`、`show` 的 JSON 其余部分全部相同；文本 `find` 的命中相同，只有 stderr 的说明不同。`adopt`、`compact` 预演和 `list --json` 逐字节相同，台账字节未变。

## 其他门禁

全量 4,105 过／6 跳过／0 失败；win32 策略模拟 3,313 过／788 跳过／0 失败（不等同原生 Windows）；相对基线的增长门禁四命令全档通过；离线打包与 TypeScript 消费者通过。

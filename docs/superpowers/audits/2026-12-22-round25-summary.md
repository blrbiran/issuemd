# 第二十五轮语料审计

## 按最终构建审计

最终 `.dist-round25-integrated` 与基线逐例比较：87 个案例 × POSIX／win32 各 87 例；候选只有 `expectations.jsonl` 与 `meta.json` 变动，`cases.jsonl`、`inputs.jsonl` 逐字相同。

| 分类 | 案例数 | 确认内容 |
|---|---:|---|
| CLI 参数与帮助（body、close、criteria、prune、sync、总帮助） | 53 | 五例变为用法 exit 2（见预审）；其余仅诊断、帮助或安全的追加指引变化 |
| `show`／`list --with-body` 归档定位 | 32 | JSON 判据的 `line` 改为 `archiveFile`＋`payloadLine`，文本重复归档标签的坐标包含文件名 |
| `check --json` 原字节快照 | 2 | `029fae527ad1df3f`、`044cc1dc345f6e9a` 只纠正 `snapshot`，不变更原件 |

逐例对比完整 replay 的落盘文件，无差异。两种平台的退出码变化仅为预审所列的五个案。没有改变语料里的 CLI 输入、顺序和夹具内容，也没有改变已写结果。

三份真实副本共 51 项读比较，43 项逐字相同。其余 8 项仅 JSON 诊断补回原账已有的 W278：`issuemd` 和 `cafe` 的 `list --with-body` 及前三项 `show --json`，分别新增 34 与 43 条；没有移除原诊断或改变其他字段。六次 `adopt`／`compact` 预演逐字一致（含一份缺档的退出 3），未写真实台账。

## 参数切片的预审

冻结 `.dist-round25-base` 与输入、参数、索引切片的提交快照双跑：完整 replay 找到 53 个变更案例，POSIX／win32 策略各 53 例。按 `golden.mjs audit` 逐例核对，并以同一 `createReplay` 再比较退出码与完整落盘文件。无落盘字节变化。五例 × 两策略退出码按新用法规则变为 2：`1402fad52fc71d55`、`8b557ff6fbd6678b`、`8f77451105163b44`（原预演/应用 flag 混用成功），`1cc43854459bcd15`（原把混用当陈旧快照），`1817ac66581d1011`（原忽略 `sync --expunged --confirm`，才到陈旧快照检查）。其他差异为同为 exit 2 的错误优先级、重复 `--dry-run` 点名、追加判据指引和帮助文案。此为中间稿，未安装预期。

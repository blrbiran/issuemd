# 第二十六轮语料与真实副本审计

## 黄金语料

基线 `.dist-round26-base` 与候选 `.dist-test` 双跑：9,346 个案例中仅 4 个案例 × POSIX／win32 各 4 例（共 8 例）有差异。候选只改变 `expectations.jsonl` 与 `meta.json` 的 expectations 摘要；`cases.jsonl`、`inputs.jsonl` 逐字相同，所有 CLI 输入、顺序和夹具内容未变。

| 案例 | 来源 | 确认内容 |
|---|---|---|
| `07dde621d021c5d4` | `#205 usage lines advertise --json exactly where the option exists`（已退役 oracle） | `narrow --help` 增加 `--add-item TEXT …`、`--status S` 用法与选项说明；退出码仍为 0 |
| `54f73fcaed25ce01` | 同一退役 oracle 的全局帮助 | 全局帮助同步 `criteria`／`narrow` 用法与 `--add-item` 说明 |
| `bd0dde6a40376280` | 同一退役 oracle 的 `criteria --help` | `--add-item` 帮助改为可重复的批量说明；退出码仍为 0 |
| `4183a4bafd3eefb5` | `tests/archive/expunge-to.test.ts:271` 的 `check --json` | 夹具段落含跨行行内代码里的字面 `<!--`；原构建误报 W262（line 7）并令 `strict.ok:false`。修复后 `warnings: []`、`strict.ok:true`、无 `diagnostics` 警告，其余字段不变 |

没有其他退出码、stdout、stderr 或落盘字节差异。`record --only 07dde621d021c5d4,4183a4bafd3eefb5,54f73fcaed25ce01,bd0dde6a40376280 --rebless-retired` 的结果核对：仅上述四例变化；其中 `4183a4bafd3eefb5` 的活动测试不重新采集旧观测，`faithful:false` 表示新预期与冻结旧观测不同，语料中已有同类活动案例；退役 oracle 由批准后的重录成为新观测。

## 真实副本（只读）

三份本地台账副本与基线逐字比较。51 项读取比较中 45 项逐字相同，6 项为预期的搜索覆盖差异，每份台账两项：

- 文本 `find`：stdout、退出码与既有 stderr 行不变；stderr 新增一行 `note: archive search incomplete (W278 at ...): ... (N more; use --json)`。
- JSON `find`：`archiveFileSkipped` 从 false 变为 true；因原有其他不完整原因，`complete` 仍为 false。`diagnostics.warnings` 补回缺伴档的 W278，原警告逐项相同；其余字段与命中不变。

台账字节 SHA-256 与 `.idx` 文件清单均未变。六次 `adopt --dry-run --json`／`compact --closed-records --dry-run --json` 与基线逐字相同，退出码分别为 copy1 `0/3`、copy2 `0/0`、copy3 `0/0`。真实迁移仍待测试者带齐原伴档和导出；本审计不代替真实迁移验收。

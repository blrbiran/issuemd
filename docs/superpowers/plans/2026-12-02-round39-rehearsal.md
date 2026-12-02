# 第三十九轮：真实台账只读复测记录

日期：2026-12-02。对比：全局 `issuemd`（第三十八轮构建）与本分支构建（`node scripts/build.mjs --out .dist-r39`，复测后删除）。

## SHA（前后一致）

| 台账 | SHA-256 前 16 位 |
|---|---|
| `issuemd_dogfooding/issue-20261124.md` | `f3225633e55f4148` |
| `cafe_dogfooding/issue-20261119.md` | `b2f868eafb5c38e6` |
| `orca_archived_files/issue-20261023.md` | `cb26568ec1c10a0d` |

三份都只读：`check` 与 `check --json` 前后各跑一次，SHA 不变。三份台账的 `<stem>.archive.md` 都不在本机（测试者机器上，owner 2026-12-02 裁定不用关心），所以 W278 全量出现、compaction 显示 blocked，属环境。

## 诊断（`check --json`，按码计数）

| 台账 | 第三十八轮 | 第三十九轮 |
|---|---|---|
| dogfood | 0 error；W278×66 | 相同 |
| cafe | 0 error；W278×32 | 相同 |
| orca | 0 error；W278×253、W264×2、W268×2、W275×1 | 相同 |

文本 `check` 的变化（有意）：
- 缺归档时 W278 折成一行，并提示「复制或改名的台账」怎么处理（#258）；`--json` 仍逐条。
- orca 多一行 compaction 提示（第三十八轮该台账 0 候选）：第三十九轮 #248 让表格编号不再锁死轮次，#240 改了复核头分类，现在 3 个 id 可规划（4.2 KiB），3 个 id 因「无序复核头」列入 `unordered`。

## compaction 候选（副本上，Task 5 收窄后）

| 台账 | 候选 | 字节 | unordered |
|---|---|---|---|
| dogfood | 3 → 4 | 5,423 → 9,622 | 1 → 6（Task 5 初版；收窄到复核头名词后终审复测与此一致或更少） |
| cafe | 1 → 1 | 4,682 | 0 |
| orca | 0 → 3 | 0 → 4,283 | 0 → 3 |

## reopen 晋升演练

终审在副本上对所有已关闭单号 `已修` 行跑 `reopen --dry-run --json`（dogfood 173、cafe 22、orca 316）：没有一条出现 `criteriaPromoted`（归档文件缺失，只能检查留在附录里的 kept-body）。

## 耗时（orca 副本，`check`，5 次平均）

第三十八轮 271 ms，第三十九轮 267 ms；终审另测 node 对 node 4×6 次，+3% 左右，在 ≤110% 内。注意：归档缺失，新增的 evidence 帧表格扫描没有被这份台账触发。

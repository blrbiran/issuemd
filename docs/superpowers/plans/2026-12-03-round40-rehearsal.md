# 第四十轮：真实台账只读复测记录

日期：2026-12-03。对比：第三十九轮构建（`1bbc5ec`，`git archive` 到临时目录后构建）与第四十轮合入后的 main 构建。Node v24.22.3。

## SHA（前后一致）

| 台账 | SHA-256 前 16 位（前 = 后） |
|---|---|
| `issuemd_dogfooding/issue-20261124.md` | `15810cfd6c1e3135` |
| `cafe_dogfooding/issue-20261119.md` | `0b851cc9f649bde6` |
| `orca_archived_files/issue-20261023.md` | `cb26568ec1c10a0d` |

三份都只读：只跑 `check` / `check --json`。三份台账的 `<stem>.archive.md` 都不在本机（测试者机器上），W278 全量出现属环境。

## 诊断（`check --json`，按码计数）

| 台账 | 第三十九轮 | 第四十轮 | 新增项说明 |
|---|---|---|---|
| dogfood | 0 error；W278×68 | + W282×1、W284×1 | W282：缺 #149（advisory）。W284：L5186–L5248 有 20 行游离正文（就是 #247 报的那段，真阳性，`--strict` 会因此失败） |
| cafe | 0 error；W278×32 | + W282×1 | W282：257 个缺号（测试者早期手删的已关闭行，正是 #245 的场景）；可用 `sync --expunged --dry-run` 预览后登记 |
| orca | 0 error；W278×253、W264×2、W268×2、W275×1 | + W282×1、W284×1 | W284：L7955 的引言 blockquote 被早先写入的 close-note 帧挤到了附录中部；本轮起新写入会插在附录引言之后，已被挤下去的这一行需要测试者移回 `## 附录` 正下方 |

## 耗时（`check`，7 次交替运行取中位数，负载均值约 5.8）

| 台账 | 第三十九轮 | 第四十轮 |
|---|---|---|
| dogfood（464 KB） | 256 ms | 274 ms（+7%） |
| orca（757 KB） | 273 ms | 298 ms（+9%） |

在「≤ 上一轮的 110%」之内。

## 全量测试

合入后的 main：`npm run typecheck` 通过；`TZ=UTC npm test` 2455 pass / 0 fail。

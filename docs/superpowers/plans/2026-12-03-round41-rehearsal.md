# 第四十一轮：三份真实台账只读复测

日期：2026-12-03，合入 `main` 并 `npm run build` 之后（全局 `issuemd` 是指向本仓库的 npm link）。只读：`check`、`check --json`、`close … --dry-run`；`sync --archive-lost` 只在临时副本上跑。

## SHA（复测前后一致）

| 台账 | shasum |
|---|---|
| `issuemd_dogfooding/issue-20261124.md` | `35ae112151ccadcfd68420f59d7c35835c504ab9` |
| `cafe_dogfooding/issue-20261119.md` | `8bff5362eeedd898a5fa6931056669b16eae2fa4` |
| `orca_archived_files/issue-20261023.md` | `1a6c6ef2bf1c5e5fc374c3a6f8de595e0222b681` |

dogfood 台账已是测试者 2026-12-03 09:27 的新版本（第八十一轮复测、新立 #266、游离正文已清理）。

## `check --json` 按码计数（与 base `55bcbad` 构建逐码相同）

| 台账 | 计数 | `size.openBodies.share` |
|---|---|---|
| dogfood | W278×68 | 0.89 |
| cafe | W278×49 | 0.60 |
| orca | W264×1、W268×2、W275×1、W278×265、W282×1、W284×1 | 0.63 |

- W268 没有增加（§B1/E2 的「只减不增」）；W285 三份均为 0。
- 文案差异全部可由 spec 解释：W278 / `compaction.blocked` 的「first two lines」与 `--archive-lost` 出口（G8、B3、J1）；W282 的「先从 git 恢复」（A8）；W284 的整段计数（A10）；新的 `size:` 行（B2，dogfood 与 orca 出现，cafe < 128 KiB 不出现）。

## #266（= A1）在真实台账上

- `close issuemd_dogfooding/issue-20261124.md 251 --status 已修 --dry-run`：不再报 hidden 附录，走到正常的「正文过长，选 `--keep-body`/`--drop-body`」分支（本机缺归档属正常）；加 `--keep-body` 预演 exit 0。

## `sync --archive-lost`（临时副本，原件未动）

| 台账 | 记为丢失 | 留下 | 应用后 |
|---|---|---|---|
| dogfood | 68 | 0 | 0 warning；开放项判据逐项不变 |
| cafe | 49 | 0 | 0 warning；开放项判据逐项不变 |
| orca | 265 | 0 | 无 W278；其余诊断不变；#599 判据仍 1 条 |

终审 C1（丢失记录行被读成判据）修复前在 orca #599 上可复现（1→2 条、W268 2→3），修复后不再出现；兜底比较（判据条目、边界提示、W206/W261/W264/W268/W281/W285）在三份副本上均未触发。

## 测试

`npm run typecheck`；`TZ=UTC npm test` **2554 pass / 0 fail**（合入后的 `main`，round17 基准已改为 CPU 时间加规模比，本轮多次全量未再偶发失败）。

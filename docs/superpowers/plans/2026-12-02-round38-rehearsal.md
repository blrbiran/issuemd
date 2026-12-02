# 第三十八轮 轮次章：兼容实测与真实台账演练

日期：2026-12-02。新版 = `feat/round38-stamps`（Task 1–6 与审阅修订之后）。旧版在 scratchpad 里用 `git archive <commit> | tar -x` 解出、链接 `node_modules`、`node scripts/build.mjs --out dist` 构建：第三十七轮 `322327e`（`docs: hand off round 37`），第三十六轮 `6ffc1d9`（`docs: hand off round 36`，main 上第三十七轮工作之前的最后一个提交）。

## 1. 旧客户端读带章台账（spec §8 R11、§9 Q8）

台账由新版写出：#1 依次 `body --append` 了 `**第1轮复核（2026-11-01）**`（章 1）、`**日志**`（章 2，旧版看作随第 1 轮走的随行标签）、`**第2轮复核（2026-11-20）**`（章 3）、`**第3轮复核（2026-11-25）**`（章 4），再用 `--before 第2轮复核…` 插入 `**补记（2026-11-02）**`（章 5）。#2 有两块无章旧轮次（10-01、10-05），再追加 `**第3轮复核（2026-10-09）**`（章 1）。每条命令都在台账副本上跑，跑完后与原台账 `cmp` 相同（`--drop-block` 只在新版上写入）。

| 命令 | 第三十六轮 | 第三十七轮 | 新版 |
|---|---|---|---|
| `check` | exit 0，0 error 0 warning | exit 0，0 error 0 warning | exit 0，0 error；多一行 `compaction: 2 issue(s) …` |
| `show 1 --label 日志` / `--label 补记（2026-11-02）` | 原样输出，章在行尾 | 同左 | 同左 |
| `body 1 --to-archive --keep-latest 1 --dry-run` | 无此选项（exit 2，第三十六轮还没有外移） | `(no changes)`：第 1 轮（含带章的随行 `**日志**`）、补记、第 2 轮都是 `skip … [contains an issuemd marker]`，第 3 轮 `keep [latest 1]` | `order: stamps`；搬第 1 轮、日志、第 2 轮、第 3 轮，保留章 5 的补记 `[latest 1]` |
| `body 2 --to-archive --keep-latest 1 --dry-run` | 同上，exit 2 | 搬两块无章旧轮次，保留带章的第 3 轮 | 同第三十七轮，`order: stamps` |
| `body 1 --drop-block 日志` / `--drop-block 第3轮复核（2026-11-25）` | exit 3：`L63 is an issuemd marker; it is managed data` | exit 3，同左 | exit 0（章不是受控内容） |

另测 §9 Q8 第二条：用第三十七轮构建在 #1 末尾追加日期更早的 `**第9轮复核（2026-09-01）**`（无章），新版预演把它列为 `keep … [may be newer]`，其余照常规划。

结论：旧客户端读带章台账正常；它们遇到章时偏向少搬、拒删，不会丢章。

## 2. 真实台账演练（只读副本）

源文件 SHA-256 演练前后相同：dogfood `8ddb7bee…`、cafe `717a96b8…`、orca `19b507f0…`。三处目录里都**没有** `<stem>.archive.md`（`find` 与各自 git 历史都没有），而 dogfood 有 1 个 evidence 指针（#124）、cafe 有 21 个 body 指针。所以两份原样副本上新旧两版的 `--all-open` 都 exit 3（`the ledger points to N frame(s) … but that file is missing`）。下表的 dogfood、cafe 用删掉这些悬空指针行的副本（dogfood 另删去指针上方的 `**外移记录**` 行；两份都是 0 error）。

### `body FILE --all-open --to-archive --keep-latest 1 --dry-run --json`

| 台账 | 版本 | 搬动 id | 块 | 字节 | unordered id | 顺序来源 |
|---|---|---|---|---|---|---|
| dogfood | 第三十七轮 | 15 | 19 | 24,183 | 23 | （无字段） |
| dogfood | 新版 | 27 | 46 | 54,636 | 11（9 个 `no evidence`，2 个 `conflicting evidence`） | parsed 15、inferred-forward 12 |
| cafe | 第三十七轮 | 1 | 1 | 914 | 0 | — |
| cafe | 新版 | 1 | 1 | 914 | 0 | parsed 1 |
| orca | 第三十七轮 | 36 | 44 | 41,401 | 0 | — |
| orca | 新版 | 36 | 44 | 41,401 | 0 | parsed 36 |

三份台账里没有任何章，所以 `may be newer` 为 0。dogfood 解开的 12 个 id（#104、#111、#127、#190、#193、#195、#201、#206、#207、#210、#215、#224）全部是 `inferred (document order)`。新版的块与字节数取自 `check --json.compaction`，因为同一个预演在 dogfood 上整批 exit 3，见下一节。

**发现（需要裁定）**：新版在 dogfood 上整批 exit 3：`moving these rounds out would free ids they reserve by reference (#485, #520, #523, #551)`。原因是推断解开了 #104，它的旧轮次「第四十三轮」块里有一张引用表（W225 形状，`| 485 | … |`），整块搬走就释放了这些保留号。拒绝本身是第三十七轮的安全规则，但一个 id 会挡住整批写入，而且 `check` 的 `compaction` 仍把 dogfood 列为 27 个候选（54,636 字节）。原样副本上同样如此：cafe 的 `check` 列出 1 个候选，dogfood 列出 27 个，可预演因为归档文件缺失而 exit 3。建议后续让 `--all-open` 对这种 id 逐个跳过并点名，或者让 `check` 不再列出它。

**已解决（51830ed）**：`--all-open` 与 `compact --bodies` 对这种 id 逐个跳过并点名（第三十七轮的 skip-and-name 契约），`check --json.compaction` 把它列在 `skipped` 而不是 `candidates`。在同一份去掉悬空指针的 dogfood 副本（432,212 字节，SHA-256 `2632d128…`，演练前后不变）上用本轮最终构建复跑预演：exit 0，搬动 26 个 id、44 块、51,082 字节（parsed 15、inferred-forward 11），11 个 unordered，`#104 skip: moving its older rounds would free ids they reserve by reference (#485, #520, #523, #551)`；`check --json.compaction` 给出同样的 26 个 id 与 51,082 字节，`skipped` 只有 #104。结果与下一节用 `--keep` 绕过时的搬动量一致，不再需要 `--keep`。

### 应用与搬回

dogfood 加 `--keep '<#104 的第四十三轮标题>'` 绕过上面的拒绝；这样 #104 只剩一对不可比的块，变成 unordered，最终搬动 26 个 id、44 块、51,082 字节。

| 台账 | 应用前 → 后（字节） | 归档文件 | 应用后 `check` | 逐 id `--from-archive` 后 |
|---|---|---|---|---|
| dogfood | 432,212 → 387,640 | 62,480 | 0 error；W202×3 变成 W202×2（被搬走的块里有一个疑似哈希），W274×1 不变 | 26 个 id 都搬回，与应用前**逐字节相同** |
| cafe | 136,630 → 135,907 | 1,305 | 0 error；W202×1 不变 | 1 个 id，逐字节相同 |
| orca | 941,532 → 908,165 | 56,648 | 0 error；23 个 warning 的码与次数不变 | 36 个 id，逐字节相同 |

应用前的 `check --json.compaction`：dogfood 27 个候选、54,636 字节、11 个 unordered；cafe 1 / 914 / 0；orca 36 / 41,401 / 0。cafe 与 orca 的数字与各自预演的 id 和字节一致；dogfood 的预演被整批拒绝，没有可以对照的结果。

### 人工抽查推断（dogfood）

| id | 轮次块（文档顺序） | 推断的最新 | 判断 |
|---|---|---|---|
| #104 | 第四十三轮（无日期）· 2026-12-01 第五十三轮 · 第六十六轮 | 第六十六轮 | 对 |
| #111 | 2026-12-01 第五十三轮 · 第六十五轮 · 第六十六轮 | 第六十六轮 | 对 |
| #127 | 第四十三轮 · 2026-12-01 第五十三轮 · 第六十五轮 · 第六十六轮 | 第六十六轮 | 对 |
| #210 | 2026-12-01（`124eb13`）· 2026-12-01（`444ec32`）· 第六十五轮 · 第六十六轮 | 第六十六轮 | 对 |
| #224 | 实测（2026-12-01）· 第六十五轮（`6ffc1d9`）· 第六十六轮（`322327e`）· 复核记录（2026-12-02，标注 HEAD `6ffc1d9`） | 2026-12-02 那块 | **存疑** |

#224：最后一块标的 HEAD `6ffc1d9` 比第六十六轮的 `322327e` 早，但它报的文件大小（SKILL 6,115 B、compaction 23,056 B）与 `322327e` 一致，与 `6ffc1d9` 不一致，所以它和第六十六轮复核的是同一棵树，HEAD 多半标错了。按文档位置它最新，内容也和第六十六轮不冲突（判据 1 达标、2 未达），但第六十六轮对判据 3/4 的结论会被搬进归档。用 `--keep` 可以留下它。这种情况是测试者手写标签不一致造成的，不是推断规则的错。

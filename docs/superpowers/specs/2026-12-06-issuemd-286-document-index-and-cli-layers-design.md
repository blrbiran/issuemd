# issuemd #286 文档索引与 CLI 分层（第五十九轮）

状态：已独立审阅（REJECT，14 条 finding）；本文已并入全部 BLOCKER/IMPORTANT 修正，S0–S3 的落地结果见文末。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)（下称「总方案」）的第一条路径与[读路径单遍设计](2026-12-06-issuemd-286-read-path-single-pass-design.md)（第五十八轮，#286 仍开放）。

## 本轮实测起点（2026-12-06，macOS arm64 / Node 24.22.3，`main` 干净）

所有数字为本轮在 `main` 上现测，非历史引用。夹具为本仓库 `TEMPLATE.md` 生成的规范台账（N 条开放项 + N 个正文块，行数 ≈ 9N）。

| 台账 N | 行数 | `check --json` | `close --dry-run` | `list --json` | `compact --dry-run` |
|---|---|---|---|---|---|
| 550 | 5,001 | 75 ms | 74 ms | 76 ms | 75 ms |
| 2,200 | 19,851 | 446 ms | 503 ms | 241 ms | 263 ms |
| 8,800 | 79,251 | 3,378 ms | 1,414 ms | 553 ms | 573 ms |
| 17,600 | 158,451 | 13,550 ms | — | — | — |
| 35,200 | 316,851 | 77,036 ms | 5,698 ms | 2,222 ms | 2,035 ms |

**结论：`check` 是二次复杂度。** N 每翻一倍约 4 倍耗时。CPU profile（8.8k）自顶向下：`openBody`（`compaction.ts`）24.5% + 其下 `covers` 4.4% + `bodyBlocks(...).filter` 11.0%，`roundBlocks` 11.0%，`planEvidenceMove` 5.8%，`planAllOpenEvidence` 5.0%。根因是 `compactionReport → planAllOpenEvidence` 对**每一个开放项**执行：

1. `ledger.rows.open.find(candidate => candidate.ids.some(covers))` —— O(N) 线性查找；
2. `bodyBlocks(ledger).filter(...)` —— O(N)，且 `bodyBlocks` 每次都 `slice()` 复制整份数组（`ledger.ts:1771`），即每次又是一次 O(N) 分配；
3. `planAllOpenEvidence` 内 `bodies.some(body => key === id)` —— 又是 O(N) 字符串拼接比较。

三处叠加 ⇒ O(N²)。这一条与归档无关，纯台账规模即可复现；`check` 是唯一无条件触发它的读命令（json 与文本都跑 `compactionReport`），所以它最先崩。

**实验构建（未合并，仅取证）。** 在 `dist` 副本上加三处索引（open-row 精确表、id→body 表、Set 成员判断），不改源码结构：

| 命令 / N | 基线 | 实验 | 倍率 |
|---|---|---|---|
| `check` / 8,800 | 3,463 ms | 962 ms | 3.6× |
| `check` / 17,600 | 13,683 ms | 2,341 ms | 5.8× |
| `check` / 35,200 | 77,036 ms | 11,245 ms | 6.8×（再加 Set 修正后 2,828 ms，27×） |
| `body --all-open --to-archive` / 17,600 | 15,047 ms | 1,178 ms | 12.8× |

在 550 / 2,200 / 8,800 三档夹具 × 7 个命令（`check`(json+text)、`close --dry-run`、`compact --dry-run`、`list`、`show`、`body --to-archive`）上，实验构建与基线的 stdout、stderr、退出码**逐字节相同**。

**反向教训（必须写进交接）。** 只把 `openBody` 的返回值 memoize（不做索引）时测得 3,528 → 3,828 ms，**没有收益**。二次项来自每个 id 各自的线性扫描，缓存单个结果无济于事。任何一项优化都必须以同一夹具上的实测为准，不得以「看起来更省」代替测量。

**二次项消除后的剩余成本（35.2k，自顶向下）。** `checkParsedLedger` 58.9%，其中 `checkBodies` 32.2%；`parseLedger` 16.1%；`labelBlocksIn`/`criteriaBoundaryHints` 9.0%；`checkHashes` 8.7%；`ledgerSize` 6.7%；`missingProseReferences` 5.2%；`scanFences` 6.9%。这些是「同一批行被十余个独立 pass 各扫一遍」，不是单点热点。它们对应总方案目标架构第 2 条的「`ParseIndex` 按消费者实际需求派生」。

**小台账固定成本。** 裸 `node -e 0` 34 ms；`issuemd --version` 79 ms；`issuemd --help` 88 ms。`cli.ts` 静态可达 53 个运行时模块、29,484 行——每个命令先付约 45 ms 模块加载。小台账 `check` 的 74 ms 里大头是加载而非工作。

**现状规模。** 运行时（`src` 非测试 + `bin`）29,522 行 / 54 文件；`cli.ts` 8,858 行（30%）。测试 248 文件 / 2,675 用例 / 42,196 行，其中 145 个 `round*` 文件 1,521 用例。运行时代码里：25 处手写 `${x.id.start}${x.id.suffix}` 身份键、23 处 `bodyBlocks(...).find/filter`、54 处 `parseLedger(` 调用点、8 个分别键在 `lines`/`sections`/`rows` 上的 `WeakMap` 缓存、150 个导出在模块外无人引用（含仅测试可见）。

## 目标与非目标

**目标（按此顺序）**

1. 消除可复现的二次项，并把「不许再有二次项」变成机器可查的门禁。
2. 让「一次解析派生的事实」有唯一所有者，读命令天然近线性；后续命令不再自带一次线性扫描。
3. 按总方案第 1 条把 `cli.ts` 拆成命令适配器 / 用例 / 渲染，逐命令迁移、迁移时退役旧分支。
4. 每个切片提供可复跑的差分证据；代码与测试的减量按「实际退役的实现」计量，不按文件搬动计量。

**非目标 / 反目标**

- 不改台账、归档、模板格式；不改任何诊断码、文案、顺序、退出码、`--json` 字段、`nextCommand`、预演令牌。
- 不改包根可达声明闭包（与第五十八轮同一门禁），不为省事新增公开导出。
- 不引入 `.idx`、守护进程、数据库、第二真相源（沿用总方案裁定）。
- 不以「换语言/重写」替代逐项验收。
- **反目标**：为了让数字好看而删掉仍能捕获真实回归的测试；为了「减半」而把规则复制到新模块。

## 选型（本轮要做的）

三条已评估路径（第五十九轮头脑风暴）：

- **A. 只修算法热点。** 风险最低，大台账立刻 10–25×，但 `cli.ts` 仍 8.8k 行、重复规则与 `WeakMap` 分裂原样保留；「减半」无望。→ 作为 B 的第一个切片吸收，不单独成轮。
- **B. 文档索引 + 单趟派生（本轮）。** 一次 parse 为生命周期，建唯一索引，收编现有 `WeakMap`，读命令消费它。二次项结构性消失。
- **C. 分层（#288）（本轮）。** 命令适配器 / 用例 / 领域 / 渲染，`cli.ts` 目标 ≤3,000 行（方向，非硬门槛）。B 的索引正是 C 的适配器要调用的用例 API，因此 B 先行、C 承接。

**本轮选 B + C。** D（分段存储 / `.idx`）维持否决。

## 切片与验收

每个切片独立验收、独立提交。任何一项差分不等价即停在该切片，不合并。

### S0. 增长门禁（先做，无源码改动）

两个门禁，覆盖「进程内斜率」与「真实 bin 墙钟」两个层次。

**A. `tests/growth.test.ts`（进程内，CPU 时间）。** 生成 1k / 2k / 4k / 8k 四档规范台账，每档取五次最小值，对 `run(["check", …])` 的 CPU 毫秒做 log-log 最小二乘斜率。线性 ≈ 1.0，二次 ≈ 2.0；断言斜率 < 1.5。用斜率而不是两点比值：两点比值被单次抖动支配。实测：未改源码的 main 斜率 **2.14**（RED）；S1 后 **≈1.0**（GREEN）。注意 `checkLedger` 本身一直是线性的，二次项在 `cli.ts` 的 `compactionReport`；门禁必须走 `run()` 才看得到。

**B. `scripts/growth-gate.mjs`（真实 bin 墙钟）。** 生成 500 / 2k / 8.8k / 17.6k 四档，对 `check`、`list`、`close --dry-run`、`body --all-open --to-archive` 各取五轮中位墙钟，打印相邻比值与样本，出口码 0/1。它不以固定比值断真假（相邻档位是 4× / 4.4× / 2×，比值天然不同），只做两件事：(1) 大档绝对上限（宽松，≥ 参考值 2 倍）；(2) 与 S1 后的基线构建逐档对比，任一档回退 > 1.5× 即失败。**明确预期：S0 落地时 `check` 与 `body --all-open` 都会 FAIL（两者都走 `planAllOpenEvidence`）；`close --dry-run` 在噪声下可能 FAIL。** 设计原文「只有 check 应失败」的说法是错的，已按审阅修正。

两个门禁都打印 `{ node, platform, sizes, rounds, samples }`；`growth-gate.mjs` 的参数优先读 argv，其次环境变量。它们的绝对数字只在本机有意义，判断一律用斜率/比值。

### S1. 文档索引消除二次项（B 第一刀）

新增 `src/document-index.ts`（**全部 `@internal`**，不进 `.d.ts`）。**每个索引键在它实际读取的数组上**（审阅 Important 4）：

| 索引 | 键 | 作用 | 被替换的调用点 |
|---|---|---|---|
| `rowCovering(ledger.rows.open, id)` | `rows.open` 数组 | **仅开放表**；精确 id 表 + 按 suffix 分组的范围二分 | `compaction.openBody` 的 `rows.open.find` |
| `bodyBlocksFor(ledger, id)` | `sections` 数组（与 `bodyBlockCache` 同生命周期） | `idText` → `BodyBlock[]` | `compaction.openBody` 的 `filter`、`roundBlocks` 的 `filter` |
| `bodyIdsOf(ledger)` | 同上 | 同一份 Map，供「有正文吗」判断 | `planAllOpenEvidence` 的 `bodies.some(...)` |

**不要复用 `indexRows`**（审阅 BLOCKER 3）：`indexRows`/`findRow` 跨开放+关闭两表，且有「范围行遮蔽精确行、按 `.order` 取先者」的规则；`openBody` 只在开放表里取**第一个**匹配。两者对「只在关闭表出现的 id」给出不同结果，复用会把 `"#id is not an open issue"` 变成正文条数拒绝。`rowCovering` 因此**只接收开放行数组**，并与原来的 `find` 逐条等价：精确 id 取数组序第一个；范围行取 `start <= n <= end` 的第一个；两者都可能命中时取数组序更早的。范围互相重叠时（无法用有序二分还原数组序）**整表回退逐行 `find`**，返回值形状相同，调用方无感。

必须保住的语义（逐条有测试）：

1. **只查开放表**；`"#id is not an open issue"`、`"shares open row"`、`"has no body"`、`"has N bodies"` 四条文案逐字不变（`drop.ts` 的 `"has no body block"` 也不变——它用 `bodyBlocksFor(id)[0]` 的**首个**匹配语义，不用 0/多判定）。
2. **重复正文**：`bodyBlocksFor` 返回全部，按文档序；`openBody` 继续用长度判定，`drop.ts` 继续用首个。
3. **视图共享**：`checkParsedLedger` 的 `{ ...parsed }` 共享 `sections`，索引命中；`sections` 被替换即重建。行索引键在 `rows.open` 数组上，同理。
4. **不做 `roundBlocks` 记忆化**（审阅 Important 5）：它是本轮最大的新缓存风险（依赖 `lines` 与 `sections` 两个数组），实测收益为 0（见「实测」），因此**不引入**。S1 只加两张表。

改动点：`compaction.openBody`（row + body）、`compaction.roundBlocks`（body）、`evidence-workflow.planAllOpenEvidence`（`bodyIds.has`）。`bodyBlocks()` 的 `.slice()` 保留。

**未覆盖的第四条二次路径**（审阅 Important 7）：`planAllOpenEvidence` 对**合并行**（`row.ids.length > 1`）会 `bodies.filter(...).some(roundBlocks)`，规范夹具全是单 id 行，因此休眠。本轮用一个显式测试钉住「单 id 行路径不进入该分支」，并在交接里把它列为已知未索引项；若将来合并行成为常见形态，按 `row.span → bodies` 再索引。

#### S1 实测（macOS arm64 / Node 24.22.3，五轮中位）

| 命令 / N | 基线 | S1 | 倍率 |
|---|---|---|---|
| `check` / 8,800 | 3,628 ms | **609 ms** | 6.0× |
| `check` / 17,600 | 15,232 ms | **1,142 ms** | 13.3× |
| `check` / 35,200 | 76,046 ms | **2,106 ms** | 36× |
| `body --all-open` / 17,600 | 13,481 ms（门禁） | 1,319 ms（门禁） | ~10× |
| 进程内 CPU 斜率 1k→8k | 2.14 | ≈1.0 | — |

差分：`refactor-probe parity` 254 项逐字相同；`declarations` 15 份逐字一致；全量 **3,071 通过 / 0 失败**（249 文件）。

### S2. 身份键与正文查找收敛（去重，不改行为）

- `issue-id.ts` 新增 `@internal bodyKey(span)`（`idText` 的别名语义：`${start}${suffix}`）与 `@internal spanKey` 若需要；替换运行时代码里 25 处手写模板串。
- `document-index.ts` 新增 `@internal bodyBlocksFor(ledger, id)`；替换 23 处 `bodyBlocks(x).find/filter(key ===)` 中**语义等价**的那些。**不等价的保留**（例如需要「全部正文」或参与 `structuralView` 派生的），逐处判断并在提交信息里列出。
- 注意 `issue-id.ts` 在包根声明闭包内：新增导出必须 `@internal`，否则 `declarations` 门禁失败（第五十八轮踩过 3 次）。

验收：定向 + 全量测试；`declarations` 探针 15 份逐字一致；行数净减如实报告（预期 -80 ~ -150 行，不声称「减半」）。

### S3. CLI 分层第一刀：共享类型下沉 + 读命令出走（C 上半）

审阅给出的三个硬阻塞（BLOCKER 8/9）必须先解，否则「搬出去但不 import cli」无法成立：

1. **共享类型模块 `src/cli-types.ts`**（`@internal` 全文）：`OPTIONS`、`Values = ReturnType<typeof parseArgs<{options: typeof OPTIONS}>>["values"]`、`BinResult`、`CliResult`、`WriteMeta`、`ApplyMode`、`RetryMeta/ResultMeta`、`RunContext` 依赖的最小类型。`cli.ts` 改为从它 import 并**再导出**（保持 `cli.d.ts` 文本不变）。
2. **命令表模块 `src/command-table.ts`**：`COMMANDS`、`OPTION_HELP`、`COMMAND_OPTION_HELP`、`HELP`、`commandHelp`。读命令与 `run` 的拒绝逻辑都从它取；`cli.ts` 再导出 `COMMANDS`。
3. 新模块 `src/commands/read.ts` 承载 `cmdCheck/cmdFind/cmdList/cmdCounts/cmdShow/cmdRead`。

**共享 helper 的完整闭包**（审阅 Important 10），先测量再搬：

`loadFile`、`unusableLedger`、`formatDiagnostics`、`trimBlank`、`archiveForCheck`、`ledgerFilePath`、`acceptsJson`、`unreadableHolding`（9 处）、`unreadableNote`、`structureNote`、`criteriaCutNote`、`diagnosticJson`、`diagnosticsField`、`citedRowsField`、`statusCategory`（7 处）、`isExpunged`（5 处）、`expungedRefusal`（4 处）、`suggestLabel`（5 处）、`parseOccurrence`（7 处）、`bodyContentEnd`（2 处）、`archiveBodyAdvice`/`writeBlockReason`（读写共用）、`compactionReport` + `archiveWriteBlocked`（经 `probeArchive`/`reliedPointers` 与写命令共用，审阅 Important 11）。

搬动规则：只搬**读命令专用**的；被写命令复用的放进 `src/cli-shared.ts` 并从 `cli.ts` 再导出。`compactionReport`/`archiveWriteBlocked` 放 `src/cli-shared.ts`（`cmdCheck` 与 `close` 提示都要）。任何 helper 一旦被两个以上模块用，就下沉，不复制。

约束：

- `cli.ts` 的导出集合不变（`run`、`runForBin`、`COMMANDS` 及现有 19 个 `export`），用再导出维持；`cli.d.ts` 逐字由 `declarations` 门禁验证。
- 搬动只移动代码，不改任何分支、文案、顺序。
- 新增 `tests/layering.test.ts`：`src/commands/*`、`src/cli-shared.ts`、`src/cli-types.ts`、`src/command-table.ts` 不得 import `cli.js`；`src/commands/*` 不得 import 写 API（`writeFileSync`、带写标志的 `openSync`、`sidecar-write.js`）；`cli.ts` 行数棘轮（只降不升）。

进度预期：实测 `cmdCheck` + `compactionReport` 子树约 400 行，六个读命令 1184–2015 区间约 830 行，加上搬出的 helper 约 300 行；`cli.ts` 预期 8,858 → 约 7,300。**不承诺 3,000**，如实报告每刀支出。

### S4. CLI 分层第二刀：写命令中的 `body` 归档子树（C 下半，视时间）

`cmdBodyArchive`（子命令 `--to-archive`/`--from-archive`）与 `cmdBodyFromManifest` 合计约 900 行且自成体系，是第三刀的首选。若本轮时间不足，**停在 S3 并如实记录**，不半途搬一半。

### S5. 测试归并第一批（#295，视时间）

16 处同形的临时台账 `fixture` 小函数合并为 `src/test-fixtures.ts` 的共享生成器（保留各测试自己的路径/环境隔离）；退役时**每一条**都要映射到一条具名契约并做反向验证。计量：测试文件数、用例数、行数净变化。不与源码切片混提。

## 声明与差分门禁（每切片必跑）

```bash
npm run typecheck
TZ=UTC npm test
node scripts/refactor-probe.mjs .superpowers/sdd/round58-baseline/build .dist-<slice> parity
node scripts/refactor-probe.mjs .superpowers/sdd/round58-baseline/build .dist-<slice> declarations
node scripts/work-count.mjs .dist-<slice> <fixture> -- check ledger.md --json
# 三份真实台账只读 check --json，逐字对比 + SHA 前后不变
```

## 风险与回退

- **S1 索引与 `findRow` 语义分叉** → 直接复用 `indexRows` 判定；新增「范围行遮蔽精确行」的专项用例（构造 `5–7` 行在 `6` 行之前），断言 `show`/`list`/`close` 与基线一致。
- **S3 搬动引入行为漂移** → 只移动不改写；每搬一个命令立即跑该命令的差分，不批量搬完再测。
- **声明泄漏** → 任何新 helper 先标 `@internal`，跑 `declarations`；失败即回退为模块私有。
- **测试归并掩盖覆盖** → 退役用例必须附替代断言与反向验证；拿不出就保留。
- **性能数字被噪声误导** → 只报同一夹具上的交替五轮中位数与比值；不报单次绝对值，不跨机器比较。

## 时间盒与交付

按 S0 → S1 → S2 → S3 →（S4 → S5）顺序。每切片完成即提交并更新交接；若 S0 的 RED 或 S1 的差分未达，停在该处并在交接中写明缺口与复跑命令，不合并半成品。

## 实施结果（2026-12-07，第五十九轮）

独立审阅的 14 条 finding 全部处置：3 条 BLOCKER（S0 门禁标定、S0 的 RED 预期描述、S1 不应复用 `indexRows`）已在设计里改正；3 条 S3 BLOCKER（`Values`/`OPTIONS`/`BinResult` 的私有类型、读命令 import `COMMANDS`、helper 闭包）改为「叶子先行 + 共享层先行」的实施顺序；其余 IMPORTANT/MINOR 逐条并入（行索引键在 `rows.open`、`roundBlocks` 不做记忆化、`drop.ts` 保留首个匹配、合并行分支单列并加测试、绝对上限放到 ≥2× 参考值、growth-gate 参数从 argv 读）。

| 切片 | 结果 |
|---|---|
| S0 增长门禁 | `tests/growth.test.ts`（1k/2k/4k/8k，log-log 斜率 < 1.5）：未改源码时实测 **2.14 失败**（RED 取证）；S1 后通过，单跑 5/5 稳定。`scripts/growth-gate.mjs`：真实 bin 四档 + `--baseline` 逐档比较（> 1.5× 回退即失败），final vs baseline 四命令 PASS。 |
| S1 文档索引 | `src/document-index.ts`（137 行，全 `@internal`）。`check` 8.8k 3,378 → ~600 ms、17.6k 13,550 → ~1,100 ms、35.2k 77,036 → ~2,150 ms；`body --all-open` 8.8k 3,467 → 630 ms。1,000 行 run 的 CPU 斜率 2.14 → ≈1.0。 |
| S2 去重 | 24 处身份键模板与 22 处正文线性查找改走 `idText` / `bodyBlocksFor` / `bodyIdsOf`；逐处保原语义，文案与顺序不变。 |
| S3 CLI 分层 | 按「叶子先行」落地 `cli-help.ts`(327)、`cli-format.ts`(117)、`cli-result.ts`(104)、`marker-guard.ts`(185)，`cli.ts` 8,858 → 8,245。`tests/layering.test.ts` 钉住叶子性与行数棘轮。**事务引擎与尝试上下文未搬**：闭包带回 `run`/`nextCommandFor`/`openFailure`，需先抽 `cli-shared.ts`，见交接。 |
| S5 测试减重 | 13 个测试的同形三行 fixture 合成 `src/test-fixture.ts`；保留各自目录隔离与计数器。未退役任何 `round*` 用例。 |

验收：typecheck 通过；全量 3,077 通过 / 0 失败（250 文件）；parity 254/254；declarations 15/15；三份真实台账 `check --json` 与基线逐字相同、SHA 不变；大归档 95.4 MB 命令耗时与基线一致。

**已知未索引项**：`planAllOpenEvidence` 对合并行（`row.ids.length > 1`）仍有 O(bodies) 扫描；规范台账全是单 id 行，休眠，已加测试钉住单 id 行不进入该分支。

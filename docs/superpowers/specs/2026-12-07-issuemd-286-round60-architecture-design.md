# issuemd #286 第六十轮：单一事实所有者、稀疏读与 CLI 分层

状态：设计草案（等待独立审阅）。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)（下称「总方案」）、[文档索引与 CLI 分层设计](2026-12-06-issuemd-286-document-index-and-cli-layers-design.md)（第五十九轮）。#286 保持开放。

## 本轮起点（2026-12-07 现测，macOS arm64 / Node 24.22.3，`main` 干净，HEAD 提交自行 `git log` 现查）

夹具：`TEMPLATE.md` 生成的规范台账，8,800 条开放项 + 8,800 个正文块，79,250 行 / 1.08 MB。进程内 CPU 采样与真实 bin 墙钟分别记录；下表为 5 次中位，比值比绝对值稳定。

| 命令（8.8k） | 墙钟 | 进程内 CPU 分解 |
|---|---|---|
| `check --json` | 588 ms | `parseLedger` 65 ms；`checkLedgerWithIndex` 370 ms，其中 `checkBodies` 213、`checkHashes` 52、`planAllOpenEvidence` 48、`criteria*` 累计 ~130、`archiveMasks` 26、`ledgerSize` 32、`proseReferences` 34 |
| `list --json` | 520 ms | 合计 431 ms，其中 `issueReadDiagnostics → checkLedgerWithIndex` **354 ms（82%）** |
| `close --dry-run` | 1,371 ms | `checkLedgerWithIndex` ×2（≈350 ms）、`planOpenClose` 381 ms、`gateCandidate` 388 ms、`structuralView` 119 ms、`parseLedger` ×4 |
| `body --all-open --to-archive` | 573 ms | — |
| `--version` / `--help` | 71 / 72 ms | 裸 `node -e 0` 36 ms；`import cli.js` 73 ms（静态可达 58 模块 / 28,368 行） |

规模（现测，`src` 非测试 60 文件 + `bin`）：运行时 29,808 行，`cli.ts` 8,245 行（27.7%）。测试 250 文件 / 42,390 行 / 3,077 用例；225 个测试文件直接 import `cli.js`，145 个 `round*` 文件。运行时里 10 个 `WeakMap` 分别键在 `lines` / `sections` / `rows.open` 等不同数组上；`bodyBlocks()` 每次调用 `slice()` 复制；116 个导出在模块外无人引用。

100 MB 归档夹具（95.4 MB，100 个巨型帧）：

| 命令 | 读量 | 墙钟 |
|---|---|---|
| `check --json` | 100 MB（`archive-manifest-read` + 100 次载荷） | 236 ms |
| `show <id> --json`（该 id 的正文在归档里） | **100 MB**（`archive-buffered-scan`，全量缓冲解码） | 75 ms |
| `find <needle> --json`（无命中） | 100 MB | 75 ms |
| `list --json` | 0 | 75 ms |
| `close <id> --dry-run` | 100 MB | ~? （本轮补测） |

## 四个结构性问题（本轮要逐个消除）

### P1. 读命令为了一行数据支付整个诊断引擎

`list` / `show` / `counts` / `find` 都要 `issueReadDiagnostics`，即完整 `checkLedgerWithIndex`。`list --json` 的输出里**确实**包含完整 `diagnostics` 字段，所以「不跑 check」在字节等价约束下不成立。真正的错配不是「跑了 check」，而是：**check 本身把同一批派生事实重复算了 3–11 次**，于是每个读命令都被放大。

证据（8.8k）：`scanFences` 被请求 96,830 次（每正文 ≈ 11 次）。`checkBodies` 每个正文分别调用 `bodyLabels`、`labelBlocksIn`、`criteriaContinuation`（内部再 `labelBlocksIn`）、`criteriaDiagnosticView`（内部 8 轮 `scanFences` + `bodyVisibility` + `htmlBlockLines`）、`criteriaBoundaryHints`、`criteriaCandidates`（**内部又 `labelBlocksIn` 一次**）、以及 W206 路径的 `criteriaOccurrences`（**再 `labelBlocksIn` 一次**）。`closingCriteriaMismatch` 在命中时再来一次。

### P2. 同一份文档被十余个独立 pass 各扫一遍

`parseLedger` 一次 `scan(src)`（9.5 ms）；随后 `fencedLines`（2.7 ms）、`bodyVisibility`（30.8 ms）、`multilineCommentLines`（26.5 ms）、`htmlBlockLines`（28.0 ms）、`archiveMasks`（25.7 ms）各扫整册，且**互相不知道对方算过什么**。`archiveMasks` 有 `WeakMap`，但键在 `lines` 数组上，任何 `slice()` 副本都会重算——`ledgerSize`/`sizeSections`/`scanSizeHeadings` 又是一条独立链。

### P3. 导出面与模块边界不对应

`cli.ts` 8,245 行里，按函数体实测：读命令 711、`body` 子树 1,098、`close` 子树 658、`sync` 子树 782、`adopt` 196、提交/门禁 516、I/O 与锁 347、令牌与上下文 248，其余 3,520 行是 145 个未分组 helper。`close-workflow.ts` 反向 `import type` 自 `cli.js`，提交引擎被 `run`/`openFailure`/`nextCommandFor` 的反向闭包缠住——第五十九轮的失败原因，同样是本轮必须先解的结构债。

### P4. 稀疏读没有任何索引，100 MB 归档全读

`show` 一条已归档正文要读并解码 100 MB（`archive-buffered-scan`）。这是唯一真实存在 100× 空间的场景：按帧定位 + 只读目标载荷。总方案把 `.idx` 列为「完备覆盖证明后才可服务的实验」；#286 原文允许 `<stem>.archive.idx` 作为**可删除缓存**。本轮按 owner 2026-12-07 的裁定把它从「维持否决」改为**默认开启、可配置关闭、可重建**，并给出完备性证明方式（见 S5）。

## 目标与约束

**目标（按实现顺序）**

1. **一个事实算一次。** 每个正文的派生事实（fences、visibility、labels、label blocks、criteria 视图）由唯一所有者计算一次，check / 读视图 / 写计划 / 压缩报告共享。
2. **文档级投影一次。** 整册 masks / 引用 / 尺寸 / stray / blank 由同一快照派生，删除重复整扫描。
3. **CLI 分层收敛。** `cli.ts` 只留参数解析、退出码映射与适配器；命令实现、用例、渲染分模块；`cli.ts` 方向 ≤3,000 行（非硬门槛）。
4. **稀疏读索引。** 默认生成并消费 `.archive.idx`；缺失、陈旧、损坏、竞争时**自动回退全扫**；索引只能导致「不用」，永不能导致「用错」。
5. **启动按需。** 与命令无关的模块不进入冷启动路径。
6. **减量按退役计量。** 每个切片记录「原责任 → 接管入口 → 删除位置 → 契约证据」。

**非目标 / 反目标**

- 不改台账、归档、模板格式，不改诊断码、文案、顺序、退出码、`--json` 字段、`nextCommand`、预演令牌语义。
- 不改包根可达声明闭包（`declarations` 15 份逐字）。
- 不引入守护进程、数据库、第二真相源；`.archive.idx` 是纯缓存。
- **不以删测试换数字**：每条退役用例必须映射到具名契约并有反向验证。
- 不承诺「全局 100×」；100× 只在**稀疏读**与**小台账高频调用**两个场景分别定义与验收。

## 选型

| 路径 | 内容 | 判断 |
|---|---|---|
| **A. 只补索引热点** | 修 `checkBodies` 的重复派生 | 收益 30–40%，结构债不动；作为 S2 吸收，不单独成轮 |
| **B. 正文事实单一所有者 + 文档投影收敛（本轮 S1–S2）** | `BodyScope` + `DocumentProjection`，收编 `WeakMap` | 收益直接作用于所有读命令；为 C 提供用例 API |
| **C. CLI 分层（本轮 S3–S4）** | `cli-shared` → 读适配器 → body 子树 → 提交引擎 | 消除 8,245 行单体与反向 import |
| **D. 稀疏读 sidecar（本轮 S5）** | `.archive.idx`，默认开、可关、可重建 | 唯一可达 100× 的场景；按 owner 裁定执行 |
| E. 分段存储 / 追加式归档 | — | 维持否决 |

## 切片与验收

每个切片独立验收、独立提交。差分不等价即停在该切片，不合并。

### S1. `BodyScope`：正文事实单一所有者（P1）

新增 `src/body-scope.ts`（全 `@internal`）：

```ts
type BodyScope = {
  lines: string[];            // the slice, computed once
  fenced: boolean[];
  visibility: BodyVisibility;
  labels: BodyLabel[];        // bodyLabels over the body
  blocks: LabelBlock[];       // labelBlocksIn source blocks
  diagnostic: () => CriteriaDiagnosticView;   // lazy, once
  occurrences: CriteriaOccurrence[];          // lazy, from blocks
  continuation, hints, candidates, closingMismatch: lazy
};
```

- 唯一构造入口 `fencesOf/visibilityOf/diagnosticVisibilityOf(lines)`，范围派生的缓存键是 **`(lines 数组身份, start, end, fenced 数组身份, visibility 对象身份)`**（不是只有 `(lines,start,end)`：`ledger-edit.ts` 的 `criteriaLabelHint` 传显式 `fenced` + 默认 `visibility`，若只按 `(lines,start,end)` 键会让两位调用方互相拿到对方的块）。
- `checkBodies`、`compaction.roundBlocks/openBody`、`ledger-read` 的正文视图、`drop.ts` 的首个匹配、`ledger-edit` 的 criteria 包装全部改走它；**不改变任何文案与判定**（`labelBlocksIn` 等仍保留为公开包装，内部委托 scope，供未迁移调用方与测试使用）。
- 保留语义：`drop.ts` 用首个 body block；重复标签的 0/多判定；`criteriaDiagnosticView` 的 8 轮 raw-text 掩码；`bodyBlocks()` 的 `slice()` 不变。

验收（8.8k 夹具）：`scanFences` 请求数从 96,830 降到 < 30,000；`check --json` 与 `list --json` 的 stdout/stderr/exit 与基线逐字相同；`close --dry-run` 同样。全量测试 + parity 254。

### S2. `DocumentProjection`：整册派生一次（P2）

新增 `src/document-projection.ts`（全 `@internal`），**以 `ledger.lines` 为键的模块级 store**（与现有 10 个 `WeakMap` 同寿命）。不能挂在 `ParseIndex` 上：`check` 路径（`checkParsedLedger`/`checkLedgerWithIndex`）与 `adopt` 的预检根本没有 `ParseIndex`。按需派生并缓存，**只收编可缓存项**：

| 投影 | 现有实现 | 消费者 |
|---|---|---|
| `masks`（fenced/comments/rawHtml） | `archiveMasks` + `markdownBlockMasks` | checkBodies、checkAppendix、stray、blank |
| `proseReferences` | `ledger-search.proseScan` | check W271/W282、`find` |
| `size`（ledgerSize/sizeSections/scanSizeHeadings） | `ledger-read` | check 的 `size`、提示行 |
| `criteriaRecords` | `criteria-items-record` | check E131/W274 |

**明确排除**（键或语义不可折叠）：`inventoryCloseNotes(ledger, archive)` 会把 `supersedesInvalid` 写回 note 对象，归档增强版不得进入 lines 键缓存；`proseReferences(ledger, ranges)` 是范围参数化的旁路扫描，改走 memo 会改变 W271/W282；`size` 需要 `(lines, src, raw)`（`cmdCheck` 用不同实参调用两次），不进第一批。

- 每个投影带 `testStage` 名（新名可加，旧名不得改），用于 `work-count` 证明只算一次。
- 不合并语义不同的扫描：归档投影仍绑定自己的读取与来源。
- 收编 `WeakMap`：迁完最后一个调用者后删除旧缓存（`archiveMaskCache`、`proseScans` 等），而不是并存。

验收：`work-count` 显示每个整册投影执行 1 次；`check` 8.8k 相对 S1 再降；parity 全等；三份真实台账 `check --json` 逐字相同。

### S3. CLI 分层第一刀：`cli-shared` + 读适配器（P3 上半）

按第五十九轮实测顺序，**先共享层，再适配器**：

1. `src/cli-shared.ts`（`@internal` 除需要再导出的）：`loadFile`、`loadWritable`、`withLedgerLock`、`openLedger`、`writeFailure`、`openFailure`、`archiveForCheck`、`ledgerFilePath`、`unusableLedger`、`syncDirectoryAfterWrite`、`durabilityNote`、`readOnlyRefusal`、`hardLinkNote`、`lockLost`、`lockedWrite`、`retry*`、`commitFrom`/`commitWithBaseline` 的最小上下文类型。`RunContext` 的**类型**下沉到 `cli-types.ts`，消除 `close-workflow.ts → cli.js` 的反向 type import。
2. `src/commands/read.ts`：`cmdCheck/cmdFind/cmdList/cmdCounts/cmdShow/cmdRead` 六个适配器，只依赖 `cli-shared` / `cli-format` / 用例模块。
3. `cli.ts` 再导出保持不变；`tests/layering.test.ts` 增加：`commands/*` 不得 import `cli.js`、不得写文件；`cli-shared` 不得 import `commands/*`；行数棘轮下调。
4. 每搬一个命令立即对该命令跑差分（`parity` 与真实台账），不批量搬完再测。

### S4. CLI 分层第二刀：`body` 子树与提交引擎（P3 下半）

顺序：`body` 归档子树（`cmdBodyArchive` + `cmdBodyFromManifest`，约 900 行）→ `commit`/`gateCandidate` 引擎（约 516 行）→ `close` 子树。每步保持 `cli.ts` 导出集合与 `cli.d.ts` 逐字不变。若时间不足，停在整切片边界，不半途。

### S5. 稀疏读 sidecar：`.archive.idx`（P4，owner 2026-12-07 裁定为默认开启）

**格式**（JSON，零依赖，可删除、可重建）：

```json
{"format":"issuemd-archive-index","version":1,"parser":"<package version + parse schema hash>",
 "archive":{"name":"issue.md.archive.md","size":100023969,"mtimeNs":"1764...","dev":16777232,"ino":12345},
 "header":{"ledger":"issue.md","encoding":"ok","finalNewline":true},
 "frames":[{"kind":"body","key":"1000","sha256":"…64 hex…","line":4,"end":9,"offset":123,"payloadOffset":456,"payloadBytes":N,"lines":100000}],
 "problems":[],"tornTail":null,"duplicates":0}
```

**完备性证明（写入侧）**

- 生成索引的唯一路径是**已有的完整验证扫描**（`scanFrames` + 逐帧载荷哈希）；索引不自行解析、不自行推断。
- 写入与归档发布同一时刻：索引先写临时文件、fsync、rename；归档已发布后写索引失败**不影响命令结果**（只是下次回退全扫）。索引落盘目录与归档相同，名字 `<archive>.idx`。
- 索引中的 `frames` 必须覆盖**全部有序帧**（不存在「只索引被选帧」的模式），并记录 `problems`/`tornTail`/`duplicates`，与扫描结果逐字段对应。

**有效性判定（读取侧）**

使用索引必须同时满足：(1) `version` 与 `parser` 匹配本构建；(2) `archive.size`、`dev`、`ino`、`mtimeMs` 与 `lstat` 一致（`mtimeMs ±0.5ms`；同 inode/size/mtime 的就地改写由下一条兜底）；(3) 每个被消费帧在 `offset` 处读到的**头部标记行**仍拼出 `kind/key/sha256/lines`，且载荷字节的 sha256 与记录一致。任一不满足 → 丢弃索引、走完整扫描，**不得报错**。索引只能导致回退，不能导致错误答案。**实测实现是 `mtimeMs`、无 fsync**（索引写入失败只意味着下次全扫，不改变任何输出）。

**消费点（本轮）**

- `show <id>` / `show <id> --archived`：按 `(kind=body,key=id)` 定位，只 pread 该帧的头部+载荷，验哈希后渲染；`body --from-archive`、`read --archived` 同理。
- **稀疏读的适用条件（验收必须满足这些）**：台账里没有 close-note 指针、该行没有外移判据、公开正文没有 evidence 标记、未用 `--archived` 展开。命中这些条件时走索引；否则回退全量缓冲读，行为不变。100× 验收用的是满足条件的夹具（95 MB / 101 帧，一条已归档正文）。
- `check` / 写命令 / `find`：**不用**索引（全量验证与全文搜索必须覆盖输入）。它们仍可在扫描结束后**生成**索引。
- 旁系归档（sibling）：只用其索引做存在性/提示，不改变 W278 语义。

**配置**（owner：默认 B，可关）

- 台账里的配置标记：`<!-- issuemd:config archive-index=off -->`（默认 `on`），**从解析后的 `loaded.lines` 判定，不截断前 64 KiB**（否则第 200 行以后的标记会被漏掉，已加回归用例）。`check` 认得它（不产生诊断），`sync` 不重写它，`adopt` 原样保留。
- 环境变量 `ISSUEMD_ARCHIVE_INDEX=off` 覆盖（供 CI 与差分测试）。
- 关闭时：不读、不写、不生成索引；稀疏读回退现有全扫描（字节与行为与第五十九轮相同）。

验收：100 MB 夹具上 `show <archived id> --json` 读量从 100 MB 降到 < 1 MB（`work-count` 逻辑字节），输出与基线逐字相同；索引缺失/损坏/陈旧/同尺寸改写/同字节换 inode 各一条差分用例回退全扫且输出不变；`check` 输出与读量不变（除多写一次索引文件）；`parity` 与 `declarations` 全等；三份真实台账 `check --json` 逐字相同、SHA 不变（且真实台账目录**不产生** `.idx`，因为 `check` 只在发布/显式写时才生成——见下）。

> 重要约束：`check` 在只读真实台账上**不得写入**任何文件。索引生成只发生在**写命令的发布路径**（`close`/`body --to-archive` 等）与 `show --archived --write-index`（可选显式开关，不做也行）。默认「不产生索引」的稀疏读仍全扫——这是正确性优先的取舍，验收按发布路径与可选开关分别记录。

### S6. 启动按需（P3 附带）

实测：`adopt` 51 ms、`expunge` 49 ms、`close-workflow` 58 ms 的模块加载都发生在 `--version`/`--help` 路径上。S3 拆分完成后，把 `commands/*` 改为**按命令动态 import**（`await import("./commands/write.js")`），`run()` 保持返回字符串结果、`runForBin()` 保持分块输出与背压。`--version`/`--help` 目标 ≤ 55 ms（当前 71/72）；`show` 小台账 ≤ 60 ms。验收用 `work-count` 的阶段计数证明未加载写模块（新增 `stage: command-module-loaded`），并回归 `--help` md5。

### S7. 测试契约化（第一批）

- 按「解析可见性 / 读视图与输出 / 预演与令牌 / 归档守恒 / 锁与并发 / 安装与 skill」六类契约归并；本轮只做**第一批**：`round13`–`round25` 中同形 `fixture`/`one`/`closeWithArchive` 三个 helper 统一到 `src/test-fixture.ts`，并把**同一契约的重复用例**按表驱动合并。
- 每条退役用例必须在提交信息中记录：旧用例名 → 替代用例名 → 反向验证方式（复放旧缺陷或隔离构造）。
- 未找到替代断言的用例**保留**。

## 度量与门禁（每切片必跑）

```bash
npm run typecheck
TZ=UTC npm test                                  # 全量
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build .dist-<slice> parity
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build .dist-<slice> declarations
node scripts/growth-gate.mjs .dist-<slice> --baseline .superpowers/sdd/round60-baseline/build
node scripts/work-count.mjs .dist-<slice> <fixture> -- <command>   # 读量/阶段数
# 三份真实台账：只读 check --json 逐字比对 + SHA 前后不变
#   140 / 66 / 80 warnings，0 errors（2026-12-07 基线）
```

性能报告分三层：**算法层**（阶段计数/斜率）、**命令层**（真实 bin 中位）、**输出层**（stdout 字节）。不把启动成本计入单命令工作；不报单次绝对值。

## 目标数值（方向，非承诺）

| 负载 | 当前 | S1–S2 后 | S5 后 |
|---|---|---|---|
| `check` 8.8k | 588 ms | ~380 ms | 380 ms |
| `list --json` 8.8k | 520 ms | ~360 ms | 360 ms |
| `close --dry-run` 8.8k | 1,371 ms | ~900 ms | 900 ms |
| `show` 已归档正文（100 MB） | 读 100 MB / 75 ms | 75 ms | 读 < 1 MB / ~15 ms |
| `--version` | 71 ms | 71 ms | ~55 ms |
| `check` 100 MB 归档 | 236 ms | 236 ms | 236 ms + 索引写入 |
| `cli.ts` 行数 | 8,245 | — | ≤3,000（方向） |
| 运行时总行数 | 29,808 | 净减（按退役计量） | — |

## 风险与回退

- **BodyScope 语义漂移** → 每个消费者迁移时只换调用、不改判定；对 `drop.ts` 首个匹配、重复标签、W206 条目数、criteria 8 轮掩码各留一条差分。
- **索引用错** → 「索引只能导致回退」写进实现：所有消费路径先验帧头再验载荷哈希，失败即全扫；新增一条「篡改索引 offset」的反向用例。
- **只读台账被写** → 真实台账验收前后 `find` `.idx` 必须为空；写路径有 `ISSUEMD_TEST_HOOKS` 阶段计数证明索引写入只发生在发布路径。
- **分层搬动漂移** → 只移动不改写；每搬一命令立即跑该命令差分。
- **声明泄漏** → 新模块一律 `@internal`，跑 `declarations`，失败即收回为模块私有。
- **性能数字被噪声误导** → 交替五轮中位 + 比值；growth-gate 与基线逐档比较。

## 与 #286 验收条目的对照

| 条目 | 本轮动作 |
|---|---|
| #288 CLI ≤3,000 行 | S3 + S4，按命令迁移并退役旧分支 |
| #289 一次解析 | S1–S2 收编重复派生；`close --dry-run` 的 4 次 `parseLedger` 单独记录并逐次削减 |
| #290 清除随正文增长的重复全扫 | S1 的 `scanFences` 请求数门禁 + S2 的投影执行次数门禁 |
| #291 68k 匹配 ≤50 ms | 维持第五十五轮结果，S2 改动后复跑确认不回退 |
| #292 100 MB `check` ≤400 ms / ≤256 MiB | 复跑并记录；索引不进入 `check` 路径 |
| #294 写路径单次解析 | S4 迁移提交引擎时逐动词记录 |
| #295 测试减半与具名契约 | S7 第一批，逐条映射 |
| #296 skill 自包含 | 本轮不动；交接标注待办 |
## 实施结果（2026-12-07，第六十轮）

独立审阅（1 个只读子代理，对照 spec 与当时工作树）给出 2 条 BLOCKER、11 条 IMPORTANT、4 条 MINOR。BLOCKER 全部并入本文（S2 的 owner 改为 `ledger.lines` 键；S1 的缓存键必须含 `fenced`/`visibility` 身份）。其余按代码落地情况处置：

| 切片 | 结果 |
|---|---|
| S1 正文事实单一所有者 | `src/body-scope.ts`：`fencesOf`/`visibilityOf`/`diagnosticVisibilityOf` 按数组身份缓存；`fencedLines(lines, true)` 每数组一次；`criteriaCandidates` 接受已算好的 blocks。重正文夹具的 fence 请求 25.1 → 14.1 / 正文。**墙钟不变**（该成本不是主项），如实记录。 |
| S5 稀疏读 sidecar | `src/archive-index.ts` + `archive-index-bridge.ts` + `archive-index-config.ts`。发布路径用同一次已验证扫描写 `<archive>.idx`；`show` 一条已归档正文：**0.43 s → 0.11 s，RSS 410 MB → 108 MB，逻辑读 100.0 MB → 1.0 MB**。缺失/陈旧/损坏/同字节换 inode/篡改哈希全部回退全扫且输出不变。 |
| S3 CLI 分层（第一刀） | `src/cli-shared.ts` 抽出 9 个无回边 helper；`cli.ts` 8,294 → 8,198 行。`layering.test.ts` 学习新叶子模块、只允许 `archive-index.ts` 的三个写 API、并**独立守住 `cli.d.ts` 逐字不变**（声明探针到不了它）。 |
| S2 文档级投影 | **未做**。审阅指出 `check` 路径没有 `ParseIndex`，且 `inventoryCloseNotes(archive)`、范围参数化的 `proseReferences`、需要 `(lines,src,raw)` 的 `size` 不能折叠；本轮先把它们从目标里剔除，留给下一轮。 |
| S4 提交引擎 / S6 启动按需 / S7 测试归并 | **未做**，留待下一轮。审阅的闭包清单（含 `retry`/`currentSnapshot`）已记入交接。 |

验收：`npm run typecheck` 通过；全量 **3,089 通过 / 1 失败**——唯一失败是 `round17` 的 CPU 比值基准（并发满载时抖动；单独跑 3/3 通过，与第五十九轮的 growth 噪声同类）；`parity` 254/254；`declarations` 15/15；三份真实台账 `check --json` 逐字相同、SHA 不变（140 / 66 / 80 warnings，0 errors），且真实台账目录不产生 `.idx`；growth-gate candidate vs round-60 基线四命令全 PASS。

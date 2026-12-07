# Round 62 — LedgerFacts and a read-command module: design

状态：草案，等待独立审阅。

承接[第六十一轮设计](2026-12-07-issuemd-286-round61-reads-must-not-write-design.md)「整体路线」的 S62：`LedgerFacts` 收编整册投影与模块级 `WeakMap`，`cli.ts` 拆出 `commands/read.ts`。本轮同时交付 S63（写路径 `EditPlan` 统一）铺路所需的共享层，因为读命令与写命令解析读闭包后仍有 55 个共享入口——先把这批入口搬到叶子/共享模块，S63 才不用重复搬。

## 本轮定位（测量先行）

本轮开始前在 `main` 现测（本机 macOS arm64 / Node 24.22.3）：

| 指标 | 值 |
|---|---|
| 运行时源码 | 66 文件 / 30,667 行（非测试） |
| 测试 | 255 文件 / 42,867 行 / 2,670 用例；`round*` 145 文件 / 26,476 行 / 1,503 用例（62%） |
| `src/cli.ts` | 8,228 行；顶层声明约 7,368 行 |
| `cli.ts` 读命令闭包（`check/find/list/show/counts/read/limits` + 读辅助） | 75 个声明 / 965 行 |
| `cli.ts` 写命令闭包 | 192 个声明 / 4,937 行 |
| 读、写共享的声明 | 55 个 / 736 行 |
| 模块级 `WeakMap` | 14 个，分布在 7 个模块 |
| `--version` wall | 约 70 ms（裸 node 约 30 ms） |

闭包用 TypeScript 类型检查器按符号引用计算（不是文本 grep），写入、读写的划分以 `COMMANDS` 的 `READ_COMMANDS`/`WRITE_COMMANDS` 为准。

## 四个结构缺陷（本轮要解决的，按收益排序）

1. **读命令静态依赖整个写引擎。** `cli.ts` 是唯一入口，`loadFile`/`readLedgerDocument`/`issueReadDiagnostics` 都在里面；任何读命令都加载写路径的全部模块（`adopt.ts`、`expunge.ts`、`compact-workflow.ts`）。`--version` 约 70 ms 里约 40 ms 是这类模块的编译与实例化。读命令拆出后，`commands/read.ts` 的静态闭包不得到达写模块。
2. **投影事实没有单一所有者。** 14 个模块级 `WeakMap` 键分裂（`lines`、`LedgerRow[]`、`Section[]`、`BodyBlock[]`），同一份台账的派生事实可能按不同键各算一遍；没有统一计数器证明“每个投影执行几次”。第六十一轮的 S61-3 已经把 fence 请求从 52,829 降到 44,029，但仍无“投影只算一次”的门禁。
3. **`check` 的 advice 仍依赖写路径的 `archiveBodyAdvice`。** 它为了给一条建议而构造候选、过闸门、探测归档；本轮把它降级为显式使用已解析源的决定，并把该决定所需的只读事实放进共享层（不改文案）。
4. **一次性迁移代码与无引用导出。** `adopt.ts` 1,477 行仍在运行时闭包；8 个值导出在全仓库（含测试与脚本）只出现一次，即无外部引用。

## 目标架构（本轮范围）

### 1. `LedgerFacts`（`src/ledger-facts.ts`，`@internal`）

**实现方式（独立审阅后修正）**：不把 14 个 `WeakMap` 物理搬进同一个模块——`ledger.ts` 必须 import `ledger-facts.ts` 来计数，而 `ledger-facts.ts` 若再 import `ledger.ts` 的 compute 函数就形成运行时环，`tests/runtime-dependencies.test.ts` 会拒绝。因此 `LedgerFacts` 是**注册表 + 计数器**，缓存仍留在各自的模块里：

```ts
export const PROJECTIONS = {
  blankRuns: "blank-lines.ts", fences: "body-scope.ts", diagnosticView: "body-scope.ts",
  closeNoteInventory: "close-notes.ts", rowIndex: "document-index.ts", bodyMap: "document-index.ts",
  proseScan: "ledger-search.ts", framePseudo: "ledger-search.ts", archiveMasks: "ledger.ts",
  archiveInventory: "ledger.ts", inPlace: "ledger.ts", bodyBlockList: "ledger.ts", fencedLines: "scan.ts",
} as const;
export type Projection = keyof typeof PROJECTIONS;
export function noteProjection(name: Projection): void;   // 只在 miss 分支调用
export function projectionStats(): Record<string, number>;
export function resetProjectionStats(): void;
```

- 13 个投影全部加计数（14 个 `WeakMap` 中，`close-notes.noteSources` 是 resolver 弱引用注册表，不是解析投影，不计）。每个缓存保留自己的键类型与生存期，逐个在 miss 分支插入 `noteProjection(...)`，**不改任何 compute 函数**。
- 计数只在 `ISSUEMD_TEST_HOOKS=1` 时开启；README 与 handoff 都记录这一点，门禁用 `ISSUEMD_TEST_HOOKS=1 bun test src/round45-parse-counts.test.ts` 的形式运行（`npm test` 不设置该变量，所以该用例在普通全量跑里自动跳过断言）。

实现要点：

- **不是**把 14 个 `WeakMap` 全塞进一个 Map：每个投影保留自己的键类型与生存期（`Lines` 数组身份、`rows` 数组身份等），`LedgerFacts` 只是持有它们的命名空间与计数器。这样可以逐个迁移消费者，不需要一次改完 14 个模块。
- 13 个投影全部纳入计数；`archiveInventory` 本身是纯函数（会写回 `supersedesInvalid` 的是 `close-notes` 的归档增强清点，它本来就不缓存），因此没有需要保留在原位的例外。
- 旧模块的同名导出保留为薄包装（`ledger.ts` 的 `archiveInventory` 等），内部改为 `ledgerFacts().xxx(...)`；这样 `declarations` 与现有调用点不动。反方向不允许：`ledger-facts.ts` 不得 import `cli.ts`。
- `stats()` 只在 `ISSUEMD_TEST_HOOKS=1` 时累加；新增门禁在测试构建上断言“一次 `check` 每个投影执行次数 = 1”（具体投影清单在 plan 中逐条钉住）。

### 2. `commands/read.ts`（`src/commands/read.ts`）

读命令从 `cli.ts` 搬出：`cmdCheck`、`cmdFind`、`cmdList`、`cmdCounts`、`cmdShow`、`cmdRead`、`readArchivedSection`，以及只被读命令使用的辅助（`loadFile`、`indexedReadSource`、`indexedBodyReader`、`noteSourceFor`、`archiveForCheck`、`archiveReadThrew`、`archiveMetaOf`、`compactionReport`、`compactWithBody`、`checkBodyAdvice`、`sentenceAnchorNote`、`writeLimitsMarker` 的读侧部分）。

搬动规则（独立审阅后按真实闭包修正）：

- 一个声明只有在**读写闭包的引用完全一致**时才搬；`cli.ts` 里对它的引用改为从新模块 import。搬迁**不改实现**，只改 import。
- 读、写共享的辅助搬到 `cli-shared.ts`：实际搬了 15 个辅助加 `OPTIONS`/`Values`（`Values` 是每个命令的 `values` 类型，读模块没有它无法签名）。`RunContext` **没有**搬：它引用 `cli.ts` 里的 `ApplyMode` 与 `ParsedIfUnchanged`，搬动会破坏叶子规则或改变 `cli.d.ts` 字节。
- `commands/read.ts` 的禁区是**写事务引擎**：`cli.ts`、`adopt.ts`、`expunge.ts`、`compact-workflow.ts`、`close-workflow.ts`、`reopen-workflow.ts`。`archive-edit-plans.ts` 与 `evidence-workflow.ts` **允许**：`check` 的 compaction 报告与归档可写性探测本就依赖它们（`reliedPointers`、`planAllOpenEvidence`），把它们算作写模块会把「读命令不加载提交引擎」这个目标偷换成「读命令不加载任何规划器」。
- `runCommand` 的分派表改为查表：六个读动词走 `commands/read.ts` 的 `readCommands`；`limits` 留在 `cli.ts`（它在 `WRITE_COMMANDS` 里，且带 `--id` 时是写）。
- 分块输出类型 `BinResult` 仍声明在 `cli.ts`（`cli.d.ts` 逐字门禁）；`commands/read.ts` 自带一份 `@internal` 的同形类型。

### 3. `check` 建议去写路径化

`compactionReport` 与 `archiveWriteBlocked` 现在是 `check` 读闭包里唯一的写侧依赖（它们调 `probeArchive`、`planAllOpenEvidence`）。本轮把“为什么归档写入被拒绝”的只读判定抽到 `archive-check-facts.ts` 的一个纯查询（复用 `probeArchive` 的 refusal 文案，不新建第二份判定），`check` 只消费该查询的结果。`archiveBodyAdvice` 的“是否值得建议”仍留在写路径，`check` 只传一个基线回调。

验收：三份真实台账 `check` 与 `check --json` 逐字相同，`check --archive-probe` 的 opens/fullReads 计数不变。

### 4. 死导出与一次性代码

- 删除 8 个全仓库无引用的值导出（`findLedgerTextOf`、`archiveBytesAfter`、`expungeRecords`、`ascendingRows`、`criteriaSupplementHint` 若确无引用、`indexNameFor`、`__testFenceLines`/`__resetTestFenceLines` 若不被测试用）。每个删除前再 grep 一次发射后的 JS。
- `adopt.ts` 不在本轮降级为脚本：它仍在 `WRITE_COMMANDS` 里，降级会改变公开 CLI 面。本轮只把它从**读命令**闭包里摘出去（这是拆分的自然结果），并在路线图里记录 S66 的降级条件。

## 非目标（本轮明确不做）

- 不重写写命令、不改 `EditPlan` 语义（S63 做）。
- 不改台账、归档、模板格式；不改任何文本/JSON 字节、诊断顺序、退出码。
- 不改 `check` 的全量验证语义；索引仍可回退。
- 不做按命令动态 import 的完整版（只在 `--version`/`--help` 与读命令这一条路径上做）。
- 不退役 `round*` 测试（S65 做）。

## 性能模型（诚实口径）

| 负载 | 本轮前 | 本轮目标 | 说明 |
|---|---|---|---|
| `--version` wall | ~70 ms | 不变（S64） | 读模块只占启动成本的一小部分；`cli.ts` 仍静态 import 写命令与其规划器，真正收益要等 S64 按命令动态加载 |
| 8.8k `check` | 44,029 fence 请求 | 不升高 | `LedgerFacts` 是结构收编，不宣称速度收益 |
| 真实 555 KB `check` | 0.41–0.42 s | 不升高 | 同上 |
| 100 MB 归档 `show --json` 逻辑读 | 1,798 B | 不变 | S61 已达成 |
| `cli.ts` | 8,228 行 | ≤6,000 行 | 读命令 965 行 + 共享 736 行搬出，加到 6,527 再减去重复代码净减；S63/S64 继续降 |

**不宣称 100×**：本轮是结构收益（模块边界、单一所有者、启动按需），不改变任何算法复杂度。100× 只在稀疏归档读与帧载荷比对两个场景定义，已在 S61 与 S61 之前的轮次交付。

## 代码与测试减量（本轮目标）

| 候选 | 依据 | 本轮处理 |
|---|---|---|
| 8 个无引用值导出 | 全仓库引用数 ≤1 | 删除 |
| 14 个 `WeakMap` | 键分裂 | 迁移可安全迁移的 12 个；2 个（`archiveInventory`、`inPlace` 若涉及写回）保留原实现经 `LedgerFacts` 暴露 |
| `cli.ts` 读命令 | 965 行 | 搬到 `commands/read.ts`；`cli.ts` 只留分派 |
| `cli.ts` 共享辅助 | 736 行 | 搬到 `cli-shared.ts` |
| `adopt.ts` | 1,477 行 | 只从读闭包摘除（不是删除，不冒充减量） |

**诚实估算**：本轮运行时行数净变化预计 −100 至 −300 行（搬动带来 import 净增，删除的只有死导出与重复实现）。真正“删一半”要靠 S65 测试归并（26.5k 行 `round*` → 按契约重组，目标 −50%）与 S66 一次性代码降级。

## 风险与回退

- **`LedgerFacts` 语义漂移** → 每个投影只换调用、不改判定；旧导出保留薄包装；在基线构建上先跑同一门禁（RED），迁移后 GREEN。
- **读命令闭包仍到达写模块** → 门禁用发射后的 JS 检查 `commands/read.js` 的静态 import 图，列出任何被到达的写模块即失败。
- **`--version` 变慢** → 动态 import 只在 `head == null` 或 `values.help` 时跳过；失败时回退静态 import（先测基线，再改）。
- **`cli.d.ts` 变化** → 新模块全部 `@internal`；公开导出仍从 `cli.ts` re-export；`layering.test.ts` 的 `cli.d.ts` 逐字门禁不变。
- **性能噪声** → 交替五轮中位 + 比值；`growth-gate` 与冻结基线逐档比较。

## 与 #286 验收条目的对照

| 条目 | 本轮动作 |
|---|---|
| #288 CLI ≤3,000 行 | 本轮降到 ≤5,500；S63/S64 继续 |
| #289 一次解析 | 不改；`LedgerFacts` 为“每个投影一次”提供门禁 |
| #290 单次扫描 | 不改 |
| #291 68k ≤50 ms | 复跑确认不回退 |
| #292 100 MB check ≤400 ms / RSS ≤256 MiB | 复跑记录 |
| #294 写路径单次解析 | S63 |
| #295 测试减半 | S65 |
| #296 skill 自包含 | 不动 |

## 实际结果（2026-12-07 收尾，HEAD 见 `git log`）

| 项 | 计划 | 实际 |
|---|---|---|
| `LedgerFacts` | 一个事实表收编 14 个 `WeakMap` | **注册表 + 计数器**（`PROJECTIONS`/`noteProjection`/`projectionStats`），缓存留在原模块，避免 `ledger.ts ⇄ ledger-facts.ts` 运行时环。13 个投影在 miss 分支计数 |
| 读命令拆分 | `cli.ts` ≤5,500 | `commands/read.ts` 979 行，`cli.ts` 8,228 → 7,125（分三笔：helpers 8,000、读动词 7,117、按需加载 7,125） |
| 共享层 | 55 个声明搬 `cli-shared.ts` | 搬了 15 个辅助 + `OPTIONS` + `Values`（`RunContext` 没有搬：它引用 `ApplyMode`/`ParsedIfUnchanged`，搬动会破坏叶子规则或 `cli.d.ts` 字节） |
| W201 建议去写路径 | 抽只读查询 | 改为**注入工厂**：`cmdCheck(..., advice)`，`ledger-read-use-cases` 不再知道 `checkBodyAdvice` |
| 死导出 | 删 8 个 | 删了 2 个（`expungeRecords`、`indexNameFor`）。`findLedgerTextOf`/`archiveBytesAfter`/`ascendingRows` 在包根声明闭包内，删除会改变 `.d.ts`，已恢复；`__testFenceLines`/`__resetTestFenceLines` 是测试钩子、`criteriaSupplementHint` 有内部调用，保留 |
| `--version` | ≤60 ms | **不变**（71 ms 中位数，与冻结基线 71.4 ms 相同）。读模块按需加载已见效（`--version`/`--help` 不再加载它，有门禁钉住），但主导成本是 `cli.ts` 静态依赖的领域模块，需 S64 的写路径拆分 |
| 写路径按需加载（S64） | 写动词搬出 + 动态 import | **未达成**：`cli.d.ts` 逐字门禁要求 `parseIfUnchanged`/`inputDigest`/`openFailure` 等公开签名留在 `cli.ts`，而它们经调用链可达整个写闭包（6,989 行）。可行方案是先给这三个函数在 `cli.ts` 留声明、实现搬走，再搬写动词；本轮时间不够，退回 S64 |

### S63 实测（close 的 parse 次数）

`close --dry-run`（有备份、note、keep-body、drop-body 四种形态）从 **4 次 parse 降到 2 次**（源 + 最终候选）。依据：note 候选的归档快照证明与 criteria-items 的 strip 证明只需结构信息，改用 `structuralView` 的同一字节；`src/structural-view.test.ts` 把「结构视图与完整 parse 对这些查询等价」钉成契约（合成夹具 + 4 个 fixtures + 两份真实台账）。`src/round51-close-counts.test.ts` 的断言同步收紧到 2。

### 与 r61 HEAD 的墙钟对比（同机交替 5 轮中位）

| 命令 | r61 HEAD | 本轮 | 比值 |
|---|---|---|---|
| `check` 真实台账 | 571 ms | 583 ms | 0.98× |
| `show 286 --json` | 214 ms | 221 ms | 0.97× |
| `list --json` | 216 ms | 210 ms | 1.03× |
| `close --dry-run` | 310 ms | 316 ms | 0.98× |
| `body --all-open --to-archive --dry-run` | 479 ms | 488 ms | 0.98× |

结论：结构收敛未带来墙钟收益，也没有回退（都在交替噪声内）。S63 的 parse 次数减半不影响墙钟，因为结构扫描与完整 parse 都在同一毫秒量级；它的价值是少一次完整语义构建、为后续 `EditPlan` 铺路。

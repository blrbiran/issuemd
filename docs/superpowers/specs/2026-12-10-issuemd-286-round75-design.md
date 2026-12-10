# issuemd #286 后继：四层核心架构收敛（第七十五轮）

状态：草案，已按独立审阅（§10）修订。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)与[第六十七轮单一引擎设计](2026-12-08-issuemd-286-engine-consolidation-design.md)。#286 已于第七十四轮末由 owner 关闭，本轮另立后继 epic；本文件定义该 epic 的目标架构与切片顺序。

## 1. 背景与 owner 决定

- 2026-12-10 owner 重新提出「架构/性能重构总方案」：保留全部功能，削减重复职责与无意义重复测试，性能按算法与结构优化，目标整体最优、技术债最小、尽量少人干预，并为后续扩展留出清晰边界。
- owner 已选定**路线 B：核心抽取**（新边界先定死，旧模块退化为适配器，按命令族切换后删除；不做整 CLI 重写，不对稳定的锁/提交协议重写）。
- 「代码减半」「100×」仍是**探索目标**，不是验收硬指标。验收按第七十四轮确立的四条可验证标准衡量：① 不留重复职责；② 死代码由编译器报出（`noUnusedLocals`/`noUnusedParameters`）；③ 门禁不退化；④ 规模增长不出现二次方。性能以「同一输入、同一输出、同一安全保证」的实测计量，按负载分层报告。

## 2. 现状诊断（2026-12-10 实测）

| 指标 | 值 | 说明 |
|---|---|---|
| 运行时源码 | 32,866 行 / 102 文件（`src`+`bin` 非测试 `.ts`） | 第七十四轮 32,853 |
| 测试 | 38,467 行 / 252 文件；`round*` 143 文件 / 20,912 行（54%） | 测试按开发轮次组织，不按契约 |
| 诊断码 | 69 个唯一码；56 个在 `ledger-check.ts`，其余在 `parseLedger`（解析期）与写回执里 | 同一码常有多发射点 |
| 运行时 `parseLedger(` 调用点 | 26 个文件 / 52 处 | 同一文档被反复解析 |
| 归档「帧」相关类型 | 7 种，其中只有 `Frame`/`FrameMeta`/`FrameHeader` 是帧表示；其余是生命周期对象 | 身份字段不统一 |
| 投影缓存 | 13 个 `WeakMap`，散在 7 个文件（`ledger-facts.ts` 只是登记表） | 数组/切片为键，刻意避免环 |
| 被测试直接 import 的内部模块 | `parseLedger` 49 个测试文件、`ledger.ts` 46、`archive-file.ts` 39、`ledger-check.ts` 12 | 删旧路径会被这些测试挡住 |
| 同形 `fixture(text)` 测试助手 | 14 份 | 机械重复 |
| `--version` / 640 KB 真实台账 `check` | 40 ms / 260 ms | node 地板约 36 ms |

**修正后的诊断口径**（审阅 I15）：不再用「WeakMap 数量」或「16 个文件调 `fencedLines`」当作重复职责的证据——前者可以原地合并成一张表而不去重，后者的词法实现本来就只有 `scan.ts` 一处。真正要消的是**同一语义的分歧实现**（例如诊断用的 raw-text 遮罩与 `scan` 的 HTML 处理各写一遍）与**生命周期对象之间的重复校验**。验收以「同一输入、同一输出」的等价性证明与 `projectionStats()` 的每命令投影执行次数来衡量。

五处结构性债务，按重复职责计：

1. **文档模型隐式。** `ledger.ts`（1,877 行 / 71 导出）同时是标记语法、表格扫描、行模型、正文块、归档遮罩、指针与预留号的所有者；`ledger-edit.ts`、`ledger-check.ts`、`scan.ts` 各再持有一部分词法。第七十四轮修的 6 个 Markdown 词法 bug 全部出自这一类。
2. **归档帧身份不统一。** 七种类型各自翻译 `kind/key/sha256`，Windows inode 丢精度（台账与归档被当成同一文件）正是身份表示不统一的产物。
3. **写路径回执与守卫分散。** 执行器已统一（第七十三轮），但 8 个 planner（4,161 行）各自拼守卫、令牌、预览与回执。
4. **CLI 信封手工拼装。** 24 个命令 × text/JSON；`jsonWriteResult` 数十行字段映射，`cli-format.ts` 与各适配器各自拼装。这是测试面最大的地方，而此前的切片计划漏了它（审阅 I6）。
5. **测试按轮次组织。** 54% 的测试行在 `round*` 文件；只有 `golden-retire` 一条路能机器判定替代关系，退役慢且易漏。

结论：按行数的「低垂果实」已基本摘完。**剩余的一半不在「无用代码」，在「平行实现」与「每命令一套信封」**。

## 3. 路线选择（已由 owner 决定）

| 路线 | 做法 | 结论 |
|---|---|---|
| A. 就地增量收敛 | 在现有模块内逐职责搬 | 风险最低，但第七十三轮证明就地重组不会自然减量 |
| **B. 核心抽取（选定）** | 新建核心职责，旧模块变适配器，按命令族切换后删除 | 目标架构一次定死；每刀可用黄金语料与 parity 证明 |
| C. 协议优先 | 先做归档追加发布与读会话/索引 | 性能杠杆最大，但改持久化契约。**本轮不做**（审阅 B4/I11），作为后续独立设计 |

## 4. 目标架构

```
argv ─▶ cli（解析 / 派发 / 信封）
          ├─ commands/read     读用例
          └─ commands/write    写用例（每动词一个 planner）
                     │
        ┌────────────┴─────────────┐
        ▼                          ▼
  LedgerView                   FrameCatalog
  （现有 LedgerDocument +       帧身份（kind/key/sha256）+
   ParseIndex 的门面 +          生命周期对象（ParsedArchive /
   下推的投影缓存）              ArchiveRead / PreparedArchive /
                                CheckFrameSource 保留）
        │
        ▼
  CheckPipeline（先 parseRules，后显式有序的 checkRules）
        │
        ▼
  WritePlan（保留 round74 收窄的分支类型）+ 单一回执渲染器
        │
        ▼
  Transaction：锁 → 发布 → 原子替换（四条协议顺序不变）
```

**相对初稿的修订（审阅 B1/B2/B5/I4/I5/I11）：**

1. **不新建 `LedgerSnapshot`。** 现有 `LedgerDocument`（`ledger-document.ts`）与 `WriteSnapshot`（`write/snapshot.ts`）已经承担读/写快照。本轮只做两件事：把 `LedgerDocument` 扩成「文档 + 按需 `ParseIndex` + 投影缓存」的唯一读入口；给投影缓存加一个**下推的 `ProjectionCache` 参数**（compute 函数接收它），保持数组/切片为键的现有缓存语义不变——不重键、不搬 13 个 `WeakMap`、不制造 `ledger-document → scan → snapshot` 环。写路径继续用 `WriteSnapshot`，它内部就是这套。
2. **不新建 `ArchiveView`（已有同名类型，`write/snapshot.ts`）。** 新增 `FrameCatalog`：只收敛 `Frame`/`FrameMeta`/`FrameHeader` 的身份字段；`ParsedArchive`/`ArchiveRead`/`PreparedArchive`/`CheckFrameSource` 是不同生命周期对象，保持不动；`.idx` 是否可用**仍由调用点决定**，视图只暴露 `verified`/`fallback` 能力。
3. **不新建 `RuleRegistry`。** `check` 是「解析期诊断 + 有序检查段 + 延迟 advice」的两阶段流水线，`errors.some(E120)` 这类前置状态无法用静态表还原。本轮只把 `check` 的检查段改成**显式有序的 `CheckPipeline`**（每段是一个带 `code`、`when(scope)`、`needs` 的具名步骤），保留现有 `CheckScope`（`full` / `errors` / `{criteriaFor}`）作为唯一驱动；`parseRules` 留在 `parseLedger` 内（写闸门依赖解析期 `errors`）。先迁移一个规则族（criteria / close-note）作为模板，逐族与冻结构建比对。
4. **保留 `WritePlan`**（第七十四轮刚按提交分支收窄）。本轮只抽「回执渲染器 + 每动词的 typed `ReceiptFacts` 联合」，并用 `plan-token-pin` 钉住令牌字面值。
5. **新增 W5 补上信封债务**（审阅 I6）：命令表增加「读写模式 / 输出能力」声明，`--json` 信封由单一渲染器生成；逐命令迁移并差分。

扩展点：新增诊断 = 一条 `checkRules` 步骤（或解析期规则）；新增归档访问 = `FrameCatalog` 的一个方法；新增动词 = 一个 planner + 一条命令表项；新增 `--json` 字段 = 一处声明 + 一个契约测试。

## 5. 工作流与切片

每个切片一个独立提交；退出条件可机器判定；任一契约不等价即停在实验，不进入默认路径。

### W0. 基线冻结（最先）

从本轮起点构建 `round75-base`（已建，见 handoff）；记录 Git 对象、Node/Bun、平台、时区、夹具。所有「与冻结构建相同」的断言以此为准；构建目录 git 忽略，缺失时由提交的脚本重建。`ISSUEMD_REQUIRE_BASE=1` 在缺构建时失败而非跳过。

### W1. 读视图与检查流水线（读侧）

**S1a. `LedgerView` 门面。** 把 `LedgerDocument` 扩成唯一读入口：字节、文本、编码/行尾、行、按需 `ParseIndex`；投影缓存以 `ProjectionCache` 参数下推，保持现有数组键与切片缓存的语义。读命令与 planner 的读侧逐步改用它；**在全部候选构造点迁移前不禁止 `parseLedger`**（候选文本解析另行提供 `parseCandidate(text)` 单一构造器）。

**S1b. `CheckPipeline`。** `checkParsedLedger` 内部改为按显式有序的步骤执行；每一步 `{ code, severity, when, needs, run }`，顺序即现有 push 顺序。第一族：criteria / close-note；之后逐族迁移。`CheckScope` 不变。

**退出条件：**
- 诊断顺序契约测试（审阅 I1）：`fixtures/`、三份真实台账副本、1,000 份固定种子坏台账、损坏/缺失/外部归档、`.idx` on/off；比对**完整归一化 JSON**（errors 与 warnings 两个数组的全部字段）、文本 `check`、`--strict` 与退出码；显式跑 `full` / `errors` / `{criteriaFor}` 三档；测试自带「交换两条 push 必须失败」的变异自检。
- 写侧同样受保护（审阅 I2）：`checkParsedLedger` 是写闸门的 oracle，全部写动词预演/应用 parity + `ISSUEMD_REQUIRE_BASE=1` 执行器钉子 + 基线错误集合逐项相同。
- `golden`、`parity` 0 差异；`real-ledger-probe` 68/68。
- 读命令在 5 MB 合成台账上不慢于基线（±10%）；报告每命令 `projectionStats()` 的执行次数。

### W2. 帧身份

**S2a. `FrameCatalog`。** 收敛 `Frame`/`FrameMeta`/`FrameHeader` 的身份字段为一种 `FrameIdentity`；生命周期对象不动；两种写准备形状（带/不带 `selected`）与 sha16/sha256 的双去重语义都保留（生产架构稿 §A/B 的裁定）。`.idx` 的 `PARSER` 版本随身份字段变更而 bump；`compact` v3 保持 `ArchiveRead.parsed` 材料化路径。

**退出条件：**
- `check`、`find`、`show --archived`、`close --dry-run`、`compact` 在 0/5/50/100 MB 归档上的输出与冻结构建逐字相同；`archive-publish.test.ts` 的损坏历史阶段计数不变；`.idx` on/off 两条路径各自等价。
- 帧身份构造在 `FrameCatalog` 之外不再出现第二份。

### W3. 写计划回执

**S3a. `ReceiptFacts` 与单一渲染器。** 每个 planner 的 `gate.report` / `gate.receipt` / `finish` 改为返回 typed `ReceiptFacts`，由执行器的一个渲染器生成文本；动词特有文案在 planner 内。四条提交分支的崩溃恢复顺序不动（第七十三轮已判 NO-GO）。先迁移一个动词（`status`/`priority`）作为模板，再逐族迁移。

**S3b（移出本轮）。** 裸 `--if-unchanged S` 收紧破坏性 apply 是 owner 待裁定项（handoff 63②），会改变 CLI 选项表面（`expunge`/`prune` 当前无 `--if-plan`），与「本轮 0 差异」冲突。单列，等 owner 决定。

**退出条件：** 全部写动词预演/应用对在黄金语料 0 差异；`write-planner-purity`、`layering`、执行器基线钉子全绿；每族报告回执拼装行数前后。

### W4. 测试与门禁

**S4a. Task 10 前置修复（已完成，提交 `7d36787`）。** 采集：重叠调用共享日期钉、测试自设日期不被撤、`recordCall` 抛错时撤钉、`localDate` 真实时钟路径有测试、`golden-retire` 按 `retiredLive` 归属活测试。

**S4b. 全量采集与退役。** 全量采集 → 冻结构建 `record` → `verify` → `golden-retire --list` → `golden-mutation-check --auto --per-module 2` → `--apply` → `test-inventory` 0 丢失。预期退役约 118 条。**在 W1–W3 的代码改动之前或之后二选一，且行为变更时单独重录**——本计划把它放在 W1 之前，作为测试基线的最后一次快照。

**S4c. 信封（W5，与 W3 并列）。** 命令表声明读写模式与输出能力；`--json` 信封单点生成；逐命令迁移 + 差分。

**S4d. CI 分层。** PR job：typecheck + `TZ=UTC npm test` + `growth-gate`（带 `--baseline`）+ 门面快照；Linux 跑 `golden`，Windows 跳过（golden 工具 POSIX-only，审阅 M2）。Nightly：变异、parity、重型基准。Release：离线 pack + TS 消费者 + skill。Windows 保持阻塞。

**退出条件：** 测试源码净减 ≥ 15%（报告，非硬指标）；`test-inventory` 0 未登记丢失；每条退役有具名替代与变异；CI 三 job 落地且 PR job 双平台绿。

**S4e（后续轮次）。** `round*` 批量搬家到契约文件：`test-inventory` 以 `file > describe > name` 为键、`golden-retire` 以 `file:line` 记录来源，搬家会让活测试在 inventory 里显示为「丢失」。需要先给 inventory 增加 move 条目类型，再分批搬。本轮只做 14 份同形 `fixture(text)` 迁入**已存在的** `tests/kit.ts`。

## 6. 性能预算（回归护栏，不是本轮目标）

单次冷启动的物理地板是 node ≈ 36 ms。**不承诺单命令 100×**。下表的既有数字是第七十二/七十四轮实测，本轮作为**回归护栏**；标「目标」的才计入本轮。

| 负载 | 基线 | 本轮 |
|---|---|---|
| `--version` | 40 ms | 护栏 ≤ 70 ms |
| 640 KB 真实台账 `check` | 260 ms | 护栏 ≤ 300 ms |
| 20 MB 合成 `check` | ≈ 6.1 s / RSS 374 MB | 护栏 ≤ 6.5 s / ≤ 400 MB |
| 100 MB 归档 `check` | 342.8 ms / 134 MiB | 护栏（已达标） |
| 68k 相似帧 `find` | 38.7 ms | 护栏（已达标） |
| 写路径 | 每命令报告解析次数、读/写字节、锁时长 | 目标：W1 后每命令整册解析次数不增，W3 后不增 |

同时报告：逻辑读写字节、全量解析/扫描次数、峰值 RSS、锁持有时间；e2e 与 bench 分表；交替五轮中位数。**合成台账不替代真实台账**，每个数字标注夹具与构建。

`close` 在 100 MB 归档上的读量（准备 + 锁内摘要 + 回读三处全量）属于现有验证协议，**本轮不改**；把它列为后续独立协议设计，目标写成「发布阶段新增字节」而非整命令读取量（审阅 B4/I14）。

## 7. 安全与契约（每切片必须保持）

1. 公开面 = `api/issuemd.d.ts.snap` 逐字不变；有意改时用 `ISSUEMD_UPDATE_API_SNAPSHOT=1` 并说明。
2. 不引入 `.idx` 以外的新持久状态；`.idx` 仍可删除、可重建、只服务读视图，写命令之外不写；`PARSER` 版本随格式/身份变更 bump。
3. 不改变台账/归档/目标文件的格式与原始字节；BOM、CRLF、无尾换行、权限位、符号链接、硬链接、锁与崩溃恢复语义不变。
4. 三份本机台账只读：`check` 0 error、SHA 前后相同、目录列表不变、无 `.idx` 新增。
5. 测试者台账只读。
6. 令牌：预演与应用共用同一规划；`--if-plan` 双向兼容；本轮不改任何 apply 门禁的接受面。
7. 阶段名（`buffer-before-rename`、`archive-renamed` 等）是契约，不得改名或改变触发次数。
8. 每切片验收：RED→GREEN 定向测试、`npm run typecheck`、`TZ=UTC npm test`、`npm run golden`、`node scripts/refactor-probe.mjs BASE CANDIDATE parity`、`real-ledger-probe`；报告行数与性能。

## 8. 非目标（本轮明确不做）

- 不改命令表面、选项、退出码、stdout/stderr 文案、诊断顺序、`nextCommand`、`--json` 字段。
- 不引入守护进程、socket、常驻服务、库级读会话缓存。
- 不重写 `io.ts`、锁、原子替换协议；不做归档追加发布。
- 不追求单次冷启动 100×；不按行数强行凑减半。
- 不做 `round*` 的大规模文件搬家（S4e 另立一轮）。

## 9. 风险与回退

| 风险 | 回退 |
|---|---|
| 检查流水线改变诊断顺序 | 顺序契约测试先 RED；任一等价性失败即保留原段，只迁下一段 |
| 读视图迁移引入双语义 | 逐消费者迁移，每迁一个跑 golden/parity；未迁消费者保留原路径 |
| 帧身份收敛改坏 `.idx` / `compact` v3 | `.idx` 双路径等价 + `PARSER` bump；`compact` 保持材料化读取 |
| 回执渲染器改坏令牌字节 | `plan-token-pin` 与执行器基线钉子为硬门槛 |
| 测试归并丢失覆盖 | 每条退役必须有具名替代 + 变异；`test-inventory` 0 丢失 |
| 内部导入测试挡住删旧路径 | 每个切片先产出「内部导入测试清单」；删除前加「无测试 import」门禁 |

## 10. 独立审阅裁定（2026-12-10，按严重度）

**BLOCKER（全部采纳）**
- **B1 RuleRegistry 前提与模型不成立**：69 码不全在 `ledger-check.ts`；`check` 是两阶段流水线且依赖前置错误状态。→ 改为有序 `CheckPipeline`，保留 `CheckScope`，`parseRules` 留在解析器，单族先迁。
- **B2 `ArchiveView` 与 `write/snapshot.ts` 同名且缺 `claims`/`bytesByIdentity`**。→ 改名 `FrameCatalog`，只收敛身份字段，生命周期对象与两种写准备形状保留。
- **B3 S3b 越界**（`expunge`/`prune` 无 `--if-plan`，改选项面与「0 差异」冲突）。→ 移出本轮，单列 owner 决策。
- **B4 S2b 追加发布越界且不可达**（改发布协议/字节/阶段次数；读 ≤5 MB 不成立）。→ 本轮不做。
- **B5 13 个 WeakMap 迁入快照不可行**（数组/切片键、环依赖、候选解析）。→ 改为 `ProjectionCache` 下推，不重键、不禁止 `parseLedger`。

**IMPORTANT（全部采纳）**
- I1 顺序契约测试要覆盖完整 JSON/文本/strict/三档 scope/归档夹具 + 变异自检。
- I2 W1 必须同时验收写闸门（`checkParsedLedger` 是写 oracle）。
- I3 `core` 边界需新增基于 AST 的导入门禁（现有 layering 只匹配 `./`）。
- I4 PlanIR 与 `WritePlan` 重复 → 只抽回执渲染器 + typed facts，令牌字面值钉住。
- I5 已有 `WriteSnapshot` → 不新增平行读快照。
- I6 信封债务从切片中消失 → 新增 W5/`命令表声明 + 单一信封渲染器`。
- I7 内部导入测试挡住删旧路径 → 每切片先出清单，删除前加门禁。
- I8 `round*` 搬家与 inventory/退休注册表身份模型冲突 → S4e 另立一轮，先加 move 条目。
- I9 `.idx` `PARSER` 与 `compact` v3 材料化读取是隐藏耦合 → 显式 bump、保持材料化。
- I10 缺 Task 0 → 已建 `round75-base` 并记录环境。
- I11 `openLedger` 同名且与公开面冲突 → 读会话实验整项移出本轮。
- I12 `.idx` 安全性不能从调用点挪进视图 → 选择权留在调用点。
- I13 `check` 有子进程/FS IO 与延迟 advice → pipeline 步骤声明 `needs` 并由调用方注入，W201 保留为报告后处理。
- I14 护栏项被当目标、`close` 读 ≤5 MB 不可达 → 已重写 §6。
- I15 WeakMap 数量 / `fencedLines` 调用点不是重复职责证据 → 已改口径（§2）。

**MINOR**：M1 删掉「compact 受影响」；M2 Windows 跳过 golden；M3 growth-gate 需 `--baseline`；M4 14 份 fixture 迁入已存在的 kit；M5 适配器保留导出会挡住 `noUnusedLocals`，需定义删除时点；M6 总评为「四个层里三个是重命名」→ 目标架构已按此重建。

**审阅给出的可出货最小切片**：Task 0 → S1a 窄版 → S1b 单族 → S2a 窄版 → S4b + S4d。本轮按此顺序执行，W3/W5 视时间推进。

## 11. 待 owner 裁定

1. **S3b 破坏性 apply 收紧**（`expunge --to`、`prune --confirm` 只接受计划令牌）：单列，本轮不做；0.2.0 未发版，现在改最便宜。
2. **旧 issue 收口**：#288–#292、#294–#296 建议由测试者关闭；新立「退役流水线」「单变异成本」。与 handoff 63③ 一致。
3. **后续轮次**：S4e 测试搬家、归档追加发布协议、库级读会话——都已单列，不计入本轮。

## 12. 验收（本轮收尾）

- typecheck；`TZ=UTC npm test`；`ISSUEMD_TEST_PLATFORM=win32` 全量；`npm run golden`；门面快照；`ISSUEMD_REQUIRE_BASE=1` 执行器测试；`parity`；`growth-gate`；`real-ledger-probe`；离线 `pack-consumer-check`。
- 每个切片报告的规模与性能数字；未完成项与理由写入 handoff。
- CI PR job 在 Linux 与 Windows 上绿。

# issuemd #286 后继：四层核心架构收敛（第七十五轮）

状态：草案，等待独立审阅。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)与[第六十七轮单一引擎设计](2026-12-08-issuemd-286-engine-consolidation-design.md)。#286 已于第七十四轮末由 owner 关闭，本轮另立后继 epic；本文件定义该 epic 的目标架构与切片顺序。

## 1. 背景与 owner 决定

- 2026-12-10 owner 重新提出「架构/性能重构总方案」：保留全部功能，削减重复职责与无意义重复测试，性能按算法与结构优化，目标整体最优、技术债最小、尽量少人干预，并为后续扩展留出清晰边界。
- owner 已选定**路线 B：核心抽取**（新边界先定死，旧模块退化为适配器，按命令族切换后删除；不做整 CLI 重写，不对稳定的锁/提交协议重写）。
- 「代码减半」「100×」仍是**探索目标**，不是验收硬指标。本轮的验收按第七十四轮确立的四条可验证标准衡量：① 不留重复职责；② 死代码由编译器报出（`noUnusedLocals`/`noUnusedParameters`）；③ 门禁不退化；④ 规模增长不出现二次方。性能以「同一输入、同一输出、同一安全保证」的实测计量，按负载分层报告。

## 2. 现状诊断（2026-12-10 实测）

| 指标 | 值 | 说明 |
|---|---|---|
| 运行时源码 | 32,866 行 / 102 文件（`src`+`bin` 非测试 `.ts`） | 第七十四轮 32,853 |
| 测试 | 38,467 行 / 252 文件；`round*` 143 文件 / 20,912 行（54%） | 测试按开发轮次组织，不按契约 |
| 诊断码 | 69 个 | 全部在 `ledger-check.ts`（1,560 行）的一次遍历里产出 |
| 运行时 `parseLedger(` 调用点 | 26 个文件 / 52 处 | 同一文档被反复解析 |
| 归档帧的类型 | 7 种：`Frame`、`FrameMeta`、`FrameHeader`、`ParsedArchive`、`PreparedArchive`、`ArchiveRead`、`CheckFrameSource` | 每种都有自己的翻译与校验路径 |
| 投影缓存 | 13 个，散在 7 个文件（`ledger-facts.ts` 只是登记表） | 环依赖导致无法集中 |
| 自调 `fencedLines` 的文件 | 16 个 | 词法语义没有单一入口 |
| 同形 `fixture(text)` 测试助手 | 14 份 | 机械重复 |
| `--version` | 40 ms | node 地板约 36 ms |
| 640 KB 真实台账 `check` | 260 ms | 第七十二轮 635 ms |
| 20 MB 合成 `check` | 约 6.1 s / RSS 374 MB | 线性，常数大 |
| 100 MB 归档普通 `close` | 约读 500 MB、写 100 MB | 整份替换协议决定 |

五处结构性债务，按「重复职责」计：

1. **文档模型隐式。** `ledger.ts`（1,877 行 / 71 导出）同时是标记语法、表格扫描、行模型、正文块、归档遮罩、指针与预留号的所有者；`ledger-edit.ts`、`ledger-check.ts`、`scan.ts` 各再持有一部分词法。第七十四轮修的 6 个 Markdown 词法 bug 全部出自这一类：同一可见性概念有多份实现，修一处漏一处。
2. **归档帧七种表示。** 每种表示都有自己的身份、校验、选帧和回退逻辑；Windows inode 丢精度（台账与归档被当成同一文件）正是身份表示不统一的产物。
3. **写路径流程重复。** 执行器已统一（第七十三轮），但 8 个 planner（4,161 行）各自拼守卫、令牌、预览与回执；执行器有四条提交分支。
4. **CLI 信封手工拼装。** 24 个命令 × text/JSON 两模式；`jsonWriteResult` 数十行字段映射，`cli-format.ts` 与各适配器各自拼装。这是测试面最大的地方。
5. **测试按轮次组织。** 54% 的测试行在 `round*` 文件；只有 `golden-retire` 一条路能机器判定替代关系，退役慢且易漏。

结论：按行数的「低垂果实」已基本摘完（死导出约 16 行、6 行窗口字面重复约 132 行，第七十二/七十三轮已量）。**剩余的一半不在「无用代码」，在「平行实现」**：七种帧表示、13 个投影缓存、每动词一张回执、每命令一套信封、按轮次重复的测试。收敛这些是路线 B 的主体。

## 3. 路线选择（已由 owner 决定）

| 路线 | 做法 | 结论 |
|---|---|---|
| A. 就地增量收敛 | 在现有模块内逐职责搬 | 风险最低，但第七十三轮证明就地重组不会自然减量，中途双实现易反复 |
| **B. 核心抽取（选定）** | 新建 `src/core/` 四个核心职责，旧模块变适配器，按命令族切换后删除 | 目标架构一次定死；每刀可用黄金语料与 parity 证明；不做整 CLI 重写 |
| C. 协议优先 | 先做归档追加发布与读会话/索引 | 性能杠杆最大，但不解决可维护性且改持久化契约，作为实验列入 B 内 |

## 4. 目标架构

```
argv ─▶ cli（解析 / 派发 / 信封）
          ├─ commands/read     读用例
          └─ commands/write    写用例（每动词一个 planner）
                     │
        ┌────────────┴─────────────┐
        ▼                          ▼
  LedgerSnapshot              ArchiveView
  一次词法扫描 →              帧身份 + 按需载荷；
  行 / 表 / 正文块 /          验证扫描 / 流式 / 缓冲 / 索引
  指针 / 判据 / 预留           只是访问方式
        │
        ▼
  RuleRegistry（69 条规则，按 errors / 选中 id / full 三档作用域）
        │
        ▼
  PlanIR（编辑、归档操作、令牌绑定、回执事实）─▶ Transaction
                                              锁 → 发布 → 原子替换（四条协议顺序不变）
```

五条原则：

1. **一个词法实现。** 任何「这一行/这一块是否可见、是否在围栏内、是否是标题」的判断只来自 `LedgerSnapshot` 或它拥有的 `scan.ts`；消费者不得自行重扫。
2. **一张规则表。** 每条诊断 = 一个带 `code`、严重级、作用域与 `needs` 的规则对象；`check` 是规则表的执行器，不再是一个 1,560 行的遍历。
3. **一种帧表示。** `FrameIdentity` + `ArchiveView`；其余表示退化为视图上的读取方法。
4. **一个计划 IR。** planner 只产出 `PlanIR`；回执由单一渲染器从 `receiptFacts` 生成；动词特有文案留在 planner 的事实里，不再散落在执行器。
5. **只向下依赖。** `core/` 不 import `commands/`、`cli.*`；`commands/` 不 import 彼此的私有实现。由 `tests/layering.test.ts` 与 `tests/runtime-dependencies.test.ts` 在发射后的 JS 上把守。

扩展点因此明确：新增诊断 = 规则表加一条；新增归档访问模式 = `ArchiveView` 加一个方法；新增动词 = 一个 planner + 一条命令表项；新增 `--json` 字段 = 一处声明 + 一个契约测试。

## 5. 四条工作流与切片

每个切片一个独立提交；每条退出条件可机器判定；任一契约不等价即停在实验，不进入默认路径。

### W1. 快照与规则引擎（读侧）

**S1a. `LedgerSnapshot`。** 在现有 `ledger-document.ts` 上扩展为唯一读入口：字节、文本、编码/行尾、行、以及按需求值的投影（围栏、可见性、行与区间、正文块、指针、判据、预留）。所有读命令与 planner 的读侧改为消费 `LedgerSnapshot`，不得再直接 `parseLedger(src)`。13 个 `WeakMap` 缓存逐个迁入快照，登记表 `PROJECTIONS` 随之缩减；最后一个消费者迁走后删除旧缓存。

**S1b. `RuleRegistry`。** 69 个诊断码各自成为一条规则：`{ code, severity, scope: "all"|"row"|"selected", needs, run(snapshot, ctx) }`。`checkParsedLedger` 改为按当前发射顺序执行规则表；`CheckScope`（`errors` / `selected` / `full`）改为规则的 `needs` 选择，而不是散落在调用点的布尔分支。

**退出条件：**
- 一份「诊断顺序契约」测试：全部 `fixtures/`、三份真实台账副本、以及 1,000 份固定种子生成的坏台账上，`check --json` 的 `diagnostics` 数组逐项（code、id、line、message）与冻结构建完全相同。
- `golden`、`parity` 0 差异；`real-ledger-probe` 68/68。
- 读命令（`list`/`show`/`counts`/`find`/`read`）在 5 MB 合成台账上不慢于基线（±10%）。
- 投影缓存数量从 13 降到 ≤5（S1a 结束时报告）。

### W2. 归档视图

**S2a. `FrameIdentity` + `ArchiveView`。** 七种帧表示收敛为一种身份（`kind`、`key`、`sha256`）与一个视图接口：`frames`（身份 + 行跨度 + 可选标题）、`payload(ref)`（按需、验证哈希）、`problems`、`encoding`、`finalNewline`、`tornTail`。现有四种访问方式（验证全扫、流式、分窗口、`.idx`）改为视图的实现，按能力选择，不按调用点选择。`PreparedArchive` 保留原始字节用于发布，但其帧清单改为帧引用 + 载荷引用。

**S2b. 追加发布实验（默认关闭）。** 归档是 append-only 帧存储，普通 `close` 当前重写整份归档（100 MB 量级）。实验：在锁内验证尾部、以追加 + 原子尾部标记发布新帧；失败回退整份替换。只有在崩溃矩阵（`tests/archive-crash.test.ts` 全阶段）、并发、短读写、同尺寸改写、同字节换 inode 全部通过且有可复现的字节级收益时才转正；否则记录为「结构收敛，无 I/O 收益」。

**退出条件：**
- `Frame`/`FrameMeta`/`FrameHeader`/`CheckFrameSource` 等表示在 `core/` 外只剩适配器；运行时不再有第二份帧解析器。
- `check`、`find`、`show --archived`、`close --dry-run`、`compact` 在 0/5/50/100 MB 归档上的输出与冻结构建逐字相同；`archive-publish.test.ts` 的损坏历史阶段计数不变。
- 100 MB 普通 `check` ≤ 400 ms、RSS ≤ 256 MiB（§294 预算）；`find` 68k ≤ 50 ms。

### W3. 写计划与提交

**S3a. `PlanIR` 与单一回执渲染器。** planner 返回 `PlanIR`（编辑、归档操作、目标操作、令牌绑定、`receiptFacts`）。执行器从 `receiptFacts` 生成回执与信封；动词特有文案在 planner 内。不回并四条提交分支的崩溃恢复顺序（第七十三轮已判 NO-GO，理由保留）。

**S3b. 破坏性动词只接受计划令牌。** 裸 `--if-unchanged S` 不再能 apply `expunge --to`（以及同类的 `prune --confirm`、`compact` 应用）；必须使用预演签发的 `--if-plan` 令牌。这是**有意的行为变化**：用冻结构建重录受影响语料用例，提交里说明。理由：#300/#308 的「计划即制品」裁定与本轮的令牌绑定一致；不绑目标的破坏性 apply 是唯一「计划与实际不一致仍可写」的入口。

**退出条件：**
- 全部写动词的预演/应用对在黄金语料中 0 差异（除 S3b 的有意变化逐例说明）。
- `write-planner-purity`、`layering`、执行器基线钉子（`ISSUEMD_REQUIRE_BASE=1`）全绿。
- 每个 planner 的「守卫/令牌/预览/回执」行数下降，报告前后数字。

### W4. 测试与门禁

**S4a. Task 10 前置修复（不依赖 W1–W3，最先做）。** 修 handoff 63⑤ 的五项采集前提：重叠调用时被搁置的测试钩子恢复过早；最后一个调用会删掉测试在调用中设置的 `ISSUEMD_TEST_DATE`；`recordCall` 抛错时日期钉不撤；`localDate` 的真实时钟路径没有测试；`golden-retire` 须按来源或测试名对应活测试（11 个活调用与已退役用例同输入）。

**S4b. 全量采集与退役。** 全量采集 → 冻结构建 `record` → `verify` → `golden-retire --list` → `golden-mutation-check --auto --per-module 2` → `--apply` → `test-inventory` 0 丢失。预期退役约 118 条。

**S4c. 测试按契约归并。** 把 `round*` 中同一契约的用例并入按功能命名的契约文件（解析与可见性、读范围与输出、预演与令牌、归档守恒与恢复、锁与冲突、安装与文档）。每条归并/退役在 `scripts/retirements.json` 登记替代用例 + 变异；`retirement-probe` 机器判定。14 份同形 `fixture(text)` 合并为一个 `tests/kit.ts` 助手。

**S4d. CI 分层。** PR job：typecheck + `TZ=UTC npm test` + `golden` + `growth-gate` + 门面快照（Linux + Windows 阻塞）。Nightly job：变异检查、parity、重型基准。Release job：离线 pack 安装 + TS 消费者 + skill 示例。Windows 保持阻塞。

**退出条件：**
- 测试源码净减 ≥ 15%（S4c 结束报告；目标不是硬指标）。
- `test-inventory` 对起点 0 未登记丢失；每条退役有具名替代与变异。
- CI 三个 job 文件落地且 PR job 在 Linux/Windows 均绿。

## 6. 性能预算（按负载分层，不按单命令）

单次冷启动的物理地板是 node ≈ 36 ms，`--version` 已 40–65 ms，因此**不承诺单命令 100×**。数量级收益只按「随规模增长的工作」定义：

| 负载 | 基线（第七十二/七十四轮实测） | 目标 | 层次 |
|---|---|---|---|
| `--version` | 40–65 ms | ≤ 70 ms（不回退） | 启动 |
| 640 KB 真实台账 `check` | 260 ms | ≤ 300 ms | e2e |
| 5 MB 合成 `list` | ≈ 340 ms | ≤ 400 ms | e2e |
| 5 MB 合成 `check` | ≈ 1.6 s | ≤ 1.8 s | e2e |
| 20 MB 合成 `check` | ≈ 6.1 s / RSS 374 MB | ≤ 6.5 s / RSS ≤ 400 MB | e2e |
| 100 MB 归档 `check` | ≈ 356 ms / 128 MiB | ≤ 400 ms / ≤ 256 MiB | e2e |
| 68k 相似帧 `find` | 38.7 ms | ≤ 50 ms | 算法 |
| 100 MB 普通 `close` | 读 ≈ 500 MB、写 100 MB | 追加发布实验：读 ≤ 5 MB | 协议（实验） |
| 同一台账重复读（库） | 每次 260 ms | 读会话实验：≥ 50× 重复读 | 实验 |

每项同时报告：逻辑读写字节、全量解析/扫描次数、峰值 RSS、锁持有时间；e2e 与 bench 分表；交替五轮中位数，p95 另报。**合成台账不替代真实台账**，每个数字标注夹具与构建。

**读会话实验（S2c，默认关闭，仅库 API）。** 新增 `openLedger()`：进程内缓存快照，键为（路径、字节 SHA-256）；每次使用前重读并比哈希，变了就丢弃；**写路径永不使用缓存**。只有在「同字节换 inode」「同尺寸改写」「并发替换」对抗测试全绿、且重复读实测 ≥ 50× 时才保留；否则删除并记录理由。CLI 行为完全不变。

## 7. 安全与契约（每切片必须保持）

1. 公开面 = `api/issuemd.d.ts.snap` 逐字不变（本轮的内部类型改动全部在门面之外）；有意改公开面时用 `ISSUEMD_UPDATE_API_SNAPSHOT=1` 更新并说明。
2. 不引入 `.idx` 以外的新持久状态；`.idx` 仍是可删除、可重建、只服务读视图，且写命令之外不写。
3. 不改变台账/归档/目标文件的格式与原始字节；BOM、CRLF、无尾换行、权限位、符号链接、硬链接、锁与崩溃恢复语义不变。
4. 三份本机台账只读：`check` 0 error、SHA 前后相同、目录列表不变、无 `.idx` 新增。
5. 测试者台账只读，不写。
6. 令牌：预演与应用共用同一规划；`--if-plan` 双向兼容；S3b 的变化只收紧破坏性动词的 apply 入口。
7. 阶段名（`buffer-before-rename`、`archive-renamed` 等）是契约，不得改名或改变触发次数。
8. 每切片验收：RED→GREEN 定向测试、`npm run typecheck`、`TZ=UTC npm test`、`npm run golden`、`node scripts/refactor-probe.mjs BASE CANDIDATE parity`、`real-ledger-probe`；跨切片报告行数与性能。

## 8. 非目标

- 不改命令表面、选项、退出码、stdout/stderr 文案、诊断顺序、`nextCommand`、`--json` 字段。
- 不引入守护进程、socket、常驻服务；读会话只作库 API 实验（§6），失败即删。
- 不改持久化格式（追加发布是实验，需单独证据才可能转正，且不改字节格式）。
- 不追求单次冷启动 100×；不按行数强行凑减半。
- 不重写 `io.ts`、锁、原子替换的既有协议（只做已验证的抽取）。

## 9. 风险与回退

| 风险 | 回退 |
|---|---|
| 规则表改变诊断顺序 | 顺序契约测试（§5 W1）先 RED；任一用例不等价即保留原遍历，缩小切片 |
| `LedgerSnapshot` 迁移引入双语义 | 逐消费者迁移，每迁一个跑 golden/parity；未迁消费者保留旧路径直到等价证明 |
| 归档视图改坏流式/索引回退 | `IndexFallback` 与 `archive-publish` 阶段计数为硬门槛；不等价即回退该访问方式 |
| 追加发布破坏崩溃恢复 | 实验默认关闭；崩溃矩阵不过即删除实验代码并记录 |
| 测试归并丢失覆盖 | 每条退役必须有具名替代 + 变异；`test-inventory` 0 丢失；`retirement-probe` 复放旧缺陷 |
| 读会话缓存返回陈旧事实 | 写路径不缓存；每次读前比字节哈希；对抗测试不过即删除 |

## 10. 待 owner 裁定（本轮按推荐执行，事后报审）

1. **#286 后继 epic 的边界**：建议只含本文件 §5 的 W1–W4；性能实验（S2b、S2c）属同一 epic 但默认关闭。
2. **破坏性动词收紧**（S3b）：建议执行；影响 `expunge --to`、`prune --confirm`、`compact` 应用；0.2.0 未发版，现在改最便宜。
3. **旧 issue 收口**：建议测试者关闭 #288–#292、#294–#296；新立「退役流水线」「单变异成本」两个小项（与 handoff 63③ 一致）。
4. **测试归并的命名**：建议按契约功能命名新文件（`contract-*.test.ts`），`round*` 文件在内容迁完后删除；历史可在 Git 中查。

## 11. 验收（本轮收尾）

- typecheck；`TZ=UTC npm test`；`ISSUEMD_TEST_PLATFORM=win32` 全量；`npm run golden`；门面快照；`ISSUEMD_REQUIRE_BASE=1` 执行器测试；`parity`；`growth-gate`；`real-ledger-probe`；离线 `pack-consumer-check`。
- 每个切片报告的规模与性能数字；未完成项与理由写入 handoff。
- CI PR job 在 Linux 与 Windows 上绿。

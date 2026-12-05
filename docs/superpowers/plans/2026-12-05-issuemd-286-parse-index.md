# issuemd #286 共享读索引实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 解除真实模块循环，把命令实际需要的只读查询绑定到单份 `LedgerDocument` 快照，并退出已无调用者的派生路径。

**Architecture:** 第一步只处理盖章语法与版面解析的依赖方向。随后让 `LedgerDocument.index()` 在现有解析结果上按需派生事实，不引入第二套 Markdown 语法。读视图逐个迁移，既有库入口和不受影响的命令继续用原行为。

**Tech Stack:** TypeScript / Node ≥20 / Bun / 现有 `refactor-probe`。

**Spec:** [#286 路线图 §3 与独立审阅裁定](../specs/2026-12-05-issuemd-286-architecture-roadmap-design.md)；[总方案的独立审阅条款 4、7](../specs/2026-12-04-architecture-performance-design.md)。本计划不交付 `EditPlan`、归档写放大或其他开放问题。

## Global Constraints

- 保持现有 CLI 文本、JSON 字节、诊断顺序、退出码和 `nextCommand`。包根公开导出、声明与必要类型签名不变；现有库入口不增加 `ParseIndex` 参数。
- 维持 raw bytes、原始解码文本、规范化写视图的区别。无 `.idx`、无新运行时依赖、不改文件格式、不改写入身份／持久化契约。
- 三份真实台账只读；测试者台账不写。重构后再测其他开放项；#277 待 owner 裁定。
- 每个任务验证 `npm run typecheck`、`TZ=UTC npm test`、`node scripts/refactor-probe.mjs BASE CANDIDATE parity`。BASE 同时保留历史 `853e799` 和本阶段父提交的独立构建。每项性能试验在测试进程结束后串行交替五次，`e2e` 和 `bench` 分开报。
- 并行复核不重建同一个 `.dist-test`。若用 `ISSUEMD_BUILD_DIR` 显式隔离，确认其包根 `package.json` 能提供版本且 bin 文件模式与正式构建一致（`0755`），再跑全量测试。

## Review Focus

- 代码只改了 type-only 边、发射 ESM 仍有环 → 任务 1 检查构建图。
- 重叠区间中先出现的范围会遮住后出现的精确行 → 任务 2 对照首选行与损坏台账。
- 同一文本在正文局部、整册和归档语义下可见性不同 → 任务 2 用围栏、注释和缩进差分。
- 带归档的一次 close-note 判定不得污染不带归档或另一归档的结果 → 任务 3 用两个不同归档输入再做未带归档查询。
- 删旧测试后已无法拦住真正的历史错误，例如区间展开或跳过被遮挡的 archive marker → 任务 4 退役前做反向验证。

### Task 1: 切断已知盖章依赖环

**Files:** `src/hash-scan.ts`、`src/round-stamps.ts`、`src/ledger-edit.ts`；新 `src/markdown-comments.ts`、`src/round-stamp-syntax.ts`、`tests/runtime-dependencies.test.ts`。

**Interfaces:** 共享 `inCommentSpan(line: string, column: number): boolean` 由内部 `markdown-comments.ts` 拥有，避免改变 `scan.d.ts`。`round-stamp-syntax.ts` 提供原签名的 `stripSeqStamp` 与 `visibleStamp` 及其语法依赖；它不依赖 `ledger-edit` 或 `hash-scan`。`round-stamps.ts` 保留兼容导出和依赖完整标签清点的 `maxStampSeq`、`reconcileStamps`。

- [x] 建立构建图测试。使用现有 TypeScript parser 读取 `tests/built.ts` 指向的 JS，追踪本地静态 `import` 及 re-export；断言 `hash-scan.js`、`round-stamps.js`、`ledger-edit.js` 不再同属循环。用构建产物断言，不能用仅匹配 TS 文本的正则。
- [x] 用 `TZ=UTC bun test tests/runtime-dependencies.test.ts` 对第四十八轮语义的现存构建验证 RED，输出实际路径上的三条回环。
- [x] 下沉注释范围原语。迁移被 `ledger-edit.ts` 使用的纯 stamp 语法到 `round-stamp-syntax.ts`，保留 `round-stamps.ts` 的领域清点和函数名，`ledger-edit.ts` 只依赖新叶节点。不要把创建或解释标签的规则改成第二份。
- [x] 构建后重跑依赖图和 stamp/order 测试（65 通过）；`npm run typecheck`、独占构建全量 3,004 通过、两个基线各 127 项 parity。根入口与七个直接重导出模块的声明逐字节一致。已提交拆环；从 Task 2 接手。

### Task 2: 快照内按需索引

**Files:** `src/ledger-document.ts`、新 `src/parse-index.ts`、`src/ledger-document.test.ts`；必要时对现有 `src/ledger.ts`、`src/ledger-read.ts`、`src/scan.ts` 加结构计数。

**Interfaces:** `LedgerDocument.index(): ParseIndex`。`ParseIndex` 构建自 `parsed(): ReturnType<typeof parseLedger>`，按需提供 `bodyBlocks(): readonly BodyBlock[]`、`findRow(id: string): FoundRow | undefined`。这里的 `FoundRow` 沿用 `ledger-read.ts` 的结构。如果直接引用该类型造成反向运行时边，用 `import type`。限定范围内的可见性与 close-note 投影等首次消费者接入时再增，不预先计算。快照未变才共享结果。

- [x] `ledger-document.test.ts` 断言：构造文档但未调用派生查询时扫描计数为 0；同一文档两次 `index()`、两次 `bodyBlocks()` 只创建一份；两个字节不同的文档不共享结果。在固定夹具比较 BOM、双 BOM、CRLF、未闭合围栏、HTML 注释和相同文本的局部／全书范围。区间断言使用范围在前、精确行在后的重叠输入，直接对照原 `findRow` 与原返回行号。
- [x] 运行 `TZ=UTC bun test src/ledger-document.test.ts`，新增索引断言 RED。若解析扫描计数缺失，先用现有 `ISSUEMD_TEST_HOOKS` 记录相应阶段，不能在非测试模式计数。
- [x] 在 `LedgerDocument` 的懒解析旁缓存索引。表行查找对重复或重叠回退至现有有序规则，不展开区间；先共用 `bodyBlocks` 的已有派生，不维护第二个全局缓存。局部围栏缓存的键绑定扫描语义和输入范围，不能把同字节不同初始状态视为相同。
- [x] 重跑目标测试、全套和历史／父提交对照。简单命令未用到的派生阶段计数仍为零。提交 `refactor(issuemd): attach a lazy index to ledger snapshots`。

### Task 3: 迁移具名读消费者并退出重复工作

**Files:** `src/cli.ts` 中 `cmdList`、`cmdShow`、`cmdCounts`、`cmdRead`；`src/ledger-read-use-cases.ts`、`src/ledger-read.ts`、`src/close-notes.ts`、`src/parse-index.ts` 及相应的行为测试。

**Interfaces:** 消费 Task 2 的 `document.index()`。现有 `findRow`、`viewIssue` 和 `bodyBlocks` 继续是兼容入口。只为实际需要的命令增加快照内查询。若共享本地关闭记录，采用 `closeNotes(): CloseNoteInventory`，该方法禁止接收归档；归档富化是依具体 archive 输入计算的第二层事实。

- [x] 为 `list --with-body`、`show`、`counts` 及 `read` 既有行为增加共用 fixture 的对照，复用当前契约测试而不是复制 stdout 快照。断言 `show` 的开放、关闭、范围、归档和 expunged 的结果；`read` 在通用输入及 stdin 保持原有标题解析，只有已用到台账解析的分支才用索引。close-note 测试顺次用归档 A、B 和无归档得到各自预期，不得复用带归档的结果。
- [x] 用 `ISSUEMD_TEST_HOOKS=1` 观察真实读命令。5k 台账原稿只解析一次；完整围栏状态机和 `endsInFence` 各 ≤100，另报进入轻量前置判定的请求，不把它们计作完整状态机。带围栏的筛选另证：只保留将渲染的范围，W270 的遮罩诊断另算。
- [x] 先在 `list`/`show` 使用索引，把实际共用事实传给读用例；再迁移真正需要的 `counts`/`read` 调用。每迁完一个投影检查剩余调用方，只有最后一个调用者退出才删旧缓存。只走本地视图的命令不为建索引打开归档。
- [x] 比对 CLI 及程序入口；5k `list` 和目标 `show` 各测 e2e／bench 及扫描计数。验证 TTFB 和小台账固定开销没有可信回退。提交 `perf(issuemd): reuse indexed facts across read views`。

### Task 4: 受影响契约归并与后续切片交接

**Files:** 相关 `src/round*.test.ts`、`src/ledger-document.test.ts`、`tests/ledger-check.test.ts`、`docs/handoff/handoff.md`。不迁移与本切片无关的故障测试。

- [x] 对本切片拟归并的测试建立映射：用例 → 用户可见契约及边界 → 替代断言 → 会触发失败的故障。例如让重叠区间错误地优先拿精确行，或把局部可见性当整册可见性；必须能复现替代断言 RED。
- [x] 只退役有映射且已验证的重复断言。所有独有历史格式、诊断优先级和崩溃故障点保留。分别记录运行时代码和测试总量、退役路径、样本范围与未完成项。
- [x] 完成全部验证、三份只读真实台账和离线安装。记录 `EditPlan` 下一切片入口及原则：计划拥有一次尝试的快照；`compact` 冲突后必须创建新尝试，既有锁内复验与发布顺序不随计划复用减少。提交交接，不自动关闭 #286。

**第五十轮实现记录：** [交接](../../handoff/handoff.md#第五十轮2026-12-05)。单次目标行的查询不构建全行索引；多 ID 需要时才构建。`counts` 无需正文索引；普通 `read` 保留通用 Markdown/STDIN 语义，仅归档 `read` 复用台账快照。原 `bodyBlockCache`、复核记录缓存仍有公共兼容及写调用方，不做提前退役。`list` 有围栏时只保留命中选择的正文范围，未迁移调用不持有额外遮罩。

**退役映射：** `src/ledger-document.test.ts` 的 `read consumers share the parse of a captured document, not another document's parse` 归并到 `document indexes defer parsing and share body facts only within a snapshot`：同一对象解析复用、相同字节的独立对象不共享、不同标题独立。隔离副本删除 `parsed ??=` 后，替代测试在对象身份断言失败。保留历史围栏、并发和损坏场景；未批量退役 `round*`。

# issuemd #286 第六十八轮：按动词加载、检查核心提速、测试样板收敛、#277 定界

状态：草案，等待独立审阅。承接[第六十七轮设计](2026-12-08-issuemd-286-engine-consolidation-design.md)。#286 保持开放。owner 本轮已同意切片顺序（测试归并 → check 共享事实 → adopt 降级 → write.ts 按动词拆分 → show 按需），并同意 #277 以 ADR 定界、按设计不修。

## 本轮起点（2026-12-08 现测，macOS arm64 / Node 24.22.3，负载 6–19）

| 指标 | 值 |
|---|---|
| 全量测试 | 3,116 通过 / 258 文件；测试源码 43,183 行 |
| 真实台账（606 KB）bin 墙钟中位（7 轮） | `--version` 74 ms、`check` 538 ms、`list` 220 ms、`show` 215 ms、`counts --json` 210 ms |
| 同构建自比噪声 | ≤ 8%（`show` 1.08×，其余 ≤ 5%） |
| `check` CPU 580 ms 的构成 | W201 建议子树 258 ms（`gateArchiveCandidate` 119、`validateEvidenceMove` 96）、`checkBodies` 106、`compactionReport` 60（其中 `planAllOpenEvidence` 60）、模块加载 59 |
| `list`/`show` CPU ≈ 330–370 ms 的构成 | `issueReadDiagnostics → checkLedgerWithIndex` 190–195 ms；其中 `proseScan` 72–90 ms、`multilineInlineCodeRanges` 32–38 ms、`nearestMention` 26–32 ms、`hashRepairRanges` 20 ms |
| 模块 | `check` 为了 `checkBodyAdvice` 动态加载整个 `commands/write.ts`（5,033 行 + 写动词闭包，暖缓存约 15–25 ms） |

## 两个修正后的事实（改变了原切片）

1. **「show 诊断按需」不可行。** `show --json`、`list --json`、`counts --json` 都把**整册**诊断放进 `diagnostics` 字段（`cli-format.diagnosticsField`），文本模式的 `structureNote` 要整册 error 数。只算目标 issue 的诊断会改变输出，违反非目标。改为：**让所有读命令共享的检查核心本身变快**（S68-4）。
2. **`adopt.ts` 已经不在 `--version`/读命令图里**（只经 `commands/write.ts` 到达）。它真正的问题是「任何一个写动词都会加载它」。因此「adopt 降级」并入 S68-3：写动词按族拆模块、按动词加载后，`adopt.ts` 只在 `adopt` 时加载。

## 切片

### S68-1 测试样板收敛 + 同形契约表（测试源码减量）

- 新增 `tests/kit.ts`（仅测试使用，与 `tests/round42-fixtures.ts` 同类）：`canonical`（`fixtures/canonical-clean.md` 文本）、`scratch(prefix, naming?)` 返回 `{ dir, file(text?, name?), ledgerDir(text?, name?) , path(name) }`，内部注册 `afterAll` 清理。命名策略作为参数保留（`${n}.md`、`ledger ${n}.md`、`N/x.md`），**每个文件产生的路径与改前逐字相同**（有用例断言输出里的路径与引号）。
- 机械替换：`src/*.test.ts`、`tests/*.test.ts` 中的 `mkdtempSync + afterAll(rmSync) + readFileSync(canonical) + fixture()` 样板改用 kit。只改样板，不改断言。
- 同形契约表：`round*` 里断言形状相同、仅输入不同的用例改为 `test.each`，每条退役登记 `scripts/retirements.json`（替代用例 + 一个变异），由 `retirement-probe` 判定。
- **机器验收**：
  - 用例清单门禁：新增 `scripts/test-inventory.mjs`，用 `bun test --reporter=junit` 导出「文件 > 用例名」清单；样板替换前后清单逐字相同（只有登记过的退役可以消失，替代用例名必须出现）。
  - 全量通过；`retirement-probe` 全部 verified。
- 目标（非硬指标）：测试源码净减 ≥ 1,500 行。不凑数。

### S68-2 `check` 共享事实

- `planEvidenceMove(ledger, id, { keepLatest: 1, keep: [] })` 在同一次 `check` 里被 `compactionReport → planAllOpenEvidence` 与每条 W201 的 `archiveBodyAdvice` 各算一次。以 `ledger.lines` 为键的 `WeakMap` 记忆（仅 `keep` 为空、无 `selected`/`pending` 影响的调用形态），返回值冻结或调用方只读（实现前 grep 所有消费者，证明无就地改写；有改写则复制后返回）。
- W201 建议工厂搬到 `src/commands/body-advice.ts`（`checkBodyAdvice`、`archiveBodyAdvice`、`validateEvidenceMove` 及其私有依赖），`cli.ts` 的 `check` 分支只加载它，不再加载 `commands/write.ts`。门禁：`ISSUEMD_TEST_TRACE_IMPORTS=1` 证明 `check` 不加载 `commands/write.js`；`runtime-dependencies` 断言 `body-advice` 的静态图不到达任何写动词模块。
- 计数门禁：`round45-parse-counts` 增加 `planEvidenceMove` 投影计数（每个 id 1 次）。
- 验收：三份真实台账 `check`/`check --json` 逐字相同；`round42-budget` 的「会被拒则不出现建议」仍绿；`check-archive-probe` opens/fullReads 不变。

### S68-3 写动词按族拆分、按动词加载（含 adopt 降级）

- `commands/write.ts`（5,033 行）拆为：
  - `commands/write-common.ts`：多个族共用的输入读取、标题检查、正文/判据规范化、报告渲染辅助；
  - `commands/close.ts`（close 单条/批量/判据归档）、`commands/reopen.ts`、`commands/body.ts`（body 全部形态 + criteria/narrow 的正文部分若共享则留 common）、`commands/archive-verbs.ts`（section、compact）、`commands/maintenance.ts`（sync、prune、expunge、split、unlock、limits）、`commands/adopt.ts`（cmdAdopt + 报告渲染；唯一 import `../adopt.js` 的模块）、`commands/cells.ts`（new、rename、status/priority）。
  - 具体边界以「族内私有、跨族才进 common」决定；拆分时若某函数被两族使用即进 common，不复制。
- `cli.ts` 派发表改为 `verb → () => import("./commands/<family>.js")`；`commands/write.ts` 删除（不留转发壳，`cli-test-seam` 等内部引用同步改路径）。
- 门禁：`tests/layering.test.ts` 为每个新模块设行数棘轮（单模块 ≤ 1,600 行）；`runtime-dependencies` 断言 `adopt.js` 只被 `commands/adopt.js` 静态引用、读命令与 `body-advice` 不到达写族模块；`ISSUEMD_TEST_TRACE_IMPORTS=1` 证明 `status` 不加载 `adopt`/`expunge`/`compact-workflow`。
- 验收：parity 254/254、api-probe、declarations 15/15、全量测试；写动词的配对基准不变或更快（只报比值）。

### S68-4 检查核心的扫描算法（替代「show 诊断按需」）

只做**可逐字证明等价**的算法改进，不改任何判定：

1. `scan.inlineCodeRanges`：配对闭合反引号用 `findIndex` 从 0 起扫、靠 `index > at` 过滤，每行 O(t²)。改为从 `at + 1` 起前向查找（语义完全相同：都是「下标大于 at 的第一个等长反引号串」）。
2. `ledger-search.scanProse` 的过滤阶段对每个候选 `#N` 重算 `inlineCodeRanges(lines[index])`：改为按行缓存（同一行多个候选只算一次）。
3. 剖析驱动的其余候选（`nearestMention` 对每个 `#N` 重扫行前缀、`multilineInlineCodeRanges` 在同一 `lines` 上被多处重复计算）：先测调用次数；只有能证明「同一输入数组、同一 fenced 掩码」才按 `WeakMap<lines, …>` 共享。`nearestMention` 的前缀语义与整行不同（`issue-20261124.md#12` 在前缀里是 `.md` 结尾的 token、在整行里不是），**不做**整行预计算，除非能逐 token 证明等价。
- 验收：新增 `src/scan-equivalence.test.ts`：对四份 fixtures、两份真实台账（若本机存在）与随机生成的反引号/井号行，逐行断言新旧实现输出相同（旧实现以测试内参考实现保留）；三份真实台账 `check`/`list`/`show`/`counts` 逐字相同；配对基准报告比值。

### S68-5 #277 定界（ADR）

- `docs/adr/0007-external-rollback-out-of-scope.md`：台账与归档被**同时**替回旧版本（外部整体回滚）不在检测范围内；可信历史由版本控制/备份提供；理由：（1）基线放在台账目录内会被一起回滚；（2）放在目录外需要本机状态、跨设备同步与合法恢复后的人工重设，违反「尽量无人干预」；（3）合法恢复与回滚在磁盘上是同一组字节，告警即噪声、禁写即阻断合法恢复。W288 仍只报告磁盘可观测的帧状态。
- skill 文档（`skills/issuemd/SKILL.md`）加一句使用约束：协作目录应在版本控制或备份之下；整体回滚后按 VCS 对账。
- handoff 把 #277 记为「按设计不修（ADR 0007）」。不改代码。

### S68-6 收尾自动化（减少人工核对）

- `scripts/paired-bench.mjs`（已写）：A/B 交替的配对基准，输出中位数、比值、前后负载、输出是否逐字相同；±5% 内标注 noise。
- `scripts/real-ledger-probe.mjs`：对给定的若干台账路径，在基线与候选构建上运行固定命令集（`check`、`check --json`、`list`、`list --json`、`list --with-body --json`、`counts --json`、前三个 id 的 `show`/`show --json`、`find`），比较 stdout/stderr/exit，并在前后核对 SHA-256 与 `.idx` 未新增。路径从 argv 读取，不写死本机路径。

## 非目标

- 不改台账/归档/模板格式、诊断码、文案、顺序、退出码、`--json` 字段、`nextCommand`、预演令牌。
- 不改 W201 建议的出现条件；不改 `.idx` 默认值（机器仍有负载，下轮复测）。
- 不引入常驻进程、batch 入口、跨进程诊断缓存（否决记录见第六十七轮；跨进程内容寻址缓存的收益上限受冷启动地板约束：`list`/`show` 的地板约 75 ms，最多约 2.8×，不足以抵消新增持久状态）。
- Linux/Windows 验收（owner：本轮只测 macOS）。

## 风险与回退

- **kit 改变路径命名** → 用例清单门禁 + 全量测试；kit 的命名策略按文件显式传入。
- **记忆化返回被改写的对象** → 实现前 grep 消费者；不能证明只读就返回副本。
- **拆分产生运行时环或把重模块拉回** → `runtime-dependencies`（含动态 import 边）与 import trace 门禁。
- **扫描优化改变边界行为** → 等价测试保留旧实现作参考，随机行 + 真实台账逐行比较。

## 验收（本轮收尾）

typecheck；全量测试；parity 254/254；declarations 15/15；api-probe；growth-gate；retirement-probe；test-inventory；real-ledger-probe（三份真实台账逐字 + SHA + 无新 `.idx`）；paired-bench 报告比值并标明对照构建与负载。

## 独立审阅处置（2026-12-08，1 个子代理，0 BLOCKER / 10 IMPORTANT / 3 NIT）

以下处置优先于上文；冲突处以本节为准。

| # | 审阅意见 | 处置 |
|---|---|---|
| I1 | `localDate`、`moveReservations`/`materializedReservations`、`validateEvidenceMove`、`archiveBodyAdvice` 并非建议私有：close/body/new 也用 | `localDate` → 新叶子 `src/local-date.ts`；`moveReservations`/`materializedReservations` → `src/archive-reservations.ts`；写族**从 `body-advice` 导入** `archiveBodyAdvice`/`validateEvidenceMove`/`trimmedBodyAdvice`。依赖只向 `body-advice` 方向。 |
| I2 | `body-advice` 仍需 `cli-commit`（约 +109 KB），能省的是约 519 KB 的写动词闭包 | 门禁改为**精确禁集**：`check` 的发射后静态图不得含 `commands/write*`/族模块、`adopt`、`close-workflow`、`compact-intent`、`compact-workflow`、`expunge`、`move-evidence`、`reopen-workflow`、`stamp-advice`。不宣称 `check` 不加载提交引擎。 |
| I3 | `planEvidenceMove` 纯、无消费者改写，但建议最多 3 次、命中只省几 ms | **撤销 S68-2 的记忆化**（收益不值一个新缓存）；S68-2 只做模块切割。如实记录。 |
| I4 | `runtime-dependencies.test.ts:50/60`、`layering.test.ts` 的搬迁表硬编码 `commands/write`；`cmdAdopt` 有 `writeFileSync` | 同步改这三处；新族模块不进 `LEAF_MODULES`。`cli-test-seam` 不涉及（原文错误，删去）。 |
| I5 | `expungeOperationDestination` 在派发前调用；`limits` 是读写两用 | 前者搬进 `src/expunge-destination.ts`；`limits` 放进 cells 族（不与 sync/prune/expunge 同模块）。`criteria`/`narrow` 与 body 共享 `criteriaLoss` 等，归 body 族之外的 `commands/criteria.ts`，共享部分进 `write-shared`。 |
| I6 | `ISSUEMD_TEST_TRACE_IMPORTS` 只有 `read.ts` 发 | 不加追踪行；改用 `tests/read-commands.test.ts` 式的**发射后 JS 静态图遍历**做模块门禁。 |
| I7 | `scan.d.ts`/`ledger-search.d.ts`/`ledger-check.d.ts` 在 15 份闭包内 | S68-4 不新增导出；新辅助放非闭包模块或保持模块私有。 |
| I8 | `scanProse` 过滤里 `inlineCodeRanges(lines[index]).some(...)` 永假（`searchable` 已把同一行的码段涂空、被掩行为 `""`） | **删除该死判断**，由等价测试覆盖，而不是加缓存。 |
| I9 | `at+1` 起扫仍是最坏 O(t²)；`multilineInlineCodeRanges` 的 `WeakMap<lines>` 命中率低 | `inlineCodeRanges` 改为一次反向扫描建「下一个同长度反引号串」表，真正 O(t)；`multilineInlineCodeRanges`/`bodyVisibility` 用**内容校验的记忆**（键为数组身份，命中前逐元素 `===` 比对行与掩码，比对 O(n) 指针比较，远低于重算），不靠身份假设；先测命中率再保留。 |
| I10 | 清单门禁规则与脚本不一致；`line=` 需忽略；`skipIf` 依机器 | 规则定为：基线每条用例仍在且断言数 ≥ 基线，退役按注册表；新增只列出。`line` 不参与比较（脚本本来未读）。清单只在本机前后对比。 |
| N11 | 已有 `tests/round42-fixtures.ts` 与 `src/test-fixture.ts` 两个 kit | 合并为 `tests/kit.ts`；`round42-fixtures.ts` 改为从 kit 再导出，`src/test-fixture.ts` 的 13 个使用者改用 kit 后删除。 |
| N12 | −1,500 行目标偏高；作用域变化会改变清理时机 | 实测样板改写只省约 400 行；目标改为「不设行数目标，只做净减且不改断言」。转换脚本只改**顶层**的 `mkdtemp`+`afterAll` 对。 |
| N13 | 行数上限需先定族边界 | 族边界按上表：`write-shared`、`body`、`body-advice`、`criteria`、`issue-edit`（new/rename/status/priority/limits/reopen/split）、`close`（close/compact/section）、`maintenance`（sync/prune/expunge/unlock）、`adopt`。棘轮按实测行数 +5% 设。 |

## 实际结果（2026-12-08 收尾，现查 `git log` 取 HEAD）

| 切片 | 结果 |
|---|---|
| S68-1 | `tests/kit.ts` 取代 207 个文件的前导样板，`src/test-fixture.ts` 删除；测试源码 −426 行，断言未改；`test-inventory` 0 丢失。同形状契约表未做：全仓同形状分组仅 41 组 / 576 行，机械改表最多省约 230 行，留待按契约语义归并的专轮。 |
| S68-2 | `check` 只加载 `commands/body-advice.ts`（+ `cli-commit`）；记忆化按审阅撤销。 |
| S68-3 | `commands/write.ts` 删除，7 个族模块按需加载；`adopt.ts` 只经 `commands/adopt.ts`。 |
| S68-4 | 四处扫描改写 + 一处死判断删除，逐字等价测试 + 变异验证。 |
| S68-5 | ADR 0007 + skill 约束。 |
| S68-6 | `paired-bench.mjs`、`real-ledger-probe.mjs`、`test-inventory.mjs`。 |
| 额外 | `noUnusedLocals` 进 tsconfig（清 32 个死名，含每次启动多读一次 `package.json` 的 `VERSION`）；`round17` 增长基准改用最快样本，消除负载误报。 |

**性能**（对照本轮起点构建，11 轮交替，负载 8.5→17.1）：`check` 0.93×/0.94×、`show` 0.93×、`list` 0.95×、`counts` 0.98×、`--version` 0.99×。不宣称 100×。剩余最大块是 W201 建议对最多 3 个候选台账的整册检查（约占 `check` CPU 45%），下一轮以「每正文诊断按内容 + 全局上下文记忆」的增量检查设计处理。

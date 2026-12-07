# issuemd #286 第六十七轮：单一引擎、按命令加载、契约化测试

状态：草案，等待独立审阅。承接[第六十二轮设计](2026-12-07-issuemd-286-round62-ledgerfacts-and-read-commands-design.md)与[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)。#286 保持开放。

## 本轮起点（2026-12-08 现测，macOS arm64 / Node 24.22.3）

| 指标 | 值 |
|---|---|
| 运行时源码 | 67 文件 / 30,882 行（非测试，含 `bin`） |
| 测试 | 258 文件 / 43,171 行 / 3,115 用例；`round*` 145 文件 / 26,505 行 |
| `src/cli.ts` | 7,125 行；`src/commands/read.ts` 982 行 |
| `--version` | 77 ms（裸 node 约 36 ms；`import cli.js` 单独 92.7 ms 冷、42 ms 暖） |
| 真实台账（606 KB / 5,725 行）`check --json` | **635 ms 中位**（7 轮），`parseLedger` 31 次、`checkParsedLedger` 3 次 |
| 同台账 `list` / `show` / `counts --json` | 222 / 226 / 234 ms |
| `check` CPU profile | 597 ms 中 **336 ms 在 `archiveBodyAdvice` 子树**（56%） |

`archiveBodyAdvice` 子树分解（同一 profile）：3 次整册 `checkParsedLedger`（报告自身一次 + 每条 W201 建议的候选闸门一次）；其中 `proseReferences` 184 ms、`scanProse` 177 ms、`fence` 扫描 156 ms。三条 W201 各构一个候选、各过一遍写闸门。

## 三个结构事实（本轮的裁定依据）

1. **读命令仍在跑写路径。** W201 的「建议」后缀是否出现，取决于「这个 body `--to-archive` 写入会不会被拒」。现有实现真的构造候选、过 `gateCandidate`、再整册 check 一遍。这是依赖方向错误，不是常数项问题；但它同时是**行为契约**（`src/round42-budget.test.ts` 断言「会被拒的场景不出现建议」）。
2. **`cli.d.ts` 逐字门禁不是用户可见契约。** 包根可达声明闭包由 `src/index.d.ts` 递归得出，共 15 份，**不含 `cli.d.ts`**（本轮用 TypeScript 编译器 API 现算）。逐字冻结的唯一实际效果，是把写引擎钉死在 `cli.ts`（第六十二轮 S64 因此「明确退回」）。
3. **冷启动是物理地板。** `--version` 77 ms = node 36 ms + 模块编译 ~40 ms。任何单次 CLI 的 100× 都不成立；数量级收益只存在于「按字节/按项」的负载：稀疏归档读（已交付）、帧载荷比对（已交付）、以及同一命令内重复的整册解析与扫描。

## 目标架构（不新增运行面）

```
bin ──▶ cli.ts（argv → 结果 → stdout/stderr/exit；按动词动态 import）
            ├─ commands/read.ts      读动词（不 import 写事务引擎）
            └─ commands/write.ts     写动词（每动词一个薄适配器）
                    └─ cli-token.ts  parseIfUnchanged / inputDigest / openFailure
                    └─ cli-commit.ts 提交与归档发布编排（一次尝试）
                          └─ domain + io（现有模块）
```

- **一个引擎。** 读、写共用同一批领域事实（`LedgerFacts`、`BodyFacts`、归档帧源）。不引入第二套解析。
- **不做 batch / 常驻服务。** 已在方案讨论中否决：agent 对单命令延迟不敏感（一次会话 20 条命令合计约 4–5 秒），而跨请求复用解析必须每请求证明文件未变（本项目已把「同尺寸改写」「同字节换 inode」当对抗场景），换来的是「基于陈旧事实写入」这一唯一不可接受的错误面。记录在案的否决理由比代码更值钱。

## 本轮切片

### S67-1. `api-probe` 替代 `cli.d.ts` 逐字门禁（解阻）

新 `scripts/api-probe.mjs`：用 TypeScript 编译器 API，对包根可达的 15 份声明**以及 `cli.d.ts`** 逐个导出比对三件事：

- 导出**名字集合**（含 type/value 两种空间）逐字相同；
- 每个导出的**种类**（function / const / type / class / enum）相同；
- 每个导出**解析后的签名文本**相同（`checker.signatureToString` / 类型 `checker.typeToString`，去参数名之外不做的规范化写进脚本注释）。

基线取 `.superpowers/sdd/round60-baseline/build`（沿用现有冻结构建）。`tests/layering.test.ts` 的 `cli.d.ts` 逐字用例改为调用同一逻辑（或在测试里内联同一比较），并保留「包根 15 份逐字不变」的原门禁——那 15 份是真正的用户契约。

**验收**：`node scripts/api-probe.mjs` 对当前 `main` 与自身基线 PASS；故意把 `parseIfUnchanged` 的实现搬走、`cli.ts` 改为 `export { … } from "./cli-token.js"` 后仍 PASS；故意改一个参数类型则 FAIL（RED 取证）。

### S67-2. 令牌与提交接缝搬出 `cli.ts`

- 新 `src/cli-token.ts`（`@internal`）：`parseIfUnchanged`、`inputDigest`、`openFailure` 的实现与它们唯一的私有类型；`cli.ts` 改为 re-export。
- 新 `src/cli-commit.ts`（`@internal`）：`commit` / `commitWithArchive` / `gateCandidate` / `gateArchiveCandidate` / 锁与发布编排整段搬出；`cli.ts` 只留调用点。
- `RunContext` 与 `ApplyMode` / `ParsedIfUnchanged` 留在 `cli.ts`（`RunContext` 被 `cli.d.ts` 之外的类型引用，搬动只增风险），以参数类型导入的方式被新模块消费。
- 门禁：`tests/layering.test.ts` 的 `cli.ts` 行数棘轮；新模块不得 import `cli.ts`；`api-probe` 全绿。

### S67-3. 写动词搬到 `commands/write.ts`，按动词动态 import

- `runCommand` 的派发改为查表 + `await import()`：`adopt`、`expunge`、`sync`、`prune`、`compact`、`body --to-archive` 等重动词各自模块；`--version` / `--help` 不加载。
- 退出条件（本轮目标，非硬指标）：`cli.ts` ≤ 4,000 行；`--version` ≤ 70 ms（地板所限，不承诺 60）；`ISSUEMD_TEST_TRACE_IMPORTS=1` 证明 `--version` 不加载写模块。
- **不宣称**启动收益超过「不再编译写模块」的部分；现状 77 ms 里模块编译约 40 ms，把写模块移到动态 import 后预期 ~5–10 ms。

### S67-4. W201 建议：先测量，只做等价且可回退的共享

- 第一步不动语义，只**共享**：`validateEvidenceMove` 与 `gateArchiveCandidate` 对同一候选文本各 `parseLedger` 一次，改为候选只解析一次（`candidateParse`）、基线只算一次。
- 第二步（仅在第一步实测后）：若建议的子路径仍占 `check` 的 >40%，把「候选闸门」抽成可注入的只读证明接口，为后续轮次留下明确接缝；本轮**不**改变建议的出现条件。
- 验收：三份真实台账 `check` / `check --json` 逐字相同；`round42-budget` 的「不出现建议」用例仍绿；`check-archive-probe` 的 opens/fullReads 计数不变；同机交替五轮中位数报告。

### S67-5. 测试按契约归并（第一批，机器可判定）

- 把 `refactor-probe.mjs parity` 扩成主 oracle 的用法写进脚本头注释：`round*` 的退役必须同时满足（a）行为差分覆盖该场景，（b）一条具名契约测试存在，（c）隔离副本上的反向验证（把被保护的行为改坏，替代断言必须失败）。
- 第一批只处理**同形场景**：同一夹具构造重复、同一断言表驱动化。每条退役在提交信息里记「旧用例 → 替代用例 → 反向验证」。
- **不按文件数删**，不删仍能捕获真实回归的用例。本轮目标是建立流程与第一批量（≥ 20 条用例归并，测试源码净减 ≥ 1,000 行），不是达成 −50%。

## 非目标（本轮明确不做）

- 不改台账 / 归档 / 模板格式、诊断码、文案、顺序、退出码、`--json` 字段、`nextCommand`、预演令牌。
- 不改 `check` 的全量验证语义；`.idx` 仍只服务读视图。
- 不引入守护进程、socket、batch 入口（已否决，见「目标架构」）。
- 不改 W201 建议的出现条件（本轮只共享解析，不改判定）。
- 不追求单次冷启动 100×。

## 风险与回退

- **api-probe 过宽** → 它比对名字、种类、签名三重；比逐字门禁宽的只有「参数名与 import 形态」。若发现它放行了不该放行的改动，收紧到规范化签名（签名文本已含类型与可选性）。
- **搬家引入运行时环** → `tests/runtime-dependencies.test.ts` 与 `tests/read-commands.test.ts`（解析发射后的 JS）必须全绿；`cli-commit.ts` 只允许向下依赖。
- **动态 import 改变错误时序** → 每个动词在加载失败时回退静态路径不可行（无第二份实现）；改为在测试里钉住「未知动词仍报 usage、已知动词全部可达」，并用全量测试兜底。
- **建议路径共享改坏文案** → `candidateParse` 只在文本完全相等时复用（现有 `gateCandidate` 已有该判断）；差异即回退。

## 与 #286 验收条目的对照

| 条目 | 本轮动作 |
|---|---|
| #288 CLI ≤3,000 行 | S67-2/S67-3 搬迁；本轮目标 ≤4,000 |
| #289 一次完整解析 | S67-4 第一步减少候选重复解析；`close --dry-run` 的 2 次保持 |
| #290 单次扫描 | 不动，复跑确认不回退 |
| #291 68k ≤50 ms | 不动，复跑确认 |
| #292 100 MB check ≤400 ms / RSS ≤256 MiB | 复跑记录 |
| #294 写路径单次解析 | 不变；S67-2 为下一轮统一 `Attempt` 铺路 |
| #295 测试减半 | S67-5 第一批（流程 + ≥20 条归并） |
| #296 skill 自包含 | 不动 |

## 实际结果（2026-12-08 收尾，现查 `git log` 取 HEAD）

| 项 | 计划 | 实际 |
|---|---|---|
| api-probe | 名字/种类/签名 | 追加**非导出别名声明的文本**比对（跟随 re-export，递归 `CommitWithArchiveOptions = CommitOptions & {…}`）。RED：删掉 `CommitOptions.preserveTrailingBlanks` 后 `__commitWithArchiveForTest` FAIL；干净构建 41/41 |
| 写引擎拆分 | `cli-token.ts` + `cli-commit.ts` | 另加 `cli-preview.ts`（`RunContext`/`ApplyMode`/预览令牌与 nextCommand 提示）——cli.ts 每次派发都要它们，放进引擎会让 `--version` 加载提交路径 |
| 写动词 | `commands/write.ts` | 5,033 行；`cli.ts` 7,125 → **369 行**（棘轮 7,125 → 400） |
| 按需加载 | `--version` ≤70 ms | **77 → 62–66 ms**（paired 7 轮；node 自身 36 ms）。静态模块 67 → 52；`reopen-workflow`/`adopt`/`expunge`/`compact-workflow`/`close-workflow` 全部移出 `--version` 图 |
| 测试接缝 | 留在 cli.ts | 移到 `cli-test-seam.ts`，内部 `await import()` 引擎；cli.ts 只 re-export |
| W201 候选解析共享 | 少 1 次 parse | `parseLedger` 32 → 30；真实台账 `check --json` 进程内 677 → 320–340 ms（本机负载 100+，跨构建比值 0.78×；bin 墙钟同向） |
| 测试契约化 | ≥20 条归并 / −1,000 行 | **10 条归并 / −88 行**，并新增 `scripts/retirement-probe.mjs` + 注册表（2 行已验证，每条由"替代用例 + 变异后必须失败"机器判定）。没凑数：剩余候选（`round*` 的 14 个 `fixture(text)` 同形 helper）在下一轮 |

**性能口径（本机 macOS arm64 / Node 24.22.3，7 轮配对，负载 100+ 时的比值）**：`--version` 0.88×、`check` 0.84×、`list` 1.07×、`show` 0.96×。`check` 的收益全部来自 W201 候选解析复用；`list`/`show` 未变，符合预期（它们本来就不跑建议）。**不宣称 100×**；本轮是引擎收敛与启动边界。

**验收**：typecheck 通过；全量 `TZ=UTC npm test` **3,116 通过 / 0 失败**（258 文件）；`api-probe` 41/41；`declarations` 15/15；`parity` 254/254；`growth-gate` 四命令对 round-60 基线全 PASS；真实台账（606 KB）`check --json` 输出 md5 不变、SHA 不变、0 error、无 `.idx`。

**未做（明确留给下一轮）**：`round*` 里 14 份同形 `fixture(text)` 的批量归并（每条都要走 retirement 注册表）；`adopt.ts`（1,477 行）降级；`roundBlocks`/`planAllOpenEvidence` 在 `check` 里的 51 ms 共享；`show` 的启动成本（220 ms 中约 100 ms 是台账诊断）。

**否决记录（供后续轮次引用，不必重新论证）**：batch/常驻服务入口。理由：agent 对单命令延迟不敏感（20 条命令合计约 4–5 秒）；跨请求复用解析要求每请求证明文件未变（本项目已把同尺寸改写、同字节换 inode 当对抗场景），换来"基于陈旧事实写入"这一唯一不可接受的错误面；且引入需要被人监督的常驻进程。100× 只在按字节/按项的场景定义（稀疏归档读、帧比对），已在第六十/六十一轮交付。

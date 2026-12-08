# issuemd #286 第六十九轮：W201 建议的候选检查减到「只算会改变结论的部分」

状态：草案，等待独立审阅。承接[第六十八轮设计](2026-12-08-issuemd-286-round68-design.md)「下一步建议 ①」。#286 保持开放。owner 本轮要求：在预定工作之外多做不需要 owner 判断的工作；有 spec 先派独立子代理审阅再写 plan 与实现；每阶段一笔提交；完成后合入本地 `main`（本轮**未**授权 push）。

## 本轮起点（2026-12-08 现测，macOS arm64 / Node 24.22.3，负载约 5）

`check` 的 CPU 剖析（200 µs 采样，起点 `main` 构建）：

| 台账 | 总 CPU | `archiveBodyAdvice` 子树 | 其中 `gateArchiveCandidate` | `validateEvidenceMove` | 建议最终结果 |
|---|---|---|---|---|---|
| 真实 `issue-20261124.md`（606 KB，归档文件缺失） | 568 ms | **257 ms（45%）** | 120 ms | 91 ms | 两条都是「trimmed copy」——`probeArchive` 在**最后一步**拒绝 |
| 同一台账的 scratch 副本，`sync --archive-lost` 之后（归档健康：无指针依赖缺失归档） | 739 ms | **370 ms（50%）** | 211 ms | 103 ms | 两条都是「move older rounds out」 |

另外两份真实台账（`cafe_dogfooding/issue-20261119.md`、`orca_archived_files/issue-20261023.md`）当前无 W201，但它们的归档文件同样缺失（测试者归档不在范围内，见记忆）。只有 CLI `check` 计算 W201 建议（`cli.ts` → `checkBodyAdvice`）；`list/show/counts` 不计算。

## 三个可逐字证明的事实

1. **建议的每一道关都是纯的「拒绝 → undefined」**，整个 `archiveBodyAdvice` 包在 `try { … } catch { return undefined }` 里。各关之间没有可观察的副作用（读文件、缓存填充、`testStage` 测试钩子除外）。所以在同一组输入上**重排这些关不改变返回值**——只要每道关的输入在重排后仍然就绪。
2. **建议只读候选检查的 `errors`。** `gateCandidate` 返回的 `warnings`、`introducedWarnings`、`report` 在建议路径里都不被读取（建议只看 `"code" in gated`、`gated.newLines`）。`gateCandidate` 对候选调用 `checkParsedLedger(parsed, file)`（无 options：无 archive、无 `expungeTargetDir`、无建议回调）。
3. **候选检查里的 error 全部来自廉价的结构遍。** 逐函数核对 `src/ledger-check.ts`（`errors.push` / `code: "E…"`）：解析阶段的 `ledger.errors`、`checkHeadings`（E109/E110/E123）、E121 循环、E131（`inventoryCriteriaItemsRecords(parsed).problems`）、`checkStatusBlock`（E112）、`checkDuplicateIds`（E103）、E104 循环、`checkBodies` 的 E101/E102/E105/E106/E107/E111、`checkRows`（E112）、E133（`expungedIds`/`skippedIds` 的 problems）、`safeCount` 的 E109。其余——`checkBodies` 每正文的标签/判据/围栏分析（W2xx）、`checkBodySize`、`checkDuplicateSummaries`、`checkAppendix`、`checkGuide`、散文引用块（W271/W282，含 `missingProseReferences`）、W265、`checkHashes`、W267、`inventoryExpungeTo`、`checkArchiveMarkers`、`checkEvidenceEntries`、close-note 清点（W273）、W284/W286/W274——只写 `warnings`（或 `notes`）。

## 切片

### S69-1 先跑最便宜的拒绝（重排，逐字等价）

`archiveBodyAdvice` 现在的顺序：`planEvidenceMove` → `loadSource` → `planEvidenceCandidate` → `validateEvidenceMove`（候选解析 + 预留号）→ `gateArchiveCandidate`（候选整册检查）→ `conservationProblem` → `probeArchive`。

改为：`planEvidenceMove` → `loadSource` → `planEvidenceCandidate` → **`probeArchive(loaded.path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings })`** → `validateEvidenceMove` → `gateArchiveCandidate` → `conservationProblem`。

- `probeArchive` 的输入（`loaded.path`、`ledger`、`frames`、`siblings`）在 `planEvidenceCandidate` 之后全部就绪，不依赖候选检查的结果。
- 等价性：事实 1。`probeArchive` 只读（`archiveWriteLocation` 的 `lstat`/目录列举 + 只读打开归档扫描帧头）；它抛出的异常与原来一样被 `catch` 吞掉。
- **预期**：归档被阻断的台账（三份真实台账的现状）每条 W201 省掉候选解析 + 候选整册检查 + 预留号比较；真实 606 KB 台账 `check` CPU 约 −45%。

### S69-2 候选检查只算 error（建议专用，逐字等价）

- `checkLedgerWithIndex(parsed, file, options, scanBody?, scope: "full" | "errors" = "full")`（该函数已是 `@internal`，不进公开声明）。`scope === "errors"` 时跳过事实 3 列出的**只写 warnings/notes** 的遍；`checkBodies` 收到同一 scope，循环里只保留 E101/E105/E106/E111 与循环外的 E107/E102。
- `gateCandidate` 新增内部选项 `candidateScope?: "errors"`（`CommitOptions` 不在包根 15 份声明闭包里——实现前用 `api-probe` 确认；若在，则改为 `@internal`）。在 `"errors"` 下：`checked.warnings` 只含解析阶段 warnings，**`introducedWarnings` 与 `warnings` 不可信**——返回值类型在该选项下把二者标为 `never[]`/省略（实现时选择让 TS 阻止误用的写法），并且只有 `archiveBodyAdvice` 传它。
- **结构门禁（防漂移）**：新增测试，从 `src/ledger-check.ts` 源码里取出所有被 `scope === "errors"` 跳过的函数/块（以显式列表 `ERRORS_ONLY_SKIPS` 维护），断言其中**没有** `errors.push` / `code: "E`。将来有人往被跳过的遍里加 error，测试失败并指名。
- **等价测试**：对四份 fixtures、`ISSUEMD_REAL_LEDGERS` 指定的真实台账、每份台账的每条 W201 候选（用 `planEvidenceMove` + `planEvidenceCandidate` 生成）以及 2,000 份随机生成的小台账（含错误形态：重复 id、无行正文、标题不一致、状态块错位、E131/E133 标记），断言 `scope: "errors"` 的 `errors`（排序后、深比较）与 `"full"` 的 `errors` 相同。变异：在一个被跳过的遍里加一个 `errors.push`，结构门禁必须失败；把 E106 判定挪进被跳过的块，等价测试必须失败。

### S69-3 预留号：先用第三十八轮的「独立段」证明（建议专用）

- `freeingPlans`（`compact`/`compactionReport` 路径）已经先调用 `movesFreeNothing(ledger, runs)`：每段独立（前后无未闭合的扫描器状态、段内无标题/引用表行/链接定义/`issuemd:` 标记/close-note）时，**不解析候选**就证明不释放任何预留号；证明不成立才做整册比较。
- `archiveBodyAdvice` 在调用 `validateEvidenceMove` 前先判 `movesFreeNothing(ledger, plan.runs.map((run) => ({ ...run, key: id })))`；成立则跳过 `moveReservations`（读归档的预留事实）与 `freedIdsWithArchiveFacts`（两次整册 `allocation`），只做 `conservationProblem`（早检）与候选解析（交给 gate 复用）。**写路径 `body --to-archive` 不变**（它要 `moveReservations` 的 `warning`）。
- 等价性：`movesFreeNothing` 为真 ⇒ `freedIdsWithArchiveFacts(ledger, after, facts, appended) === ""`，这正是第三十八轮 §4.4 的结论，且 `compact` 路径已经依赖它（`round38` 测试组）。归档侧事实在比较的两侧相同（`facts` 同时进入 before/after），只有 `appended` 是新增，所以只会让「释放」更少，不会更多。
- 唯一的可观察差异面：原路径里 `moveReservations` 读归档抛 I/O 异常 → 建议回落为 trimmed。新路径跳过该读，但 S69-1 已把 `probeArchive` 放在前面，它对同一归档做只读扫描，读失败返回 refusal → 同样回落。实现时用测试覆盖「归档不可读」形态（权限 000 的归档）两条路径结果相同。

### S69-4 `.idx` 默认值的复测（只测量，不改默认）

owner 上轮：「等机器空闲再复测」。本轮负载约 5（上轮 8.5–17，前几轮 100+）。用 `paired-bench` 对 `.idx` 开/关（`archive-index-config` 的开关）在第六十轮的 95 MB 夹具与真实台账 scratch 副本上测 `show`/`list`/`find`/`read --archived`，只报比值与负载，写进 handoff 的「等 owner」项，**默认值不动**。

### S69-5 其余不需要 owner 判断的工作（按剖析结果决定，做多少记多少）

候选（实现前先测，收益 < 3% 墙钟或无法逐字证明的放弃并记录）：

1. `compactionReport → planAllOpenEvidence` 与 W201 建议对同一 id 各算一次 `planEvidenceMove`（第六十八轮因「只省几 ms」撤销；S69-1/2/3 之后占比变大则重新评估）。
2. `checkBodies` 里每正文 `labelBlocksIn` / `criteriaBoundaryHints` / `criteriaCandidates` 的重复派生（`labelBlockAt` 被反复调用）。
3. handoff 历史段落的压缩不做（文档减量不在本轮范围）。

## 非目标

- 不改任何输出字节、退出码、诊断文案、JSON 形状、写路径行为；不动包根 15 份声明。
- 不做「每正文增量检查」的通用框架：S69-2/3 已覆盖建议路径；通用增量检查需要把 `checkBodies` 的全局输入（链接定义、引用表、围栏/注释/HTML 掩码、预留号上限、close-note 保护行）全部建成可失效的依赖，留给以后，并写进 handoff。
- 不 push（本轮未授权）。

## 验收

- typecheck（含 `noUnusedLocals`）；全量 `TZ=UTC npm test`；`test-inventory compare` 对本轮起点 0 丢失；`retirement-probe`；`api-probe` 15/15 + `cli.d.ts`；`parity` 254；`growth-gate`。
- `real-ledger-probe` 三份真实台账逐字相同、SHA 不变、无 `.idx`；另对**健康归档的 scratch 副本**跑同一探针（W201 建议走完整条路径）。
- 配对基准（起点构建 `.superpowers/sdd/round69-base/build`）：`check` 真实台账与健康副本，只报比值与负载。

## 风险

- S69-2 的「跳过遍」列表随将来改动漂移：由结构门禁 + 等价测试守住。
- S69-3 依赖 `movesFreeNothing` 的正确性：它已是 `compact` 的生产路径；等价测试额外对每条候选断言「`movesFreeNothing` 为真 ⇒ `freedIdsWithArchiveFacts` 为空」。

## 独立审阅处置（优先于正文）

1 个独立子代理审阅：0 BLOCKER / 6 IMPORTANT / 5 NIT。

| # | 级别 | 发现 | 处置 |
|---|---|---|---|
| 1 | IMPORTANT | 「只有 `check` 计算 W201 建议」不对：`commands/write-shared.ts` 的 `withBodyBudget` 也为 `body`/issue-edit 写的 stderr 调用 `archiveBodyAdvice`（无 baseline、无 siblings、无 `normalized`，于是 `gateCandidate` 还对源台账整册重检一次只为算建议不读的 `sourceWarnings`） | 采纳。范围改为「`check` 与写动词的 W201 建议」；写动词 stderr 逐字不变由 parity 与全量测试守住；建议专用闸门在只算 error 时**不再**为 `sourceWarnings` 重检源台账（额外收益） |
| 2 | IMPORTANT | S69-3 会把 `tests/check-archive-probe.test.ts` 的 `opens: 4` 变成 3（该夹具 `movesFreeNothing` 为真） | 采纳。改为 3 并在用例里写明原因；新增第二个夹具（段内 `#N` 只被段外散文之外的东西保留，`movesFreeNothing` 为假），仍断言独立预留号读取（4 次打开） |
| 3 | IMPORTANT | `moveReservations` 从不抛异常（不可读 → 空事实 + warning），S69-3 的差异面推理写错 | 采纳。正确推理：归档不可读时旧路径以空事实继续，最终由 `probeArchive` 的 `readError` 拒绝 → trimmed；新路径 S69-1 先探针，同样拒绝。权限 000 的测试在 root 下无意义：测试里遇 root 跳过 |
| 4 | IMPORTANT | `checkParsedLedger` 的返回类型推断自 `checkLedgerWithIndex`，写在冻结的 `ledger-check.d.ts` 里 | 采纳。不提前 return、不改局部变量类型、只用条件跳过；`scope` 是 `checkLedgerWithIndex` 的位置参数（该函数 `@internal`），不进 `Options` |
| 5 | IMPORTANT | 结构门禁按函数名取代码看不到大多数内联块；`errors` 还能经参数或解构间接写入 | 采纳。被跳过的内联块用 `// errors-scope: skip` … `// errors-scope: end` 标出，门禁要求块数等于登记数、块内及被跳过函数内**不出现标识符 `errors`**；另加全仓门禁：`ledger.ts`/`ledger-check.ts` 之外的运行时代码不写 `.errors` |
| 6 | IMPORTANT | `candidateScope` 放进 `CommitOptions` 会经 spread 泄漏给写路径，`CommitWithArchiveOptions` 还进 `cli.d.ts` 面 | 采纳。新增专用 `adviceGate(...)`（`cli-commit.ts` 内部导出），只返回 `{ newLines } | CliResult`；`gateCandidate` 的选项类型不变 |
| 7 | NIT | 只算 error 假设被跳过的遍不抛异常 | 采纳。写入假设；等价测试对每条候选断言 full scope 不抛 |
| 8 | NIT | S69-1 收益高估：可省的是 gate + validate ≈ 211/568 ≈ 37% | 采纳，以实测为准 |
| 9 | NIT | 事实 2 漏了 `cli-commit.ts:357` 的源台账重检 | 并入 #1 |
| 10 | NIT | S69-3 仍要解析候选；节省 = 预留号读取 + 两次 `allocation` − `movesFreeNothing` 自身；测试应含归档散文、高水位标记、载荷内 `#N` | 采纳：先测；测试按此补形态 |
| 11 | NIT | 先测 S69-2 的实际占比再做，沿用 < 3% 放弃规则 | 采纳：顺序改为 S69-1 → 测 → S69-3 → 测 → S69-2（若剩余候选检查中 warning 遍占比 ≥ 3% 墙钟） |

## 实现后的独立审查处置

第二个子代理审查实现 diff（`main..refactor/286-round69`）：0 BLOCKER / 3 IMPORTANT / 5 NIT。它独立复核了探针单调性、子集关系（帧键与指针 id 都是对 `plan.id` 的字符串相等）、`movesFreeNothing` 捷径、errors scope 与 15 份声明逐字不变，并用起点构建对「归档已删、只剩 #2 自身指针」形态做了 `check --json` 与 `body --dry-run` 的差分（逐字相同）。

| # | 级别 | 发现 | 处置 |
|---|---|---|---|
| 1 | IMPORTANT | 没有测试钉住依赖指针集合的探针顺序（只有硬链接、外来头这类与指针无关的拒绝） | 采纳：`round69-advice.test.ts` 新增同 id 指针 + 健康归档（建议移动）、同 id 指针 + 归档缺失（第二次探针拒绝）、他 id 帧缺失（第一次探针在规划候选前拒绝：0 次 `plan-evidence-candidate`、1 次检查、1 次解析）。删第二次探针、删第一次探针两种变异各使一条失败。为此给 `planEvidenceCandidate` 加了 `testStage("plan-evidence-candidate")`（与 `check-parsed-ledger` 同类的测试钩子，非测试模式下只是一次环境变量判断） |
| 2 | IMPORTANT | 默认运行下「每条建议候选」覆盖为空（四份 fixtures 都没有可移动轮次） | 采纳：生成语料改为三轮，并加第二代（第一代候选已含 evidence 指针，再追加一轮）；对每个源与每条候选同时断言 S69-3 性质与 S69-2 errors 相等；无条件要求候选 > 600、带指针源的候选 > 100 |
| 3 | IMPORTANT | 设计承诺的「不可读归档」测试缺失 | 采纳：`chmod 000` 的归档 → trimmed、1 次检查；root 或 Windows 跳过；`finally` 恢复权限 |
| 4 | NIT | 结构门禁只认 `\nfunction`，漏 `export function` 与箭头常量；跨模块写入只认 `.errors.<mutator>(` | 采纳：识别 `export function` 与顶层箭头常量；另禁止 `ledger.ts`/`ledger-check.ts` 之外出现裸 `errors.<mutator>(`（解构写入的惯用法）。读取报告的 `errors` 不受限 |
| 5 | NIT | `closeNotes` 只在跳过块内赋值，`checkArchiveFile` 在有 archive 选项时会读 | 采纳：errors scope 收到 archive/archiveSource/expungeTargetDir/建议回调任一选项即抛错（测试覆盖），以免静默丢输出 |
| 6 | NIT | 「被跳过的遍不抛异常」只由语料守护 | 由 #2 扩大的语料覆盖（每条候选都跑 full scope） |
| 7 | NIT | `paired-bench --base-env/--cand-env` 接受无 `=` 的值 | 采纳：exit 2 |
| 8 | NIT | 设计写 2,000 份生成台账，测试是 1,500 | 以测试为准：1,500 份变异台账 + 600 份生成正文（两代，约 1,800 条候选） |

## 结果

见 handoff「第六十九轮」。要点：真实 606 KB 台账 `check` 0.57×（对照本轮起点，负载约 7.5），健康归档副本 0.73×，触发建议的 `body --dry-run` 0.71×；四份台账 68/68 读输出逐字相同；`.idx` 开/关：只有读已归档正文受益（4.8–5.1×），其余命令无差别。

# 第七十二轮设计：新核心按命令族切换（方案 B）的第一程——黄金语料、按需诊断、线性散文扫描、启动打包

状态：草案，待独立审阅。承接[第六十七轮单一引擎](2026-12-08-issuemd-286-engine-consolidation-design.md)与[第七十轮](2026-12-08-issuemd-286-round70-design.md)。#286 保持开放。

## 1. 意图

owner 本轮目标（原话转述）：保留全部功能的前提下删掉约一半无用代码与无意义重复测试；各方面性能（CPU、内存、延迟、吞吐）朝 100× 推进；形成可量产、生产可部署、技术债最小、尽量不需要人干预的架构，并为后续扩展留好结构。「减半」「100×」是目标不是硬限制。owner 已选方案 B：新核心并行建、按命令族整体切换，每次切换用逐字差分验证并在同一笔提交里退役旧路径与被覆盖测试；同意 esbuild 作为 devDependency（实测收益 ≥15 ms 才采用）；同意以黄金语料 + 自动变异验证为主 oracle 批量退役 `round*` 用例。Windows CI 修复等重构完成后再做。

## 2. 起点实测（本机 macOS arm64 / Node 24，负载 7–8，现构建）

| 项 | 值 |
|---|---|
| 运行时源码 | 84 文件 / 30,942 行 |
| 测试 | 262 文件 / 43,202 行；`round*` 147 文件 / 26,419 行（61%）；进程内 `run(` 调用约 3,982 处 |
| 真实 650 KB 台账 `check` | 约 290 ms / RSS 120 MB |
| 同台账 `list`（纯文本） | 约 210 ms / RSS 98 MB；其中 `issueReadDiagnostics` 127 ms |
| `--version` | 63 ms（`node -e 0` 33 ms）；`NODE_COMPILE_CACHE` 无显著收益（59 ms）——开销在 52 个模块的解析/链接，不在编译 |

`list` 的剖析：127 ms 的诊断中，`checkBodies` 45 ms、`missingProseReferences`→`proseScan` 36 ms、`multilineInlineCodeRanges` 26 ms、`criteriaBoundaryHints` 19 ms、`bodyVisibility` 18 ms。但纯文本 `list` 只消费 `report.errors`（`structureNote`），`counts` 文本只消费 `errors` + `counts`，`show` 只消费 `errors` 与选中 id 的 W268/W281/W290。**读命令在为它们不输出的 warning 付全价**——这是依赖方向问题，不是常数问题。

另：本机 `dist/` 曾停在 12-07 的构建（全局 `issuemd` 是 npm link 到它）。本轮已重建；收尾规则保持「每轮末重建 dist」。

## 3. 目标架构（终局，分多轮到达）

```
bin → cli（argv → 用例 → 渲染）── 按命令族动态加载（单文件 bundle/族）
          │
          ├─ 读用例：声明「我输出哪些事实」→ FactDemand
          ├─ 写用例：产出 EditPlan → 统一执行器（预演/令牌/提交/回执）
          ▼
   LedgerDocument（稳定字节快照）
          ├─ ParseIndex：表行/区段/正文/指针（已存在）
          ├─ BodyTokens：每正文一次线性词法（围栏/行内代码/注释/HTML/链接/引用）
          └─ RuleRegistry：每条诊断规则声明 code、依赖的事实、输出顺序槽位
   ArchiveCodec：帧语法 + descriptor 流（读/查/写共用）
```

- **一个事实只算一次、只在被需要时算。** 读命令按输出声明需求；`check` 需求全集。规则的输出顺序由注册表固定槽位决定，与计算顺序解耦，所以「只算一部分」不改变出现的诊断的顺序。
- **不做**：常驻进程、batch 入口、跨进程诊断缓存（第六十七、六十八轮已否决，理由不变：冷启动地板约束收益上限，且引入持久状态与人工介入面）。不改任何持久格式、诊断码、文案、顺序、退出码、`--json` 字段、令牌、`nextCommand`。
- **100× 的口径**：单进程冷启动地板（33 ms）使端到端单命令 100× 不可能；100× 只在「命令自身工作量」与随规模增长的负载上定义（大台账、大归档、高命中搜索）。每项报告同时给端到端与工作量两个数。

## 4. 本轮切片

### S72-0 黄金语料（主 oracle）与规模夹具

**问题**：`refactor-probe parity` 只有 254 个比较、4 种源文本；`retirement-probe` 一条一条退役，第七十轮起累计 31 条。要批量退役 `round*`，需要一个覆盖「测试实际驱动过的全部 CLI 场景」且不依赖被退役测试本身存在的 oracle。

**做法**：

1. **采集**（`ISSUEMD_GOLDEN_HARVEST=DIR`，仅测试构建生效，由 `run()`/`runForBin()` 入口包裹）：每次进程内 CLI 调用记录 `argv`、stdin、相关环境变量（`ISSUEMD_TEST_DATE`、`TZ`、`ISSUEMD_ARCHIVE_INDEX`、`ISSUEMD_METADATA` 等白名单；出现 `ISSUEMD_TEST_FAULT`/`ISSUEMD_TEST_HOLD`/`ISSUEMD_TEST_LOCK_AGE_MS` 等故障/时序钩子的调用**不采集**）、调用前 argv 中每个已存在路径所在目录的普通文件字节（台账、归档、兄弟文件，上限 2 MiB/文件）、以及当前测试名（bun 的 `expect.getState` 不可用时由测试 preload 注入）。采集只读，不改变返回值；采集失败不影响测试。
2. **归一化与去重**：把调用目录改写为 `$CASE/`，绝对路径参数改为相对路径；按（argv、stdin、文件字节、环境）内容哈希去重。
3. **录制**（`scripts/golden.mjs record BASE_BUILD`）：对每个场景在新临时目录重建文件，用冻结基线构建以子进程跑一次，记录 exit、stdout、stderr（路径归一化为 `$CASE`）以及运行后目录内全部文件字节（新增/删除/修改）。同一场景跑两次结果不同的（时间、pid、inode 相关）标记为非确定并排除，原因计数打印。
4. **校验**（`scripts/golden.mjs verify [BUILD]`，默认 `.dist-test`）：逐场景比对；提供 `--only`、`--jobs N` 并行。加入 `npm test` 之后的 CI 步骤。
5. **存储**：语料按场景存为 `golden/cases/<hash>.json`（gzip 后的单一 `golden/corpus.jsonl.gz` 二选一，实施时以仓库体积 ≤5 MB 为准选择）；记录每个场景来源测试名（`sources`），用于退役判定。
6. **规模夹具**：`scripts/scale-fixture.mjs` 生成 0.6/5/20 MB 合成台账（结构仿真实台账：表 + 正文 + 散文引用 + 围栏 + 注释 + 判据），确定性种子；`paired-bench` 增加 `--work` 口径（进程内计时，剔除启动）。

**验收**：`verify` 对当前 HEAD 自身 0 差异；对一个故意变异（例如改一条 warning 文案）报差异；非确定场景数与原因列出；采集模式下全量测试通过（采集不改变行为）。

### S72-1 按需诊断：读命令只算它输出的事实

- 新增 `CheckScope = "full" | "errors" | { errors: true; criteriaFor: ReadonlySet<string> }`（`@internal`，不进包根声明）。
- `list`（未带 `--with-body`、无需归档 close-note 诊断时）、`counts`（文本模式）、`show`/`read`（无归档 close-note 诊断时）改用窄 scope；`counts --json`、`list --with-body`、`check` 维持 `full`。
- `criteriaFor`：`checkBodies` 的判据边界提示（W268/W281/W290）只对集合内 id 计算并保留；其余 warning 块照 round69 的 `errors-scope: skip` 标注跳过。
- **等价门禁**（扩展 round69 的 `round69-equivalence`）：在 fixtures、真实台账（只读）、1,500 份生成台账上，`窄 scope` 的 errors 与 full 的 errors 逐项相同；`criteriaFor` 的 W268/W281/W290 与 full 中这些 id 的同码 warning 逐项相同；读命令 stdout/stderr 由黄金语料兜底。
- **预期**：真实台账 `list` 210 → ≤110 ms，`show` 同量级下降。

### S72-2 散文扫描线性化

`scanProse` 对每个 `#N` 命中调用 `externalLedgerContext`→`nearestMention(prose.slice(0, column))`，`nearestMention` 在前缀上跑 3 组正则——每行 O(命中数 × 行长)；每行还对整个 `before` 跑 `mentionInScope` 的 3 个正则。另外 `proseText`、`protectedLines`、`searchable` 是整册三份行副本。

- 每行一次性求出全部 mention（三种来源合并，按 index 排序）与「作用域终止点」（`；另/见…`、`。`、`[.!?](?=\s)` 的位置），然后对命中按列单调推进指针：O(行长 + 命中数)。
- 行副本：只为含 `#` 或含 mention 关键词的行构造 `searchable`；其余行共享原串。
- `possessiveMentions` 的 40 字符窗口语义、`COMMON_ASCII`、`LEDGER_FILE_TOKEN` 的 token 切分语义逐字保留。
- **等价门禁**：新旧实现并存于测试中（旧实现拷入测试文件作为 oracle），在 fixtures、真实台账与 5,000 份生成行（随机组合 mention、`#N`、句号、分号转折、反引号、注释）上 `references` 逐项相同；然后删除旧实现。

### S72-3 正文扫描融合

`checkBodies`、`bodyVisibility`、`multilineInlineCodeRanges`/`inlineCodeSpanEnds`、`criteriaBoundaryHints` 对同一正文切片各自重新扫描反引号、注释、围栏。

- 以正文切片（同一 `lines` 数组身份）为键，一次求出 `fenced`、反引号 run 表（行、列、长度）与段落边界；`inlineCodeSpanEnds`、`multilineInlineCodeRanges`、`inlineCodeRanges` 复用该表。
- 先剖析确认融合后的收益；只交付等价且可测的部分（门禁同 S72-2 的新旧并存差分）。

### S72-4 启动：按命令族打包（先测量）

- esbuild（devDependency）把 `bin` + 读族、写族、维护族分别打成 ESM chunk（`splitting: true`），`dist/src/*.js` 与 `.d.ts` 保持不变（包根 API 仍由 tsc 产物提供；bin 改指 bundle）。
- 采用条件：`--version`、`list`、`check` 的冷启动中位数各降 ≥15 ms；包根 15 份声明逐字不变；`api-probe` 通过；离线 `npm pack` 安装后 bin 可用；`ISSUEMD_TEST_TRACE_IMPORTS` 测试改为断言 chunk 加载集合。未达标则记录数据、不采用。

### S72-5 用黄金语料批量退役测试

- **可退役判定（机器）**：一个测试用例可退役，当且仅当（a）它的每次 CLI 调用都在语料中（`sources` 含该测试名），（b）它不调用除 `run`/`runForBin`/spawn bin 以外的内部 API，也不设置故障/时序钩子，（c）它的断言只涉及 CLI 结果与文件字节（静态扫描：测试体内无 `__test*`、`import(...)` 内部模块、计数器/阶段钩子）。
- **变异验证（自动）**：对每个候选文件，`retirement-probe` 的 scratch 机制改为「变异运行时 → 重建 → 跑 `golden verify --only <该测试的场景>`」：从一组通用变异（翻转一个诊断码、交换两条诊断顺序、改一个退出码、改一处写入字节）中，至少有一个使该测试原来能抓到、且语料也能抓到；做不到的不退役。
- 退役以文件内用例为单位，写入 `scripts/retirements.json`（新增 `oracle: "golden"` 字段）；`test-inventory compare` 报「丢失」时必须全部能在 retirements 中找到。
- **目标**：`round*` 测试行数 −50% 方向，按证据报告实际值；故障注入、并发、锁、崩溃恢复、Windows 门禁、内部 API 契约测试全部保留，并按契约族归档（不在本轮强制改名搬家）。

### 后续轮次（本轮只定入口条件，不实施）

- **S73 统一写执行器**：每个写动词 = `plan(input, snapshot) → EditPlan | Refusal`；执行器负责预演 diff、令牌、锁、提交、回执。入口条件：S72-0 语料覆盖全部写动词的预演+应用对。
- **S74 归档编解码收敛**：`archive-file`/`archive-index`/`archive-body`/`archive-lost`/`archive-edit-plans` 共享一个帧 codec 与 descriptor 读取器。
- **S75 词法表全量化**：`scan`/`hash-scan`/`body-scope`/`markdown-comments`/`size-scan` 的各自变体（列表项 `1[.)]` vs `\d{1,9}[.)]` 等既有差异）以带参数的同一词法表表达，差异作为显式选项保留。

## 5. 非目标

不改持久格式、公开 API 与 15 份包根声明（逐字）、CLI 字节、诊断、退出码、令牌；不引入运行时依赖；不做常驻/缓存；不修 Windows CI（owner 已排在重构之后）；不碰真实台账（只读，SHA 不变，无 `.idx`）。

## 6. 风险与回退

- **语料采集改变行为**（额外读文件触发 `testStage` 计数）：采集发生在 `runCommand` 之外、钩子计数之前后都不调用 issuemd 模块，只用 `node:fs`；采集模式下全量测试必须全绿，否则改为只采集不计数的测试子集。
- **语料体积**：去重后超过 5 MB 时，只提交被退役测试对应的场景，其余场景在 CI 中从当轮测试重新采集（verify 时与基线构建差分）。
- **窄 scope 漏 error**：沿用 round69 的结构门禁（跳过块内不得出现 `errors` 标识符，递归检查被调函数）+ 生成台账等价测试。
- **散文扫描改写语义漂移**：旧实现作为测试内 oracle 保留到生成差分通过；任一差异即停。
- **打包破坏安装**：bin 指向 bundle 前先过离线 `npm pack` 安装测试；未达标不采用。

## 7. 验收（每切片 + 本轮末）

typecheck；`TZ=UTC npm test` 全绿；`ISSUEMD_TEST_PLATFORM=win32` 全量 0 失败；`golden verify`；`test-inventory compare` 0 未登记丢失；`retirement-probe` self-test；`api-probe`；`parity`；`growth-gate`；`real-ledger-probe`（三份真实台账 + 健康副本）逐字相同、SHA 不变、无 `.idx`。性能报告：真实台账与 0.6/5/20 MB 合成台账上 `check`/`list`/`show`/`counts`/`find` 的端到端中位数、工作量中位数与峰值 RSS，对照本轮起点构建（`.superpowers/sdd/round72-base/build`）。

## 8. 留给实施者的判断

- 语料存储格式（逐文件 vs 单 gz）按体积定。
- S72-3 的融合范围以剖析为准，收益 <5% 的部分不做。
- S72-4 的 chunk 划分按 `--version`/读/写/维护四族起步，按实测调整。

## 9. 独立审阅处置（优先于正文）

独立子代理审阅：3 BLOCKER / 6 IMPORTANT / 3 NIT，全部采纳如下；owner 不在场，第 10 节问题按实施者判断裁定并记入 handoff 供复核。

| # | 结论 | 处置 |
|---|---|---|
| B1 | `list --json`、`show --json`（含 `--label`）经 `diagnosticsField` 输出全部 warning | 窄 scope 仅用于：纯文本 `list`（无 `--with-body`）、`counts` 文本、`show` 文本/`--body-only`（非 JSON）。所有 `--json` 形式维持 `full`。 |
| B2 | 令牌含 `ledgerIdentityDigest(realpath, parent)`，重放目录不同则预演输出与应用令牌都变 | 采集时为每个路径参数记录原身份摘要；重放时把 argv 中令牌里的原摘要替换为重放路径的摘要，输出里把重放摘要归一为 `<ID>`。记录与校验都做「同场景跑两次」确定性检查。 |
| B3 | 进程内 `-` 读 `readFileSync(0)`，`run()` 处无法采集 stdin | 含 `-` 路径参数或 `--*-file -` 的调用不采集；对应测试不进入退役候选。 |
| I4 | `searchable` 只为部分行构建不安全（`hashRepairRanges` 跨行状态、`tagOpen`） | 删去该优化。 |
| I5 | 逐行线性化 `nearestMention` 有前缀截断、前瞻、行尾锚定、`inherited` 时序等陷阱 | 改为**精确单调快路径**：若整行 `prose` 既不含 `台账`/`ledger`（不分大小写）、也不含 `.md`、也不含 `的`，则任何前缀都不可能产生 mention 或行尾 `ledger` 回退，`externalLedgerContext` 必为 `inherited`，跳过逐命中调用；否则走原实现。新旧并存差分仍做（生成器加入未配对反引号、`#` 前的句点、注释内 `#`、跨行 span）。另：`multilineInlineCodeRanges` 在 `scanProse` 内算了两次（直接 + `hashRepairRanges` 内），按同一 `lines` 身份共享一次。 |
| I6 | `criteriaFor` 的等价门禁太弱；需要拆分而不是嵌套块；`show` 须传规范化 id | `checkBodies` 内把 W268/W281/W290 所需的共享前置（`fenced`/`visibility`/`sourceBlocks`）提到 `full \|\| criteriaFor.has(id)` 条件下，其余 warning 仍在 `full` 下；round69 的「跳过块不含 `errors`」门禁改为解析块配对（支持新增块）。等价语料用**黄金语料采集到的全部测试台账**（数千份真实形状，含大量 W268/W281/W290）加 fixtures 与生成台账。`show` 传 `index.findRow(id)` 的规范 id。 |
| I7 | bun 无 `expect.getState`；preload 无法包裹具名导入的 `test` | 在 `run()` 入口同步取栈，找第一个 `*.test.ts` 帧（文件:行），再静态解析该文件把行映射到包围它的 `test(`/`it(` 调用。映射不到的调用不归属任何测试（不贡献退役资格）。spawn bin 的测试本轮不进入退役候选。 |
| I8 | 符号链接/权限位/缺父目录、`.idx`（含 dev/ino/mtime）、锁文件年龄、日期、平台/临时目录环境、`/var` 与 `/private/var`、`chdir`、`fixtures/` 整目录 | 目录内出现符号链接、非 0644/0755 文件、`.idx`、`.lock` 的调用不采集；记录与校验固定 `ISSUEMD_TEST_DATE=2026-12-08`（测试已设时用其值）与 `TZ=UTC`；白名单加入 `ISSUEMD_TEST_PLATFORM`、`ISSUEMD_TMP`；路径归一同时替换 realpath 与原路径两种写法；相对路径按调用时 `process.cwd()` 解析；只采集 argv 路径所在目录中与台账同 stem 的文件（`<stem>.md`、`<stem>.archive.md`、同目录下 argv 直接点名的其他文件），不整目录采集。绝对→相对改写损失的「绝对路径」覆盖由保留的非退役测试承担。 |
| I9 | 打包改变 `--version` 的 `(build: …)` 与 `VERSION` 查找 | `--version` 的构建路径本就随安装位置变化，允许指向 bundle 目录；`VERSION` 查找必须仍返回 `0.1.0`（加测）。`.dist-test` 同样产出 bundle，spawn 测试覆盖它。 |
| N1–N3 | `read` 不调诊断；`list` 无 `--with-body` 不带归档选项；`counts` 先于跳过块 | 从 S72-1 删去 `read`；其余记录。 |

## 10. 审阅提出的问题与本轮裁定（实施者判断，待 owner 复核）

1. **预演→应用对是否进语料**：进，按 B2 的令牌重写方式。S73 入口条件据此成立。
2. **测试↔场景映射**：栈帧 + 静态 `test(` 解析；spawn-only 测试本轮不退役。
3. **`--version` 的构建路径可变**：可变（安装位置相关，非契约）；版本号不可变。
4. **符号链接/特殊权限/`.idx`/锁**：排除，不建模。
5. **日期与时区**：记录与校验固定。
6. **W268/W281/W290 密集语料**：由采集的测试台账提供。

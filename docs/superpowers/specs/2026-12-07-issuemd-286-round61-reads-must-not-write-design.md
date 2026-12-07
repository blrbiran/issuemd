# issuemd #286 第六十一轮：读路径不跑写路径、归档只读索引、事实单一所有者

状态：设计草案（待独立审阅）。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)（下称「总方案」）与[第六十轮设计](2026-12-07-issuemd-286-round60-architecture-design.md)。#286 保持开放。

## 本轮起点（2026-12-07 现测，macOS arm64 / Node 24.22.3，`dist` 由当前 `main` 构建）

**真实台账**（`/tmp/recheck` 三份只读副本：555 KB / 5,280 行、331 KB / 3,592 行、186 KB / 1,640 行）：

**计时口径**：下表「bin 墙钟」是真实 `bin/issuemd.js` 子进程，含 Node 启动；「进程内」是导入后在 `run()` 内计时，只用于分解，不与 bin 墙钟混用。

| 命令（555 KB 真实台账） | bin 墙钟 | 分解（进程内） |
|---|---|---|
| `check --json`（默认） | 0.56–0.60 s | `checkLedgerWithIndex` 温态 44–66 ms；建议路径 ~330 ms |
| `check --json`（`ISSUEMD_NO_ADVICE=1` 实验补丁） | 0.28–0.30 s | — |
| `list --json` | — | 76 ms，一次 parse + 一次 check |
| `show <id> --json` | — | ~1 ms（命中行） |

- `check` 每次执行 **20 次 `parseLedger`**：主解析 1、`framePseudo` 14（`archivedCitations` / 证据帧）、建议路径 4（`validateEvidenceMove`、`gateCandidate` 源与候选、`evidence-workflow`）。
- 建议路径分段（本机）：`planEvidenceMove` 3.5 ms、`loadSource`（再跑一次完整 check）90.9 ms、`planEvidenceCandidate` 22.7 ms、`gateArchiveCandidate` 211.2 ms（其中候选解析 7.7、源解析 6.8、候选检查 75.8、源检查 70.0）。**一个 W201 后缀值 ~330 ms**。

**8.8k 合成台账**（79,251 行 / 1.08 MB，8800 开放项；交替五轮中位）：

| 命令 | bin 墙钟（基线 → 候选） | work-count |
|---|---|---|
| `check --json` | 0.68–0.74 → 0.61–0.73（噪声内） | `fence-scan-request` **52,829 → 44,029**；`parse-ledger` 1 |
| `list --json` | — | `fence-scan-request` **44,023**（列表 JSON 含 `diagnostics`，契约要求跑完整 check） |
| `close <id> --dry-run` | 1.33 s | `parse-ledger` **4**、`check-parsed-ledger` **2**、`fence-scan-request` 88,065 |

`scanFences` 调用者（8.8k `check`，本轮前）：`labelBlockAt` 17,600、`fencesOf` 8,800、`roundBlocks`（compaction 报告）8,800、`criteriaDiagnosticVisibility` 8,800、`fencedLines`（其内部）8,800。

**100 MB 归档 + 真实形态台账**（8.8k 台账；101 个 padding **body** 帧 + 1 个已归档正文 + 1 个已归档 close-note 指针；无 evidence/section 帧）：

| 场景 | 逻辑读 | bin 墙钟 |
|---|---|---|
| `show <已归档 id> --json`，无 close-note 指针 | **264 B** + idx 21 KB | 0.55 s |
| `show <已归档 id> --json`，有 1 个 close-note 指针（本轮前） | **100,025,560 B** + idx 21 KB | **1.03–1.21 s** |
| 同上（本轮后） | **1,798 B** + idx 44 KB | **0.65–0.73 s** |

**结论：第六十轮的最大成果（稀疏读）在真实生产形态下被一个 close-note 指针直接打回全量读。** 本轮把读诊断与 close-note 展示都接到索引源上；墙钟下限由 8.8k 台账自身的 parse+check 决定，逻辑读才是数量级收益。

**启动**：`--version` 71 ms；`node -e 0` 36 ms；`import cli.js` 42.5 ms；静态可达 53 个模块。

**规模**：运行时 30,505 行（64 个非测试文件 + bin），`cli.ts` 8,185 行（26.8%）；测试 253 文件 / 42,712 行；`round*` 145 文件 / 26,476 行（62%）；227 个测试文件直接 import `cli.js`。运行时 14 个模块级 `WeakMap`，键分别在不同数组上；42 个值导出在模块外无人引用；`body-scope.ts` 的 `diagnosticVisibilityOf` / `rangeMemo` 导出后无人使用，而它与 `ledger-edit.ts` 的 `criteriaDiagnosticVisibility` 是同一份 8 轮 raw-text 实现的**两份拷贝**。

## 四个结构性缺陷

### D1. 读命令执行写路径

`check` 为生成 W201 的「建议」后缀，会完整走一遍写命令的规划与闸门：`planEvidenceMove` → 构造候选 → `gateArchiveCandidate` → `checkParsedLedger(candidate)` → `probeArchive`。这是一次**读命令内的写预演**，在 555 KB 真实台账上约 330 ms/次，占 `check` 的 52%。

`compactionReport` 同样在 `check` 内对所有开放项跑 `planAllOpenEvidence`（profile 15%）。

### D2. 归档事实被具体化，索引只服务一种形态

- 只要台账出现一行 `<!-- issuemd:archived kind=close-note ... -->`，`closeNoteArchiveForDiagnostics` 就 `readArchiveForCheck()` 整份物化归档；`inventoryCloseNotes(parsed, readable)` 再读回被指针命中的笔记。100 MB 归档上，`show` 为此支付 **100 MB 读取 + 1.03 s**，尽管 `<archive>.idx` 已验证有效。
- `frameDiagnostics` 的 `source.claims(ledger)` **无条件**折叠每个 payload 的 marker 行（W279 的保守命名集），即使所有非 body 帧都已被台账指针命名——这是 100 MB 解码的直接来源。
- `check` 必须全量验证，保持不变；它不需要索引，索引也不改变它的结果。

### D3. 同一事实有四个所有者

每个正文的 fence/visibility/label/criteria 派生由四条独立管线各算一遍：

| 管线 | 位置 | 8.8k 上扫描次数 |
|---|---|---|
| `body-scope`（第六十轮的 S1） | `body-scope.ts` | `fencesOf` 8,800 |
| `ledger-edit` 的 criteria 视图 | `ledger-edit.ts`（`criteriaDiagnosticVisibility`） | 8,800 + 8,800 |
| `labelBlockAt` 的块内 fence | `ledger-edit.ts` | 17,600 |
| `compaction` 的 round blocks | `compaction.ts`（`roundBlocks`） | 8,800 |

`body-scope` 的 `diagnosticVisibilityOf` 是第五份实现（且未被使用）。14 个 `WeakMap` 的键分别是 `lines`、`sections`、`rows.open`、`BodyBlock[]` 等不同数组；任何 `slice()` 都会让缓存失效——这正是「同一事实每次重算」的结构原因。

### D4. CLI 与测试的单体化

`cli.ts` 8,185 行承载参数解析、用例、业务规则、渲染与 I/O。227 个测试文件通过 CLI 进程边界观察，145 个 `round*` 文件锁定「某一轮的实现细节」，测试体量（42.7k 行）超过运行时代码（30.5k 行）。启动时静态加载 53 个模块（42.5 ms），与 `--version` 无关的写模块也在冷启动路径上。

## 目标架构（总方案的 v2 修订）

依赖只能向下：

```
bin ──▶ commands/*（适配器）──▶ use-cases/*（读/写/迁移）──▶ domain（数字事实）
                                                              ├─ ledger-facts（整册投影）
                                                              ├─ body-scope（单正文投影）
                                                              ├─ diagnostics（规则消费 facts）
                                                              └─ archive-source（帧事实的唯一接口）
        io/*（锁、原子写、发布协议、sidecar） ◀───────────────┘
```

### A. `LedgerFacts`：整册派生一次（D3）

以 `LedgerDocument` 的 `lines` 数组身份为唯一键，一个对象拥有：`visible`、`sections`、`rows`、`bodyBlocks`、`masks`（fenced / comments / rawHtml，一次状态机 pass）、`inlineCodeSpans`、`size`、`proseScan`、`criteriaRecords`、`closeNoteInventory`、`archivePointers`。每个投影惰性求值、只求一次；退休全部影子 `WeakMap`（`archiveMaskCache`、`proseScans`、`noteInventories`、`bodyBlockCache`、`inboundCaches` 等）。

**明确排除**（语义不可折叠，保持独立证明）：归档增强版 `inventoryCloseNotes(parsed, archive)`（会写回 `supersedesInvalid`）、范围参数化的 `proseReferences(ledger, ranges)`、需要 `(lines, src, raw)` 的 `checkedSize`。

### B. `BodyScope`：单正文事实唯一所有者（D3）

`BodyScope(lines, start, end)` 一次构造：`fences`、`visibility`、`labels`、`labelBlocks`、`diagnosticView`（8 轮 raw-text，唯一实现）、`criteriaOccurrences`。所有消费者（`checkBodies`、`roundBlocks`、`write planners`、`drop`、`ledger-edit` 的 criteria 包装）都从它取。删除 `criteriaDiagnosticVisibility` 的第二份拷贝与 `body-scope` 的死导出。

`labelBlockAt` 接受调用方的 `fenced` 切片，不再对每个块重扫（8.8k 上 −17,600 次扫描）。

### C. `ArchiveSource`：帧事实的唯一接口（D2）

一个接口，两种实现：

| 实现 | 用途 | 保证 |
|---|---|---|
| `VerifiedScan`（`withArchiveFacts` / `scanFrames`） | `check`、写前置、发布 | 逐个 payload 验 sha；claims 在扫描中折叠 |
| `IndexedView`（`<archive>.idx` v2） | 读命令的诊断与正文 | 每个被消费帧先验帧头再验 payload sha；任何失败 → **整次诊断回退 `VerifiedScan`**，输出不变 |

索引增加可选的 `heading`（section 帧的 W278 归属检查；旧索引缺少它时，只要存在 section 帧就回退全扫）。索引**不**存储 payload 内的 claims：那会让缓存成为第二判断源。

**W279 短路（无需读 payload 的充分条件）**：先用台账侧 claims 判定所有**非 body** 帧（含 criteria、section、evidence、close-note）是否都已被命名；若是，payload 内的 marker 不可能再改变任何会影响输出的候选（body 帧从不产生 W279/W288 文本），`claims()` 直接返回台账侧集合，**零 payload 读取**。若存在未被台账命名的非 body 帧，则抛哨兵并回退完整验证扫描（保持 W279/W288 语义与「索引只能回退、不能答错」）。

`show`/`list --with-body` 在台账有已归档 close-note 指针时，诊断改用 `IndexedView`；读取只覆盖被指针命中的帧。

### D. 读命令不许跑写路径（D1）

- W201 建议在**整次 check 完成后**由最终报告解析：`checkBodies` 只登记待建议正文，`checkLedgerWithIndex` 在 warnings 定稿前调用建议回调，把基线 `errors`/`warnings` 直接交给闸门（源 check 不再重跑）。
- `gateArchiveCandidate` 接收 `normalized: { content, parsed }` 与 `baselineWarnings`，不再重解析源台账。
- `compactionReport` 与建议共享同一份 `planAllOpenEvidence`/`roundBlocks` 缓存（每 ledger 快照每 id 一次）。

### E. CLI 分层与测试契约（D4）

命令适配器按 `commands/*` 迁移（`read.ts` / `body.ts` / `commit.ts` / `close.ts`），`cli.ts` 只留参数解析、派发、退出码与 bin 分块输出；`commands/*` 禁止 import `cli.js`、禁止文件写入。启动按命令动态 import。

测试按「解析可见性 / 读视图与输出 / 预演与令牌 / 归档守恒 / 锁与并发 / 安装与 skill」六类契约归并；每条退役的 `round*` 用例必须映射到具名契约并有反向验证。

## 本轮切片与验收

每个切片独立提交、独立验收；差分不等价即停在该切片。

### S61-1. 读诊断与 close-note 展示走索引（D2，最大真实收益）

- `src/archive-index.ts`：帧增加可选 `heading`（section 帧的 W278 需要）；`validIndex` 校验 `header`/`problems`/`duplicates`/`tornTail` 的形状与帧算术（`end-line-4 === lines`）；`readIndexedFrame` 把 payload 窗口限制在文件大小内，并校验 section 帧的 heading 行字节；新增 `readIndexedFrameHeader` 供构造期验证。
- 新 `src/archive-index-source.ts`（全 `@internal`）：`indexedCheckSource(archivePath, expectedLedgerName)` 返回 `CheckFrameSource | undefined`：
  - 只在索引结构有效、身份匹配（dev/ino/size/mtime）、`encoding === "ok"`、归档名匹配、无 problems/tornTail、每个 section 帧的 heading 与归档字节一致时返回；
  - `load(frame)` 用 `readIndexedFrame`（帧头 + payload sha 双验）；任何失败抛 `IndexFallback`；
  - `claims(ledger)`：台账侧 claims；若所有**非 body** 帧（含 criteria/section/evidence/close-note）已被命名 → 直接返回（零 payload 读取）；否则抛 `IndexFallback`（body 帧从不产生 W279/W288 文本）。
- `issueReadDiagnostics` 增加可选 `readSource`；`cmdShow`、`cmdList --with-body` 优先传索引源，捕获 `IndexFallback` 后用物化归档重跑。
- close-note 展示路径：`ArchiveBodyResolver` 增加 `noteSource()`，`closeNoteReader` 先用索引支持的 `NoteFrameSource`；失败回退 `archive()`。`viewIssue`/`withBody` 因此不再为一条已归档复核记录物化整份归档。
- `check` 不消费索引，也不写索引（不变）。

**验收（已达成）**：100 MB 归档 + 已归档 close-note 指针的 `show --json`：归档逻辑读 **100,025,560 → 1,798 B**，idx 读 21→44 KB；bin 墙钟 **1.03–1.21 → 0.65–0.73 s**；stdout/stderr/exit 与基线逐字相同；`list --with-body --json` 同样逐字相同。索引缺失/陈旧/损坏/篡改 payload 哈希/同字节换 inode/篡改 heading 各一条测试回退后输出不变；`check` 输出与读量不变。

### S61-2. 建议不跑写路径（D1）

- `checkBodies` 不再在循环内调用 `advice(id)`；W201 先写无建议文案，并登记 `{id, diagnostic}`。
- `checkLedgerWithIndex` 在**所有 `errors.push`（含 E133）之后、排序之前**调用 `options.bodySizeAdvice(id, {errors, warnings})`，把 `; ${text}` 追加到同一条 W201；字符串与顺序与基线逐字相同。
- `checkBodyAdvice` 用基线的 `errors`（归档检查只产生 warning，已核对 18 处 `errors.push` 均与归档无关），并把 `normalized: {content: doc.text, parsed: ledger}` 与 `baselineWarnings` 传给 `gateArchiveCandidate`；闸门的候选检查保留（75.8 ms），源解析 6.8 ms 与源检查 70 ms 省去。
- 未做：`compactionReport` 与建议共享 `roundBlocks` 缓存（首次调用即唯一调用，记忆化没有收益，留待写路径 EditPlan）。

**验收（已达成）**：三份真实台账 `check --json` 逐字相同；555 KB 台账 `check` bin 墙钟 **0.54–0.55 → 0.41–0.42 s**；`tests/check-archive-probe.test.ts` 的归档 opens/fullReads 计数不变；W201 建议文案 goldens 全绿。

### S61-3. 正文事实单一所有者收尾（D3）

- `criteriaDiagnosticView` 委托 `body-scope.diagnosticVisibilityOf`；删除 `ledger-edit.criteriaDiagnosticVisibility` 的第二份实现（−70 行）。
- `labelBlockAt` 在标签行位于第 0 列时复用调用方的 `fenced` 切片（此时 body 扫描的 `listMargin` 必为 0，与块内新扫描等价）；缩进标签保留本地扫描，避免嵌套列表的 fence 上下文漂移。
- 删除 `body-scope.rangeMemo`（模块外 0 引用）。
- 未做：`roundBlocks` 记忆化（check 路径每 id 只调用一次，首次调用即唯一调用）；`testStage` 提升为常量（会破坏运行期设置 `ISSUEMD_TEST_HOOKS` 的测试，评审 B3）；42 个死导出的批量复审。

**验收（已达成）**：8.8k `check --json` 的 `fence-scan-request` **52,829 → 44,029**（−16.7%）；`check`/`list` 输出逐字相同；交替五轮墙钟在噪声内（基线 0.63–0.74 s，候选 0.61–0.73 s）。

### S61-4. 启动按需（D4，时间允许）

`runCommand` 按命令动态 import `commands/*`；`--version`/`--help` 不加载写模块。**验收**：`--version` ≤ 60 ms（现 71 ms），`work-count` 新增 `stage: command-module-loaded` 证明未加载；`--help` md5 不变。

### S61-5. 测试契约化第一批（D4，时间允许）

`round13`–`round25` 中同形 helper 统一到 `src/test-fixture.ts`；同一契约的重复用例表驱动合并。每条退役用例记录「旧用例 → 替代用例 → 反向验证」。

**验收**：测试源码净减 ≥ 15%；全量测试用例数下降但断言覆盖不减；真实台账 `check` 不变。

### 明确不做

- 不改台账/归档/模板格式、诊断码、文案、顺序、退出码、`--json` 字段、`nextCommand`、预演令牌。
- 不改包根可达声明闭包（`declarations` 15 份逐字）。
- 不引入守护进程、数据库；`.idx` 仍是可删除缓存，只由发布路径写入。
- 不改 `check` 的全量验证语义；索引只服务读视图。
- 不在本轮重写 `cli.ts` 全部命令；只做 `read`/`commit` 接缝与门禁。

## 性能模型（诚实口径）

| 负载 | 本轮前 | 本轮后 | 说明 |
|---|---|---|---|
| 100 MB 归档、单条已归档正文（含 close-note） | 100 MB / 1.03–1.21 s | **1,798 B / 0.65–0.73 s** | 逻辑读 ~55,000×；墙钟下限是 8.8k 台账自身的 parse+check |
| 100 MB 归档、`show` 无指针（上一轮） | 264 B / 0.55 s | 不变 | 已达成 |
| 真实台账 `check` | 0.54–0.55 s（bin） | **0.41–0.42 s** | 建议路径不再重跑源解析与源检查；候选闸门保留 |
| 8.8k `check` | 52,829 fence scans | **44,029 fence scans** | 墙钟在交替噪声内（0.63–0.74 vs 0.61–0.73） |
| 8.8k `close --dry-run` | 1.33 s / 4 parses | 不变 | 写路径统一留待 EditPlan |
| 启动 `--version` | 71 ms | 71 ms | 按命令加载未做 |
| 运行时行数 | 30,505 | 30,457（−48） | 删除重复实现，新增索引源与测试 |

100× 只在「稀疏归档读」一个场景定义与验收；台账级命令是 2–5× 的算法空间，不宣称 100×。所有计时以真实 bin、交替五轮中位数为准，不把启动成本计入单命令工作。

**残留限制（本轮不做，已记录）**：

- `archivedCitationsOf` 仍会 `load` 每个 evidence 帧来求 W271 的保留号；evidence 密集的归档不会完全稀疏。验收夹具是 body padding 形态，已在测量表中写明。
- 已外移判据单元格（`（全文已外移）`）的 `closedCriteriaSource`、以及 open 正文的 `archivedEvidence` 仍走物化归档。它们不在本轮夹具内，留待下一轮把 `ArchiveRead` 消费点全部换成帧源。
- 索引的 `line`/`end` 仍被 `show` 的 `frameLine` 输出信任；合法 JSON 的恶意元数据篡改不在威胁模型内（与第六十轮一致）。损坏 JSON、缺字段、帧头/哈希/身份/heading 不一致都会回退。

## 代码与测试减量（本轮结果）

| 候选 | 依据 | 本轮处理 |
|---|---|---|
| `criteriaDiagnosticVisibility` 与 `body-scope.computeDiagnosticVisibility` 两份拷贝 | 逐行同构 | **已删除一份**（含未用 import，−70 行） |
| `body-scope.rangeMemo` 死导出 | 模块外 0 引用 | **已删除**（~40 行） |
| `diagnosticVisibilityOf` 死导出 | 模块外 0 引用 | **已启用**为 criteria 视图唯一实现 |
| `labelBlockAt` 逐块重扫 | 17,600 次/8.8k | 第 0 列标签复用 body fence 切片；缩进标签保留本地扫描 |
| 42 个外部无人引用的值导出 | 模块外 0 引用 | 未做（留待 S62） |
| 14 个模块级 `WeakMap` | 键分裂 | 未做（`LedgerFacts`，S62） |
| `round*` 测试 | 62% 测试体量 | 未做（S65） |
| `cli.ts` | 8,185 行 | 本轮 +30 行读路径接线；拆分为 S64 |

## 风险与回退

- **索引答错** → 索引源只在结构有效、身份匹配、编码为 `ok`、归档名匹配、section 帧 heading 与归档字节一致时构造；每个被消费帧先验帧头/heading 再验 payload sha；claims 短路只在「所有非 body 帧已被台账命名」时生效；任何不确定抛 `IndexFallback` 整次回退。损坏 JSON、缺字段、payload 越界、篡改 heading 各有测试。
- **W201 建议文案漂移** → 建议在报告定稿后追加同一后缀；`tests/check-archive-probe.test.ts`、`round42-budget.test.ts` 的 goldens 与归档 opens/fullReads 计数均通过；三份真实台账逐字相同。
- **body-scope 语义漂移** → `criteriaDiagnosticView` 委托后，229 条 criteria/body-scope 用例通过；`labelBlockAt` 的复用只对第 0 列标签生效。
- **声明白名单** → 新模块全部 `@internal`，`declarations` 通过；`cli.d.ts` 逐字门禁不变。
- **性能噪声** → 交替五轮；8.8k 墙钟在 0.61–0.74 与基线 0.63–0.74 之间，不宣称墙钟收益，只报扫描次数与逻辑读。

## 整体路线（#286 剩余轮次）

本轮只交付 S61-1 至 S61-3；以下顺序按「收益/风险」排序，供后续轮次接手：

| 轮次 | 主题 | 退出条件 |
|---|---|---|
| 62 | `LedgerFacts` 收编整册投影与 14 个 WeakMap；`cli.ts` 拆出 `commands/read.ts` | 每投影执行次数 = 1；`cli.ts` ≤ 6,000；读命令不 import 写模块 |
| 63 | 写路径 `EditPlan` 统一：close/compact/body/section 共用候选与闸门；锁内只做一次复查 | `close --dry-run` 的 parse 4 → 2；apply ≤ 2；预演令牌语义不变 |
| 64 | `commands/*` 剩余迁移 + 按命令动态 import | `cli.ts` ≤ 3,000；`--version` ≤ 60 ms；`commands/*` 门禁生效 |
| 65 | 测试按六类契约重组，`round*` 分批退役 | 测试源码 −50%（每条退役用例有映射与反向验证）；运行时不增加 |
| 66 | `adopt` 一次性迁移工具降级为脚本/子命令；归档写准备的重复投影复审 | 运行时净减；`declarations` 不变 |

**「删一半」怎么达成（诚实估算）**：运行时 30.5k 行中，`cli.ts` 降至 3k 可搬走约 5k 行（不是删除），真正删除来自重复实现（criteria 视图、影子缓存、旧扫描器）与 `adopt` 类一次性代码，合理目标是 **运行时净减 20–30%**；测试 42.7k 行中 `round*` 26.5k 行按契约归并，**测试减半可达**。不拿「搬迁」冒充「删除」，按退役清单逐条计量。



- **索引答错** → `IndexedView` 的每条消费路径都先验帧头再验 payload sha；`claims` 短路只在「所有非 body/criteria 帧已被台账命名」的充分条件下生效；任何不确定一律抛哨兵整次回退。新增「篡改 idx 的 claims/heading/offset」三条反向用例。
- **W201 建议文案漂移** → 建议只在报告定稿后追加同一后缀；含超大正文的真实夹具与合成夹具逐字对照。
- **body-scope 语义漂移** → 每个消费者只换调用、不改判定；`drop.ts` 首个匹配、重复标签、W206、W288 各留一条差分。
- **声明白名单** → 新模块一律 `@internal`，`declarations` 失败即收回。
- **性能噪声** → 交替五轮中位 + 比值；`growth-gate` 与冻结基线逐档比较；并发满载时单独复跑。

## 与 #286 验收条目的对照

| 条目 | 本轮动作 |
|---|---|
| #288 CLI ≤3,000 行 | S61-4/S61-5 只做接缝；主体迁移留后续轮 |
| #289 一次解析 | S61-2 消除建议路径的 4 次重解析；`close --dry-run` 的 4 次 parse 记录不变 |
| #290 清除随正文增长的重复全扫 | S61-3：`fence-scan-request` 52,829 → ≤30,000 |
| #291 68k 匹配 ≤50 ms | 不动，复跑确认不回退 |
| #292 100 MB check ≤400 ms / RSS ≤256 MiB | `check` 仍全量验证；本轮量并记录（本轮环境约 1.06 s，需与冻结基线同机复测） |
| #294 写路径单次解析 | S61-2 的基线复用为下一步 `EditPlan` 铺路 |
| #295 测试减半与具名契约 | S61-5 第一批 |
| #296 skill 自包含 | 不动，交接保留 |

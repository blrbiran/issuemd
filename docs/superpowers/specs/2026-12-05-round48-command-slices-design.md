# Round 48 — per-command slices: streaming check, streaming find, shared read index, EditPlan

状态：设计增量，承接 [2026-12-04 总方案](2026-12-04-architecture-performance-design.md) 与第四十七轮归档读取试点。总方案的阶段顺序不变；本文件把其中「按命令一次到位」的执行方式、依赖边界和验收写成可执行条款。#286 继续开放。

## 为什么改变执行顺序

第四十五至四十七轮已在 `cli.ts` 内建好读快照、结构化检查入口、无索引归档清单和定向读取。这些接缝把「先验证模块边界」这一步做完了。继续在 `cli.ts` 内做性能补丁会让同一段逻辑迁移两次：`check` 的流式读取要再搬进用例层，`find` 的输出要再搬进渲染器。因此从本轮起，**每个命令按其工作流一次迁移到位**：用例 + 渲染 + 流式/索引一起落地，旧路径在同一提交里删除，不长期保留两套实现。

不采用「先拆全部 CLI 再优化」（改动面大，性能与语义回归无法同时定位，总方案已否决）和「只做性能补丁」（技术债翻倍）。

## 非目标

- 不改变台账/归档格式、诊断码含义、退出码、文本与 JSON 契约、预演令牌、`nextCommand`。
- 不引入数据库、守护进程、第二真相源；本轮不引入 `.idx`（是否值得以阶段测量决定，见 §6）。
- 不删除仍能捕获真实回归的测试；测试减半是目标不是门槛，每条退役必须有契约映射。
- 不承诺整体 100×；按负载分层报告，见 §7。

## 1. 命令切片模式

每个迁移的命令由一个模块承载，依赖只向下：

```
src/commands/<verb>.ts     适配器：argv → typed input；result → stdout/stderr/exit
src/use-cases/<verb>.ts    编排：加载快照、领域校验、提交；返回结构化 result
src/render/<verb>.ts       渲染：文本与 JSON 信封，只消费 result
```

约束：

1. 适配器不直接 `readFile`/`writeFile`，不拼业务文案。参数解析仍可复用现有 `COMMANDS` 注册表。
2. 用例接收 `LedgerDocument`（已有）或 `EditPlan`，返回 `{ result, diagnostics, meta }`；成功与失败的**事实**在 result 中，文案在渲染器。
3. 渲染器复用现有信封函数（`jsonReadFailure`/`jsonWriteResult`/`retry`），不新造第二套。
4. 迁移一个命令时，`cli.ts` 中旧函数整体删除；允许保留薄转发一层，但转发不得含规则。
5. 每个切片必须能在不迁移其他命令的情况下合入；未迁命令继续走旧路径。
6. 新模块之间不得形成运行时循环。已知 `hash-scan → round-stamps → ledger-edit → hash-scan` 的现有环在本轮随 `ParseIndex` 拆分消除（stamp 的可见性判定下沉到 `scan.ts` 的 mask，`ledger-edit` 不再被 stamp 浅层依赖）。

## 2. `check`：payload-free facts 与流式归档

### 2.1 判据

- `check` 的文本与 `--json` 在固定语料上逐字不变（含 W277/W278/W279/W288/W289/W273/W283 的顺序、`--strict` 结果、`archiveFile` 元数据、W278 汇总行）。
- 100 MB 归档 `check`：峰值 RSS ≤ 256 MiB，端到端 ≤ 400 ms（探索目标；未达则记录实测与瓶颈分解，不静默降级）。
- 整条命令对归档的**完整打开次数**：主扫描 1 次 + 建议探测 ≤2 次 + 每条 W201 建议 ≤1 次独立探测；不得出现「压缩建议 + size 提示各开一次」的重复。
- `checkLedger`/`checkParsedLedger` 公开签名与 `ArchiveRead` 输入形状不变。

### 2.2 结构

新增 `src/archive-check-facts.ts`（不 import `ledger-check`，避免环）：

```ts
export type FrameFacts = {
  kind: string; key: string; sha16: string; line: number; end: number;
  lines: number; bytes: number;          // 解码文本的字节数，按 LF 连接
  heading?: string;                       // 仅 section 帧保留
  claim?: "ledger" | "backup";            // W288/W279 分类
};
export type ArchiveFacts = {
  name?: string; bytes?: number; missing?: true; problem?: string; foreign?: true;
  ledgerName?: string; siblings?: SiblingIdentity[];
  encoding?: ArchiveEncoding; finalNewline?: boolean;
  problems: ArchiveProblem[]; tornTail?: number; duplicates: number;
  frames: readonly FrameFacts[];          // 不含载荷
};
export function withArchiveFacts<T>(ledgerPath: string, consume: (facts: ArchiveFacts, loadPayload: (frame: FrameFacts) => string[]) => T): ...;
export function factsFromMaterialized(read: ArchiveRead): ArchiveFacts;   // 兼容入口
```

实现基于 `withArchiveManifest`（`archive-file.ts:633`），扫描阶段用同一个 fd 折叠：

- 每帧的解码字节数（`Buffer.byteLength(line)` 累加，非法 UTF-8 下不能用原始偏移推导）；
- 每帧的 claim 身份（`parseArchivedMarker`、`parseCloseNotePointer`），一次全局折叠，等价于 `claimedFrameIdentities`；
- 每帧的 `inLedger` 候选：先只记录身份，待 `ledger.lines` 的位置索引建好后流式验证。

载荷读取只在 `loadPayload` 内部、同一 fd 上按 `payloadStart/payloadEnd` 进行，并校验 `payloadSha`。`loadPayload` 在回调结束后失效（现有语义）。

### 2.3 两相分类（不是单趟）

`W279/W288` 的候选筛选依赖完整 claim 集，而 claim 来自所有帧载荷里的标记。因此固定为：

1. **相 1（扫描）**：一次遍历得到帧元数据、claims、字节数、section heading。
2. **相 2（定向读）**：只对通过 claim 过滤后仍需要的帧读取载荷：
   - evidence/section/criteria：按 `kind/key/sha16` 命中规则选帧；
   - body：`equalsOpenBody` 先用「body 块行数相等」预筛，命中才读；
   - backup 判定：先用「行数相等 + 首行哈希」预筛，命中才读；
   - criteria：每个 key 只读最新一帧（`newestCriteria` 语义）。

保留现有语义：不跨帧匹配、短哈希歧义、重复帧去重、未知 kind、损坏重同步、torn tail、编码优先级。

### 2.4 无条件懒化

`ledger-check.ts:894` 现在无条件把所有 body 帧载荷展开为 backups。改为仅在 `inBackup` 分支真正需要时构建，且以有界预算约束：先按行数/首行哈希筛，再逐帧流式读。这是本切片先落地的第一笔改动（行为不变）。

### 2.5 建议探测

新增只读元数据的 `probeArchive(ledgerPath, { pointers })`：执行 `prepareArchive` 中的文件级检查（设备、链接数、可写性、torn tail、悬空指针）但不保留 `parsed.frames` 载荷。`cmdCheck` 内压缩建议与 size 提示**共用一次** probe；每条 W201 建议保留独立重读（判据要求它看到自己的快照）。`prepareArchive` 的写路径不变。

## 3. `find`：验证后流式输出

- 命中集必须先完整验证（范围、顺序、Unicode 码点列号、archive 帧归属），再开始写 stdout。
- `run()` 的返回形状不变；只有 `bin/issuemd.ts` 的写出改为分块写入并对 `EPIPE` 静默退出。程序化 `run` 允许单独额度。
- 文本与 `--json` 在 5 MB 密集夹具上逐字一致（25,000 命中、11,239,355 B、列号 3 与第二列）。
- 首字节时间目标 ≤ 总耗时的 50%（当前 ≈ 95%）；慢消费者下不得因背压崩溃或重排。
- 归档扫描按现有顺序流式读载荷；不做跨帧重排。

## 4. 读命令共享 `ParseIndex`

- `LedgerDocument` 内按需派生并缓存：表行索引、正文块、区段边界（已有二分）、围栏/可见性 mask、close-note 清点、archive 指针清点。
- 缓存键包含扫描器、行范围、初始状态和外部遮罩；`bodyVisibility` 与归档遮罩规则不同，不得合并。
- `scanFences`/`endsInFence` 的按 body 重复调用消除：在 5k 夹具上插桩断言 `scanFences` 调用次数 ≤100、`endsInFence` ≤100。
- 现有 `WeakMap<lines>` 缓存可保留为兜底，但命令内不再重复派生。

## 5. `EditPlan`

- 统一类型承载：原稿快照、输入摘要、行级操作、归档帧操作、预期 diff、令牌绑定。
- dry-run 与 apply 从各自读取的快照构建同一种计划；`--if-unchanged`/`--if-plan` 语义不变。
- 每个写动词迁移时保留：逐项判定（批量按原顺序）、锁内字节/身份复查、归档先发布后回读、失锁/竞争 exit 4 及 reason。
- `compact` v3 的限域重规划与重试边界不变。
- 解析次数验收（5k 台账）：普通 `close --dry-run` ≤1 次原稿 + ≤1 次最终候选；apply ≤2 次；`status`/`rename`/`priority` 各 ≤2 次（现状 2 次，不得回退）。

## 6. 持久索引

本轮**不做** `.idx`。若流式 `check` 达到 §2.1 预算，记录「无索引路径足够」并延后；若未达且剖析显示重建帧清单是主成本，再按总方案阶段 3.3 另立设计。任何情况都不把「索引命中」当作内容未变的证据。

## 7. 测量协议

- 基线与候选：交替执行、每端 5 次、取中位数；报告 `e2e`（墙钟、首字节、输出字节、退出码）与 `bench`（CPU、峰值 RSS）分开，不混报。
- 固定夹具：5k 台账、100 MB 归档、5 MB 密集 `find`、68k 相似帧、缺失归档 + 4 份 100 MB 旁系。
- 100× 只在有证据的负载上声明（例如相似帧精确匹配、解析次数、TTFB），总延迟另报。
- 不能把失败进程或空输出当作提速；每次计时样本必须校验退出码与输出字节。

## 8. 测试策略

三层：领域算法（表驱动/差分/性质）、CLI 契约（同一组夹具锁 stdout/stderr/退出码/落盘字节）、文件系统与崩溃（真实进程 + 故障注入）。

退役规则：一个 `round*` 用例只有在「相同用户可见行为 + 边界已有覆盖」且「代表性故障能被替代测试拦住」时才退役；每条退役在计划中记录映射。共享夹具（`tests/round42-fixtures.ts` 模式）扩展到新迁移的命令。

## 9. 交付顺序与门槛

| 阶段 | 内容 | 门槛 |
|---|---|---|
| 0 | spec 独立审阅、plan | 审阅无阻断项 |
| 1 | facts 投影 + lazy backups | 行为零变化，parity 127 项通过 |
| 2 | 流式 check + probe 共享 | 100 MB 实测改善，诊断逐字一致 |
| 3 | 流式 find | 输出逐字一致，TTFB 改善 |
| 4 | ParseIndex | 扫描次数插桩达标 |
| 5 | EditPlan（status/rename/priority → close → batch → compact） | 解析次数达标，故障矩阵通过 |
| 6 | CLI 迁出 check/find，删旧路径 | 行数下降，无循环依赖 |
| 7 | 测试归并、skill 示例 | 映射完整，全绿 |
| 8 | 全量验证、合入、推送 | typecheck/测试/parity/bench 全绿 |

每阶段独立提交，可独立审阅。正常实施选择由执行方按本方案与数据决定；只有改变公开契约、引入持久事实源或放宽数据安全保证时才另行确认。

## 10. 独立审阅后的裁定（本节优先于前文）

对本设计与当前源码的独立审阅给出的边界。实现必须满足这些条款。

1. **facts 保留完整 `sha256` 与 section `heading`。** `newestCriteria` 按完整 sha256 比较，指针匹配用 `sha256.startsWith(prefix)`；只留 16 位会丢短前缀歧义语义。`withArchiveManifest` 现在丢弃 heading，必须改为只对 `section` 帧保留，并把 `stat.size` 作为 `bytes` 暴露；不在 facts 模块重复 `archiveLocation`/owner 逻辑。
2. **claims 是全局身份集合，不是每帧一个标签。** 一帧载荷可贡献多个标记；集合来自台账行、附录指针、close-note 指针与**所有**载荷行。`claimedFrameIdentities` 的定义只保留一处（`ledger-check` 继续导出，实现委托给 facts 模块的折叠函数），不复制规则。
3. **两相计划必须覆盖全部载荷消费者。** 除 evidence/section/criteria/body/backup 外，还包括：
   - `inventoryCloseNotes(parsed, readable)` → `readMovedNote` 读 `payload[0]/[1]` 判 W273 supersedes；
   - `archivedCitations(archive)` 把 **evidence** 载荷解析成 pseudo-ledger 供 W271/W282。
   漏掉任一项都会改变诊断。
4. **每帧每回调只允许一个载荷数组实例。** `matchArchivePayloads` 的 `inLedger`/`inBackup` 按数组引用键控；同一帧调用两次 `load` 得到不同数组会让成员判定静默失效。facts/loader 必须缓存一份。
5. **backup 懒化不得变成 backup 跳过。** W279 的 `inBackup` 针对**所有** body 帧载荷，不只是候选。只有当没有未认领的非 body/非 criteria 候选时才可完全跳过；否则仍需全部 body 载荷（可预筛后定向读）。
6. **`probeArchive` 共用拒绝逻辑，不另写一套。** 必须与 `prepareArchive` 共享文件级判定与文案；`encodingOf`（整缓冲）与 `cursor.encodingFacts()`（流式）的等价性须有测试证明。压缩建议与 size 提示的「一次 probe」必须显式串接，不能靠两处各自调用。
7. **W201 的递归 check 不得再开归档。** `checkBodyAdvice` 内的第二次 `checkParsedLedger` 不带 archive 选项；每条建议看自己的快照。
8. **字节与顺序。** `byKind[k].bytes` 等于 `Buffer.byteLength(payload.join("\n"))`（含 LF 分隔），非法 UTF-8 下不等于原始偏移差；候选与帧顺序保持 manifest 顺序，去重与 `duplicates` 语义不变。

必需测试（写入 plan）：同 key 两帧仅末 8 位 sha 不同、section heading 与标记位置不符、缺归档 + 四份大旁系、`archiveFile` 元数据逐字节、程序化 `checkLedger` 兼容路径、W201+压缩+size 同台账的打开次数。
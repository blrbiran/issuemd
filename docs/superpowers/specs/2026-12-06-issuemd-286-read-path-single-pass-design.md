# issuemd #286 读路径单遍证明设计（S1–S3）

状态：已独立审阅（APPROVE WITH CHANGES）；本文已并入全部审阅裁定。承接[生产架构总方案](2026-12-06-issuemd-286-production-architecture-design.md)的第三段（`find`）与第一段（快照）。不改格式、不改公开声明、不加 `.idx`、不减少任何验证。

## 实测基线（本机，2026-12-06）

两套夹具，均为 500–550 条开放项台账 + 约 100 MB 归档，暖缓存，`work-count` 计逻辑读写。

- **夹具 A（`/tmp/probefix`，参照 `refactor-probe.mjs` 的 `100mb-archive-check`）**：100 个 body 帧 key=1000+（与台账无交集）+ 1 个 section 帧。`check --json` 读归档 100,024,201 B；按 fd 栈归因，**95.1 MB 来自扫描本身**，W288 不触发（无同 id body 帧）。墙钟中位约 0.32 s / RSS 约 133 MiB。
- **夹具 B（`/tmp/wcbig/w2`，500 条开放项、354 个与开放 id 同号的 body 帧）**：`check --json` 读归档 209.9 MB = 扫描 100.1 MB + `equalsOpenBody` 再读 100.1 MB（354 次）。墙钟 1.39 s；`--cpu-prof` 中 `hash.update` 456 ms、`utf8Slice` 177 ms、`decodeUTF8` 80 ms。

三处可复现的浪费：

1. **W288 的 `equalsOpenBody` 逐帧回读并重算载荷。** 仅当归档里有与**开放** id 同 key 的 body 帧时发生（夹具 B）。帧元数据已有 `end - line - 4`（载荷行数，`readFrame` 定义 `end = line + size + 4`）与扫描期已验证的 `sha256`，可改用「行数相等 + 台账对应行区间摘要 == 帧 sha」，台账行远小于归档。
2. **fd 游标按行把解码后的字符串喂给 sha256**（夹具 A、B 都有）。微基准（3,500 行 × 280 B / 帧）：逐行字符串哈希 2.28 ms/MB，逐行 `isUtf8` + 原始字节 0.87，整段字节 0.47。`isUtf8` 从 `node:buffer` 导入（`archive-file.ts:14` 已这样用）；`Buffer.isUtf8` 不存在，Node 24 与 Bun 1.3.14 上 `node:buffer` 的 `isUtf8` 均正确可用。
3. **`find` 先扫描一遍再逐帧回读载荷**：夹具 A 实测归档读 200,024,121 B（两遍）。`observe` 已在扫描期给出每个通过验证帧的每一行文本；命中只需这些文本与行号。

## 目标与约束

- 保持 `check` / `find` 的全部诊断码、文案、顺序、退出码、`--json` 字段与字节。
- 保持 W277/W278/W279/W288 语义：损坏、重复帧、短前缀歧义、同字节换 inode、缺失归档、旁系提示。
- **声明冻结**：不改包根闭包内任何 `.d.ts` 文本（实测 29 份逐字节冻结）。新增跨模块辅助函数一律 `@internal`（`stripInternal: true` 会从 `.d.ts` 剥离，已用最小工程验证）；**不给** `PayloadObserver` / `FrameMeta` / `ArchiveCursor` / `CheckFrameSource` 加字段。
- 不改现有阶段名与触发次数语义；新增阶段可以。任何现有计数断言先跑通再改实现。

## S1：W288 用帧元数据与台账区间哈希（仅流式源）

### 关键范围（审阅 Important 1）

`equalsOpenBody` 的既有实现比较 `frame.payload` 的真实文本。仅当源是**从磁盘流式扫描**的 `CheckFrameSource` 时，`frame.sha256` 才等价于「实际载荷文本」：

- 流式源（`withArchiveFacts`）的帧来自 `readFrame` 校验过的字节；台账文本来自 `decodeDocument`（合法 UTF-8）。
- **材料化源**（`checkLedger` 公开 API 的 `options.archive`，或 `materializedSource`）的 `ParsedArchive` 由调用方提供，`frame.payload` 可能与 `sha256` 不一致（被就地改写），且程序构造的字符串可含孤立代理项（`"\ud800"`，编码为 U+FFFD，字符串相等 ≠ 摘要相等）。

因此 S1 **只对流式源**走哈希快路径；材料化源保留逐行 `payload` 比较（其 `load` 是 Map 查找，无 I/O 收益，本就不需要优化）。判定方式：在 `archive-check-facts.ts` 加模块私有 `WeakSet` 记录流式源，并导出 `@internal function isStreamingSource(source: CheckFrameSource): boolean`（`@internal` 不进 `.d.ts`）。

### 改动

`src/ledger-check.ts` 的 `frameDiagnostics.equalsOpenBody`：

- 载荷行数 = `frame.end - frame.line - 4`，与 `body.end - body.line` 比较；不等直接 false。
- 相等时：流式源比较 `payloadSha(ledger.lines.slice(body.line, body.end)) === frame.sha256`（按 id 缓存台账侧摘要，至多一次/正文）；材料化源保留 `source.load(...).every(...)` 原逻辑。
- 不再对流式源调用 `source.load(frame, "transient")`。

### 正确性论证

- `end = line + size + 4` 由 `readFrame`（`archive-file.ts:347`）单点产生；`framesAfterAppend` 同步平移 `line`/`end`，不变式保持。
- `bodyBlocks` 的 `line` 是标题行、`end` 是含末行的区块末；`lines.slice(body.line, body.end)` 恰为标题后的全部行（0-based），长度等于 `end - line`，与既有 `ledger.lines[body.line + at]` 相同基底。
- 扫描期 `readFrame` 已对每个 accepted 帧验证 `payloadSha(payload) === sha256`；流式源的台账行来自合法 UTF-8 解码，排除孤立代理项。两者相等当且仅当文本相等（sha256 碰撞与逐字比较同强度）。
- 流式源内部专用（`checkParsedLedger` 不在 `index.ts`），无法经 CLI 触达代理项边界。

### 收益的准确范围（审阅 Minor 5）

W288 这一半收益**仅**当存在与开放 id 同 key 的 body 帧（夹具 B）时成立，那里归档读 209.9 → 109.9 MB。夹具 A 无此帧，W288 不触发。`frameDiagnostics` 的 `backups()` 生成器与 `archivedCitationsOf`/`evidenceReachableBodies` 仍按需整读各自的 evidence/section 载荷，本切片不改，验收数字不得外推到含大量未认领 evidence 的归档。

### 验收

- 定向：`round43-unclaimed`、`round43-frame-reuse`、`archive-check-facts`、`ledger-check`、`archive-publish`。
- **新增差分（审阅 Important 1）**：直接调用 `checkLedger(src, file, { archive })` 的两条腿——(a) 就地改写 `frame.payload` 但保留原 sha；(b) 台账正文含 `"\ud800"`。两腿输出必须与切片前逐字相同（材料化源走旧路径）。
- 流式夹具 B 的 W288 逐字一致：载荷等于正文、不等于正文、正文重复、已认领四态。
- 工作计数：夹具 B 的 `check` 逻辑读 209.9 → 约 110 MB；`archive-frame-payload` 不增加。

## S2：fd 游标按字节区间哈希载荷

### 改动

`src/archive-file-lines.ts` 的 `ArchiveFileLines` 增加私有状态与两个方法（不走 `ArchiveCursor` 类型）：

- `beginPayloadDigest()`：新建 `createHash("sha256")`，置「首行」标志。**每次调用完整重置**，供受损历史回退后复用。
- `endPayloadDigest()`：返回并清空摘要。
- `next()` 在摘要活动时把该行原始字节并入；行间补一个 `\n`：行字节（跨窗口时 `next()` 已 `Buffer.concat` 成完整行）通过 `isUtf8` 则 `update(rawBytes)`，否则 `update(Buffer.from(text, "utf8"))`（与旧 `hash.update(text, "utf8")` 逐字节相同）。

`src/archive-file.ts` 的 `readFrame`（审阅 Important 2）：

- 以本地窄化（`cursor instanceof ArchiveFileLines`）取得上述方法，不经 `ArchiveCursor`。
- **摘要窗口严格限定在载荷行内**：`beginPayloadDigest()` 在载荷循环前调用，`endPayloadDigest()` 必须在读取关闭围栏/end marker（当前 `archive-file.ts:330`）**之前**调用；否则围栏与 marker 会混进帧摘要。
- 仅当 `collect === false` 且窄化成立时走新路径；`observe`、`nonBlank`、`breaksFence`、`cr` 与 `payloadSha` 校验语义不变。`collect=true`（buffer 视图）与测试游标保持原 `payloadSha`/`hash` 路径。
- 受损帧在载荷中途 `return {problem:"truncated"}`（`archive-file.ts:310`）时游标已 `rewind`；下次 `beginPayloadDigest()` 的完整重置保证无残留。

### 收益的准确范围

夹具 A 的 `hash.update` 采样约 64 ms / 1.39 s，S2 预期降到约一半；夹具 B 叠加 S1 后扫描部分同幅下降。**不声称**端到端倍率；记录墙钟、CPU、RSS。

### 验收

- 定向：`archive-publish`（含 `archive-frame-payload` 计数与 20 个 `lines=100` 坏帧的 2 次载荷阶段）、`archive-file`、`archive-reader`、`round43-frame-reuse`、`archive-check-facts`。
- 非法 UTF-8、CRLF、BOM、双 BOM、空归档、torn tail、跨 256 KiB 窗口的行（含多字节码点跨窗口）的 `check`/`find`/`close` 预演与落盘逐字不变。
- 只保留 `node:buffer` 的 `isUtf8`（Node 20+、Bun 1.3.14 均已验证），**不写**废弃的 `TextDecoder` 回退路径（审阅 Minor 4）。

## S3：`find` 单遍命中

### 必须回应的旧否决（审阅 Important 3）

[第五十六轮工作量设计](2026-12-06-issuemd-286-work-and-single-pass-design.md)「暂不采用的方案」撤回过单趟 `find`，理由是丢失独立的载荷回读验证与 section heading。本切片的回答：

- **独立验证仍在**：`withRegularFileNoFollow` 在 consume 返回后再次 `fstat` 并与首读 `stat` 比较（`io.ts:194`，size/mtimeMs/ctimeMs）。扫描期之后任何真实写入都会 `E130`，落入 `archiveReadFailure` → `{problem}` → `cmdFind` 的台账-only 回退（`skipped: true`），与今天一致。删除的是「扫描已验 sha 之后再读一遍同一 fd 再验一次」，不是独立观察。
- **section heading**：`manifest.frames` 的 `FrameMeta` 对 section 帧带 `heading`，消费端可 `sectionFrameTitle`。
- **新增 pin**：加一条 find 专项「扫描后改写归档」测试，断言 E130 回退与 `skipped`，补上今天只有 `read --archived` 才有的覆盖。

### 改动

- `src/ledger-search.ts`：把 `appendArchiveHits` 的命中产出抽成 `@internal` 的 `stagedArchiveHits(ledger, pattern, allPositions, frames, pending)`（`pending` 来自观察回调）；`findColumns` 一并 `@internal` 导出，供 `cli.ts` 使用。两者都 `@internal`，不进 `.d.ts`。
- `src/cli.ts` 的 `cmdFind` 归档分支：`withArchiveManifest(path, consume, observe)`；`observe.line` 按 `${kind}\0${key}\0${sha256}` 复刻首帧去重，命中行暂存 `{ kind, key, sha256, line, index, text, columns }`；`consume` 用**`Map`**（非 `.find`）建 identity → 帧元数据索引，按暂存顺序组装 `matches`。列号照抄 `appendArchiveHits`（`findColumns(text, pattern, text, undefined, allPositions)`，不做掩码过滤）；行号 `frame.line + 3 + index`。
- 不再调用 `loadPayload`。`scope.frames` 取 `manifest.frames.length`。

### 验收

- 定向：`find-output`（背压、EPIPE、密集分块，且其 `Array.prototype.find` 钩子断言零线性查找）、`find-scope`、`round43` 归档搜索、`json-diagnostics`。
- 差分：密集命中（25,000 命中、两码点列号）、非法 UTF-8、损坏归档、缺归档、旁系归档，文本与 `--json` 逐字一致；新增扫描后改写归档的 E130 回退测试。
- 工作计数：夹具 A `find` 逻辑读 200,024,121 → 约 100 MB；输出字节不变。

## 代码与测试减量

- S1 删除流式源的逐帧载荷回读分支，新增 `isStreamingSource`（内部，约 6 行）；材料化路径不变。
- S2 净增约 20 行（游标摘要）+ 删除逐行字符串 hash 分支；换 I/O 与 CPU，**不声称净减行数**。
- S3 `appendArchiveHits` 改为共享内部函数，`cmdFind` 删除载荷回读，净减；测试按契约归并归档搜索用例。

## 风险与回退

- S1 若对材料化源误用哈希路径即回退为原逐行比较；两条差分腿固定。
- S2 摘要窗口若越过载荷末端，任何测试都会立即报「sha256 does not match」；用包含关闭围栏的夹具固定。
- S3 若 E130 语义变化或 `find-output` 的线性查找钩子失败，停在实验。
- 任何一项无可复现收益或差分不等价，停在实验，不合并。

## 实施结果与边界（2026-12-06，本机）

| 负载 | 切片前 | 切片后 | 读量 |
|---|---|---|---|
| 夹具 B `check --json`（354 个与 open id 同号的 body 帧） | 1,342 ms | 835 ms | 210.0 → 105.0 MB |
| 夹具 A `check --json`（100 个 key≥1000 的 body 帧） | 331 ms | 321 ms | 100.0 → 100.0 MB（W288 不触发） |
| 夹具 A `find --json`（稀疏命中） | 366 ms | 281 ms | 200.0 → 100.0 MB |
| 夹具 B `find --json`（约 1.24M 命中 / 约 400 MB 输出，但归档头属其他台账而被跳过） | — | — | 不算有效对照（见下） |
| 夹具 C `find --json`（25,000 命中，真实归档） | 237 ms | 240 ms | 9.66 → 4.83 MB（输出序列化支配） |
| 夹具 B `close 5 --dry-run --json`（默认备份） | 570 ms | 450 ms | 归档一遍读 |

夹具 A 的 `check` 已不再由哈希支配（`hash.update` 自 456 ms 降至约 34 ms），剩余成本分散在模块加载、fd 读取、账本检查与各诊断上，**没有可再压缩的单一算法项**。夹具 B 的 `check` 仍比 A 贵约 2.6 倍，原因是 354 个帧要与开放正文逐一对哈希（W288 语义），不是重复读取。

`find` 的收益是**读量减半**：夹具 C 归档读 9.66 → 4.83 MB。夹具 C 的墙钟不变（237 ms → 240 ms），因为命中集与 JSON 序列化支配；命中越多，读量占比越小。早期记录里「1.24M 命中 / 400 MB 输出」的数字来自一个归档头被改成其他台账的夹具，`find` 正确地跳过了该归档，因此那组数字不是有效的归档搜索对照，已从表中移除并保留此说明。**不**声称 `find` 有数量级墙钟提升。

写路径本轮只做了一条：`openLedger` 的基线警告接入 `commit` 闸门，`criteria` 预览 3 → 2 次检查、`narrow` 5 → 4 次；`close --drop-body` 不碰归档是既有优化（`drop.ts`），不是本轮成果。**未**改锁内复核、fsync、新 fd 回读、归档先发布中的任何一处。

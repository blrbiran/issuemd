# #286 第五十六轮：工作量门禁、单趟归档搜索与死导出清理

状态：待独立审阅。承接第五十五轮交接（`docs/handoff/handoff.md#第五十五轮2026-12-06`）。本轮起 owner 解禁旁路索引（仅在证明有明显收益时使用），测试减量按保守口径（保留全部故障矩阵与损坏归档差分，只合并同断言不同夹具），CI 本轮不做。

## 目标

用可复跑的**工作量**（打开次数、读/写字节、解析次数、命名阶段计数）取代只靠墙钟的结论，先修读路径上可证明的重复工作，再清掉无消费者的导出。所有改动保持公开声明、CLI 字节、归档格式与故障恢复不变。

## 现状实测（本机，100,023,969 B 归档 + 550 行台账，Node 24.22.3）

新增 `scripts/work-count.mjs` 在本进程内 patch `fs`，逐命令输出：

| 命令 | 归档 opens | 归档读字节 | 台账读字节 | 解析次数 |
|---|---:|---:|---:|---:|
| `check --json` | 1 | 100,023,969 | 67,808 | 2 |
| `find needle --json` | 1 | **200,023,869** | 67,808 | 2 |
| `close 2 --dry-run --json` | 1 | 100,023,969 | 67,808 | 5 |
| `close 2 --json` | 5 | **500,120,138** | 135,616 | 5 |
| `body 2 --to-archive --keep-latest 1 --dry-run` | 1 | 100,023,969 | 67,808 | 2 |
| `compact --bodies keep-latest=1 --dry-run` | 1 | 100,023,969 | 67,808 | 2 |

单点分解（同一 100 MB 缓冲）：sha256 44 ms、UTF-8 解码 30 ms、`split("\n")` 91 ms、解码+切行 104 ms。

**已定位的两处确定性重复工作**：

1. `find` 读归档两遍。`withArchiveManifest` 校验扫描时已逐行解码并计算每帧 sha（一遍 100 MB），`appendArchiveHits` 又对**每一帧**调用 `loadPayload` 取全部载荷搜索（第二遍 100 MB）。现有 `PayloadObserver` 在扫描期间就逐行回调，可把搜索并入这一趟。
2. `close` 应用读归档五遍（准备、锁内摘要、写入校验、回读比较、帧复扫），其中锁内摘要与发布前字节比较是不同保护机制，不能合并；但**回读比较**与**帧复扫**都基于同一份「前缀+后缀」，可以在一次流式读中同时完成（`matchesFile` 已经逐块读，可顺带喂给扫描器），把两遍合并为一遍。

## 方案

### A. 工作量门禁（`scripts/work-count.mjs`）

已落地雏形，本轮补：

- `scripts/work-count.test.mjs`：用真实构建跑 `check`，断言 `files["ledger.archive.md"].opens === 1`、读字节等于归档字节；断言 `readFileSync` 不会被重复计为 `readSync`（用小文件构造，避免依赖大夹具）。
- 支持 `--json` 直接输出，供基准脚本与交接表格复用。
- 台账与归档以外的模块加载不计入（按工作目录前缀过滤），并写明口径。

退出条件：脚本自身有测试；交接里的表格可由一条命令重建。

### B. `find` 单趟归档搜索

`PayloadObserver` 已有 `line(frame, text, index)` 与 `frame(frame, bytes, lines)`，扫描时对每个**已验证**帧逐行回调。改造：

- 在 `ledger-search.ts` 暴露一个流式搜索入口：消费者在 `line()` 里对当前帧做 `indexOf` + `findColumns`，在 `frame()` 里收口该帧的 owner 分类（open/closed/expunged/section）与命中。
- `cmdFind` 的非 stdin 分支改为：一次 `withArchiveManifest(..., observe)` 同时完成校验与搜索；`loadPayload` 不再被逐帧调用。
- 保留语义：帧顺序、Unicode 列号、`scope.frames`、`scope.archiveFrames`、损坏帧跳过、不可读归档的降级输出、`findOutputChunks` 分块。
- 观测到的行只在**验证通过后**才回调（现有实现保证），因此损坏帧不会产生命中——与现状一致。

退出条件：100 MB 归档 `find` 读字节从 2× 降到 ≈1×；`5mb-archive-find-dense` 的 25,000 命中 stdout 逐字节不变；`100mb-archive-find` 输出逐字节不变；慢消费者与 EPIPE 用例通过。

### C. `close` 应用的回读合并

`matchesFile` 已是流式逐块比较。把「回读比较」与「帧复扫」合成一次读：

- 新增内部入口：在一个 `withRegularFileNoFollow` 的 callback 内，先通过一次顺序读同时（a）与 `prefix+suffix` 比较、（b）把同样的字节喂给 `ArchiveFileLines` 的 `(start,length)` 源做帧扫描。
- 保留：新 fd 回读、逐字比较、头部归属、每帧唯一性断言、`faultPoint("verified")`、所有退出码。
- 不做：合并锁内摘要与发布前比较（不同保护机制），不改发布顺序、不引入原地 append。

退出条件：`close 2 --json` 归档读字节 5× → ≤3×；故障矩阵（失锁、同字节换 inode、半发布、归档发布后中断）全绿；落盘字节与基线逐字一致。

### D. 死导出清理

已用脚本扫出 116 个「无 src 消费者、无测试消费者」的导出（多为 type，约 25 个函数/const）。逐个核实：

- 包根 `src/index.ts` 及其传递依赖的导出**一律保留**（公开 API）。
- 仅删除「不在包根可达声明图内、且无任何 src/test 引用」的运行时导出；type-only 导出随其消费类型一并删除。
- 删除前跑 `declarations` 门禁证明包根可达声明逐字不变。

退出条件：`npm run typecheck`、全量测试、`refactor-probe declarations` 绿；运行时行数净减且记录数字。

## 不变量（每切片自查）

1. 公开导出与 `.d.ts` 声明逐字不变（`refactor-probe declarations`）。
2. 不改变归档二进制格式；本轮**不新增** `.idx`（解禁不等于必须使用，需先有测量证明）。
3. 不写测试者台账；三份本机台账只读 `check` 0 error 且 SHA 不变。
4. CLI stdout/stderr/退出码/令牌逐字不变（`refactor-probe parity` + 场景输出哈希）。
5. 锁内身份/字节复核、归档先发布、fsync、新 fd 回读的顺序与存在性不变。

## 验证

- 每切片：定向 RED→GREEN、`npm run typecheck`、`TZ=UTC npm test`。
- 轮末：macOS 全量、`refactor-probe parity` 双基线、`declarations`、离线安装；Linux 如可跑则跑。
- 性能：用 `work-count.mjs` 报字节/次数，用 `refactor-probe.mjs` 报 e2e 墙钟/TTFB/CPU/RSS，两者分开陈述，不混报。

## 暂不交付（记录为后续轮次）

- 流式发布（`prepareArchive` 整份缓冲 → clone/流式复制）：需要单独设计与故障矩阵。
- `.idx` 旁路索引：先由 B/C 的实测决定是否仍有量级空间。
- CLI 大拆分、契约测试批量归并、Windows 运行器。
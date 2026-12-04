# issuemd #286 首批实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 先减少已测到的重复工作，并建立后续结构变更所需的旧版对照。此计划交付 #286 的第一批，不代表整个总方案完成。

**Architecture:** 原稿和候选拥有各自解析，先共享既有 parser 的产物，独立保留 archive-aware 结果和锁内验证。对确实进入 W279/W288 载荷比较的大量候选，先过滤已认领帧，再一次枚举多模式。旧格式和算法的精确语义保留。

**Tech Stack:** TypeScript、Node ≥20、Bun 测试；无新增依赖或持久格式。

**Spec:** [#286 架构总方案（以独立审阅后的裁定优先）](../specs/2026-12-04-architecture-performance-design.md)

## Global Constraints

- 不改 CLI 选项、stdout/stderr、退出码、JSON、诊断顺序、令牌和库的公开导出；不改台账、归档、expunge 目标字节。
- 不改锁内身份检查、发布次序、回读、持久化或 `compact` v3 冲突契约。所有写入测试使用生成数据。
- 冻结和比较原始字节、解码读输入和规范化写输入。独立的归档快照不共享可变结果。
- 正式提交前：`npm run typecheck`、`TZ=UTC npm test`、两版本对照通过，提交范围明确。

## Review Focus

- 相同源字节与阶段性候选不能混用；批量关闭保持逐条判断与新附录的位置。
- 双 BOM、CRLF、非法 UTF-8 读视图及原始令牌不能被规范化遮掉回归。
- 正文内完全闭合的引用围栏与会吞掉附录的未闭合围栏保持不同；归档复核清点不污染本地事实。
- 重复短前缀、空载荷、相邻归档帧边界、W279 与 W288 输出顺序及定义不变。
- 基准生成文件保留在 Git 忽略的 scratch 目录；实测错码停止，不把失败时间写作改进。

### Task 0: 冻结对照与基线

**Files:** `scripts/refactor-probe.mjs`。保留已验证的旧构建到合入前。参数为 `BASELINE_BUILD CANDIDATE_BUILD [parity|bench]`。

- [x] `parity` 对照 canonical、BOM+CRLF、双 BOM、非法 UTF-8 的读命令。关闭、状态、重命名、expunge 预演结果原样比较；在同一父目录恢复夹具后，用各端发出的原令牌做双向应用并比较三份落盘文件。
- [x] `bench` 顺次测固定生成语料；至少包括约 5,000 行的读和关闭预演，以及 8k 归档帧共享首行的完整 `check`。原样输出每次 CPU、RSS、输出字节与耗时；报告中位数。
- [x] 使用 `node scripts/refactor-probe.mjs BASELINE_BUILD CANDIDATE_BUILD parity` 与 `bench`，记录实测指标。对照还覆盖带归档的 W279/W288 和 `compact` v3 的计划外变更；Git 验证、完整损坏归档矩阵、崩溃边界由既有套件验收，不宣称逐项跨版本对照覆盖。

### Task 1: 实测解析次数及候选复用（#289/#294 首批）

**Files:** `src/io.ts`、`src/ledger.ts`、`src/cli.ts`、`src/round45-parse-counts.test.ts`。

- [x] 计数只在现有 `ISSUEMD_TEST_HOOKS=1` 下累加；`check` 小台账原稿 1 次。已观察 `status`、`rename` 各解析 3 次时计数测试失败，目标各 2 次。
- [x] 让 `openLedger` 和 `gateCandidate` 共享原稿解析；`Document` 身份区分批量中每个中间版本。双 BOM 或规范化后仍残留 CRLF 时不复用不同语义的解析。让 `GatedCandidate` 返回候选解析和已检查错误集合。
- [x] 完整候选、剥去新判据记录的候选分别解析一次。批量继续按原顺序逐项 gate，下一步基线只用上一步已验证的候选。
- [x] `TZ=UTC bun test src/round45-parse-counts.test.ts src/round40-close-batch.test.ts src/close-note-protection.test.ts`。

### Task 2: 本地关闭复核清点与围栏局部扫描（#290 首批）

**Files:** `src/close-notes.ts`、`src/round45-ledger-view.test.ts`。

- [x] 同一解析的两个视图应共享 ledger-only 清点；替换行数组不能继承清点。带归档的结果单独计算，避免 `supersedesInvalid` 跨输入泄漏。
- [x] 先识别候选复核帧，再在必要时定位正文并查询正文自己的末尾围栏状态。没有引用示例的普通台账不按正文切片重扫。RED 对照原始版本的三次局部切片。
- [x] `TZ=UTC bun test src/round45-ledger-view.test.ts src/round40-close-note-archive.test.ts src/round41-stray-count.test.ts`。

### Task 3: 归档载荷批量匹配（#291 首批）

**Files:** `src/archive-payload-match.ts`、`src/archive-payload-match.test.ts`、`src/ledger-check.ts`、`src/round43-unclaimed.test.ts`。

- [x] 参考实现是逐起点比较行数组。用固定种子、重复/空行、跨帧和精确匹配用例锁定语义。多模式索引的 `scan` 每次从根开始，保留累计命中。后缀命中通过反向失败链传播，不逐输入枚举匹配。
- [x] 过滤已认领／已退休帧后批量匹配，使 W288 仅看台账、W279 继续豁免仅在旧备份中的内容。小批次或预算外仍用精确比较；一次只留一份备份的位置索引。
- [x] `TZ=UTC bun test src/archive-payload-match.test.ts src/round43-unclaimed.test.ts src/round43-frame-reuse.test.ts`，再跑 Task 0 的完整命令基准。

### Task 4: 审阅、收口、接续

- [x] 独立代码审阅首批变更，修复已确认的用户可见问题。
- [x] 依次运行完整套件、类型检查、并发／故障回归、构建、两版本对照及本机可用台账的只读验证；记录未完成的验证矩阵和实际数字。
- [ ] 合入阶段提交和 handoff。#288 大规模 CLI 拆分、完整 `LedgerDocument`/`EditPlan`、#292 流式读写和 `.idx`、#295 契约测试归并、#296 完整技能可发现性仍按总方案分别立可执行计划。不要交付占位模块或未能证明完整性的索引。

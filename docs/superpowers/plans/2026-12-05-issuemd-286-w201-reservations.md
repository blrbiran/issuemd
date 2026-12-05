# #286 W201 Archive Reservations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** W201 从独立、真实读取的归档取得预留号事实，正常情况下不材料化无关载荷。

**Architecture:** 在现有归档规则上折叠有序引用事实，用同一校验器比较两份台账；文件读取器以 `withArchiveManifest` 在单次稳定 fd 读取中投影，拒绝或异常沿用既有材料化读取。独立探测不与主 `check` 或可写探测合并。

**Tech Stack:** TypeScript、Node、Bun、现有流式清单与差分脚本。

**Spec:** [W201 独立审阅裁定](../specs/2026-12-05-issuemd-286-w201-reservations-design.md)。

## Global Constraints

- CLI 字节、诊断与退出码、包根和公开声明、文件格式、验证与写事务不变。无 `.idx`，无新运行时依赖。
- 不写真实台账；测试用生成夹具。保留独立 W201 读取、在原时点进行的可写性探测，允许既有的三条建议预算。
- 先 RED→GREEN、类型检查、独占全量、父提交及历史 parity、损坏输入对照；五轮交替的 e2e 和 bench 分开。

## Review Focus

- evidence 表格引用和 prose 均来自同一载荷加载，顺序/类别/出处不变。
- 候选追加事实即使原归档缺失也保留；前后分别应用当前上限。
- foreign/坏头保留旧可用帧，不误认为空；语义不明的读取错误回退。
- 流式读取时 archive 文件已经替换，独立 fd 要看到另一份归档；不能从主扫描借用旧视图。
- 已验证不相关帧不材料化；输出完全等价才能把速度和 RSS 计为收益。

### Task 1: 同一事实比较

**Files:** `src/ledger-search.ts`、`src/drop.ts`、`src/archive-reservations.test.ts`。

**Interfaces:** `ArchiveReservationFacts = { cited: ...; notes: ...; prose: ProseReference[] }` 保持帧顺序；`archiveReservationFactsOf(frames, load)` 推出投影。`freedIdsWithArchiveFacts(before, after, originalFacts, appendedFacts?)` 比较原归档和追加候选帧；普通材料化调用使用同一内部 `freedEntriesOf`，但仍可接收完全不同的 before/after 归档。

- [x] 先写稳序事实测试：evidence 同时含表格和跨行 prose，body/close-note 均不加载，附一个 section 以及归档输入变化的验证。先确认公开契约未报错、投影测试 RED。
- [x] 共享 `framePseudo`、原 prose 引用范围/过滤和 evidence 表行推导；`allocation` 依照原顺序和代际比较，保留实际调用者的公开函数签名。对照旧 `freedIds` 输入，包括前后 `referenceCeiling` 不同及已登记行屏蔽。

### Task 2: 独立流式读取与真实命令

**Files:** 新 `src/archive-reservations.ts`、修改 `src/cli.ts`、`tests/check-archive-probe.test.ts`、`src/archive-reservations.test.ts`、`src/archive-check-facts.test.ts`、`scripts/refactor-probe.mjs`。

**Interfaces:** `readArchiveReservationFacts(file): ArchiveReservationFacts | undefined`：已知缺失返回空事实，拒绝/异常返回 `undefined` 交给材料化回退。`validateEvidenceMove` 的可选注入 `readReservations` 返回 `{facts, warning}`，真正写入走已有 materialized adapter；W201 显式传入流式适配器。

- [x] 活动建议覆盖测试要求 4 次 opens、0 次正常整读（旧 1，RED），仍断言三个建议真实输出。`readArchiveReservationFacts` 测两个真实快照、缺失和拒绝；在既有 500 个确定性损坏归档差分扩充预留号事实。
- [x] 独立 fd 读取器只在 stable consume 内加载需要的帧。W201 以注入替换材料化读取，不改变真正写入的 warning 和后续可写探测。前后投影用同一次读取，候选帧一侧追加。
- [x] parity 补无归档、foreign/坏头、破损与活动 advice；100 MB 夹具含一帧预留证据，跑五轮。记录 opens/fullReads，e2e 与 CPU/RSS 分开。全量、类型和双基线通过后独立审阅及提交。

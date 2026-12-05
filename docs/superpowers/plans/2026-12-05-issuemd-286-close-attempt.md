# #286 写尝试与候选复用 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 单条/批量 open-close、reopen、compact 用尝试绑定的原稿和候选，共用旧闸门并退出可证实重复的计算。

**Architecture:** 一个 `EditPlan` 绑定 `EditSource`，持有替换行或完整候选行。`finalizeCandidate` 只在完全相同的序列化内容上复用解析；普通/归档提交共享计划基线，但归档执行与重试策略原样保留。

**Tech Stack:** TypeScript、Node ≥20、Bun、`refactor-probe`。

**Spec:** [独立审阅后的写尝试设计](../specs/2026-12-05-issuemd-286-close-attempt-design.md)。

## Global Constraints

- 包根可达声明、CLI 文本/JSON、退出码、令牌和落盘字节不变。无 `.idx`、无格式变更、不写测试者台账。
- 原有锁、身份/字节复核、归档发布 + fsync + 真实回读、compact v3 的发布前且限次重规划不变。

## Review Focus

- 原稿规范化 `Document.text`、已序列化候选、令牌预像和历史剥除证明不互换。BOM/CRLF/无换行和拒绝优先级必须覆盖。
- 批量区分根 warnings、逐步 errors 和最终根 errors。最后一步解析命中不等于最后一步的闸门证明可取代最终闸门。
- `reopen` 的载荷复原检查在判据提升之前。`compact` 重试丢弃上一次计划、级别和归档身份不放宽。

### Task 1: 单条与批量 close 候选终态

**Files:** `src/cli.ts`、`src/edit-plan.ts`、`src/round51-close-counts.test.ts`、`scripts/refactor-probe.mjs`。

- [x] 实测 RED：含判据记录的 keep-body 5→3、drop-body 4→3、含 note 备份 6→5、四 ID 批量 6→5；默认备份 4→4 是保留工作量的哨兵。
- [x] 在内部 `edit-plan.ts` 移入 `terminate`，实现 `finalizeCandidate(loaded, lines, preserveTrailingBlanks?, reusable?)`。`planOpenClose` 用序列化相等复用 pre-pointer/final 解析；v3 旧校验视图不等时回退。零规划证明路径不预解析。保留独立逐帧证明，按需算第二个 padding。
- [x] 最终批量闸门复用最后门禁的 `{content, parsed}`，仍执行原本的累积检查和全局检查。双 BOM + CRLF + no EOF 的预演与 apply 逐字节对照逐条 close。

### Task 2: 将实际候选接入尝试

**Files:** `src/edit-plan.ts`、`src/cli.ts`、同一计数用例。

- [x] RED：普通 close、reopen、实际移动证据帧的 compact 各确认成功且有 preview diff，原稿没变，`check-parsed-ledger` 实测 3 次而期望 2 次。
- [x] `EditPlan` 接收 `{source, edits}` 或 `{source, candidate}`；`materializeEdits(plan)` 只复制替换行类型。普通 `commitEditPlan`、归档 `commitArchiveEditPlan` 使用同一 `editBaseline(source)`，仅在原 gate 以 `parsed === source` 接受时省一次原稿 warnings 复查。顺序迁移 open-close 与批量终态、reopen、compact。归档执行器和重试循环不改。
- [x] 迁移后针对单条 close、reopen、compact 计数及既有 5 个目标文件的 64 个测试通过。
- [ ] 最后一增量：复用批量逐步已完整检查的 warnings。新增两项 ID 的候选断言在增量前 RED（6 次、目标 4 次），增量已实现，等待重跑；依既有身份条件保留异常回退。独立代码复查也需覆盖这一增量。

### Task 3: 整体验证与交付

- [ ] 全量类型、构建、测试；历史/切片前两基线的 parity；包根可达声明逐字节不变；真实台账只读 SHA 验证和包离线安装。
- [ ] 独立全分支代码审阅；记录删掉的重复工作和未退役的命令。单独报告阶段剖析和端到端读数，不把估计当成实测。
- [ ] 更新 roadmap 与 handoff；显示变更，提交并按本轮权限快进合并、推送。不清理未获授权的目录或分支。

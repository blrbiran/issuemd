# #286 正文预留号投影 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task. Steps use checkbox syntax.

**Goal:** 实际 `body --to-archive` 的保留号证明不再保留整份历史载荷。

**Architecture:** 在既有证明入口复用现有流式事实投影；失败保持材料化的兼容回退。预留号不参与提交期快照复用。

**Tech Stack:** TypeScript、Node、Bun。

**Spec:** [已独立审阅的正文预留号设计](../specs/2026-12-06-issuemd-286-body-reservation-design.md)。

## Global Constraints

仅生成夹具写入；既有 stdout/stderr、退出码、令牌、声明、发布时序和归档字节不变。保持原始 `file` 路径、守恒先于预留号、读失败回退及候选帧投影。

## Review Focus

真实移动、实际扫描被触及、强制投影失败时逐字回退、真实应用落盘变更，及不同归档归属的拒绝。编码提示和断裂尾由写准备决定，而非用投影成功替代。

### Task 1: 正文归档的独立预留号读取

- [x] 在 `src/archive-reservations.test.ts` 用带两条有日期复核的 #2 与含 `evidence` 的归档，预演 `body PATH 2 --to-archive --keep-latest 1 --dry-run`。断言有实际 evidence 移动与唯一的 `archive-manifest-read`；强制此阶段抛异常，断言触发一次且完整 `CliResult` 等于正常路径。已确认 RED：预演完成实际移动计划，但扫描计数为 0。
- [x] 在 `src/cli.ts` 把 `advisoryReservations(file)` 更名为 `moveReservations(file)`；从 `validateEvidenceMove` 移除可选 reader，直接调用 `moveReservations`。`close` 的提示调用随更名迁移，逻辑不变。保留原材料化 fallback 与前后检查。
- [x] 在 `scripts/refactor-probe.mjs` 的 `parity` 用现有 `adviceText` 和 `reservationFrame` 复放预演／应用，再比较外来、坏头和断裂尾的预演及 apply 拒绝，验证拒绝不写。另在单 ID 保留测试中，以真实历史保留 #485，确认投影会影响移动许可。
- [x] 定向、全量、双基线与包根声明通过。100 MB 基准按端到端、CPU/RSS、工作量分别比较，落盘和输出一致。独立审阅无阻断项；测试合并与基准数字见交接。

# #286 等价 Markdown 扫描 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 缓存命中不再扫描，解析共享同一份整册围栏，正文无注释开头时不做注释扫描。

**Architecture:** 仅移动已有派生工作的求值位置，或传入解析已拥有的同语义掩码。各扫描规则、返回形状和缓存身份不变。

**Tech Stack:** TypeScript、Node ≥20、Bun、现有 `testStage`。

**Spec:** [独立审阅后的等价扫描设计](../specs/2026-12-05-issuemd-286-scan-work-design.md)。

## Global Constraints

不改变公开声明、CLI 语义或落盘格式；不写测试者台账、不引入 `.idx`。不混入归档哈希或写路径改动。

## Review Focus

- 命中缓存时仍忽略第二次传入的不同显式掩码；测试检查对象身份与扫描次数。
- 同一条正文的无注释快路径不得返回原文本数组；有跨行代码或真正注释时保留旧结果。
- 整册注释只共享围栏，不共享区段规则；保留已有围栏/注释/表格解析测试。

### Task 1: 限制等价扫描工作量

- [x] 新建 `src/scan-work.test.ts`。用 `fence-scan-request` 计数验证规范台账 `parseLedger` 只请求一次整册围栏，`archiveInventory(parsed)` 不再额外请求；用不同显式掩码验证归档缓存命中时的原对象身份。无注释正文不检查围栏，并验证有局部注释时的结果。
- [x] `TZ=UTC bun test src/scan-work.test.ts`，改前在两项工作量断言 RED（整册请求 3、无注释掩码读取 7）。
- [x] `src/ledger.ts` 保留声明，缓存 miss 后才计算默认掩码；`strayRows` 和 `commentSpans` 使用 `parseLedger` 已算出的 `masks.fenced`。
- [x] `src/scan.ts` 保留 `bodyVisibility` 的签名和返回形状；无 `<!--` 时立即返回。
- [x] 定向和类型检查、独立审阅、全量、双基线 parity、可达声明、离线安装及三台账只读核验。运行指定 e2e/bench 及端到端复验，结果见[交接](../../handoff/handoff.md#第五十二轮2026-12-05)。
# #286 正文判据诊断共享 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在一次 `checkBodies` 中共享同一正文的普通可见性与诊断专用可见性，不扩大任何扫描范围。

**Architecture:** 用 `checkBodies` 已持有的掩码与一个按正文限寿的惰性诊断投影衔接现有判据 helper；不在命令或全局缓存。

**Tech Stack:** TypeScript、Node ≥20、Bun、`refactor-probe`。

**Spec:** [独立审阅后的正文判据诊断设计](../specs/2026-12-05-issuemd-286-body-context-design.md)。

## Global Constraints

原公开声明、CLI 契约、序列化及归档语义不变；不写测试者台账。W270 的 ignored mask 不用于标签及判据。没有跨命令缓存或 `.idx`。

## Review Focus

- 相同局部扫描必须包含相同的首尾行；留存原始与 ignored 围栏区别。
- 没有符合条件的判据时，早退不得提前计算诊断可见性。
- 保留默认调用和原来起点，并以发射声明验证内部 overload 无泄漏。

### Task 1: 正文诊断扫描请求预算

- [x] `src/scan-work.test.ts` 生成 550 个新增正文和规范夹具三条原正文；解析后开始计数，断言 553 open、0 error，最多 6,000 次请求。实测 RED 7,210。
- [x] `src/ledger-edit.ts` 保留原公开 overload；增加 `@internal` overload 传入已经计算的无掩码围栏、可见性及 `criteriaDiagnosticView(lines)`。factory 按需共享 `criteriaDiagnosticVisibility`。
- [x] `src/ledger-check.ts` 在 duplicate-label 与两种判据诊断中复用同一正文的事实；保留 W270、start-1 与 start-2 的原规则。
- [x] 定向测试、类型检查、15 份声明对照通过。
- [x] 随等价扫描切片完成独立终审、macOS 全量、双基线对照、声明、离线安装和台账只读验证；密集 `find` 输出逐字一致，计数与两组 e2e 结果见[交接](../../handoff/handoff.md#第五十二轮2026-12-05)。
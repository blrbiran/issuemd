# 通用预演操作绑定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用预演令牌时不能写入不同的目标、用不同判据、或执行不同的命令。

**Architecture:** 在 CLI 分派的已解析参数中提取操作摘要，扩展 S-I 的后缀，不替代原文件/字节检查。纯摘要模块隔离编码。所有 plan-token 动词与裸 S 兼容保留。

**Tech Stack:** TypeScript、Bun、Node CLI。

**Spec:** `docs/superpowers/specs/2026-12-04-preview-operation-binding-design.md`

## Global Constraints

- 只有完整通用预演令牌变；旧通用令牌明确 exit 4，裸 S 和独立 `--if-plan` 不变。
- 错误不写台账、归档、外部目标或报告。所有写测试用隔离夹具。

## Review Focus

1. `expunge --to` 解析后的目标路径，不允许变 CWD 或父 symlink 改变目的地。
2. `adopt --report` 独立预演输出与实际可复制应用命令不混用；`unlock` 排除。
3. 注入完整 `--if-unchanged` 与自身带日期的完整计划令牌，两个独立 gate 不合并。
4. 各种错误同时发生时 `wrong-file`→`plan-changed`→`inputs-changed`→`ledger-changed`；无字节改变。
5. `nextCommand` 的 flag 重排、`--` 和 `--title=--…`，同输入字节不同名字和 stdin；无退化成裸 S。

### Task 1: 绑定并验证通用预演操作

**Files:** `src/cli.ts`、`src/preview-operation.ts`、`src/round43-preview-operation.test.ts`、需要迁移的既有令牌格式用例、`docs/spec.md`、`skills/issuemd/references/concurrency.md`。

**Interfaces:** `operationDigest(command: string, args: readonly string[], options: ParsedOptions): string` 只序列化已解析的操作参数，输出 16 hex；与文件输入字节摘要独立。`ifUnchangedToken` 输出 `S-<identity16><inputs16><operation16>`；`parseIfUnchanged` 识别裸 S、两代旧令牌、和当前令牌。CLI 在 `checkPreviewInputs` 与 `loadWritable` 路径共用身份/操作检查，并从同一路径产生应用令牌。保留已有 E132 inputs 细节。解析 `expunge --to` 共享发布路径规则，不重复路径解释。

- [x] 写/跑 RED：`body #2` 的预演施于 `#3`、改内联 `close --criteria`、改 `--drop-block`、换动词；均 exit 4 `plan-changed`、有当前快照、台账和所有外部输出不变。
- [x] 写/跑 RED：同字面 `--to` 在不同 CWD/父目录重定向下拒绝；确认两个目录中既有及未创建的目标不动。`adopt` 带报告预演后执行其 `nextCommand` 成功，正确 token apply 人工加另一报告路径时拒绝。完整与 `--if-plan` 混用拒绝。
- [x] 正向覆盖：不同 flag 顺序、`--json` 切换、`prune`/`sync --criteria-items` 真实 `--confirm` 重放、台账 symlink、同字节输入副本和 stdin。文本与 JSON 的 token 和实际执行的 `nextCommand` 对得上。`close --note-file` 的次选 `ifUnchanged` 仍能单用。
- [x] 实现最小摘要与检查、旧令牌拒绝及帮助文案。测试错误优先级组合、裸 S、no-op、非预演调用、expunge 分段失败后可重试，并复跑老版 `--if-plan` 契约。无变化的预演不打印应用命令，`sync --archive-lost` 的独立 reopen 提示除外。
- [x] `npm run typecheck`、聚焦 CLI 测试、`TZ=UTC npm test`；完整 diff 审阅；按路径提交，独立任务审阅。

# 受审正文写入实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** 普通正文写入能在跨日后执行经审阅的字节并拒绝生成结果漂移，追加预演具名属主。

**Architecture** 共用 CLI 令牌解析与最终台账候选门禁，版式只增加带日期的受审见证。按实际序号查档建立本次应用的读依赖，接到现有原子替换边界。

**Tech Stack** TypeScript、Bun 契约测试、现有 Node SHA-256 和黄金重放。

**Spec** `docs/superpowers/specs/2026-12-13-reviewed-write-effects-design.md`，包括独立审阅处置。

## 全局约束

- 只在普通 `body --body-file` 启用新版，保留其余令牌契约及无令牌直接写。
- 使用现有解析、写保护、预演信封和锁。不写真实台账。
- 按字节和持久文件效果核对变更，历史退役用例仍保留原安全断言。

## 审阅重点

新版 token 被其他路由降级、空操作绕过、日期改写、归档在读取后更换、同文 hunk 显示邻条标题。对应下列任务的反例。

### 任务 1 · 受审正文日期和字节

文件 `src/cli-token.ts`、`src/cli.ts`、`src/cli-preview.ts`、`src/commands/body.ts`、`src/write/{types,executor,snapshot}.ts`、`src/write/planners/body.ts`，测试 `tests/write/{plan-date,input-snapshot,token-identity}.test.ts`。

- [ ] 修改跨日回归，检查预演的日期和实际字节一致。增加旧 token 不写、错误日期和跨命令不写、BOM/CRLF/no-final-newline 的用例。
- [ ] 运行相关测试观察红灯。
- [ ] 令牌解析产出可选 `reviewedEffect: { date: string, hash: string }`。共享执行器由 `ApplyPolicy` 选择只写台账效果，在 `commitLedgerOnly` 利用唯一 gated `content` 计算/核对。预演渲染沿用既有 `snapshotNote`，无动作走原表示。拒绝路径沿 spec。
- [ ] 跑该组验证同一普通正文入口下替换、尾部追加、`--before`、创建正文、文件/stdin 与不同平台的契约。

### 任务 2 · 章号读依赖及输出

文件 `src/archive-file.ts`、`src/write/snapshot.ts`、`src/io.ts`、`src/cli-commit.ts`、`src/write/executor.ts`、`src/write/planners/body.ts`，测试 `tests/write/reviewed-effect.test.ts`。

- [ ] 用隔离夹具跑同主合法归档的变动、无关历史、缺档出现、最终核对阶段替档。断言结果与审阅一致或 exit 4 且零写。覆盖相邻 H3 和 `--before` 上下文。
- [ ] 运行该组观察红灯。
- [ ] 仅在已读归档确实影响章号时保留实际打开/读出的见证，使用复用的已读字节摘要和最终发布回调，避免重新解析。预演文案取自规划坐标，JSON 和 text 用同一行。
- [ ] 跑平台策略与已有锁内原子替换定向回归。

### 任务 3 · 迁移与验证

- [ ] 更新有意义的 token 形状断言和 `scripts/golden-normalize.mjs` 的同家族 producer 重绑。固定夹具行为对照仍守文件效果，真实外来旧 token 用例保持旧输入并断言拒绝。
- [ ] 先用旧构建证明受影响黄金预期，再独立重复候选并逐条记录有意差异，含退役用例。未涉及项保持。更新帮助和 skill 受审写说明。
- [ ] 独立代码审阅、类型检查、冻结对照、全量和黄金通过后提交，保留变更效果证据。

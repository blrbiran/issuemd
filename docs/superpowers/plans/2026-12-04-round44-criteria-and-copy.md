# 第四十四轮：判据归属保护、关闭预览与可执行提示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 守住已复现的判据遗漏边界，缩短关闭预演，修正会误导测试者和脚本的下一步。

**Architecture:** 判据投影不变；由可见性扫描产出候选，`check`、读视图和关闭闸门共用诊断。归档预演仅改显示。归档提示须参考 `prune` 的属主检查；跳号、定位和复核去重沿用现有写入语义。

**Tech Stack:** TypeScript、Bun、Node CLI。

**Spec:** `docs/superpowers/specs/2026-12-04-round44-criteria-and-copy-design.md`，独立审阅后的 §F 优先。owner 授权遇问题按建议执行。

## Global Constraints

- 真实测试者台账只读，前后验证 SHA；不得改状态。
- `criteriaItems`、已盖章复核、W268/W281 旧行为及显式判据覆盖保持不变。W290 非 advisory；不发明新 Markdown 归属语义。
- 应用锁、令牌、candidate 守恒、写入字节和归档安全门保持不变。
- 每任务 RED→GREEN；完整测试、类型检查、构建、独立 review 均是合并门槛。
- #277 只记建议与待裁定事项；不扩张本轮能力。完成后本地合回 `main` 并推送 `origin main`，一次性授权不延续。

## Review Focus

1. 原始 HTML 中的字面 `<!--` / 围栏不得掩盖后续可见候选；不可见示例自身不得成为候选。
2. 危险写不能因保留正文、批量调用或插入带章复核而绕过；W268/W281 原有结果不因重复 W290 改变。
3. JSON 中候选位置和 `criteriaItems` 必须正确区分；恢复完整 patch 的显示开关不能进令牌或 `nextCommand`。
4. 确认混合盖章的同名标签只推荐可寻址的物理序号；跳号备选不能误用 stdin 或占用编号。
5. W272 的合并行、超限行、重叠归属和占号场景不得给出明显不可执行的预演命令。

---

### Task 1: 判据保护与围栏提示

**Files:** `src/ledger-edit.ts`, `src/ledger-check.ts`, `src/ledger.ts`, `src/cli.ts`, `src/round44-criteria-candidates.test.ts`, `src/{criteria-boundaries,criteria-termination,round38-fence-criteria}.test.ts`，以及读取、关闭与诊断说明。

**Interfaces:** `criteriaCandidates(lines, offset)` 产出绝对 `{line, firstItemLine, reason: "prose" | "short-label"}`；W290 diagnostic 带 `candidates[]`。候选以已有 W268/W281 边界去重。批量和单条从正文取判据共用拒绝逻辑。

- [x] RED: 普通说明和注意标签后的换型/重启列表，局部粗体解释；断言 W290、strict 3、关闭 2 且 SHA 不变。显式复核、带章、非目标、后续步骤、围栏、空列表、既有续编号为负对照。
- [x] GREEN: 共享可见性扫描，读视图显示绝对候选行且判据仍 A/B；批量拒绝不生成假想 diff，明确判据仍可关闭。调整只保证读投影而不再允许静默关闭的旧测试。
- [x] 终审 RED→GREEN: literal HTML comment/fence、插入带章块隐藏警告；围栏提示改成「审阅」而非断言解析结果。
- [x] 定向命令：`TZ=UTC bun test src/round44-criteria-candidates.test.ts src/criteria-boundaries.test.ts src/sentence-label-guard.test.ts src/round38-fence-criteria.test.ts`。

### Task 2: #284 关闭预演摘要

**Files:** `src/cli.ts`, `src/preview-operation.ts`, `src/{round36-close-archive,round44-workflow-output}.test.ts`, `docs/spec.md`, `skills/issuemd/references/new-and-close.md`。

**Interfaces:** 单条与批量备份预演默认摘要；`--archive-patch` 作为显示开关恢复旧组合 diff。`archive` 形状、令牌和应用命令不变。prune 不变。

- [x] RED: 两种 close 默认 diff 中 `+` 侧不重复正文，选项恢复完整组合 diff，应用令牌无差异。
- [x] GREEN: 复用摘要；说明以原文和帧摘要复核，不保证所有载荷行都出现在删除 hunk。同步参考与 help，继续遵守短参考 2000 B 与总阅读 8192 B 上限。

### Task 3: #193/#256/#260/#234 提示和回执

**Files:** `src/{cli,ledger-check,ledger,issue-id,expunge}.ts`, `src/{round37-w272,round44-workflow-output}.test.ts` 和既有回归测试；同步受影响参考文档。

**Interfaces:** W272 按读取到的归档候选列行号和预演步骤；`new` 重名 JSON 带 `existingId`/`existingIds` 与 `existingSummary`；`skipped` 不改；`--before` 只宣传可寻址锚点；连续重复 note 回执追加 `noteKey`。

- [x] RED: 合并行需分、超宽行不能自动分、重叠和被引用的归档不给明显会失败的建议；预演之后的真实 split/prune 在安全夹具通过。
- [x] RED: 重名结构化数据、成功后无错误重试建议、句子候选、duplicate key。GREEN: 保留兼容字段与写门禁，stdin 提示重送相同输入；混合句子候选只列真实盖章 occurrence。
- [x] 定向命令：`TZ=UTC bun test src/round37-w272.test.ts src/round44-workflow-output.test.ts src/round40-reservations.test.ts src/new-skip-note.test.ts`。

### Task 4: 独立终审、验证与交接

- [x] 设计独立 builder check；将八项裁定写入 spec §F。独立代码审阅后按问题逐项修复，未扩大 #277。
- [x] 分支终审后全量：`TZ=UTC npm test` 2938 通过、0 失败（229 文件）；`npm run typecheck`、`npm run build` 通过。
- [x] 已合入 `main`，用构建产物复跑三本真账：SHA 不变，0 error / 0 W290。见 handoff 第四十四轮。
- [x] 更新交接，不写死 HEAD。推送后的同步状态用 `git rev-list --left-right --count origin/main...main` 核对；一次性授权只适用于本轮。
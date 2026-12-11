# 写入安全与批量追加 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修掉真实 Windows 上会放行的同大小替换、让预演令牌绑定计划读取的归档事实、收紧 `close` 裸快照、补齐批量追加入口，并把 `expunge` 的规模与落点变成可观测。

**Architecture:** 三个共用小接缝——(1) `writeAtomically` 以内容摘要作最后判据；(2) `RunContext` 的读集见证在打开台账前捕获、进入 inputs 段、锁内重验；(3) `WritePlan.requiresFullToken` 让破坏性由计划属性决定。各动词只声明自己的读集与破坏性，不各写一套。

**Tech Stack:** TypeScript、Bun 测试、Node 24、现有 `executeWrite` planner/executor 架构。

**Spec:** `docs/superpowers/specs/2026-12-11-write-safety-and-batch-append-design.md`（含 §10 两份独立审阅的处置，优先于草稿）

## Global Constraints

- 不改归档帧格式、表结构、诊断码含义、既有退出码语义。
- 真实台账只读；写入验证一律隔离夹具。本机缺测试者归档属预期。
- 旧 `S`/`S-I` 令牌语义：破坏性动词拒绝裸 `S`，非破坏性路径不变。
- 每任务：定向测试 + `npm run typecheck`；合入前一次全量 + golden。
- 提交信息用 Conventional Commits，结尾 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。
- 不写死 commit hash；handoff 用动态查询。

## Review Focus

- 读集见证的捕获时机：早于打开台账，否则正确的 `S-I` 会被判 inputs changed。
- 读集见证的路径必须与规划器实际读的归档一致（不能用 `<stem>.archive.md` 占位符）。
- 锁内重验在 ledger-only 分支没有现成接缝，必须新增 `beforeWrite`。
- 破坏性谓词不能宽到把默认 close（`--criteria-from-body` 且判据未变）也拦下。
- 批量 close 的 step `Pick` 会丢新字段。

---

### Task 1: P0 Windows 写入守卫（已完成）

- [x] `writeAtomically` 在 rename 前按内容摘要判 stale；`readRaw` 记录 `sha256`。
- [x] 测试 `a stat identity that matches while the bytes changed is still stale`。
- [x] 提交 `98b30c1`。

### Task 2: 读集见证机制（§3）

**Files:**
- Modify: `src/cli-preview.ts`（`RunContext`、`readSet` 捕获、`currentInputs`、`inputDigestRefusal`）
- Modify: `src/write/types.ts`（`ApplyPolicy.readSet`）
- Modify: `src/write/executor.ts`（打开前捕获、锁内重验、`lockedWrite` 的 `beforeWrite`）
- Modify: `src/cli-commit.ts`（`lockedWrite` 增加 `beforeWrite`）
- Modify: `src/write/snapshot.ts`（`archiveLocation()` 真实路径）
- Test: `tests/write/read-set.test.ts`

**Interfaces:**
- `RunContext.readSet?: () => { name: string; path: string }[]`
- `ApplyPolicy.readSet?: () => readonly { name: string; path: string }[]`
- `readSetIdentity(path: string): string`（`lstatSync({bigint:true})` 的 dev/ino + ns 时间，缺失 `absent`，不可读 `unreadable:<code>`）
- `lockedWrite(..., beforeWrite?: () => CliResult | undefined)`

- [ ] **Step 1: 写失败测试** `tests/write/read-set.test.ts`

```ts
// 预演后移走归档；同一 S-I apply 必须 exit 4、台账字节不变。
test("sync --expunged rejects an apply when the archive changed after the preview", async () => {
  // 夹具：high-water 6、正文表引用 #4 的归档帧被移走
  // 1) dry-run 取 ifUnchanged
  // 2) rename 走 <stem>.archive.md
  // 3) apply 同一 token → code 4, 文件字节与 preview 前相同
});
test("sync --expunged rejects a bare snapshot", ...); // code 4
test("verbs without a read set keep their token bytes", ...); // new/close/body 单条不变
```

- [ ] **Step 2: 运行确认 RED**（`sync` 仍 exit 0）

- [ ] **Step 3: 实现**
  - `readSetIdentity` 用 bigint stats。
  - `executeWrite` 每次 attempt **先**捕获读集见证（推入 `context.reads`，`flag: "read:<name>"`），**再** `openWriteSnapshot`；规划完再捕获一次比较，不同则 `retryPreview(..., "plan-changed")`。
  - `currentInputs` 排序已含伪输入；`inputDigestRefusal` 对 `read:` 前缀单独措辞；gate 无 inputs 段而有见证 → exit 4。
  - `lockedWrite` 增加 `beforeWrite`，在 `withLedgerLock` 内、`writeAtomically` 前调用；返回值为 refusal 即 `retryPreview(..., "plan-changed")`。
  - 三个提交分支（ledger-only/frames/target）都传同一比较函数。

- [ ] **Step 4: 运行 GREEN**：`TZ=UTC bun test tests/write/read-set.test.ts tests/check/missing-ids.test.ts`

- [ ] **Step 5: 提交**

### Task 3: `sync --expunged` 声明读集（§3 消费者）

**Files:** Modify `src/commands/maintenance.ts`（`cmdSync` 的 `v.expunged` 分支）、`src/cli-shared.ts`（`archiveLocationFor`）；Test `tests/check/missing-ids.test.ts`。

- [ ] **Step 1: 测试**：预演后**内容**变化（追加一帧）→ exit 4；预演后归档改名歧义解除 → exit 4。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - `archiveLocationFor(ledgerPath): { path?: string; problem?: "ambiguous" | "unreadable" }` 复用 `archiveNameOf` 的目录项身份解析（不是 `archiveNameHint`）。
  - `cmdSync` 的 `if (v.expunged) return sync(planSyncExpunged, {})` 改为带 `readSet: () => [{ name: "archive", path: archiveLocationFor(path).path ?? placeholderWithProblem }]` 的策略；`problem` 编码进见证。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 4: #326 `sync --expunged --ids`

**Files:** Modify `src/cli-shared.ts`（`OPTIONS`）、`src/cli-help.ts`（`COMMANDS.sync.options` + 帮助）、`src/commands/maintenance.ts`、`src/write/planners/sync.ts`；Test `tests/check/missing-ids.test.ts`。

- [ ] **Step 1: 测试**

```ts
test("--ids retires only the selected gaps and leaves the rest to W282", ...);
test("--ids with a non-candidate, an empty set, or without --expunged is exit 2 and writes nothing", ...);
```

- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - `--ids` 可重复、支持区间/逗号；用 `parseIdRanges` 规范化为集合，放进操作摘要（令牌绑定集合而非拼写）。
  - `cmdSync`：`v.ids != null && !v.expunged` → exit 2。
  - `planSyncExpunged`：候选为空时先校验 `--ids`；集合必须 ⊆ 候选，否则 exit 2 列出。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 5: #308 `close` 破坏性计划属性

**Files:** Modify `src/write/types.ts`（`WritePlan.requiresFullToken?: string`）、`src/write/executor.ts`（`commitPlan` 检查）、`src/write/planners/close.ts`（`planOpenClose` 结果、`planClosedRow`、`planCloseBatch`）、`src/close-workflow.ts`（`BatchStep` 的 `Pick` 加字段）；Test `tests/write/destructive-token.test.ts`、`tests/close/close-batch.test.ts`。

- [ ] **Step 1: 测试**

```ts
test("a destructive close refuses a bare snapshot", ...);   // --drop-body 或改判据，裸 S → 4
test("the same close applies with the preview's S-I", ...); // → 0
test("a default close with --criteria-from-body keeps applying without a preview", ...); // → 0
test("a closed-row criteria correction refuses a bare snapshot", ...); // planClosedRow
test("a batch with --drop-body refuses a bare snapshot", ...);
```

- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - 谓词（在计划生成处）：`(dropBody && block != null) || (提供的判据文本 != 当前 cell)`；`--criteria-from-body` 提升文本等于当前 cell 时不算。
  - `commitPlan`：`!dryRun && plan.requiresFullToken && context.gate && (gate.identity == null || gate.operation == null) && !gate.legacy` → `retryPreview`；`change.unchanged` 与给了 `--if-plan` 的情形不触发；`gate.legacy` 走 `inputsRefusal`。
  - 批量按 step OR，最终计划设置。
  - 批量拒绝文案不写「无预览直接关闭」。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 6: #215 批量替换点名最新复核轮

**Files:** Modify `src/write/planners/body.ts`（`planBodyFromManifest`、`blockReport` 输出扩展）；Test `tests/body/block-shrink.test.ts` 或新 `tests/body/newest-round-rewrite.test.ts`.

- [ ] **Step 1: 测试**

```ts
test("a manifest replacement that rewrites the newest round names it", ...); // items[].blocks.replacedNewest
test("rewriting an older round or adding blocks does not name the newest", ...);
```

- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - 对每个被改写的 id：`roundBlocks` + `rankRoundBlocks(..., 1, new Set())`，取 `keep` 值为 `latest 1` 的全部块（同 seq 一轮），比较其**跨度内全部文本**（含子块），忽略工具印章行；不同则 `replacedNewest: [{label, lines, bytes}]`，并加一行报告；只有匹配块仍保留原印章时才说 `stamp kept`。
  - 保留 `added/removed/renamed`；配对歧义时不猜。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 7: #329 `expunge` 规模与落点可视化

**Files:** Modify `src/write/planners/maintenance.ts`（report/JSON）、`src/ledger-check.ts`（`expunged[].rows` + note）、`src/expunge-to.ts`（有界行数读取）；Test `tests/archive/expunge.test.ts`、`tests/archive/expunge-to.test.ts`。

- [ ] **Step 1: 测试**
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - `N >= 2` 时首行 `N of M closed row(s) → PATH (K remain …)`，物理行口径；`N = 1` 逐字不变；JSON `target` 增 `closedRows/remaining`（仅多行）。
  - `check` 的 `expunged[]` 增 `rows`：前 256 KiB、no-follow、循环短读、必须看到生成头 + 完整表 + 终止行或 EOF，否则省略键；多目标去重；`closed == 0` 且目标有行时加 note。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 8: #330 `expunge --to` 父路径解析

**Files:** Modify `src/expunge-destination.ts`；Test `tests/archive/expunge-to.test.ts`。

- [ ] **Step 1: 测试**：`link -> store/real`，`--to link/../out.md` 的预览记录路径与文件系统落点一致；普通 `--to out.md` 逐字不变；`missing/../x.md` → exit 2；终点 `x.md/` → exit 2。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - 逐段解析父目录（遇符号链接替换为目标、`..` 在已解析目标上回退）；最终文件名单独保留，既有最终符号链接拒绝不变。
  - 若 Node/Bun 行为不一致，退化为拒绝含 `..` 且父路径含符号链接的输入（exit 2，指名用 realpath 后的路径）。
- [ ] **Step 4: GREEN（Node 与 Bun 各跑一次）**
- [ ] **Step 5: 提交**

### Task 9: #159 `body --append --from-manifest`

**Files:** Modify `src/write/planners/body.ts`（抽 `planAppendEdit`、`planBodyFromManifest` 的 append 模式、`manifestPlanTokenOf` 的 `options.mode`）、`src/commands/body.ts`（`--append --from-manifest` 接线）、`src/cli-help.ts`；Test `tests/body/body-manifest-append.test.ts`、`tests/body/body-manifest-cli.test.ts`、`tests/write/plan-token-pin.test.ts`。

- [ ] **Step 1: 测试**
  - 两条 append 批量字节 == 两次单条 append。
  - 第二项重复标签/截断判据/无正文 → 整条 exit 2/3 零写。
  - append/replacement 换票 exit 4。
  - 同一天两次批量 seq 递增；跨日复用令牌写审阅日期。
  - 条目文件预演后修改 → exit 4。
  - 新增引用定义冲突 → exit 2（含 replacement 的独立回归）。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
  - 抽 `planAppendEdit`：保留围栏、`currentLabels`、`boldOpen` 折叠、日期标签、`unusedReviewLabel`、incoming 判据标签拒绝、`appendedDuplicate`、印章剥离、惰性 seq、stop 头回执、盖章后判据提示；返回 `{at, inserted, stampCounts?, relabeled?}` 或具名拒绝。
  - 单条 append 改调用它；批量对**原始**行与原始 ledger 每项调用，按 `at` 降序一次 `insertBlock` 拼接；`--before/--occurrence/dropCriteria/allowArchivedDrop`、id 位置参数在 append 模式 exit 2；唯一 id、唯一开放正文（空白项也要求）。
  - 追加走受门禁 ledger-only 预览（`--dry-run` XOR `--if-plan`），`--if-unchanged` 拒绝；`options.mode: "append"` 只进 append 令牌，replacement 令牌不变；全空白不出令牌/`nextCommand`；注入标题与印章用 `snap.dates().given ?? today`。
  - 引用定义：新增定义与任何现存有效定义（含选中正文）冲突、或彼此冲突 → exit 2。
- [ ] **Step 4: GREEN**
- [ ] **Step 5: 提交**

### Task 10: 迁移、文档与收尾

- [ ] 更新活测试与冻结用例：读集 inputs 段、裸 S 应用（`tests/check/missing-ids.test.ts`、`tests/close/close-batch.test.ts`、`tests/write/write-executor.test.ts` 的 `normalize`）。
- [ ] `scripts/golden-normalize.mjs`：S-I 只掩码 identity 段，inputs 段保留（或按新 schema 掩码并说明）。
- [ ] 只按 `--only/--source` 重录受影响用例，`verify` 确认仍计入 verified；已退役用例不借重录覆盖。
- [ ] 文档：`docs/spec.md` §7.8a/§7.2a/§8、`skills/issuemd/references/{writing,check-codes,compaction}.md`、`--help`。
- [ ] 全量 `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`、`npm run golden`、win32 模拟定向。
- [ ] 合入 `main`、`npm run build`、推送、记录 CI。
- [ ] 更新 `docs/handoff/handoff.md`（不写死 hash）。

# 写安全收口与读写一致性 Implementation Plan（第三十四轮）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 关闭 dogfood 台账第五十五轮后的数据安全与读写一致性缺口：reopen 无归档提示、整篇替换块级回执、append 重复标签闸门、check/show/list/counts/find/prune/W203 的对齐，以及 `body --from-manifest` 批量入口。

**Architecture:** 每个任务只落在一个既有模块 + 其测试。诊断在 `ledger-edit.ts`/`ledger-check.ts`，写命令在 `cli.ts`，读视图在 `ledger-read.ts`/`ledger-read`，搜索在 `ledger-search.ts`，批量入口复用 `body-manifest.ts` 与 `manifestPlanToken`。

**Tech Stack:** TypeScript、Bun test、Node CLI（`node scripts/build.mjs --out .dist-test && bun test src tests`）。

**Spec:** `docs/superpowers/specs/2026-12-01-write-safety-and-read-consistency-design.md`

## Global Constraints

- 文本模式输出逐字节不变，除非任务明确列出。
- 每个写命令保持原子写、`--dry-run`、`--if-unchanged`；不新增退出码。
- JSON 字段只增不改。
- 外部台账只读。
- 每个 commit 前 `npm run typecheck && TZ=UTC npm test`；合入 main 后 `npm run build`。
- 提交信息 `fix:`/`feat:`/`docs:` 单行正文。
- 测试命名引用台账编号（A1→#191 等）。

## 任务顺序

先 B 组（机械、低风险）再 A 组（写安全）再 C1（最大）。每完成一个任务提交一笔。

---

### Task 1: `check --json` 的 `diagnostics`（B1/#189）

**Files:** `src/cli.ts` (cmdCheck JSON 分支 ~575), `src/json-diagnostics.test.ts` (新建)

- [ ] 写失败测试：干净台账 `check --json` 顶层有 `diagnostics`，形状 `{errors:[],warnings:[]}`；与 `list`/`show`/`counts` 同形；有 warning 时两边逐项相等。
- [ ] 实现：JSON 分支追加 `...diagnosticsField(report.errors, report.warnings)`。
- [ ] 跑测试转绿；typecheck。

**验证：** 新测试 + 既有 `tests/ledger-check.test.ts` 不回归（旧键仍在）。

---

### Task 2: TEMPLATE 尾换行（B2/#190）

**Files:** `TEMPLATE.md`, `src/dogfood.test.ts`, `src/template-newline.test.ts`(新建)

- [ ] 写测试：`TEMPLATE.md` 以单个 `\n` 结尾；`cp` + `new` 后文件以 `\n` 结尾；既有无尾换行文件经 `new/body/close` 仍无尾换行。
- [ ] 在 `TEMPLATE.md` 末尾补一个 `\n`。
- [ ] 修 `dogfood.test.ts` 中依赖 TEMPLATE 无尾换行的用例：把「无尾换行」输入改为显式构造（`.replace(/\n$/,"")`）。
- [ ] 全量测试。

**验证：** 新增测试 + patch 用例仍绿。

---

### Task 3: `show --label` 规范化 + 关闭记录顺序 + close 归档行号（B3/#194）

**Files:** `src/cli.ts` (cmdShow ~795/875/892, cmdClose bodyNotice ~2470), `src/show-label.test.ts`(新建)

- [ ] 测试：`--label '**根因**'` 与 `--label 根因` rc=0 同输出；未知名两者 rc=1。
- [ ] 测试：已关闭项 `show` 文本输出中关闭记录行号 < 正文起始行号。
- [ ] 测试：`close --keep-body` stderr 含 `at L<n>`，n 与文件里归档标题行号一致。
- [ ] 实现：`--label` 输入 `v.label.trim().replace(/^\*+|\*+$/g,"").trim()` 再 `labelName`；`closedCriteriaLabel` 用同一规范化。
- [ ] 实现：`cmdShow` 文本分支调序（判据 → notes → 正文）。
- [ ] 实现：`cmdClose` 在 `finalLines` 上定位归档标题行，写入 `at L<n>`。

**验证：** 新测试 + 既有 `closed-label.test.ts` 不回归。

---

### Task 4: 未命中标签文案（B4/#199,#192）

**Files:** `src/cli.ts` (cmdBody `--before` ~2985, cmdShow label miss ~900), `src/label-miss.test.ts`(新建)

- [ ] 测试：`--before` 未知标签时 stderr 含 `did you mean`、≤6 行候选、`--before LABEL inserts`；近邻（编辑距离 1）命中 did-you-mean。
- [ ] 测试：`show --label` 未命中，标签逐行带 `**`。
- [ ] 实现：抽 `suggestLabel(wanted, available)` 工具；重写两处文案。
- [ ] 全量测试。

**验证：** 新测试 + `append-before.test.ts` 不回归。

---

### Task 5: `list` 多值 + `counts.byPriority`（B5/#200）

**Files:** `src/cli.ts` (OPTIONS、run `one/many`、cmdList ~651), `src/ledger-read.ts` (filterRows), `src/ledger-check.ts` (counts), `fixtures/canonical-clean.expected.json`, `src/list-multi.test.ts`(新建)

- [ ] 测试：`--priority P0 --priority P1` 与 `--priority P0,P1` 结果一致且为并集；`--priority P9,P1` exit 2 点名 P9；`--status 未决 --status 观察` 合并；单值/`--closed`/`--expand` 输出不变。
- [ ] 测试：`counts --json` 含 `byPriority`，`P0..P3+""` 之和 == open+closed；`check --json` 同键。
- [ ] 实现：`OPTIONS.priority/status` 改 `multiple:true`；抽 `one()`/`many()`；全命令处 `values.status`/`values.priority` 包 `one()`。
- [ ] 实现：`filterRows` 接 `string|string[]`；`cmdList` 校验与提示改集合。
- [ ] 实现：`counts` 加 `byPriority`；更新 golden json。
- [ ] 全量测试。

**验证：** 新测试 + `cli-ledger.test.ts` golden + `tests/ledger-check.test.ts`。

---

### Task 6: `find` `-` 开头模式（B6/#197）

**Files:** `src/cli.ts` (run parseArgs catch ~413, OPTION_HELP, COMMANDS.find usage), `src/find-dash.test.ts`(新建), `skills/issuemd/SKILL.md`

- [ ] 测试：`find F --file` 报错含完整可执行 `issuemd find F -- '--file'`；照抄能跑通；`find F -- '--file'` 回归；`find --help` 含 `--` 示例。
- [ ] 实现：catch 分支识别 `ERR_PARSE_ARGS_UNKNOWN_OPTION` + `argv[0]==="find"`，取 token 与 FILE，shell 引号重建。
- [ ] 更新 help/SKILL。
- [ ] 全量测试。

**验证：** 新测试 + `find` 既有测试。

---

### Task 7: prune / W250 三类失败文案（B7/#193）

**Files:** `src/ledger.ts` (prunableArchive ~969), `src/ledger-check.ts` (W250 ~380), `src/prune-messages.test.ts`(新建)

- [ ] 测试：开放项 prune 文案含「is open, not a closed row」；合并行含 `split` + 行号；无归档仍 `no kept-body archive`；W250 对合并行含 `split ... then ... prune`，单号行逐字不变。
- [ ] 实现：`prunableArchive` 按 owner/table/archive 分支出文案。
- [ ] 实现：W250 判定合并行。
- [ ] 全量测试。

**验证：** 新测试 + `prune-legacy.test.ts`/`prune-blank-lines.test.ts`。

---

### Task 8: W203 advisory（B8/#160）

**Files:** `src/ledger-check.ts` (STRICT_EXEMPT_WARNINGS), `src/cli.ts` (OPTION_HELP strict), `src/round30-small.test.ts`, `src/w203-advisory.test.ts`(新建), `skills/issuemd/SKILL.md`

- [ ] 测试：块外 W203 + `--strict` exit 0，warning 仍在；干净台账 strict exit 0。
- [ ] 实现：加入豁免集；改 `round30-small.test.ts` 的 exit 3 断言为 0。
- [ ] 更新 help/SKILL。
- [ ] 全量测试。

**验证：** 新测试 + 改后 round30。

---

### Task 9: `body --body-file` 块级回执（A2/#196）

**Files:** `src/cli.ts` (cmdBody replace 分支 ~3022-3062), `src/body-block-receipt.test.ts`(新建)

- [ ] 测试：三块正文 → 去掉 `根因` 块替换，stderr 含 `body blocks: +0 -1` 与 `removed non-empty block(s)` 点名；`--dry-run` 同；回灌同正文无该行；重复标签块按多重集配对。
- [ ] 实现：写前/写后 `labelBlocksIn` 取逐次出现，多重集配对；生成 report 行。
- [ ] 全量测试。

**验证：** 新测试 + `content-integrity.test.ts`。

---

### Task 10: `body --append` 重复标签闸门（A3/#201）

**Files:** `src/cli.ts` (cmdBody append 分支 ~2951-3021), `src/append-duplicate.test.ts`(新建)

- [ ] 测试：同标签 append 两次，第二次 exit 2、文件不变、文案含三条出路；Q/A 对话可重复；`复测记录 N` 自动唯一化不变；块缺失分支同样闸门。
- [ ] 实现：插入后比较出现次数；豁免 Q/A。
- [ ] 全量测试。

**验证：** 新测试 + `append-injection.test.ts`/`append-before.test.ts` 不回归。

---

### Task 11: reopen 无归档提示（A1/#191）

**Files:** `src/cli.ts` (cmdReopen ~2769), `src/reopen-empty.test.ts`(新建)

- [ ] 测试：默认 close → reopen，stderr 含「no kept-body archive」「empty skeleton」「git」；`--keep-body` → reopen 无该行；`--dry-run` 也有该行。
- [ ] 实现：`archived == null` 且成功时追加 note；顺序在 W261 之前。
- [ ] 全量测试。

**验证：** 新测试 + `round22.test.ts`/`content-integrity.test.ts`。

---

### Task 12: `body --from-manifest` 接线（C1/#159,#161）

**Files:** `src/cli.ts` (cmdBody 新分支、COMMANDS、OPTIONS、OPTION_HELP), `src/body-manifest-cli.test.ts`(新建), `src/body-manifest.ts`(如需暴露内部)

- [ ] 测试（成功）：3 条 manifest，一次写 1 个 snapshot；`list --json` 三条新正文；未选正文逐字节不变。
- [ ] 测试（失败零写）：第 2 条正文含 `## 标题` → exit 2，文件字节不变。
- [ ] 测试（token）：`--dry-run` 拿 plan，正文不变 → `--if-plan` rc=0；预演后改一个正文 → rc=4 点名该文件；预演后改台账 → rc=4。
- [ ] 测试（守恒）：构造「区间外字节改动」的候选 → 拒绝。
- [ ] 实现：`cmdBodyFromManifest(file, manifest, v)`：
  - `captureManifest`；编码/行尾闸门；
  - 每条 id → 唯一 owner（跨表+unreadable）且开放；唯一正文块（`idText` 比对）；
  - 规范化 + 逆序替换载荷；
  - 守恒证明（剔除替换区间后逐字节相等）；
  - 写回读回校验；
  - 判据多重集报告；
  - 预览 diff + plan；应用重算 + commit。
- [ ] CLI 接线 + help。
- [ ] 全量测试。

**验证：** 新测试 + `body-manifest.test.ts` 不回归。

---

### Task 13: 文档 + handoff

**Files:** `docs/spec.md`, `skills/issuemd/SKILL.md`, `docs/handoff/handoff.md`

- [ ] 按 spec「文档更新」逐条写。
- [ ] 更新 handoff：第三十四轮小节、一句话现状、等待项（#155 阈值、#158/#159 剩余、#198 批量优先级）。

**验证：** `npm run typecheck`；文档 grep 与实现一致。

## 提交与合入

- 每 Task 一个 commit（fix: 或 feat:）。
- 全部绿后 `git checkout main && git merge --ff-only <branch>`。
- `npm run build`；本地验证 `issuemd --version`。
- push 由用户/本轮临时授权执行（见 handoff）。
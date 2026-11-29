# 第三十轮实现计划：静默丢正文、W271 作用域、已关闭读视图

依据：`docs/superpowers/specs/2026-11-29-silent-loss-and-reference-scope-design.md`
基线：`main` @ 本轮起点（typecheck 0、`npm test` 1086 pass / 0 fail）。
工作分支：`feat/round30-silent-loss-reference-scope`。每个阶段一笔提交。

TDD 约定：先写 RED 用例、确认失败原因，再改实现；每阶段跑
`npm run typecheck && npm test`；全部完成后 `npm run build`。
测试全部走 `src/cli.ts` 的 `run([...])`（见 `src/cross-ledger-refs.test.ts` 的模式）。

---

## 阶段 1：`#155` 句子粗体截断判据的守卫（W268 扩展）

**Red（新文件 `src/sentence-label-guard.test.ts`）**

- `TEMPLATE.md` + `new --body-file`：判据 `1. 甲条` → 句子粗体
  `**根因 A 已验证是「纯环境」**：TMPDIR 后恢复。` → `2. 乙条`：
  - `check --json` 的 W268 含该行行号；
  - `close --criteria-from-body` rc=2 且文件字节不变。
- 反例（必须不报）：
  - `**复核记录**：第三轮复测，判据未变。`（`isReviewSectionLabel` 命中）；
  - `**补充判据**：…`（`isCriteriaLabel`）；
  - 句子粗体后**没有**接续列表项；
  - 现象小节里的 `**根因**：…`。

**实现（`src/ledger-edit.ts` `criteriaBoundaryHints`）**

在现有「独立粗体行」判定之后补一条分支：
`parseLabelLine` 命中、标签不是 `isCriteriaLabel`、不是 `isReviewSectionLabel`、
粗体原文（`visibility.text` 的 `**…**` 段）满足「句末标点 / 字符数 > 12」、
且 `continuesCriteriaList(...)` 为真 → 报 hint：
`bold label **X** ends the criteria block; write it as its own section or as **复核记录**：`。

阈值常量 `SENTENCE_LABEL_CHARS = 12`，与 `>12`（不是 `>=`）写进注释。

**验证**：`round28-small`/`criteria-boundaries`/`criteria-pointers`/`dogfood` 全绿；
三份真实台账 `check --json` 的 W268 计数不增加。

提交：`fix: warn when a sentence-shaped bold line cuts the criteria block (#155)`

---

## 阶段 2：`#162` prune 空行

**Red（新文件 `src/prune-blank-lines.test.ts`）**

- `TEMPLATE.md` + 3 条 `new`/`body`/`close --keep-body`；先手工在块尾加空行
  造出现场（与 #162 一致）。
- 依次 prune #1 #2 #3：每步末尾空行恒为 1。
- 只 prune 尾块：末尾空行恒为 1。
- 中间块删除后 `## 附录` 与下一个 `###` 之间恰好 1 个空行。
- 全部 prune 后文件末尾不是多行空行。
- 回归：`prune-legacy.test.ts` 全绿；`reopen` 的 `restoreAtEof` 用例全绿。

**实现**

1. `src/ledger.ts` `prunableArchive()`：`target` 增
   `{ start: section.line_start, end: framingEnd, deleteStart, deleteEnd }`：
   - `deleteStart` = 若 `section.line_start - 1` 是空行且再上一行非空，则 `section.line_start - 1`，否则 `section.line_start`；
   - `deleteEnd` = `section.line_end`（已证明其后全空）。
   回执改用 `start`/`end`（保持 `pruned #N archive at Lx-Ly` 文案）。
2. `src/cli.ts` `cmdPrune`：`candidate.splice(deleteStart - 1, deleteEnd - deleteStart + 1)`；
   之后若 `candidate[idx-1]`（上一行）与 `candidate[idx]`（下一行）都存在且都非空，
   在 `idx` 插入一个空行。
3. `commit` 去掉 `preserveTrailingBlanks: true`。

**验证**：`tests/` 下 write-safety 全绿；两处快照守卫测试不改。

提交：`fix: prune removes its own block separators instead of leaving blank lines (#162)`

---

## 阶段 3：`#156` close 幂等

**Red（`src/close-idempotent.test.ts`）**

- 连续两次 `close --status 已修 --criteria '1. NEW'`：第二次 `(no changes)` exit 0、字节不变。
- 同状态 + 不同判据 + `--status`：仍 exit 2。
- `close --criteria '1. NEW'`（不带 `--status`）第二次：`(no changes)`。
- `close --status 已修`（无判据）第二次：`(no changes)`。
- `--dry-run` 两种 no-op 都是 `(no changes)`。

**实现（`src/cli.ts` `cmdClose` closed 分支）**

在现有 exit-2 判定之前插入：
```ts
const sameStatus = v.status == null || v.status === found.row.status;
const criteriaValue = v.criteria == null ? undefined : unescapeCell(v.criteria).replace(/[\r\n]+/g, " ");
const sameCriteria = criteriaValue == null || criteriaValue === (found.row.criteria ?? "");
if (sameStatus && sameCriteria && !v["keep-body"] && !v["criteria-from-body"] && !v["no-criteria"]) {
  return commit(file, loaded, errors, loaded.lines, !!v["dry-run"]);
}
```
Order: 放在 `v.criteria == null && v.status != null` 的旧拒绝**之前**。

**验证**：`dogfood` 中 close 用例全绿。

提交：`fix: make close idempotent when status and criteria already match (#156)`

---

## 阶段 4：`#157` 已关闭 `--label` 读表格判据 + `--archived`

**Red（`src/closed-label.test.ts`）**

- 关闭时 `--criteria '1. NEW' --keep-body`：`show 1 --label 验收判据` 含 `NEW`、不含 `OLD`。
- `--label 验收判据` 去掉标签行 == `.criteria`（开放/关闭两态）。
- `--label 验收判据 --archived` 含 `OLD`，stderr 含 `archived`。
- 开放项 `--label` 行为不变（#29 用例仍在）。
- `--label 现象` 在已关闭项：stderr 有 `archived snapshot` note。
- `--archived` 与 `--body-only` 互斥（exit 2）；`--archived` 不带 `--label` → exit 2。

**实现**

- `COMMANDS.show.options` 增 `archived`；`OPTION_HELP.archived`。
- `cmdShow`：`--archived` 只允许配 `--label`。
- `--label` 分支：`view.table === "closed"` 且 `labelName ∈ {验收判据}` 且 `!v.archived`：
  - `criteria` 非空 → `ok("**验收判据**：\n" + criteria + "\n")`（`--json` 时 `paragraph`/`paragraphLines`）；
  - 空 → `(no label)` + stderr。
- 其他 closed + `--label`（含 `--archived`）读归档，stderr 加 note。

**验证**：`round20`/`read-contract`/`round28-small` 全绿。

提交：`feat: read the table criteria for --label on closed issues, add --archived (#157)`

---

## 阶段 5：`#154` 候选上限与自指正文

**Red（`src/new-self-reference.test.ts`）**

- 空台账 `new --title x --body-file <含「本条 #1 尚未实现」>` 得 1。
- 夹具最大号 557、正文含 `引用了 Orca 的 #900 的结论。`：`new --id 900` rc=0；默认得 558。

**实现**

- `cmdNew`：删除 `commit` 的 `validateCandidate` 中 prose 分支（保留 cited 分支）。
- 既有 `proseReservations`（写入前）仍用于默认取号与 `--id`，行为不变。

**验证**：`cross-ledger-refs`/`reference-ceiling` 全绿；W225 表占用仍拒绝（`dogfood` 有例）。

提交：`fix: stop the new body from reserving its own id (#154)`

---

## 阶段 6：`#153` 来源作用域（块级继承 + `X 的 #N`）

**Red（`src/w271-scope.test.ts`）**

- `Orca 的 #446` / `ccmem 的 #585` → 不报。
- `Orca 台账的体积分解如下。` + 下一行 `- #558`（≤ 上限）→ 不报；
  `- #600`（> 上限）→ 不报（不再靠上限翻转）。
- `本台账最大号 147，却因为引用了 Orca 的 #446/#453` → 不报。
- `见本台账 #558`、`见 #558` → 仍报、仍占号。
- `已关闭表的 #21`、`上一轮的 #22` → 仍 local（汉字名不是来源）。
- 段落结束（空行）后裸写 `#21` → 仍报（继承不跨空行）。
- Orca 台账 `#454`/`#455` 仍报（真悬空）。

**实现（`src/ledger-search.ts`，按复审 B1/B2/S1 收窄）**

- `mentionInScope(kind, …)`：`local` 仍被 `。` 截断（`reference-ceiling` 的
  「本台账已关闭。见 #999」保持 W271=[]）；`external` 不再被 `。` 截断；
  `[.!?](?=\s)` 与「；另见」两类仍清。
- `proseReferences()` 的 `inherited`：只在上一行与当前行**都非空**时传递；
  空行清空（B1）。标题行 / 表格行也参与更新但不产生引用。
- `LEDGER_POSSESSIVE`：名字必须是 `^[\p{Script=Latin}\p{N}_.-]+$`（S1）；
  汉字名一律不当作来源（退回裸写规则，≤ 上限才占号）。
- 新增 `nearestMention` / `contextOf`，`externalLedgerContext(text, column, inherited)`。

**验证**：`cross-ledger-refs` 中「later local clause ends the external scope」需保留
（`；另见 #21` 仍 local）。

提交：`fix: inherit prose source declarations across a paragraph and accept 'X 的 #N' (#153)`

---

## 阶段 7：W271 advisory + 文案

**Red**：dogfood 台账 `--strict` exit 0；`check` 仍列 W271。

**实现**

- `STRICT_EXEMPT_WARNINGS` 增 `"W271"`；把 `src/strict-tiers.test.ts` 的
  「W271 still fails --strict」改为「W271 stays advisory」（exit 0、warning 仍在）。
- W271 文案追加 ` Add a source prefix ('Orca 台账 #N' or 'Orca 的 #N') if it belongs to another ledger; otherwise register the id.`
- `--strict` 帮助与 `docs/spec.md`、SKILL 的豁免清单同步。

提交：`feat: treat W271 as advisory and give it an executable next step (#150/#153)`

---

## 阶段 8：`#104` `sync --merge-nearby`

**Red（`src/merge-nearby.test.ts`）**

- 补充判据含新条目 → 合并后 W264=0、criteria 含两组、正文无 `**补充判据**`。
- 纯指针 → 只删块。
- 同文块 → 只删重复块。
- `--dry-run` 不写；`--strict`（只 W264/W250）exit 0。

**实现（`src/cli.ts` 新增 `syncMergeNearby`，`src/ledger-edit.ts` 新增 `mergeSupplementIntoCanonical(bodyLines)`）**

- 遍历单号开放项；读 `criteriaOccurrencesFromLabelBlocks`；
- 对 `kind==="supplement" && !alreadyCovered`：
  - 同文/指针 → 删除该块（含标签行到块尾，保留前导空行归并）；
  - 否则把块内容（去掉标签行、去掉首尾空行）以「空行 + 原文」追加到 canonical 块末尾，再删块；
- 一次 `commit`，逐条报告。

提交：`feat: merge nearby criteria blocks with sync --merge-nearby (#104)`

---

## 阶段 9：D 小修

- W250 两处字符串 + SKILL.md:141；
- `OPTION_HELP.strict` 列全六项；
- W203 文案区分受控块内/外；
- `close --criteria`（开放分支）补 `criteriaPipeNote`。

**Red**：`src/round30-small.test.ts` 断言字符串与 stderr。

（复审 S3：同时改 `src/strict-tiers.test.ts` 的「W271 still fails --strict」为 exit 0；
复审 S5：`--criteria` 的 pipe 提示已存在，本阶段只补 `--help`/SKILL 文案，不加代码。）

提交：`docs+fix: correct W250/strict help, W203 guidance, and criteria pipe notice (#160/#111)`

---

## 阶段 10：文档、验证、集成

- `docs/spec.md`：W268 新守卫、prune 空行、close 幂等、`--label`/`--archived`、
  W271 advisory、`sync --merge-nearby`、W250 文案、`--strict` 清单。
- `skills/issuemd/SKILL.md`：同上要点。
- `npm run typecheck && npm test && npm run build`。
- 只读复测三份台账：SHA-256 前后（dogfood/cafe/orca）不变；记录 W 计数变化。
- fast-forward 合入 `main`，删分支，`npm run build`，按本轮临时授权 push。

提交：`docs: record round thirty (silent criteria loss, W271 scope, closed reads)`
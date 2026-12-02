# 第四十轮 A+B 实现计划：关闭工作流的安全与批量（#259–#265）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 未决条目上的 `close --note` 不再静默关闭；`--if-plan` 绑定路径；`close` 支持多 id 原子关闭；关闭结论可用 `--supersedes` 更正；`list --all`；两处拒绝文案可执行。

**Architecture:** 改动落在 `src/cli.ts`（`cmdClose`、`cmdList`、`cmdBody`）、`src/close-notes.ts`（标记扩展）、`src/ledger-read.ts`（show 视图）、`src/body-manifest.ts`（plan token 身份）。批量关闭通过把开放行关闭的规划抽成纯函数实现，单 id 与批量共用。每个任务一个测试文件 `src/round40-<topic>.test.ts`，沿用 `src/round39-*.test.ts` 的夹具写法（`fixtures/canonical-clean.md` + `run([...])`）。

**Tech Stack:** TypeScript，bun test，node 构建（`scripts/build.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-03-round40-close-workflow-design.md`（若有「独立审阅后的修订」一节，**该节优先**）。

## Global Constraints

- 退出码不新增：2 用法/输入，3 结构拒绝，4 过期/并发。
- 逐字节写入：除 spec 明确的改写外，任何写入不得改动目标之外的字节；台账与 `<stem>.archive.md` 的写入沿用 `commit`/`commitWithArchive`。
- 文案逐字按 spec（§3、§4、§8、§9 给了原文）。
- 不写 `issuemd_dogfooding/`、`cafe_dogfooding/`、orca 三份真实台账。
- 每个行为变化同步 `docs/spec.md`；help 同步 `src/cli.ts` COMMANDS；读视图字段同步 `skills/issuemd/references/reading.md`；写动词同步 `writing.md`/`new-and-close.md`/`concurrency.md`。
- 每个任务：先 RED 再 GREEN；`npm run typecheck` 与本任务测试通过后提交；结束跑全量 `TZ=UTC npm test`（round17 计时基准偶发失败可忽略，须注明）。提交信息结尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 单 id `close` 的所有既有行为（无门禁可写、恢复性重试 no-op、exit 4 的归档竞争文案）在批量重构后逐字不变——Task 6 先跑既有 close 相关测试文件作为护栏，重构提交与批量功能提交分开。
2. 批量中第 k 个 id 被拒时，台账与归档文件 SHA 都不变（包括归档文件此前不存在的情况：不得创建）——Task 6 断言。
3. 旧台账里没有 `supersedes=` 的帧解析结果不变；`close-note-protection.ts` 的签名识别接受新标记——Task 5 用现有 close-note 测试夹具回归。
4. 已关闭条目上的 `close --note`（不带 `--status`）照旧可写——Task 1 断言。
5. `--if-plan` 绑路径后，同一路径、内容未变的重试仍 rc=0（包括相对路径与绝对路径两种写法指向同一文件）——Task 2 断言。

---

### Task 1: #265 开放行 `close --note` 需要 `--status` + reopen 后的旧记录

**Files:** Modify `src/cli.ts`（`cmdClose` 开放行路径入口、COMMANDS.close 的 `--note` 说明、文本 show 的 closeNotes 行 :~1532）、`src/ledger-read.ts`（`closeNotes` 视图 :~821/:912 加 `beforeReopen`）、`docs/spec.md`、`skills/issuemd/references/new-and-close.md`、`reading.md`。Test: `src/round40-close-note-open.test.ts`。

- [ ] Step 1: 测试：
  - `open close --note without --status exits 2`：开放 #2，`close FILE 2 --note x` exit 2，stderr 含 `#2 is open; --note on an open issue closes it`、`issuemd close FILE 2 --status 已修`、`issuemd body FILE 2 --append --body-file`，台账 SHA 不变、无 `*.archive.md`；`--dry-run` 同样 exit 2；`--note-file` 同。
  - `open close --status 已修 --note still closes`。
  - `closed close --note without --status still appends`。
  - `reopened issue marks earlier notes`：关闭带 note → reopen → `show --json` `closeNotes[0].beforeReopen === true`；文本 show 含 `重开前`；已关闭条目 `closeNotes[0]` 无 `beforeReopen` 键。
  - `close --help` 含 `on an open issue it closes it (requires --status)`。
- [ ] Step 2: RED（当前开放行 `--note` rc=0）。
- [ ] Step 3: 实现。拒绝放在 `findRow` 之后、开放行路径的最前面（`found.table !== "closed"` 且 `note` 且 `v.status == null`）。
- [ ] Step 4: GREEN + 全量。
- [ ] Step 5: 文档；提交 `fix(close): --note on an open issue needs an explicit --status (#265)`。

### Task 2: #259 `--if-plan` token 绑定台账路径

**Files:** Modify `src/body-manifest.ts`（抽出台账身份 helper）、`src/cli.ts`（`close --note` 两处 `planTokenFor` :~3618/:~4003、`compactPlanToken` 调用 :~7310/:~7346、`closeCriteriaManifest` 的 token :~4384、`body --from-manifest` 改用同一 helper :~6543）、`docs/spec.md`、`concurrency.md`。Test: `src/round40-plan-path.test.ts`。

**Interfaces:** Produces `ledgerIdentity(path: string): { path: string; parent: string }`（实现者读 `body --from-manifest` 现有 `ledger.path`/`parentIdentity` 的计算，抽成此函数并让四个动词共用；返回值放进各自 token 的 value 对象，键名 `ledger`）。

- [ ] Step 1: 测试（每个动词一组）：A、B 两个字节相同的台账；A 上 `--dry-run` 取 token；用到 B → exit 4，B SHA 不变，`B.archive.md` 不存在，stderr 含 `bound to the file it was previewed on`；用到 A → rc=0；改 A 一个字节后 → exit 4。动词：`close --note`（开放行，带 `--status 已修`）、`close --note`（已关闭行）、`compact --bodies keep-latest=1`、`close --criteria-manifest`。另：在 A 所在目录用相对路径 `A.md` 预演、用绝对路径应用 → rc=0。
- [ ] Step 2: RED（当前跨副本 rc=0）。
- [ ] Step 3: 实现；exit 4 文案在既有首行后追加 spec §4 那句。
- [ ] Step 4: GREEN + 全量（既有 plan token 测试若硬编码 token 值需更新——只允许因加入身份而改变的值，逐个确认）。
- [ ] Step 5: 文档；提交 `fix(plan): every --if-plan token binds the ledger path (#259)`。

### Task 3: #263 `list --all`、关闭类 `--status` 自动读已关闭表、失败信封

**Files:** Modify `src/cli.ts`（`cmdList`、COMMANDS.list、OPTIONS `--all`）、`reading.md`、`docs/spec.md`。Test: `src/round40-list-all.test.ts`。

- [ ] Step 1: 测试：3 开放 + 2 已关闭 → `list --all --json` `table:"all"`、`issueCount:5`、`issues[].table` 依次 open×3 closed×2、单一 `snapshot`（等于 `list --json` 的 snapshot）；文本输出两段间一空行；`--all --status 已修` 只出已关闭段的匹配项；`--all --closed` exit 2；`list --status 已修 --json` rc=0 出已关闭行；`list --status 未决 --closed` 按现规则拒绝，且 `--json` 时 stdout 是 `ok:false` 错误信封（不是空列表信封）；`--expand` 与 `--all` 组合按 id 展开两表。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 文档；提交 `feat(list): --all lists both tables from one parse (#263)`。

### Task 4: #262 #260 拒绝文案与 W281 预演提示

**Files:** Modify `src/cli.ts`（`--before` 未命中 :~5736、append 拒绝 :~5786、`close --criteria-file` 多行 :~3527 移到 `openLedger` 之后、body 预演打印 W281 note 的位置——找真写时打 `criteria list continues at` note 的代码，预演复用）。Test: `src/round40-refusal-copy.test.ts`。

- [ ] Step 1: 测试：
  - 判据后追加 `**r78 补记（2026-12-02）：字段本身没问题。**\n\n- 证据一` → exit 2，stderr 含 `reads as a sentence, not a label` 与 `--before 验收判据`；
  - 其他原因的 append 拒绝文案末尾含 `--before 验收判据`；
  - `body --append` 追加 `**现场**：说明\n\n3. 丙`（判据为 `1. 2.`）的 `--dry-run` stderr 含 `(W281)`，`--json` warnings 含 W281；
  - 重复标签 `**关系**` ×2 时 `--before 复核` 未命中：列表含 `**关系** (L86, L88) — ×2, add --occurrence N`，`**验收判据** (L…) (criteria)`；
  - `close --criteria-file` 3 行：正文有判据时文案为 spec §9 第一种（含 `--criteria-from-body` 在前、`issuemd criteria`、`issuemd narrow`），无判据时为第二种（无 `--criteria-from-body`，含 `--keep-body`）；退出码 2；台账 SHA 不变。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量（既有断言旧文案的测试同步更新，逐个确认只是文案）。
- [ ] Step 5: 提交 `fix(copy): actionable append/--before/--criteria-file refusals; W281 in previews (#260 #262)`。

### Task 5: #264 `--supersedes KEY`

**Files:** Modify `src/close-notes.ts`（marker 正则接受可选 ` supersedes=ID.N`；`CloseNote.supersedes?: string`；`serializeCloseNote` 加可选参数；inventory 校验 dangling/跨 id/重复取代 → problem，W273 文案点名）、`src/close-note-protection.ts`（签名识别）、`src/cli.ts`（`--supersedes` 选项、两条 note 路径、去重扩展、plan token 值含 `supersedes`、文本 show）、`src/ledger-read.ts`（`closeNotes[].supersedes/supersededBy`）、spec.md、new-and-close.md、reading.md。Test: `src/round40-supersedes.test.ts`。

**Interfaces:** Produces `serializeCloseNote(id, date, sequence, lines, supersedes?: string): string[]`；`CloseNote` 增 `supersedes?: string`。Consumed by plan C Task 4（外移逐字保留）。

- [ ] Step 1: 测试：已关闭 #1 有 1.1 → `close FILE 1 --note 更正 --supersedes 1.1` 写 1.2，标记行逐字 `<!-- issuemd:close-note:v1 key=1.2 supersedes=1.1 lines=1 -->`；`show --json` 1.1 带 `supersededBy:"1.2"`、1.2 带 `supersedes:"1.1"`；文本 show 含 `已被 1.2 取代`；`--supersedes 1.9` exit 2 列出可用 key；`--supersedes 2.1`（别的 id）exit 2；1.1 已被取代后再 `--supersedes 1.1` exit 2；重放同一命令 → `(no changes)` `duplicate:true`；开放行 `close --status 已修 --note x --supersedes 1.1`（reopen 后的旧 key）可用；手改标记 `supersedes=1.7` → `check` W273；无 `supersedes` 的旧帧解析与 `closeNotesPreserved` 回归不变；`--supersedes` 无 note exit 2。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `feat(close): --supersedes marks a corrected close note (#264)`。

### Task 6: #261 `close` 多 id

**Files:** Modify `src/cli.ts`（`cmdClose` 开放行规划抽成 `planOpenClose`；`commit`/`commitWithArchive` 的 `appendedNote`/`appendedItems` 接受数组；批量入口）、COMMANDS.close usage、spec.md、new-and-close.md、writing.md、SKILL.md（「关闭」行若需要）。Test: `src/round40-close-batch.test.ts`。

**Interfaces:** Produces
- `planOpenClose(input: { lines: string[]; doc: LoadedDoc; ledger: Ledger; loaded: Loaded; errors; baselineWarnings; file: string; idText: string; v: Values; closeDate: string }): CliResult | { lines: string[]; frames: FrameInput[]; options: CommitOptions; escapedNote: string; backupRefusal?: … }`（实现者按实际类型命名；关键是：不写盘、无副作用、单 id 路径用它再交给 `commit`/`commitWithArchive`）。
- `CommitOptions.appendedNote` / `appendedItems`：`T | T[]`。

- [ ] Step 1（重构，不改行为）：抽出 `planOpenClose`，单 id 路径改为调用它；跑 `src/*close*.test.ts`、`src/round36-close-archive.test.ts`、`src/round39-*.test.ts` 与全量 → 全绿；提交 `refactor(close): plan an open-row close without writing`。
- [ ] Step 2: 测试：
  - 3 开放（各有判据与散文正文）→ `close FILE 1 2 3 --dry-run` 预演一次、`next:` 含 `--if-unchanged`；应用 → 三行进已关闭表、归档 3 帧（id 顺序）、回执 `#1, #2, #3 closed as 已修`、`--json` `closed:["1","2","3"]`、`archive.frames.length===3`；`reopen 2` 恢复其正文。
  - 第 3 个 W264 → exit 2，stderr 首行 `issuemd close: #3:`，台账与归档 SHA 不变；归档原本不存在时仍不存在。
  - 无门禁（无 `--dry-run` 无 `--if-unchanged`）exit 2；重复 id、已关闭 id、合并行 exit 2；`--criteria`、`--criteria-file`、`--if-plan`、`--supersedes` 与多 id exit 2。
  - `--note-file n.md --status 已修` 预演给 `S-I`；改 n.md 后应用 exit 4；每个 id 一帧 note（key `1.1`、`2.1`、`3.1`）。
  - `--note` 无 `--status` → exit 2（§3 文案，点名第一个 id）。
  - `--keep-body` 批量：三条都进附录 kept-body；`--drop-body` 批量：无归档帧。
- [ ] Step 3: RED（多 id 现在报 usage）。
- [ ] Step 4: 实现批量入口：校验 → 逐 id 在内存候选上调用 `planOpenClose`（每次用上一步的候选重新 `parseLedger`）→ 汇总 frames 与 options → 一次 `commitWithArchive`（无 frame 时 `commit`）。
- [ ] Step 5: GREEN + 全量；文档；提交 `feat(close): close several ids in one atomic write (#261)`。

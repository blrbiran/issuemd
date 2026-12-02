# 第三十九轮实现计划：dogfood #229–#258 分诊修复

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修掉 dogfood 台账中静默错数据、未审阅写入、预览→应用契约不一致的问题，并加固锁回收与若干标签/文案问题。

**Architecture:** 全部改动落在既有模块（`src/cli.ts` 动词层、`src/ledger-*.ts` 解析与检查、`src/compaction.ts` 排序、`src/drop.ts` 占号、`src/lock.ts`）。每个任务一个新测试文件 `src/round39-<topic>.test.ts`，沿用 `src/narrow.test.ts` 的夹具写法（`fixtures/canonical-clean.md` + `run([...])`）。

**Tech Stack:** TypeScript，bun test，node 构建（`scripts/build.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-02-round39-triage-design.md`（**§12 优先于 §4–§7**）。

## Global Constraints

- 退出码不新增：2 用法/输入，3 结构拒绝，4 过期/并发。
- 逐字节写入：除 spec 明确的改写外，任何写入不得改动目标之外的字节。
- 不写 `issuemd_dogfooding/`、`cafe_dogfooding/`、orca 三份真实台账；复测只读，SHA 前后一致。
- `check` 在 orca 副本上的耗时 ≤ 第三十八轮的 110%。
- 每个行为变化同步 `docs/spec.md`；新码同步 `skills/issuemd/references/check-codes.md`；help 文本同步 `src/cli.ts` 的 COMMANDS/OPTION 描述。
- 每个任务：先 RED（在 `ae96b6f` 行为上失败，说明失败原因），再 GREEN；`npm run typecheck` 与 `TZ=UTC bun test src/round39-<topic>.test.ts` 通过后提交；提交信息结尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- 每个任务结束跑一次全量 `TZ=UTC npm test`（round17 计时基准在高负载下偶发失败可忽略，须注明）。

## Review Focus

1. 既有台账里已能识别的判据块不得变少（#239 新标签规则、#241 W281、#155 读视图）——Task 1、6、12 各加一条「真实台账形态」回归：用 `fixtures/` 下现有夹具跑 `criteriaItems` 前后相等。
2. 只给旧 16 位快照的脚本必须照旧能写（#251 兼容）——Task 3 测试覆盖。
3. 跨零点 v1 token 行为不变、v2 token 同日也有效——Task 7 测试覆盖。
4. 去重不得吞掉真实关闭（#234 只限已关闭补记）——Task 10 测试：开放项 `close --note` 同一 note 两次（中间 reopen）仍能关闭。
5. 锁：非 Linux 上（读不到 ns）行为与第三十八轮相同——Task 11 测试用注入的 ns 读取函数覆盖三种组合。

---

### Task 1: #241 W281 续编号判据 + close 拒绝 + W268 文案

**Files:** Modify `src/ledger-check.ts`（W268 附近，约 :235）、`src/ledger-edit.ts`（判据终止，约 :584–627、:1013）、`src/cli.ts`（close 的 W268 拒绝处，搜 `W268`）、`docs/spec.md` 诊断表、`skills/issuemd/references/check-codes.md`。Test: `src/round39-criteria-continuation.test.ts`。

**Interfaces:** Produces `criteriaContinuation(body: string[], offset: number): { label: string; line: number; text: string } | undefined`（ledger-edit.ts 导出；Task 6 的回归测试会用到）。

- [ ] Step 1: 写测试：
  - `W281 when a numbered item continues the criteria under another label`：正文 `**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。` → `check --json` 含 `{code:"W281"}`，message 含 `**复核记录**` 与 `3. 丙`；`check --strict` exit 3。
  - `close refuses while W281 applies`：`close FILE 2 --keep-body --criteria-from-body` exit 2，文件 SHA 不变，stderr 含 `W281`。
  - `no W281 when the list under the next label restarts at 1`：`**复核记录**` 下 `1. x` → 无 W281。
  - `W268 hint does not suggest a label when numbered items follow`：判据 `1. 2.` 后散文、再 `3.`（无标签）→ W268 message 不含 `label`，含 `move`。
- [ ] Step 2: `TZ=UTC bun test src/round39-criteria-continuation.test.ts` → FAIL（无 W281）。
- [ ] Step 3: 实现：只看判据块后第一个非判据标签块；有序列表首编号 = 判据最后编号 + 1 时报 W281（不在 advisory 集合）；close 在 W268 同一位置拒绝 W281；W268 按 spec §4.1 分情况。
- [ ] Step 4: 测试通过；全量测试通过。
- [ ] Step 5: 文档同步；提交 `fix(criteria): W281 when the criteria list continues under another label (#241)`。

### Task 2: #237 reopen 把表格判据写回正文

**Files:** Modify `src/cli.ts`（`cmdReopen` :4147、`restoreArchivedBody` :3894、`verifyRestoredPayload` :3913）；`docs/spec.md` reopen 节。Test: `src/round39-reopen-criteria.test.ts`。

**Interfaces:** Consumes 关闭态 `show` 用的单元格条目化函数（搜 `criteriaItems` 在 cmdShow 中的来源，复用，不另写）。

- [ ] Step 1: 测试：
  - `reopen promotes rewritten table criteria`：正文判据 `1. old-a 2. old-b`；`close --criteria-from-body`；`close --criteria '1. new-a；2. new-b'`；`reopen` → `show --json .criteriaItems` = `["new-a","new-b"]`；正文含历史块，内含 `old-a`；stderr 含 `criteria in the table differ`；`--json` 带 `criteriaPromoted`；再 `close --criteria-from-body` 后表格判据仍是 new。`check` 0 error。
  - `reopen unchanged when table equals body`：未改判据时 reopen 的正文与第三十八轮一致（保留 `**关闭时判据**` 行的既有断言照旧）。
  - `alias criteria blocks go into the history block too`：正文 `**验收判据**` + `**追加判据**` 两块 → reopen 后只有一个判据块，`criteriaItems` = 表格条目，无 W206。
- [ ] Step 2: RED。
- [ ] Step 3: 先按现状恢复并通过 `verifyRestoredPayload`，再在候选上改写（spec §12-2）；历史块名字满足 §12-2 约束（建议 `**reopen 前的判据**`，实现者确认它不被 `isCriteriaLabel`/轮次/句子判定命中，并加断言）。
- [ ] Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(reopen): promote rewritten table criteria into the body (#237)`。

### Task 3: #251 复合快照 `S-I`（E132）

**Files:** Modify `src/cli.ts`（`snapshotOf`/`SNAPSHOT` :1539、`snapshotNote` :1544、`loadWritable` :1571、`readBodyFile` :2630、`readCriteriaFile` :2705、`closeNoteInput` :3217、manifest 读取、所有 `--if-unchanged` 校验处）；`skills/issuemd/references/concurrency.md:12`；`docs/spec.md`。Test: `src/round39-input-snapshot.test.ts`。

**Interfaces:** Produces `inputDigest(parts: { flag: string; bytes: Buffer }[]): string`（16 hex；每个 part 哈希 `flag\0len\0bytes`，按参数出现顺序）；`parseIfUnchanged(value: string): { ledger: string; inputs?: string } | undefined`（接受 `^[0-9a-f]{16}(-[0-9a-f]{16})?$`）。Task 9 的 `nextCommand` 使用 `S-I`。

- [ ] Step 1: 测试：
  - `preview with --body-file prints S-I`：`body FILE 2 --body-file b.md --dry-run` stderr 含 `--if-unchanged <16hex>-<16hex>`；`--json` 有 `ifUnchanged` 与 `inputs`，`snapshot` 仍为 16 hex。
  - `changed input after preview exits 4 with E131`：改 b.md 后用 `S-I` 应用 → exit 4，stderr 含 `E132` 与 `--body-file`，文件不变。
  - `same input applies`：→ exit 0。
  - `bare S still applies with a note`：exit 0，stderr 含 `inputs were not compared`。
  - 覆盖 `close --criteria-file`、`close --note-file`、`narrow --note-file`（或 `--criteria-file`）、`body --from-manifest` 各一条 E132。
  - `--criteria TEXT` 预览只给 `S`（无 `-I`）。
- [ ] Step 2: RED。
- [ ] Step 3: 实现；`--if-plan` 动词不变。
- [ ] Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `feat(write): bind --if-unchanged to the reviewed input files (#251)`。

### Task 4: #248 evidence 帧里的自由表格继续占号

**Files:** Modify `src/drop.ts`（`allocation` 约 :33）、freed-ids 闸（`src/cli.ts` 搜 `would free ids`）；`docs/spec.md` 占号节。Test: `src/round39-table-reservations.test.ts`。

- [ ] Step 1: 测试：
  - `moving a round with a numbered table does not free ids`：开放项正文两轮，旧轮含表格「编号」列 `485`（高水位 < 485）；`body FILE 2 --to-archive --keep-latest 1 --dry-run` exit 0（不是 3）；应用后 `new` 分配的号与移动前 `new --dry-run` 一致。
  - `freed-ids refusal names the line and the header hint`：构造仍会释放的情形（被引用号只在移走的散文外……若无法构造则断言文案函数单元输出），文案含 `L<n>` 与 header 提示。
  - `closed-body frames still do not reserve`：已关闭项 body 帧里的表格号不占号（与第三十八轮一致）。
- [ ] Step 2: RED。 Step 3: 按 spec §12-3 实现。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(compaction): numbered tables in moved rounds keep their reservations (#248)`。

### Task 5: #240 无序复核头 + 轮次号互比 + 旧 narrow 日期证据

**Files:** Modify `src/compaction.ts`（`classifyLabel` 约 :84–111、`rankRoundBlocks`、riding 判定约 :243–246、:167）、`src/cli.ts`（`evidencePreview`/`orderLine`、`(no changes)` 原因）；`docs/spec.md` compaction 节。Test: `src/round39-review-heads.test.ts`。

- [ ] Step 1: 测试：
  - `bare review head is kept and named`：`**复核记录（2026-11-01 第一轮）**` → `**复核记录**：最新` → `**复核记录（2026-11-03 第三轮）**`，`--keep-latest 1 --dry-run`：预演不把 `**复核记录**` 列为 riding；`--json` `skipped` 含 `{label:"复核记录", reason:"review head without order"}`。
  - `three undated heads explain no changes`：`复核记录`/`复核记录 2`/`复核记录 3` → `(no changes)` 且 stderr 说明 3 个头无序；`check --json .compaction.unordered` 含该 id。
  - `old narrow date after colon is evidence`：`**复核记录**：2026-11-01 …`、`**复核记录**：2026-11-05 …` → 可排序，较旧的被移走。
  - `round numbers compare across date+round heads`：`（2026-12-01 第五十三轮）` 与 `（第六十六轮）` → 可排序（不再 exit 3 unordered），第五十三轮被移走。
  - `stamps still win over round numbers`：有章块按章，即使轮次号相反。
- [ ] Step 2: RED。 Step 3: 按 spec §4.5 + §12-5。 Step 4: GREEN + 全量（第三十七/三十八轮 compaction 测试若需改，逐条说明是有意变化）。
- [ ] Step 5: 提交 `fix(compaction): keep review heads that carry no order; compare round numbers (#240)`。

### Task 6: #239 `**X**（…）` 无冒号标签

**Files:** Modify `src/ledger-edit.ts`（标签解析约 :330–345）、`src/ledger-check.ts`（W261 约 :252）；`docs/spec.md` 标签语法。Test: `src/round39-paren-label.test.ts`。

- [ ] Step 1: 测试：
  - `paren label without colon is a label`：`**现场**（真实环境，r72）\n正文` → `labels` 含 `现场（真实环境，r72）`，`背景` 不含 `现场`；与 `**现场**（真实环境，r72）：正文` 的键集合相同。
  - `criteria label with paren opens criteria`：`**验收判据**（全局）\n\n1. a\n2. b` → `criteriaItems` 长 2。
  - `inside a criteria block the paren line stays content`：判据 `1. a` 后 `**注**（补充）` 再 `2. b` → `criteriaItems` 与第三十八轮相同（断言具体数组）。
  - 回归：`**现场**：正文`、整行 `**现场**`、`**复核**（第二轮（离线））：通过`、围栏内同名示例结果不变。
  - `W261 names an unreadable criteria line`：`**验收判据**（全局）说明文字` 这种仍读不出的形态 → W261 message 含行号与原文。
  - 真实形态回归：对 `fixtures/` 下所有 `.md` 夹具（及 `src/fixtures`，若有），每个开放 id 的 `criteriaItems` 长度 ≥ 第三十八轮（用硬编码的基线计数或先算基线写进测试）。
- [ ] Step 2: RED。 Step 3: 按 §4.6 + §12-6（同一函数给出名字与分类）。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(labels): a bold label with a parenthesised note needs no colon (#239)`。

### Task 7: #229/#230 v2 plan token 携带预览日期

**Files:** Modify `src/body-manifest.ts:261`（token 生成）、`src/cli.ts`（`--if-plan` 校验 :3250、:3362、:3739、:5877、compact、criteria-manifest；`localDate` :6171 的调用点改为可传入日期）；`docs/spec.md`（B1 文字改为「date 是写入当天」+ v2）。Test: `src/round39-plan-date.test.ts`。

**Interfaces:** Produces `planToken(value: unknown, date: string): string` → `v2:${date}:${hex64}`；`parsePlanToken(token): { version: 1 | 2; date?: string; hash: string } | undefined`。

- [ ] Step 1: 测试（用 `ISSUEMD_TEST_HOOKS=1 ISSUEMD_TEST_DATE=` 在子进程或通过 `process.env` 设置，参照既有用法 `grep -rn ISSUEMD_TEST_DATE src/*.test.ts`）：
  - `close --note token from 12-01 applies on 12-02`：预览于 2026-12-01 得 `v2:2026-12-01:…`；在 2026-12-02 用 `--if-plan` → exit 0，帧标题含 `2026-12-01`。开放项与已关闭项补记两条分支各一条。
  - `v1 token still accepted same day`。
  - `compact token carries date`：compact 预览/应用跨日 → exit 0，归档帧 `date=` 为预览日。
  - `body --append still uses today`：不受影响。
- [ ] Step 2: RED。 Step 3: 实现。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(plan): v2 plan tokens carry the preview date (#229 #230)`。

### Task 8: #212/#233 裸 sync 当预览 + #253 预演回执将来时

**Files:** Modify `src/cli.ts`（`syncCriteriaItems` :7398/:7468/:7474、`syncDropCriteriaRecord` :7529/:7559、`commit` :2053 预演分支、`commitWithArchive` 预演分支）；`skills/issuemd/references/check-codes.md:26`；`docs/spec.md`。Test: `src/round39-preview-envelope.test.ts`。

- [ ] Step 1: 测试：
  - `bare sync --criteria-items equals --dry-run`：两者 exit 0，`--json` 键集合相同，`ok:true`，`snapshot` 相同。`--drop-record` 同。
  - `dry-run receipts say would`：`close --dry-run --json .receipt` 以 `would ` 开头；`rename`、`new`、`body --append` 同；真写 receipt 不变。
- [ ] Step 2: RED。 Step 3: 实现（在 commit 层统一，不逐动词改）。 Step 4: GREEN + 全量（既有断言 receipt 文本的测试按需更新并说明）。
- [ ] Step 5: 提交 `fix(preview): bare sync previews exit 0; preview receipts say would (#212 #233 #253)`。

### Task 9: #242 统一 `nextCommand`

**Files:** Modify `src/cli.ts`（`snapshotNote` :1544、`CommitOptions`、`commit`/`commitWithArchive`、prune :7621、`close --note`、`sync`）。Test: `src/round39-next-command.test.ts`。

**Interfaces:** Consumes Task 3 `S-I`。Produces `CommitOptions.apply?: { kind: "if-unchanged" } | { kind: "confirm" } | { kind: "if-plan"; token: string }`；`nextCommandFor(argv: string[], apply, snapshot): string`（去掉 `--dry-run`/`--json`，追加应用参数，`shellQuote` 转义）。

- [ ] Step 1: 测试：对 `prune --dry-run`、`close --note --dry-run`、`body --body-file --dry-run`、`sync --criteria-items --dry-run`、`compact --dry-run`：`--json.nextCommand` 存在；在测试里把它拆成 argv（简单 shell 拆分助手）执行 → exit 0 且产生写入。文本 stderr 末行与 `nextCommand` 一致。
- [ ] Step 2: RED。 Step 3: 实现。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(preview): every preview prints a command that applies it (#242)`。

### Task 10: 小项：#234 note 去重、#236 recordLines、#243 show 信封、#255 缺参、#124 读视图

**Files:** Modify `src/cli.ts`（closed-note 分支 :3330–3370、`planCriteriaBatch` :4060–4093、`cmdShow` :1200/:1239、`cmdBody` :5171）、`src/ledger-edit.ts`（criteriaItems 读视图与写入单元格共用终止规则）。Test: `src/round39-small-fixes.test.ts`。

- [ ] Step 1: 测试：
  - `#234 same note on a closed id twice is no change`：第二次 `(no changes)`，stderr `already recorded as 2.1`，`--json.duplicate:true`；不同 note 仍写新帧；开放项 close → reopen → 同一 note 再 close 能关闭。
  - `#236 recordLines are original lines`：manifest `[2,3]` 与 `[3,2]` 的 `items[].recordLines` 相同且指向原台账 marker 行。
  - `#243 show --json miss gives an envelope`：`show FILE 9999 --json` exit 1，stdout JSON `{ok:false, code:1, command:"show", id:"9999"}`；坏 id exit 2 同形；`--body-only` stdout 空。
  - `#255 body --append without --body-file names it`：stderr 含 `pass --body-file`，不含 `usage:`。
  - `#124 criteriaItems stop at a fence`：判据 `1. 甲。2. 乙。` 后紧跟围栏 → `show --json .criteriaItems` = `["甲。","乙。"]`。
- [ ] Step 2: RED。 Step 3: 实现。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix: note replay, manifest lines, show envelope, append hint, fenced criteria view (#234 #236 #243 #255 #124)`。

### Task 11: 锁记录 pid 命名空间

**Files:** Modify `src/lock.ts`（`lockContent` :37、`readLock` :69、自动回收条件、`legacyUnlockChecks`/unlock 检查）；`docs/spec.md` 锁节。Test: `src/round39-lock-pidns.test.ts`。

**Interfaces:** Produces `currentPidNamespace(): string | undefined`（Linux 读 `/proc/self/ns/pid` 的 readlink，失败 undefined）；测试可注入：`setPidNamespaceReaderForTest(fn)`（仅测试用导出）。

- [ ] Step 1: 测试：同主机、pid 已死、锁龄 ≥ 60 s 的锁：(a) 双方 ns 相同 → 自动回收；(b) ns 不同 → 不回收，等锁超时 exit 4，note 含 `pid namespace`；(c) 锁无 ns、本进程有 → 不回收；(d) 双方都无 → 回收（与第三十八轮同）。`lockContent()` 在有 ns 时含 `pidns=`。
- [ ] Step 2: RED。 Step 3: 实现。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(lock): reclaim only within the same pid namespace`。

### Task 12: 标签与噪声：#155 读视图、#252、#27、重复标签写入告警、#123 扁平串

**Files:** Modify `src/ledger-read.ts`（`labels`/`labelBlocks` 输出约 :579、:914）、`src/cli.ts`（`--before` 解析、`sentenceAnchorNote` :5498、`new`/`body --body-file` 的 warnings）、`src/ledger-edit.ts`（`isSentenceLikeLabel` 约 :996）、`src/hash-scan.ts:17-18`、`.criteria` 拼接（ledger-edit.ts :736/:764）。Test: `src/round39-labels-noise.test.ts`。

- [ ] Step 1: 测试：
  - `#155 sentence bold is not a label key`：`show --json` 的 `labels`/`labelBlocks` 无 `根因 A 已验证是「纯环境」` 键，其文本出现在上一块；`sentenceLabels` 仍列出；`--before '根因 A 已验证是「纯环境」'` exit 2 含 `is a sentence, not a label`；`--label` 仍可读并带 note；判据在句子处终止的旧测试不变；compaction 行为不变（跑既有 compaction 测试）。
  - `#252 numbered review label is not a sentence`：`复核记录（2026-12-02） 2` 不在 `sentenceLabels`。
  - `#27 all-letter hex is not a hash`：`deadbeef`、`cafebabe` 不报 W202；`01a207f9`、`a1b2c3d` 仍报。
  - `duplicate labels warned on write`：`new --body-file` 正文含两个 `**建议**` → `--json.warnings` 含 W275；两个 `**验收判据**` → W206。
  - `#123 flat criteria renumbered`：两段判据 → `.criteria` = `1. OLD-A；2. OLD-B；3. NEW-A`。
- [ ] Step 2: RED。 Step 3: 实现（§12-1：共用层不变）。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(labels): sentences are not addressable labels; quieter W202; write-time duplicate labels (#155 #252 #27 #123)`。

### Task 13: 文档与文案：#232 #254 #257 #193 #258

**Files:** `skills/issuemd/references/reading.md:47`、`src/cli.ts:176`（help）、`skills/issuemd/references/check-codes.md:10`、`src/cli.ts:5382`（#257 文案与 `--drop-criteria` 回执合并）、prune 区间行提示、`src/ledger-check.ts:845/:863` 与 `src/archive-file.ts:532`（#258 W278 合并 + 复制提示 + 同目录候选）。Test: `src/round39-docs-text.test.ts`。

- [ ] Step 1: 测试：`show --json` 顶层键集合快照（锁定 #232）；`narrow --help` 不含 `open status (未决)` 的错误说法；#257 拒绝文案含三条出路；`--drop-criteria` 只出一行判据回执；区间行 prune 提示含 `split`；缺归档时文本 `check` 只有一条 W278（`--json` 仍逐条），含 `copied or renamed`；同目录有帧 sha 对得上的 `old.archive.md` 时点名它。
- [ ] Step 2: RED。 Step 3: 实现与文档。 Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `docs: help/reference match the contract; W278 copy hint (#232 #254 #257 #193 #258)`。

### Task 14: 第三档设计稿（主会话写）

**Files:** Create `docs/superpowers/specs/2026-12-02-round39-history-hygiene-design.md`（spec §8 各项，带方案取舍与待 owner 裁定点）。
- [ ] 写稿；派独立子代理审一次，折入；提交 `docs(spec): history hygiene design for round 40`。

### Task 15: 收尾

- [ ] 全分支独立审阅（diff `main...HEAD`），修全部 important。
- [ ] `npm run typecheck`、`TZ=UTC npm test`、`npm run build`；`check` 耗时对比（orca 副本，第三十八轮构建 vs 本轮，各 5 次取中位数）。
- [ ] 三份真实台账只读复测（SHA 前后一致），与第三十八轮构建对比 warning 集合，新增逐条解释；记录到 `docs/superpowers/plans/2026-12-02-round39-rehearsal.md`。
- [ ] ff 合入 main，删分支，`npm run build`，更新 handoff，提交，push `origin main`（本轮已授权）。

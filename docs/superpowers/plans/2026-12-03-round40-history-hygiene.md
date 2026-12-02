# 第四十轮 C 实现计划：已关闭历史的清理与守恒

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让每一种会长大的历史（已关闭表行、附录 close-note 帧、归档帧引用）都有带预演、可回读或可证明的移出方式，手工删除能被 `check` 发现。

**Architecture:** 新 marker（`expunged`、`skipped`）解析放在 `src/ledger.ts`（与 `highWaterRecords` 同处）；新动词 `expunge` 放新文件 `src/expunge.ts`，CLI 接线在 `src/cli.ts`；close-note 外移复用 `src/archive-file.ts` 的帧与 `src/compaction.ts` 的规划；新检查码在 `src/ledger-check.ts`。每个任务一个测试文件 `src/round40-<topic>.test.ts`，沿用 `src/round39-*.test.ts` 的夹具写法。

**Tech Stack:** TypeScript，bun test，node 构建（`scripts/build.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-02-round39-history-hygiene-design.md`（**§11 优先于 §3–§8**；§9 四点 owner 2026-12-03 已按建议裁定：W282 advisory、expunge 目标纯 Markdown 不读回、不搬归档帧、close-note 外移 `keep-latest` 必填）。与 A+B 的交点：`docs/superpowers/specs/2026-12-03-round40-close-workflow-design.md` 的 `supersedes=` 标记（close-note 外移必须逐字保留它）。

## Global Constraints

- 退出码不新增：2 用法/输入，3 结构拒绝，4 过期/并发。
- 名称（spec §11 S5）：动词 `expunge`，marker `<!-- issuemd:expunged: 3,5-9 -->`（升序、区间压缩），跳号 marker `<!-- issuemd:skipped: … -->`（同格式），新码 W282（缺号，**advisory**，加入 `STRICT_EXEMPT_WARNINGS`）、W283（close-note key 断号，advisory）、W284（附录游离正文，**非** advisory）。动词内所有文案用 "expunged"，不用 "retired"（GLOSSARY 的 Retired range 另有所指）。
- 逐字节写入：除 spec 明确的改写外，任何写入不得改动目标之外的字节；外部文件写入沿用 `src/archive-file.ts` 的保护（`O_NOFOLLOW`、`nlink===1`、同设备、整文件原子替换、回读核对）。
- 所有新写入路径：`--dry-run` 或 `--if-unchanged S`（读了输入文件时 `S-I`），预演给 `next:`/`nextCommand`，回执前缀 `preview: `（第三十九轮契约）。
- 不写 `issuemd_dogfooding/`、`cafe_dogfooding/`、orca 三份真实台账。
- 每个行为变化同步 `docs/spec.md`；新码同步 `skills/issuemd/references/check-codes.md`（含 advisory 列表与汇总桶）；外移类同步 `skills/issuemd/references/compaction.md`；help 同步 `src/cli.ts` COMMANDS。
- 每个任务：先 RED 再 GREEN；`npm run typecheck` 与本任务测试通过后提交；结束跑全量 `TZ=UTC npm test`（round17 计时基准偶发失败可忽略，须注明）。提交信息结尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 老台账接入当天 `--strict` 不得因 W282 变红（advisory）；三份真实台账副本上 W282 只出现一条汇总——Task 3 用 orca 副本形态夹具（大量缺号）断言一条。
2. `expunge` 崩溃重跑不重复追加目标文件行——Task 2 用 `ISSUEMD_TEST_HOOKS` 的提前终止钩子覆盖。
3. 旧版 issuemd 读到新 marker/新帧 kind 时走安全方向（W277/W273，不删数据）——Task 4 写进 spec 并加一条「未知 kind」解析测试。
4. close-note 外移后 `show ID` 文本与 `--json closeNotes` 与外移前逐字相同（含 `supersedes`）——Task 4 断言。
5. `new` 不会把 expunged 或 skipped 的号再分配出去，`reopen` 已 expunge 的号给出明确文案——Task 1 断言。

---

### Task 1: expunged / skipped marker 与取号、读视图

**Files:** Modify `src/ledger.ts`（`highWaterRecords` 旁加 `expungedRecords`/`skippedRecords`、`maxIssueId` 调用方）、`src/cli.ts`（`cmdNew` 取号 :~3197、`--id` 拒绝、`cmdReopen`、`cmdShow` 未命中）、`src/ledger-check.ts`（W265 视 expunged 为仍在；marker 格式错 → 新 E 级错误沿用 W265 同类「malformed」文案但用错误码 E133）、`src/ledger-search.ts`（`referenceCeiling` 计入 expunged）。Test: `src/round40-expunged-marker.test.ts`。

**Interfaces:** Produces
- `parseIdRanges(text: string): number[] | undefined`、`formatIdRanges(ids: number[]): string`（`src/ledger.ts`，升序去重，`3,5-9`）。
- `expungedIds(ledger): { ids: Set<number>; problems: { line: number; message: string }[] }`、`skippedIds(ledger)`（同形）。
- `setIdMarker(lines: string[], ledger, kind: "expunged" | "skipped", ids: number[]): string[]`：在高水位 marker 下一行写/改 marker；没有高水位 marker 时先补写（spec §11 B2）。

- [ ] Step 1: 测试：`parseIdRanges("3,5-9")` = `[3,5,6,7,8,9]`；`formatIdRanges([9,3,5,6,7,8])` = `"3,5-9"`；台账有 `expunged: 4` 且表内最大 3 → `new` 分配 5；`new --id 4` exit 2 含 `expunged`；`reopen 4` exit 2 含 `#4 was expunged`；`show 4` exit 1 stderr `#4 was expunged (see the expunged marker)`、`--json` 错误信封；`check` 不报 W265；marker 写成 `3,,5` → E133 exit 3（`--strict` 也 3）。
- [ ] Step 2: RED。
- [ ] Step 3: 实现；marker 只认 preamble（与高水位同规则，围栏内不算）。
- [ ] Step 4: GREEN + 全量。
- [ ] Step 5: 文档（spec.md marker 节、check-codes E133）；提交 `feat(ledger): expunged and skipped id markers`。

### Task 2: `expunge` 动词

**Files:** Create `src/expunge.ts`；Modify `src/cli.ts`（COMMANDS、dispatch、help）、`docs/spec.md`、`skills/issuemd/references/writing.md`、`skills/issuemd/SKILL.md` 命令表（若列了动词）。Test: `src/round40-expunge.test.ts`。

**Interfaces:** Consumes Task 1 的 `setIdMarker`/`expungedIds`。Produces `planExpunge(ledger, loaded, ids: string[], target: string): { lines: string[]; rows: string[]; header: string[] } | CliResult`。

规则（spec §3.2 + §11 B1/S1）：
- `issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S)`。
- 只接受已关闭表里的单号行；开放行 exit 2；合并/区间行 exit 2 点名 `split`；仍有 kept-body 归档、body/criteria/evidence 指针、criteria-items 记录或 close-note 帧（台账内或外移的）→ exit 3，分别点名 `prune --to-archive` / `close --criteria`（或 `body --from-archive`）/ `compact --close-notes`。
- `PATH` 等于台账本身、任何 `*.archive.md`、或能被 `parseLedger` 识别为 issuemd 台账（有 `## 索引` 与 `## 已关闭` 表）→ exit 2。
- 目标格式：不存在时新建，首行 `# Expunged rows from <ledger basename>`，空行，原已关闭表的表头两行，然后行；已存在时只追加行（原字节）。崩溃重跑：目标里已有逐字节相同的行就不再追加。
- 顺序：锁外读与门禁 → 加锁 → 锁内重读比对快照（不同 exit 4）→ 整文件原子替换目标 → 回读核对 → 台账替换（删行 + 更新 expunged marker）。
- 预演：打印删去的行、目标文件路径与增量字节、`next:`。回执 `wrote FILE expunged #3, #5 → PATH`；`--json` `extra: { expunged: [ids], target: { file, appendedRows, created } }`。

- [ ] Step 1: 测试：成功路径（台账行消失、marker `expunged: 3,5`、目标文件内容逐字、`check` 0 error 0 W271/W265）；重跑同命令（新快照）→ 对已 expunged 的 id exit 2 `already expunged`；崩溃注入（`ISSUEMD_TEST_HOOKS=1` + 现有「写完外部文件后终止」钩子，找 `ISSUEMD_TEST_` 现有名字复用）后重跑：目标行不重复；开放行/合并行/有指针/有 close-note 的拒绝矩阵（各断言 exit 码与文案关键词、台账与目标 SHA 不变）；`--to` 指向台账/归档/另一台账 exit 2；`--if-unchanged` 过期 exit 4。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `feat: expunge closed rows into a plain Markdown file (#246)`。

### Task 3: W282 缺号检查 + `sync --expunged`

**Files:** Modify `src/ledger-check.ts`（新 W282，加入 `STRICT_EXEMPT_WARNINGS`）、`src/cli.ts`（`sync` 新模式 `--expunged`）、`check-codes.md`、spec.md。Test: `src/round40-missing-ids.test.ts`。

规则（spec §3.3 + §11 S3）：对 `1..上界`（有高水位 marker 用它，否则表内最大 id）中不在任何表行（含合并/区间行的展开）、不在 expunged、不在 skipped、不在 `ledger.cited`（W225 表格号段）、不是 note 保留号的 id，每台账**一条** W282：`ids missing from the tables: 3, 7 (not expunged); run 'issuemd sync FILE --expunged' to record existing gaps`，超过 20 个时列前 20 个加 `… N more`；`--json` 该 warning 带 `missingIds: number[]`。被正文引用的缺号仍由 W271 报，W282 不重复列它。
`sync FILE --expunged (--dry-run | --if-unchanged S)`：把当前全部 W282 缺号并入 expunged marker；无缺号 → `(no changes)`。

- [ ] Step 1: 测试：缺 3 和 7 → 一条 W282，`missingIds:[3,7]`，`check --strict` exit 0（只此一条时）；`sync --expunged --dry-run` 预演 marker 行；应用后 W282 消失；被正文 `#3` 引用的缺号不进 W282（仍 W271）；区间行 `7–9` 覆盖的号不算缺。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `feat(check): W282 missing ids and sync --expunged (#245)`。

### Task 4: close-note 帧外移（#235）+ W283 断号

**Files:** Modify `src/archive-file.ts`（`FRAME_KINDS` 加 `close-note`，`validFrameKey` 接受 `ID.N`）、`src/compaction.ts`（规划 close-note 外移）、`src/cli.ts`（`compact --close-notes keep-latest=N`、`close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S)`、`compact --section`/`section --to-archive` 互指文案）、`src/close-notes.ts`（inventory 读外移指针）、`src/ledger-read.ts`（show 读回）、`src/close-note-protection.ts`（守恒改为「台账内帧 ∪ 带指针外移帧」逐字节不变）、`src/ledger-check.ts`（W283；W279 覆盖 close-note 孤儿；`size` 按 kind 计数）、`src/ledger-search.ts`（`archivedReferences` 读 close-note 帧的保留号）、compaction.md、spec.md。Test: `src/round40-close-note-archive.test.ts`。

**Interfaces:** Consumes A+B 的 `supersedes=` 标记解析（`CloseNote` 上的 `supersedes?: string`）。外移帧 payload = 原 `### 关闭复核记录 …` 帧的全部行（含标记行，逐字），所以 `supersedes` 自然保留。指针块复用 evidence 指针格式：可见标签 `**外移记录**：N 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE ID 可读）` + `<!-- issuemd:archived kind=close-note key=ID.N sha256=… -->`（每帧一个 marker，放在被移走的第一帧原位置）。

- [ ] Step 1: 测试：id 1 有 3 个 note → `close FILE 1 --notes-to-archive --keep-latest 1 --dry-run` 预演；应用后附录只剩 1.3 帧 + 指针；`show 1` 文本与外移前相同（三条 note 都在，顺序不变）；`show --json closeNotes` 逐字相同、每项多 `archived: true|false`；`compact --close-notes keep-latest=1` 对全部 id；缺 `keep-latest` exit 2；`--keep-latest 0` exit 2；外移帧再 `close --note` 得到 key 1.4（保留号读归档）；删掉归档文件 → W278；手删台账里 1.2 帧（1.1、1.3 在）→ W283 `#1 close note keys skip 1.2`；`compact --section 附录` 的拒绝文案点名 `--close-notes`；未知 kind 解析测试（旧客户端模拟：把 `FRAME_KINDS` 不含的 kind 写进归档 → W277）。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `feat: move older close-note frames to the archive file (#235)`。

### Task 5: 判据指针不再被静默丢弃（#249）

**Files:** Modify `src/cli.ts`（`cmdClose` 已关闭行 `--criteria` 分支，搜 `moved = archivedPointers`；`--criteria-file`、`--criteria-manifest` 同规则；新标志 `--replace-archived-criteria`）、`src/ledger-check.ts`（W279 对 criteria 帧只看该 id 最新帧，spec §11 B3）、`src/compaction.ts`/criteria 外移写帧处（认领：同 `(kind,key)` 最新帧条目化后与本次载荷相等 → 补指针不写新帧）、spec.md（改「不重开时用 `close --criteria` 改写，帧留作历史」一句）。Test: `src/round40-criteria-pointer.test.ts`。

- [ ] Step 1: 测试：单元格 `（全文已外移）` + 指针 → `close FILE 1 --criteria X` exit 2，文案含 `--replace-archived-criteria` 与 `body --from-archive`（实现者确认判据外移的真实逆向动词后写死，spec §11 S6）；带 `--replace-archived-criteria` → 写入、指针删除、`check` 立刻 W279；指针丢失后再 `close --criteria-to-archive` 同载荷 → 补指针、归档帧数不变；条目化相等但字节不同（`1. a；2. b` vs `1. a；2. b `）同样认领；不同载荷 → 追加新帧（reopen 历史合法）。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `fix(criteria): never drop an archived-criteria pointer silently (#249)`。

### Task 6: W284 附录游离正文（#247）

**Files:** Modify `src/ledger-check.ts`、`src/cli.ts`（`check --json.size.strayAppendixBytes`；`size` 文本）、check-codes.md。Test: `src/round40-stray-appendix.test.ts`。

规则（spec §6 + §11 S4）：附录里，带 end 标记的受管帧（close-note、criteria-items 记录）end 之后、或指针块 marker 行之后，到下一个标题之前的非空行（围栏与 HTML 注释内的行不算），报 W284（非 advisory）：`L120–L182: 63 line(s), 4693 bytes after the close note #519.1 belong to no block; add a ### heading above them, then issuemd section FILE "TITLE" --drop or --to-archive`。kept-body 归档（无 end 标记）之后不报。

- [ ] Step 1: 测试：close-note 帧后 3 行游离文本 → W284 带区间与字节、`--strict` exit 3；加 `### 杂项` 后不报；kept-body 归档后的文本不报；围栏内不报；`size.strayAppendixBytes` 正确。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `feat(check): W284 stray text in the appendix (#247)`。

### Task 7: 占号提示口径（#250 #256）

**Files:** Modify `src/ledger-check.ts`（W271 文案三分）、`src/cli.ts`（`cmdNew` 跳号：写 skipped marker，`--json` `skipped: [{id, cited: [{line}]}]`，文本 note）、spec.md、check-codes.md。Test: `src/round40-reservations.test.ts`。

规则：W271 对 id：expunged → 不报；skipped → `#N was skipped by new (cited at Ln); if it is meant to be filed, use new --id N`；≤ 上界但无表行 → `#N was registered and its row was removed (or expunged)`，不建议 `new --id N`；其余维持现文案。`new` 因正文前向引用跳号时，把跳过的号并入 skipped marker（预演与真写一致），文本 note `note: skipped #N (cited at Ln); if #N is this new issue, use --id N`。

- [ ] Step 1: 测试：三类 W271 文案；`new` 跳号写 marker 与 `--json skipped`；`new --id N`（N 在 skipped）允许并从 skipped 中移除；W282 不把 skipped 算缺号。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `fix(reservations): say why a number is taken; record skipped ids (#250 #256)`。

### Task 8: `body --relabel`（#216）

**Files:** Modify `src/cli.ts`（`cmdBody` 新模式）、`src/ledger-edit.ts`（标签行改名函数）、`src/ledger-check.ts`（W275 文案点名 `--relabel`）、`show --label` 重复标签 note、writing.md、spec.md。Test: `src/round40-relabel.test.ts`。

**Interfaces:** Produces `relabelLine(line: string, from: string, to: string): string | undefined`（只替换 `**OLD**` 的名字部分，保留冒号后文字与行尾章 `<!-- issuemd:seq … -->`）。

规则：`issuemd body FILE ID --relabel "OLD" --to "NEW" [--occurrence K] (--dry-run | --if-unchanged S)`；只改第 K 个 OLD 标签行；OLD 重复且无 `--occurrence` → exit 2（同 `--before` 文案，列行号）；NEW 与已有标签重复 → exit 2；OLD 与 NEW 一个是判据标签、一个不是 → exit 2 指向 `body --body-file`；其他字节不动。

- [ ] Step 1: 测试：重复标签改第 2 份后 W275 消失；带冒号后文字与章的行保留；判据标签互改拒绝；NEW 重复拒绝；`show --label` 遇重复的 note 含 `--relabel`；W275 文案含 `--relabel`。
- [ ] Step 2–4: RED → 实现 → GREEN + 全量。
- [ ] Step 5: 提交 `feat(body): --relabel renames one label line (#216)`。

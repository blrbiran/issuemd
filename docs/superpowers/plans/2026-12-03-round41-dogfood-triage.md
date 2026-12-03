# 第四十一轮实现计划：dogfood 复测分诊修复

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户照 issuemd 给的提示做就得到正确结果：修掉阻塞 close 的误判、会剪判据的提示、走不通的出口，并补上瘦身提示与归档丢失的显式出口。

**Architecture:** 全部是对现有模块的定点修改：`src/cli.ts`（各动词）、`src/ledger-check.ts`（诊断）、`src/ledger-edit.ts`（标签与判据边界）、`src/lock.ts`、`src/body-manifest.ts`、`src/stray-appendix.ts`、`src/ledger.ts`（共用判定与丢失记录行）。唯一的新功能 `sync --archive-lost` 放新文件 `src/archive-lost.ts`，接线在 `cli.ts` 的 sync 分派。每个任务一个测试文件 `src/round41-<topic>.test.ts`，夹具沿用 `src/round40-new-skips.test.ts` 的写法（`run` from `./cli.js`、`fixtures/canonical-clean.md`、`mkdtempSync` 临时目录）。

**Tech Stack:** TypeScript，bun test，node 构建（`scripts/build.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-03-round41-dogfood-triage-design.md`（**§E 优先于 §A–§D**）。

## Global Constraints

- 退出码不新增：0 ok，1 无此项，2 用法/输入，3 结构拒绝，4 过期/并发（唯一可重试）。
- 不新增诊断码；沿用 W266（新增 hidden 文案）、W271、W278、W281、W282、W284。
- 逐字节写入：除 spec 明确的改写外，不动任何其他字节；不改现有 marker / 帧格式。
- 所有新写入路径：`--dry-run` 或 `--if-unchanged S`；预演回执前缀 `preview: `，给 `next:`/`nextCommand`（第三十九轮契约）。
- 不写 `/Users/biran/code/skills/orca/` 下三份真实台账（`issuemd_dogfooding/issue-20261124.md`、`cafe_dogfooding/issue-20261119.md`、`orca_archived_files/issue-20261023.md`）；需要时只拷到临时目录。
- 行为变化同步 `docs/spec.md`（§9 逐行镜像 `--help`，有守护测试）与 `skills/issuemd/references/*.md`；help 改动同步 `src/cli.ts` 的 COMMANDS/OPTION 文本。
- `SKILL.md` + `references/new-and-close.md` ≤ 8192 B（`src/round36-small.test.ts`）；只有 Task 11 动 SKILL.md。
- 每个任务：先 RED 再 GREEN；`npm run typecheck` 与本任务测试通过后再跑全量 `TZ=UTC npm test`（round17 计时基准在高负载下偶发失败，须注明）；单独提交，信息结尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- 本 shell 的 `cp` 可能是交互式，脚本里用 `/bin/cp -f`。
- 单测命令：`bun test src/round41-<topic>.test.ts`（需要构建产物的用例沿用已有测试的做法；全量用 `TZ=UTC npm test`）。

## Review Focus

1. 真附录被未闭合围栏吞掉时仍要拒绝（E1）——Task 1 用末尾 Issue 未闭合围栏夹具断言 close exit 3 与 check W266。
2. 手写（无章）句形冒号标签 + 换型列表仍要报 W268 并拒绝 close（E2，#155 契约）——Task 3 断言 `- 丙` 与 `1. 丙` 两种。
3. `sync --archive-lost` 之后再 `close --note` 不复用丢失记录里的 key——Task 10 断言。
4. 后缀兄弟行 `22a` 存在时 `sync --expunged` 不作废 `#22`——Task 7 断言。
5. 自动改名的复核标签仍被盖章、`--before` 路径同样改名——Task 4 断言。

---

### Task 1: 被遮住的 `## 附录` 判定（A1 + E1）

**Files:** Modify `src/ledger.ts`（新增共用函数，放在 `archiveInventory`/`archiveMasks` 旁）、`src/cli.ts`（~4017 keep-body 守卫、~4115 `planOpenClose`、~4556 已关闭行 `--note`）、`src/move-evidence.ts:63-70`（`visibleAppendixProblem`）、`src/ledger-check.ts`（`checkAppendix` ~353 加 hidden 的 W266）、`docs/spec.md`（W266 行）、`skills/issuemd/references/check-codes.md`（W266）。Test: `src/round41-hidden-appendix.test.ts`。

**Interfaces:** Produces `hiddenAppendixHeadings(ledger: ParsedLedger, lines: string[]): number[]`（1 起的行号，只含**不豁免**的被遮 `## 附录` 形行）。豁免规则见 spec E1：遮挡块在同一个可见单元内开、闭（Issue 正文、kept-body payload、close-note 帧、判据条目记录帧、可见标题之间的区段）。

- [ ] Step 1: 测试（每个都断言 exit 码、文案关键词、台账 SHA 是否改变）：
  - `fenced in an issue body`：canonical 某开放 id 正文加 ```` ```text\n ## 附录\n``` ````；`close FILE ID --dry-run` code 0；多 id `close FILE A B --dry-run` code 0；已关闭 id `--note` code 0；`check --json` 无 W266。
  - `fenced in a kept-body payload`：先 `close --keep-body` 带上述围栏的 id，再 close 另一个 id → code 0；`body FILE X --move-evidence LABEL --dry-run` code 0。
  - `fenced example under 怎么用`：`## 怎么用` 区段里闭合围栏含 `## 附录` → check 无 W266。
  - `real appendix swallowed`：最后一条 Issue 正文末尾未闭合 ```` ``` ```` 吞掉真正的 `## 附录` → close exit 3，stderr 含 `## 附录 at L` 与 `hidden inside a fence/comment/HTML block`，且**不含** `adding a note`；`check --json` 有 W266，message 含 `hidden inside a fence/comment/HTML block`。
  - 可见重复 `## 附录` 两处 close 守卫输出 W266 文案（不含 `adding a note`）。
- [ ] Step 2: RED。
- [ ] Step 3: 实现 `hiddenAppendixHeadings`；四个调用点改用它；文案：`issuemd close: ## 附录 at L<n> is hidden inside a fence/comment/HTML block outside any issue body; move it out or remove it, then retry`；check：`## 附录 at L<n> is hidden inside a fence/comment/HTML block; archive writes refuse until it is moved out or removed`。
- [ ] Step 4: GREEN；另在临时目录拷贝 dogfood 台账跑 `close 237 --dry-run`，确认不再出现该错误（会走缺归档的 keep/drop 选择）。全量。
- [ ] Step 5: 文档；提交 `fix(close): only refuse an appendix heading hidden outside its own unit (round 41 A1)`。

### Task 2: 判据文案与 `--keep-body` 单元格（A2 + A6 + A11 + A12）

**Files:** Modify `src/ledger-check.ts:236-249`（W268/W281 文案）、`src/cli.ts`（~3879-3898 close 拒绝拼接；`criteriaAliasWriteHint` ~3313-3351；`syncCriteriaLabels` ~9346；keep-body 单元格拼接处；`cmdNew` ~3595 与 body 文本回执）、`src/ledger-edit.ts:422-536`（`criteriaLabelHint`/`missingCriteriaHint`/`criteriaAliasRepair` 文案）、`docs/spec.md`、`check-codes.md`。Test: `src/round41-criteria-copy.test.ts`；更新 `src/round39-criteria-continuation.test.ts:40`、`src/round39-docs-text.test.ts:235-242`、`src/round40-refusal-copy.test.ts:46-52` 的旧文案断言。

**Interfaces:** Produces `relabelCommand(file: string, id: string, label: string): string`（返回 `issuemd body FILE ID --relabel "LABEL" --to 验收判据`，shell 转义沿用现有 `shellWord`）。

- [ ] Step 1: 测试：
  - W281 message 含 `move the item into 验收判据 (renumbering it only hides it from the criteria)`，不含 `or renumber it`。
  - `**验收判据**（全局）` 夹具：check W261 message、`new` 文本 stderr、`sync FILE --criteria-labels` 的 skip 行三处都含 `--relabel "验收判据（全局）" --to 验收判据` 与 `the qualifier （全局） is dropped`；照抄执行后 W261 消失，`show --json .criteriaItems` 等于原块条目。
  - 两段 `**验收判据**`（A、B / C）`close --keep-body` 后已关闭单元格为 `1. A；2. B；3. C`，与关闭前 `show --json .criteria` 一致。
  - `new` 正文带两段判据（文本模式）stderr 有一行以 `warning: W206` 开头。
  - W268+W281 同一 id 的 close 拒绝：`--keep-body` 只出现一次（在 `does not help` 句中）；该 id 的 W268 message 不含 `**复核记录**`。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 文档；提交 `fix(criteria): hints that do not cut criteria; keep-body cell numbering (round 41 A2 A6 A11 A12)`。

### Task 3: 已盖章的追加块不再触发「later list」误报（B1 + E2）

**Files:** Modify `src/ledger-edit.ts:1263-1305`（`criteriaBoundaryHints` 向后扫描）、`src/cli.ts:6496-6520`（追加闸门：先盖章再判定；拒绝文案）、`docs/spec.md`（W268 行、§body append）、`skills/issuemd/references/writing.md`。Test: `src/round41-append-stamped.test.ts`。

**Interfaces:** Consumes 现有 `stampWrittenRound`、轮次章正则（找 `issuemd:seq` 的现有定义复用，不新写）。

- [ ] Step 1: 测试（夹具：开放 id 正文 `**验收判据**：\n\n1. 甲。\n2. 乙。`）：
  - 追加 `**现场**：补充。\n\n- x\n- y`、`**r78 补记**：补充。…`、`**第 78 轮**：补充。…` 三种，各 code 0，`criteriaItems` 仍为 `["甲。","乙。"]`，写后 check 无 W268。若某个标签不被盖章，测试改为断言其行为并在提交说明里写明。
  - 手写（直接写进夹具，无章）`**结论**：数据已失真。\n\n- 丙。` → check W268，`close --dry-run` exit 2；同上换成 `1. 丙。` → 同样。
  - 追加 `**结论**：数据已失真。\n\n3. 丙。`（编号续接）→ 仍 exit 2（boundary 分支/W281）。
  - 首行是非句子标签但仍被拒时（构造：编号续接的情形），文案不含 `or any '**名称**：…'`，含 `start the text with a review label`。
- [ ] Step 2: RED。
- [ ] Step 3: 向后扫描里，原始行（`lines[index]`，不是去注释后的文本）带轮次章的粗体标签行，与复核类标签同样 `break`；追加闸门改为在 `stampWrittenRound` 之后的候选上计算 `criteriaOccurrences` 与 hints。
- [ ] Step 4: GREEN + 全量。三份真实台账的临时拷贝上 check 前后 W268 计数（`check --json` 按码计数）写进提交说明：只减不增。
- [ ] Step 5: 提交 `fix(body): a stamped appended round does not read as cut criteria (#262, round 41 B1)`。

### Task 4: 复核族日期标签重复时自动改名（A3）

**Files:** Modify `src/cli.ts`（`unusedReviewLabel` ~7579 泛化；`appendedDuplicate` ~5663 调用前的改名；`--before` ~6480 与末尾追加 ~6499 两路）、`docs/spec.md`（§body append）、`writing.md`。Test: `src/round41-append-review-label.test.ts`。

**Interfaces:** Produces `unusedReviewLabel(base: string, used: ReadonlySet<string>): string`（`base` 如 `复核记录（2026-12-03）`；返回 `base` 或 `base 2`、`base 3`…）。narrow 改用它（行为不变）。复核族名正则：`^(复核|复测|复跑)记录（\d{4}-\d{2}-\d{2}）(?: \d+)?$`。

- [ ] Step 1: 测试：同一 id 连续三次 `printf '**复核记录（2026-12-03）**：…\n' | issuemd body FILE ID --append --body-file -`（带 `--if-unchanged` 走真实写入路径或直接写）→ 三次 code 0，正文依次有 `**复核记录（2026-12-03）**`、`… 2`、`… 3`，第二、三次 stderr `note: renamed **复核记录（2026-12-03）** to **复核记录（2026-12-03） 2**`，`--json` `relabeled: {from, to}`；改名后的标签行带章；`--before 验收判据` 路径同样改名；`**现象**` 重复仍 exit 2 且文案不变；narrow 现有测试不回归。
- [ ] Step 2: RED。Step 3: 实现（改名在盖章之前）。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(body): rename a repeated dated review label instead of refusing (#265 tail, round 41 A3)`。

### Task 5: 锁文案与锁龄、manifest 缺文件（A4 + A7）

**Files:** Modify `src/lock.ts`（`readLock` ~134 计龄、`describeLock` ~159、`unlockChecks` ~213）、`src/cli.ts`（~2754 等锁超时、~7814 unlock 失败文案）、`src/body-manifest.ts:40-77`（`captureRegular`）、`docs/spec.md`、`concurrency.md`。Test: `src/round41-lock-manifest.test.ts`。

- [ ] Step 1: 测试：
  - 同主机、pid 已死、`started` 为 3 s 前的锁：写入超时 exit 4，stderr 含 `issuemd reclaims it automatically once it is 60 s old` 与 `retry in about`，不含 `unlock` 与 `by hand`。
  - 同一锁 `unlock --confirm` exit 3，stderr 含 `retry in about`，不含 `by hand`。
  - `started` 为 1 小时后的锁：描述里锁龄非负，含 `clock skew`；mtime 也在未来时锁龄显示 0。
  - `close FILE --criteria-manifest nope.json --dry-run --json` → code 2，信封 `code:2`；父目录不存在（`no/such/m.json`）同样 2；`body FILE --from-manifest nope.json --dry-run` 与 `compact FILE --criteria-manifest nope.json --dry-run` 仍为 2。
  - `round36-lock`、`round37-unlock-legacy` 不回归。
- [ ] Step 2: RED。Step 3: 实现（`captureRegular` 首次 `realpathSync(dirname)` 或 `lstat` 抛 ENOENT 时用 2）。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(lock): a dead holder's young lock says when it will be reclaimed; missing manifest exits 2 (round 41 A4 A7)`。

### Task 6: 无变化预演、`--fix-hashes` 的章（A13 + A5）

**Files:** Modify `src/cli.ts`（`snapshotNote` ~1864、`withNextCommand` ~1880、`syncFixHashes` ~8679）、`docs/spec.md`、`concurrency.md`、`check-codes.md`。Test: `src/round41-preview-hashes.test.ts`；更新断言旧行为的 `round39-next-command`/`round39-preview-envelope`/`round39-small-fixes` 等。

**Interfaces:** Produces `inCommentSpan(line: string, column: number): boolean`（列从 1 起，判断该列是否落在本行某个 `<!-- … -->` 内）。

- [ ] Step 1: 测试：
  - 已默认 close 的 id `prune FILE ID --to-archive --dry-run`、空跑 `sync --criteria-items`、`sync --fix-hashes` 无可修、`adopt` 无变化：stdout 以 `(no changes)` 开头，stderr 含 `snapshot: ` 与 `(no changes to apply)`，不含 `apply exactly this preview`，无 `next:`；`--json` 有 `snapshot`、无 `nextCommand`。
  - 有变化的预演行为不变（`next:` 仍在）。
  - `**复核记录（z）**：修复在 1a2b3c4d 提交。 <!-- issuemd:seq 1 2026-12-03 -->` → `sync --fix-hashes` 包成 `` `1a2b3c4d` ``，章原样；注释内的 hash 仍 `skipped … HTML comment text`。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix: no-change previews do not ask to apply; fix-hashes sees past round stamps (round 41 A13 A5)`。

### Task 7: 编号口径（A8 + A9 + A14 + E4）

**Files:** Modify `src/ledger-check.ts`（W282 文案 ~1188；W271 第二类 ~1166-1186；`missingTableIds` ~999 不动）、`src/cli.ts`（`syncExpunged` ~9247 登记集合与预演 note；`cmdNew` ~3514 跳号）、`docs/spec.md`、`check-codes.md`、`writing.md`。Test: `src/round41-ids.test.ts`；更新 `round40-missing-ids.test.ts:40`、`round40-reservations.test.ts:51`、`round40-new-skips.test.ts` 后缀断言。

**Interfaces:** Produces `registeredRemovedIds(ledger, checkResult): number[]`（W271 第二类的号，排除 skipped、expunged、以及存在后缀兄弟行的整数号），供 `syncExpunged` 与 check 共用。

- [ ] Step 1: 测试：
  - W282 message 以现有文本开头并追加 `; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good`；`sync --expunged --dry-run` stderr 有同义 note。
  - 外部删掉已关闭行 #5、正文引用 `#5`：W271 message 含 `records it as retired` 与 `add a source prefix`，不含 `(or expunged)`；`sync --expunged --dry-run` 的 marker 含 5；应用后 W271、W282 都不报 #5。
  - skipped 号（前向引用）不进登记集合。
  - max=1 时 `new --id 5a` → `<!-- issuemd:skipped: 2-4 -->`，stderr `note: skipped #2–4 (jumped over by --id 5a)`，`--json.skipped` 三项；W282 不报 2-4。
  - `new --id 22a` 后正文引用 `#22`：W271 不是第二类文案；`sync --expunged --dry-run` 不含 22。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(ids): retire cited removed rows, record suffix jumps, W282 restore hint (round 41 A8 A9 A14)`。

### Task 8: W284 按整个区间计数（A10）

**Files:** Modify `src/stray-appendix.ts:29-82`（返回区间总行数、有字行数、区间总字节）、`src/ledger-check.ts:1103-1109`、`src/ledger-read.ts:738`（`strayAppendixBytes` 同口径）、`docs/spec.md:356`、`check-codes.md:51`。Test: `src/round41-stray-count.test.ts`；更新 `round40-stray-appendix.test.ts:52`。

**Interfaces:** `strayAppendixRuns` 每个 run 增加 `{ totalLines: number; textLines: number; totalBytes: number }`（`totalBytes` = L<a>..L<b> 每行字节 + 1）。

- [ ] Step 1: 测试：带空行与围栏的游离段，W284 message 形如 `L<a>–L<b>: <n> line(s) (<k> with text), <bytes> bytes after …`；在其上方补 `### 游离` 标题后 `section FILE "### 游离" --drop --dry-run` 删除的行数与字节 = 区间值 + 标题行；`check --json .size.strayAppendixBytes` = 区间字节。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix(check): W284 counts the whole stray range (#247, round 41 A10)`。

### Task 9: 瘦身提示（B2）

**Files:** Modify `src/ledger-read.ts`（`ledgerSize` ~709 加 `openBodies`）、`src/cli.ts`（check 文本 ~1119-1127 compaction 行之后）、`docs/spec.md`（check 输出与 `--json.size`）、`skills/issuemd/references/compaction.md`（新小节 `## Where the bytes are`）、`check-codes.md`（汇总行说明处一句）。Test: `src/round41-size-hint.test.ts`。

**Interfaces:** Produces `size.openBodies: { bytes: number; share: number; largest: { id: string; bytes: number }[] }`（`share` 两位小数；`largest` 前 5，字节降序、同字节按 id 升序；正文字节按 `### Issue N:` 标题行到正文末，含标题行，LF 计）。阈值常量 `SIZE_HINT_MIN_BYTES = 131072`、`SIZE_HINT_MIN_SHARE = 0.5`。

- [ ] Step 1: 测试：
  - 合成 ≥ 128 KiB、开放正文占比 ≥ 50% 的台账：check 文本有一行以 `size: open bodies hold ` 开头，含 `largest #`、`closing a finished issue moves its body to <stem>.archive.md (issuemd close FILE ID --dry-run)`，数值与 `--json.size.openBodies` 一致；放在 compaction 行之后（无 compaction 行时在汇总行之后）。
  - 归档写入被阻塞（台账有指针、归档文件缺失）时括号内改为 `issuemd sync FILE --archive-lost --dry-run`（Task 10 提供；本任务先写死该文本）。
  - canonical-clean（小台账）check 文本输出与改动前逐字节相同。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量；测试者台账临时拷贝上确认出现该行。
- [ ] Step 5: 提交 `feat(check): point at the largest open bodies when a ledger is big (round 41 B2)`。

### Task 10: `sync --archive-lost`（B3 + E3）

**Files:** Create `src/archive-lost.ts`；Modify `src/ledger.ts`（丢失记录行正则与解析 `parseLostRecord`）、`src/cli.ts`（sync 分派与 help/OPTION 文本；close-note key 分配 ~4105 计入丢失记录；`cmdReopen` ~5207-5277 两种新情形；`show --json` 的 `criteriaLost`）、`src/stray-appendix.ts`（丢失记录行算受管行；`appendixIntroEnd` 同）、`src/ledger-check.ts`（W278 缺归档文案追加出口一句；`compaction.blocked` 文案同）、`src/archive-file.ts`（`missingArchiveHint` 追加一句）、`docs/spec.md`（§9 help 镜像、sync 节、reopen 节、W278 行）、`compaction.md`、`check-codes.md`。Test: `src/round41-archive-lost.test.ts`。

**Interfaces:**
- `LOST_RECORD: RegExp`（`src/ledger.ts`）匹配 `^> 外移内容已丢失：kind=(\S+) key=(\S+) sha256=([0-9a-f]{16})（`；`parseLostRecord(line: string): { kind: string; key: string; sha256: string } | undefined`。
- `planArchiveLost(ledger: ParsedLedger, loaded: LoadedLedger, file: string, today: string): { lines: string[]; lost: { id?: string; kind: string; key: string; sha256: string; line: number }[]; left: { line: number; reason: string }[] } | CliResult`（`src/archive-lost.ts`）。
- 丢失记录行确切文本：`> 外移内容已丢失：kind=<kind> key=<key> sha256=<16hex>（<归档名> 缺失，<YYYY-MM-DD> 由 issuemd sync --archive-lost 记录）`。

规则：按 spec E3 的表逐种类改写 / 保留；前提与拒绝按 spec §B3（归档存在或读不了或歧义 → exit 3 沿用 W278 文案；同目录有帧对得上的副本 → exit 2 提示先复制/改名；无指针 → `(no changes)`）；判据单元格后缀 `（全文已外移）` → `（全文已丢失）`。

- [ ] Step 1: 测试（夹具：canonical 上用工具做出 ① 默认 close 的 body 备份指针 ② 开放正文 `body --to-archive` 的 evidence 指针 ③ `close --criteria-to-archive` 的判据单元格 ④ `close --notes-to-archive --keep-latest 1` 的 close-note 指针 ⑤ `section --to-archive` 的 section 指针 ⑥ 一个 kept-body 内的 marker；然后删除归档文件）：
  - `sync FILE --archive-lost --dry-run`：code 0，每条一行 `#<id> <kind> <key> sha256=<h> → recorded as lost`，⑥ 列为 `left: inside kept body #ID (prune or reopen first)`，有 `note: irreversible`，`next:` 可照抄；`--json.lost` 条数正确。
  - 应用后：check 无「归档缺失」类 W278（⑥ 的除外），无新码，无 W284；再跑 `(no changes)`；其余字节与改写前逐字节相同（对比时剔除被改写的行）。
  - 应用后：默认 close 另一条带正文的 id 成功并新建 `<stem>.archive.md`；`close ID --note "x"`（④ 的 id）得到的 key 大于丢失记录里的最大 key；`reopen` ① 的 id（不带、带 `--skeleton` 各一次，用两份拷贝）code 0 得到骨架正文；`reopen` ③ 的 id exit 2 含 `--criteria`；`show --json` ③ 的 id `criteriaLost: true`。
  - 归档文件存在 → exit 3；同目录有帧对得上的 `old.archive.md` → exit 2 文案含 `copy`；无指针台账 → `(no changes)`。
  - W278 文本与 `check --json.compaction.blocked` 含 `issuemd sync FILE --archive-lost --dry-run`。
  - `--help` 与 docs/spec.md §9 的守护测试通过。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量；测试者台账临时拷贝上 `--dry-run` 能跑通，记下 lost/left 计数写进提交说明。
- [ ] Step 5: 提交 `feat(sync): --archive-lost records pointers into a missing archive as lost (round 41 B3)`。

### Task 11: 文档收尾与 SKILL.md 精简（A15 + A16）

**Files:** Modify `skills/issuemd/SKILL.md`、`skills/issuemd/references/concurrency.md`、必要时 `src/round36-small.test.ts` 的必含短语不变。

- [ ] Step 1: `concurrency.md` 加 A15 一句（执行 `nextCommand`/`next:`，或取 `--json.ifUnchanged`；`.snapshot` 不覆盖输入文件）。
- [ ] Step 2: SKILL.md 按 spec A16：规则 2 去掉 advisory 码清单；规则 3 改为「执行预演末行 `next:`（`--json`: `nextCommand`）」，保留 `--if-unchanged S`、`--if-plan TOKEN` 字样；规则 4 补 `issuemd sync FILE --archive-lost --dry-run`；合并 Compact 两行。目标：SKILL.md 比现在少 ≥ 300 B。
- [ ] Step 3: `bun test src/round36-small.test.ts` 通过（含「skill 里提到的命令都在 --help」）；`wc -c` 记录前后字节写进提交说明。全量。
- [ ] Step 4: 提交 `docs(skill): shorter core rules that follow next: (round 41 A15 A16)`。

---

## 第三批（spec §F + §G，§G 优先）

执行顺序：Task 10 → 12 → 13 → 14 → 11（Task 11 动 SKILL.md，放最后）。

### Task 12: round17 基准抗负载（F1 + G1）

**Files:** Modify `src/round17.test.ts`（~205 墙钟那条、~244 CPU 那条、~275 五用例那条）。Test: 同文件。

- [ ] Step 1: 三条改为 CPU 时间（`process.cpuUsage`）≤ 3,000 ms；五用例那条加规模比断言 `CPU(12800)/CPU(6400) < 3`（paired-first 与 paired-second 各一对；6400 那次 < 50 ms 时跳过比值断言）；三条都 `test(name, fn, 60_000)`；保留 `console.log` 基准输出并打印比值。
- [ ] Step 2: 强制变异测试：临时把 `indexWithBody`（或被测查找）改成对每个 id 线性扫描所有行，跑 `bun test src/round17.test.ts`，记录三条的 CPU 与比值并确认失败；撤销补丁（`git diff` 为空才继续）。
- [ ] Step 3: 制造负载（`for i in $(seq $(sysctl -n hw.ncpu)); do yes > /dev/null & done`，结束后 `kill` 它们）下连续 3 次 `bun test src/round17.test.ts` 全过；负载进程必须清理。
- [ ] Step 4: 全量 `TZ=UTC npm test`。提交 `test(round17): CPU-time benchmarks with a scaling check (round 41 F1)`，提交说明写变异版实测数值。

### Task 13: 延后的小尾巴（F2a–F2d + G2–G5）

**Files:** Modify `src/ledger-search.ts`（Hit.table、~527）、`src/cli.ts`（find 文本列、manifest 无变化判断 ~7273、`withInputSnapshot` 公共出口、`new --id` 拒绝 ~3519）、`docs/spec.md`、`skills/issuemd/references/reading.md`、`writing.md`。Test: `src/round41-tails.test.ts`。

- [ ] Step 1: 测试：
  - expunge #3 后 `find FILE '…'` 命中其归档帧：`--json` hit `table: "expunged"`，文本同列 `expunged`；未 expunge 的已关闭号仍 `closed`。
  - manifest 条目与现状只差末尾空行 → stdout `(no changes)` 且 stderr 无 `replaced`；中间改一个字 → `replaced`。
  - 对 G4 点名的每条提前 `(no changes)` 路径（至少 `close --note` 重复笔记），给 `--if-unchanged S-<伪造 16hex>` → exit 4，stderr 含 `E132`，文件 SHA 不变；裸 `S` 行为不变。
  - `new --id N`，N 只被开放行 #K 的已外移 evidence 帧里的表格引用 → exit 2，stderr 含 `issuemd body` `K --from-archive --dry-run`；K 为已关闭行时文案为原文。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量（列出全部失败名）。
- [ ] Step 5: 提交 `fix: expunged find hits, manifest trailing-blank no-op, input gate on no-op paths, new --id archived-frame hint (round 41 F2)`。

### Task 14: 测试者零碎与盖章文档（F3a–F3c + F4 + G6–G9）

**Files:** Modify `src/cli.ts`（`list --all` 文本 ~1292-1318）、`src/ledger-check.ts`（W250 ~420-432）、`src/archive-file.ts`（W278 提示 ~456）、`docs/spec.md`、`skills/issuemd/references/reading.md`、`check-codes.md`、`compaction.md`、`writing.md`。Test: `src/round41-copy-bits.test.ts`；更新 `src/round40-list-all.test.ts:40-46`、`src/prune-messages.test.ts:51`、`src/round39-docs-text.test.ts:194`。

- [ ] Step 1: 测试：
  - `list FILE --all`（两表非空）stdout 含 `## 索引` 行在开放行之前、`## 已关闭` 行在关闭行之前；已关闭表为空时不打印 `## 已关闭`；`--json` 与改动前相同。
  - 单号 W250 message 含 `(closed row L<n>)`，n 为该号已关闭行行号。
  - 复制改名后的台账 check 的 W278 提示含 `edit its first two lines to` 与 `<!-- issuemd:archive-file:v1 ledger=`；W277 改名场景文案不变。
  - `writing.md` 含 G9 的段落（测试断言出现 `决策词` 或 `stop` 与 `结论` 同段，按实际措辞）。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `fix: list --all section headers, W250 table line, W278 copy hint names both header lines; stamp docs (round 41 F3 F4)`。

## 第四批（spec §H + §I，§I 优先）

执行顺序更新：Task 9 → 10 → 12 → 13 → 14 → 15 → 16 → 11。

### Task 15: W285 关闭时判据与验收判据不一致（H1 + I1–I5）

**Files:** Modify `src/ledger-check.ts`（新 W285；`STRICT_EXEMPT_WARNINGS`）、`src/criteria-source.ts` 或 `src/ledger-edit.ts`（规整比较函数，一处定义）、`src/cli.ts`（`planOpenClose` 单独拒绝分支；`restoreArchivedBody` ~4816 就地替换）、`docs/spec.md`（诊断码表、汇总分组、reopen 节、close 节）、`skills/issuemd/references/check-codes.md`（W285 + advisory 列表 + other 组）、`writing.md`。Test: `src/round41-closing-criteria.test.ts`。

**Interfaces:** Produces `normalizedCriteriaItems(text: string): string[]`（I2 规则）与 `closingCriteriaMismatch(bodyLines: string[], offset: number): { line: number } | undefined`（取最后一处非空 `**关闭时判据**` 块，与 canonical 比较）。check 与 close 共用后者。

- [ ] Step 1: 测试覆盖 I5 全部用例（每条断言 W285 有无、close exit 码与文件 SHA）；W285 文案含 `--drop-block 关闭时判据` 与 `--criteria TEXT`；close 拒绝不含 `use --keep-body`；`check --strict` 不因 W285 失败。
- [ ] Step 2: RED。Step 3: 实现。Step 4: GREEN + 全量（列出全部失败名）；三份真实台账临时拷贝上 W285 计数写进报告（预期 0 或可解释）。
- [ ] Step 5: 提交 `feat(check): W285 when a reopened body's 关闭时判据 differs from 验收判据; close refuses (#237, round 41 H1)`。

### Task 16: 逐动词预演回执测试与两处小改（H2 + H3 + I6–I8）

**Files:** Modify `src/ledger-check.ts`（W282 ~1226 单号 id；W206 ~228 文案）、`docs/spec.md`、`check-codes.md`。Test: `src/round41-preview-verbs.test.ts`。

- [ ] Step 1: 测试：`reopen`、`status`、`priority`、`criteria`、`narrow`、`prune`、`section`、`split`、`compact` 有变化的 `--dry-run --json` 各 `dryRun:true`、`receipt` 以 `preview: ` 开头；只缺一个号的台账 W282 `id === "N"` 且 `missingIds` 不变；两段判据 W206 message 以 `Duplicate body label: 验收判据;` 开头并以 `; read as one list of N items` 结尾，N 正确。
- [ ] Step 2: RED（H2 预期直接 GREEN，记录即可）。Step 3: 实现 H3。Step 4: GREEN + 全量。
- [ ] Step 5: 提交 `test+fix: per-verb preview receipts; W282 single id; W206 item count (round 41 H2 H3)`。

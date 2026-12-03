# 第四十一轮：dogfood 复测分诊修复（设计）

日期：2026-12-03。依据：`issuemd_dogfooding/issue-20261124.md` 61 条开放项在第四十轮 HEAD 上的逐条复现（4 个只读子代理 + 亲手复现 ★）。owner 在会话中的裁定：

- 第一批范围同意；第二批三项「按建议走」：瘦身提示（§B2）、归档丢失出口（§B3）、#262（§B1）。
- #251 维持第三十九轮裁定，只补文档（§A15）。
- 维持原裁定：#234 A-B-A 不去重、#230 `--if-unchanged` 外移跨天用应用当天、#235 删最新帧静默、归档只增不减（第四十轮 §9）。
- 后缀号跳号（`--id 24a`）按整数部分记录（§A14）。
- SKILL.md 由实现方评估是否精简（§A16）。
- owner 离开前授权：全部做完、遇问题按推荐执行、最后报审、合入后 push `origin main`。

目标：用户（测试者、agent）照工具给的提示做，结果正确；同一件事 `check` 与写入口径一致；不新增需要人判断的闸门。
非目标：#111 可逆编码；归档帧删除；expunged marker 记录去向（#246 坑二，延后）；`lock` 动词。
反目标：为了让检查变绿而放松会丢判据的检测；改变现有 marker / 帧的字节格式。

约定：每项给「现状 → 改为 → 验收」。测试按惯例放 `src/round41-*.test.ts`；改动的文案同步 `docs/spec.md`（§9 必须逐行镜像 `--help`，有守护测试）与 `skills/issuemd/references/*.md`。

## A. 第一批（各自 S）

### A1 ★ 围栏里的 `## 附录` 让整本台账无法 close（新发现 N1，阻塞）

现状：`planOpenClose`（cli.ts ~4115）与已关闭行追加 note（~4556）把「被 fence / 注释 / raw HTML 遮住、形如 `## 附录` 的行」一律当成藏起来的附录，exit 3 `duplicate or hidden ## 附录; repair it before adding a note`。测试者台账 #262 正文围栏里有一行 ` ## 附录`（diff 上下文行），于是每个 id 的默认 close、`--keep-body`、`--drop-body` 都 exit 3；`check` 不报任何东西；文案在没有 note 的 close 上也说「adding a note」。

改为：
1. 抽一个共用判定 `hiddenAppendixHeadings(ledger, lines)`：被遮住的 `## 附录` 形行，**位于 `## 正文` 下某条 `### Issue N:` 正文范围内**（或位于 close-note 帧 / 判据条目记录帧内，现有豁免）时不算。其余仍算（例如未闭合围栏吞掉了真正的附录标题、注释里的附录）。
2. 两处 close 守卫与 `close --keep-body` 的 `## 附录 at L… is inside an HTML/comment/fence block`（cli.ts ~4017）都改用它。
3. 文案点名行号与动作，不再提 note：`issuemd close: ## 附录 at L<n> is hidden inside a fence/comment/HTML block outside any issue body; move it out or remove it, then retry`；可见的重复仍走现有 W266 文案。
4. `check` 对同一判定报 **W266**（沿用码，新文案 `## 附录 at L<n> is hidden inside a fence/comment/HTML block; archive writes refuse until it is moved out or removed`），这样写入拒绝时 `check` 一定也有一条。

验收：正文围栏里含 ` ## 附录`/`## 附录` 的台账，默认 close、`--keep-body`、多 id close、已关闭行 `--note` 都正常；check 不报。正文之外的被遮住附录标题：close exit 3 文案如上，check 报 W266。测试者台账副本（拷到临时目录）上 `close 237 --dry-run` 不再报该错（会因缺归档走既有的 `--keep-body/--drop-body` 选择，这是预期）。

### A2 ★ W281 的「or renumber it」会剪掉判据（#241 变体）

现状：W281 文案 `move the item into 验收判据 or renumber it`；照做把 `3.` 改为 `1.`，`--strict` 转绿而该条不再算判据。
改为：`move the item into 验收判据 (renumbering it only hides it from the criteria)`。check-codes.md、spec.md 同步。
验收：文案不再出现 `or renumber it`；旧测试按新文案更新。

### A3 #265 推荐的「只追加记录」命令同一天第二次被拒

现状：拒绝文案给 `printf … '**复核记录（YYYY-MM-DD）**：…' | issuemd body FILE ID --append --body-file -`；同一天第二次 → `append would create duplicate label`。
改为：`body --append`（含 `--before`）追加文本的**首个标签**是复核族带日期标签（名字匹配 `^(复核|复测|复跑)记录（\d{4}-\d{2}-\d{2}）$`，可带已有的 ` N` 序号）且会与已有标签重复时，工具把它改名为下一个未用的 `… 2`/`… 3`（与 `narrow` 的 `unusedReviewLabel` 同一函数），stderr 打 `note: renamed **X** to **X 2** (already used in #ID)`，`--json` 带 `relabeled: {from, to}`。其他标签仍按原规则拒绝。改名发生在盖章之前，章照常盖。
验收：同一天连续三次执行该推荐命令，得到 `（日期）`、`（日期） 2`、`（日期） 3` 三块，全部 rc=0；`**现象**` 等非复核标签重复仍 exit 2。

### A4 #222 刚死的锁把用户引向手删；负锁龄

现状：同主机持有者 pid 已死、锁龄 < 60 s 时，写入 exit 4 建议 `unlock --confirm`，`unlock` 又因 `old enough` 拒绝并建议手删；`started` 晚于本机时钟时锁龄为负。
改为：
1. `describeLock`：pid 已死且同主机、唯一不满足的是锁龄时，文案 `held by pid N (not running), M s old; issuemd reclaims it automatically once it is 60 s old — retry in about K s`，不提 `unlock`/手删。
2. `unlock` 失败且失败项只有 `old enough`：`not removed: the lock is only M s old; retry in about K s (or let the next write reclaim it)`，不提手删。
3. 锁龄：`started` 在未来时改用 mtime 计龄，并在描述里加 `(its start time is in the future; clock skew?)`；任何显示的锁龄下限 0。
验收：三种情形的单测；原有 `round36-lock`、`round37-unlock-legacy` 测试不回归。

### A5 ★ `sync --fix-hashes` 跳过带章标签行上的 hash（新发现 N2）

现状：cli.ts ~8679 只要整行含 `<!--` 就以 `HTML comment text` 跳过，带轮次章的标签行上的 hash 修不掉。
改为：判断 hash 的列区间是否落在该行某个注释的列区间内；只有落在里面才跳过。
验收：`**复核记录（z）**：修复在 1a2b3c4d 提交。 <!-- issuemd:seq 1 … -->` 被包成反引号，章原样保留；注释里的 hash 仍跳过。

### A6 #239 限定名判据标签的出路互相打架

现状：`**验收判据**（全局）` 时，W261 提示跑 `sync --criteria-labels`，后者对这种形态 `skipped … a qualifier outside the bold label needs manual review`；`new` 回执说 `review or edit the body manually`。真正可用的 `body --relabel` 没人提。
改为：这种形态（`criteriaAliasRepair` 返回 qualifier 原因）下，W261 hint、`new`/`body` 回执、`sync --criteria-labels` 的 skip 文案都给同一条命令：`issuemd body FILE ID --relabel "验收判据（全局）" --to 验收判据`（标签名按实际），并注明 `(the qualifier （全局） is dropped; keep it in the text if it matters)`。实现方须先确认 `--relabel` 对「括注在粗体外」的标签行能命中且只改该行；不能则一并修。
验收：三处文案相同；照抄执行后 W261 消失、`criteriaItems` 等于原块条目。

### A7 ★ `close --criteria-manifest` 文件不存在 exit 4（新发现 N3）

改为：`captureRegular`（body-manifest.ts）首次 `lstat` 就 ENOENT（文件从未存在）时用 exit 2；捕获过程中文件变化仍是 4。三个入口（close/compact/body manifest）一致。
验收：三入口指向不存在的文件都 exit 2，`--json` 信封 `code:2`。

### A8 #245 W282 只给「登记作废」

改为：W282 文案追加 `; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good`。`sync --expunged` 预演回执同样多一行 note。
验收：文案测试。

### A9 #250 外删行在正文被引用：无法登记、无法消警

现状：W271 第二类（`was registered and its row was removed (or expunged)`）给跨台账前缀出口；这些号不进 W282，`sync --expunged` `(no changes)`。
改为：
1. `sync --expunged` 的登记集合 = W282 的缺号 ∪ W271 第二类的号（已登记、行被删、不在 skipped/expunged）。
2. W271 第二类文案：`#N was registered and its row was removed; if that was on purpose, 'issuemd sync FILE --expunged --dry-run' records it as retired; if it belongs to another ledger, add a source prefix ('Orca 台账 #N')`；去掉永远不成立的 `(or expunged)`。
验收：外删行 + 正文引用 → `sync --expunged` 登记它 → W271 与 W282 都不再报；skipped 号（W271 第一类）不被登记。

### A10 #247 W284 计数口径

改为：W284 报整个区间：`L<a>–L<b>: <n> line(s) (<k> with text), <bytes> bytes …`，`n` 与 `bytes` 按 L<a>..L<b> 全部行（含空行与被遮行，每行加换行）计算，等于随后 `section --drop` 实际删除的量（标题行除外）。`size.strayAppendixBytes` 同口径。spec.md 对应行改写。
验收：测试者台账副本上 W284 报的行数/字节与补标题后 `section --drop --dry-run` 删除量一致（扣除补的标题行）。

### A11 #123 `--keep-body` 关闭两段判据时单元格编号 `1.；2.；1.`

现状：默认 close 对 W206（多个 canonical 判据块）拒绝；`--keep-body` 放行，单元格把两块原样拼接。
改为：`--keep-body` 仍放行（正文会被保留，与 W268/W264 的既有口径一致），但单元格按读视图 `.criteria` 的同一重编号规则写（第三十九轮 #123）。另外 `new`/`body` 文本模式把本次写入**新引入的** W206 打到 stderr（`warning: W206 L…: …`），与 `--json.warnings` 同源。
验收：两段判据 `--keep-body` 关闭后单元格 `1. A；2. B；3. C`，与 `show --json .criteria` 一致；`new` 引入重复判据标签时文本模式有一行 W206。

### A12 #124 同一拒绝里「use --keep-body」与「--keep-body does not help」并存

改为：close 拒绝里存在 W281 时，嵌入的 W268 文本去掉 `, or use --keep-body`；同一 id 有 W281 时，check 的 W268 advice 不再建议加 `**复核记录**`（改用 numbered 那一支的「move this prose」文案）。
验收：W268+W281 夹具的拒绝文案只出现一次 `--keep-body`（does not help 那句）。

### A13 无变化的预演仍提示应用；`next:` 抑制只认整串 stdout

改为：预演结果为无变化（stdout 以 `(no changes)` 开头）时，`snapshotNote` 写 `snapshot: S (no changes to apply)`；`withNextCommand` 对 stdout 以 `(no changes)\n` **开头**的也不加 `next:`（覆盖 adopt 的情形）。`--json` 的 `snapshot` 不变，`nextCommand` 不出现。
验收：`prune --to-archive` 对已默认 close 的 id、空跑 `sync --criteria-items`/`--fix-hashes`、adopt 无变化——都不再有 `apply exactly this preview`，也没有 `next:`。

### A14 后缀号跳号（owner 已裁定）

改为：`new --id Na` 与 `new --id N` 同样把 `max+1..N-1` 中可登记的号写进 skipped marker（cli.ts ~3516 去掉 `/^\d+$/` 限定，用整数部分），note/`--json.skipped` 同形。
验收：max=1 时 `new --id 5a` → marker `2-4`，W282 不报，`sync --expunged` 不登记它们；`round40-new-skips` 中旧的「后缀不登记」断言改为新行为。

### A15 #251 文档（owner：维持裁定）

`concurrency.md` 加一句：脚本应用预演时执行 `nextCommand`（文本末行 `next:`）或取 `--json.ifUnchanged`；`.snapshot` 只覆盖台账，不覆盖 `--body-file` 等输入。

### A16 SKILL.md 精简

现状 SKILL.md 6590 B + new-and-close.md 1599 B = 8189 / 8192。
改为（实现方可调整措辞，守护测试的必含短语保留）：
- 规则 2 删掉 advisory 码清单（每轮都会过时，已漏 W284 的说明），改为「advisory 码不计入 `--strict`，见 check-codes.md；汇总行的 `other N` 就是它们」。
- 规则 3 改为：预演后执行它末行的 `next:`（`--json`: `nextCommand`），其中带 `--if-unchanged S` 或 `--if-plan TOKEN`；exit 4 = 重读重试。
- 规则 4 补半句：归档文件真丢了用 `issuemd sync FILE --archive-lost --dry-run`（§B3）。
- Quick reference 的「Compact」与「Move history out」两行可合并。
目标：SKILL.md 至少腾出 300 B，new-and-close.md 不变或更短。

## B. 第二批

### B1 ★ #262 合法的「标签 + 列表」追加被拒；W268 误报

根因：`criteriaBoundaryHints` 末段的向后扫描（ledger-edit.ts ~1263–1305）把「冒号后文字以 `。！？` 结尾」的粗体标签行算作句子，于是 `**现场**：补充。` + 无序列表被判成「a later list may contain criteria after a sentence」。追加闸门（cli.ts ~6500）以「新增 hint」为准，所以同一误报既让追加 exit 2，又让手写后的 W268 使 `--strict` 失败。

改为：
1. 只在这段向后扫描里，句子判定只看**粗体内的标签文字**（以句末标点结尾，或长于 `SENTENCE_LABEL_CHARS`），不再看冒号后文字的标点。紧随判据、编号续接的那一支（boundary 分支，`continuesCriteriaList` 为真时）保持原规则不变——那里的风险是真的会切掉判据。
2. 追加闸门仍以「判据出现变化或新增 hint」为准（与 check 同源，不另立规则）。拒绝文案：首行已经是非句子的标签时，不再说 `or any '**名称**：…'`，改为 `start the text with a review label ('**复核记录（YYYY-MM-DD）**：…') or insert it before the criteria with --before 验收判据`；首行是句子或不是标签时保留现有说明。
3. 回归：三份真实台账（只读副本）check 前后 W268 计数只减不增；每一条消失的 W268 在 rehearsal 里逐条列出并说明为什么是误报。

验收：判据 `1. 甲。2. 乙。` 后追加 `**现场**：补充。`、`**r78 补记**：补充。`、`**第 78 轮**：补充。`（各带两条 bullet）都 rc=0，`criteriaItems` 不变；手写同样正文 check 无 W268；`**结论**：数据已失真。` 后紧跟 `3. 丙` 仍报 W268/W281（现有测试不回归）。

### B2 瘦身提示：`check` 指出最大的抓手

现状：dogfood 台账 86% 字节在开放正文，`check` 只说 `compaction: 3 issue(s) hold 6.5 KiB of older rounds`。
改为：
1. `check --json.size` 新增 `openBodies: {bytes, share, largest: [{id, bytes}]}`（`largest` 取前 5，按字节降序、同字节按 id）。`share` = 开放正文字节 / 台账字节，保留两位小数。
2. 文本 `check`：当台账 ≥ 128 KiB 且开放正文占比 ≥ 50% 时，在 compaction 行之后（没有 compaction 行时就在汇总行之后）多一行：
   `size: open bodies hold <X> KiB (<P>%); largest #124 17.0 KiB, #158 …, #159 …; closing a finished issue moves its body to <stem>.archive.md (issuemd close FILE ID --dry-run)`。
   归档写入被阻塞时，括号里改为指向 §B3 的出口。
3. compaction.md 增加一小节「Where the bytes are」：开放正文是主要体积，关闭已达标项是最大抓手，轮次外移次之。
验收：测试者台账副本出现该行，数值与 `--json` 一致；小台账（< 128 KiB）文本输出不变。

### B3 归档文件丢失后的显式出口 `sync --archive-lost`

现状：台账指向 `<stem>.archive.md`，文件不存在 → 所有外移动词与默认 close 永久 exit 3（工具按旧裁定不新建归档），`--strict` 永久红（W278）。唯一出路是从 git 找回。

改为：新增 `issuemd sync FILE --archive-lost (--dry-run | --if-unchanged S)`：
- 前提：该台账的归档文件**不存在**（不是读不了、不是有歧义的候选——那些 exit 3 并沿用 W278 文案）；台账里至少有一个指向它的指针/marker，否则 `(no changes)`。同目录存在帧对得上的 `*.archive.md` 时（第三十九轮 #258 的副本检测）exit 2，文案让用户先按 W278 提示复制/改名，而不是宣告丢失。
- 动作：把台账里每一个指向缺失归档的指针 / marker 改写为**可见的丢失记录**，不再是 issuemd marker；其余字节不动。逐种类：
  - 附录里的 body/evidence/section/close-note/criteria 指针块：去掉 `<!-- issuemd:archived … -->` 行（及该块只为指针存在的锚点/标签行），换成一行 `> 外移内容已丢失：kind=<k> key=<key> sha256=<h>（<stem>.archive.md 缺失，<YYYY-MM-DD> 由 sync --archive-lost 记录）`，放在原指针块位置。
  - 开放正文里的 in-place marker（`**外移记录**` 指针块）：同样换成该行，留在原位。
  - 已关闭表判据单元格以 `（全文已外移）` 结尾且其 criteria 指针被改写的：后缀改为 `（全文已丢失）`。
  具体每种指针块由哪些行组成，实现方以现有 `archivedPointers` / `inPlaceMarkers` / close-note 指针清单为准，要求：改写后 `check` 对该归档名的 W278 全部消失、不引入任何新的 error/warning、再跑一次为 `(no changes)`。
- 改写后：不再有指针指向旧归档，下一次需要归档的写入（默认 close、compact…）按现有规则新建 `<stem>.archive.md`。`show` 对这些号读到丢失记录行；对 body 指针被改写的已关闭号，`reopen` 走骨架正文（等同 `--skeleton`），不报错。
- 预演：diff + 每条一行 `#<id> <kind> <key> sha256=<h> → recorded as lost`；`--json`: `lost: [{id?, kind, key, sha256, line}]`。
- W278 缺归档的文案与 `compaction.blocked` 文案都加一句：`if it cannot be found, record the loss with issuemd sync FILE --archive-lost --dry-run`。
- help 与 spec §9 增加该选项（§9 逐行镜像 `--help`）。

验收：夹具（有 body 备份指针、开放正文外移标记、判据外移单元格、close-note 外移指针，归档文件删除）→ 预演列出全部 → 应用后 check 0 W278、无新码 → 默认 close 另一条 id 成功并新建归档 → `reopen` 丢失正文的号得到骨架。同目录有对得上的副本 → exit 2。测试者台账副本上预演可跑通（只在临时目录）。

## C. 文档与收尾

- docs/spec.md：A1（W266 行）、A2、A3、A4、A8、A9、A10、A11、A13、A14、B1、B2、B3 相关行；§9 镜像 help。
- references：check-codes.md（W266、W271、W281、W282、W284、W278）、writing.md（A3、B1）、concurrency.md（A4、A15）、compaction.md（B2、B3）。
- 交接文档记录本轮裁定与测试者可关清单。

## D. 实现方可自行决定的

- 各新文案的精确措辞（保持上文要点，必含命令可原样粘贴）。
- B2 阈值（128 KiB / 50%）可在测试中微调，但须写进 spec.md。
- B3 中丢失记录行的确切格式，只要可见、不被解析成 marker、含 kind/key/sha256/日期。

## E. 独立审阅折入（**§E 优先于 §A–§D**）

审阅：2 blocker（A1、B1）+ 若干 should-fix，全部按下列口径处理。

### E1（blocker，替换 A1 第 1 点的豁免规则）

被遮住的 `## 附录` 形行**豁免**，当且仅当遮住它的 fence / 注释 / raw HTML 块**在同一个可见单元内开、闭**。可见单元：`### Issue N:` 正文、附录里的 kept-body payload、close-note 帧、判据条目记录帧、任一可见标题（任意级别）到下一个可见标题之间的区段（覆盖前言、`## 怎么用`、附录 `###` 小节里的示例围栏）。遮挡块未闭合、或跨越了可见标题/单元边界 → 不豁免（真附录被未闭合围栏吞掉的情形仍拒绝）。
- 共用函数同时用于：两处 close 守卫（含可见重复附录的旧文案，一并换成 W266 文案，不再说「adding a note」）、`close --keep-body` 守卫、`src/move-evidence.ts` 的 `visibleAppendixProblem`（它现在连 note 帧都不豁免）。
- check 的新 W266（hidden）只报不豁免的情形；因此前言/怎么用里闭合的示例围栏不会让 `--strict` 变红。
- 验收追加：kept-body payload 里带围栏 ` ## 附录` → close / move-evidence 正常；末尾 Issue 未闭合围栏吞掉真附录 → close exit 3、check W266（另有现有 W270）；`## 怎么用` 里闭合围栏示例 → check 无 W266。

### E2（blocker，替换 B1 第 1 点）

不放宽句子标点规则（`2026-11-30-criteria-list-boundary-design.md` 的契约：句形冒号标签 + 换型列表必须报 W268，否则 `**结论**：数据已失真。` 后的 `- 丙` 会在 close 时静默丢失）。改为：**带 issuemd 轮次章（`<!-- issuemd:seq N YYYY-MM-DD -->`）的标签行，在 `criteriaBoundaryHints` 的向后扫描里与复核类标签同等对待（停止扫描，不算句子）**。理由：章只由工具在 `body --append` / `narrow --note` 写入时盖上，它证明这是一个单独追加的轮次，而不是被切断的判据续写。boundary 分支（编号续接，`continuesCriteriaList`）不受影响，编号续接仍由 W268/W281 拦住。
- 追加闸门须在**盖章之后**的候选上计算 hint（现在是盖章前），否则自己刚追加的块仍会触发。实现方须确认 §B1 验收里的三个标签（`现场`、`r78 补记`、`第 78 轮`）都会被盖章（不是 stop 标签）；若某个不盖章，就在验收里说明并调整。
- 拒绝文案按 §B1 第 2 点。
- 回归测试新增：手写（无章）`**结论**：数据已失真。` 后接 `- 丙`、以及后接 `1. 丙`，W268 与 close 拒绝都保持。
- 真实台账回归三份：`issuemd_dogfooding/issue-20261124.md`、`cafe_dogfooding/issue-20261119.md`、`orca_archived_files/issue-20261023.md`（均在 `/Users/biran/code/skills/orca/` 下，只读拷贝）。W268 计数只减不增，减少的逐条列出。

### E3（B3 指针种类与改写后的行为，替换 §B3「动作」与「改写后」的对应部分）

**丢失记录行**是工具识别的可见行（不是 marker），形如：
`> 外移内容已丢失：kind=<kind> key=<key> sha256=<16hex>（<归档名> 缺失，<YYYY-MM-DD> 由 issuemd sync --archive-lost 记录）`
工具用一个正则识别它（`src/ledger.ts` 一处定义），用途：close-note key 分配、W284 游离判定与 `appendixIntroEnd`（算受管行，不算游离）、reopen 判定、W278 不报。

逐种类（以 `archivedPointers`、`inPlaceMarkers`、close-note 指针清单、`checkArchiveMarkers` 为准）：

| 种类 | 位置 | 处理 |
|---|---|---|
| body / criteria 指针块（已关闭 id） | 附录顶部 | 改写：指针块换成一行丢失记录 |
| criteria 单元格 `（全文已外移）` | 已关闭表 | 后缀改为 `（全文已丢失）` |
| evidence 指针块 | 开放正文原位 | 原位改写为丢失记录 |
| section 指针块 | 任意标题下原位（含附录 `###`） | 原位改写 |
| close-note 指针块（一行标签 + N 个 marker） | 附录 | 每个 marker 一行丢失记录，标签行去掉 |
| kept-body payload 里的 marker | 冻结正文 | **不改**（不动冻结 payload），预演列为 `left: inside kept body #ID (prune or reopen first)`，其 W278 仍报 |
| 错位 / stray marker、开放 id 上的 body 指针、重复指针、未知 id 的指针 | 各处 | **不改**，预演列为 `left: <原 W278 原因>`，W278 照报（它们的问题不只是归档缺失） |
| 被遮住的 marker 形字面文本 | fence/注释里 | 不动 |

改写后：
- close-note key：`max+1` 的取值集合包含丢失记录里该 id 的 key（不复用）。
- `reopen`：body 指针已成丢失记录 → 骨架正文，带不带 `--skeleton` 都放行（现在没指针时 `--skeleton` exit 2，这里要放行）；单元格是 `（全文已丢失）` → exit 2，要求显式 `--criteria TEXT`（不得把摘要当判据提升）。
- `show`/`--json`：丢失记录原样显示；`.criteria` 读到 `（全文已丢失）` 单元格时 `--json` 加 `criteriaLost: true`。
- 不可逆：预演与回执各一行 `note: irreversible — if <归档名> is found later, put it back with git instead of reusing it; its frames would be orphans (W279)`；docs 写明。
- 新码不引入。验收：§B3 夹具 + kept-body 内 marker（保留并列出）+ close-note 指针（改写后再 `close --note` 得到不重复的 key）+ 改写后 reopen 两种情形。

### E4（A9 × A14 冲突）

整数 `N` 存在后缀兄弟行（如 `Na`）时，正文引用 `#N` 不归入 W271 第二类，也不进 `sync --expunged` 登记集合（它从未被作为整数号登记）；走第三类文案。A14 验收追加：`new --id 22a` 后正文引用 `#22`，`sync --expunged --dry-run` 不含 22。

### E5（小项）

- A3：先把 `unusedReviewLabel` 泛化为 `(baseName, usedLabels)`，narrow 与 append 共用。
- A4：用 mtime 计龄时同样下限 0。
- A6：审阅已确认 `--relabel` 对括注在粗体外的标签可命中，无需另修。
- A7：父目录不存在同样 exit 2。
- B3 文案里「附录里的 evidence/section」改为「原位」（见 E3 表）。

## F. 第三批（owner 2026-12-03 会话中同意：做 F1–F3，F4 能判断就做；F5 放 handoff）

同样走 spec 审阅 → plan → 逐项 TDD + 独立审阅 → 统一终审。

### F1 round17 计时基准在高负载下不稳

现状：`src/round17.test.ts` 三条 with-body 基准用于防住 O(n²) 回退。第 205 行一条断言墙钟 < 1000 ms；第 244 行一条断言 CPU < 1000 ms；第 275 行一条不断言时间，但五个 6,400–12,800 行的用例串行跑，高负载时超过 bun 默认 5 s 测试超时。机器 load 100–200 时每次全量都有 2–3 条失败，每个任务都要人判断「是不是偶发」，也可能掩盖真失败。
改为：
- 三条都改用本进程 CPU 时间（`process.cpuUsage`），不用墙钟。
- 阈值放宽到能区分线性与平方：单条 ≤ 3,000 ms CPU。12,800 行 O(n²) 约 1.6×10⁸ 次比较，远超该值；现状线性实现约 100–400 ms。
- 每条显式设测试超时 60 s。
- 保留 `console.log` 的基准输出。
验收：在 `yes > /dev/null` ×（CPU 核数）制造的高负载下连续跑 3 次 round17.test.ts，全部通过；人为把被测索引改成平方（临时补丁，不提交），测试失败。

### F2 第四十轮延后的小尾巴

- F2a `find`：命中落在已 expunge 号的归档帧里时，现在标成 `closed`。改为标 `expunged`（`--json` 的 `state`/`status` 字段同名取值，按现有字段名实现），文本输出同样。
- F2b manifest 某项与现状只差末尾空行时，同时打出 `(no changes)` 与「replaced」回执。改为：只差末尾空行视为无变化，只打 `(no changes)`；真正写入时回执不变。
- F2c 无变化的写入路径收到伪造或过期的 `S-I`（输入哈希不符）时 exit 0。改为与有变化时一致：输入哈希不符 → E132 exit 4；台账快照不符 → exit 4。即门禁先于「无变化」短路。
- F2d `new --id N` 因已外移帧（归档 evidence 帧中的表格）引用 N 而被拒时，文案补一条出路：`issuemd body FILE OWNER --from-archive --block … --dry-run`（把那一轮搬回）后再改表头或换号。拿不到 OWNER 时只给「换一个号」。

### F3 测试者报告里的零碎

- F3a #263：文本模式 `list --all` 在两张表之间加表头行 `## 索引（开放）` 与 `## 已关闭`（取台账里的真实小节名），`--json` 不变。
- F3b #193：单号 W250 文案在附录行号之外加表格行号：`… (closed row L<n>) …`。
- F3c #258：W278 缺归档提示里「edit its line 2」改为「edit its first two lines」，并写出两行应有的内容（`# <新台账名> 归档` 与 `ledger=<新台账名>`）。工具不读第 1 行，所以这是文案。

### F4 盖章不一致（判定：设计如此，只补文档）

`**结论：…。**` 不盖章、`**r78 补记（…）：…。**` 盖章，原因是 `结论`/`决定` 一类属于 `classifyLabel` 的 stop 家族（决策类块永远保留、不算轮次），而 `r78 补记` 是轮次类。这是第三十七、三十八轮定下的分类，不改代码。补文档：`writing.md` 追加一段说明：追加的首个标签若属于 stop 家族（结论、决定、根因、验收判据等），不盖章，也不享受 E2 的「带章即复核段」；其后接列表时可能被闸门拒绝，此时用 `--before 验收判据` 放到判据之前，或换一个轮次类标签。

### F5 给测试者的复测清单（不写代码）

handoff 收尾时一并产出，不进本 spec 的实现任务。

### G. §F 独立审阅折入（**§G 优先于 §F**）

审阅：4 blocker（F1、F2a、F2d、F3a）+ should-fix，全部按下列口径。

- **G1（F1）**：三条基准用本进程 CPU 时间（`process.cpuUsage`，含 GC/JIT 线程，可接受），单条 ≤ 3,000 ms；五用例那条另加规模比断言：`CPU(paired-*/12800) / CPU(paired-*/6400) < 3`（线性≈2，平方≈4；仅当 6400 那次 ≥ 50 ms 时断言，避免过小的分母）。每条用 bun 的第三参数设超时 `test(name, fn, 60_000)`。**变异测试为强制**：实现时临时把被测索引改成平方，记录变异版的 CPU 与比值，确认测试失败，写进报告与提交说明（补丁不提交）。
- **G2（F2a）**：`find` 的命中字段是 `table`（`src/ledger-search.ts` ~527）。命中 id 是纯数字且在 `expungedIds(ledger).ids` 中时 `table: "expunged"`，判定先于 open/closed；只放宽 `ledger-search.ts` 的 Hit 类型为 `TableKind | "expunged"`，不改共享的 `TableKind`。文本输出同列同值。`docs/spec.md`（find 节）与 `reading.md` 写明 `find` 的 `table` 可为 `expunged`（`list` 仍只有 open/closed）。
- **G3（F2b）**：manifest 无变化判断两边都 `trimBlank` 后比较（中间行仍逐字节）；测试：只差末尾空行 → 只有 `(no changes)`；中间改一个字 → 仍 `replaced`。同时核对 `targets.length === 0` 的两处提前返回不再打 replaced 回执。
- **G4（F2c）**：主 `commit` 路径已先门禁；漏洞只在不经 `commit` 的提前 `(no changes)` 返回（如 `close --note` 重复笔记 ~4576、以及审阅点名的 ~5005、~6262/~6308 等）。修法：在包装 `withInputSnapshot` 的公共出口，对 `code === 0 && !dryRun` 的结果补一次 `inputsRefusal()`（只在给了 `S-I` 时触发），不产生写入。每条已知提前返回路径各一个测试：伪造 `S-I` → exit 4（E132），文件字节不变。
- **G5（F2d）**：拒绝文案（`cli.ts` ~3519 `a table in archived evidence frame KEY cites it; pick another id`）在帧所属 id（帧 key）是**开放行**时改为：`…cites it; to put that round back first: issuemd body '<file>' <KEY> --from-archive --dry-run (then --if-unchanged S), then edit the table or pick another id`（文件名 shell 转义）；所属行已关闭或不存在时保持原文。默认取号路径的 note 不改。
- **G6（F3a）**：表头用台账真实小节名 `## 索引` 与 `## 已关闭`，只在 `list --all` 文本模式；某张表为空（当前会丢掉空段）则该段连同表头都不打印；`table === "stray"` 的行保持现位置、不加表头；非 `--all` 不变；`--json` 不变。更新 `src/round40-list-all.test.ts`（逐字节断言）与 `reading.md`。
- **G7（F3b）**：W250（`ledger-check.ts` ~420）在找得到对应关闭行时加 `(closed row L<n>)`；找不到则不加。更新 `src/prune-messages.test.ts` 的逐字断言与 spec/check-codes 里引用该文案处。
- **G8（F3c）**：只改 W278 缺归档提示（`archive-file.ts` ~456）为：`…edit its first two lines to \`# <new> 归档\` and \`<!-- issuemd:archive-file:v1 ledger=<new> -->\``（`<new>` 为台账文件名）；W277 改名场景（`archive-file.ts` ~389）保持「line 2」。同步 `docs/spec.md`、`check-codes.md`、`compaction.md` 与 `round39-docs-text.test.ts` 相关断言。
- **G9（F4）**：文档改述为：首个标签属 stop 家族时不盖章——stop 家族是骨架词（现象、根因、影响…）、判据族（验收判据…）、决策词（结论、建议、修法、优先级、档位、范围）与指针标签；`决定` 不在其中（会盖章）。盖章落在追加文本的第一个非 stop 标签上。放在 `writing.md` 现有「手写 `**结论**：` + 列表触发 W268」那段旁边。

## H. 第四批：测试者第八十一轮复测仍红项（2026-12-03 新数据）

依据：测试者 2026-12-03 在 `55bcbad` 上逐条复测（台账提交 `e1d5a96`），新立 #266（= 本轮 A1，已修）。只读分诊（新旧两个构建逐条复现）结论：仍红判据里大部分已由本轮修复、属 owner 既有裁定（判据需对齐）或测试者误判；真正剩下的是下面两项，另有三项可选小改。#251 的 E132 补 `expected/actual` 与 owner「维持第三十九轮裁定」冲突，不做，记入 handoff。

### H1 #237 判据 4：非「已修」项重开后再关闭会静默退回旧判据

现状：第三十九轮只对 `已修` 行在 reopen 时把表格判据提升为正文 `**验收判据**`（owner 已复核）。其他关闭状态（如 `延后`）用 `close --criteria` 改过判据后 reopen，正文保留旧 `**验收判据**`，另起一行 `**关闭时判据**：新判据`（`restoreArchivedBody`，cli.ts ~4816）；`check` 0/0；再 `close --criteria-from-body`（含 `--keep-body`）静默写回旧判据。
改为（不改「只对已修提升」的裁定）：
1. `check`：开放正文里有 `**关闭时判据**` 行，且其条目（按现有判据条目化规则，逐项去首尾空白）与 canonical `**验收判据**` 条目不同 → 报 **W264**（沿用码，advisory），文案：`L<n>: **关闭时判据** (the criteria #ID was last closed with) differs from **验收判据**; closing from the body would use 验收判据 — update 验收判据 (issuemd criteria FILE ID --criteria-file F) or close with reviewed --criteria TEXT`。条目相同则不报。
2. `close` 从正文取判据（默认与 `--criteria-from-body`，**含 `--keep-body`**，含多 id 批量）遇到上述不一致 → exit 2，点名该行与两种出路，字节不变。显式 `--criteria TEXT`、`--no-criteria` 不受影响。
验收：`延后` 行 → `close --criteria 'new-a；new-b'` → `reopen` → check 有该 W264；`close --criteria-from-body --keep-body --dry-run` exit 2；`criteria` 改正文后（或删掉该行）W264 消失、close 正常；`已修` 行的既有提升路径不受影响（现有测试不回归）；正文 `**关闭时判据**` 与 canonical 相同时无 W264。

### H2 #253 判据 2：逐动词预演回执测试

只补测试：`reopen`、`status`、`priority`、`criteria`、`narrow`、`prune`、`section`、`split`、`compact` 的 `--dry-run --json` 各断言 `dryRun: true` 且 `receipt` 以 `preview: ` 开头（无变化的除外）。

### H3 可选小改（让判据直接转绿，不改裁定）

- H3a #245：W282 只缺一个号时 `--json` 该条带 `id`（`missingIds` 照旧）。
- H3b #123：W206（判据重复）文案末尾加 `; read as one list of N items`，N 为合并读视图的条目数。

### I. §H 独立审阅折入（**§I 优先于 §H**）

审阅：3 blocker（均在 H1）+ should-fix，按下列口径。

- **I1（B2：不复用 W264）**：H1 用**新码 W285**（advisory，加入 `STRICT_EXEMPT_WARNINGS`，汇总归 `other` 组；与全局「不新增诊断码」约束的例外，理由：W264 的定义在 spec 中明文排除 `关闭时判据` 且以 `--keep-body` 为合法出口，同码异义会误导读者，并会让 `narrow`/`body --before` 的「不得新增 W264」守卫堵死正常收窄）。`narrow`/`--before` 的守卫键表不加 W285。close 的拒绝**单独判断**（不经 `criteriaRisks` 的拼装，不出现「use --keep-body」），默认、`--criteria-from-body`、`--keep-body`、多 id 批量都拒；`--criteria TEXT`、`--no-criteria` 放行。
- **I2（B1：比较口径）**：取块（`labelBlocksIn`，非围栏、粗体标签行起的整块，含其后列表）文本，两边都规整为条目数组再比较：`unescapeCell` 解码 → 去掉 hash 包裹（反引号及 `inlineCodeCommitHashes` 插入的空格，逆其规则）→ 按换行与 `；` 切分 → 去列表标记与 `N.`/`N)` 序号 → 折叠空白、trim → 丢空项。`**验收判据**` 用同一函数。规整后数组相同即视为相同。空的 `**关闭时判据**：` 不报。
- **I3（B3 + S2：多处与过期）**：比较取**最后一处** `**关闭时判据**`。同时修源头：`restoreArchivedBody` 在载荷已含 `**关闭时判据**` 时，就地替换最后一处的该行（单行形态）而不是再追加一行；载荷中该行是工具派生的历史行，就地更新不违背载荷逐字节（在 spec reopen 节写明这一例外）。文案不说「last closed with」。
- **I4（S1 文案与出路）**：W285 文案：`L<n>: **关闭时判据** differs from **验收判据**; closing from the body would use 验收判据 — update 验收判据 (issuemd criteria FILE ID --criteria-file F), drop the old line (issuemd body FILE ID --drop-block 关闭时判据), or close with reviewed --criteria TEXT`。close 拒绝文案点名同一行与同三条出路。
- **I5（验收补充）**：`已修` + reopen（判据含 hash、`；` 分隔、多行列表三种）→ check 0 个 W285；`延后` 路径 → W285；`criteria` 改成第三种文本仍报，`--drop-block 关闭时判据` 后消失；多 id close 拒绝；`--criteria TEXT`/`--no-criteria` 放行；连续两次「改判据-关闭-重开」后正文只有一处 `**关闭时判据**`。
- **I6（H2）**：只在有变化的夹具上断言（`compact` 无变化时只有 `noChanges:true`）；复用 `src/round39-preview-envelope.test.ts` 的夹具；`split` 用 en dash 区间 `7–20`。
- **I7（H3a）**：W282 单缺号时 `id: String(n)`；实现后全量测试确认 per-id 过滤（`warning.id === idText`）不误关联。
- **I8（H3b）**：N = `criteriaItemsFromOccurrences` 去重后的条目数，文案写 `; read as one list of N items`；保留现有前缀（cli.ts ~3930 的 `startsWith` 守卫依赖它）。

### J. 实现中的裁定

- **J1（E3 表 kept-body 行）**：`prune` 在归档缺失时必然拒绝（普通 prune 会丢 marker，`--to-archive` 要写归档），所以「prune or reopen first」是死路。改为只给 reopen：left 原因写 `inside kept body #ID (reopen it first: issuemd reopen FILE ID, rerun --archive-lost, then close ID --keep-body again if you still want it kept)`；剩余指针全在 kept body 时，`(no changes)` 结果末行给 `next: issuemd reopen FILE ID`；W278 缺归档提示与 `compaction.blocked` 在待处理指针全是 kept-body marker 时，以同一 reopen 建议代替 `--archive-lost` 那一句。
- **J2**：`expunge` 把该 id 的丢失记录行与其他附属物一起搬进目标文件。

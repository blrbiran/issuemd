# issuemd 交接文档

最近更新：2026-12-21（第十五轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第十三轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-21 第十五轮修完测试者 #441、#442 与分析时查出的 N6、N7。根因：第十四轮把附录写入的拦截收在提交处，但写入方在规划时读附录内容发现真问题（复核帧损坏、证据格式）会抢先拒绝，且有两处「恰好一个附录」漏改、展开的记录会落进遮挡块。收成：①**先结构后内容**：附录有歧义时内容拒绝让位给门的句子（`appendixContentRefusal`）；②**复核历史一条范围规则**（`closeNoteHistoryRefusal`：本号与无主问题，搬帧者再按提交门的保护区判位置）；③`sync --fix-hashes` 与提交门共用保护区（`damagedHistoryStart`），损坏历史只读、正文照修；④展开的已关闭记录落在遮挡之后，遮到附录末尾时如实报「读不出来」。main 已推送；全局 `issuemd` 已按 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#441、#442 本轮已修待复测；N6、N7 不在测试者台账里，建议补记或直接复测（会话最终回复里有可转发的意见）。#435、#436 测试者已复测为已修。#285 仍「延后」。
2. **审核本轮偏差**（见第十五轮一节 I1–I5）。第十四轮 H1–H4、第十三轮 G1–G4、第十二轮 F1–F4、第十一轮 E1–E5 仍待 owner 拍板；第十五轮会话里给过建议：全部保持（G2 接受、G3 已被 H3 取代），E1（中文台账的 adopt 报告与 list/show 说明句用英文）最主观，由 owner 定。
3. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，只能测试者跑；通过后才谈发版。
4. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（第十三至十五轮在「Duplicate sections」各补了几条）；发版后把 README「Install the published CLI」一节改成 0.2.0。
5. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 开账：`src/start-ledger.ts`（`startBlocker` 是「这里能不能开账」的唯一判定：目录形路径、父目录、保留名、已有伴档，在任何规划之前；缺失文件不论带不带 `--create` 都由 `absentLedger` 在虚拟空源上规划并置 `context.startsLedger.absent`（每次 load 重置）；不带 `--create` 的应用由 `cli-commit.ts` 的 `readOnlyRefusal`（三条提交路径共用的写前检查）调 `uncreatedRefusal` 拒绝；`--create` 在 `cli-preview.ts` 的 `APPLY_GATE_SWITCHES` 与 `preview-operation.ts` 的 `PRESENTATION` 里，`nextCommandFor` 按 `absent` 补回；`startedLedger` 只给成功时的 note 与 `creates: true`；空文件/缺失文件按 `starterLines(lang)` 由词表生成起始台账，`inputLanguage` 按标题/`--criteria`/`--status` 是否含中文选语言，`TEMPLATE.md` 只是英文起始台账的副本、测试保证逐字节相同），缺失台账的伴档按名定位（`archive-file.ts` 的 `archiveLocation` 对 ENOENT 返回同名伴档、`cli-shared.ts` 的 `archiveReadSet` 经真实父目录解析），`src/package-root.ts`（包根，`--version` 用），`src/io.ts` 的 `writeAtomically`（`ABSENT_STAT` 时 `wx` 占名再原子替换）；adopt 的状态词规则只在 `src/adopt.ts` 的 `readCell`（读格：词 + 是否丢信息）与 `resolveStatuses`（决定行 → 新词分类 → 最终状态/表 → 「原状态」备注与决定），改类提示 `reclassHint`（按模式渲染，`write/planners/adopt.ts` 只调用）；起始词表 `starterWord`、常见词表 `commonWordClass` 在 `src/statuses.ts`；首次转换按表头认 issue 表的唯一判定是 `issueTableHeadings`（在源文件上算一次，后续步骤都用它的 `reads`）。
- 错表行的移动命令：`src/ledger-check.ts` 的 `misplacedRowMove`（E112 的 `next`：多号/区间先 split、合并状态带 `#N`、单号 close 时按 `bodyCriteria`——与 W261 同一判定——决定是否 `--no-criteria`、reopen）；`next` 由 `cli-format.ts` 的 `diagnosticText` 统一渲染，`--json` 读字段有 `next`，`diagnostic-key.ts` 不看它；`split` 的 `tolerate` 放过本行 id 的 E102/E112。adopt 改类提示 `reclassHint` 写入后只指向 `check`。无摘要列的 issue 表：`pipeBlocks` 的 `summaryless`（只在「有摘要列就会被读」的标题下收集），成功时出 `titleless-table` 决定，无行时与「没被读的表」两个原因一并报。
- 散文引用：`src/ledger-search.ts` 的 `missingProseReferences`（「未登记引用」唯一判定，W271 与 `sync --expunged` 共用；含 expunged 跳过与 #320 子部分规则）、`suffixedFamilies`（「这一族有后缀编号」，`registeredRemovedIds` 也读它）；保留号是另一件事，走 `reservedProseReferences`（`new`/`drop`）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 台账词表（第十轮）：`src/vocabulary.ts` 是格式词与生成文字的唯一拼写处（`ZH_VOCABULARY`/`EN_VOCABULARY`；`ledgerVocabulary(lines)` 按 WeakMap 缓存；`declareLanguage` 给合成片段；`bothSpellings`/`anySpelling`/`spellingsOf` 给读取；`display` 给 list/show 文字）。H2 角色在 `src/ledger.ts` 的 `withRoles`（英文台账缺英文小节时回退中文小节），代码比角色不比字面。W293 在 `ledger-check.ts` 的 `checkSpelling`，改结构拼写在 `src/respell.ts`，adopt 输出语言在 `adopt.ts` 的 `outputLanguage`。`tests/tools/vocabulary-literals.test.ts` 冻结其余源文件 CJK 字面量个数（只降不升，新中文词进词表）。伴档最小化：`close-workflow.ts`（`generatedSkeleton`、`cellStandsAlone`）、`reopen-workflow.ts`（`restoreArchivedBody`/`promoteTableCriteria`；`fixed` = 已修或 open 类错表行，#424）、`archive-index-config.ts` 的 `archiveIndexMinBytes`（测试接缝 `ISSUEMD_ARCHIVE_INDEX_MIN_BYTES`，测试用 `kit.ts` 的 `indexSmallArchives()`）；`ISSUEMD_TEST_CLOSED_RECORDS=off` 同时关掉本轮的最小化（冻结基线比对测试依赖它）。测试夹具：`kit.ts` 的 `zhStarter`（中文起始台账）、`starter1214`（12-14 起的英文状态 + 中文结构）。
- 台账语言（第十一轮）：规格 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`（§12 规格审阅、§13 代码审阅），`docs/spec.md` §3.6。`ledger.ts` 的 `sectionName`（消息里称呼小节的唯一入口）与 `withRoles`（`vocabulary.ts` 的 `sectionRoleOf`，两种拼写一张表）；`statuses.ts` 的 `closedCellIsCriteria`；`start-ledger.ts` 的 `inputLanguage(items)`；`foreign-spellings.ts`（W293 与 adopt 共用）；`vocabulary.ts` 的 `LEXICON`（只读同义词）、`display()`（list/show 英文叙述，只有列名/关闭复核记录随台账）。门禁 `tests/tools/vocabulary-literals.test.ts`：TypeScript AST 计数，含汉字的字符串字面量只在词表、`cli-help.ts` 与两个中文散文解析器（`compaction.ts`、`ledger-search.ts`）里且精确计数；含汉字的正则字面量按文件精确计数——新增中文词必须进词表，新增中文正则必须在这里改白名单。adopt 的报告比对：基线构建比较里 `write-executor.test.ts` 的 `maskAdoptReports` 遮掉报告（黄金钉住报告本身）。
- 词从台账来、一个角色一个小节（第十二轮）：规格 `docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`（§6 规格审阅修订、§7 代码审阅修订），`docs/spec.md` §3.7。生成函数的词表必填：`archive-file.ts` 的 `serializeArchiveFrame(frame, words)`，只做校验用 `assertArchiveFrame`，`prepareArchiveForPublish(path, words, …)` 返回带 `vocabulary` 的新对象；读路径的 `PreparedArchive` 不带词表，模拟追加的 `archiveAfterAppend`/`framesAfterAppend`/`reuseAfter` 显式收词表。`vocabulary.ts` 有 `LEGACY_LANG`（未声明即中文的唯一定义）、`MARKED_LANG`、`PARSE_FRAME`（解析用固定框架：`criteriaHead`、`skeleton`、`lang`）、`criteriaVocabulary(label)`、`sectionHeading(words, role)`；词表字段 `sectionTitles` 只用来写新标题，消息一律 `sectionName`。测试侧的中文默认值在 `tests/zh.ts`（旧签名包装，测试可以引用 `ZH_VOCABULARY`）。门禁 `tests/tools/vocabulary-literals.test.ts` 多两条：src 里点名单一语言词表为零；`sectionTitles` 按文件精确计数（adopt 6、foreign-spellings 2、ledger 7）。重复小节：`src/merge-sections.ts` 的 `mergeDuplicateSections`（`origin`/`kept`）；`adopt.ts` 的 `mergedInput`/`userLine`（报告里的 `source L` 都经它）；`AdoptResult.source` 是 planner 的不变量基准；`ledger.ts` 的 `duplicateAppendixProblem`/`MERGE_SECTIONS_NEXT`（所有重复附录拒写与 W266/E112 的 `next`）；`diagnostic-classes.ts` 的 `strictFailures`（`check --strict` 与 adopt 报告共用）。
- 遮住的重复小节与附录写入门（第十三轮）：规格 `docs/superpowers/specs/2026-12-20-hidden-duplicates-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.8。`ledger.ts`：`unfenced`（原 `visible`，结构可见）、`contentHidden`（内容遮挡，全仓唯一写法）、`isAutoMarker`、`renderHiddenStructure`（按 sections+masks 缓存，`by` = 标题行 → 遮挡块）、`unhideStep`（解除遮挡的唯一说法，`named=false` 给 W262/W292 的短句）、`duplicateSectionsNext`（E112/W266 的 `next`）、`writableAppendix`/`requireWritableAppendix`/`AppendixRefusal`（附录写入门；`hiddenAppendixHeadings` 按 lines 缓存）。`write/policy.ts` 的 `planRefusingAppendix`（执行器调用 planner 时接住 `AppendixRefusal`）。`closed-record.ts` 的 `insertAtAppendixTop` 收目标附录参数：`expandRecords` 是内存展开（读路径也用），故意取第一个附录、不过门。回归 `tests/cli/hidden-duplicates.test.ts`。
- 附录有歧义时读照常认、写只拦一处、原因只说一次（第十四轮）：规格 `docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.9。`ledger.ts` 的 `appendixWriteRefusal`（提交时守卫：source 无歧义时只查两个缓存；否则按 `source.finalNewline` 解析候选，比较全部结构附录行；原地改真实正文块标题放行）与 `namedHiddenHeadings`（W262/W292 点名的结构标题，E120 时为空，`checkAppendix` 共用）；`write/marker-provenance.ts` 的 `appendixWriteGuard`；`cli-result.ts` 的 `appendixRefusal`（附录拒绝 exit 3 的唯一写法）；`close-notes.ts` 的 `closeNoteProblemText`（写入方被复核历史挡住时的唯一说法）与 `wholeFrameHidden`。「恰好一个附录」的判断只剩写入落点（`appendixIntroEnd`、`reclaimEmptyAutoAppendix`、move-evidence 写后复核、W284）与门本身。回归 `tests/cli/appendix-ambiguity.test.ts`。
- 先结构后内容（第十五轮）：规格 `docs/superpowers/specs/2026-12-21-appendix-content-refusals-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.10。`ledger.ts` 的 `appendixContentRefusal`（内容拒绝让位给门，调用方只有复核历史与 expunge 证据）、`AMBIGUOUS_APPENDIX_SEE`（短引用：`--fix-hashes` 跳过理由与 `mergeBlocker`）、`registerLedgerView`（展开视图 → 文件，`writableAppendix` 据此报文件行号）；`close-notes.ts` 的 `closeNoteHistoryRefusal`（六个调用点的唯一范围规则，`moves` 时按位置判）与 `damagedHistoryStart`（提交门 `closeNotesPreserved` 与 `--fix-hashes` 共用的保护区起点）；`closed-record.ts` 的 `recordLanding`（展开落点避开遮挡，遮到附录末尾抛 `AppendixRefusal`）；`commands/read.ts` 的 `Unreadable`（`archive` 区分 W278 与附录被遮住）。回归仍在 `tests/cli/appendix-ambiguity.test.ts`（第十五轮一节含写入方矩阵：4 种歧义 × 完好/损坏）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 附录有歧义时先说结构，再说内容（2026-12-21 第十五轮，最新）

- **接手入口。** 分支 `fix/round15-appendix-content` 已快进合入 `main`，按本轮授权推送（分支已删）。提交依次：`fix(archive)`（阶段 A，#442、N6，含回归测试）、`docs(spec)`（规格与规格审阅修订、计划）、`fix(archive)`（阶段 B，#441、N7）、`docs:`（spec §3.10、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`test(golden)`（重录 3 例）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #435、#436 为已修；未决 #441（P3：附录有歧义、同时有真实损坏帧时，四个写入方先报 W273，`sync --fix-hashes` 被挡）、#442（P3：第十四轮规格要求删的两处「恰好一个附录」判断漏改：expunge 报证据损坏，`sync --appendix-strays` 以 `ambiguous-appendix` 跳过），均属实。分析时另查出 N6（附录标题被 `<pre>`/注释包住时，`show` 把伴档里完好的正文显示成「(closed, no body kept)」：展开的记录指针落进了遮挡块）、N7（expunge 会被别号的损坏帧挡住，其它写入方只看本号）。审阅又查出几处同类：搬帧时落在别号损坏之后报含糊的「conservation check failed」、`close-workflow.ts` 另有一句 W273、展开视图上的 W266 行号与 check 不一致、`show` 的 W278 标签与「从 git 恢复」建议用错了地方。
- **设计要点（owner 要求「从头设计会怎样」）。** 第十四轮把附录写入的拦截收在提交处，前提是写入方要么规划成功、要么失败理由与附录无关；本轮的问题都是这个前提被打破。①**先结构后内容**（`ledger.ts` 的 `appendixContentRefusal`，一处）：附录有歧义时，读附录内容得出的写入拒绝（复核历史损坏、证据证明不了自己）让位给门的句子——门的下一步多半能自动完成（adopt），合并还会挪动内容拒绝要点名的行号。②**复核历史的范围只有一条规则**（`close-notes.ts` 的 `closeNoteHistoryRefusal`，六个调用点）：本号与无主的问题；搬/删帧的写入方再按位置判，与提交门同一条位置规则（`damagedHistoryStart`）。③**`--fix-hashes` 与门共用保护区**：损坏历史只读，之前的正文照修。④**读不出来就说读不出来**：展开的记录落在遮挡之后（`closed-record.ts` 的 `recordLanding`），遮挡延到附录末尾时按「读不出来」报。⑤展开视图登记来源文件（`registerLedgerView`），`writableAppendix` 在视图上被问时报文件行号。不做：把已关闭记录做成解析模型的一等数据（大重构，只换边角情况）；写入方各自声明会不会碰附录（取决于数据）。
- **需要 owner 审核的偏差（已按推荐执行）。** I1：附录有歧义时，W273/证据损坏一律等合并或解除遮挡后才报（先结构后内容）。I2：`sync --fix-hashes` 遇附录里的损坏帧不再拒绝：从保护区起点（损坏前最近的完好边界）到文件末尾逐个跳过（理由 `close note history is damaged (W273 at Lx)`），之前的照常修；损坏在所有附录之外时仍拒绝。黄金 2 例 exit 3 → 0。I3：搬帧的写入方按「范围内的帧」判位置，不区分这次搬哪几条：例如 `--keep-latest 1` 留下的那条落在别号损坏之后，整条也拒绝（说法是那条损坏的 W273，不再是 conservation check failed）。I4：`show` 遇读不出来的已关闭记录，正文处改为「(closed; its closed record cannot be read; see the warning on stderr)」，伴档缺失的老情况同样（原来误显示「no body kept」）；测试者台账没有伴档，对已关闭项跑 `show` 会看到这一新占位。附录被遮住导致读不出来时警告不标 W278、不建议恢复伴档。I5：`sync --appendix-strays --json` 的跳过理由去掉 `ambiguous-appendix`（重复附录时 exit 3，与遮住的附录一致）。
- **验证。** typecheck；全量 **3,890 过 / 5 跳过 / 0 失败**；win32 模拟 **3,135 / 750 / 0**；黄金 **9,346/9,346**（对 main 审计重录 3 例 × 2 平台：`--fix-hashes` 2 例 exit 3→0；`expunge 5` 1 例仍 exit 3、原因改为无主损坏；cases/inputs 逐字节不变；代码审阅修复前后两次审计逐字相同）；增长门禁 4 项 PASS（对 main 构建同机对照，close-dry 17,600 项约 4.5 s，本机此刻偏慢、基线同样）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（1 阻断 4 重要 3 次要，全部处理，规格 §5）；代码独立审阅（0 阻断 3 重要 3 次要：重要全修并补「修复前失败」的测试，次要修 2 条、接受 1 条，规格 §6）。
- **踩到的坑。** ①附录里任何托管块的 `<!-- … -->` 都会在第一个 `-->` 处关掉一个未闭合的注释：「注释遮到文件末尾」在真实台账里几乎不可能，能遮到末尾的是没闭合的 `<pre>`（CommonMark 第 1 类）。②`closed-record.ts` 的 `parse` 是 `parseLedger(lines.join("\n"))`，会丢掉文件末尾的空行，掩码按解析后的行索引：凡是拿掩码判断的地方都用 `ledger.lines`，不要用调用方的 `lines`（代码审阅重要 1）。③默认 close 的复核备注进伴档里的记录，附录里没有内联帧：要测内联备注，用 `close --keep-body` 之后再 `--note`（`base()` 的 #2）。④提交门 `closeNotesPreserved` 对 expunge 有自己的「被删号」过滤，规划器放宽范围时门也要同步（含 `reservedIds`）。⑤矩阵里 `close 1 --keep-body` 遇 `<div>` 会放行：遮挡块开在 #1 正文末尾，被关闭一起带走（第十三轮坑⑤）。⑥`section --retire` 要求伴档已存在：`base()` 没有伴档。⑦worktree 里的 `node_modules` 软链要先单独删（不带结尾斜杠）再 `git worktree remove`。
- **推送后 CI。** run 50653108384 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十五轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#441、#442 已修待复测；N6、N7 建议补记。

## 附录有歧义时：读照常认，写只拦一处，原因只说一次（2026-12-20 第十四轮，上一轮）

- **接手入口。** 分支 `fix/round14-appendix-recognition` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`fix(body)`（阶段 C，#435）、`docs(spec)`（规格与审阅修订、计划）、`fix(archive)`（阶段 A + 守卫 + B，#436 与 N2–N5，含黄金重录）、`docs:`（spec §3.9、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #432–#434 为已修；未决 #435（P3：`body --move-evidence` 附录拒绝 exit 2）、#436（P3：备注外移遇重复/遮住附录报 W273），均属实。分析时另查出同根的 N2（`check` 在 W266 外把完好复核帧报 W273、`show` 说 incomplete）、N3（`close --note`、`sync --fix-hashes` 被 W273 挡）、N4（重复附录下退休槽报 W278「recover the matching ledger and archive」、伴档帧报无主 W279「put a pointer back」、附录 H3 下章节指针报「放错位置」、`read --archived`/`section --retire` 说找不到标题）、N5（重复附录 + 复核帧时 `rename` 已关闭项被备注保护拒绝，指引让人改完好的帧）。
- **设计要点（owner 要求「从头设计会怎样」）。** 根因：「附录不是恰好一个」被约 12 处各自解读，读取侧有的认、有的不认，写入侧靠「不认 → 判损坏」顺带拦截，理由与下一步都错。三条规则：读照常认（规则 A）、写在提交处只拦一处（规则 C，单点执行，写入方不必记得问门）、原因在根上只报一次（规则 B）。比「在清单里标记被挡住」更好：去掉一个特例而不是加一种状态，读取口径与正文块一致。
- **需要 owner 审核的偏差（已按推荐执行）。** H1：附录有歧义时，任何改附录行的写入都拒绝（严格口径，单点执行）；原地改正文块标题（rename，dogfood #23 的决定）与写入自己解除歧义（第十三轮）除外。代价：`compact --closed-records` 由逐条以 W273 跳过、exit 0 改为整条 exit 3；`section --retire`/`--to-archive`、`sync --appendix-strays`、expunge 等改为同一句话 exit 3。H2：`sync --fix-hashes` 跳过有歧义附录里的行（短理由 `ambiguous appendix (see W266/W262 in 'issuemd check')`），正文照常修。H3：reopen 收紧第十三轮 G3：仅可见重复时，#N 在附录里有归档、指针、判据记录或复核帧都被拒（G3 只列前两种）。H4：写入方被复核历史挡住时统一句子 `W273 at Lx (#N): close note history is damaged (<原因>); repair it first (see 'issuemd check')`（原来六处各写一句；expunge 原来最多列 3 个行号，现只点第一个）。不做：W250 每条照旧带门的句子（规格 §5 次要 7）。
- **验证。** typecheck；全量 **3,857 过 / 5 跳过 / 0 失败**；win32 模拟 **3,118 / 734 / 0**；黄金 **9,346/9,346**（重录 10 例 ×2 平台，对 main 审计，cases/inputs 逐字节不变：`body --move-evidence` exit 2→3 共 3 例；W273 统一措辞 7 例：`close --note` 4、`sync --fix-hashes` 2、expunge 1。审计中途发现 round20 三例钉住「重复附录时 rename 同步所有正文块标题」，据此给守卫加了「原地改标题」例外，三例恢复原样）；增长门禁 4 项 PASS（与 main 同机对照）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（0 阻断 5 重要 6 次要：重要 4 条采纳、1 条不采纳并写明理由，规格 §5）；代码独立审阅（1 阻断 2 重要 5 次要：阻断与重要全修，次要修 2 条、接受 3 条，规格 §6）。
- **踩到的坑。** ①比较两份台账的行时，候选要按 `source.finalNewline` 补回结尾换行再解析（与 `structuralView` 同一做法），否则以多余空行结尾的文件里，最后一节会少一行（代码审阅阻断 1）。②关闭复核帧自己的 `~~~` 载荷在 `masks.fenced` 里为真：判断「整帧被遮住」只能看标题行是否在围栏里，不能要求整帧都不在围栏里。③W292 只在没有 E120 时由 check 发出，W262 在 E120 时也不发（解析提前返回）：凡是「这个原因已由 W262/W292 报了」的抑制，都要在 E120 时失效。④探针测试文件放在 `tests/` 下会被 layering 门禁（测试命名规则）抓到，用完立即删。⑤win32 模拟下外移类命令先报「不支持写伴档」：只在 `archiveWrites` 时断言它们的附录拒绝。⑥本机 Python 3.9 遇长中文行仍会误报编码错误：改中文文档用 Edit 工具或 Node 脚本。
- **推送后 CI。** run 50631112363 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十四轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#435、#436 已修待复测；N2–N5 建议补记。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

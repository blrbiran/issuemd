# issuemd 交接文档

最近更新：2026-12-21（第二十轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> gh run list --workflow ci.yml --event schedule --limit 3  # nightly 也要看（第十七轮前红了三晚没人发现）
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第十三轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线版本 `0.2.0`（npm 仍 0.1.0）。第二十轮的规格与实施计划： [内容归属规格](../superpowers/specs/2026-12-21-ledger-content-authority-design.md) · [实施计划](../superpowers/plans/2026-12-21-ledger-content-authority.md)。

- 第十九轮 #455 的已审侧枝以新提交接入本轮分支，没有重写远端侧枝。
- 第二十轮交付：注释闭合行与独立缩进代码、散文和 hash、隐藏表格、限额、指南与状态标记；正文归属、列表空判据、文件输入提示和标签口径。**已快进合入本地 `main`。** 用户当轮授权推送，但自动模式拦截 `git push origin main`，没有重试或绕行；本轮远端 CI 尚未触发。
- 真正未闭合／旧表格保号是独立恢复规则。`high-water`、`expunged`、`skipped` 暂维持旧行为：尚不能安全区分历史声明与隐藏示例。

## 等人的事（当前）

0. **本轮 push 被自动模式拦截**。在本仓库 `main` 上现查 `git status --short --branch` 与 `git rev-list --left-right --count origin/main...main`；用户可手动 `git push origin main`。有推送后逐项核对 Linux、原生 Windows、Node 22、nightly/release 条件；当前远端成功运行是上轮，不替代本轮验证。不要改权限、重试或改工具绕过。
1. **测试者**：只在有原伴档及导出的完整副本上复测并更新台账。本地反馈文件只有台账，没有配套关闭档案和导出；#445 已是「决定不改」，#446 已是「不是缺陷」，#447 已外移。N8–N12、#319 的建议仍由测试者自行取舍。
2. **测试者**：在完整副本上跑 `issuemd compact FILE --closed-records --dry-run`。通过才谈 npm 0.2.0；第二阶段退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274 继续等真实迁移。
3. **准备后续一轮**：#468 的编号标记先拆为「旧兼容保留事实」与「可改写的独立记录」。对照 `ledger.ts` 的 `allocatedMax`/`idMarkerRecords`、`issue.ts` 的 `writeHighWaterMark` 和显式回填、`expunge-to.ts` 的 `inventoryExpungeTo`/`exposeNewRetirement`。验证旧、新取号下界、精确退休号、显式回填和路线不降低保全。必须有缺档及孤立旧 marker 的判据；暂不让解析规则调整释放编号。L1 仍维持旧保号读法。
4. 不追完整的列表/引用容器、极少见的 Markdown 容器优先级。#452（重复关闭判据的文本显示）、#466（显式 `--open`）、#470（批量预算回执）排在安全修复之后。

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
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/markdown-blocks.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落），`src/ledger.ts` 的 `renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 台账词表（第十轮）：`src/vocabulary.ts` 是格式词与生成文字的唯一拼写处（`ZH_VOCABULARY`/`EN_VOCABULARY`；`ledgerVocabulary(lines)` 按 WeakMap 缓存；`declareLanguage` 给合成片段；`bothSpellings`/`anySpelling`/`spellingsOf` 给读取；`display` 给 list/show 文字）。H2 角色在 `src/ledger.ts` 的 `withRoles`（英文台账缺英文小节时回退中文小节），代码比角色不比字面。W293 在 `ledger-check.ts` 的 `checkSpelling`，改结构拼写在 `src/respell.ts`，adopt 输出语言在 `adopt.ts` 的 `outputLanguage`。`tests/tools/vocabulary-literals.test.ts` 冻结其余源文件 CJK 字面量个数（只降不升，新中文词进词表）。伴档最小化：`close-workflow.ts`（`generatedSkeleton`、`cellStandsAlone`）、`reopen-workflow.ts`（`restoreArchivedBody`/`promoteTableCriteria`；`fixed` = 已修或 open 类错表行，#424）、`archive-index-config.ts` 的 `archiveIndexMinBytes`（测试接缝 `ISSUEMD_ARCHIVE_INDEX_MIN_BYTES`，测试用 `kit.ts` 的 `indexSmallArchives()`）；`ISSUEMD_TEST_CLOSED_RECORDS=off` 同时关掉本轮的最小化（冻结基线比对测试依赖它）。测试夹具：`kit.ts` 的 `zhStarter`（中文起始台账）、`starter1214`（12-14 起的英文状态 + 中文结构）。
- 台账语言（第十一轮）：规格 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`（§12 规格审阅、§13 代码审阅），`docs/spec.md` §3.6。`ledger.ts` 的 `sectionName`（消息里称呼小节的唯一入口）与 `withRoles`（`vocabulary.ts` 的 `sectionRoleOf`，两种拼写一张表）；`statuses.ts` 的 `closedCellIsCriteria`；`start-ledger.ts` 的 `inputLanguage(items)`；`foreign-spellings.ts`（W293 与 adopt 共用）；`vocabulary.ts` 的 `LEXICON`（只读同义词）、`display()`（list/show 英文叙述，只有列名/关闭复核记录随台账）。门禁 `tests/tools/vocabulary-literals.test.ts`：TypeScript AST 计数，含汉字的字符串字面量只在词表、`cli-help.ts` 与两个中文散文解析器（`compaction.ts`、`ledger-search.ts`）里且精确计数；含汉字的正则字面量按文件精确计数——新增中文词必须进词表，新增中文正则必须在这里改白名单。adopt 的报告比对：基线构建比较里 `write-executor.test.ts` 的 `maskAdoptReports` 遮掉报告（黄金钉住报告本身）。
- 词从台账来、一个角色一个小节（第十二轮）：规格 `docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`（§6 规格审阅修订、§7 代码审阅修订），`docs/spec.md` §3.7。生成函数的词表必填：`archive-file.ts` 的 `serializeArchiveFrame(frame, words)`，只做校验用 `assertArchiveFrame`，`prepareArchiveForPublish(path, words, …)` 返回带 `vocabulary` 的新对象；读路径的 `PreparedArchive` 不带词表，模拟追加的 `archiveAfterAppend`/`framesAfterAppend`/`reuseAfter` 显式收词表。`vocabulary.ts` 有 `LEGACY_LANG`（未声明即中文的唯一定义）、`MARKED_LANG`、`PARSE_FRAME`（解析用固定框架：`criteriaHead`、`skeleton`、`lang`）、`criteriaVocabulary(label)`、`sectionHeading(words, role)`；词表字段 `sectionTitles` 只用来写新标题，消息一律 `sectionName`。测试侧的中文默认值在 `tests/zh.ts`（旧签名包装，测试可以引用 `ZH_VOCABULARY`）。门禁 `tests/tools/vocabulary-literals.test.ts` 多两条：src 里点名单一语言词表为零；`sectionTitles` 按文件精确计数（adopt 6、foreign-spellings 2、ledger 7）。重复小节：`src/merge-sections.ts` 的 `mergeDuplicateSections`（`origin`/`kept`）；`adopt.ts` 的 `mergedInput`/`userLine`（报告里的 `source L` 都经它）；`AdoptResult.source` 是 planner 的不变量基准；`ledger.ts` 的 `duplicateAppendixProblem`/`MERGE_SECTIONS_NEXT`（所有重复附录拒写与 W266/E112 的 `next`）；`diagnostic-classes.ts` 的 `strictFailures`（`check --strict` 与 adopt 报告共用）。
- 遮住的重复小节与附录写入门（第十三轮）：规格 `docs/superpowers/specs/2026-12-20-hidden-duplicates-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.8。`ledger.ts`：`unfenced`（原 `visible`，结构可见）、`contentHidden`（内容遮挡，全仓唯一写法）、`isAutoMarker`、`renderHiddenStructure`（按 sections+masks 缓存，`by` = 标题行 → 遮挡块）、`unhideStep`（解除遮挡的唯一说法，`named=false` 给 W262/W292 的短句）、`duplicateSectionsNext`（E112/W266 的 `next`）、`writableAppendix`/`requireWritableAppendix`/`AppendixRefusal`（附录写入门；`hiddenAppendixHeadings` 按 lines 缓存）。`write/policy.ts` 的 `planRefusingAppendix`（执行器调用 planner 时接住 `AppendixRefusal`）。`closed-record.ts` 的 `insertAtAppendixTop` 收目标附录参数：`expandRecords` 是内存展开（读路径也用），故意取第一个附录、不过门。回归 `tests/cli/hidden-duplicates.test.ts`。
- 附录有歧义时读照常认、写只拦一处、原因只说一次（第十四轮）：规格 `docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.9。`ledger.ts` 的 `appendixWriteRefusal`（提交时守卫：source 无歧义时只查两个缓存；否则按 `source.finalNewline` 解析候选，比较全部结构附录行；原地改真实正文块标题放行）与 `namedHiddenHeadings`（W262/W292 点名的结构标题，E120 时为空，`checkAppendix` 共用）；`write/marker-provenance.ts` 的 `appendixWriteGuard`；`cli-result.ts` 的 `appendixRefusal`（附录拒绝 exit 3 的唯一写法）；`close-notes.ts` 的 `closeNoteProblemText`（写入方被复核历史挡住时的唯一说法）与 `wholeFrameHidden`。「恰好一个附录」的判断只剩写入落点（`appendixIntroEnd`、`reclaimEmptyAutoAppendix`、move-evidence 写后复核、W284）与门本身。回归 `tests/cli/appendix-ambiguity.test.ts`。
- 先结构后内容（第十五轮）：规格 `docs/superpowers/specs/2026-12-21-appendix-content-refusals-design.md`（§5 规格审阅、§6 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.10。`ledger.ts` 的 `appendixContentRefusal`（内容拒绝让位给门，调用方只有复核历史与 expunge 证据）、`AMBIGUOUS_APPENDIX_SEE`（短引用：`--fix-hashes` 跳过理由与 `mergeBlocker`）、`registerLedgerView`（展开视图 → 文件，`writableAppendix` 据此报文件行号）；`close-notes.ts` 的 `closeNoteHistoryRefusal`（六个调用点的唯一范围规则，`moves` 时按位置判）与 `damagedHistoryStart`（提交门 `closeNotesPreserved` 与 `--fix-hashes` 共用的保护区起点）；`closed-record.ts` 的 `recordLanding`（展开落点避开遮挡，遮到附录末尾抛 `AppendixRefusal`）；`commands/read.ts` 的 `Unreadable`（`archive` 区分 W278 与附录被遮住）。回归仍在 `tests/cli/appendix-ambiguity.test.ts`（第十五轮一节含写入方矩阵：4 种歧义 × 完好/损坏）。
- 损坏历史的保护区（第十六轮）：规格 `docs/superpowers/specs/2026-12-21-damaged-region-design.md`（§6 规格审阅、§7 代码审阅，以 §6 为准），计划同名在 `plans/`；`docs/spec.md` §3.11。`close-notes.ts` 的 `damagedHistoryStart`（起点 = 最后一个完好边界之后的第一个非空行；末端证明不了的旧式归档 `uncertainEnds` 不当边界）、`closeNoteHistoryRefusal`（只剩本号/无主，三参数）、`closeNoteProblemName`（W273/W262/W292 与行号，回执与 `--fix-hashes` 用）；`close-note-protection.ts` 的 `damagedRegionChange`（返回划界问题；区随划界问题按「同号同消息同行文字」平移；区内逐字节 + 掩码 + 区前后空行）、`closeNoteHistoryKept`（并集、问题多重集合、`reservedIds` 集合）、`closeNotesPreserved`（二者之和，只剩 adopt 用）、`damagedRegionText`/`untouchedDamageNotes`/`introducedProblems`；`cli-commit.ts` 门：先 `damagedRegionChange(diskSource, writtenParsed)`，再在 `judged` 视图上 `closeNoteHistoryKept`；唯一的写入方自查在 `write/planners/closed-records.ts`（逐号跳过）。回归在 `tests/cli/appendix-ambiguity.test.ts` 第十六轮与「Code review of round 16」两节。
- 第十九轮：规格 `docs/superpowers/specs/2026-12-21-blocks-in-containers-design.md`（§4 规格审阅与范围修订为准、§5 代码审阅），计划 `docs/superpowers/plans/2026-12-21-blocks-in-containers.md`。
  - 围栏：`scan.ts` 的 `fenceOpener(line, at)`、`closesFence(line, at, fence)`、`FenceTracker`（`scanFences` 与 `walkBody` 共用）、`openTopLevelFence`/`closesTopLevelFence`。
  - 注释结束：`commentEnd`（`-->` 从开头偏移 +2 找，`--!>` 从 +4 找），`commentCloseAt`（接续关闭，也是所有「本行有没有结束符」的预过滤）。
  - 第 2 类块：`commentBlockEnd(line)`，行首注释的块到含 `-->` 的行。`--!>` 结束了注释而块仍开着时，两处遍历把余下部分当原始 HTML 块，开头记在结束行，W292 的块名是 `<!--`。
  - 侧枝新增 `htmlBlockAt`（`inlineCodeSpanEnds` 的词法块状态）。
- 第十八轮：规格 `docs/superpowers/specs/2026-12-21-comment-lexer-design.md`（§5 规格审阅修订为准、§6 代码审阅），计划 `docs/superpowers/plans/2026-12-21-comment-lexer.md`。
  - 注释在哪开、在哪关只看 `scan.ts`：`commentEnd(text, open)`（`-->` 从开头偏移 +2 找）、`scanComments(text, openAtStart, skip?, visit?)`（零分配；返回 -1、`CONTINUED_OPEN` 或行末仍开着的 `<!--`；`skip(at, from)` 按位置递增、每个候选只问一次）、`openerSkip(line, crossLine?)`（转义 + 同行代码按 `from` 之后算 + 跨行代码）、`withoutComments`（跨行剥已闭合注释，未闭合的保留）、`blankComments`（按行抹成空格）。
  - 「这一行从注释里开始」的判据是 `comments[i] && !commentOpeners.has(i)`：重开行不是 opener 行。
  - 回归测试在 `tests/check/comment-lexer.test.ts`。
- 第十七轮：规格 `docs/superpowers/specs/2026-12-21-round17-nightly-and-comment-blocks-design.md`（§4 规格审阅、§5 已知的语料盲点、§6 代码审阅；改动小，计划并入规格，没有单独的 plan 文件）。`scan.ts` 的 `startsCommentBlock`：行首注释 = 第 2 类 HTML 块，两处遍历共用；`walkBody` 用 `commentBlock` 记住这一位，`markdownBlockMasks` 用 `state.block`。规则写在 spec.md W292 一行末尾。测试退役工具已删，要恢复就从删除提交（`chore(golden): remove the test-retirement pipeline`）的父提交取回；`golden.mjs` 全部子命令、`scripts/retirements.json`、`retirement-probe.mjs` 都保留。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 内容归属与读写契约（2026-12-21 第二十轮，最新）

- **入口。** 本轮分支 `fix/round20-ledger-boundaries`。现查 `git log --oneline -15`、`git status --short --branch`、`git rev-list --left-right --count origin/main...main`、`issuemd --version`。第十九轮侧枝保留远端原样，不需要合并两次。
- **规格审阅。** 独立评审 4 项高、1 项中；规格 §6 记录分开写权限与旧保号、成套迁移、源区间授权及无声明/坏声明区别。
- **定位。** `src/markdown-blocks.ts` 算原文占位、`ownsMetadataLine`、`visiblePipeLine`；`src/scan.ts` 区分第 2 类结束行、独立缩进代码、跨行代码；`src/ledger.ts` 的旧自由表引用扫描只做保全，`guideMarkerPair` 给校验和同步；`src/adopt.ts` 用表块源位置而非标题赋予首迁权限。
- **读写契约。** `ledger-read.ts` 的 `openCriteriaFields` 和 `body.id/inherited`；`bodyStatusLabels`、`relabelLine` 和 `parseLabelLine` 供多个写入方共用。关闭正文历史, 只有可确认的单行标签才原地更新；多行和附加注释保留。#450 保留 `narrow` 的单记录规则。
- **仍留边界。** 不切换用于历史保号的前言 `high-water`、`expunged`、`skipped`；L1 的旧兼容路径留用；完整容器、显示与批量便利项等下一轮。真实迁移与正式发布未执行。
- **独立审阅与黄金。** 规格 4 项高、1 项中；代码审阅 6 项高均有对应处置与回归（规格 §§6–7）。第十九轮 #455 单独重录 4 例 ×2；本轮另重录 29 例 ×2，[审计分类](../superpowers/audits/2026-12-21-round20-summary.md)。`cases.jsonl`、`inputs.jsonl` 逐字一致。三份真实台账 51 项读比较与三份 adopt 预演均无差异，台账未改。
- **验证。** 最终定向、类型检查通过；默认全量 **3,897 过 / 5 跳过 / 0 失败**，win32 策略模拟 **3,132 / 760 / 0**（高负载期间本地将单测默认超时设为 20 秒），黄金 **9,346/9,346**。增长对照三轮时 `list` 两档受噪声越线，五轮单独复测全档通过，其余三个命令首轮均通过。早期全量的 8 KiB 和提示路径守卫均已修复；新增 legacy 保号回归经红绿验证。当前 CI 状态以实际提交和 `gh run view … --json jobs` 为准。

## 围栏一处；`--!>`；代码跨度与 HTML 块（2026-12-21 第十九轮，上一轮）

- **接手入口。** `fix/round19-fences-and-edges` 已快进合入 `main` 并按本轮授权推送（第十八轮的 9 个提交一起）。侧枝 `fix/round19-code-spans-html` 已推到 origin 同名分支，**未合入**，等 owner 批准语料改动。现查 `git log --oneline -15`、`git log --oneline main..fix/round19-code-spans-html`、`gh run list --workflow ci.yml --limit 5`。
- **开场的 owner 选择（AskUserQuestion）。** 授权推送；L1 保持例外；围栏判定统一；边缘写法本轮都修。修的三条是：多行代码跨度里的行首 `<!--`、容器里的块、`--!>`。
- **设计要点与范围变化。**
  - 规格审阅（3 阻断 6 重要 5 次要）指出，容器支持需要一个按状态剥前缀的容器栈：
    - 块里的 `>` 是内容；
    - 列表内容列要随引用层重置；
    - 引用里的空行与惰性续行要单独处理。

    这远超开场描述，真实台账里也一处没有，所以按约定跳过、报 owner。其余四件照做：
    - ① 围栏：零行为变化，新旧差分 6 万例 0 差异。
    - ② `--!>`：按 HTML 分词器，`<!--!>` 不结束注释。
    - ③ 跨行代码跨度停在 HTML 块：改了默认语料，放侧枝。
    - ④ `htmlBlockLines` 去掉自写的一份规则：差分 5 万例，唯一差异是单独一行的 `</pre>` 等闭合标签，与其它读者一致。
  - L2 不需要裁定，直接修了：`rewriteLabelSpan` 用 `commentOpenAtLineStart` 与 `scanComments`。顺带发现提升的判据块会插进标签行关闭的注释里，导致回退到旧路径，已修。
- **需要 owner 审核的偏差（已按推荐执行）。**
  - M1：容器支持推迟（开场选的是「都修」）。
  - M2：跨行代码跨度一项放在侧枝、不合入 main，等 owner 批准语料改动。按约定，改默认语料须逐个文件批准。
  - M3：`scan-equivalence.test.ts` 的「与第 67 轮实现等价」测试改为在关掉 HTML 块规则的前提下比较（该测试证明的是第 68 轮性能重写）；`scan-work.test.ts` 一条钉住旧读法的测试按 CommonMark 改写。这两处都在侧枝。
- **验证（main 线分支，合入前）。**
  - typecheck 通过。
  - 全量 **3,860 过 / 5 跳过 / 0 失败**；win32 模拟 **3,092 / 760 / 0**（代码审阅修复前；修复后全量 3,860/5/0）。
  - 黄金 **9,346/9,346，零差异**。
  - 增长门禁对 main 构建 4 项 PASS。
  - `real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。
  - 侧枝：全量 3,862/5/0，win32 3,097/760/0，黄金在重录后 9,346/0。
  - 审阅：规格独立审阅 3 阻断 6 重要 5 次要（规格 §4，范围修订）；代码独立审阅 0 阻断 4 重要 5 次要，重要全修，次要修 3 条、接受 2 条（规格 §5）。
- **踩到的坑。**
  - ① 交互式 `cp` 别名会卡在覆盖确认上：恢复文件用 `/bin/cp -f`（又踩一次，已停掉卡住的任务）。
  - ② 改了报错文字就会改黄金：需要不动语料时，只改判断、不改文字。
  - ③ rebase 冲突用脚本自动「ours + theirs」拼接，可能拼进一个测试的中间：拼完先跑 `tsc -p tsconfig.test.json`。
  - ④ 侧枝基于中间提交，合入前要先 rebase 到最新的主线分支。
- **推送后 CI。** 推送后手动触发，run 50757866530 五个 job（test、windows、node-min、nightly、release）全部 success。合入后在 main 上：全量 3,860/5/0，黄金 9,346/0。侧枝已推到 origin 的 `fix/round19-code-spans-html`。

### 交给测试者的意见（第十九轮）

见会话最终回复（纯文本、可直接转发）。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

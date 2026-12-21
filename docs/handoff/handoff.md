# issuemd 交接文档

最近更新：2026-12-21（第十七轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-21 第十七轮：测试者台账没有新条目（#445–#447 待复测），本轮做了内部三件事。①nightly 自 12-18 起连红三晚：退役候选变成 0 个，空列表的 `bun test` 跑了全量、对照失败，排在后面的 5 轮增长门禁也没跑。查下去发现整条「测试退役」流水线已走不通（整理过的语料禁止批准退役；候选按行号匹配，只会衰减到 0），于是**删掉退役的判定与证明工具**（约 3,000 行），nightly 只剩全量测试 + 5 轮增长门禁。②**行首注释是 HTML 块**：附录遮挡 `markdownBlockMasks` 与正文视图 `walkBody` 共用 `scan.ts` 的 `startsCommentBlock`。行首开的注释闭合后段落结束，行内开的注释闭合后段落继续。这既修了交接里记着的遮挡缺口，也修了审阅查出的反方向遮过头。③顺手修了从 12-21 起会让 CI 变红的日期依赖测试。黄金零差异。main 已推送；全局 `issuemd` 已按 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#445、#447 第十六轮已修待复测（#447 判据 1 改判：损坏之前的搬动应放行）；#446 按设计关闭。行号指写后文件，第十七轮重新想过仍维持：`skipped #N (cited at Ln)` 指向的是这次写入新加的行，只有写后行号能统一。N8、N9 建议补记。会话最终回复里有可转发的意见。
2. **审核偏差**：第十七轮 K1–K3（见本轮一节）；第十六轮 J1–J5、第十五轮 I1–I5、第十四轮 H1–H4、第十三轮 G1–G4、第十二轮 F1–F4、第十一轮 E1–E5 仍待 owner 拍板（建议全部保持；E1 最主观；J3 推翻了第十五轮 I3）。
3. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，只能测试者跑；通过后才谈发版。
4. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`；发版后把 README「Install the published CLI」一节改成 0.2.0。
5. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。
6. 已知未修（内部，不在测试者台账；真实台账都没有这些写法）：
   ① `<!-->`、`<!--->` 按 CommonMark 0.31 是完整注释，`unclosedCommentOpener` 却当成未闭合（`<!--> tail` 会遮住其后全部）；改它影响所有注释遮挡，需单独做黄金审计。
   ② 闭合行上又开新注释（`b --> x <!-- c`），两处遍历都认不出这个新注释。
   ③ 多行代码跨度里的行首 `<!--`：块结构判断对了，但该行的可见性仍按代码算。
   ④ 缩进 ≤ 3 按绝对列数算，不处理列表的相对缩进和 blockquote（与 `htmlBlockStart` 一致）。
   ⑤ `golden/corpus/meta.json` 仍带没人读的 `retiredLive`，下一次 harvest 会自然剥掉；改默认语料须 owner 逐个文件批准，所以不手改。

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
- 损坏历史的保护区（第十六轮）：规格 `docs/superpowers/specs/2026-12-21-damaged-region-design.md`（§6 规格审阅、§7 代码审阅，以 §6 为准），计划同名在 `plans/`；`docs/spec.md` §3.11。`close-notes.ts` 的 `damagedHistoryStart`（起点 = 最后一个完好边界之后的第一个非空行；末端证明不了的旧式归档 `uncertainEnds` 不当边界）、`closeNoteHistoryRefusal`（只剩本号/无主，三参数）、`closeNoteProblemName`（W273/W262/W292 与行号，回执与 `--fix-hashes` 用）；`close-note-protection.ts` 的 `damagedRegionChange`（返回划界问题；区随划界问题按「同号同消息同行文字」平移；区内逐字节 + 掩码 + 区前后空行）、`closeNoteHistoryKept`（并集、问题多重集合、`reservedIds` 集合）、`closeNotesPreserved`（二者之和，只剩 adopt 用）、`damagedRegionText`/`untouchedDamageNotes`/`introducedProblems`；`cli-commit.ts` 门：先 `damagedRegionChange(diskSource, writtenParsed)`，再在 `judged` 视图上 `closeNoteHistoryKept`；唯一的写入方自查在 `write/planners/closed-records.ts`（逐号跳过）。回归在 `tests/cli/appendix-ambiguity.test.ts` 第十六轮与「Code review of round 16」两节。
- 第十七轮：规格 `docs/superpowers/specs/2026-12-21-round17-nightly-and-comment-blocks-design.md`（§4 规格审阅、§5 已知的语料盲点、§6 代码审阅；改动小，计划并入规格，没有单独的 plan 文件）。`scan.ts` 的 `startsCommentBlock`：行首注释 = 第 2 类 HTML 块，两处遍历共用；`walkBody` 用 `commentBlock` 记住这一位，`markdownBlockMasks` 用 `state.block`。规则写在 spec.md W292 一行末尾。测试退役工具已删，要恢复就从删除提交（`chore(golden): remove the test-retirement pipeline`）的父提交取回；`golden.mjs` 全部子命令、`scripts/retirements.json`、`retirement-probe.mjs` 都保留。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## nightly 重新有用；行首注释是 HTML 块（2026-12-21 第十七轮，最新）

- **接手入口。** 分支 `fix/round17-nightly-and-masks` 已快进合入 `main`，按本轮授权推送（分支已删）。提交依次：`docs(spec)`、`ci(nightly)`（去掉 mutation check 一步）、`test:`（钉日期）、`fix(structure)`（注释块规则）、`chore(golden)`（删退役工具）、`docs(spec)`（规格审阅处理与语料盲点）、`docs:`（spec W292、CHANGELOG）、`fix:`（代码审阅）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12` 和 `gh run list --workflow ci.yml --limit 5`（含 `workflow_dispatch` 触发的 nightly），逐个 job 看。
- **分诊。** 测试者台账最后一次提交早于第十六轮开工，三条未决都在等复测。已关闭但不是「已修」的 26 条逐条重看，理由都还成立，不重开。本轮工作全部来自内部：一是 nightly 连红（交接没记，因为当时只看 push 触发的 run），二是交接「已知未修」里的遮挡缺口。分析时又查出 `tests/cli/appendix-ambiguity.test.ts` 有 3 条测试写死了 `(2026-12-20)` 的复核标题，从 12-21（UTC）起在 main 上就会失败。
- **设计要点（owner 要求「从头设计会怎样」）。**
  ① nightly 的问题不只是「空列表没处理」。整理过的语料（`curated: true`）让 `golden-mutation-check` 拒绝批准任何退役；候选按 `测试文件:行号` 匹配，语料冻结后只会衰减到 0；即使跑通，它也只会因「缺口」失败，而 0 个候选不可能有缺口。所以删掉整条判定/证明流水线。A 方案「空列表无操作」只是让一个空转的步骤变绿。已退役的用例仍有三处守着，不丢防护：`golden.mjs record` 的「退役用例仍在」检查、对应的测试、`golden verify`。
  ② 行首 `<!--` 开一个第 2 类 HTML 块，闭合后不算段落；行内开的注释闭合后段落继续。原来两个方向都错：单行注释之后的 `<foo-bar>` 没有遮住后文；`text <!-- a` / `b -->` 之后的 `<foo-bar>` 遮过头。现在一个判断 `startsCommentBlock`，两处遍历各记一位「这段注释是不是块」。不换 CommonMark 库：项目零运行时依赖、需要按行映射，而这个缺口只是一位状态。
- **需要 owner 审核的偏差（已按推荐执行）。**
  K1：删除测试退役工具（`golden-retire`、`golden-mutation-check`、`golden-mutants`、`golden-approval`、`build.mjs --from` 等，约 3,000 行），而不是只修空列表。失去的是「用语料证明测试可删」的能力，而整理过的语料本来就禁止它；测试者台账 #319「退役常规流水线」随之不再有对象。
  K2：nightly 改为全量测试 + 5 轮增长门禁，超时从 120 分钟降到 45 分钟。
  K3：#446 第二次审视后仍维持「写后行号」。
- **验证。**
  - typecheck（src 与 tests）通过。
  - 全量 **3,841 过 / 5 跳过 / 0 失败**，win32 模拟 **3,077 / 759 / 0**。这是代码审阅修复之前的结果；修复后 check/body/cli 1,078 例全绿，合入后在 main 上又跑了一次全量，见下面的「推送后 CI」。
  - 黄金 **9,346/9,346，零差异**（每个阶段都跑）。
  - 增长门禁对 main 构建 4 项 PASS。
  - `real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同；`retirement-probe --self-test` ok。
  - 审阅：规格独立审阅 1 阻断 4 重要 6 次要，全部处理（规格 §4）；阻断是 `staleToken` 仍被 record 使用，已保留。代码独立审阅 0 阻断 0 重要 5 次要：修 1 条、加注释 1 条、3 条记为已知（规格 §6）。
- **踩到的坑。**
  ① zsh 里 `L="a b c"; cmd $L` 不拆词，要用数组 `L=(a b c)`（又踩了一次）。
  ② `bun test` 直接读 `src/*.ts`：全量测试在后台跑时不要改 src。
  ③ 写死日期的复核标题跨日后就会失败：写入复核记录的测试文件要用 `pinnedDate`。
  ④ nightly 只在 schedule/dispatch 时跑，推送后的核对要单独看它。
- **推送后 CI。** 推送后用 `gh workflow run ci.yml --ref main` 手动触发，run 50717471160 五个 job 全部 success：test、windows、node-min、nightly（不再有 mutation check）、release。手动触发会按 concurrency 取消同一提交的 push run（50717458562 显示 cancelled，属正常）。合入后在 main 上：全量 3,841/5/0，win32 3,077/759/0，黄金 9,346/0；全局 `issuemd` 已按 main 重建。

### 交给测试者的意见（第十七轮）

见会话最终回复（纯文本、可直接转发）。

## 损坏历史的保护区：一处定义、一处执行、看结果（2026-12-21 第十六轮，上一轮）

- **接手入口。** 分支 `fix/round16-damaged-region` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)`（规格）、`docs(spec)`（规格审阅修订）、`docs(plan)`（计划，**也带上了先写的失败测试**）、`fix(archive)`（实现与黄金重录）、`docs:`（spec §3.11、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #441–#444（含 N6、N7）为已修；未决 #445（P3：被遮住的完好帧在回执与 `--fix-hashes` 里被叫成 W273）、#446（P3：dry-run 回执的 W273 行号是写后行号）、#447（P2：损坏之后别号的备注指针被 `compact --closed-records` 搬走；损坏之前的搬动报含糊的 conservation 错误）。#445、#447 属实；#446 符合既有约定（spec「skipped #N (cited at Ln)」：写入输出指写后文件），不改。分析时另查出 N8（损坏之后的 **body** 指针同样被搬走——测试者建议的「把备注指针加进预测」覆盖不到）、N9（带 `--note` 的写入规范掉 EOF 多余空行，在损坏台账上被误拒；main 上就有）。
- **设计要点（owner 要求「从头设计会怎样」）。** 根因是「保护区」一个定义、两处执行：提交门在 `judged`（记录折叠前）视图上判，`compact --closed-records` 传的 judged 是原文对原文，等于不查；写入方的位置预测只列了内联帧。改为：①`damagedRegionChange` 一个函数回答「这次写入改没改保护区」，返回划界的那条问题以便说出原因；②提交门**总是**拿磁盘原文对实际写出的文件跑它，`judged` 只留给历史并集；③写入方不再预测位置（`moves` 分支删除），只有要「该号跳过、其他照常」的 `compact --closed-records` 逐号自查；④起点改为边界之后第一个非空行（规格审阅：边界是附录标题时，附录顶部的插入原本只靠 strip 豁免），并要求区前后一行是空行（代码审阅：防 setext/惰性续行/type-7 改变区内读法）；⑤`reservedIds` 按集合比较（误拒的直接原因）；⑥末端证明不了的旧式归档不当边界（新起点下暴露的旧缺口）；⑦EOF 空行不算历史（N9）。不做：去掉 `judged` 让门展开记录（等于记录成为一等数据的大改）；W273 自动修复（真实台账 W273/W262/W292 均为 0）。
- **需要 owner 审核的偏差（已按推荐执行）。** J1：#447 判据 1 改判——损坏**之前**的备注外移与记录折叠放行（测试者期望 W273 拒绝）。J2：门因保护区拒绝时统一说 `issuemd: refusing to write; W273 at Lx (#N): …; repair it first (see 'issuemd check')` + 原修复提示（原来是「close note history would change…」+ 问题列表）；expunge、prune 等经门拒绝的写入都变成这句。J3：**推翻第十五轮 I3**——正好结束在边界上的帧可以搬走/expunge（它在区前）。J4：保护区没被碰、只是历史并集变了的通用拒绝，只列这次写入**新增**的问题，不再附「先修 W273」提示。J5：损坏台账上带 `--note` 的默认关闭（备注进记录）、批量关闭由 exit 3 改为放行，且与健康台账一样走记录形态（原来退回旧形态把备注留在附录）。
- **验证。** typecheck（src 与 tests）；全量 **3,901 过 / 5 跳过 / 0 失败**；win32 模拟 **3,137 / 758 / 0**；黄金 **9,346/9,346**（对 main 审计重录 8 例、11 处差异含 win32：门的说法 2×2、带备注关闭 exit 3→0 共 2、记录形态代替旧形态回退 2（含重复行号「L83, L83」消失）、回执行号取写出文件 2；cases/inputs 逐字节不变；代码审阅修复后黄金零差异）；增长门禁 4 项 PASS（与 main 同机对照）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（2 阻断 4 重要 1 次要，全部处理，规格 §6；阻断由「新起点」一并解决）；代码独立审阅（1 阻断 2 重要 4 次要：阻断与重要全修，次要修 3 条、接受 1 条，规格 §7）。
- **踩到的坑。** ①`git commit -- PATH` 会把已暂存的其他文件一并提交（rtk 输出里的「2 files changed」不是误报）：暂存失败测试后不要再用 pathspec 提交别的。②原型验证保护区规则很便宜：照抄函数到 scratch 脚本，从 `.dist-test/src/*.js` import，对「写前文件 / 写后文件」直接跑。③在 `.dist-test/chunks` 里插桩调试后必须从备份恢复或重建，否则后续黄金验的是插桩版。④损坏台账上 `close --note` 是否碰附录取决于是否折叠成记录：默认关闭的备注进伴档，要测附录内联帧用 `--keep-body`。⑤起始台账自带 `## Appendix`，夹具别再追加一个（会变成 W266）。⑥`tests/commit-seam.ts` 的 `__commitWithArchiveForTest` 走写伴档分支，用例要 `test.skipIf(!archiveWrites)`。⑦zsh 里变量不按空格拆，批量传测试文件用 `${=files}`；`q` 是本机别名。
- **推送后 CI。** run 50666908441：test、node-min 一次 success；原生 Windows 第一次失败在与本轮无关的 `tests/tools/golden-tools.test.ts:1106`（「--only with an unknown id exits 2 before running anything」，Windows runner 上 7.4 s 超过 bun 默认 5 s 超时），`gh run rerun --failed` 后 success（nightly/release 按设计跳过）。这条若再超时，给它显式超时或减少它启动的子进程。

### 交给测试者的意见（第十六轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#445、#447 已修待复测（#447 判据 1 改判），#446 按设计关闭；N8、N9 建议补记。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

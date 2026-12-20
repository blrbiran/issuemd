# issuemd 交接文档

最近更新：2026-12-20（第十四轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-20 第十四轮修完测试者 #435、#436 与分析时查出的同根缺陷 N2–N5。根因是「附录有歧义（重复或被遮住）」被各处各自解读：有的读取方不认附录里的东西、把完好的帧判损坏（W273/W278/W279，有的下一步有害），有的写入方靠这种误判顺带挡住。收成三条规则：①**读照常认**：关闭复核帧、退休槽、附录 H3 章节在每个结构附录里都认（与保留正文块、指针一致）。②**写只拦一处**：`ledger.ts` 的 `appendixWriteRefusal` 在执行器提交处（`write/marker-provenance.ts` 的 `appendixWriteGuard`，与 `unprovenMarkers` 同一行）检查每个带门禁的写入，附录有歧义且计划改了附录行就以附录门的句子 exit 3（原地改正文块标题、写入自己解除歧义除外）；附录拒绝的退出码只写在 `cli-result.ts` 的 `appendixRefusal`（#435：`body --move-evidence` 2→3）。③**原因只说一次**：整帧被遮住的复核帧只记一个问题，标题已由 W262/W292 点名（`namedHiddenHeadings`）时不报 W273；写入方的 W273 拒绝共用 `closeNoteProblemText`。main 已推送；全局 `issuemd` 已按 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#435、#436 本轮已修待复测；N2–N5 不在测试者台账里，建议测试者补记为已修条目或直接复测（会话最终回复里有可转发的意见）。#432–#434 测试者已复测为已修。#285 仍「延后」。
2. **审核本轮偏差**（见第十四轮一节 H1–H4）。第十三轮 G1–G4、第十二轮 F1–F4（原文已移到 history.md「第十三批」）、第十一轮 E1–E5（「第十二批」）：owner 尚未明确拍板；第十四轮的 H3 收紧了 G3。
3. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，只能测试者跑；通过后才谈发版。
4. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（第十三、十四轮在「Duplicate sections」各补了几条）；发版后把 README「Install the published CLI」一节改成 0.2.0。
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
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 附录有歧义时：读照常认，写只拦一处，原因只说一次（2026-12-20 第十四轮，最新）

- **接手入口。** 分支 `fix/round14-appendix-recognition` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`fix(body)`（阶段 C，#435）、`docs(spec)`（规格与审阅修订、计划）、`fix(archive)`（阶段 A + 守卫 + B，#436 与 N2–N5，含黄金重录）、`docs:`（spec §3.9、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #432–#434 为已修；未决 #435（P3：`body --move-evidence` 附录拒绝 exit 2）、#436（P3：备注外移遇重复/遮住附录报 W273），均属实。分析时另查出同根的 N2（`check` 在 W266 外把完好复核帧报 W273、`show` 说 incomplete）、N3（`close --note`、`sync --fix-hashes` 被 W273 挡）、N4（重复附录下退休槽报 W278「recover the matching ledger and archive」、伴档帧报无主 W279「put a pointer back」、附录 H3 下章节指针报「放错位置」、`read --archived`/`section --retire` 说找不到标题）、N5（重复附录 + 复核帧时 `rename` 已关闭项被备注保护拒绝，指引让人改完好的帧）。
- **设计要点（owner 要求「从头设计会怎样」）。** 根因：「附录不是恰好一个」被约 12 处各自解读，读取侧有的认、有的不认，写入侧靠「不认 → 判损坏」顺带拦截，理由与下一步都错。三条规则：读照常认（规则 A）、写在提交处只拦一处（规则 C，单点执行，写入方不必记得问门）、原因在根上只报一次（规则 B）。比「在清单里标记被挡住」更好：去掉一个特例而不是加一种状态，读取口径与正文块一致。
- **需要 owner 审核的偏差（已按推荐执行）。** H1：附录有歧义时，任何改附录行的写入都拒绝（严格口径，单点执行）；原地改正文块标题（rename，dogfood #23 的决定）与写入自己解除歧义（第十三轮）除外。代价：`compact --closed-records` 由逐条以 W273 跳过、exit 0 改为整条 exit 3；`section --retire`/`--to-archive`、`sync --appendix-strays`、expunge 等改为同一句话 exit 3。H2：`sync --fix-hashes` 跳过有歧义附录里的行（短理由 `ambiguous appendix (see W266/W262 in 'issuemd check')`），正文照常修。H3：reopen 收紧第十三轮 G3：仅可见重复时，#N 在附录里有归档、指针、判据记录或复核帧都被拒（G3 只列前两种）。H4：写入方被复核历史挡住时统一句子 `W273 at Lx (#N): close note history is damaged (<原因>); repair it first (see 'issuemd check')`（原来六处各写一句；expunge 原来最多列 3 个行号，现只点第一个）。不做：W250 每条照旧带门的句子（规格 §5 次要 7）。
- **验证。** typecheck；全量 **3,857 过 / 5 跳过 / 0 失败**；win32 模拟 **3,118 / 734 / 0**；黄金 **9,346/9,346**（重录 10 例 ×2 平台，对 main 审计，cases/inputs 逐字节不变：`body --move-evidence` exit 2→3 共 3 例；W273 统一措辞 7 例：`close --note` 4、`sync --fix-hashes` 2、expunge 1。审计中途发现 round20 三例钉住「重复附录时 rename 同步所有正文块标题」，据此给守卫加了「原地改标题」例外，三例恢复原样）；增长门禁 4 项 PASS（与 main 同机对照）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（0 阻断 5 重要 6 次要：重要 4 条采纳、1 条不采纳并写明理由，规格 §5）；代码独立审阅（1 阻断 2 重要 5 次要：阻断与重要全修，次要修 2 条、接受 3 条，规格 §6）。
- **踩到的坑。** ①比较两份台账的行时，候选要按 `source.finalNewline` 补回结尾换行再解析（与 `structuralView` 同一做法），否则以多余空行结尾的文件里，最后一节会少一行（代码审阅阻断 1）。②关闭复核帧自己的 `~~~` 载荷在 `masks.fenced` 里为真：判断「整帧被遮住」只能看标题行是否在围栏里，不能要求整帧都不在围栏里。③W292 只在没有 E120 时由 check 发出，W262 在 E120 时也不发（解析提前返回）：凡是「这个原因已由 W262/W292 报了」的抑制，都要在 E120 时失效。④探针测试文件放在 `tests/` 下会被 layering 门禁（测试命名规则）抓到，用完立即删。⑤win32 模拟下外移类命令先报「不支持写伴档」：只在 `archiveWrites` 时断言它们的附录拒绝。⑥本机 Python 3.9 遇长中文行仍会误报编码错误：改中文文档用 Edit 工具或 Node 脚本。
- **推送后 CI。** run 50631112363 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十四轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#435、#436 已修待复测；N2–N5 建议补记。

## 遮住的重复小节；附录写入只有一道门（2026-12-20 第十三轮，上一轮）

- **接手入口。** 分支 `fix/round13-hidden-duplicates` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)`（规格与审阅修订、计划）、`fix(adopt)`（阶段 1，#432）、`fix(check)`（阶段 2，#433，含黄金重录）、`fix(archive)`（阶段 3，N1，含黄金重录）、`docs:`、`fix:`（代码审阅）、`test:`、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已关闭 #426、#430、#431；未决只有 #432（P2，丢内容）、#433（P3，下一步不可执行），均属实。分析时另查出 N1：默认 close（无正文备份、走「删旧指针」）遇两个可见附录 exit 3 并报内部断言 `Archive pointers need exactly one visible ## Appendix`；同时各写入方对「遮住/重复」的检查顺序、措辞、退出码各不相同，`sync --archive-lost`/`--criteria-items` 完全不查（规格审阅 B1）。
- **设计要点（owner 要求「从头设计会怎样」）。** 三个缺陷同根：同一事实多处各自判断。①可见性两种含义各起准确名字（`unfenced` 与 `contentHidden`），自动标记一个判定。②「哪些标题被遮住」一个来源，提示由它生成，adopt 合并读同一个判定；遮住的修复是「先解除遮挡、再合并」，解除说法一处（`unhideStep`：注释在标题前以 `-->` 关闭；`<div>` 型要空行；`<pre>` 型在标题前关闭）。③「写到哪」与「能不能写」合成一个函数 `writableAppendix`，拿到目标即已过门。模型 B 不变（遮住的标题仍是结构）。
- **需要 owner 审核的偏差（已按推荐执行）。** G1：所有附录写入拒绝统一 exit 3（reopen、prune、`close --keep-body` 原为 2；compact 汇总「有 3 就 3」、`close --criteria-manifest` 汇总「有 2 就 2」照旧）。G2：拒绝句尾统一加 `, then retry`，因此 check/show/list 的 W250「cannot prune: …」也带这一截，prune 的拒绝是「…, then retry; nothing written」，略重复但每句正确（代码审阅 M3，接受）。G3：reopen 的口径——附录被遮住时总拒绝（遮住的帧查不到），只有可见重复附录时仅在 #N 有归档或指针才拒绝（原来一律拒绝）；`prune` 可修剪判定也过门，附录被遮住时 W250 的修剪提示、expunge 同样说不能修剪。G4：`sync --archive-lost`、`sync --criteria-items` 遇重复或遮住的附录由「写进第一个」改为拒绝。
- **验证。** typecheck（src 与 tests）；全量 **3,825 过 / 5 跳过 / 0 失败**；win32 模拟 **3,097 / 723 / 0**；黄金 **9,346/9,346**（阶段 1 零差异；阶段 2 重录 1 例 ×2 平台：adopt 拒绝只遮一个标题时 `before them`→`before it`；阶段 3 重录 25 例 ×2 平台：`, then retry` 19 例、exit 2→3 共 7 例（与前者重叠）、遮住附录的拒绝点名块与步骤 5 例、重复行号取自原台账 1 例；均对 main 审计，cases/inputs 逐字节不变）；增长门禁 4 项 PASS，close-dry 与 main 交替测三轮一致（本机此刻 17,600 项约 3.6–4.0 s，基线同样慢，非回退）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（1 阻断 5 重要 5 次要，全部处理，规格 §5）；代码独立审阅（0 阻断 3 重要 8 次要：重要全修，次要修 6 条、2 条接受，规格 §6）。
- **踩到的坑。** ①`npm run golden`（`golden.mjs verify`）默认重放 `.dist-test`，不会自己重建：改完 src 先 `node scripts/build.mjs --out .dist-test`，否则验的是旧构建。②`build.mjs --out` 只收 `.dist-…` 名：基线在 main 的 worktree 里构建再 `mv` 到本仓库（worktree 需要 `node_modules` 软链）。③`cli.ts` 只减不增（layering 门禁），`write/executor.ts` 上限 600：兜底放在 `write/policy.ts`，执行器只改一行。④`expandRecords` 也调 `insertAtAppendixTop`：它是内存展开（`commands/read.ts` 也用），在那里过门会让读取失败，所以目标附录改由调用方传入。⑤夹具里把 `<!--` 放在最后一条正文末尾时，关闭会连同正文移走遮挡块（写入门按 planned 判断，放行是对的）；要测「遮住」得让遮挡块属于另一条 issue。⑥需要写伴档的用例在 win32 模拟下要 `test.skipIf(!archiveWrites)`。⑦本机 `/usr/bin/python3` 是 3.9：源码里有很长的中文行时，分词器会误报 `Non-UTF-8 code starting with '\xef'`（写成文件也一样，不只是 stdin）；把长文本放进单独的数据文件、脚本里读进来。
- **推送后 CI。** 第一次推送（run 50596906321）原生 Windows 失败：新回归测试拼期望的 `next` 用了裸路径，Windows 上 CLI 会给含反斜杠的路径加引号；改用 `ledgerArgument` 后 run 50597690920 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。教训：测试里凡是比对 CLI 打印的路径，都用 `ledgerArgument`/`pathArgument` 生成期望。

### 交给测试者的意见（第十三轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#432、#433 已修待复测；N1 建议补记。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

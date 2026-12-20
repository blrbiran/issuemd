# issuemd 交接文档

最近更新：2026-12-20（第十二轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第十二轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-20 第十二轮把第十一轮两层规则里两条「靠人记」的缝在结构上合上，并补全「重复小节」的修复路径：①**生成文字的词表必填**：14 个生成函数不再默认中文，`PreparedPublication` 带台账词表；修掉英文台账上 rename、archive --adopt、compact --close-notes、sync --criteria-items 写中文，以及 #430 的预览帧标题；门禁禁止 `vocabulary.ts` 之外引用 `ZH_VOCABULARY`/`EN_VOCABULARY`/`VOCABULARIES.zh|en`。②**消息称呼小节只走 `sectionName`**（#431）：词表字段改名 `sectionTitles`，新标题用 `sectionHeading`，门禁精确计数。③**一个角色一个小节**（#426 判据 3）：`adopt` 先合并同一角色的重复 H2（状态口径除外），planner 以合并后的台账证明不变量；E112/W266 的重复小节与所有重复附录拒写都给 `adopt --dry-run` 作下一步；早退时说实话（还剩几条 `--strict` 失败）。main 已推送；全局 `issuemd` 已按 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#426（判据 3）、#430、#431 本轮已修待复测。#285 仍「延后」，由测试者决定。
2. **审核本轮偏差**（见第十二轮一节「需要 owner 审核的偏差」F1–F4），以及第十一轮仍未审的 E1–E5（见本文第十一轮一节，尤其 E1：中文台账的 adopt 报告也变英文）。
3. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，只能测试者跑；通过后才谈发版。
4. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（本轮补了 English ledgers 两条与新节「Duplicate sections」）；发版后把 README「Install the published CLI」一节改成 0.2.0。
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
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 词从台账来；一个角色一个小节（2026-12-20 第十二轮，最新）

- **接手入口。** 分支 `feat/round12-ledger-words` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅）、`fix(vocabulary)`（阶段 1，#430 与同类）、`fix(messages)`（阶段 2，#431）、`feat(adopt,check)`（阶段 3，#426 判据 3，含黄金重录）、`docs:` ×2、`fix:`（代码审阅）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`（§6 规格审阅、§7 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.7。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者台账：#425、#427、#428、#429 已由测试者关闭；未决 3 条全部属实：#426（判据 3：重复附录在任何拼写下都是 W266，adopt 却说「已规范」；有别的错误时转换又以「会丢失」拒绝）、#430（预览帧标题用中文）、#431（半英文台账的 sync/close/list 消息用词表拼写）。顺着 #430 的根因查出同类写入缺陷：英文台账上 `rename` 把 `（已关闭，正文保留）` 写进台账、`archive --adopt` 写中文伴档头、`compact --close-notes` 写中文指针标签、`sync --criteria-items` 写中文记录。
- **设计要点（owner 要求「从头设计会怎样」）。** ①语言是台账的属性：生成函数没有「不知道语言」的状态，词表参数必填；「未声明即中文」只在 `LEGACY_LANG` 定义一次；门禁让 src 无法点名单一语言词表。②词表的小节拼写只用来写新标题，称呼已有小节只问台账（`sectionName`）。③「一个角色一个小节」是一条规则：adopt 合并重复 H2（状态口径除外）。用实验否掉了两个替代方案：让 adopt 对规范台账幂等、取消早退（黄金 3,280 个台账输入里 1,836 个会被改写，代价太大）；把 W266 统一成 E112（E112 挡所有写入，重复附录只该挡归档写入，码按后果分、修复路径统一指向 adopt）。
- **需要 owner 审核的偏差（已按推荐执行）。** F1：重复附录仍是 W266（警告、`--strict` 失败、只挡归档写入），没有改成 E112；修的是 adopt（合并）与下一步（W266/E112 的 `next`、所有重复附录拒写的同一句话）。这改写了测试者 #426 判据 3 的「统一为 E112」一支，按「修 adopt 早退」一支完成。F2：合并不只附录，怎么用/索引/已关闭/正文的重复也合并（原来正文、怎么用的重复会以「丢内容」拒绝）；被注释/raw HTML 遮住的标题不参与；宿主是文档顺序第一个（附录在正文之前时合并后仍在那里）。F3：adopt 的「已规范」说实话，只计台账文本里 `--strict` 会失败的警告（伴档类 W278 不计，那不是格式问题）；Orca 真实台账的 `adopt --dry-run` 报告因此多一句「1 warning(s) remain …」，台账字节不变。F4：英文台账上证据移动的预演令牌变化一次（帧标题参与布局哈希），旧预演 exit 4 需重新预演；`narrow --note` 的输入校验发生在读台账之前，示例照旧同时列两种拼写。
- **验证。** typecheck（src 与 tests）；全量 **3,806 过 / 5 跳过 / 0 失败**；win32 模拟 **3,079 / 722 / 0**；黄金 **9,346/9,346**（阶段 1、2 零差异；阶段 3 有意重录 32 例 × 2 平台，对上一版 main 审计，cases/inputs 逐字节不变、写出快照不变：check 13（E112/W266 的 `next`、W250 内嵌原因）、close 7 / reopen 3 / prune 1 / body --move-evidence 1（统一措辞与合并下一步）、adopt 5（4 例「remain」、1 例重复索引多一行合并说明）、list 1、show 1）；增长门禁 4 项 PASS，与上一版 main 耗时一致（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账（issuemd_dogfooding、cafe_dogfooding、orca_archived_files/issue-20261023.md）51/51 逐字相同；三份 `adopt --dry-run` 两份逐字相同、Orca 那份只多 F3 的一句。审阅：规格独立审阅（2 阻断 8 重要 5 次要，全部处理，规格 §6）；代码独立审阅（0 阻断 3 重要 7 次要：重要全修、次要修 4 条、3 条写为接受的限制，规格 §7）。
- **踩到的坑。** ①`--report` 文件不能含 `FILE` 占位（`LEDGER`）：写入守卫会以内部错误拒绝；planner 在生成报告前按真实路径渲染。②`checkParsedLedger(ledger, "")` 不读伴档，W278 这类只有 `check FILE` 的完整流程（`inspectLedger`）才有。③含长中文行的 Python 编辑脚本照旧写成文件（stdin 会报编码错）。④真实台账探针第一次跑时中途退出、重跑通过（多半是测试者同时在改那份台账）；探针只读。⑤技能参考文件单行 ≤1,000 字符的测试只在全量里出现，改 references 后要跑。⑥`write/planners/adopt.ts` 行数天花板 182：不要抬，压代码。
- **推送后 CI。** run 50580507668 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十二轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#426（判据 3 按「adopt 合并 + 下一步」口径）、#430、#431 已修待复测。

## 台账语言的两层规则；关闭格含义一条规则（2026-12-20 第十一轮，上一轮）

- **接手入口。** 分支 `feat/round11-ledger-language` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅）、`refactor(vocabulary)`（LEXICON、读生成文字的正则两种拼写、AST 门禁）、`feat(sections)`（#426/D5）、`feat(messages)`（#425/#427、CLI 叙述英文）、`feat(close,reopen)`（D2）、`feat(new)`（#428/D4）、`feat(adopt)`（D1/#429）、`feat(adopt,check)`（D6）、`docs:`、`fix:`（代码审阅）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`，计划同名在 `plans/`；`docs/spec.md` §3.6。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者台账 5 条未决 #425–#429 全部属实，本轮全修。owner 对第十轮偏差的意见：D1 本轮翻译完（做了，且改为只用英文，见 E1）；D2 重新看（改为 `**关闭理由**`）；D3 无需处理；D4 与 #428 同根因（统一）；D5「统一」（标题也两种拼写都认）；D6 adopt 之后改成台账拼写（做了）。
- **设计要点。** 见规格 §1：问题根源是「哪些输出算台账语言」没有定义。两层规则让每个输出点不用再判断；所有中文词进词表、AST 门禁让 #425 这类漏网写不进去。D2 的根源是同一格的含义判断散在四处，收成 `closedCellIsCriteria`。D6 的根源是 W293 与 adopt 的改写各写一份，收成 `foreignSpellings`。
- **需要 owner 审核的偏差（已按推荐执行）。** E1：adopt 报告与报错对中文台账也改成英文（引用的台账词照旧中文），没有做双语——双语要永久维护两份约 130 句；同理 list/show 的说明句（`(no body block)`、关闭复核记录行的括注等）也变英文，只有列名「判据」和「关闭复核记录」随台账。E2：中文台账里 `## Appendix`/`## Details` 等英文角色标题现在就是该角色，与中文同角色标题并存时报 E112（附录是 W266）；三份真实台账无英文 H2，不受影响；改写了测试者 #426 判据 4。E3：`new --from-manifest` 也按条目内容定语言（取消第十轮 D4 的例外，改写了 #428 判据 3）；给了起始词表里的状态词时以它为准（`--status 未决` + 英文标题 → 中文台账）。E4：D2 的接受限制——`--drop-body` 关闭、非已修、且格子是从正文提升来的判据时，骨架 reopen 会把它写成 `**关闭理由**`（来源已随正文丢弃，今天就是这样）。E5：W293 现在也报中文台账里的英文正文标签与结构（advisory，不影响 `--strict`）；一条正文同时有两种拼写的判据标签时 W293 与 adopt 都不碰它。
- **验证。** typecheck；全量 **3,781 过 / 5 跳过 / 0 失败**；win32 模拟 **3,060 / 716 / 0**；黄金 **9,346/9,346**（有意重录：第二阶段 2 例、第三阶段 132 例、第五阶段 18 例、第七阶段 220 例，各 ×2 平台，逐例分类写进各提交说明；第七阶段逐例核对写后快照相同，即台账字节未变；cases/inputs 逐字节不变）；增长门禁对上一版 main 4 项 PASS（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同；三份 `adopt --dry-run` 只有报告文字变化（都是「already a canonical ledger」）。审阅：规格独立审阅（2 阻断 7 重要 6 次要，全部处理，见规格 §12）；代码独立审阅（0 阻断 2 重要 8 次要：修 I-1 注释/HTML 内标签、I-2 重复角色不改写、剩余消息用实际标题等，见规格 §13）。
- **踩到的坑。** ① 本机 `rm` 是交互别名，`rm FILE` 会卡在确认；删除用 `/bin/rm -f`，不要 `cd 目录 && rm ./*`（安全检查会拦）。② 黄金变异夹具按源码原文定位：改了消息字面量要同步 `scripts/golden-mutants.mjs`。③ 基线构建比较测试里的 JSON 是嵌套字符串，遮罩要递归解析（`maskAdoptReport`）。④ 行数天花板：`cli-commit.ts` 838、`commands/issue-edit.ts` 168；W273 提示因此挪进 `close-notes.ts` 的 `damagedHistoryHint`。⑤ typescript 包只能从仓库目录内 import（临时脚本放仓库根并用完删除）。⑥ worktree 占着 `main` 时不能在主目录切到 main，合并前先 `git worktree remove`。
- **推送后 CI。** run 50540621561 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十一轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#425–#429 已修待复测；其中 #426 判据 4、#428 判据 3、#429 的「报告随输出语言」按本轮 owner 授权改了口径。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

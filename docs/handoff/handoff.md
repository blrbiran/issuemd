# issuemd 交接文档

最近更新：2026-12-20（第十一轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第十一轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-20 第十一轮把「台账语言」定成两层规则：①**CLI 自己说的话只有英文**（adopt 报告与报错、list/show 说明句、回执、诊断）；②**指称台账里东西的词拼成台账里的样子**（`sectionName`：该角色的实际标题，没有时用台账语言的词表拼写）。另外：任一拼写的小节标题在任何台账里都是该角色，重复即 E112（#426、D5）；`show --label` 判据两种拼写都读表格（#427）；`new` 读完全部输入再定起始台账语言、起始状态词优先（#428、D4）；已关闭格的含义只有一条规则 `closedCellIsCriteria`，非已修 reopen 写 `**关闭理由**`、不再有假 W285（D2）；`foreignSpellings` 是 W293 与 adopt 共用的外语拼写清单，adopt 之后不再半中半英（D6）。所有中文词只在 `src/vocabulary.ts`（AST 门禁）。main 已推送；全局 `issuemd` 已按 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#425–#429 本轮已修。第十轮的 #423/#424 若尚未复测也请一并复测。#285 仍「延后」，由测试者决定。
2. **审核本轮偏差**（见第十一轮一节「需要 owner 审核的偏差」E1–E5），尤其 E1（中文台账的 adopt 报告也变英文）。
3. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，只能测试者跑；通过后才谈发版。
4. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（本轮已补「English ledgers」「Smaller companions」中的两层规则、W293、关闭理由）；发版后把 README「Install the published CLI」一节改成 0.2.0。
5. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。
6. 仓库根目录有一个 0 字节、未跟踪、文件名是一句中文提示的文件（多半是粘贴误建），本轮没动，等 owner 确认后删除。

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
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 台账语言的两层规则；关闭格含义一条规则（2026-12-20 第十一轮，最新）

- **接手入口。** 分支 `feat/round11-ledger-language` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅）、`refactor(vocabulary)`（LEXICON、读生成文字的正则两种拼写、AST 门禁）、`feat(sections)`（#426/D5）、`feat(messages)`（#425/#427、CLI 叙述英文）、`feat(close,reopen)`（D2）、`feat(new)`（#428/D4）、`feat(adopt)`（D1/#429）、`feat(adopt,check)`（D6）、`docs:`、`fix:`（代码审阅）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`，计划同名在 `plans/`；`docs/spec.md` §3.6。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者台账 5 条未决 #425–#429 全部属实，本轮全修。owner 对第十轮偏差的意见：D1 本轮翻译完（做了，且改为只用英文，见 E1）；D2 重新看（改为 `**关闭理由**`）；D3 无需处理；D4 与 #428 同根因（统一）；D5「统一」（标题也两种拼写都认）；D6 adopt 之后改成台账拼写（做了）。
- **设计要点。** 见规格 §1：问题根源是「哪些输出算台账语言」没有定义。两层规则让每个输出点不用再判断；所有中文词进词表、AST 门禁让 #425 这类漏网写不进去。D2 的根源是同一格的含义判断散在四处，收成 `closedCellIsCriteria`。D6 的根源是 W293 与 adopt 的改写各写一份，收成 `foreignSpellings`。
- **需要 owner 审核的偏差（已按推荐执行）。** E1：adopt 报告与报错对中文台账也改成英文（引用的台账词照旧中文），没有做双语——双语要永久维护两份约 130 句；同理 list/show 的说明句（`(no body block)`、关闭复核记录行的括注等）也变英文，只有列名「判据」和「关闭复核记录」随台账。E2：中文台账里 `## Appendix`/`## Details` 等英文角色标题现在就是该角色，与中文同角色标题并存时报 E112（附录是 W266）；三份真实台账无英文 H2，不受影响；改写了测试者 #426 判据 4。E3：`new --from-manifest` 也按条目内容定语言（取消第十轮 D4 的例外，改写了 #428 判据 3）；给了起始词表里的状态词时以它为准（`--status 未决` + 英文标题 → 中文台账）。E4：D2 的接受限制——`--drop-body` 关闭、非已修、且格子是从正文提升来的判据时，骨架 reopen 会把它写成 `**关闭理由**`（来源已随正文丢弃，今天就是这样）。E5：W293 现在也报中文台账里的英文正文标签与结构（advisory，不影响 `--strict`）；一条正文同时有两种拼写的判据标签时 W293 与 adopt 都不碰它。
- **验证。** typecheck；全量 **3,781 过 / 5 跳过 / 0 失败**；win32 模拟 **3,060 / 716 / 0**；黄金 **9,346/9,346**（有意重录：第二阶段 2 例、第三阶段 132 例、第五阶段 18 例、第七阶段 220 例，各 ×2 平台，逐例分类写进各提交说明；第七阶段逐例核对写后快照相同，即台账字节未变；cases/inputs 逐字节不变）；增长门禁对上一版 main 4 项 PASS（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同；三份 `adopt --dry-run` 只有报告文字变化（都是「already a canonical ledger」）。审阅：规格独立审阅（2 阻断 7 重要 6 次要，全部处理，见规格 §12）；代码独立审阅（0 阻断 2 重要 8 次要：修 I-1 注释/HTML 内标签、I-2 重复角色不改写、剩余消息用实际标题等，见规格 §13）。
- **踩到的坑。** ① 本机 `rm` 是交互别名，`rm FILE` 会卡在确认；删除用 `/bin/rm -f`，不要 `cd 目录 && rm ./*`（安全检查会拦）。② 黄金变异夹具按源码原文定位：改了消息字面量要同步 `scripts/golden-mutants.mjs`。③ 基线构建比较测试里的 JSON 是嵌套字符串，遮罩要递归解析（`maskAdoptReport`）。④ 行数天花板：`cli-commit.ts` 838、`commands/issue-edit.ts` 168；W273 提示因此挪进 `close-notes.ts` 的 `damagedHistoryHint`。⑤ typescript 包只能从仓库目录内 import（临时脚本放仓库根并用完删除）。⑥ worktree 占着 `main` 时不能在主目录切到 main，合并前先 `git worktree remove`。
- **推送后 CI。** run 50540621561 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

### 交给测试者的意见（第十一轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#425–#429 已修待复测；其中 #426 判据 4、#428 判据 3、#429 的「报告随输出语言」按本轮 owner 授权改了口径。

## 台账词表与英文起始台账、伴档最小化（2026-12-20 第十轮，上一轮）

- **接手入口。** 分支 `feat/round10-vocabulary` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅并入）、`refactor(vocabulary)` ×5（词表、H2 角色、生成文字两种拼写）、`feat(close,new)`（伴档最小化、`new --criteria`、更短的拒绝）、`test(new)`、`fix(close,reopen)`、`test:` 跟进、`test(golden)`（B 段 1,090 例重录）、`feat(vocabulary)`（英文台账、起始台账跟输入语言、W293、adopt 输出语言）、`feat(read)`（list/show 文字、CJK 字面量棘轮）、`test(golden)` ×2（C 段与 help）、`docs:`、`fix:`（代码审阅）、`chore(growth-gate)`、`fix(reopen,new)`（#423/#424）、`test:`、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-ledger-vocabulary-design.md`（§7 是规格审阅修订），计划同名在 `plans/`；`docs/spec.md` 新增 §3.5 汇总本轮规则与被取代的段落。现查 `git log --oneline -24`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊（用户视角）。** 开场时测试者台账的 #419–#422 已在当前构建验证修好，无新条目。用户提出「默认模板全英文」，据此设计词表方案（用户批准：`statuses:begin english` 作唯一语言声明；adopt 默认英文、输入能看出中文就中文；本轮批准改写所有必要判据）。会话中测试者新报 #423（`new` 拒绝信封带计划 id）、#424（E112 的 reopen 把错表开放行判据写成关闭理由），属实，已修。
- **设计要点。** 见 spec §3.5。关键取舍：一份词表、按角色比较，不在各处加英文分支；读两种拼写、写一种，旧台账和混合台账都不用迁移；起始台账由词表生成（`TEMPLATE.md` 由测试守住相等），运行时不再读包内文件；`new` 也用 adopt 的「看输入是不是中文」规则（用户只对 adopt 说了这条，我按一致性推广到 `new`，见 D4）。
- **需要 owner 审核的偏差（已按推荐执行）。** D1：adopt 输出英文台账时报告文字仍是中文（约 130 条消息，翻译会让 adopt.ts 超行数天花板；推荐下一轮把报告句式移进词表）。D2：规格审阅 M2 建议非已修关闭 reopen 后写 `**关闭理由**`，未采纳，仍写 `**关闭时判据**`，因为第四十一轮 #237/W285 依赖它。D3：带 `--note` 关闭开放项的预演令牌因计划变小而改变，旧构建给的预演会判过期（exit 4）需重新预演；`plan-token-pin` 三个令牌已重钉。D4：`new` 的起始台账语言按输入判断（中文标题/判据/状态 → 中文）；`new --from-manifest` 不看 manifest 内容，空文件上一律英文。D5：列名两种拼写在任何语言的台账里都认，中文台账里 `| # | Status | Summary |` 的自由表现在也算 issue 形表（W225、保留编号）；黄金零差异。D6：12-14 起的台账（英文声明、中文结构）从本轮起生成文字写英文（外移记录、复核记录标题等），结构保持中文直到跑 adopt；读两种都认，W293 提示。
- **验证。** typecheck；全量 **3,756 过 / 5 跳过 / 0 失败**；win32 模拟 **3,035 / 716 / 0**；黄金 **9,346/9,346**（B 段 1,090 例 × 2 平台有意改写，逐例分类写进提交说明：W261 新提示 441、`.idx` 阈值 184、单条判据不写记录及连带的伴档/指针/令牌变化、空骨架不备份、拒绝文案、reopen 填判据、help；C 段与文档只改 help 8 例，中文用例逐字节不变；cases/inputs 逐字节不变）；增长门禁对上一版 main 4 项 PASS（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账 48/48 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。审阅：规格独立审阅（3 阻断 8 重要 6 次要，全部并入规格 §7）；代码独立审阅（2 高 5 中 3 低：修 1–4、6、8、10 与 5 的空正文占位；7 写为有意行为 D5；9 不成立，scan 不识别 setext 标题；5 的 `；` 是两种语言共用分隔符，按设计保留）。CI 见本节末。
- **踩到的坑。** ① 审计基线必须在 worktree 里跑：旧构建按包根读 `TEMPLATE.md`，拷进本仓库会读到新的英文模板。② `rm -r` 在本机是交互别名，删自己刚建的目录用 `/bin/rm -rf`。③ 黄金变异夹具按源码原文定位，挪进词表的字面量要同步改夹具。④ `errors-scope: skip` 标记必须独占一行、成对出现，行尾注释会吞掉下一个块。⑤ 技能参考文件有大小上限（单行 ≤1,000 字符、new-and-close ≤2,000 字节）。⑥ 测试文件名不能带轮次。⑦ 含长中文行的 Python 脚本别走 stdin，写成文件并声明 utf-8。
- **推送后 CI。** 第一次 run 50514567924 的原生 Windows job 失败：新测试 `new-criteria` 的 manifest 部分在原生 Windows 上读不了 manifest（win32 模拟抓不到），拆成单独测试并 `skipOnWin32(WIN32.manifest)`。第二次 run 50515208822 的 Windows job 在无关的 `size-hint` 测试上卡到 5.5 s 超时（平时 35 ms，同一代码上一次 run 也是 35 ms），判为 runner 抖动，重跑失败 job 后 test、原生 Windows、node-min 全部通过（nightly/release 按设计跳过）。

### 交给测试者的意见（第十轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#423、#424 已修待复测；第十轮新行为请按新口径看；其余维持。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

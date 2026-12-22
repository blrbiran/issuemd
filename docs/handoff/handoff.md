# issuemd 交接文档

最近更新：2026-12-22（第二十五轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。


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

`issuemd` 开发线 `0.2.0`；第二十五轮 [规格](../superpowers/specs/2026-12-22-round25-cli-contracts-design.md) · [计划](../superpowers/plans/2026-12-22-round25-cli-contracts.md) · [语料审计](../superpowers/audits/2026-12-22-round25-summary.md)。npm 发布仍等真实迁移。

- 第二十五轮从 `fix/round25-read-and-write-contracts` 快进合入本地 `main`，全局 CLI 已重建。修复非法输入字节、关闭记录读来源、无效参数组合和隐藏配置示例。测试者台账保持只读。之前的「引用边界与空迁移性能」已推送，[CI 51054098236](https://github.com/blrbiran/issuemd/actions/runs/51054098236) 的 Linux、原生 Windows、Node 22 均过。
- 最近可见定时 [50931665705](https://github.com/blrbiran/issuemd/actions/runs/50931665705) 与手动 [50757866530](https://github.com/blrbiran/issuemd/actions/runs/50757866530) 是旧提交，不代替当前推送验证。

## 等人的事（当前）

0. **待人工审查的推送与远端 CI**：按本轮授权尝试一次 `git push origin main`。自动模式判定待推内容可能包含仓库外的测试反馈细节并拦截；未重试或绕过。先人工审查 `git diff origin/main..main` 的交接、规格与测试内容是否适合对外发布，再决定是否手动推送。本轮尚无远端 CI；推送后按其实际 SHA 逐 job 查 Linux `test`、原生 `windows`、`node-min`，定时和手动另查。
1. **测试者**：复测 #471–#474、#477–#484、#486/#487；#475/#476 的安全指引已调整，原子追加多条／同时追加复核与判据的产品接口未做。旧 #451、#468 在最新副本为已修，#132、#203 仍撤回，#285 延后。不代改反馈文件。
2. **真实迁移与发布**：主反馈副本仍缺原伴档及导出。按原名带齐先 `issuemd check FILE`，再 `issuemd compact FILE --closed-records --dry-run`，核对确有迁移项且所有跳过可解释，才讨论发布 0.2.0；第二阶段退役旧外移入口及 W274 继续等真实迁移。
3. **不做**：不扩大完整 CommonMark、原生 Windows 批量框架、无凭据的旧编号重建及缺根帧/缺伴档时强行部分发布。

## 后续切片：引用边界与空迁移性能（已合入本地）

- **状态。** 已从 `fix/reference-boundaries-compact` 提交并快进合入本地 `main`，重建全局 CLI。本次没有推送或发布；第二十四轮远端推送 CI 已绿，不能代替本切片尚未运行的远端验证。对照构建 `.dist-reference-compact-base` 与 `.dist-reference-compact-reviewed`。
- **编号（P2）。** `src/ledger-search.ts` 的 `scanProse` 让跨行跨度所在的行以同一代码遮罩解析来源和引用，关闭反引号不再在后续散文里重新配对。配对之外的字面反引号不拦引用读取，仍不放松 hash 修复的写入限制。单条／清单回归：可见 `#2` 报 W271，新条目取 `#3`；真的代码或纯外部引用不占 `#2`。修正所影响的段落才需要旧视图的补充保号：`historical` 与可见来源分开，能使取号避让和保护 W282，但不会伪造 W271、发 `skipped` 或授权回填／退休。独审发现的来源分叉、注释／属性和无关段落重复扫描均已处置。规格 `docs/spec.md` §4.4。
- **空迁移。** `legacyRecordAttachmentIds` 和 `planClosedRecords` 按快照归集附件和已知阻塞；只为真正可能收拢或还需详细检查的行进入旧流程。250 条没有迁移项的关闭行从 251 次解析降到 1 次；有一个无主 W273 时从 252 次降到 1 次，仍报 250 项跳过。三对交错、Node 24、同一合成夹具：100／400／1,000 行中位墙钟 135→89／512→94／2,391→102 ms；1,000 行 CPU 2,620→110 ms，峰值 RSS 282→75 MiB，预演 JSON 逐字一致。这是无迁移项的改进，不代表真正搬迁同样提速。
- **验证。** 候选及合入后全量均 4,016 过／6 跳过／0 失败；合入前 win32 策略模拟 3,245 过／767 跳过／0 失败；合入后类型检查、Node 24／22 默认黄金各 9,346/9,346、CI 同款绝对增长门槛通过（本机负载较高）。合入前相对增长门槛通过。三份真实副本 48 项读比较、六次 `adopt`／`compact` 预演与基线逐字一致。隔离夹具已实际验证批量新建避让、迁移后读回及幂等；#1 缺子帧时只迁 #2，坏行与无工作行逐字不变。
- **离线交付预检。** 从候选源文件的隔离副本运行现有 `scripts/pack-consumer-check.mjs`：本地离线 pack、install、TypeScript `node16` 消费者及包导出边界均通过。用安装后的包内 CLI 跑通 W271 → 取 `#3` → 旧关闭记录迁移 → 判据读回 → 再预演无变更；技能示例门禁也通过。不代表真实台账迁移完成，未发布。
- **边界与后续。** 不放松缺根帧或整个伴档时的发布门，不重写真正搬迁路径或完整 Markdown。最新反馈副本仍缺原伴档与导出：162 项 E134、34 项 W278，`compact` 在旧构建与合入构建都 exit 3，提示缺伴档并零写。等测试者带齐原件，在副本上先 `check`，再核对 `compact` 的实际迁移项和跳过；通过后才讨论 npm 发布和退役旧入口。未改测试者台账。

## 回执来源与参数契约（第二十五轮）

- **输入。** `src/input-text.ts` 严格验证捕获到的 UTF-8 bytes，不把无效序列替换后写回；真实的 U+FFFD、既有 BOM/CRLF 及 token 字节不变。`close --note-file` 的 I/O 错误分开报告。含伴档的 `new --criteria-file` 延迟返回内容错误直到 archive witness 和预演摘要已核对；合法的旧预演绑定的输入变动仍 exit 4。
- **读取。** `expandRecordsForRead` 为原账行与合成插入点分开投影；`readRecords`、`projectIssueLines` 用原始字节快照、真实 ledger 行和伴档来源。缺 record 根时出 `recordUnavailable` 和 `closeNotesComplete: false`，不以「没有正文」取代；坏成员独立诊断。`CloseNoteJson.line` 改可选，记录内给 `recordPointerLine`；归档 `criteriaBlocks` 给 `archiveFile/payloadLine`。混合旧附件仍运行原有合并自证，不保证这条例外只有两次解析。
- **用法。** 共同 token 层拒绝重复布尔与 `--dry-run` 混 `--if-unchanged`；closed-records 非法 token exit 2、合法陈旧 token 仍 exit 4。目标模式校验不能被输入错误分支吞掉。`body --append` 遇判据给单项 `criteria --add-item ... --dry-run`，不引导整块替换；不加批量 API。`archive-index-config.ts` 只承认可见独立配置，仍服从环境覆盖。
- **本地门禁。** 候选和合入后全量均 4,057 过／6 跳过／0 失败；合入前 win32 策略模拟 3,278 过／775 跳过／0 失败，合入后类型检查、Node 24／22 默认黄金各 9,346/9,346、CI 同款绝对增长门槛通过；候选相对增长通过。旧契约测试先按批准修订；后续默认全量仅规划器纯度测试在本机超过 5 秒，串行复跑 Bun `--timeout=20000` 全绿，未改 CI。
- **审阅与对比。** 规格和实现各有独立审阅，处置在规格末节。黄金只重录 87 个案例 × 两平台，五个案按新用法改变退出码，所有落盘结果不变。三份真实副本 51 次读对照中 43 次逐字相同，余八次仅补原账 W278；六次预演逐字相同。测试者材料仍不足，不能代替真实迁移。离线打包与 TypeScript 消费者通过；包内 CLI 冒烟确认非法字节拒绝、原账快照、复核 record 指针及归档判据位置。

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

## 伴档证据与 Markdown 边界（第二十四轮，上一轮）

- **编号。** `issue-allocation.ts` 的 `archivedIssueOwners` 按精确 issue 归属收集伴档帧，不提高取号起点或把已用号写作 `skipped`。单条、清单、显式回填、W271/W282 和 retirement 候选复用。`archive-claims.ts` 的 `issueArchiveHistoryProblem` 对严格入口验证活 record → 成员 → 正文 evidence，不追逐孤立载荷。`write/archive-reads.ts` 与 `reviewed-ledger.ts` 绑定单条证据内容并在应用中保护实际目录项；缺档的普通读写策略未扩大。
- **迁移。** `closed-record.ts` 的 `resolveRecordFrames` 供 W278 与 `compact --closed-records` 共用；迁移验证物理帧、最终成员和计划的伴档身份。缺记录／成员或记录挂在共享行时，预演点名跳过，显选 exit 3。验证前已存在的全局发布门保持，某一坏指针仍可能阻止其他项实际发布。应用后不回滚已经发布的伴档帧。
- **Markdown。** `scan.ts` 的 `nextTickClosers` 区分转义后的开头与原始关闭串；W202／修复识别已读过的跨行关闭符，注释和标签不把载荷反引号当成开头。空列表项首块和空白隔断由 `container-prefix.ts` 给出，`containerFacts` 把空项起点供代码跨度扫描使用。注释的同一行扫描不为每个注释重扫尾部。
- **本地门禁。** 合入前后类型检查均通过；全量 4,007 过／6 跳过／0 失败，Node 24／22 默认黄金各 9,346/9,346；win32 策略模拟 3,238 过／765 跳过／0 失败（本机 Bun 单测超时 20 秒；没有改 CI 配置）。合入后 CI 同款绝对增长最大档 `check`／`list`／`close-dry`／`body-all-open` 分别 1,034／886／3,004／1,005 ms。
- **审阅与对照。** 一次独立规格审阅、归档与 Markdown 两次独立代码审阅，处置见规格末节。黄金只重录 6 个案例 × 两种平台策略的伴档输入摘要，清单与输入不变。三份真实副本 48 项读取、三个 adopt 预演逐字相同；compact 预演分别指出 32、17、0 项跳过，均无真正迁移项。性能：独立最后一次相对及绝对增长四命令全档通过；早先本机负载下 `list` 两档超相对门槛，五对交错复测墙钟 1.01–1.04×、CPU 1.00–1.06×。8,000 个带反引号的同行注释微基准从审阅后约 7.6 秒降到约 3.3 毫秒（合成压力夹具，非端到端 CLI 指标）。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

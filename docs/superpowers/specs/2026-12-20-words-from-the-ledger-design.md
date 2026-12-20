# 词从台账来；一个角色一个小节（第十二轮）

日期：2026-12-20。前置：`2026-12-20-ledger-language-design.md`（第十一轮，两层规则）。
来源：测试者 #426（判据 3 未过）、#430、#431；开发侧顺着 #430 的根因查出的同类写入缺陷（§1.1）。

## 0. 问题

第十一轮定了两层规则：CLI 的叙述只用英文；指称台账里东西的词按台账拼写。规则本身没有问题，但有两处「靠人记」的缝：

1. **生成文字的函数可以不知道台账是哪种语言。** 14 个生成函数把 `ZH_VOCABULARY` 写成默认参数，`PreparedPublication.vocabulary` 是可选字段。漏传时静默写中文——「未声明的台账是中文」这条只该在 `ledgerVocabulary` 里的规则，被抄成了 15 份默认值。#430 是其中一处。
2. **词表里的小节拼写有两种用途却没有区分。** `vocabulary.sections.X` 既用来写新标题（正确），也被消息直接拿来称呼已经存在的小节（应该用 `sectionName`）。#431 是后者的漏网。

另有一处规则缺口：**一个角色出现两次时，修复路径不完整。** 第十一轮让任一拼写的同角色标题都算重复（E112），但附录的重复是 W266（警告），adopt 的「已规范」只看 error，于是对重复附录说「已是规范台账」；台账同时有别的错误时，转换路径又只读第一个附录、第一个正文、第一个怎么用，后面的内容判为「会丢失」而拒绝（#426 判据 3）。正文、怎么用的重复也是同样的拒绝。

本轮不逐个补洞，而是让两条缝在结构上合上，并把「重复小节」的修复补成一条完整路径。

## 1. 词从台账来（#430 及同类）

### 1.1 已确认的缺陷

去掉默认值后编译器指出的漏传点（8 处），按后果分：

| 位置 | 后果 | 复现 |
|---|---|---|
| `edit-plan.ts` 的 `archiveHeading(id, next)`（`rename` 改保留正文标题） | 英文台账写出 `### #1 T（已关闭，正文保留）` | 已复现 |
| `commands/archive.ts` 的 `ARCHIVE_HEADER(target.ledgerName)`（`archive --adopt`） | 英文台账的伴档文件头写成中文 | 代码确认 |
| `compaction.ts` 的 `closeNotePointerLabel(...)`（`compact --close-notes`） | 英文台账写中文指针标签 | 代码确认 |
| `write/planners/sync-criteria-items.ts` 的 `serializeCriteriaItemsRecord(...)` | 英文台账写中文判据条目记录 | 代码确认 |
| `write/executor.ts` 的 `archiveFrameSummary` | 预览摘要的帧标题与实际写入不一致（#430） | 测试者复现 |
| `evidence-workflow.ts:342` 的布局哈希 | 英文台账的证据移动令牌按中文帧标题算（只影响令牌） | 代码确认 |
| `archive-file.ts` 的 `prepared.vocabulary ?? ZH_VOCABULARY` | 字段可选导致的兜底 | — |

### 1.2 规则

- **生成函数的词表参数一律必填**：去掉 14 个默认值；`PreparedPublication.vocabulary` 改为必填。调用方从台账取（`ledgerVocabulary(lines)`，或手上已有的 `words`）。
- **`ZH_VOCABULARY`/`EN_VOCABULARY` 只在 `src/vocabulary.ts` 里被引用。** 门禁并入 `tests/tools/vocabulary-literals.test.ts`（同一个 AST 遍历）：其他文件出现这两个标识符即失败，零额度。`VOCABULARIES[lang]` 仍可用——它要求调用方拿出一个 `Lang`，不是默认值。
- 现有的约 20 处直接引用按性质处理：
  - **规则本身属于词表的**（旧台账的状态默认值、起始状态词表 `STATUS_CLASSES`、英文/中文开账提示里的占位标题）：在 `vocabulary.ts` 导出具名值（如 `LEGACY_LANG: Lang = "zh"` 与 `VOCABULARIES[LEGACY_LANG]`；状态默认值的组装留在 `statuses.ts`，取 `VOCABULARIES.zh` / `VOCABULARIES.en`）。
  - **解析器借用的格式**（拼一个 `**验收判据**` 让 `bodyLabels`/`criteriaItemsFromBlock` 把一段文字当作判据块读；拼 `## 索引/## 已关闭/## 正文` 骨架把片段当台账读）：在 `vocabulary.ts` 导出 `PARSE_FRAME`（`criteriaHead`：判据标签行；`skeleton(roles)`：小节骨架行），语义是「解析用的固定框架，与任何台账的语言无关」。这类用法不产生用户可见文字，结果与语言无关（两种拼写都被读）。
  - **消息里的建议**：用台账拼写。`write/append-edit.ts` 的轮次标签改名建议、`ledger-edit.ts` 的 `relabelAdvice` 默认目标、`write/review-note.ts` 的示例标签，改为从调用处传入台账词表；`review-note.ts` 的两条拒绝改为只举台账语言的例子。
  - **跟随正文现有拼写的**（`reopen-workflow.ts:199` 按正文里已有的判据标签选拼写）：改用 `spellingsOf`/`VOCABULARIES` 按标签反查语言（新增 `vocabularyOfLabel(label)`，词表里一处定义）。
- `ledger-search.ts` 的 `EVIDENCE_PREFIX`、`write/planners/new-manifest.ts` 的批量片段骨架改用 `PARSE_FRAME.skeleton`。

### 1.3 行为

- 中文台账（含未声明的旧台账）：逐字节不变。
- 英文台账：上表各处改为英文；证据移动的预演令牌变化一次（旧预演 exit 4，重新预演即可）。
- 半英文台账（英文声明、中文结构）：生成文字按声明语言（英文），与第十轮 D6 一致。

## 2. 消息里称呼小节只走 `sectionName`（#431）

### 2.1 规则

`vocabulary.sections` 只有一个用途：**写一个新的 `## ` 标题**。称呼已存在（或可能存在）的小节，一律 `sectionName(ledger, role)`（有实际标题用实际标题，没有时用台账语言的拼写）。

- `vocabulary.ts` 新增 `sectionHeading(words, role) => "## " + words.sections[role]`，所有写标题的地方改用它。
- 词表字段 `Words.sections` 改名为 `Words.sectionTitles`（台账对象的 `ledger.sections` 是小节数组，同名会让门禁只能猜类型）。
- 门禁（同一个 AST 遍历）：属性访问 `.sectionTitles` 只允许出现在 `vocabulary.ts`（不计数）与具名白名单里，精确计数：`ledger.ts`（`sectionName` 的回退、角色正则）、`adopt.ts` 与 `start-ledger.ts`（按词表生成整套结构）、`foreign-spellings.ts`（比对另一种拼写）。其余文件写标题用 `sectionHeading`，称呼小节用 `sectionName`。

### 2.2 要改的消息（#431 与扫描所得）

`write/planners/sync.ts` 的 guide/状态标记报错（4 处）与 blank-lines 报告、`write/planners/close.ts` 已关闭行 `--note` 的附录围栏报错、`close-workflow.ts` 的「表缺失」、`reopen-workflow.ts`/`write/planners/issue.ts`/`write/planners/body.ts`/`write/planners/sync.ts` 的「小节缺失」、`commands/read.ts` 的 `list --all` 分组标题、`expunge.ts` 的 `--to` 拒绝（它称呼的是**另一本**台账，按那本台账的 `sectionName`）。

「缺失」类消息在小节不存在时 `sectionName` 本就回退到台账拼写，输出不变；统一走它是为了只有一种写法。

### 2.3 行为

纯中文、纯英文台账：逐字节不变（实际标题就是词表拼写）。半英文台账：消息改为实际标题，与 `check` 一致。

## 3. 一个角色一个小节：重复小节由 adopt 合并（#426 判据 3）

### 3.1 规则

**同一角色的多个 H2 小节（任一拼写），在 adopt 里视为一个小节：内容按文档顺序接在第一个之后，后面的标题去掉。** 一处实现，两条路径（早退的就地修复与完整转换）共用。

- 适用角色：怎么用、索引、已关闭、正文、附录。
- **状态口径除外**：两张状态表是词汇本身有歧义（同一个词可能分属两类），不能机械合并；维持现有拒绝（`the status declaration is invalid … duplicate ## 状态口径 section`）。
- 只合并「结构小节」：被 fence/注释/raw HTML 遮住的标题不是小节（与 `scanHeadings` 一致），不动。

### 3.2 实现

`adopt` 入口处一个前置步骤 `mergeDuplicateSections(ledger) → { lines, origin, merged }`：

- 按 `withRoles` 的角色收集 level-2 小节；对每个出现 ≥2 次的角色（状态口径除外），把第 2 个起的小节正文（标题行之后到小节末尾，去掉首尾空行）移到第一个同角色小节的末尾（与原内容之间一个空行），删掉这些标题行。
- `origin[i]` 是输出第 i 行来自的源行号（1 起），与 `fixSeparators` 的 `origin` 同构；adopt 里所有「source L」都经 `sourceLineOf` 复合这张表，报告与 decision 的行号仍指向用户的文件。
- 返回的 `merged` 列表进报告：`merged duplicate sections: ## 附录 (L64) into ## Appendix (L62)`（英文叙述，标题按原文）。
- 有合并时重新 `parseLedger` 合并后的文本，之后的 precheck、早退、转换都在合并后的台账上进行。复杂度 O(行数)，只在有重复时多一次解析。

早退路径因此对「只有重复附录」的台账产出合并（再叠加 §9 的改拼写），而不是「已规范」；转换路径不再因为第二个附录/正文/怎么用的内容而拒绝。

### 3.3 「已规范」的报告要诚实

早退时如果合并与改拼写后的台账仍有 `--strict` 会失败的警告（`diagnostic-classes.ts` 的 integrity 类，即 `strictFailure` 判定），报告不再只说 `already a canonical ledger`，而是：

`the structure is canonical (check: 0 errors); N warning(s) remain that adopt does not fix — see issuemd check FILE`

只计数，不复述每条（`check` 负责）。没有这类警告时文案不变。

### 3.4 诊断给出下一步

- E112 `Duplicate section`（状态口径除外）与 W266 的重复附录（不含「被遮住」的 W266）加 `next`：`preview the merge with issuemd adopt FILE --dry-run`（`FILE` 用现有 `LEDGER` 占位，由渲染层按真实路径引用）。
- 写命令拒绝重复附录的三处（`close-workflow.ts:508`、`ledger.ts:2068`、`ledger-edit.ts:2053`）同样附上这一步。

### 3.5 为什么不统一成 E112

E112 挡住所有写入（行读不准）；重复附录只让「写到哪个附录」不确定，挡 `new` 之类无关写入是过度。码按后果区分，修复路径统一（都指向 adopt）。W266 同时承担「附录被遮住」的含义，那一半与重复无关。

### 3.6 为什么不让 adopt 对规范台账幂等、取消早退

实验（第十二轮，临时构建）：黄金语料 3,280 个台账输入里，2,329 个会早退；关掉早退后其中 1,836 个被转换改写（如怎么用表格被换成当前模板）。让转换真正幂等是大工程，收益只是删掉一个判断；不做。

## 4. 兼容与验证

- 黄金：中文用例预期零差异；英文台账上 §1 涉及的用例、含重复小节的 adopt 用例、E112/W266 带 `next` 的用例按审计重录，逐例分类写进提交说明。
- 三份真实台账：`check` 逐字相同；`adopt --dry-run` 只有 §3.3 的报告句子可能变化（真实台账有 W278 这类 integrity 警告）。
- 增长门禁：adopt 的前置步骤只在有重复时多一次解析；对上一版 main 跑 4 项。
- 门禁：`vocabulary-literals` 扩展的两条（标识符、`.sections`）各有一条「故意违规会被抓到」的自测。

## 5. 不做

- 半英文台账本身的消除（W293 已指向 adopt）。
- 让 adopt 转换幂等（§3.6）。
- 合并重复的状态口径（§3.1）。
- #285 结构化关联（仍延后）。

## 6. 独立审阅后的修订（2 阻断、8 重要、5 次要，全部处理）

- **B1（合并要成为 planner 与 adopt 共用的基准台账）。** `mergeDuplicateSections` 放进独立模块 `src/merge-sections.ts` 并导出；`write/planners/adopt.ts` 先算合并结果，之后**所有**不变量（源台账 error 门、`closeNotesPreserved`、`inventoryExpungeTo`、保留号归属、`lostArchiveMarkers`）都以合并后的台账为基准，用户原文只用于 diff；`adopt()` 接收合并后的文本与 `origin`。理由：`close-notes.ts` 在 `appendices.length !== 1` 时把附录里的 close note 帧都判为 problem，以源台账为基准会让修复路径本身被拒。补用例：重复附录 + 附录里有 close note。
- **B2（移动开放块会吞掉后面的标题）。** 被移动的内容（以及接收它的第一个小节的末尾）若结束在未闭合的 fence/注释/raw HTML 里，拒绝合并（exit 3，`lost-content` 类），提示先闭合；合并后断言：H2 标题序列 = 合并前的序列去掉被删的重复标题。
- **I1、I2（`serializeArchiveFrame` 中文包装、`PreparedPublication` 事后赋值）。** 已在实现中处理：`serializeArchiveFrame(frame, vocabulary)` 必填（删掉 `In` 变体），只做校验的 4 处改用 `assertArchiveFrame`；`prepareArchiveForPublish(path, vocabulary, …)` 入参必填，`PreparedArchive`（读路径）不再带词表，模拟追加的 `archiveAfterAppend`/`framesAfterAppend`/`reuseAfter` 显式收词表。帧身份不含标题，伴档哈希不变（审阅已核对）。
- **I3（门禁可绕过）。** 门禁同时禁止 `VOCABULARIES.zh`/`.en`/`["zh"]`/`["en"]`。词表新增 `LEGACY_LANG`（未声明 = 中文，唯一定义处，`ledgerLanguage` 也用它）与 `MARKED_LANG`（`begin english` 声明的语言），`statuses.ts`、`start-ledger.ts` 改用 `VOCABULARIES[lang]`。`PARSE_FRAME` 带 `lang`；`ledger-search.ts` 与 `new-manifest.ts` 的伪台账骨架合成 `ledger.ts` 的一个 `parseAsBody`（若两处的参数差异使合并反而变复杂，则只共用 `PARSE_FRAME.skeleton`，在实现提交里说明）。
- **I4（判据块头两种写法）。** 先用单元测试比对 `**验收判据**` 与 `**验收判据**：` 作头时 `bodyLabels`/`criteriaItemsFromBlock` 的结果；等价则统一为一个 `PARSE_FRAME.criteriaHead`，不等价则保留两个具名值并注明差别。
- **I5（`strictFailure` 不存在）。** 实现时的定稿：报告写两行——`the structure is canonical (check: 0 errors); nothing to convert` 与 `N warning(s) remain that fail --strict and adopt does not fix; see issuemd check FILE`（FILE 由 planner 按真实路径渲染，`--report` 文件里也是路径）；只计台账文本（`checkParsedLedger` 不读伴档），伴档类警告（W278 等）是 check 的事，不在 adopt 的范围。原条： `diagnostic-classes.ts` 导出 `strictFailures(warnings)`，`check --strict` 与 adopt 共用。§3.3 的计数在合并、改拼写之后的台账上算，排除已经在报告里单独说过的 W225（它有自己的一行）。文案：`the structure is canonical (check: 0 errors); N warning(s) remain that fail --strict and adopt does not fix — see issuemd check FILE`；W225 那一行与改拼写那一行照旧各自出现。
- **I6（重复附录的拒绝点不全、措辞四种）。** 所有拒绝点（`move-evidence.ts`、`close-workflow.ts` 的两处、`reopen-workflow.ts`、`ledger-edit.ts`、`ledger.ts`）改走一个 `duplicateAppendixProblem`，在那一处统一措辞并挂 `next`（adopt 预演）。
- **I7（`source L` 坐标）。** `adopt()` 内部一律以合并后的文本为工作文本，输出行号只经一个 `userLine()`（合并 origin ∘ 分隔行 origin）；测试断言合并用例里每个 `source L` 指向的用户行确实含被引用的文字。
- **I8（`APPENDIX_AUTO` 的位置有语义）。** 规则：第一个附录的行原样保留；从重复附录移过来的内容里，可见的 `APPENDIX_AUTO` 行去掉（它只表示「issuemd 建的附录，空了可以删」；合并后的附录是否算 issuemd 建的，以第一个附录为准——第一个没有时不加，宁可不自动删用户内容）。补测试。
- **M1。** `ledger-edit.ts:478` 与 `reopen-workflow.ts:199` 共用 `criteriaVocabulary(label)`（不叫 `vocabularyOfLabel`，避免与 `vocabularyOf` 混淆）；`relabelCommand` 的引号判断改为「是普通词就不加引号」（`/^[\p{L}\p{N}_-]+$/u`），不再和中文判据词比较；`relabelAdvice` 的默认值删掉。
- **M2。** `statusBlockLines` 的 `entries = DEFAULT_STATUSES.entries`、`ledger-search.ts` 的 `statuses = DEFAULT_STATUSES.classOf` 两处默认值一并改为必填（若调用方都已传值则直接删默认）。
- **M3。** §2 门禁按「任何名为 `sectionTitles` 的标识符或字符串键」计数（覆盖解构与 `words["sectionTitles"]`）。漏列的写标题点（`sync-criteria-items.ts`、`move-evidence.ts`、`close-workflow.ts` 两处、`close.ts`、`closed-record.ts`、`ledger-edit.ts`）一并改用 `sectionHeading`；`close-workflow.ts` 用 `sectionName` 写新标题处改为：有实际附录标题时沿用它（这是「接在已有附录后」）、新建时用 `sectionHeading`。`adopt.ts` 整个文件在白名单内是有意的：它按词表生成整套结构，消息里的小节名用的是转换后的拼写。
- **M4。** 含重复小节（E112）的台账，合并后可能直接是规范台账而走早退，只删一个标题，比今天的完整转换改动小；黄金里这类用例的输出会变，审计时单列。
- **M5。** §1.1 的「8 处」指编译器报出的 8 个调用（`compaction.ts` 两次），表按位置列 7 行。

## 7. 代码审阅后的修订（0 阻断、3 重要、7 次要）

- **I-1（被注释/raw HTML 遮住的标题当了宿主，唯一可见的附录被删）。** 只合并渲染可见的 H2；被遮住的标题不参与（W262/W292 照旧报它）。补测试。
- **I-2（拼接处造出新的 W292）。** 搬来的内容后面若紧贴非空行，先补一个空行；`mergedInput` 另加守卫：合并后被遮住的结构标题数不得多于合并前，否则拒绝。补测试。
- **I-3（planner 对无重复台账也改了守卫顺序、白跑转换）。** `mergedInput` 导出，planner 先合并、再做原来的「结构错误 + close note」守卫与 `--report` 检查，然后把合并结果交给 `adopt()`（`options.merged`）；`AdoptResult.source` 去掉。无重复的台账与改动前同序、同消息。
- **次要，已做：** `push(...own)` 改为逐个 push（十几万行不再栈溢出）；被移动行用 `Uint8Array` 标记（O(n)）；加守恒证明 `mergeConserves`（输出非空行多重集 = 输入减去声明删掉的行，O(n log n)），与 H2 序列检查一起，失败时拒绝并请手工合并。
- **次要，接受的限制：** ①宿主按文档顺序取第一个；附录在正文之前时，合并后的附录仍在那里（`check --strict` 无告警，属布局，不是错）。②`ledger.ts` 的 strayRows 消息（W225/E124 里的 `Index/Closed`）与 `adopt.ts` 的「move the issue rows under ## …」仍用词表拼写：前者在解析过程中、小节角色尚未定，后者说的是转换后的目标结构；只在标题拼写与声明语言不一致（已有 W293）时与实际标题不同。③门禁只按标识符计数，挡不住 `sectionHeading(…)` 被误用于称呼已有小节，也挡不住 `vocabularyOf(undefined)` 这类隐式取中文；现有用法已逐处核对。

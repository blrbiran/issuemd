# issuemd 规格（v2）

> **一句话**：`lilmd` 让 agent 便宜地读一节；`issuemd` 让「状态表、正文、判据」三处在**结构上不可能对不上**。
> **形态**：CLI（只做台账，**不是** lilmd 的超集，见 ADR 0006）+ skill。单文件、纯 Markdown、零运行时依赖。
> **参考现场**：`orca_archived_files/issue-20261023.md`（2108 行）与 `cafe_dogfooding/issue-20261119.md`（2701 行），均为真实台账，仅作设计参考，**不进入测试夹具**。
> 本文所有数字均为本机实测，命令见附录 A。

## 1. 结论

### 1.1 五句话

1. **格式已经收敛到三个结构缺陷上。** 两份台账自发长成「表定状态 + 按编号放正文 + 已关闭只留判据」，但都靠人肉纪律守，而其中一份已经守不住。
2. **漂移不是手误，是结构必然。** cafe 实测 **15/15** 条开放项的正文标题与索引摘要不相等、**60/61** 条已关闭项的摘要在两表之间不相等。它们源于「同一事实存了多份」。
3. **只有一种格式。** 不做兼容层，不做运行时 `migrate`。旧台账由 agent 一次性转写，此后只认 canonical；转写工具 `adopt` 只做机械改动并输出待决清单。
4. **cafe 已经用 2701 行证明「关闭不删正文」会烂掉。** 其「怎么用」写的是「只改状态总览那一行；正文不动」，于是 13 条已关闭 issue 的正文永久堆积。orca 的「怎么用」写的是「closed？删掉那一块」。两份台账在关闭语义上互为反例，规范格式取 orca 的方向。
5. **写路径不能照抄 lilmd。** lilmd 0.5.0 实测有 7 个会**静默改错**的行为（BOM 吞标题、fence 内 `#` 被改写、重复标题只改第一个、CRLF 混写、stdin 文案说谎、`promote` 造两个 H1、无表感知）。issuemd 拷贝其代码后逐个修掉。

### 1.2 一句话记忆

> **表是索引，正文是记录，判据只存一份，计数从不落盘。**

### 1.3 不做什么

- **不做兼容层。** 不识别 L1/L2，不支持双语义，不保留 `--layout`。`check` 只认 canonical。
- **不做 SQL 写入层。** mdsql 的 `rewrite_table()` 改一行会重写整张表（列宽重排、行内代码退化、CRLF 归一）——反面教材。
- **不引入新文件格式。** 台账仍是一个 `.md`，仍能被 `lilmd` 和 `cat` 读。
- **不做多文件台账、GitHub 同步、服务端。**
- **不接管 handoff。** handoff 是自由文本。

---

## 2. 实测：缺陷与协议矛盾

### 2.1 同一标题存两份或三份，必然分叉

cafe 实测（当前文件）：

| 比较 | 不一致 | 总数 |
|---|---|---|
| 开放项：正文 H3 ↔ 索引摘要 | **15** | 15 |
| 已关闭项：已关闭表摘要 ↔ 索引摘要 | **60** | 61 |

```text
#65  索引摘要: loopback 免 token 且不校验 Origin/Host
     正文 H3 : P0 安全：loopback 免 token 且不校验 Origin/Host，任意网页可 POST /api/orders、/api/baristas、/api/shutdown（CSRF + DNS rebinding）
```

**根因是列语义被写坏**：索引第 4 列在写「短标签」，正文 H3 在写「完整描述」。两者职责不同，于是永远不相等。规范格式的解法不是放弃等式，而是**让两处存同一个字符串，显示时截断**（见 S2）。

对照：orca 的 16 条开放项正文标题与索引摘要 **0/16 不一致**——因为它两处存的是同一份。差别不在纪律，在结构。

### 2.2 计数写进标题，选择器跟着漂

orca 有 **12** 个标题含 `（N）`：`## 待处理（16）`、`### 已修（212）`、`### 决定不改（7）`…

代价有两层。**第一层，计数会错**：按编号数（不是行数）重算，`已修` 声明 212，实际 **211**。作者纪律很好，只错这一处——但只要计数写在标题里，就永远有这一处。

**第二层，标题变成不稳定选择器**：

```bash
lilmd issue-20261023.md "/^待处理（13）$/"   # 当时 13
lilmd issue-20261023.md "/^待处理（31）$/"   # 后来 31
lilmd issue-20261023.md "/^待处理（50）$/"   # 后来 50
```

每次计数变化，所有引用它的文档都得改；不改不报错，只是悄悄读不到。

### 2.3 冗余的第二张全量表 = 48 个额外漂移点

cafe 的「状态总览」是全量 76 行，而「已关闭」表另有 61 行。61 条已关闭项在两处各存一份摘要，实测 **60/61 已不一致**。已验证：索引中 `已修` 的编号集合与已关闭表**完全相等**——第二张表不携带任何新信息，只是一个手工维护的重复视图。

orca 恰好相反：`## 待处理` 只放 16 条开放项，与已关闭表**零交集**，因此 0 不一致。

### 2.4 无分隔行的管道块，渲染层直接坏掉

orca 有 **11** 个管道块（**90 行**）缺 `|---|` 分隔行，**包括整个「待处理」区和 `已修` 的前五个续块**：

```bash
pandoc -f gfm orca/issue-20261023.md -t html | grep -c '<table'   # 17
pandoc -f gfm orca/issue-20261023.md -t html | grep -c '^<p>|'    # 11
```

渲染结果是它们被合并成一段 `<p>`，内容夹着字面 `|`。cafe 的 44 个管道块全部合法。

### 2.5 两份台账的成文协议互相矛盾

| 台账 | 「怎么用」原文 | 后果 |
|---|---|---|
| cafe 第 25 行 | `改某条状态 → 只改「状态总览」那一行；正文不动` | 已关闭项正文永不删除，已堆积 **13** 条 |
| orca 第 25 行 | `改某条状态 → lilmd set / lilmd insert，然后 node check-issues.mjs` | 关闭时删正文（`check-issues.mjs` 报错文案即 `closed? delete the block`） |

cafe 的 13 条孤儿正文（#56–#60、#65–#70、#75、#76）不是手误，是照协议执行的结果。**规范格式取 orca 方向，并把「已关闭项不得有正文块」提升为 error（E111）。**

### 2.6 三个必须记住的口径

| 口径 | 事实 | 写错的后果 |
|---|---|---|
| **按编号计数，不按行计数** | 一格可写多号：`\| 20, 24, 29, 38, 40, 55 \|` 是 6 个编号 | 按行算会把 5 个合法小节全部误报 |
| **解析单位是「管道块」，不是「GFM 表格」** | 无分隔行的块没有表头——把首行当表头，会把 16 条待处理读成 12 条 | 直接漏掉 4 条 |
| **索引与已关闭表编号集合必须不相交** | 唯一格式，唯一规则 | 套错会把冗余当合法 |

### 2.7 一条勘误

本规格 v1 曾写「orca 手写了 46 行 `check-issues.mjs` 去守它」。实测：该脚本在本仓库根目录（`check-issues.mjs`，60 行，未纳入 git），只认 orca 一种布局，覆盖 5 条规则。它作为实现期参照，P5 后删除，由 `issuemd check` 取代。v1 附录 A.8 的覆盖率对照表随之作废。

---

## 3. 规范格式（canonical）

设计目标：**让 2.1–2.4 的四类缺陷在结构上无法表达**。

### 3.1 六条结构决定

| # | 决定 | 消灭了哪个缺陷 |
|---|---|---|
| **S1** | 索引表**只放开放项**；已关闭项只存在于「已关闭」表 | 2.3 |
| **S2** | **摘要与正文 H3 存同一字符串**（trim + 压缩空白后逐字相等），显示时截断；`rename` 一次事务同改 | 2.1 |
| **S3** | **计数不出现在任何标题里**；`## 索引`、`## 已关闭` 是固定标题 | 2.2 |
| **S4** | 表摘要写**稳定标签**（是什么），进展写正文；判据只存一处 | 2.1 |
| **S5** | 所有表格必须有 `\|---\|`；`sync --fix-tables` 可修 | 2.4 |
| **S6** | 正文块内**不得出现任何 Markdown 标题**，一律用 `**标签**`；只读取段用 `show --label` | 层级唯一；通用命令已删（ADR 0006），正文由台账写命令维护 |

### 3.2 骨架

```markdown
# <Project> Issue 台账

> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。
> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`

## 怎么用

<!-- issuemd:guide:begin -->
（工具生成的命令表；`issuemd sync --guide` 重写此块，块外文字不动）
<!-- issuemd:guide:end -->

## 状态口径

<!-- issuemd:statuses:begin -->
| 状态 | 分类 |
|---|---|
| 未决 | open |
| 部分解决 | open |
| 观察 | open |
| 已修 | closed |
| 延后 | closed |
| 决定不改 | closed |
| 不是缺陷 | closed |
| 范围外 | closed |
| 撤回 | closed |
| 并入 | closed |
| 未分类 | closed |
<!-- issuemd:statuses:end -->

## 索引

| # | 状态 | P | 摘要 |
|---|---|---|---|
| 65 | 未决 | P0 | loopback 免 token 且不校验 Origin/Host |
| 31 | 部分解决 | P1 | Thread 事件热路径逐条同步落盘 |

## 已关闭

| # | 状态 | P | 摘要 | 判据 |
|---|---|---|---|---|
| 6 | 已修 | P3 | 心跳测试钩子 + fake Codex interrupt-before-waiter | `70e0b26`：全量连续多轮 276/276 |
| 1–199 | 决定不改 | | 无记录 | 早期关闭，编号已退休 |

## 正文

### Issue 65: loopback 免 token 且不校验 Origin/Host

**现象**：…
**根因**：…
**期望**：…
**验收判据**：…

## 附录

（自由格式：复核记录、证据转录。不得出现 `### Issue N`。）
```

### 3.3 不变量

| 编号 | 不变量 | 级别 |
|---|---|---|
| I1 | 每条正文块在「索引」里有且仅有一行；每行有且仅有一条正文块 | error |
| I2 | 正文块按编号严格升序、编号唯一 | error |
| I3 | 正文 H3 标题 == 索引摘要（trim + 压缩空白后逐字相等） | error |
| I4 | 「索引」与「已关闭」编号集合**不相交** | error |
| I5 | 正文区不出现 `**状态**` 行 | error |
| I6 | 任何标题不含 `（N）` 计数；四位年份（19xx/20xx，如 `（2025）`）不算计数（第十二轮） | error |
| I7 | 所有管道块必须有分隔行 | error |
| I8 | 正文块内不出现 Markdown 标题 | error |
| I9 | 已关闭项的编号不出现在正文区 | error |
| I10 | 已声明的状态必须出现在与其分类对应的表中 | error |
| I11 | 「状态口径」受控块必须包含格式合法、名称唯一的一张状态表，并保留全部内置状态及其分类 | error |
| I12 | 附录区不出现 `### Issue` | error |
| I13 | 表格行的状态词应在该台账的词表内 | warn |

> 规范格式下 I6/I7/I8/I9/I11 均为 error，不降级——因为不再有兼容层。

### 3.4 为什么比 orca 更合理

orca 用「一个状态一个 H3 小节」表达分组，代价是**换状态要跨小节移动行**，而跨小节移动是最难做对的行级操作（重算计数、保持升序、处理合并）。canonical 用**一张表 + 状态列**：

- 换状态 = 改一个单元格（1 行 diff，无搬移）；
- 分组读 = `issuemd list --status 未决`（视图，不落盘）；
- 计数 = `issuemd counts --json`（计算，不落盘）。

**把「分组」和「计数」从文档结构搬进查询。** 这是本设计最大的简化。代价是单表变长（开放项通常 10–50 行，可接受）；已关闭表很长，但它只是判据仓库，用 `list --closed` 或 `grep` 查。

### 3.5 台账词表与语言（第十轮，设计见 `docs/superpowers/specs/2026-12-19-ledger-vocabulary-design.md`）

- **一个词表，两种拼写。** 所有格式词——H2 小节名、两张表的列名、状态表表头、正文四个标签、以及 issuemd 生成的文字（`**外移记录**`/`**Archive pointer**`、`### 关闭复核记录 #ID（D）`/`### Close review #ID (D)`、`### 关闭判据记录`/`### Closing criteria record`、`（全文已外移）`/` (full text in archive)`、`关闭时判据`/`Criteria at close`、`重开前的验收条件`/`Criteria before reopen`、保留正文标题后缀、归档帧标题等）——只在 `src/vocabulary.ts` 拼写一次（ZH 与 EN 两个实例）。代码按小节**角色**（index/closed/body/appendix/guide/statuses）比较，不比较中文字面；`tests/tools/vocabulary-literals.test.ts` 冻结其余源文件的 CJK 字面量个数，只降不升。
- **语言声明只有一处。** 台账在 fence 外有 `<!-- issuemd:statuses:begin english -->` 就是英文台账，否则是中文台账。写入按台账自己的语言拼生成文字；读取两种拼写都认（旧台账、混合台账照常读写）。英文拼写：`## How to use` / `## Statuses` / `## Index` / `## Closed` / `## Details` / `## Appendix`，表头 `| # | Status | P | Summary |`（已关闭表再加 `Criteria`），状态表头 `| Status | Class |`。`；` 是两种语言共用的条目分隔符。
- **英文声明、中文结构（2026-12-14 至第十轮的起始台账）。** 某个角色的英文小节不存在时，回退认它的中文小节；表头两种拼写都认。新 advisory **W293** 指出这种台账并给出 `issuemd adopt FILE --dry-run`：对已合规台账，`adopt` 只把结构（H2、两张表头、状态表头）改成英文拼写，正文与生成文字不动。
- **起始台账跟着输入语言走。** `new` 在空文件或 `--create` 时由词表生成起始台账（`starterLines`）：标题、`--criteria` 或 `--status` 含中日韩字符就用中文起始台账（中文状态词），否则用英文起始台账（英文状态词）。包里的 `TEMPLATE.md` 就是英文起始台账，测试保证它与生成结果逐字节相同；代码不再读取它。
- **`adopt` 的输出语言**：输入已声明就用声明的语言；未声明时默认英文，除非输入读起来是中文——H1/H2 标题、管道表表头格或状态格里有中日韩字符（H3 的 issue 标题不算）。英文输出用英文起始状态词，并把 `原状态：`、`**原表格判据**`、`**原表格列**`、`**原正文标题**` 写成 `Original status:`、`**Table criteria**`、`**Table columns**`、`**Original body title**`。本轮 `adopt` 的报告文字仍是中文（待办，见 handoff）。
- **`list` / `show` 的显示文字**（`判据:`、关闭复核记录行、`(无正文块)` 等）随台账语言。
- **列名两种拼写都认，与台账语言无关**：`Status`/`状态`、`Summary`/`摘要`/`Title`/`标题`、`Priority`/`优先级`、`Criteria`/`判据`（另加 `Resolution`/`Reason`/`Notes`/`Note` 作裁决列）。所以中文台账里表头为 `| # | Status | Summary |` 的自由表现在也按 issue 形表处理（W225、保留编号）——同一张表换种语言写不该改变它是不是 issue 表；黄金语料里没有这种输入，零差异。正文里的 `**Status**` 只在英文台账里算 E107（中文台账只认 `**状态**`，行为不变）。

**第十轮的伴随文件最小化**（取代 §7.2、§7.2a、§7.5 中与之冲突的段落）：

- 关闭时只有一条、未用 `；` 拼接、且判据格能逐字读回同一条目的判据，**不写**判据条目记录，判据格就是完整记录；多条、拼接或读不回时照旧写记录。
- 正文等于生成的空骨架（任一语言）时不备份；有散文时照旧备份进归档文件。
- `<stem>.archive.md.idx` 只在归档文件 ≥ 1 MiB 时写（测试接缝 `ISSUEMD_ARCHIVE_INDEX_MIN_BYTES`）；更小的写入删掉同一归档的过期索引。
- `reopen`：正文没有判据块、或只有一个空判据块时，把表里的判据直接填进去，不写历史行；已修关闭且正文判据不同时才写 `**关闭时判据**`；非已修关闭照旧写 `**关闭时判据**`（第四十一轮 #237 / W285 依赖它）。
- `new --criteria TEXT | --criteria-file PATH|-` 与 manifest 条目的 `criteria`（字符串或字符串数组）在创建时写判据；W261 提示改为 `issuemd criteria FILE ID --criteria 'TEXT' --dry-run`（多条用 `--criteria-file` 写 Markdown 列表）。
- 没有判据的 `close` 拒绝信息缩短为两条可执行路径：`--criteria 'TEXT'` 记结论，或 `--no-criteria` 不记。
- `reopen` 把已关闭表的判据格当验收判据的条件是一条规则：已修关闭，**或**该行状态在词表里是 open（E112 指出的错表行，#424）；其他关闭状态的格子照旧是 `**关闭理由**`。
- `new` 的失败结果不带计划分配的 `id`（#423）：只有预演与成功应用给 `id`。

### 3.6 台账语言的两层规则（第十一轮，设计见 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`）

取代 §3.5 中与之冲突的条目（英文声明、中文结构的回退；`list`/`show` 显示文字随台账语言；adopt 报告语言；`new` 的语言判定；非已修 reopen 写 `**关闭时判据**`）。

- **两层。** CLI 自己的叙述只有一种语言：英文（adopt 的报告与报错、list/show 的说明句、回执、诊断）。指称台账里某样东西的词（小节名、列名、状态词、标签、生成的标题）拼成台账里的样子：该角色在文件里有标题时用实际标题，没有时用台账语言的词表拼写（`sectionName`）。所以中文台账的诊断照旧写 `附录`，英文台账写 `Appendix`；没有台账可看时（参数解析）用英文概念词（the appendix、the status declaration）。
- **词表是唯一处。** 写的拼写、读的同义词（`LEXICON`）都在 `src/vocabulary.ts`；读生成文字的正则由词表 `bothSpellings` 构造。`tests/tools/vocabulary-literals.test.ts` 按 TypeScript AST 计数：含汉字的字符串字面量在词表外为零（帮助文本与两个中文散文解析器除外，精确计数）；含汉字的正则字面量是中文散文解析器，按文件精确计数。
- **角色不分拼写。** 任何台账里，任一语言的小节标题都是该角色（`sectionRoleOf`）；同一角色出现两次（不论拼写）是 E112，消息点名实际标题（拼写不同时再点名第一个同角色标题及行号）；重复的表格小节里的行是 E124「under the duplicate …」，`adopt` 合并它们。
- **外语拼写一份清单。** `foreignSpellings` 列出用另一种语言拼写的格式词（角色标题、两张表头、状态表头、与另一起始台账逐字相同的「怎么用」块和前言行、占位 H1、开放正文行首的规范标签）；W293（advisory，任何台账）报告它，`adopt` 应用它（对已合规台账与每次转换的输出），所以 adopt 之后不再有 W293。带证明的内容（归档帧、保留正文、判据记录、格后缀、指针句）不改；同一正文里两种拼写的判据标签并存时跳过该正文。
- **已关闭格的含义只有一条规则**（`closedCellIsCriteria`）：已修或词表里 open 类的错表行 → 判据；其他关闭状态 → 关闭理由。reopen 恢复归档正文时，格子等于正文判据则不写任何行；不等时判据格写 `**关闭时判据**`（W285 只看它），理由格写 `**关闭理由**`（最后一个单行标签块时就地更新）；close 只对判据格报 `closing criteria override`。
- **`new` 的起始台账语言**在读完全部输入后判定：标题、状态、`--criteria`、`--criteria-file`、manifest 各条；给了起始词表里的状态词时以它为准，否则任一含汉字就用中文起始台账。
- **`show --label`**：已关闭项的判据标签（两种拼写）与判据列名都读表格那一格，段落标签用台账语言。

### 3.7 词从台账来；一个角色一个小节（第十二轮，设计见 `docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`）

- **生成文字的词表必填。** 生成函数（帧标题、伴档文件头、保留正文标题、指针标签、判据条目记录等）不再有中文默认词表；`PreparedPublication` 带台账词表，`prepareArchiveForPublish(path, words, …)`。英文台账上 `rename`、`archive --adopt`、`compact --close-notes`、`sync --criteria-items` 与 close/compact 预览的帧标题因此都是英文（#430 及同类）。「未声明的台账是中文」只在 `LEGACY_LANG` 定义一次；解析器借用的固定框架是 `PARSE_FRAME`。`tests/tools/vocabulary-literals.test.ts` 另禁止在 `vocabulary.ts` 之外引用 `ZH_VOCABULARY`/`EN_VOCABULARY`/`VOCABULARIES.zh|en`。
- **消息称呼小节只走 `sectionName`。** 词表的小节拼写（`sectionTitles`）只用来写新标题（`sectionHeading`）；称呼已有小节一律用实际标题（#431：英文声明、中文结构的台账上 sync/close/list 的消息与 `check` 一致）。门禁按文件精确计数 `sectionTitles` 的直接读取（adopt、foreign-spellings、ledger）。
- **一个角色一个小节。** `adopt` 先把同一角色（怎么用、索引、已关闭、正文、附录；任一拼写）的后续 H2 合并进第一个：内容按文档顺序接在其末尾、标题去掉，再做早退或完整转换；planner 的所有不变量都以合并后的台账为基准；报告里的 `source L` 仍指向用户文件。被移动的小节（或接收它的小节）结束在未闭合围栏里时拒绝；从重复附录移来的 `APPENDIX_AUTO` 行去掉。两个状态口径仍拒绝。
- **重复小节的下一步。** E112 `Duplicate section`（状态口径除外）与 W266 的重复附录带 `next: preview the merge with issuemd adopt FILE --dry-run`；所有因重复附录拒写的命令用同一句并给出这一步（第十三轮起由 `writableAppendix` 统一给出，退出码 3，见 §3.8）。重复附录仍是 W266（只挡归档写入），不统一成 E112。
- **adopt 的「已规范」说实话。** 早退时若台账文本仍有 `--strict` 失败（`strictFailures`，与 `check --strict` 同一规则；W225 另有一行、伴档类警告不在 adopt 的范围），报告写 `the structure is canonical (check: 0 errors); nothing to convert` 与 `N warning(s) remain that fail --strict and adopt does not fix; see issuemd check FILE`，不再说 `already a canonical ledger`。

### 3.8 遮住的重复小节；附录写入只有一道门（第十三轮，设计见 `docs/superpowers/specs/2026-12-20-hidden-duplicates-design.md`）

- **两种可见性。** 标题是不是结构只看代码围栏（标题模型 B）：`parseLedger` 的 `unfenced` 是不在围栏里的行。内容（标记、载荷）则围栏、HTML 注释、raw HTML 都算遮住：`contentHidden(masks, index)`。真实的自动附录标记由 `isAutoMarker` 判定（逐字等于 `<!-- issuemd:appendix:auto -->` 且内容未被遮住）；`adopt` 合并重复附录时只去掉移来的真实标记，`<pre>`/`<div>`/注释/围栏里的同名字面行是正文，逐字保留（#432）。
- **遮住的重复小节。** 被注释或 raw HTML 遮住的 H2 仍是结构，仍算重复（E112/W266 照报），但 `adopt` 不移动它。哪些结构标题被遮住、被哪个块遮住只有一个来源（`renderHiddenStructure`）。E112 `Duplicate section`（状态口径除外）与 W266 的 `next`：全部显示时是 `preview the merge with issuemd adopt FILE --dry-run`；有遮住的标题时先给解除遮挡的一步，再给这个预览（#433）。解除遮挡的说法只有一处（`unhideStep`）：注释在标题之前以 `-->` 开头的行关闭；靠空行结束的 raw HTML 块（`<div>`、独立标签）在标题前加空行；有结束标签的块（`<pre>`）在标题前关闭。W262、W292 与 `adopt` 的拒绝用同一说法。
- **附录写入只有一道门。** 往附录里写、或按附录找归档的命令（close 的保留正文、帧、指针与关闭备注，reopen，prune，`body --move-evidence`，`sync --archive-lost`，`sync --criteria-items`）都从 `writableAppendix` 拿目标：有多个结构附录时拒绝并给 W266 句子与上面的下一步，句尾 `then retry`；只有一个但被遮住时按标题原文点名并给解除遮挡的一步。行号取自用户的台账。所有这类拒绝 exit 3；planner 深处的写入方漏查时也由写入执行器转成同一句拒绝，不会崩溃。删除一个不存在的指针不需要附录：附录有重复时，不往附录写任何东西的 `close` 照常完成。`reopen` 在附录被遮住时总是拒绝（#N 的帧可能就在里面，查不到），附录有多个但都可见时，只有 #N 在附录里有归档或指针才拒绝。`prune` 的可修剪判定（check 的 W250 修剪提示、expunge 也用它）同样过这道门，因此附录被遮住时也说不能修剪。

### 3.9 附录有歧义时：读照常认，写只拦一处，原因只说一次（第十四轮，设计见 `docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md`）

「附录有歧义」= 有多个结构附录（W266），或唯一的结构附录被注释/raw HTML 遮住（W262/W292）。

- **读照常认。** 附录角色下的托管块与章节（保留正文块、指针、关闭复核帧、退休槽、附录 H3 章节）在每个结构附录里都认，与附录有几个无关。可见重复的台账上 `check` 不再把完好的复核帧报成 W273、把退休槽报成 W278、把伴档里的章节帧报成无主 W279、把附录 H3 下的章节指针报成「放错位置」；`show` 显示复核记录，`read --archived`、`find` 照常。
- **写只拦一处。** 附录有歧义时，不改附录的字节：每个带门禁的写入在提交处（写入执行器，与「标记必须有帧」同一处）比较计划前后的附录行，变了就以附录门的句子拒绝，exit 3。例外：这次写入自己解除了歧义（移走的正文带走了遮挡块，第十三轮的规则）；或只是原地改同一号正文块的标题（rename 让所有附录里的副本同步，dogfood #23）。`adopt` 是修法，不经过这里。找落点的写入方仍先问 `writableAppendix`；附录拒绝的退出码只写在 `appendixRefusal` 一处（`body --move-evidence` 由 2 改为 3，#435）。`compact --closed-records` 在第一个要处理的号之前问门，附录有歧义时整条命令 exit 3，不再逐条跳过；`sync --fix-hashes` 跳过有歧义附录里的行（理由是门的句子），正文照常修。reopen 会顺手回收附录里该号的判据记录与复核帧，所以仅可见重复时，#N 在附录里有归档、指针、判据记录或复核帧都会被拒。
- **原因只说一次。** 整帧被注释/raw HTML 遮住的复核帧是一个问题（帧尾标记不再另报一条），标题已由 W262/W292 点名时 `check` 不报 W273。写入方被复核历史挡住时共用一句话：被点名遮住的帧说怎么解除遮挡（附录标题本身被遮住时就是附录门的句子），其它情形是 `W273 at Lx (#N): close note history is damaged (<原因>); repair it first (see 'issuemd check')`。

### 3.10 先说结构，再说内容（第十五轮，设计见 `docs/superpowers/specs/2026-12-21-appendix-content-refusals-design.md`）

- **先结构后内容。** 附录有歧义时，写入方因读到的附录内容而拒绝（关闭复核历史损坏、移动过的证据证明不了自己）一律改报附录门的句子；两个原因都真，但门的下一步多半能自动完成（adopt 合并），合并还会挪动内容拒绝要点名的行号。附录唯一可见时照旧报 W273 或证据的原因。
- **复核历史的范围只有一条规则。** 写复核历史的写入方（`close N --note`、开放项带 `--note` 关闭、备注外移、`compact --close-notes`、`compact --closed-records`、expunge）只被本号与无主的问题挡；搬动或删除帧的写入方另按位置判：范围内的帧落在损坏历史的保护区里（从损坏前最近的完好边界到文件末尾，提交门同一条规则）就以那条损坏的 W273 拒绝（第十六轮起位置不再由写入方预测，改由提交门在写出的字节上判，见 §3.11）。expunge 不再被别号的损坏挡住。
- **`sync --fix-hashes` 不被损坏历史挡住。** 保护区里的 hash 逐个跳过（理由 `close note history is damaged (W273 at Lx)`），之前的照常修；只有损坏位于所有附录之外时才拒绝。
- **读不出来就说读不出来。** 已关闭记录展开回附录时落在遮挡之后，附录标题被 `<pre>`/注释包住时 `show` 照常读到伴档正文；遮挡延到附录末尾时，记录按「读不出来」报（门的句子，不标 W278、不建议恢复伴档）。读不出来的记录正文处不再显示「(closed, no body kept)」。
- 在展开视图上问门时报文件的行号；`expunge` 与 `sync --appendix-strays` 不再把第二个附录当成证据损坏或跳过理由，由提交处的门统一拒绝。

### 3.11 损坏历史的保护区：一处定义、一处执行、看结果（第十六轮，设计见 `docs/superpowers/specs/2026-12-21-damaged-region-design.md`）

- **保护区。** 从「损坏前最近的完好边界（附录标题，或某个完好帧/归档的末行；末端证明不了的旧式归档不算）之后的第一个非空行」到最后一个非空行。区内字节、问题列表与遮挡不变（可整体平移）；区前的空白处可以加块（新备注、记录指针，或搬走正好结束在边界上的那一帧，修正第十五轮 I3）；区后、文件末尾之前可以追加一个块；文件末尾的空行不算历史。定义只有 `damagedHistoryStart` 一处，提交门与 `sync --fix-hashes` 共用。
- **一处执行，看写出来的字节。** 提交门用磁盘原文对实际写出的文件判保护区（`damagedRegionChange`），不看写入方证明历史时用的折叠前视图；拒绝句是划定保护区的那条问题：`issuemd: refusing to write; W273 at Lx (#N): close note history is damaged (…); repair it first (see 'issuemd check')` 加修复提示，被遮住的帧说如何解除遮挡。写入方不再预测自己会落在哪里（第十五轮的位置分支漏了指针）；只有 `compact --closed-records` 逐号检查，以便跳过该号、其他号照常。
- **命名随 `check`。** 写入回执的 `note: existing CODE left unchanged (Lx)` 与 `--fix-hashes` 的跳过理由按 `check` 的命名：真损坏 W273；整帧被遮住的完好帧是 W292/W262，行号为遮挡块开头。
- **行号约定。** 写入输出里的行号指写入之后的文件（之后 `check` 报的行），dry-run 与真写相同；被这次写入移走的东西用输入台账的行号。

---

### 3.12 正文与原文边界（第二十二轮）

字面内容的原文边界供正文读取、写入接缝和自动修复共用。列表与引用按嵌套顺序消费各层前缀，引用中的代码载荷不会另开容器。确认属于列表项或引用的围栏是代码，其闭合符不能另开顶层围栏。闭合 `pre`、`textarea`、`script`、`style` 的字面围栏分隔符不遮住后续结构；只有后三类的 `<!--` 是字面文字，`pre` 里的未闭合注释照旧可能遮住后文。raw HTML/注释里的 ATX 标题仍按结构恢复规则处理。旧视图的表格、前言编号和旧范围内可证实的引用继续保号，不因此获得写权。确认闭合的注释内字面分隔符也不会因前方的围栏校正而误开新围栏；旧扫描已把注释闭合行围住时，沿用原来的保号恢复。

单条和清单输入拒绝会吞掉下一标题的围栏、注释或 HTML。追加还检查实际拼接：原本可见的新文字或后续原文若会进入前一块的字面内容，则拒绝。即使新旧都是同一种字面块，也按原文起点确认各自的归属。顶层段落中的多行行内代码跨度延续到的续行，其代码载荷里的 `<!--` 是字面内容；真正从续行行首开始的 HTML 注释块仍打断该段落，管道表格行和旧号保护继续按各自词法范围判定，不允许用表格中的反引号遮住后文。真正的代码和 HTML 内容保持原文。容器注释中的字面 hash 不报 W202；raw HTML 的 hash 可报告，但不自动改写，普通散文仍可修。W240 的独立验证范围不变。

W203 只查指南中可见的同行代码引用。等长多反引号可以围住同一个引用；属性、转义反引号及较长跨度内的字面反引号不另开引用。标题是否存在仍以台账结构为准。隐藏的畸形编号记录用 W265/E133 指向实际原文行并说明历史保全；确认只是示例才放进围栏，确认是历史才恢复为独立记录。没有足够事实时不释放旧号。

## 4. 语义模型与解析规则

### 4.1 逻辑模型

```text
Ledger
├── head:      H1 + 引用块（自由文本）
├── guide:     ## 怎么用（受控块，工具重写）
├── statuses:  ## 状态口径（受控块，工具重写）
├── index:     ## 索引  → 开放项
├── closed:    ## 已关闭 → {id | id区间, status, priority?, summary, criteria}
├── body:      ## 正文  → [{id, title, lines}]
├── appendix:  ## 附录  （自由格式，不解析）
└── issues:    [{id, status, priority, summary, criteria?, bodyRange?, rowRange}]
```

### 4.2 管道块 vs GFM 表格

- 表格读取和补分隔行使用原文中连续的可用管道行。完整 HTML 注释、raw HTML 块、围栏内的示例不成为正式表格，`adopt` 不把它迁成 issue；首迁由表头认出的资格只属于这张表。历史的自由表保号仍是独立规则，不授予表格读取或改写权限。
- 指南与状态声明只采用所属小节、独立成行且未落入其他字面块的标记。隐藏示例不增加有效标记数。真实声明缺失或损坏不授权改写；正在使用的指南里混有不可认领的字面示例时，刷新会拒绝改动并指出位置。
- 行首（0–3 空格）的注释 HTML 块直到含 `-->` 的整行结束；结束行的尾随文本不会成为正文标签。段落外独立缩进代码里的 `<!--` 不开注释；行内注释与正常段落保持原读法。
- 分隔行（`|---|`）**必须存在**（canonical）。缺失 → `E122`，但仍尝试解析：无分隔行则**全部是数据行**，不把首行当表头。

### 4.3 单元格

1. 只在**未转义**的 `|` 处切分（`\|` 属内容）。
2. 每格 `trim()`。
3. 格数 != 表头格数 → `E108`，报行号与两边格数。
4. **不做内联 markdown 解析**：反引号、链接原样保留。
5. **编号单元格支持多号与区间**：提取 `\d+[a-z]?`；`1–199` / `1-199` / `1~199` 展开为区间。

### 4.4 编号

前言独立的编号标记授予写入位置。旧版本已认可的隐藏数字只保留取号下界、精确退休号与自动跳号，原文不改。隐藏跳号不能直接回填；先核对历史并修成能够在写入时消耗的独立记录。W265 用独立标记诊断仍有表行的退休号。v2 外移路线需要同一个精确编号的独立退休记录。重建 `adopt` 不能丢失这些编号事实和旧外移路线。

`^[0-9]+[a-z]?$`（实测有 `393b`）。为正，不自动回收；`new` 从 `max+1` 搜索可用号（区间端点参与 max 计算）。每次 `new` 在 H1 前言写入或推进 `<!-- issuemd:high-water: N -->`，即使已关闭行后来被删，默认取号仍从已分配高水位继续。没有标记的旧台账以首次 `new` 时仍可见的最大编号为起点，无法追溯标记出现前已删除的历史。

同一台账的可验证伴档帧持有其精确归属编号（包括 `body`、`criteria`、`evidence`、`record`、`close-note`），即使已没有活表行或指针。取到同号时自动避让，显式同号拒绝，不发放 `skipped`，不改变分配起点；后缀不会占用同族裸号。看不见的历史不自动补造。带精确预演 token 的新建还须校验该次取号所读的伴档。

默认取号不接走同号的已有散文引用：先考虑已经占用该候选号的编号记录、表格区间与复核历史，再按精确候选号检查现存在台账或已有证据中的非外部引用。跳过已占用区间时不展开区间，也不再给区间内同号另发可回填标记。明确外部引用不参与，远号不抬高水位，只在真正遇到该号时才处理。裸引用的 W271／退休判定范围不因此放宽。新条目的自引用不挡住自己；清单只看当前项之前的逻辑台账。原有可记录的本地散文跳号继续写 `skipped`；超出该次引用上界、归属未明的裸引用只避让、不写成可回填标记，显示来源。写回执 `avoided`（存在这种避让时才出现）每项有数字 `id`；`line` 是输入文件行（单条及清单起始台账用写前行），清单中也可能用 `item` 标明引用来自前一项、`beforeItem` 指这次避让发生前的项；归档来源用 `archived: {kind, key}`。显式 `--id` 不因此免掉 W211。

跨行代码跨度的关闭反引号不会在余下的散文里再次充当起点；引用与来源声明在这些行共用代码遮罩。因这次跨度修正而不再被读为本账引用的旧证据仍保护编号，但不覆盖新视图识别的可见来源，也不单独授予回填或退休权限。

id marker（第四十轮，§11 B2/S3/S5）：高水位 marker 下一行可有 `<!-- issuemd:expunged: 3,5-9 -->`（`expunge` 从表里移除的号）与 `<!-- issuemd:skipped: … -->`（`new` 因正文引用跳过的号）。格式：升序、去重、连续号写成 `a-b`（两个连续号也写 `5-6`），逗号分隔、无空格；只认前言（第一个 H2 之前、围栏外），与高水位同规则。只有工具写：没有高水位 marker 时先补写一个（值为当前最大号，含 expunged）。expunged 号计入取号上限与裸 `#N` 本地上限：`new` 不再分配，`new --id N` exit 2，`reopen N` exit 2（`no such issue: N; #N was expunged …`），`show N` exit 1、stderr `#N was expunged (moved to PATH)` 或 `#N was expunged (destination not recorded)`（`--json` 为失败信封，包含 `expungedTo`（已有去向时））；W265 把 expunged 号视为仍在。marker 格式错或重复是 E133（error），`new` 遇到时 exit 3 不取号。

#307：`expunged` 和 `expunged-to` 允许带一个 ASCII 小写后缀的正安全整数单号，例如 `3,5-9,6b`。裸号与后缀号各自独立，区间只覆盖裸号。写出时按整数部分、再按后缀排序，独立合并连续裸号。两类列表各以 100,000 个展开编号为限。`skipped`、W282 缺号数组和 `sync --expunged --ids` 仍只处理整数。后缀退休号的整数部分计入分配与引用上界，也防止 W271、W282 从后缀推定裸号曾经登记。`new`、`expunge` 和 `sync --expunged` 遇到损坏或重复的 `expunged` / `skipped` marker 时拒绝写入。

### 4.5 列映射

| 区 | 表头 | 语义 |
|---|---|---|
| 索引 | `# \| 状态 \| P \| 摘要` | 直接映射，列序固定 |
| 已关闭 | `# \| 状态 \| P \| 摘要 \| 判据` | 直接映射，`P` 可空 |

列序固定，可按表头名做一次自校验；表头不符 → `E112`。

---

## 5. 状态词表

| 状态 | 分类 |
|---|---|
| `未决` | open |
| `部分解决` | open |
| `观察` | open |
| `已修` | closed |
| `延后` | closed |
| `决定不改` | closed |
| `不是缺陷` | closed |
| `范围外` | closed |
| `撤回` | closed |
| `并入` | closed |
| `未分类` | closed |

这 11 项是所有台账的基础词表。每份台账可以在唯一可见的 `## 状态口径` 受控块中登记额外状态。表内保留上述 11 项及其分类，每个名称唯一，分类填写 `open` 或 `closed`。名称按原字匹配，可以包含内部空格，但不能含 ASCII 逗号、Markdown 标记或控制字符。其他章节里的示例不生效。

用 `issuemd sync FILE --statuses --add 待复测 --class open --dry-run` 查看登记预演，核对后执行输出的 `next:` 命令。登记只在已有合法声明中插入一行。重复登记相同分类不产生变更，改分类或与另一张表的现有行冲突会被拒绝。使用自定义状态的台账，应由支持该词表的 issuemd 版本写入。

旧台账缺少声明时仍可用内置词表。声明存在但无效时，读取回退到内置词表，改状态的写操作和 `adopt` 会拒绝。`sync --guide` 保留合法声明的名称和顺序，并拒绝覆盖无效声明。

`并入` 的目标编号写在判据列（`并入 #263`），`check` 校验该编号在台账内存在（W210）；`expunge` 用同一判定（`mergeTargetOf`）拒绝让留下的 `并入 #N` 行失去目标（§7.8a）。

---

## 6. check 规则

`check --json` 的 warning 带 `advisory`；`strict: {ok, failures}` 不依赖调用是否传 `--strict`。`failures` 只列会阻断严格检查的 warning（`code`、`line`、可用的 `id`、`file`、`ids`），错误仍从 `diagnostics.errors` 读取。顶层 `ok` 表示本次调用是否通过。其它 JSON 读视图的诊断 warning 同样带 `advisory`。

文本输出末行是汇总：`N errors, M warnings · format a, artifacts b, strict c, other d · …`。`format` = W202，`artifacts` = W201/W250/W272（W272 第三十七轮起归入此组），`strict` = 会使 `--strict` 失败的 warning，`other` = 其余 advisory（W203/W264/W271/W274/W275/W279/W282/W283/W285/W286/W287/W288）；为 0 的组省略。四个组的定义同步写在 `skills/issuemd/references/check-codes.md`（第三十九轮，dogfood #254）。`--strict` 因 warning 失败时，汇总前多一行 `--strict fails on: W261 x1, … (advisory warnings do not count)`（第三十五轮，dogfood #115）。advisory 集合：W201、W202、W203、W250、W264、W271、W272、W274、W275、W279（第三十七轮）；第四十轮起另含 W282、W283；第四十一轮起另含 W285；第四十二轮起另含 W286、W287；第四十三轮起另含 W288。

### 6.1 errors（退出码 3）

诊断可带 `next`：修复它的命令（目前只有 E112「状态所在表与分类不符」）。文本视图把它接在消息后（`消息; next`），`--json` 里是单独的 `next` 字段。`next` 不属于诊断的身份（写入门禁按 `code|id|message` 比较），所以随正文变化的下一步（有无判据决定是否带 `--no-criteria`）不会让改这条 issue 的写入被当成新增错误（第一次使用第三轮 §1）。E112 的 `next`：一行多个编号（`1, 2`、`7–20`）先 `issuemd split FILE ID`（超过 split 上限的区间说明手动拆）；单号且应在已关闭表时 `issuemd close FILE ID --status 词 [--no-criteria | --criteria "并入 #N"] --dry-run`（正文没有判据时才带 `--no-criteria`，与 W261 同一判定；合并状态带目标）；应在索引时 `issuemd reopen FILE ID --status 词 --dry-run`。

| 码 | 规则 | 依据 |
|---|---|---|
| E101 | 正文块有、索引无对应行 | 2.3 的 `lilmd rm` 现场 |
| E102 | 索引行有、正文块无 | 反向 |
| E103 | 同一表内编号重复 | `check-issues.mjs` |
| E104 | 索引与已关闭表编号集合相交 | S1 |
| E105 | 正文块未按编号升序 | `check-issues.mjs` |
| E106 | 正文 H3 标题 ≠ 索引摘要（比较前折叠空白；标题里的 `\|` 按渲染结果当 `|`，与转义的单元格对齐；`sync --titles` 判漂移同口径——第十二轮） | cafe 15/15 |
| E107 | 正文出现 `**状态**` 行 | 两份台账均 0 |
| E108 | 行格数 ≠ 表头格数（格数偏多时提示「可能是单元格里的 `\|` 没转义」） | 新增 |
| E109 | 编号格式无效、编号或计数超出 JSON 的安全整数范围 | `393b`、大区间 |
| E110 | 正文块内出现 Markdown 标题 | S6 |
| E111 | 已关闭项的编号仍出现在正文区 | cafe 13 条孤儿 |
| E112 | 缺骨架节、表头不符、状态声明无效或状态所在表与分类不符（后者带 `next`：移动这一行的命令，见下） | 新增 |
| E120 | 不是合法台账（无 `## 索引` / `## 已关闭` / `## 正文`）；消息给下一步：空文件（只有空白）指向 `issuemd new FILE --title "…"`，其余指向 `issuemd adopt FILE --dry-run`（第一次使用规格 §2） | 新增 |
| E121 | 标题以 `（N）` / `(N)` 计数结尾（括号内可有空白，全角数字也算；ATX 结尾的 `##` 不影响判定；`Issue N:` 标题只看冒号后的标题；整个标题只是 `（3）` 时它就是标题本身，不算计数；连续多个计数 `甲（2）（3）` adopt 全部剥掉）；四位年份 19xx/20xx 不算——只按数值范围区分，所以恰好落在 1900–2099 的真实计数（`## 已关闭（2013）`）会漏报，1894 之类的年份仍报。check、`new`/`rename`/`reopen` 的标题检查与 adopt 的剥计数共用同一条规则；计数与「小节是否齐全」无关：`## 已关闭（3）` 同时报 E120 与 E121，`## 已关闭（2025）` 只报 E120（第十四轮）。 | 2.2 |
| E122 | 管道块缺分隔行 | 2.4 |
| E123 | 附录区出现 `### Issue` | 新增 |
| E124 | 小节名像台账表（`待处理`、`总览`、`已关闭`…，即 adopt 会迁移表行的小节；`索引` / `已关闭` 本身除外）的 H2 里出现 adopt 会迁移的表行：与 adopt 共用同一个列映射（`mappingFor`）——表头含 `#`/`编号`/`ID` 列，且有 `摘要`/`标题` 列，或有 `状态`/`P`/判据类列可推断摘要，或只有两列；无表头时宽 2–5。口径与 adopt 迁移哪些表完全一致（adopt 也只从这类小节读表行）：其他小节名下的同形表见 W225，`## 路线图` 下的 `| ID | 状态 | 说明 |` 什么都不报。表头判定与 adopt 同一个函数（`tableHeader`）：首行不含数字 → 表头；首行下没有分隔行 → 按 adopt 补分隔行后的读法：有以数字开头的格就是数据行、否则是表头；首行后接真实分隔行 → 表头（`| 2026 | 开放 | 关闭 |`、`负责人2`），除非它明显是写在表头位置的 issue 行：首格是编号、其余格里有非数字文字，并且第二格恰好是状态词、或分隔行下面没有行、或下面至少有一行也是这样的编号行（`| 7 | 未决 | 甲 |` + `|---|`；`| 7 | 甲 | 乙 |` + `|---|` + `| 8 | 丙 | 丁 |`。统计表 `| 2026 | 开放 | 关闭 |` 下接 `| 12 | 3 | 4 |` 仍是表头。dogfood #56、第十一轮复审）。只有台账真正读取的那一节（第一个 `## 索引` / `## 已关闭`）被跳过：`## 索引（旧）`、`## 已关闭（2025）`、第二个 `## 索引` 里的表照常报 E124、编号占用。adopt 自己补的分隔行（无表头表）沿用旧规则：含以数字开头的单元格 → 数据行。这些行不进 `rows`，但其编号按不可读行处理：参与取号与撞号，`show` exit 3 指向该行，读命令 stderr 提示结果不完整。修法：`issuemd adopt FILE` 把它们搬进索引/已关闭（dogfood #52）。`--json` 的诊断带该行首号的 `id`（区间行写成 `7–9`），消费者不必只靠行号定位（第十四轮）。 | 新增 |
| E130 | 原子替换前复核文件标识、大小和时间戳，发现变更时拒绝写入。**退出码 4**（可重试），不是 3。读入时文件恰被别的写者替换（io 的「changed while being read」）同样 exit 4，以前误报为 exit 2 的 I/O 错误（第十一轮）。「复核 + rename」在台账旁的锁文件 `.<文件名>.issuemd-lock`（第三十六轮起记录持有者 pid、`host=`、`started=` 与 `token=`，第三十九轮起在 Linux 上另记 `pidns=`；首行仍是裸 pid；旧版只有 pid）里进行：没有它时两个并发写可能都通过复核、都 rename，先写的那份 exit 0 却丢失（第十轮实测 29 次成功写丢 7 次）。实际写入等待最多 2 秒仍被占用 → exit 4，并说明持有者（pid、host、锁龄）以及该 pid 是否仍在本机运行（第三十六轮，dogfood #222）；pid 已不在时给出两条可直接粘贴的命令 `issuemd unlock 'FILE' --dry-run` 与 `issuemd unlock 'FILE' --confirm`（FILE 按 shell 单引号转义，第三十七轮）；写者自己不会接管或删除现存锁，不论 PID、锁龄、内容或文件类型。残锁用 `issuemd unlock` 清除（见 §8），检查不通过时须确认所有写者已停止并阻止新写者启动，经用户同意后才人工清除。仅同一路径、同版合作 CLI 且文件系统支持排他创建与原子 rename 时保证互斥；硬链接、旧版本、直接库写和其他编辑器不在保证范围。成功提交后若释放锁失败，回执仍表示写入成功并附带残锁警告，先重新读取再处理 | 新增 |
| E132 | 使用 `--if-unchanged S-I` 时，文件身份、写操作或输入字节与预演不符，或令牌来自旧版。**退出码 4**，无写入，重新运行 `--dry-run`。身份不符报 `this preview was made for another file (PATH)`；输入不符列出输入（如 `--body-file b.md`）及预期和实际摘要。内容快照不符报 E130（#251、#213） | 新增 |
| E133 | 前言里的 `issuemd:expunged` / `issuemd:skipped` id marker 格式错（不是 `3,5-9` 这类升序号与区间列表：空项、`9-5`、空格、en dash、超过 100000 个号）或同类 marker 重复。是 error 而非 W265 同级 warning：读不懂的 expunged 列表可能让 `new` 重新分配已移除的号；`new` 遇到时 exit 3（第四十轮） | 新增 |

### 6.2 warnings

**诊断消息与行号（2026-12-19）**：诊断的 `line` 字段就是它的位置，文本渲染层负责打印（`L72 #2 W268: …`、`warning: W268 L72: …`）；消息正文只写**其他**行的行号，不重复自己的。把诊断或提示嵌进别的文案的地方（`close` 拒绝里列出的判据诊断、W261 写入回执的 `also` 部分）自己补 `L<n>:`。

**诊断分类（2026-12-18，Q2′）**：每个码在 `src/diagnostic-classes.ts` 里登记一个类别，`--strict`、写入门禁与写入的文本输出都从这里推出：`error`（台账读不成台账）、`integrity`（受管结构坏了：并入行无目标、未闭合注释/围栏、重复附录、无标签或重复的指针、关闭复核历史歧义等）、`content`（正文未完成或不规范：缺判据、判据切分可疑、游离附录文字 W284 等）、`advisory`（不影响 `--strict`，即原 advisory 集合，成员不变）、`write-only`（W211/W276/W280，只由写入报告）。写入**新增** `integrity` 警告时拒绝（exit 3，`refusing to write; the change would introduce N structural problem(s)`，按 `(code, id)` 计数：只因行号或消息里的数字变化不算新增）；新增 `content` 警告照常写入，文本模式在回执后逐条打印 `warning: CODE Lnn: message`（至多 5 条；W289 与 W212 不打印）。诊断的身份不含消息里的行号，`--json` 的 `warnings` 不再因为行号平移把旧问题报成新问题。写入新增的 evidence/section 归档标记必须指向本次写入追加的帧或归档里已有的帧，否则 exit 3（正文输入不能伪造指针；围栏、注释、raw HTML 里的标记只是文字）。正文输入以未闭合的 HTML 注释或 raw HTML 块结尾时 exit 2，与未闭合围栏同口径。

| 码 | 规则 |
|---|---|
| W201 | 单条正文或归档 payload 超过生效阈值。默认 20 KiB（20,480 UTF-8 字节）或 300 行。消息列出实测值及超限维度。按 LF 计量正文，排除标题及归档封装。手写附录内容不计。**advisory，不参与 `--strict`**。只有可验证的外移候选能改善至少一项超限量且不加重另一项时，才建议 `body FILE ID --to-archive --keep-latest 1 --dry-run`。该候选仍超限时给出预计余量。无法给出有效的外移预演时，写入及 `check`（读取台账文件的开放正文）提示先保留原始证据，再用 `body FILE ID --body-file REVIEWED.md --dry-run` 审阅精简副本。 |
| W202 | 正文/附录可见内容（包括 raw HTML 标记与属性）中出现疑似写死的短哈希（每个出现处单独报告，带 1-based 行号和列号；位于开放 issue 正文时带完整 id）。不报 UUID、7–39 位纯数字、不含任何数字的全字母串（`deadbeef`、`cafebabe`；第三十九轮 #27，owner 裁定：候选串须至少含一位数字，`01a207f9`、`a1b2c3d` 照报）、行内代码（含跨行 code span）、fence（含列表内缩进 fence）、已关闭表判据，、有效 keep-body 归档 payload，以及工具自己写入的受控元数据行（`<!-- issuemd:criteria-items:v1 … cell=<16 hex> … -->`、`<!-- issuemd:close-note:v1 … -->`、`kept-body:*`、`high-water`、`limits`；整行必须是纯注释，行内夹带可见文本仍报）。`--fix-hashes` 还将链接目标/标题、裸 URL、www/email autolink、raw HTML 标签属性与 block、无法安全闭合的 inline-code 视为只读并报告跳过原因；这些位置的 hash 仍可能被 `check` 报告以便人工处理。保留 W240 的独立验证资格与锚点规则：`--verify-commits` 仍验证闭表判据、inline-code、归档和列表 fence 中出现的 hash。 |
| W203 | guide 里点名的标题在文档中不存在（**只查存在性**）。受控块内的引用可用 `sync FILE --guide` 重写；块外的只能手改。**advisory，不参与 `--strict`**（删除/改名小节是合法编辑，修复只能手改文案）。 |
| W205 | 单元格含未转义 `\|` 或换行 |
| W206 | 同一条正文内**判据类标签**（`验收判据` 及别名/补充）重复，`--strict` 失败；其余标签重复报 **W275**（advisory：`show --label` 返回第一处，`--before`/`--move-evidence`/`--drop-block` 拒绝，第三十五轮 #155）。每个重复诊断都列出该标签全部出现行号。判据类的 W206 文案为 `Duplicate body label: 验收判据; occurrences at L10, L14; read as one list of N items`（第四十一轮 H3b，#123；前缀不变，N 为合并读视图 `criteriaItems` 去重后的条目数）。粗体 Q/A 对话行仍可通过 `show --label` 读取，但重复的问答轮次不视为重复台账标签 |
| W210 | 已关闭表的 `并入` 目标编号不存在 |
| W212 | 两条**开放**行（单号）的摘要规范化后相同（NFKC、大小写，**所有空白字符都删除**——`甲 乙` / `甲乙` / `甲　乙` 视为同一条，`导出 CSV` / `导出CSV` 也是），疑似同一 issue 记了两次；`new` 默认用同一个键拒绝与开放项同名的摘要（exit 2，点名已有编号），`--allow-duplicate-title` 放行后由 `check` 持续报出。已关闭的行不参与（重复项以 `并入` 关闭即视为已解决） |
| W211 | 新编号 ≤ 当前表格最大编号或 allocation high-water mark（疑似复用）。带后缀的号（`20a`、`393b`）仍是独立 issue。只在 `new --id` 时打到 stderr；显式号低于持久化高水位但未占用时允许写入并提示 |

| W220 | 状态词不在当前台账的有效词表内 |
| W221 | 优先级不在 `P0`–`P3` 或空之内（`new` 直接拒绝这类值，exit 2） |
| W225 | 小节名不像台账表的 H2（`复核记录`、`变更记录`…，`正文`/`附录`/`怎么用`/`状态口径` 除外）里有表头含 `#`/`编号`/`ID` 列、且有 `摘要`/`标题` 列或只有两列（`\| # \| 说明 \|`）的表，或表头位置是 issue 行（见 E124 的表头判定）的表；必须有分隔行（没有分隔行的管道行渲染成段落，不算）。它不被当成 issue（adopt 原样保留，报告里写 `cited-table`），但**编号占用**：默认取号到达它时跳过（`max+1` 起逐个跳过被引用的编号，不会因为表里有 500 就跳到 501）、`new --id N` exit 2 点名那一行，`show N` 仍 exit 1 但 stderr 说明在哪里被引用（第十一轮推翻「不占用」，dogfood #56）。三列以上、没有摘要列的表（`\| ID \| 状态 \| 说明 \|`）不报 W225。有合法分隔行且同时含编号列和 `状态` 列时，只有状态格使用台账默认词（如 `未决`、`已修`）的行占用编号并进入 `citedRows`（dogfood #79）。`正文`/`附录` 仍为自由格式且不报 W225，但其中可见、非注释的 issue 形表遵循相同编号占用与 `citedRows` 规则，避免正文归档后释放编号（dogfood #84）。每张表报一次、指向第一条能解析出编号的行。是 issue 就人工把行移进索引/已关闭；不是就把 `#` 列改名即可消除。第八轮这类表报 E124，但 adopt 不迁移它们，于是 check 与 adopt 互相指认（dogfood #54） |
| W240 | `--verify-commits` 时 commit 不存在 |
| W250 | `close --keep-body`（或 `adopt`）把正文搬进附录。写命令与 check 优先给 `issuemd prune FILE ID --to-archive --dry-run` 保留正文历史，已知平台不支持或需要先拆行时说明原因；普通 `prune` 仍是明确放弃复开正文后的受审选择。当前新归档使用 v3 计数信封：`lines:N` 精确声明 payload 行数，空行与 marker-shaped 文本也是正文，之后有一个空 frame 和 end marker；W201 不计 metadata/frame。读取兼容 v2 与无版本 legacy；W269 标记损坏信封。`prune` 接受已验证的 v2/v3，以及**可安全删除的 markerless legacy**（载荷区不含任何 `kept-body:*` 标记、候选区间不重叠隐藏归档、也没有被遮挡的归档标题）；其余 legacy 因边界不可验证而拒绝。`prune` 将被删块前后的已有分隔空行收成一个（原本没有就不补），不再在下次删除时把残留空行堆到 EOF（dogfood #162）。`prune` 对**合并 id 行 / 开放项 / 区间 id** 分别给出可执行文案：合并行点名 `issuemd split FILE ID`，开放项明说「只有已关闭项才有 kept-body 归档」，区间 id 同样点名 `issuemd split FILE ID`（第三十九轮）；单号行行为不变（dogfood #193），只在找得到对应关闭行时消息里加 `(closed row L<n>)`（`… by close --keep-body (closed row L<n>); remove with …`，第四十一轮）。对应地，`W250` 在合并 id 行与区间行（`7–9`）上提示先 `split` 再 `prune`（dogfood #193）。`--strict` 不因 W250 失败。归档是冻结快照，不是第二份判据；W251/W252 表示归档漂移，W253 表示存在第二份正文。 |
| W269 | v2/v3 kept-body envelope 缺 marker、计数/顺序/可见性无效、version header 被挪位或不支持。可见附录内，归档 H3 可见但 envelope marker 被 fence、注释或 raw HTML 遮住时，也报告编号和被遮 marker 行。`--strict` 失败。`show --body-only`、`reopen` 与 `prune` 对损坏或隐藏 envelope 拒绝写入/读取；close/adopt 在写前拒绝损坏的候选 envelope。可安全删除的 markerless legacy（无信封）不属于 W269，按 §7.8 的门禁处理。 |
| W251 | 归档标题里的摘要 ≠ 已关闭表摘要（`rename` 会同步归档标题，手改才会出现） |
| W252 | 归档对应的 issue 已重新开放（`reopen` 正常会收回归档，手改才会出现） |
| W253 | 同一 issue 的正文在附录里还有另一份（转义的 `\### Issue N:` 副本，或重复归档）；旧版 `adopt` 会把表格小节里的正文存两份 |
| W260 | 索引摘要含进展词（`已落地/仍缺/仍无/仍逐/仍走`），应移入正文 |
| W261 | 开放项的正文没有非空的 `**验收判据**` 块（`new` 不带 `--body-file` 写出的空骨架、判据被删掉的正文都算）。`close` 用 `--criteria-from-body` 时本来就会拒绝它，但空壳会一直留在 `list` 里（dogfood #62）。warning 级、`--strict` 失败；已关闭项不判（判据在表格列），正文缺失另有 E102。整块只有 HTML 注释（渲染后什么也没有；注释外的可见文字、fence 里的字面内容都算）不算非空，`close --criteria-from-body` 同样拒绝（第十四轮）。如果正文有近似标签，提示会列出其位置；当一个非空、无歧义、**含列表项**的近邻标签可由 `sync --criteria-labels` 修复时，`new` / `body` 会在写入回执后给出该命令；近邻块只是散文时不再建议 `--criteria-labels --force`（那会把散文升级成判据），而是建议用 `issuemd criteria FILE ID --criteria-file -` 写一份真正的列表（第三十七轮，dogfood #104）。默认 `sync --criteria-labels` 只改带列表项的候选块，非列表单行需 `--force`，以免把状态句升级成判据。闭表的 `判据` 列对应正文中的精确标签 `**验收判据**`。第三十九轮（#239）：正文里有以 `**验收判据` 开头、却没有被读成标签的可见行（如 `**验收判据**（全局）说明文字`）时，提示优先点名该行行号与原文：`L<n>: '<原文>' is not read as a label; write **验收判据**： and put the text after the colon`（纯文本标签提示仍最先）。该行若位于另一个判据块之内（是那块的内容），不点名。`check` 的 W261、`new`/`body` 写入回执的 W261 与 `close` 拒绝文案共用同一个提示函数，行号一致（dogfood #178）：有可由 `sync --criteria-labels` 自动改名的别名块时，改名提示在前、读不出的行以 `also L<n>: …` 附在后面（行号为改名提示的行）；否则读不出的行在前。第四十一轮（A6）：限定名写在粗体之外的标签（`**验收判据**（全局）`）`sync --criteria-labels` 不改；此时 W261 提示、`new`/`body` 回执与 `sync --criteria-labels` 的 skip 行都给同一条 `issuemd body FILE ID --relabel "验收判据（全局）" --to 验收判据`（标签名按实际；先 `--dry-run` 再 `--if-unchanged`；限定名 `（全局）` 会被丢掉，需要的话留在正文里），不再说「review or edit the body manually」。`--relabel` 对这种标签行可命中且只改该行。
| W262 | 报告未闭合 HTML 注释的起始行；注释在渲染里遮住结构标题时，消息点名这些标题（同 W292 的写法），因为对 issuemd 它们仍是标题。围栏、管道表格行和同一行配对反引号中的字面分隔符不参与扫描。多行注释以 `-->` 开头的可见文本行收尾。H1/H2、受管理的 issue 或归档标题以及归档结束标记构成注释边界。正确闭合的注释隐藏其示例表，未闭合范围内的自由格式 issue 形表仍进入 `citedRows` 并保留编号。`--strict` 因 W262 失败。 |
| W263 | `--verify-commits` 在非 Git worktree 中跳过：列出首个待验证 hash 的行号与说明。普通 `check` 可成功，`--strict` 失败；有效 Git worktree 中缺少 commit 仍报 W240。 |
| W264 | 正文已有可提升的 `**验收判据**`，其后另有未计入的非空判据块。候选标签包括已有判据别名、以「判据」结尾的标签（可带括注）及 `判定标准`、`完成标准`、`验收标准`、`必须满足`，每块各报行号，**advisory，不参与 `--strict`**。排除正式判据之前的描述性标签、`关闭时判据`、空块和仅注释块；内容与正式判据逐字相同或来源键一致的块不报。纯指针块（`**判据（不变）**` / `**判据（同 #N）**` 且无列表项、文本为无变化断言）也不报，但引入新条件的指针或任何含列表的块仍报。`sync --criteria-labels` 仍用较窄的别名规则，且默认只改带列表项的候选。默认 close 与 `--criteria-from-body` 拒绝移除正文；文案说明改名会产生重复标签。`--keep-body` 保留原文。审阅后可以用显式 `--criteria` 或 `--no-criteria` 选定判据列的值并关闭。 |
| W268 | 判据列表后出现可能分隔判据条目的独立粗体标签；普通标签以列表续接为判断，句子形粗体后即使列表换型也可能报警；复核、边界、非目标、复测记录等小节标题不报。**判据块终点规则**：列表后的空行 + 普通叙述结束块，除非后续列表续接同一列表（有序编号递增，或同为无序列表）；类型不同或从 `1.` 重新开始一般视为新节；若中间有句子形粗体且后续存在可见列表，仍报 W268 供审阅。缩进续行及仍属同一列表的围栏属于判据；列表结束后的独立围栏保留在原文，报告歧义行，不进入当前判据投影（§7.2，#124）；`--strict` 失败。用 `**复核记录**：` 写复核内容可明确边界。**句子形状的粗体行**同样算边界：粗体文本以 `。！？.!?` 结尾、超过 12 个字符、或冒号后的内联文字以 `。！？` 结尾，且边界之后仍有可见列表项时，报警并阻止 `close` 自动删正文（dogfood #155）；判据别名与复核类标签不受影响。默认 close 与 `--criteria-from-body` 拒绝删正文，可用审阅后的 选择关闭状态后传 `--criteria TEXT`、`--no-criteria` 或 `--keep-body`。第三十九轮（#241）：提示按情况给出——散文之后还有续编号的有序条目时，不建议给散文加标签（那会把后面的条目移出判据，见 W281），改为 `The numbered items after it are still criteria; move this prose after the list or merge it into an item,`；其余情况仍建议 `**复核记录**：`。第四十一轮（#262，设计 B1/E2）：判据块之后的向后扫描里，**带轮次章**（`<!-- issuemd:seq N YYYY-MM-DD -->`，只由 `body --append`/`narrow --note` 写入）的粗体标签行与复核类标签同样结束扫描、不算句子——它证明是单独追加的一轮，而不是被切断的判据续写；因此 `**现场**：补充。` 这类经 `body --append` 写入（已盖章）的轮次后接无序列表不再报 W268。手写（无章）的句子形冒号标签照旧：`**结论**：数据已失真。` 后接 `- 丙。` 或 `1. 丙。` 仍报 W268、`close` 仍拒绝；紧随判据、编号续接的那一支（`3. 丙。`）不看章，仍由 W268/W281 拦住。 |
| W281 | 第三十九轮（#241）：判据列表在另一个标签下续编号。从第一个 canonical 判据块起，**每一段连续判据块（canonical 或别名）之后紧随的第一个非判据标签块**里第一个列表项是有序项，且编号 = 该段判据最外层列表最后编号 + 1 时报出（后面再出现的判据别名块开始新的一段，重新布防），点名该标签与行号：`criteria list continues under **复核记录** (L61: "3. 丙。"); move the item into 验收判据 (renumbering it only hides it from the criteria)`。每段只看这一个块，不跨块搜索；从 `1.` 重新开始不报。`show` 与 `list --with-body` 的 stderr 同 W268 一样给一行 `note: #ID criteria list continues at L… under another label (W281); …`。**不是 advisory，`--strict` 失败**。第四十一轮（A2/A12）：文案不再建议「改编号」（改成 `1.` 只会把它从判据里藏起来）；同一 id 有 W281 时，该 id 的 W268 advice 不再建议加 `**复核记录**`，改用「move this prose」那一支；`close` 拒绝里嵌入的 W268 去掉 `, or use --keep-body`、嵌入的 W264 去掉 `, close with --keep-body`（终审 Minor 3），`--keep-body` 只在 `--keep-body does not help` 一句里出现。`close` 从正文取判据（默认或 `--criteria-from-body`）时遇到该 id 的 W281 exit 2、字节不变，`--keep-body` 也不放行（单元格仍会少一条）；用审阅后的 选择关闭状态后传 `--criteria TEXT` 或 `--no-criteria` 关闭，或先修正文。 |
| W270 | 正文或可见附录以未闭合代码围栏收尾，指出起始行。修复围栏后再写入；否则 `close --keep-body` 与 `reopen` 拒绝操作；`body` 的追加、替换、新建与 `body --from-manifest` 在该围栏起于写入位置或之前时 exit 3、不写，报出围栏起始行（第三十八轮，dogfood #228：否则文字落进围栏、跑到 `## 附录` 之后，或重复新建 `### Issue N:`）。`--strict` 失败。 |
| W271 | 正文或附录中的可见 `#N` / `#Na` 引用了本台账未登记的编号。显式跨台账引用（如 `Orca 台账 #558`、`ledger #12`、`…/issue-*.md #N`）豁免；`本台账 #N`、`this ledger #N` 及动词前缀形式（`见本台账 #N`、`登记在本台账 #N`）仍按本台账引用。**裸写**引用只有当编号 ≤ high-water + 1（无标记时为表格最大号 + 1）才保留；更高的裸写不由 W271 认作本账引用，不参与退休等推断；默认取号遇到精确同号仍避让，见 §4.4。带编号和首次引用位置；advisory。`new` 顺序避让已有非外部的精确同号引用；显式 `--id N` 对**仅被散文引用保留**的编号视为「登记」并在 stderr 打 `note: registers #N referenced at Lx ('…')`（第三十五轮，dogfood #171；行、关闭备注、被引用表格占用的编号仍拒绝）；新正文提及自身新编号不算冲突，默认分配与 `--id` 一致。持久化高水位继续独立追踪已分配号码。第四十轮起 W271 文案分三类（dogfood #250 #256）：已在 `<!-- issuemd:expunged: … -->` 中的编号不报；在 `<!-- issuemd:skipped: … -->` 中的先说明已知的复核占用、隐藏记录及行号或归档不完整；独立、未见阻断的跳号只建议带 `--dry-run` 的有条件预演，由预演核验历史；其余 ≤ 占号上界而无表行的只说落在编号范围内而没有行，确认以前用过并主动删除才预演 `issuemd sync FILE --expunged --ids N --dry-run`，明确为外部引用则加来源，不建议 `new --id N`（仍有 W211）；上界以上维持原文案。有后缀兄弟行（如 `22a`，在表行、外部引用表、已外移轮次的表或 expunged 标记里）的整数号不属此类（E4），走原文案。**子部分引用**（2026-12-19，dogfood #320）：`#Ns`（`s` 为一个小写字母，含 `本台账 #Ns`）本身无行时，若整数 N 有表行（含区间、合并行、无法解析的行、外部引用表、已外移轮次的表）或是 expunged 里的裸号，且 N 这一族没有任何带后缀的编号（表行、外部引用表、已外移表、expunged 标记），则读作 #N 的一部分，不报 W271；该族一旦有后缀行（如登记了 `646e`），其余 `#646d` 重新报，提示登记或改写。后缀编号的原文案不再写「This ID is reserved against reuse here」（`new` 从不自动分配后缀号）。判定只在 `missingProseReferences` 一处（W271 与 `sync --expunged` 共用），保留号（`reservedProseReferences`）不变，`new --id 646e` 照旧打印 registers note。 |
| W265 | 前言里的 `issuemd:high-water` 标记重复/格式错误，或它高于当前表格最大编号与 expunged 号（可能有历史行被删；expunged 号视为仍在，第四十轮）；`new` 使用该高水位避免重新分配编号。另：某号在 expunged marker 里却仍有表行（`expunge` 写完目标后崩溃，或手改）时每号一条 W265，提示用同一 `--to` 重跑 `expunge` 完成（§7.8a）。 |
| W266 | 存在多个 `## 附录`，`check` 每个标题各报一条，`--strict` 失败。归档写入、恢复和 `read FILE 附录` 都报 W266、列出所有候选行号并拒绝猜选。另报被围栏遮住的附录标题（2026-12-19 起只有 fence 能遮标题；注释或 raw HTML 里的 `## 附录` 就是结构附录，由 W262/W292 点名，渲染遮住它时归档写入照样拒绝）：形如 `## 附录` 的行在 fence 里，且台账没有结构附录或未闭合围栏吞掉了它时报 `## 附录 at L<n> is hidden inside a fence/comment/HTML block; archive writes refuse until it is moved out or removed`；`close`、已关闭行 `--note`、`body --move-evidence` 对同一判定 exit 3/2 拒绝。有可见附录时，正文等单元内闭合围栏里引用的 `## 附录` 只是文字，不报不拒；台账没有任何可见 `## 附录` 时，分不清引用与被闭合块包住的真标题，被遮住的附录形行一律报、拒（文案追加 `and the ledger has no visible ## 附录`），以免写出第二个附录。 |
| W267 | 台账前言的 `issuemd:limits` 格式无效或重复。使用默认值，`--strict` 失败。 |
| W272 | 可见归档正文行数偏高：`archivedLines >= 500` 或 `archivedLines * 5 > 总行数`。**advisory，不参与 `--strict`**。最多列 5 个最大块（按行数、再按字节数），每块含完整编号、大小、关闭表与归档行号（若有），其余显示 `and K more`。有合格单号归属时提示预演 `prune --to-archive`；合并行能够拆分时先提示预演 `split`，无法拆分或归属/边界不可靠时给原因，不推荐直接删除。只统计可见归档。 |
| W273 | 关闭复核记录签名畸形、被围栏/注释/raw HTML 遮住、键重复，或越过所在附录的边界（第十四轮起附录有几个不影响，重复附录是 W266 的事；整帧被注释/raw HTML 遮住、标题已由 W262/W292 点名的帧不再另报 W273）；`supersedes=` 指向不存在的 key、别的 id、同 id 的相同或更晚 key，或同一 key 被两帧取代（第四十轮，#264）；核心节 E120 早退时也会报告。`show --json` 的 `closeNotes` 只含可信记录，`closeNotesComplete:false` 表示历史不可判而非无历史。`--strict` 失败；可能改变歧义历史的写入会被拒绝。第三十五轮（dogfood #202）起保护区间收窄为「坏帧之前最近的完整边界（附录标题或某个完整备注/归档的末行）到 EOF」：写入可以在该边界之前插入一个块（新备注、criteria 记录），也可以在该区间末尾、尾随空行之前追加一个块（`--keep-body` 归档）；区间内任何字节、遮罩或 problem 的改动/移动/删除仍 exit 3。通过时回执多一行 `note: existing W273 left unchanged (Lx)`（写后的行号；整帧被遮住的帧按 W292/W262 命名，第十六轮）；拒绝时按**源文件**行号点名坏帧并给出手修指引。第十六轮（§3.11）起保护区从边界之后的第一个非空行开始，由提交门在写出的字节上判，任何写入方都绕不过。第三十六轮（dogfood #206）：开放项正文 code fence 内任何形似关闭复核记录的行（标题、marker 或 end marker）都是引用示例，可以写入；fence 外仍拒绝。 |
| W274 | 已关闭行的判据被压平且没有条目记录（`；` 后接列表标记、可机械切分；每台账一条汇总），或已有记录但单元格指纹已变（记录过期，逐条），或已有记录与单元格的一种**未经证明的切分**一致（逐条，`record matches an unproven split of its cell`：旧版切分器把引号、代码或散文里的「`；` + 列表标记」切开了；核对记录与单元格，若单元格本是一条判据，用 `issuemd sync FILE --criteria-items --drop-record ID` 删除该记录（第三十七轮 B2；预览后 `--confirm --if-unchanged`）；第三十六轮，dogfood #211）。**advisory，不参与 `--strict`**。用 `issuemd sync FILE --criteria-items` **预览**拟记录的条目边界，再以 `--confirm --if-unchanged <预览快照>` 应用；该命令不接受无确认的写入，因为启发式切分只是候选。记录帧本身畸形报 E131（error）。判据已外移到归档文件的单元格（`close --criteria-to-archive`）不计入（第三十七轮）。兼容旧数据的启发式切分与记录一起，在记录功能发布两个版本后移除。 |
| W275 | 同一条正文内非判据标签重复（第三十五轮，#155）：`Duplicate label **X** (L…, L…); show --label returns the first, --before/--move-evidence/--drop-block refuse — rename one`。**advisory，不参与 `--strict`**；`narrow` 仍拒绝会新增它的编辑。Q/A 对话豁免。第三十六轮（dogfood #216）起 W275 与 `--drop-block`、`--move-evidence`、`--before` 的拒绝写出改名办法；第四十轮起该办法是 `issuemd body FILE ID --relabel "NAME" --to "NEW" --occurrence N`（`show --label` 遇重复标签的 note 同），不再是 `show --body-only > b.md` 的往返。第三十七轮（#201/#216）：`--occurrence N`（从 1 起）选第 N 处，适用于 `show --label` 与 `body --before`/`--drop-block`/`--move-evidence`，重复拒绝文案点名它；选独立参数而不是 `LABEL#2` 后缀，因为标签文字本身可能以 `#12` 这类编号引用结尾。 |
| W276 | **只在写入时出现，`check` 永不报告**（它只看一份文件，看不到历史）。`body --body-file`、`body --from-manifest`、`criteria`、`narrow` 删掉判据条目时，`--json` 的 `warnings` 带 `{code:"W276", id, line, message, removed:[…], from, to}`，文本模式打印 `warning: removed N of M criteria items for #ID: …`。全部删除需显式选择（`--drop-criteria` 或 manifest 条目的 `"dropCriteria": true`），此时 message 为 `removed all N criteria items on purpose (--drop-criteria)`（manifest 路径写 `("dropCriteria": true)`）。「删除」只指**没有对应项**的条目：条数不变的改写不算 W276，文本打印 `note: reworded N criteria item(s) for #ID: '旧' → '新'`，`--json` 顶层带 `criteriaChanged: [{id, from, to}]`（manifest 的 `items[].criteria.changed`）；被删条目与新增条目按字符 bigram 相似度（加首尾标记，≥ 0.3，取全局最高者优先）配对为改写，配不上的才是 `removed`（无关的替换 = 删除 + 新增）。第三十六轮（dogfood #217/#220/#225），第三十七轮 A2。 |
| W277 | 归档文件 `<stem>.archive.md`（§7.2a）有问题：归属头缺失、损坏或指向别的台账；尾部不是完整帧（`the tail from here is not a complete frame`）；中间有畸形帧或帧间夹杂文本；含 BOM、CRLF 或非法 UTF-8。归属头指向别的台账时消息为 `'<name>' records ledger 'x.md'; after renaming the ledger, rename the archive and edit its line 2 to \`ledger=y.md\``。名字无法推导（台账是硬链接，或目录里有只在大小写或 NFC 规范化上相同的名字）不报 W277，而由依赖它的指针报 W278。诊断的 `line` 是台账里的行（附录指针处）；涉及帧的消息另带归档文件自己的行号（`<name>:Lx`）。**不是 advisory，`--strict` 失败**。尾部不完整只阻止会追加归档的写入（默认 close、`prune --to-archive`）；工具从不截断，手工删除或补齐后重试。`check -`（stdin）不读归档文件，不报 W277/W278。第三十六轮。第四十轮（§4，§11 S2）：本版不写的帧 kind（`FRAME_KINDS` 之外，例如更新版本写的 kind）报 W277（`archive frame kind=X is not known to this version of issuemd; it is kept as is …`），帧照常解析、保留，不阻止追加——安全方向是「报出来、不删」。实测（第四十轮前的构建对本轮写出的台账与归档文件）：旧版对任何 kind 都静默接受（解析器只要求 `kind=[a-z][a-z0-9-]*`），所以读到 `kind=close-note` 帧既不报 W277、也不报 W279；它不认 `kind=close-note` 指针（`ARCHIVED_POINTER` 不匹配），把指针块当普通附录文字原样保留；`show` 只列附录里剩下的 note；`close --note` 仍取到正确的下一个 key（`keep-latest` 必填 ≥1，最新一帧总在附录）；`reopen`、默认 `close` 追加 body 帧时不动指针行，也从不改写归档文件已有字节；之后用新版读，全部 note 照常读回。 |
| W278 | 指针 `<!-- issuemd:archived … -->` 有问题：指向的帧不存在或 sha 前缀不唯一；归档文件缺失或不可读；指针挂在开放 id 或不存在的 id 上（开放 id 的消息点名帧：`the backed-up body is frame sha256 <16 位> in <name>; compare it with the open body … before restoring it by hand or removing the pointer`，不建议直接删指针）；同一 id 多条指针；该 id 同时有附录 kept-body 归档。**不是 advisory，`--strict` 失败**。这是「备份没了」的唯一信号。手工删掉的 **body 指针**（帧还在）不报：`--drop-body` 本就不留标记，二者无法区分（第三十六轮）；手工删掉的 evidence/section/criteria 指针不报 W278，而是由 W279 汇总报出（第三十七轮）；属主 id 已被 `expunge`（在 expunged marker 里且没有表行）的帧不算孤儿，不报 W279（§7.8a）。第三十七轮扩展：evidence/section 标记（及 kept-body 载荷内的任何标记）指向的帧缺失或 sha 不唯一；evidence 标记不在自己的开放项正文内（kept-body 载荷除外）；同一 `(kind, key, sha16)` 的就地标记出现两次；criteria 指针挂在开放 id 上；section 标记位置不对：落在核心节或表格节里（例如 `## 正文` 的正文内、附录指针块）或任何节之外，或所在节的标题与帧标题「…」不符（标记必须跟在它被搬走的那一节的标题之后）；evidence/section 标记的上一行不是 `**外移记录[ k]**` 标签（读取与 `--from-archive` 都用不了它，手工把标签行放回标记正上方）；已关闭行的判据单元格以 `（全文已外移）` 结尾但附录没有该 id 的 criteria 指针（放回指针，或用 `close FILE ID --criteria "TEXT"` 改写单元格）。第四十轮（§4）：close-note 指针（`kind=close-note key=ID.N`）指向的帧缺失或 sha 不唯一、归档文件缺失或不可读（消息 `#ID's moved close note ID.N is in …`），以及指针块首个标记上方没有 `**外移记录**` 标签行（`show` 不读它）。只依赖台账的几项在 `check -` 也报。归档文件缺失时（第三十九轮，dogfood #258）：每条消息改为「若台账是复制或改名来的：把 `<原名>.archive.md` 复制为 `<新名>.archive.md` 并把它的前两行改成 `# <新名> 归档` 与 `<!-- issuemd:archive-file:v1 ledger=<新名> -->`」（第四十一轮；工具只读第 2 行，第 1 行是文案），同目录下若有 `*.archive.md` 含台账指向的全部帧（kind、key、sha 前缀都对上）则直接点名它；一个缺失或不可读的归档只报**一条** W278（第二十七轮起，`docs/superpowers/specs/2026-12-23-external-file-diagnostics-design.md`；此前文本折叠、`--json` 逐条）：`file` 是归档名，`ids` 是全部受影响编号，`line` 是第一处指针，消息写明指针数与编号，文本与 `--json` 相同，文本里不会被「前 3 条」截掉；有退休小节时不给 `--archive-lost`（该命令会拒绝），仍给恢复与 `--adopt`。只在归档缺失时才扫描同目录的 `*.archive.md`（最多 16 个）。第四十一轮 B3：归档缺失文案末尾加 `if it cannot be found, record the loss with issuemd sync FILE --archive-lost --dry-run`（§7.7a）。 |
| W288 | **advisory**（第四十三轮 #277/#281）：evidence、section 或 close-note 帧无人认领，且载荷仍逐字在台账里；body 需逐字匹配同 ID 唯一开放正文。排除 criteria、已 expunge 且无活动行的编号。恢复内容与中途失败可能留下同样的可观察状态；不是外部写回检测。`check --json` 给 `archive.unclaimedFrames: [{kind, key, sha16}]`。 |
| W279 | **advisory**，每台账一条汇总（第三十七轮）：evidence、section、criteria、close-note（第四十轮）帧没有任何标记指向（台账、body 帧载荷、kept-body 载荷都没有），载荷也没有逐字出现在台账里或某个关闭项的 body 帧里（搬回后又默认关闭，文本随正文进了 body 帧）；criteria 帧另外要求它是该 id **最新**的 criteria 帧（按归档文件中的顺序；更早的帧是 reopen 之后再关闭、再外移留下的历史，从不报），id 不是开放项，且单元格要么仍以 `（全文已外移）` 结尾（指针丢了），要么已被改写（`close --criteria --replace-archived-criteria`）而条目化后与帧的判据不相等（相等即视为原文已手工放回，不报）（第四十轮 §5、§11 B3，dogfood #249；此前单元格一被改写就不报，丢指针是静默的）。`check --json` 给 `archive.orphanFrames: [{kind, key, sha16}]`。body 帧不报。 |
| W282 | **advisory**（第四十轮 §3.3 / §11 S3，dogfood #245）：每台账至多一条。`1..上界`（有 high-water marker 用它，否则表内最大号；expunged 号计入上界）中不在任何表行（合并/区间行展开）、不在 `expunged` / `skipped` marker、不在被引用表（W225）、不是关闭备注保留号、且未被 W271 报告的编号。短列表用完整压缩号段，超过显示预算则指向 `check --json` 的 `diagnostics.warnings[].missingIds`；带 `missingIds: number[]`（全部观测缺号）及 `gapScope`（`ledger-only`、`archive-absent`、`archive-checked`、`archive-incomplete`）。范围描述读证据，不证明历史上未用；轻量读视图不会为此增读伴档。只缺一个号时该 warning 另带 `id: "N"`（第四十一轮 H3a，#245；`missingIds` 不变，多个缺号不带 `id`）。advisory，不使 `--strict` 失败。`sync FILE --expunged (--dry-run \| --if-unchanged S-I)` 把当前全部缺号并入 `expunged` marker（无缺号为 `(no changes)`）。有缺号时必须先 `--dry-run` 再 `--if-unchanged`，裸命令 exit 2；配套归档中已外移轮次的表格占号及关闭复核帧占号也视为存在；id 范围超过 100,000 时跳过 W282，`check` 输出 `note: W282 skipped: the id range exceeds 100,000`（`--json` 为 `notes`），`sync --expunged` 同样提示。 |
| W283 | **advisory**（第四十轮 §4，dogfood #235）：同一 id 的关闭复核记录 key（附录里的帧 ∪ 外移指针）断号：`#1 close note keys skip 1.2`。key 从 1 起按 max+1 分配，所以 1.1、1.3 在而 1.2 不在（既无帧也无指针），只能是手删了一帧；比最大 key 小的缺号都报（含缺 1.1）。删掉最新一帧或唯一一帧不留痕迹，**不检测**（交给 git，§11 判据折扣）；该 id 有 W273 时不报。 |
| W284 | **非 advisory**（第四十轮 §6/§11 S4，dogfood #247）：附录里受管块之后、下一个标题之前的游离正文。受管块只认带 end 的：关闭复核记录帧、关闭判据记录、指针块（最后一个 marker 行；close-note / body / criteria 指针）；kept-body 归档（无 end 标记）与 section 指针之后不报。run = 块后到下一个任意级标题或下一个受管行之间的非空行，围栏、HTML 注释、raw HTML 内的行不算，区间 L<首>–L<末> 是首个到末个可见非空行（含其间的空行、围栏、注释、raw HTML 行；与 `section --drop` 删掉的内容一致，另加你补的标题行和其后的一个分隔空行）；消息的行数与字节按整个区间算（第四十一轮 A10）：`line(s)` 是区间总行数，括号里 `(N with text)` 是可见非空行数，bytes 是区间每行字节 + 1 之和。每个 run 一条：`63 line(s) (20 with text) through L182, 4693 bytes after the close note #519.1 belong to no block; preview safe repairs with issuemd sync FILE --appendix-strays --dry-run; ambiguous ranges stay untouched`（诊断自身的行号 L120 由渲染层给出；2026-12-19 起消息不重复自己的行号，只写其他行）。用 §7.7c 的受审修复在原位为可证明的区间补标题。`check --json` 的 `size.strayAppendixBytes` 是所有 run 的字节和；`unattributedBytes` 含义不变；文本汇总在非 0 时多 `stray 附录 text N bytes`。写入在附录顶部放受管块（关闭复核记录帧、关闭判据记录、body/criteria 指针块）时，放在 `## 附录` 正下方的**引言散文**之后（第四十轮修复波）：引言是标题下、第一个标题/受管块/`issuemd:` 标记/围栏或 HTML 之前的可见非空行（其间空行算在内），因此引言不会被挤到块后变成 W284；早先已被挤下去的文字仍报 W284，受审修复只原位整理，不猜是否应移为引言。实现在 `stray-appendix.ts`，复用 `inventoryCloseNotes` / `inventoryCriteriaItemsRecords` / `archivedPointers`，不新增块行解析。 |
| W285 | **advisory**（#237、#389/#390）：开放项正文最后一处非空 `**关闭时判据**` 与当前 canonical 块不同；围栏示例不算。比较沿用正文实际条目边界、历史单元格可证列表边界、解转义、去 hash 包裹及空白规整，不因某一次关单选了内联备份而改投影。`check` 与从正文取判据的 `close` 拒绝（exit 2）共用指引，用实际 canonical 标签、历史行号和真实文件/ID。优先读整份正文、保留历史；当前块无歧义且需纠正时，先预演 `criteria --criteria-file PATH --dry-run`，也可指定关闭态并预演显式提交经审阅的 `--criteria`。不复用 W264；`narrow`、`body --before` 的「不得新增诊断」守卫不计 W285。汇总归 `other`。 |
| W289 | **非 advisory，会使 `--strict` 失败**（第四十二轮，#283）：可见台账行及有有效指针的归档正文帧中 `issuemd-evidence-*` 锚点（`{#A}`、`id="A"`、`id='A'` 或 `id=A`）没有有效 `#A` 提及时，`check` 在第一处定义（归档正文则在指针）报 `moved evidence #A has no link in the ledger`。定义同行的显式链接目标计为提及，裸 `#A` 不计；围栏、行内代码跨度和 HTML 注释中的定义不计，raw HTML 中的定义照计；不同锚点的公共前缀不算提及。`FILE.md#A` 仅在文件名等于台账自身文件名且前面不带路径时计入。围栏、注释、代码跨度和普通文字中的字面提及都计入。写入和预演回执不报 W289。只有定义在 `## 附录` 内、锚点恰为 `issuemd-evidence-N`（N 为数字），且该编号独占唯一的开放表行时，才给出 `issuemd body FILE N --append --body-file -`；其余情况可将定义移回原 issue 正文，或手工补写链接。 |
| W280 | **只在写入时出现，`check` 永不报告**（同 W276：`check` 只看一份文件，看不到历史）。第三十八轮（#215）：`body --body-file` 整篇替换与 `body --from-manifest` 用同一个比较函数配对写前/写后的块（按标签 + 第几次出现；同标签先配文字相同的副本，再按顺序；重复标签剩下的一份可配给文字相同的新标签，或只加了编号（`复核记录` → `复核记录 2`）且内容对得上（内容相同，或原块第一行非空内容作为一行保留）的新标签，记为改名而不是删除；内容无关的 `复核记录 N` 算删除：报 W280 removed，manifest 照常要求 `allowRemove`），对每个**删除**、**清空**（标签留着、内容没了）或**缩水**（标签留着、非空行减少）的可见块，以及第一个标签前的散文 `(preamble)`，在 `--json` 的 `warnings` 放一条 `{code:"W280", id, line, message, label, occurrence?, change:"removed"\|"emptied"\|"shrunk", lines:{before, after}, bytes:{before, after}}`（`lines` 数非空行，**含标签行本身**：`**根因**：甲` 加四条列表项是 5，只剩标签行是 1，清空的块 `after` 为 1、删除的块为 0；`bytes` 去掉首尾空行；`occurrence` 只在写前该标签出现多次时给出；`line` 是该 issue 标题行）。不设门禁、缩水不需要 `allowRemove`（manifest 原有的删除/清空闸门不变）。只改写、非空行数不减不报。文本模式缩水另打一行 `warning: W280 #ID blocks shrank (non-empty lines): **根因** 5 → 1`（至多列 3 个）；删除/清空沿用 `removed non-empty block(s)`、`loses text in` 两行。 |
| W290 | **非 advisory，会使 `--strict` 失败**（第四十四轮 #124/#155/#241）：判据列表之后，普通说明或短注意类标签后的可见候选列表并未进入 `criteriaItems`。候选不是归属断言。`check`、`show`、`list --with-body` 的 JSON 诊断带 `candidates: [{line, firstItemLine, reason}]`（台账绝对行号）。从正文取判据的单条和批量关闭退出 2，不写入；`--keep-body` 也不放行。审阅后修正文，或明确选择 选择关闭状态后传 `--criteria TEXT` / `--no-criteria`。明确独立标签、带章复核块及文字示例不算候选。 |
| W292 | **非 advisory，会使 `--strict` 失败**（2026-12-19，标题模型，#401）：**只有代码围栏能遮住标题**——在 fence 之外的 ATX 标题对 issuemd 一律是结构（主解析、归档清单、`sectionOwners`、`read`、`adopt`、大小统计共用 `scan` 这一个来源），raw HTML 与注释都不遮标题。raw HTML 块在渲染里遮住结构标题（H1/H2、正文下的 `### Issue N:`、附录下的 H3）时，在块的起始行报一条，点名被遮的标题（至多 3 个，再 `and N more`）：`raw HTML block <pre> hides L70 "### Issue 3: …" from rendering, but it is still structure to issuemd. Quote examples in a code fence, or close the block before it`（`<div>` 等到空行结束的块提示 `put a blank line before it`）。注释的同类情形由 W262 报告并同样点名。写入新增 W292 时拒绝；`adopt` 遇到源文件里遮住结构标题的 raw HTML 或注释时拒绝转换；归档写入在结构 `## 附录` 被遮住时拒绝；`section --to-archive`/`drop` 的区间末尾仍在未闭合块里时拒绝（不把块切成两半）。段落里单独一行的标签（`text` 后接 `<img src=x>`，CommonMark 7 型）不能打断段落，不开 raw HTML 块。第十七轮：行首开的注释（缩进 ≤ 3 的 `<!--`，单行或多行）是 CommonMark 第 2 类 HTML 块，闭合后段落已结束，其后单独一行的标签照常开块；跟在段落文字之后开的注释是行内的，闭合后段落继续，其后的单独标签仍是段落文字。附录遮挡与正文视图同一条规则（`startsCommentBlock`）。第十八轮：注释在哪开、在哪关只有一处（`scan.ts` 的 `commentEnd`/`scanComments`）：`<!--` 之后从开头偏移 +2 找第一个 `-->`，所以 `<!-->`、`<!--->` 是完整的空注释；上一行开的注释在本行第一个 `-->` 关闭，其后同一行的 `<!--` 照常开新注释（渲染近似：没闭合的 `<!--` 遮到下一个 `-->`）。表格可见性扫描只认独占一行的 `-->` 作接续关闭，是有意的例外。第十九轮：`--!>` 也结束注释（HTML 分词器的行为；从开头偏移 +4 起找，`<!--!>` 不结束）；行首开的注释被 `--!>` 结束而本行没有 `-->` 时，CommonMark 第 2 类块仍开到含 `-->` 的行，两处遍历把这段当原始 HTML 块。围栏的开/关规则只在 `fenceOpener`/`closesFence`，逐行状态只在 `FenceTracker`；`htmlBlockLines` 的块规则读 `rawHtmlBlockEnd`（单独一行的 `</pre>` 等闭合标签与其它单独标签一样开一个到空行的块）。引用块、列表项内能确认的原文边界见 §3.12；此规则不是完整 CommonMark 容器解析。 |
| W293 | advisory（第十轮；第十一轮扩展，§3.6）：台账有格式词用另一种语言拼写（`foreignSpellings`：角色标题、表头、受管块、前言、开放正文的规范标签）。照常读写；给出 `issuemd adopt FILE --dry-run`，adopt 改成台账自己的拼写。消息不列行号与个数。 |

### 6.3 `--verify-commits`（默认关）

扫描可验证的短哈希（含已关闭表判据列里的）→ 先确认台账目录位于 Git worktree，再运行 `git cat-file -e <sha>^{commit}`；Git worktree 中缺失报 `W240`。非 Git 目录报 `W263` 并跳过，普通模式可成功、`--strict` 失败。

### 6.4 输出契约

```text
$ issuemd check issue-20261119.md
file: issue-20261119.md
open 15 (未决 8, 部分解决 7)   closed 61
error E106 x15
  L1819 #65  body: P0 安全：loopback 免 token 且不校验 Origin/Host，任意网页可 POST /api/orders…
             row : loopback 免 token 且不校验 Origin/Host
  … (14 more, use --json for all)
error E111 x13
  L1053 #56  已关闭，但正文区仍有 `### Issue 56:` 块
  … (12 more)
warning W206 x2
  …
error 28, warning 2。exit 3。
`issuemd sync FILE --titles --prefer=body --move-progress --dry-run` 可预览正文优先并保留旧摘要的标题对齐。
```

`check` / `counts` 文本摘要会列出开放表实际出现的所有状态，包括未声明状态；有效台账的各状态数之和等于 open 总数。结构错误导致编号重叠时，保留每个状态的原始分桶并由 E103 等诊断指出问题。

`--json` 时 stdout 只有 JSON：

```json
{
  "file": "issue-20261119.md",
  "counts": { "open": 15, "closed": 61, "byStatus": { "未决": 8, "部分解决": 7, "已修": 61 } },
  "ok": false,
  "diagnostics": {
    "errors": [{ "code": "E106", "id": "65", "line": 1819, "expected": "…", "actual": "…" }],
    "warnings": [{ "code": "W206", "id": "65", "line": 1830, "message": "重复标签 现象" }]
  }
}
```

`check --json` / `counts --json` 在存在外部引用表时附 `citedRows: [{ line, reason, ids }]`，与 `list --json` 同一口径，无引用时省略。`list` / `counts` / `show` / `find` 的完整 `--json` 视图与 `check --json` 使用同一个 `diagnostics: { errors: [], warnings: [] }` 结构（数组可为空，`list --ids-only` 仍保持紧凑）。诊断只在这一处；`check` 顶层的同值别名 `errors` / `warnings`（dogfood #189）已在 0.2.0 前删除。相同结构不意味着检查范围相同；`snapshot` 只标识台账字节。需核对归档占号时使用带实际配套档的 `check`，轻量读视图的 W282 用 `gapScope` 标明实际来源。`counts --json` 的 `counts` 另含 `byPriority: {open: {…}, closed: {…}}`（第三十五轮 D4：开放表与已关闭表分开按 id 计数，各自加总等于该表总数；键 `P0`–`P3` 与 `""`（未设）及任何未声明值，零桶省略，dogfood #200）。`check --json` 另含 `references: {ceiling, tableMax, highWater}`：裸写 `#N` 仅在 `N ≤ ceiling` 时按本台账引用（W271/占号），`highWater` 无标记时为 `null`（dogfood #154/#166）。`list --priority`/`--status` 接受重复 flag 与逗号分隔，取并集（单个值输出不变）；某个值非法则 exit 2 并点名；逗号列表含空元素（`P2,`）exit 2。文本 `check` / `counts` 按开放表逐状态计数，未声明状态也照实列出，W220 提醒词表不匹配；`list --status` 可筛出实际存在的未声明词但会输出 W220 提示。`list --priority P` 的 P 若只在另一张表中出现，会提示切换 `--closed`。

---

## 7. 台账写操作

**命令契约（2026-12-18，#393/#394/#396/#398/#403/#404/#405）**：

- 目标不存在一律 exit 1：issue id（含 `limits --id`、`sync --ids`、`relate` 的端点）、`read`/`section` 的标题。目标存在但状态不对（已关闭、区间行、合并行等）是 exit 2。
- 目标先于输入：`close`/`body`/`criteria`/`narrow` 读输入文件失败（exit 2）时，若命令点名的 id 不在台账里，改报 `no such issue`（exit 1）；成功路径不多读一次台账。
- 多 id 的 `priority`/`status`/`close`，`--json` 失败信封在任何阶段都给 `ids`（不再给 `id`）。
- 同一个单值选项给了两个不同的值时 exit 2：`--title is given more than once with different values ('A', 'B'); pass it once`；同一个值重复视为一次。布尔选项重复一律 exit 2，显式多值选项与 `list --status/--priority` 的并集不变。以 `-` 开始、形似选项的值用 `--flag=VALUE`；`--` 后不再解析选项。
- 写命令同时给 `--dry-run` 与 `--if-unchanged` 是用法错误，exit 2，不读入以备应用。`compact --closed-records` 的非法 `--if-plan` 同样是用法错误；格式合法但绑定已改变仍 exit 4。模式专属的选项不可跨模式，例如 `sync --force` 只修饰 `--criteria-labels`，`sync --confirm` 只修饰 `--criteria-items`。
- 读写命令打开台账失败用同一措辞：`cannot open 'FILE': not found`（不再泄漏 `ENOENT`/`lstat`）。
- 输入文件的格式错误点名调用者实际用的选项（`narrow --note-file` 不再说 `--body-file`）。到达内容校验时，非法或截断 UTF-8 退出 2，绝不以替换字符写入；可以明确输入合法编码的 U+FFFD。文件读不到与无法解码分别报告。原始输入字节仍用于预演绑定；已变更受审输入按既有重试语义处理。
- `show` 接受表里任意写法的区间（`7-20`、`7~20`、`7 – 20`），按 `7–20` 读。
- issuemd 自己写出的普通文件（`adopt --report`、`expunge --to`）不能占用伴档名：`*.archive.md`、`*.archive.md.idx`、锁文件名，exit 2。

三条共同约束：

1. **原子**：算新内容 → 写同目录临时文件 → `fsync` → `rename`。任一校验失败不落盘。
2. **行级**：未涉及的物理行按原字节照抄（CRLF / BOM / 无尾换行 / 模式位）。diff 只含预期行。
3. **可预演**：`--dry-run` 输出 unified diff（每个改动区域一个 hunk，3 行上下文）并 exit 0。diff 能直接喂给 `patch`（第十一轮）：文件没有尾换行时最后一行后面带 `\ No newline at end of file`；同一处改动里先列删除行再列新增行；CRLF 文件的内容行保留 `\r`。预演只读取当前状态。真实写入仍受锁和 E130 的保护。
   - **预演令牌**（#251、#213）：`snapshot: S` 中的 `S` 是台账字节的 sha256 前 16 位。以 `--if-unchanged` 应用的预演给出 `S-I`（文本提示、JSON 的 `ifUnchanged` 和 `nextCommand`）。`I` 共 48 位十六进制，依次为台账 realpath 和父目录 `<dev>:<ino>` 的 16 位摘要、外部输入字节的 16 位摘要、解析后的写操作的 16 位摘要。输入按参数名排序，同一参数保持读入顺序，再将 `参数名\0字节数\0字节` 送入 sha256；无输入用空输入摘要。操作绑定动词、目标编号、有序 positional 和写选项（含内联文字）；不绑定显示参数和预演门禁。`expunge --to` 绑定解析后的目的地，非原始相对路径。第四十一/四十二轮两种旧预演令牌 exit 4，需重新预演。
   - **应用顺序**：先校验台账身份，再校验操作和目标，接着用原始输入字节校验摘要（早于输入格式检查），最后校验内容快照。同内容副本的身份也不同（E132 exit 4）。操作变化是 `plan-changed`；输入变化是 `inputs-changed`，列出输入与预期、实际摘要。前面都匹配但内容变了则报 E130。格式无效退出 2，十六进制大小写均可。`check`、`list`、`show` 和 `counts` 的 JSON `snapshot` 字段仍给裸 `S`，只校验内容。读外部输入（包括标准输入）时，条件应用必须给完整 `S-I`，裸 `S` 在读取输入前退出 4；没有门禁的直接写及适用的 `--if-plan` 不变。无改动的应用也校验令牌。
   - **普通正文受审效果（#308 / #343）**：`body --body-file` 的有改动预演输出 `S-I-r1-DATE-HASH`。应用以预演日期重算标签和章，且最终台账字节必须与预演一致；给旧 S-I 作有变更的条件写、生成内容漂移或试图把新版令牌用于另一写入模式，都拒绝且不写台账。追加预演另报实际目标 issue 和插入位置，补丁里的邻条上下文仍按文件坐标渲染。
   - **破坏性应用门禁（#308/S3b）**：`expunge`、`prune`（含 `--to-archive`）、`section --drop`、`body --drop-block` 应用时要求预演的完整 `S-I`；给裸 `S` 或旧版不完整令牌为 exit 4（`plan-changed`），不写入。未给门禁仍按原用法拒绝；`prune` 仍要求 `--confirm`。`close` 带 `--if-unchanged` 时，未备份删正文、显式改判据或清空当前判据的计划也拒绝裸 `S`；无门禁的单条直接关闭及从正文提取判据的默认关闭不变。`sync --expunged` 也要求完整 `S-I`，令牌绑定归档的解析路径与文件见证，应用在锁内重验；旧预演重做。其它动词的裸 `S` 比较与交换契约不变。
   - **可照抄的应用命令**（#242）：有改动的预演在 stderr 末行打印 `next: <命令>`，JSON 中同一字段为 `nextCommand`。命令从原 argv 移除 `--dry-run`、`--json` 及旧门禁参数（`adopt` 也移除 `--report`），按 shell 规则引用各参数，应用参数插在 `--` 之前。默认用 `--if-unchanged S-I`；`prune` 和 `sync --criteria-items` 还要 `--confirm`。若预演读了 stdin，应用时须重新送入相同字节，`next:` 前会提示。若直接文件参数读到一次性输入（如 `/dev/fd/N` 或 FIFO），仍给出预演和令牌，但不生成 `next:` / `nextCommand`；将相同字节放在普通文件，用原 `--if-unchanged` 应用。仅应用计划的路径绑定不因换名而放宽。`--all-open` 的批次汇总行 `batch: …` 排在逐 id 明细之后、`next:` 之前（`next:` 恒为 stderr 末行；第四十二轮 C2）。无改动的预演保留 `snapshot` 和 `dryRun:true`，省略应用命令。
   - **仅记复核**（#350/#376/#378）：`narrow FILE ID --note TEXT` 或 `--note-file PATH|-` 不需要重传判据或改状态。纯文本生成具日期的 `**复核记录**`；明确复核头可自带日期及主题，同名用副本号。首行明确复核头的可见尾部生成戳仅作输入模板，不信任旧值；只有能验证目标章号来源并盖新戳才应用。其他注释和空白复核拒绝。复核专用预演绑定日期。显式轮号和日期、单个可定位的复核块，可生成 `S-I-r3-DATE-HASH-OFFSET`。同一开放项上两份独立的 `narrow` 复核可按任一顺序应用原令牌，分别插在判据前（无判据则在正文末），回执 `roundSeq` 给实际章号。原正文/判据边界变化、同轮冲突、再用已应用的令牌或合并后超限，均退出 4 且不写入。复制旧戳、归档历史不完备等不能证明局部效果的复核沿用整账验证。`narrow FILE ID --note TEXT --status OPEN --dry-run` 可一次审阅「保留判据、记录复核、变更开放状态」，只接受该预演的完整效果令牌。实际变更状态时最多签发精确 r2：无关 issue 的写入不触发重审，目标行变化（即使已是目标状态）或正文边界变化都必须重审。状态未变时仍记复核，并沿用既有复核语义；单独改状态仍用 `status`。
   - **文件输入**（#380/#384）：一次调用至多一个直接文件参数为 `-`，即使使用 `--flag=-`。组合需要另一份普通文件，不必拆成两次写入。`criteria`/`narrow` 多行 `--criteria-file` 要明确 Markdown 列表（如 `1. …` 或 `- …`）。每项的 `--add-item`/`--item-text` 接受一层粘贴列表标记，落盘标记由目标列表决定；空、嵌套及主题分隔线拒绝。旧版带前缀的单项令牌需要重预演。
   - **已知空号**（#383）：W282 不证明历史。未知空号保留 advisory，误删行从历史恢复。`sync FILE --skipped --ids LIST --dry-run` 仅为明确确认可复用的缺号登记现有 skipped marker，保持其他空号、高水位及永久退休不变。应用完整 S-I，绑定并复核伴档；`new --id` 可取回而不误用 `--expunged`。
   - **计划令牌**：`close --note`、`compact`、`body --from-manifest` 和 `close --criteria-manifest` 的预演推荐 `--if-plan TOKEN`。`close --note-file` 的 JSON 同时给出可用于 `--if-unchanged` 的 `ifUnchanged`。
4. **不猜编码/行尾**：输入不是合法 UTF-8，或同时含 LF 与 CRLF（任一写都会把整个文件归一成一种行尾），写命令直接 exit 2 并说明原因，不做有损转换。候选内容含裸 CR 时，在任何无变化（no-op）判断之前 exit 2。
5. **只读**：文件本身不可写（`chmod 444`）时真正写入 exit 2、不动文件（原子替换只需目录可写，不查就会无视只读位）；`--dry-run` 照常。
6. **链接**：符号链接路径会解析到目标文件读写，链接本身保留；有其他硬链接的文件写后另一个名字仍是旧内容（原子替换换了 inode），写命令打 warning。

真实落盘后 stderr 增加一行 `wrote FILE <操作> (snapshot S)`。S 根据写后的字节生成，是台账内容的基线。预演和无操作没有这行文本回执。预演的 `--json` `receipt` 在同一句前加 `preview: `（`preview: #1 closed as 已修`；第三十九轮，#253），真实写入的 `receipt` 不变。`new` 的 stdout 仍只含分配的编号。

7. **`--json` 回执**：写命令（`new`/`close`/`reopen`/`status`/`rename`/`body`/`criteria`/`narrow`/`priority`/`split`/`prune`/`sync`/`adopt`/`limits`/`section`/`compact`）接受 `--json`，在 stdout 输出一行 JSON，stderr 为空（成功时）：`{ok, code, command, id?, dryRun, snapshot, snapshotBefore?, inputs?, ifUnchanged?, receipt?, report?, plan?, nextCommand?, diff?, warnings[], stdout?, noChanges?, error?}`。`snapshot` 是命令结束时台账内容的 16 位哈希，作为内容基线。应用以 `--if-unchanged` 为门禁的预演时，传入预演的 `ifUnchanged`，或直接运行 `nextCommand`。预演的 `S-I` 绑定文件身份、输入和审阅过的写操作。裸 `snapshot` 只校验内容。`snapshotBefore`（仅在应用成功时返回，第四十二轮 #268）是本次写入读到的内容哈希，无改动时与 `snapshot` 相同。预演读入输入文件时，`inputs` 给出 `I` 中段的 16 位输入摘要。`warnings` 只含**本次写入新增**的 warning（既有 W274/W202 不重复输出），外加删除判据条目时的写入期 W276、整篇替换删除/清空/缩水块时的写入期 W280（§6.2）；`new --body-file` 与 `body --body-file` 写出**新的**重复标签时，本次 `warnings` 带 W206（判据类）或 W275（其余），与 `check` 同口径，写入不拒绝（第三十九轮）；自由文本提示并入 `report`。`--dry-run --json` 带 `diff` 与 `nextCommand`（应用这次预演的完整命令，见第 3 条；第三十九轮，#242）；预演结果为无变化（stdout 以 `(no changes)` 开头，含 `adopt` 无变化）时不带 `nextCommand`，以 `--if-unchanged` 应用的预演在 stderr 保留完整令牌 `snapshot: S-I (no changes to apply)`，不再说「apply exactly this preview」，也没有 `next:`（第四十一轮 A13）；`close --note --dry-run --json` 带 `plan`（可交给 `--if-plan`）。失败时退出码不变（1/2/3/4），stdout 是 `{ok:false, code, command, error}`，stderr 仍保留原文（解析脚本勿用 `2>&1` 合并两路）。第三十五轮（dogfood #204）：`report` 中同一提示只出现一次（扣除已在 `meta.report` 中的 stderr 行）；参数解析失败（未知选项等）也输出信封；按单号操作的写命令（`close`/`reopen`/`status`/`rename`/`body`/`criteria`/`narrow`/`priority`/`split`/`prune`）信封恒带 `id`。多 id 的 `priority`/`status`/`close` 用 `ids` 代替 `id`（成功与失败都如此）；多 id 的 `close` 另带 `closed: [ids]`、有备份帧时 `archive: {file, created, frames: [{key, sha256, lines, bytes, appended}]}`（单 id 形状不变）、有 note 时 `notes: [{id, key}]`（第四十轮 #261）；`body --body-file` 改变块集合时带 `blocks: {added: [label], removed: [{label, lines, bytes}]}`，`body --drop-block` 带 `blocks.removed`，`section --drop` 带 `section: {title, lines, bytes}`，`close` 的散文拒绝带 `prose: {lines, bytes, labels}`。第三十六轮：默认备份的 `close` 带 `archive: {file, kind, key, sha256, lines, bytes, appended, created, durable}`（§7.2a）。第三十七轮：`body --to-archive`（含 `--all-open`）带 `items: [{id, runs: [{from, to, lines, bytes, sha256, blocks: [{label, order, riding, lines[]}]}], kept: [{label, reason}], skipped: [{label, reason}], unordered?}]` 与 `archive: {file, created, durable?, frames: [{kind, key, sha256, lines, bytes, appended}]}`；`--dry-run` 的归档部分只列帧头与字节数，不打印载荷 diff。

**Exit 4 重试信封（第四十二轮 B1）**。JSON 顶层含 `reason` 和 `snapshot`。`snapshot` 是拒绝时重新读取的台账原始字节的 SHA-256 前 16 位，读不到为 `null`。它供重新预演时对照。`expunge`、`body --drop-block` 等删除操作须重新预演、审阅，再应用预演给出的令牌。`unlock` 的 exit 4 保留 `lock`、`checks`、`removed` 和 `dryRun`，并给出 `reason` 和 `snapshot`。

| `reason` | 情况与恢复方式 |
| --- | --- |
| `ledger-changed` | 台账读取期间或写入前发生变化，或内容与预演快照不符。重读并重新预演。 |
| `plan-changed` | 计划不再匹配，预演令牌来自旧版，或归档文件、`expunge` 目标发生变化。用所需参数重新预演。 |
| `wrong-file` | 预演令牌绑定另一份台账。确认路径并在所需文件上重新预演。 |
| `inputs-changed` | 输入字节摘要不符。`inputs` 提供 `expected`、`actual` 两个 16 位摘要和实际读取的 `read: [{flag, path}]`，stdin 的 `path` 为 `-`。复核输入后重新预演。 |
| `input-unstable` | 清单或输入文件在读取时发生变化。等文件稳定后重新预演。 |
| `lock-held` | 等锁超时。`lock` 提供 `path`，能读取时另有 `pid`、`host`、`ageSeconds`。稍候原样重试。 |
| `lock-lost` | 写入期间丢锁，或 `unlock` 遇到另一进程在移除锁、锁已改变。写入稍候原样重试，`unlock` 先重新预演。 |

文本模式保持 stderr 首行，非锁类拒绝末尾追加 `snapshot: S (current; re-run the preview)`。`changed: [{id, label, why}]` 的受影响条目明细交由第四十三轮提供。

### `limits`

`issuemd limits FILE --body-bytes N --body-lines N` 在首个 H2 之前写入 `<!-- issuemd:limits: body-bytes=N body-lines=N -->`。每个值为正安全整数，可只设置一维。`--clear` 删除标记并恢复默认值。支持 `--dry-run` 和 `--if-unchanged`。只有前言中可见、独立成行、且不在 fence、多行注释或 raw HTML block 里的标记才生效；示例内容（如 `<div>` 中的标记）保持用户原文，`limits --clear` 不会删除。`limits` 可按台账配置。行数更贴近阅读篇幅，UTF-8 字节数约束输入体积；文本密度会让两个维度在不同语料上先触发：英文约 34 B/行，300 行约 10 KiB；中文约 113 B/行，300 行约 33 KiB。它们不是等价尺度，读取 `--strict` 结果时应同时看 `size` 和生效 `limits`。

`issuemd limits FILE --id ID [--json]` 只读取一个开放项正文的预算，可从 `-` 读取台账。JSON 返回 `{file, snapshot, id, bodyBytes, bodyLines, limits: {bodyBytes, bodyLines}, remaining: {bodyBytes, bodyLines}}`。字节和行数与 W201 同口径，不含标题行；剩余量为限额减用量，可以为负。id 不存在时 exit 1（与所有动词的「目标不存在」同码，#393），id 是已关闭项（没有开放正文）时 exit 2；`--json` 返回 `{ok:false, code, command:"limits", id, error}`。与 `--body-bytes`、`--body-lines`、`--clear`、`--dry-run` 或 `--if-unchanged` 合用时 exit 2。

`check --json` 提供 `limits: {bodyBytes, bodyLines, source}`（`source` 为 `default` 或 `ledger`）与 `size`。既有 `bytes` 是 UTF-8 解码后字符串的字节数，遇无效 UTF-8 可能与原文件不同；`rawBytes` 始终是输入的原始字节。`preambleBytes`、`unsectionedBytes`、`unattributedBytes` 与 `sections[].bytes` 相加等于 `rawBytes`；每节还给出标题及 1-based 起止行。BOM 归前言，末尾 LF 不生成虚构行；未闭合围栏或明确终止符的 HTML/注释使 `sectionsComplete: false`，无法确认的区域计入 `unattributedBytes`。分节使用独立的可见标题扫描，不改变旧正文/归档行数或 check 的退出码。第三十六轮起 `size` 另含 `archiveFile: {name, bytes, frames}`（台账旁归档文件的名字、原始字节数与去重后的帧数，§7.2a）；文件不存在时省略，不计入 `rawBytes`。`check` 的文本摘要也显示体积。`new --body-file`、`body --body-file` 与 `body --append` 的预演及写入在结果超限时都给出 `after / limit / over by`；JSON 增加 `wouldExceed: true` 以及 `after`、`limit`、`over`，三者各含 `bodyBytes` 和 `bodyLines`，未超限维度的 `over` 为 0。W201 仍是 advisory，写入照常应用。外移候选可验证、能改善至少一项超限量且不加重另一项时，提示预演 `body FILE ID --to-archive --keep-latest 1 --dry-run`；仍超限会列余量和裁剪出口。`check` 的 W201 同口径。无法验证外移预演或它不能改善超限时，超限写入与台账文件开放正文的 `check` 均提示用 `body FILE ID --body-file REVIEWED.md --dry-run` 审阅精简副本。`close --keep-body` 在归档 payload 超限时也提示。

### 7.1 `new`

第四十四轮：同名开放行拒绝时给只读 `show` 命令，JSON 补 `existingId` 或 `existingIds`，以及 `existingSummary`。仅在预演阶段对可指定的跳号提供重新预演建议；应用成功后仅说明分配结果，不建议重复创建，`skipped` 的既有结构与范围不变。

```bash
issuemd new FILE --title "Web 侧栏宽度不可调" --status 未决 --priority P2 --dry-run
issuemd new FILE --id 77 --title "…"        # 显式给号（撞号报错）
```

**开账（第一次使用规格 §3）**：`new`（含 `--from-manifest`）遇到只有空白的文件时，按起始台账铺台账再记 issue（第十轮：由词表生成，输入含中文用中文起始台账，否则用英文起始台账即包内 `TEMPLATE.md`，见 §3.5）：预演的 diff 对真实（空）文件，回执加 `note: laid out a new ledger (TEMPLATE.md); rename its '<Project>' title (a Chinese title or criteria starts a Chinese ledger)` 或中文起始台账的同类说明。同目录已有本台账的 `<stem>.archive.md`（大小写/Unicode 拼写不同也算）时拒绝（exit 3，「多半被截断、移动或删除，从 git 恢复」）。其他动词对空文件照旧报 E120。文件不存在时（第一次使用第三轮规格 §2）：`new` 无论带不带 `--create` 都在虚拟空源上完整规划这条命令；`--create` 只是允许落盘的许可（不进操作摘要，带不带它预演令牌相同）。规划失败（未知状态、读不到正文文件、manifest 不合法…）就报这个错误本身，不提 `--create`；预演成功时显示建出来的台账（exit 0），stderr 第一行 `note: 'FILE' does not exist; applying creates it (the next command carries --create)`、`--json` 带 `creates: true`，`next:` / `nextCommand` 在门禁参数前带 `--create`；不带 `--create` 的应用在写前检查（与只读文件同一处 `readOnlyRefusal`，加锁之前）拒绝，exit 2，`cannot open 'FILE': not found; to start a new ledger here, rerun with --create`，`next:` / `nextCommand` 是原命令加 `--create`。所以 `--create` 的提示只出现在整条命令已在这个路径上规划成功之后。开不了账的路径（目录形路径 `dir/`、父目录不存在或不是目录、归档/锁的保留名、同目录已有本台账的归档）先由 `startBlocker` 一处判定，报 `cannot start a ledger at 'FILE': …`，不给下一步命令；悬空符号链接照旧报打不开。`--create`（单条 `new` 与 `--from-manifest` 都可用）：预演与应用都在虚拟空源上按模板规划（快照为空内容，缺失条目的台账身份经其真实父目录解析，与建出的文件一致，所以预演令牌可用）；文件只在提交时于台账锁内创建：先 `wx` 独占占名（权限取 umask），再原子替换这个空文件，替换不成就删掉自己的占位；崩溃留下的空文件本身就是合法起点。`--create` 不建目录；文件已存在时是空操作。

事务：取号（默认 `max+1`，区间端点、allocation high-water 标记与 expunged 号参与）→ 插入索引行（升序）→ 插入正文骨架 → 推进 `<!-- issuemd:high-water: N -->` → 内存重跑 check → 落盘。

正文骨架默认 `**现象** / **根因** / **期望** / **验收判据**` 四个加粗标签；`--body-file PATH|-` 替换的是**标题以下**的正文（不要自己写 `### Issue N:`，标题来自 `--title`）。正文文件里的 `#` / `##` 顶层标题会被拒绝（它会提前结束正文块而 `check` 仍通过），未闭合的 fence 也会被拒绝；`###` 与 Setext 标题由写入门禁以 E110 拒绝；正文文件里**任何位置**出现 `### Issue N:` 标题（例如把 `show --json` 的 `body.text` 原样回写）时 exit 2，报 `contains an issue heading at input LN`——一段正文只容纳一个 issue（第三十六轮，`new` 与 `body --body-file` 同口径）；开头的 BOM 与开头的空行会被剥掉（标题下恰好一个空行，`show --json` 的 `body.text` 去掉标题后原样回写不产生改动）；正文文件可包含 archive marker 的字面文本：新归档以 v3 line count 界定 payload，marker-shaped 内容不作为内部边界；v2/legacy archives 仍由版本规则读取 `&lt;!-- issuemd:kept-body:v2 -->` / `&lt;!-- issuemd:kept-body:start -->` / `&lt;!-- issuemd:kept-body:separator -->` / `&lt;!-- issuemd:kept-body:end -->`。`new` / `rename` 的标题拒绝原始 `&lt;!--` 与 `-->`，避免标题写入 Markdown heading 后开启或结束注释；需要讨论这些分隔符时可写 `< !--` 或 `&lt;!--`。`reopen` 只把归档自己的结束标记与说明行当标记，正文里 fence 中的同样文字原样恢复。

`--priority` 只接受 `P0`–`P3` 或空串（默认 `P2`）。默认取号 `max+1` 超出安全整数范围时 exit 2，要求显式 `--id`。不可读的表行（E108/E109）、规范表以外的 issue 表行（E124）与外来表中保留的编号（见 W225，包括仅保留编号的状态行）也参与取号与撞号检查。新摘要与某个**开放**项的摘要规范化后相同时 exit 2、不写，并点名已有编号——重试的调用方据此知道「已经记过」（dogfood #34）；确需另记一条加 `--allow-duplicate-title`。已关闭项同名不拦。

写入和 dry-run 都用完整候选台账复核所选编号。若本次带入的引用表保留了这个号，`new` 返回 exit 2 并指出候选行号和编号范围。保留现有的默认取号逻辑，其他已登记 issue 仍可被合法引用（dogfood #98）。

`new` 因正文前向引用（散文 `#N`）跳号时（第四十轮 §11 S3，dogfood #250 #256），把跳过的号并入前言 `<!-- issuemd:skipped: … -->` marker，与写入同一次事务（`--dry-run` 的 diff 含该 marker 行，与真写一致），stderr 每个号一行 `note: skipped #N (cited at Ln); if #N is this new issue, use --id N`（`Ln` 为**写入后**的行号，即之后 `check` 报的行；第四十轮修复波起进 marker 的号不再另打一条 `note: skipped #N (reserved by a prose reference at Ln); filed #M` 汇总，汇总只留给被引用表或归档帧占用的号），`--json` 带 `skipped: [{id: number, cited: [{line: number}]}]`（无跳号时为空数组，`line` 同为写入后行号）。不自动分配 H+1。marker 里的号永不再被默认取号分配，即使引用它的散文后来被删；`new --id N` 对 skipped 里的 N 是允许的，并在同一次写入里把 N 从 marker 移除（也不打 W211）。被表格或归档帧占用的号不进 marker（它们另有保留来源）。**显式 `new --id N` 跳过的号（第四十轮修复波；扩展本节，原文只覆盖散文跳号——spec 缺口，待 owner 确认）**：N 大于下一个可分配号时，`max+1..N-1` 中未被表格、关闭备注、expunged marker 或已有 skipped 占用的号在同一次写入并入 `skipped` marker（`--dry-run` 的 diff 含该行），stderr `note: skipped #21–23 (jumped over by --id 24); file one later with issuemd new FILE --id N`，`--json` 的 `skipped` 每号一项、`cited: []`；因此 W282 不报它们、`sync --expunged` 不会把它们烧掉，之后仍可 `new --id` 登记。marker 总数会超过 100,000（E133 上限）时不记录，stderr 注明。

第四十一轮 A14（owner 已裁定）：后缀号 `new --id Na` 与 `new --id N` 同样跳号，按整数部分记录：`max+1..N-1` 中可登记的号写进 skipped marker，note、`--json.skipped` 同形（max 为 1 时 `new --id 5a` 得 `<!-- issuemd:skipped: 2-4 -->`，stderr `note: skipped #2–4 (jumped over by --id 5a); …`），W282 不报，`sync --expunged` 不登记它们。

第四十一轮（F2d/G5）：`new --id N` 因归档 evidence 帧里的表格引用 N 被拒时，若该帧所属 id 是开放行，文案改为 `… cites it; to put that round back first: issuemd body '<file>' <KEY> --from-archive --dry-run (then --if-unchanged S), then edit the table or pick another id`（文件名按 shell 单引号转义）；所属行已关闭或不存在时保持 `pick another id`。默认取号路径的 note 不变。

`new` 与 `body` 没有内联正文选项（第三十六轮，dogfood #226）：`--body`（以及 `--text`/`--body-text`/`--content`）和多余的位置参数一律 exit 2，提示改用 `--body-file PATH`，或用 `--body-file -` 从 stdin 读，并给出示例 `printf '%s\n' 'text' | issuemd body FILE ID --append --body-file -`。

成功写入后 stdout 只有一行：分配到的编号（如 `16`、`393b`），调用方不必再 `list` 猜「最新一行」（多个写者时会猜错）。`--dry-run` 的 stdout 仍只有 diff。

批量新建的 JSON 回执在出现 W205 或 W201 时附 `itemDiagnostics: [{id, titleEscaped?, budget?: {after, limit, over}}]`，按清单项顺序只列受影响的编号。正文调整命令在新增实际落地后使用。

**原子批量登记（#388）**：`new FILE --from-manifest PATH [--create] (--dry-run | --if-plan TOKEN) [--json]` 接受 `{ "version": 1, "items": [{ "title": "…", "file": "body.md", "status": "Open", "priority": "P3" }] }`。只有 `title` 必填；省略正文用骨架，其他默认与单条一致。`file` 相对于清单目录或为绝对路径。使用可重放的正规非符号链接文件，不接受 stdin、显式编号、重复标题覆盖或非此模式的选项。限制 1–1,000 项、清单 1 MiB、正文合计 32 MiB；缺少安全捕获能力的平台（含原生 Windows）明确拒绝，单条不变。

按清单顺序依次分配默认编号，先前条目的散文和引用表只在下一个逻辑前缀生效。本项的编号搜索使用开始时的引用上界；跳表格号段不会中途升高上界。不能证明独立边界的正文或本项的自引 W225 表拒绝整批。预演的 JSON 带最终 `ids`、统一 diff 和 `nextCommand`，成功应用一次原子替换，stdout 逐行打印 ID；JSON 中仍为 `ids`。令牌绑定源台账身份与字节、清单及正文、影响编号的同次伴档读证据或已验证缺席及候选；最终发布前在锁中重验实际输入及伴档，失败不提交，过期 exit 4。使用已验证的恢复入口处理损坏、外来或缺失但有依赖的伴档。

### 7.2 `close`

第四十四轮 #284：单条或批量关闭的正文备份预演，默认输出台账 diff 和新增归档帧摘要（行数、字节数和摘要）；`--json.diff` 与文本 stdout 同形状。若需要可用于核对完整归档新增载荷的组合 diff，预演时加 `--archive-patch`。两种展示的 `archive` JSON 形状、令牌、`nextCommand` 和真实写入内容均相同。`close --note` 的重复回执同时给 `duplicate: true` 与已有的 `noteKey`。

```bash
issuemd close FILE 57 --criteria-from-body   # 正文有散文时先备份到 <stem>.archive.md 再删（§7.2a）
issuemd close FILE 57 --keep-body            # 改为留在 ## 附录；--drop-body 直接删除、不备份
```

**散文闸门（第三十五轮 D1，dogfood #191/#183；第三十六轮由默认备份取代，见本节末与 §7.2a）**：会删除开放项正文的 `close`（默认、`--criteria-from-body`、`--criteria`/`--criteria-file`、`--no-criteria`，含 `--note` 组合）在正文含散文时 exit 2、字节不变，除非带 `--keep-body` 或 `--drop-body`。散文 = 正文载荷所有非空原始行（围栏、注释、分隔线都算），扣除空骨架标签行，以及判据来自正文时被提升的 canonical `**验收判据**` 各次出现（含逐字重复）。拒绝文案给出行数、字节、所在标签（标签前的行记作 `preamble`）与两个出口，按模式区分「besides the criteria it promotes」与「the whole body」；`--json` 失败信封带 `prose: {lines, bytes, labels}`。判定在判据解析与 W264/W268 风险检查之后，直接 exit 2（不改写为 `--if-plan` 的 exit 4）。`--keep-body` 与 `--drop-body` 互斥（exit 2）；`--drop-body` 对已关闭行（追加 note、幂等重试、改判据）是 no-op；plan token 的 `options` 含 `dropBody`。只有骨架 + 判据的正文照旧无需 flag。带 `--drop-body` 的删除回执不再提示 `--keep-body`。guide 受控块（`sync --guide`、`adopt`、TEMPLATE）的关闭行曾改为 `issuemd close FILE ID --criteria-from-body --keep-body`；第三十六轮改回 `issuemd close FILE ID --criteria-from-body`，adopt 输出回到第三十四轮的字节。ADR-0003 有同名修订。

事务：从索引删行 → 从正文删块（`--keep-body` 时把该块移入 `## 附录` 并 warn W250；归档以 `&lt;!-- issuemd:kept-body:v3 -->`、`&lt;!-- issuemd:kept-body:lines:N -->` 保存 exact payload line count，N 条 payload 后有一个独立空 frame 和 `&lt;!-- issuemd:kept-body:end -->`；`reopen` 用同一 locator 恢复原始 N 条记录）→ 已关闭表按编号插入 → 把正文 `**验收判据**` 块提升为判据列（**判据去重的关键**：开放时在正文，关闭后在表）。

判据从哪来（判据不得静默丢失）：

| 参数 | 行为 |
|---|---|
| `--criteria TEXT` | 用给定文本；按标题约定解转义（`\|` 表示字面竖线）。**只接受一行**：含换行时 exit 2，点名 `--criteria-from-body` / `--keep-body` / `--criteria-file` 三个出口，不再静默折成空格（dogfood #174）。空串或全空白 → exit 2（多半是变量没设，要空判据请用 `--no-criteria`） |
| `--criteria-file PATH\|-` | 读一个文件或 stdin；单元格只能存一行，所以多于一行同样 exit 2。仅供 CLI 对称，多行请走 `--criteria-from-body`。该检查在打开台账之后做（退出码仍 2、台账不变）：正文有非空 `**验收判据**` 时文案以 `--criteria-from-body` 为首选并指向 `issuemd criteria` / `issuemd narrow`；没有时不提 `--criteria-from-body`，保留 `--keep-body` 出路（第四十轮 #260） |
| `--criteria-from-body` | 提升正文的 `**验收判据**` 块（`**验收判据：**` 写法等同；标签下 fence 里的内容属于判据；多段或列表以 `；` 连接）。块不存在或为空（fence 里出现的标签行是示例，不算）→ exit 2，不写。若自动提升会删除多块判据、非空的后续判据别名，或 W268 标记的句子形粗体边界，也 exit 2；先审阅并用 选择关闭状态后传 `--criteria TEXT` 明确完整结果，或用 `--keep-body` 保留原文。

| `--no-criteria` | 明确以空判据关闭 |
| 都不给 | 正文有一个无歧义的非空判据块 → 自动提升；若存在 W268 边界、多块或非空后续别名且 close 会删除正文 → exit 2 并要求显式审阅；没有判据时 `--keep-body` 允许空判据（正文整体保留，信息不丢），否则 exit 2，要求三选一 |

**关闭时判据与当前判据不一致（#237）**：发现 W285 时，从正文取判据的关闭（含 `--keep-body`、多 ID）exit 2、字节不变。拒绝点名真实历史行和 canonical 标签，与 W285 同源，提供读回、受审纠正当前判据和显式关闭的路径，默认不建议删除历史。不经 W268/W264/W281 的拼装；`--keep-body` 不绕过判据门禁。显式 `--criteria TEXT`/`--criteria-file`、`--no-criteria` 沿用原有规则。

`close` 从正文区删除正文（ADR-0003；第三十六轮起有散文时先备份，见下）；回执与 `--dry-run` 在 stderr 点名删除或保留的行数与字节数（`removed N body line(s), M bytes …; use --keep-body …` / `kept N … in 附录`），使 `reopen → body --append → close` 不再无提示丢证据（dogfood #183）。已关闭行可直接追加重核记录：`close FILE ID --note TEXT | --note-file PATH|-` 只给 note（或附带与当前相同的 `--status`）时，向 `## 附录` 追加一个新序号的关闭复核帧，表格行与判据不变；给出不同 `--status` 或与 `--criteria`/`--keep-body`/`--no-criteria` 组合仍 exit 2；第三十六轮（dogfood #221）起该追加路径与首次关闭一样有计划：`--dry-run` 打印 `plan: v2:<预览日期>:…`（`--json` 字段 `plan`），真写接受 `--if-plan TOKEN`；来自另一个快照的 token 或已应用过的 token exit 4，绝不写第二条备注。**同一 note 重放（第三十九轮 #234，§12 第 4 条）**：只在这条已关闭项补记分支、且本次没有其他字段变化（只给 note，或附带与当前相同的 `--status`）时，先把 note 文本与该 id **最新一个**关闭复核帧（序号最大）的正文比较；逐字相同 → stdout `(no changes)`、exit 0、字节不变，stderr `note: already recorded as N.K`，`--json` 带 `duplicate: true`（与 `noChanges: true`）。`--dry-run` 同样给 `(no changes)`，不打 `plan:`/`next:`。只比最新一帧：A、B 之后再记 A 仍写新帧；带 `--if-plan` 的应用只按 plan 判断（已应用过的 token 仍 exit 4）。开放项的 `close --note`（真正的关闭）从不去重：close → reopen → 同一 note 再 close 照常关闭并写新帧。**reopen 之后**（第三十八轮，#195）：已有的 `### 关闭复核记录 #N` 帧原样留在附录作为历史，`reopen` 不回收它们；开放项的 `show` 照样列出，第四十轮（#265）起标为重开前的历史：文本标题 `关闭复核记录 1.1（日期，Lnn，重开前）`，`show --json` 的 `closeNotes[]` 每项带 `beforeReopen: true`（只在开放项上；已关闭项无此键；`list --with-body` 不带 closeNotes）；之后再关闭并 `close --note` 时编号接续（`1.2`），不从 1.1 重来。**开放项的 `close --note` 必须显式 `--status`（第四十轮，#265）**：开放项上 `--note`/`--note-file` 的含义是「关闭并留记录」，为只留复核记录而误用会以默认 `已修` 关闭，因此行在开放表、给了 note、没给 `--status` 时 exit 2、零写入（`--dry-run`、`--if-plan` 同样 exit 2，不改写成 exit 4），stderr 三行：`issuemd close: #ID is open; --note on an open issue closes it, so name the closed status explicitly.`、`  to close it:            <原命令（去掉 --if-plan TOKEN）加 --status 已修，按 shell 规则引用>`、`  to only record a review: printf '%s\n' '**复核记录（YYYY-MM-DD）**：…' | issuemd body FILE ID --append --body-file -`（今天的日期；FILE/ID 按需引用）。两条都可直接粘贴运行。已关闭项的补记分支不变（可不带 `--status`）。**更正关闭结论（第四十轮，#264）**：`close FILE ID --note TEXT | --note-file PATH|- --supersedes ID.N` 追加一个新帧，标记行为 `<!-- issuemd:close-note:v1 key=ID.M supersedes=ID.N lines=L -->`（`supersedes=` 可选，位于 key 与 lines 之间），旧帧逐字保留（只追加）。已关闭行补记与开放行带 `--status` 的关闭两条路径都可用（例如取代 reopen 之前的 key）。只接受一个 id、一个 key；无 note、多个 `--supersedes`、多个 id、与 `--criteria-to-archive`/`--criteria-manifest` 同用、KEY 形状不是 `ID.N` 均 exit 2。KEY 必须是该 id 现有且尚未被取代的帧，否则 exit 2 并列出可取代的 key：`issuemd close: --supersedes 1.9 is not a close note of #1; available: 1.1` / `issuemd close: --supersedes 1.1: 1.1 is already superseded by 1.2; available: 1.2`。去重：带 `--supersedes` 的调用总是写新帧（即使文本等于最新帧），唯一例外是重放——最新帧已经 `supersedes` 同一 KEY 且文本相同 → `(no changes)`、`duplicate: true`；此判断先于「已被取代」的 exit 2（§12 R8）。plan token 的值包含 `supersedes`。`show --json` 的 `closeNotes[]`：新帧带 `supersedes: "ID.N"`，被取代帧带 `supersededBy: "ID.M"`；文本 `show` 标题依次加 `，重开前`、`，取代 ID.N`、`，已被 ID.M 取代`。只有通过校验的关系才显示为链接：指向别的 id、不存在或更晚的 key、或同一 key 被取代两次的关系是 W273，`show` 不给这些帧带 `supersedes`/`supersededBy`、文本不加取代标记，`closeNotesComplete` 为 false。`inventoryCloseNotes` 校验关系：`supersedes` 指向别的 id、不存在的 key、同 id 的相同或更晚 key，或同一 key 被两帧取代 → W273（文案点名，如 `Close note 1.2 supersedes 1.7, which does not exist`、`Close note 1.1 is superseded by more than one note (1.2, 1.3)`），按该 id 归属。第四十轮之前的 issuemd 不认识 `supersedes=`，读到新标记把该帧报为 W273（只影响该 id，安全方向：拒绝改动该 id 的历史而不是误读）。

**多 id 关闭（第四十轮 #261，设计 §5/§12）**：`close FILE ID ID… [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|- | --notes-manifest PATH | --notes-dir DIR] (--dry-run | --if-unchanged S[-I])`。位置参数里有两个以上 id 即为批量。按命令行顺序，在内存里对上一个 id 的候选执行与单 id 关闭**同一套**规划（判据推断、正文备份、W264/W268/W281 拒绝、note 帧、判据条目记录），并逐步通过单 id 的写入门禁；结果与同日逐个单 id 关闭逐字节相同。全部 id 规划成功后一次写：所有正文备份帧按 id 顺序一次追加到 `<stem>.archive.md`，台账一次原子替换；没有备份帧时不碰归档文件（平台不支持归档写入也不影响）。最终门禁证明原有关闭复核帧与判据条目记录逐字不变、新增 key 恰为规划集合，被关闭各 id 的 E102 允许消失，`--keep-body` 的各 id 重新校验 v3 载荷。带 `--note` 而无 `--status` 且有开放 id 时，先于「须预演」的拒绝报出（exit 2，重放整批命令并补 `--status 已修`；未给 `--dry-run`/`--if-unchanged` 时同时补 `--dry-run`），一次改正即可。
- 门禁必填：不带 `--dry-run` 时必须带 `--if-unchanged`，否则 exit 2 并提示先 `--dry-run`；预演在 `next:`/`nextCommand` 中提供绑定台账身份及输入的 `S-I`（#213）。单 id 不需要门禁，行为不变。
- 每个 id 必须是开放表里的单号行：重复 id、已关闭行、合并/区间行 exit 2。`--criteria`/`--criteria-file`/`--criteria-to-archive`/`--criteria-manifest`/`--if-plan`/`--supersedes` 与多 id 同给 exit 2。给了 `--note` 或 `--note-file` 时同样要求 `--status`（文案点名第一个开放 id，`to close it:` 重放整条批量命令）；同一段 note 写给每个 id，每个 id 一帧、各自 key。
- 拒绝汇总（与 `status`/`priority` 批量一致）：被拒的 id 跳过，后续 id 在不含它的候选上继续规划；stderr 逐条 `#ID: <该 id 的原拒绝文案>`，末行 `issuemd close: nothing written (k of n refused)`；退出码取被拒者中最大的；**零写入**（台账与归档文件都不动）；`--json` 信封带 `ids`。
- 回执：`wrote FILE #1, #2, #3 closed as 已修 (snapshot …)`，各 id 的正文备份/保留行与单 id 相同。
- 原子性边界：「全有或全无」指规划阶段的任何拒绝零写入。写入时先追加归档帧再替换台账；E130、丢锁或进程在两者之间终止时，已追加的帧留在归档里（无害），重跑同一批命令（重新预演、用新给的 `--if-unchanged`）时全部帧以 `appended:false` 复用。写入中归档文件被改动 → exit 4，文案 `the archive file changed while closing #a, #b, #c; nothing was deleted — retry the same command`，不建议 `--drop-body`；其他归档拒绝列出每个有散文正文的 id 与行数/字节，出口仍为 `--keep-body` / `--drop-body`，`--json` 带 `prose: [{id, lines, bytes, labels}]`。
- 新写入带日期的关闭判据记录、复核或正文备份时，单号和批量 `close --dry-run` 的完整令牌绑定预演日期；应用保留此日期。复用的原帧日期不被改写，预演和应用必须选到相同的帧事实。直接关单（和原先允许裸快照的非破坏性 CAS）仍用应用日；不写日期的关单不增加日期门禁。

批量可用 `--notes-manifest PATH` 或 `--notes-dir DIR` 为各 id 提供不同备注。清单格式为 `{"version":1,"items":[{"id":"3","file":"notes/3.md"}]}`，相对路径以清单所在目录为准。目录读取 `<id>.md`。每个备注 id 必须属于这次关闭，缺少备注的 id 仍关闭；有备注时须显式指定 `--status`。四种备注选项互斥。备注使用原有的 UTF-8 格式和大小限制。两种按 id 读取的方式需要平台支持安全的 no-follow 读取。应用时须传预演给出的完整 `--if-unchanged S-I`。清单字节、目录内的备注文件列表或任一备注文件有变，退出 `4`，不写台账和归档。

`--status S` 选关闭状态（默认 `已修`）。开放项使用 `close --criteria TEXT` 时必须显式使用 `--status` 指定真实关闭状态，否则 exit 2。只改开放项验收判据用 `issuemd criteria FILE ID --criteria TEXT`；这里的文本按正文原文写入。`close --criteria` 则按表格单元格约定解析，`\|` 表示字面竖线；写入会导致反斜杠变化时 stderr 显示读入的单元格值。该命令接受一行非空 Markdown，替换唯一且边界清晰的 `**验收判据**` 块，或在没有判据标签时追加一块。替换或删除现有条目时必须预演并提交完整 S-I；追加、不丢条目的重排及无改动保持原入口。对已关闭编号执行 `close FILE ID --criteria TEXT` 时，只更新关闭表判据格，不改状态、摘要或正文，并在 stderr 报告旧值与新值。**幂等**：若请求的目标状态与判据都已是现值（`--status` 与表格状态相同、`--criteria` 与表格判据相同，或该状态不带判据地重试），返回 `(no changes)`、exit 0、字节不变；带 `--status` 但判据不同仍按「只能改判据」exit 2（dogfood #156）。**标签块**的边界：从 `**标签**` 行到下一个可识别的标签行或标题为止；标签行必须独立成行或在粗体标签后使用 `:` / `：` 分隔内容，常见强调行（如 `**注意：这只是提醒。**`）属于当前块。闭合的 HTML 注释和 fence 内的粗体行不会创建标签边界；注释原文仍保留在 raw body 输出中。**raw HTML 块（2026-12-19，#401）**：正文里的 raw HTML 块（CommonMark 1、3–7 型：`<pre>`/`<script>`/`<style>`/`<textarea>` 到闭合标签，`<div>` 等块标签与独立标签到空行，`<?…?>`、`<!X…>`、CDATA；独立标签不能打断段落）按渲染读：块内的行不是标签、列表项、状态行或判据文字（不满足 W261，不触发 E107，不进 `criteriaItems` 与判据格），但块本身像一段散文一样结束列表：其后有续接同一列表的项时报 W268，否则判据到块前为止；缩进进列表项的块属于该项、不贡献文字。块内的 fence 定界符是 HTML 文本，`<script>`/`<style>`/`<textarea>` 内的 `<!--` 是字面文字，其他块内未闭合的 `<!--` 延续到块外。读取（`show`、`close --criteria-from-body`）与诊断（W261/W268/W281/W290/E107）共用这一个视图。行内标签（`<b>注意</b>：…`）是普通文字。标题不在此列：块里的 `#`/`##`/`### Issue N:` 行对 issuemd 仍是标题（只有 fence 能遮住标题），正文输入照旧拒绝并提示改用 fence。空行与列表都属于它；列表续行按 marker 的内容列缩进判断（制表符按 4 列 tab stop 计算）。在验收判据已有列表项后，空行再接无缩进普通段落会结束判据块；**只有后续列表续接同一列表时**才继续计入（有序列表编号递增，或同为无序列表）；列表类型不同或有序编号从 `1.` 重新开始时一般视为新小节；句子形粗体后存在可见列表时仍报 W268。缩进续行与围栏属于判据。仍续接时用 W268 提醒关闭前确认归属。普通独立粗体标签在后续列表延续判据列表时可能报 W268；句末带标点的粗体句在后续列表换型时也可能报警；复核/边界类小节标题不报。需要复核的内容建议另起 `**复核记录**：` 标签，或使用 `issuemd narrow FILE ID --criteria TEXT [--status S] [--note TEXT|--note-file PATH]` 一次完成「缩窄判据 + 换开放状态 + 留带日期复核记录」。`**标签**（括注）：正文` 同样可明确边界。**括注标签不必带冒号（第三十九轮 #239，§12 第 6 条）**：整行只有 `**X**（…）`（全角或半角括号，可嵌套，括号后只有空白；行尾轮次章不算）时也是标签，名字与判据分类和 `**X**（…）：` 完全相同（同一个函数给出，名字含括注，如 `现场（真实环境，r72）`），因此 `show --label`、`--before`、compaction、W206/W275、W280、`--drop-block` 都把它当标签。例外：已处于判据块内（判据类标签之后、按上面的终点规则结束之前）的这种行仍是判据内容，不切断判据；判据块结束之后、或在非判据标签之下，它才是标签。X 本身是判据类标签时（`**验收判据**（全局）`）它开启一个判据块，分类与 `**验收判据**（全局）：` 相同（限定名不是 canonical `验收判据`）。括号后还有其他文字（`**验收判据**（全局）说明文字`）仍不是标签。`body --append` 追加到判据块之后时，首行的这种标题按判据块内的读法处理，照旧折进注入的复测记录标签行；`criteria`/`narrow` 的判据输入只在它会切断判据块时才当作标签行拒绝。由此新增两种输入拒绝（exit 2，字节不变）：`narrow --note` 第 2 行起出现这种行（它在复核记录块里是标签，会切开 note：`--note has a **X（…）** label at input Ln`）；`body --append` 输入里出现判据类的这种行（`**追加判据**（x）`：`append contains criteria label **追加判据（x）**`）。重复的这种标签同样报 W275。提升进单元格时段落与列表项以 `；` 连接、无序列表符号去掉、fence 内代码保留。

正文里有多个 `**验收判据**` 块时，开放项 `show --json.criteria`（与 `list --json --with-body`）按 `criteriaItems` 重新编号后以 `；` 连接（`1. OLD-A；2. OLD-B；3. NEW-A`，第三十九轮 #123；此前为 `1. A；1. B`），`criteriaBlocks` 保留各块边界；只有一个判据块时文本不变。第四十一轮（A11）：`close --keep-body` 放行多段判据时，写入的单元格也用同一重编号（`1. A；2. B；3. C`，与关闭前 `show --json .criteria` 一致）；W206 等仍按原规则。`new`/`body` 文本模式把本次写入新引入的 W206 打到 stderr（`warning: W206 L…: …`，与 `--json.warnings` 同源）。`check` 用 W206 列出所有块的行号；普通 close 与 `--criteria-from-body` 在会删除正文时拒绝自动把多块展平进表格。读完全部块后，可用显式 选择关闭状态后传 `--criteria TEXT` 提交完整合并结果，或用 `--keep-body` 保留原文。即使一个判据块内含字面 `；`，旧闭表格也无法还原条目边界；结构化 JSON 与 keep-body 归档保留原始行。

`--keep-body` 的拒绝情形（exit 3，不写）：准备插入归档的目标 `## 附录` 小节末尾处于未闭合的 fence 里（归档会被吞进代码块，`check` 与 `reopen` 都看不到）；任一附录里已有该编号的归档（`reopen` 会恢复错的那份）；正文中的 v3 archive marker-shaped 文本由 payload line count 保留，不会被当作边界；若候选归档 end marker 被未闭合的 fence/raw-text HTML block 隐藏，close exit 3、不写。正文中的多行 HTML 注释由 v3 end marker 闭合，W262 仍报告其起始行。没有正文块时 `--keep-body` 无物可留，按「都不给」处理并在报错里说明。

`--keep-body` 与提升判据同时发生时，附录归档里仍有一份原文判据：归档定义为**冻结的历史快照**（只读，`reopen` 用），不算判据的第二份；表格那一份是唯一的现行判据。

本轮收窄（#124）：最后一个列表项之后、没有缩进到该项且后面没有其他列表项的独立围栏不进开放项当前判据投影，也不提升到新 `--keep-body` 的判据格；原文仍在正文里并报 W268。条目内部与条目之间的围栏不变，旧闭项及写入保护沿用原文。默认从正文取判据、会移走正文的关闭仍拒绝该歧义。

从正文提升的多条判据在表格里是 `；` 连接的单元格，单元格本身无法证明条目边界（`1. 甲；2. 乙` 也可能是一条判据）。默认 `close --criteria-from-body`（以及任何从正文提升判据的关闭）因此在 `## 附录` 写一条**关闭判据记录**（`### 关闭判据记录 #ID（日期）` + `<!-- issuemd:criteria-items:v1 id=… cell=<单元格指纹前 16 位> lines=N -->` + 计数围栏帧），`show --json` 的 `criteriaItems` 与 `reopen` 优先用它重建原始条目；`close --criteria` 更正单元格时**在同一次写里删除**该记录，失效是永久的（A→B→A 不会复活旧边界）。记录有硬上限（500 条 / 64 KiB）：超过时关闭 exit 3、不改文件；记录重复或畸形时 `reopen` exit 3、不改文件。从正文提升判据的 `--keep-body` 同样记录这些条目，同时在附录保留完整正文。旧台账可用 `issuemd sync FILE --criteria-items` 显式升级：默认只预览可机械切分的已关闭单元格与拟记录的条目，真实写入必须 `--confirm --if-unchanged <预览快照>`；无法证明的逐条列出而不猜，过期记录也在此处替换。`reopen` 只按**记录**重建多行条目；无记录的单元格即使读视图给出启发式切分，也按单元格原文恢复，不把猜测写进正文。记录帧连同它前后各一个工具生成的空行一起回收，因此 close→reopen→close 逐字节相同。`close --criteria` 更正单元格时删除它使其失效的记录，因此 A→B→A 不会复活旧边界。没有记录的单元格走**兼容启发式**，该回退在记录功能发布两个版本后移除。第三十六轮（dogfood #211）收紧为：单元格以列表标记开头，且每个 `；` 分隔的部分都延续同一列表——全是 bullet，或编号逐一递增且分隔符相同（`1. a；2. b`）——才切分；反引号 code span 里的 `；` 永不切分。其余（`甲；乙`、`1. a；3. b`）一律是一条，`show --json` 标 `criteriaJoined: true`，`sync --criteria-items` 跳过并点名。旧切分器写下、与这类未证明切分一致的记录由 W274 逐条报出。启发式的已知歧义：若某条判据自己的文本以「`；` + 列表标记」开头，旧单元格无法与多条区分——这类单元格会被启发式或升级动词**拒绝/列为无法证明**，不猜；有记录的行不受影响。

正文晋升的判据若含「反斜杠紧邻竖线」（fence 里的 `echo a \| b` 是常见写法），表格单元格无法原样存储——读回时 `\|` 会被当成字面的 `|`，反斜杠丢失。`close` 因此拒绝写入（exit 2，不落盘），提示显式选择关闭状态并使用 `--criteria` 写表格里应显示的文本，或 `--no-criteria`（默认把含判据的正文原样备份进 `<stem>.archive.md`；加 `--keep-body` 则原样留在附录）（第十四轮黑盒；第三十七轮改提示）。`criteria`/`narrow` 写入这种条目时不拒绝，但 stderr（`--json` 的 `report`）给 `warning: #ID criteria item N contains '\|' …`，提前说明之后的 `close --criteria-from-body` 会拒绝及出口（第三十七轮，dogfood #111）。

`close` 不能借删除或归档正文来抹掉已有诊断：除被关闭编号自身的 E102（该 issue 没有正文，关闭后可消除）外，只要候选内容会让任一基线 error 消失，就拒绝写入并点名错误。E106 应先用 `rename` / `sync --titles` 修正；其他错误先按 `check` 修复。适用于 `close` 与 `close --keep-body`，避免把错误藏进附录后令 `reopen` 永久失败（dogfood #86）。

**默认备份（第三十六轮，ADR-0003 再修订）**：上面「散文闸门」的 exit 2 由备份取代。

| 正文 | 行为 | stderr 回执 |
|---|---|---|
| 正文可由关闭记录重建（只忽略生成式空骨架及块分隔） | 直接关闭，不发布备份 | `removed N body line(s), M bytes …` |
| 不能重建原文，不带 flag，支持伴档写入 | 先把正文作为一帧追加到 `<stem>.archive.md` 并落盘、回读核对，再从正文区移除；`## 附录` 开头写（或替换）该 id 的指针 | `#ID body backed up to <stem>.archive.md (K lines, B bytes, sha256 <前 8 位>); reopen restores it`；本次新建归档文件时另有 `note: created <stem>.archive.md — commit it together with the ledger` |
| 不能重建原文，不带 flag，平台明确不支持伴档写入 | 保留原文在主账的既有内联归档块，照常执行默认关单的判据检查；预演及应用绑定存储策略 | `kept … in 附录 … (this platform cannot write the companion archive)` |
| `--keep-body` | 照旧留在 `## 附录`（kept-body v3，W250） | 不变 |
| `--drop-body` | 删除，不备份、不写指针 | 不变 |
| 需要备份、平台支持写入，但归档文件不可用 | **不退回静默删除**：exit 2（归档文件只读、文件系统不支持 link）或 exit 3（不属于本台账、尾部不完整、BOM/CRLF、符号链接/硬链接、台账有指针但归档文件缺失、台账依赖的指针在归档文件里找不到帧——例如旧的检出），字节不变 | `… it cannot be backed up: <原因>.` + `Choose: --keep-body (…) or --drop-body (…)` |
| 有散文，归档文件在本次关闭途中被改动（exit 4，竞争） | 什么都没删 | `#ID: the archive file changed while closing; nothing was deleted — retry the same command (…)`；**不**给 `--drop-body` 选项，避免把短暂竞争变成无备份删除 |

- **陈旧指针**：每条关闭路径（默认备份、`--keep-body`、`--drop-body`）都先删掉该 id 已有的指针；只有默认备份再写新指针。旧客户端 reopen 后留下的指针因此不会在 `--drop-body` 之后让下一次 reopen 恢复旧帧。
- **`--json`**：信封多 `archive: {file, kind, key, sha256, lines, bytes, appended, created, durable}`；`--dry-run --json` 给预测值，没有 `durable`。`sha256` 是完整 64 位；`appended:false` 表示同一帧已在文件里、本次复用；`created:true` 表示本次新建了归档文件；`durable:false` 对应下文「持久性未确认」。
- **`--dry-run`**：stdout 先给台账 diff，再给归档文件 diff（只含尾部新增部分，头为 `+++ b/<stem>.archive.md`）；stderr 给帧摘要（第三十七轮起用将来时：`#ID body would be backed up to <name> (…); reopen would restore it`）与 `archive: <name> sha256 <前 16 位>`（文件不存在时为 `absent`）。
- **释放的编号**：正文里散文引用（`#N`）或自由表格保留的编号在正文移出后不再保留（body 帧不占号），close 不拒绝，只给 `note: no longer reserved after the body moved out: #N was at Ln, …`（第三十九轮起带原行号；note 不带改表头提示，那只属于拒绝）。第三十九轮起 `check` 的 W271 把 evidence 帧表格占用的编号视为已占用（不再建议 `new --id`），`show N` 未命中时同样点名该帧。
- **已关闭项重试**：对已是后态的 id（已关闭且有指针）重复 close 仍是 `(no changes)`，但要核对指针指向的帧存在且唯一，否则 exit 3，原因同 W278。带 `--criteria-from-body`（或 `--no-criteria`）的重复 close 只有在该 id 有指针时才是 `(no changes)`（续做被中断的备份关闭）；没有指针时照旧 exit 2 `#N is already closed`，这是「别人先关了」的信号。
- **`--note`**：note plan token 绑定日期（note 帧带日期）。第三十九轮（#229）起 token 是 `v2:<预览日期>:<64 hex>`，`--if-plan` 应用时用 token 里的日期写帧（note 帧标题、判据条目记录、归档帧 `date=`），候选与哈希因此与预览一致，跨零点照样 exit 0；旧的 `v1:` token 仍接受，只在预览当天有效（跨天 exit 4）。归档帧本身不含日期身份，不进 token。

### 7.2a 归档文件 `<stem>.archive.md`（第三十六轮）

设计与审阅见 `docs/superpowers/specs/2026-12-01-round36-archive-file-design.md`（§17 优先）。ADR-0006 增补：归档文件是台账的附属件，不是通用多文件能力。

**索引缓存 `<stem>.archive.md.idx`**（第六十轮起；位置由 owner 2026-12-07 定、2026-12-18 确认）：与归档文件同目录、可随时删除、按需重建的缓存，只加速读取，不是数据。默认开启，台账里写 `<!-- issuemd:config archive-index=off -->` 或环境变量 `ISSUEMD_ARCHIVE_INDEX=off` 可关闭。它不应提交进仓库（两条分支各自关单就会冲突）：`check` 发现它被 git 跟踪时加一条 note（不是 warning，不改变退出码与 `--strict`；`--json` 在 `notes` 里），给出 `git rm --cached -- '<路径>'` 并建议把 `*.archive.md.idx` 加进 `.gitignore`；只有该文件存在时才调用 git，git 出错按「未知是否跟踪」处理，不提示。

**名字与归属**：每本台账最多一个归档文件，与台账同目录，由台账的真实文件名推导（目录里与台账 dev/ino 相同的那一项）：`issue-x.md` → `issue-x.archive.md`，无 `.md` 后缀则直接加 `.archive.md`。只在大小写或 NFC 规范化上相同的名字视为歧义（写入 exit 3；`check` 在依赖它的指针上报 W278）。文件前两行固定为：

```
# issue-x.md 归档
<!-- issuemd:archive-file:v1 ledger=issue-x.md -->
```

缺这个头、或 `ledger=` 指向别的台账，issuemd 不接管（写入 exit 3，`check` 报 W277）。只有第 2 行决定归属，第 1 行只需是 `# … 归档` 形式的标题；帧的 sha 不覆盖归属头。

**台账改名**：把归档文件一并改名（`git mv x.md y.md`、`git mv x.archive.md y.archive.md`），再把它第 2 行改成 `ledger=y.md`。改好之前写入 exit 3，消息为 `'y.archive.md' records ledger 'x.md'; after renaming the ledger, rename the archive and edit its line 2 to \`ledger=y.md\``；reopen 同样 exit 3 且**不**提示 `--skeleton`（帧还在，只差一行头）。把归档文件当 FILE 传给任何台账命令 exit 2：`'issue-x.archive.md' is the archive file of 'issue-x.md'; pass the ledger`。台账自身是硬链接（nlink>1）时，会写归档文件的写入 exit 3。

**帧**（只由工具写，**勿手改**——改动会让 sha 对不上并触发 W277/W278）：

```
### #191 关闭正文（issuemd 外置，勿手改）
<!-- issuemd:archive:v1 kind=body key=191 sha256=<64hex> lines=K date=2026-12-01 -->
~~~
<K 行载荷，逐字>
~~~
<!-- issuemd:archive:end -->
```

- v1 只有 `kind=body`，`key` 是 issue id；载荷是 reopen 时紧跟 `### Issue N: …` 恢复回去的行。sha256 取载荷 UTF-8 字节（行以 `\n` 连接、无尾换行）。`date` 是写入当天，只给人看，不参与身份：同一帧身份 `(kind, key, sha256)` 不含日期，跨天重试复用已有帧（第三十九轮，#230）。例外：`--if-plan` 门控的写入用 v2 plan token 里的预览日期（§快照与计划的作用域）；`--if-unchanged` 路径（`close`、`body --append` 注入的标签、轮次章）照旧用写入当天。
- 波浪线围栏长度 = 载荷里最长的行首波浪线串 + 1（至少 3）；帧间恰好一个空行；文件以 `\n` 结尾。
- **只追加**：issuemd 从不改写已有字节；`(kind, key, sha256)` 相同的完整帧已存在时不再写第二份。同一 id 关→开→改→关会按时间顺序追加新帧。
- **只用 LF**：写入的字节没有 BOM、没有 CR、是合法 UTF-8。读到 BOM、CRLF 或非法 UTF-8 时报 W277 并拒绝一切追加（exit 3）。建议在 `.gitattributes` 里写 `*.archive.md text eol=lf`，防止检出时被转成 CRLF。
- **git**：归档文件**必须和台账一起提交**——被忽略时备份只在本机。按普通文本合并，**不要配置 `merge=union`**（它按行交错，会把帧切坏）；冲突时按整帧保留两边。两边各追加同一帧时，合并后会出现字节相同的两帧，读取时按完整 sha 去重、计为 1 帧。

**指针**（台账里，每条 ≤ 80 字节，无日期）：`<!-- issuemd:archived kind=body key=191 sha256=<前 16 位> -->`。写在 `## 附录` 开头，所有指针连成一块，按编号排序；没有 `## 附录` 时按 `--keep-body` 的方式新建。手工删掉指针后 reopen 只能得到骨架，而 `check` 不报（帧还在，与 `--drop-body` 无法区分）。

**四种指针**（第三十七轮 C §3/§4，§15 优先）：标记统一为 `<!-- issuemd:archived kind=<kind> key=<key> sha256=<前 16 位> -->`，key 是 issue id，section 为 `s-<12 位 hex>`。帧头格式不变（不加字段，旧客户端照常解析），人读信息只在帧标题行。

| kind | 标记在哪 | 帧载荷 | 写入命令 | 撤销 |
|---|---|---|---|---|
| `body` | `## 附录` 开头的指针块 | 关闭时的正文 | 默认 `close`、`prune --to-archive` | `reopen` |
| `criteria` | 同一指针块（与 body 一起按 `(kind, id)` 排序） | 判据单元格原文；有条目记录时空一行后附记录帧 | `close --criteria-to-archive`、`close --criteria-manifest`、`compact --criteria-manifest` | `reopen`（恢复原判据并删标记）；不重开时没有把原文放回单元格的动词：`show FILE ID --archived` 读原文，`close FILE ID --criteria "TEXT" --replace-archived-criteria` 改写单元格并删指针（帧成为孤儿，W279 立刻报；不带该标志 exit 2，第四十轮 §5） |
| `evidence` | 开放项正文里，原位，前一行是可见的 `**外移记录**`（第 k 个为 `**外移记录 k**`） | 一个连续区间的原始行（不含区间后的空行） | `body --to-archive`、`body --all-open --to-archive`、`compact --bodies` | `body FILE ID --from-archive` |
| `section` | 节标题之后，原位，前一行同上 | 节内容（不含标题行） | `section --to-archive`、`compact --section` | `section FILE "TITLE" --from-archive` |
| `record` | 已关闭行判据单元格末尾的隐藏注释 `<!-- issuemd:archived kind=record key=ID sha256=… -->`（#385） | 该 id 在附录里的全部成员指针行（body、criteria 指针与关闭复核指针），规范顺序、无标签 | 默认 `close`、`close --note`（已关闭）、`compact --closed-records` | `reopen`、`expunge`（展开回附录形态） |

- 附录指针块只放 `body`、`criteria`：每个 id 每种 kind 只许一个指针。`evidence`、`section` 是就地标记，工具从不收拢或移动它们；同一 key 可有多个指针块（分几次外移），只有同一 `(kind, key, sha16)` 出现两次才报 W278。
- 标记按位置识别，不按标签文字：手写的 `**更早的复测**`、`**历史轮次复核（外置）**` 是普通标签。可见行写「归档文件」不写文件名，可由工具重写；恢复只看标记。
- 搬回是把指针块两行换回帧载荷，与外移前的台账逐字节相同；帧留在归档文件里，W279 不再报它（载荷已逐字出现在台账里）。
- 「备份是否还在」只看标记：会写归档的命令统计台账里全部 kind 的标记（含 kept-body 载荷里的），有标记而归档文件缺失时 exit 3、不新建文件。其他写命令丢掉 evidence/section 标记由标记守卫拒绝（exit 2，`adopt` 同样适用），出口见 §7.5a。

**关闭记录（#385，2026-12-18）**：已关闭单 id 行的全部附录附件（正文备份指针、判据指针、关闭判据条目记录、关闭复核记录与其指针块）收拢成一个 `record` 帧，台账只剩该行单元格里一个隐藏指针，附录里这个 id 不再有任何行。

- 写入：`close`（单条与批量）在旧形态上规划完成后再收拢；`close --note`、`prune`、`reopen`、`expunge` 与对已关闭项的 `criteria` 修正都在「记录展开回附录」的旧形态上规划，门禁的历史证明（标记、判据条目、关闭复核）判的是这对旧形态，错误检查判的是实际写入的候选；收拢与展开各自做逐行自证（展开回去后，该 id 的指针键集合与其他非空行都不变），证不出来的 id 保留旧形态。
- 迁移：`compact FILE --closed-records [--ids LIST] (--dry-run | --if-plan TOKEN)` 把已关闭项逐个收拢；不能收拢的 id，以及已带记录指针但记录或其直接成员无法唯一验证的 id，跳过并点名原因（显式 `--ids` 里的则整次拒绝）。健康记录的重复运行为 `(no changes)`；该句只表示没有编辑，须同时看 `skipped`。归档原有保护仍生效；预演 token 绑定实际核对的伴档，变化后必须重新预演。旧版设计里「补回丢失行指针」与「行无指针而归档有记录 → W278」已按独立审阅删除：reopen 后再 `--drop-body` 关闭会合法地留下旧记录，旧记录是上一次关闭的历史。对记录行，旧式搬移动词（`close --criteria-to-archive`、`compact --criteria-manifest`）按「已归档」处理（no changes），不再动行指针；`show` 读不到记录时告警并给 `recordUnavailable`，不显示成空历史。
- 读：`show`、`list --with-body` 以原始文件字节为 `snapshot`，展开记录只为取正文、判据和复核。台账 `line/end` 保持物理行；附档判据块给 `archiveFile/payloadLine`，记录内复核给原闭表行 `recordPointerLine`（此时无 `line`），不回传合成坐标。记录根不可读时给 `recordUnavailable` 与 `closeNotesComplete: false`；不依赖该根的表格判据和独立正文仍可读。闭表权威判据只有一个 occurrence，查归档副本要明确选 `--archived`。`find` 不搜记录帧（成员帧照常被搜）。记录帧在 id 仍在表里时免 W279；行指针的键、多指针、多 id 行、记录帧缺失/损坏/成员缺失都报 W278。
- 平台与降级：Windows（不写伴档）对有记录的行先展开、写回旧形态。记录读不出时需要它的写入 exit 3；归档确实丢失时 `sync --archive-lost` 把行指针改成一条 `kind=record` 丢失记录，`reopen` 随后按丢失正文重建骨架。
- 记录里的判据成员（2026-12-18 复核修正）：默认关闭把条目记录收进一个 `kind=criteria` 帧（帧里的单元格就是行里的单元格，行不带 `（全文已外移）`）。`closedCriteriaSource` 在附录没有该 id 的条目记录时读这个帧：帧的单元格等于当前单元格、且记录指纹匹配时，`criteriaItems` 用它的条目；读不到则退回启发式（记录本身的 W278 说明原因）。改写这样的单元格（`criteria` 或 `close ID --criteria`；以帧里的单元格等于行单元格为证）不需要 `--replace-archived-criteria`：它只是过期的条目记录，和附录内联记录一样被丢弃，单元格从未外移，旧帧作为历史留下；只有以 `（全文已外移）` 结尾的单元格才要求该标志。`criteria FILE ID --criteria-file` 对已关闭项给出的多项列表按列表项记录条目边界（`；` 连接单元格）。
- 旧版写者只认附录形态：先升级所有写者再迁移；混用时旧写者看不到记录（它的 `check` 把记录帧报为未知 kind 的 W277，提示升级；旧写者改写判据单元格会丢掉行指针，记录帧留在归档里成为历史，新版检测不出来）。旧写者给有记录的项 `close --note` 时，复核写进附录、通常重用记录里已有的 key：新版 `check` 对该 id 报 W278（附带合并命令），该 id 上的写入 exit 3 并给出同一命令，`show` 在 stderr 告警并在 JSON 给 `closeNotesComplete: false`、`recordNeedsMerge: true`；`compact FILE --closed-records [--ids ID]` 把记录展开、把附录里该 id 的内联复核按文件顺序改编号到该 id 已占用的最大 key 之后（指向这些复核的 `supersedes` 随之改写；未撞号则不改编号），再收拢成一个新记录，预演报告 `renumbered`（`--json` 为 `[{id, from, to}]`）。
- 生命周期补全（#406/#408/#410/#411/#412/#414，2026-12-18）：
  - 判据条目是否已记录只有一个判据：附录内联记录、附录里该 id 的任何 `kind=criteria` 指针（外移单元格或保留单元格的条目帧），或记录里有 criteria 成员。W274「未记录的扁平单元格」在归档检查之后才判，读不到的记录不作推测；写入门禁的内存检查没有归档，因此不再为记录行报 W274。`sync --criteria-items` 对已有记录的 id 不提议；对记录里没有 criteria 成员的行，在展开形态上写入条目记录再收拢回记录，附录不出现该 id 的任何块。`--drop-record ID` 对放在帧里的条目记录同样有效：去掉该 criteria 成员（帧作为历史留在归档），单元格重新按启发式读。
  - 合并建议就是合并本身的预演：`check`（记录与成员帧都读得到时）、`show` 与写入拒绝都用 `mergeBlocker` 在内存里跑一遍 `compact --closed-records` 的合并，能合并才给命令，不能合并时说明原因（例如同 kind 两个指针指向不同帧，给出行号与 sha256，要求手工保留正确的一条）。记录帧缺失或损坏时只报记录不可读，不给合并命令。同一 kind 的重复指针若 kind、key、sha 完全相同，合并时只保留一份。
  - 合并自证只忽略帧边界两端的空行（帧在文件末尾被移走时连带的分隔空行），帧外非空行的任何变化仍拒绝。`show` 只有在 key 撞号导致复核被隐藏时才说「not shown」并给 `closeNotesComplete: false`；复核都读得出时只说明写入要等合并（`recordNeedsMerge: true`）。
  - `expunge` 导出时，记录帧与成员帧一起放进 `## Attachments of #ID`（帧须在归档里唯一可验证，否则 exit 3）。
  - `criteria` 修正已关闭项时，所有拒绝都以 `issuemd criteria:` 开头。

**写入顺序**：锁外读台账、构造候选并跑完 commit 的全部门禁，读归档文件（`O_NOFOLLOW`，要求普通文件、与台账同 dev、`nlink === 1`）→ 加台账锁 → 锁内重读台账与归档文件字节，sha 与锁外不同则 exit 4、什么都不写 → 写归档（新建：同目录 `wx` 临时文件 → 继承台账权限位 → fsync → `link` 发布，不覆盖 → 删临时文件 → fsync 目录；追加：整文件原子替换，旧字节逐字节保留；复用：不写，但 fsync 文件与目录）→ 用新 fd 回读核对（旧字节是前缀、帧唯一、sha 匹配，否则 exit 3、台账不动）→ 替换台账并 fsync 目录 → 释放锁。reopen 只写台账，不碰归档文件。

**崩溃与恢复**：任何一步失败都不删除已有数据。被杀后**重跑同一条命令**即可：帧已在时走复用路径补齐落盘后续做；`link` 之后、删临时文件之前被杀留下的同 inode `.issuemd-*.tmp` 会被识别并删除后续做；残留的普通 `.issuemd-*.tmp` 不影响正确性，可手工删除。持锁期间被杀会留下锁，之后的写超时 exit 4 并给出锁诊断，用 `issuemd unlock FILE --dry-run` / `--confirm` 清除（§8）。台账在替换前被别的写者改动时 exit 4，回执写明 `the backup frame was written to '<name>' (harmless; a retry reuses it)`，重读后重跑。帧已落盘后台账写入本身抛错（ENOSPC、EIO 等）时 exit 2，回执为 `backup frame written to <name> (harmless; a retry reuses it); the ledger was not changed: <错误>`，不说「nothing written」。

**持久性**：rename 或 link 已成功、而目录 fsync 返回 EINVAL/ENOTSUP/EISDIR 时，退出码不变，回执多一行 `note: written; durability not confirmed (directory fsync: <code>)`，`--json` 带 `durable:false`。这与「平台不支持」（exit 2，什么都没写）是两回事。

**平台**：Linux / macOS 支持（macOS 上 libuv 的 fsync 已用 `F_FULLFSYNC`）。**Windows 不发布伴档帧**：默认关单需要备份时使用内联保留，`body --to-archive` 等明确要求写伴档的操作仍 exit 2；读路径（check / find / reopen）照常。Windows 没有目录 fsync（第七十四轮）：文件数据照常 fsync，改名后的目录项靠 NTFS 日志，按「已持久」报告（不打 durability 提示），断电时改名仍可能回滚到旧内容（不会损坏）；改名覆盖时若另一进程正开着目标（EPERM/EACCES/EBUSY）重试至多 2 秒；锁与回收哨兵的排他创建先 lstat 名字（Windows 的排他创建会穿过符号链接在其目标处建文件），名字上有任何东西都算被占。不支持硬链接的文件系统（`link` 返回 EPERM/ENOTSUP/EXDEV）在新建时 exit 2，尚未发布任何东西。归档文件只读（EACCES/EPERM）时追加 exit 2。NFS 与共享盘上的原子性取决于服务器，不作保证。

**退出码**：2 = 把归档文件当台账、平台/文件系统不支持、归档文件只读；3 = 不属于本台账、名字歧义、尾部不完整、BOM/CRLF、符号链接或硬链接、台账 nlink>1、有指针但归档文件缺失（「…but that file is missing; <复制/改名提示，同 W278>; then retry. issuemd will not create a new one」）、回读核对失败、帧缺失；4 = 锁内字节变化、锁超时、发布时 EEXIST。

**测试钩子**：`ISSUEMD_TEST_FAULT=<stage>`（在该阶段 SIGKILL 自己，模拟被杀）、`ISSUEMD_TEST_DATE`（固定帧与记录日期）、`ISSUEMD_TEST_LOCK_AGE_MS`（`unlock` 的锁龄覆盖）与 `ISSUEMD_TEST_HOLD=<stage>:<ms>`（在该阶段暂停）只在 `ISSUEMD_TEST_HOOKS=1` 时生效；它们随包发布，只能让进程提前结束或暂停，不能伪造成功。

### 7.3 `status`

只在 open↔open 或 closed↔closed 内改单元格；跨分类必须 `close`/`reopen`：

```text
$ issuemd status FILE 56 已修
error: #56 当前 观察（open），目标 已修（closed）跨分类，请用 issuemd close
```

### 7.4 `rename`

同时改索引摘要、正文 H3，以及所有 `## 附录` 小节里同号的 `--keep-body` 归档标题，一次事务、要么都不改。新标题含 `|` 时自动转义并 warn W205。开放 issue 改成另一条**开放** issue 的摘要（与 `new` 同一规范化）时 exit 2、不写，并点名那条；确需如此加 `--allow-duplicate-title`。已关闭 issue 的改名、改成已关闭项的摘要都不拦。参数按标题规则规范化后与表格摘要相同，仍会跳过重复摘要拒绝；只有正文标题与目标相同、且若存在同号 `--keep-body` 归档标题也相同，才是无操作（`(no changes)`、exit 0），并保留已经一致的标题原文/转义字节。若相关副本漂移，同摘要 `rename` 会修复漂移副本（第十七轮 #81）。成功预览或写入在 stderr 逐项列出被替换的表格摘要、正文标题和归档标题的旧值与新值（#99）。

### 7.5 `reopen`

从已关闭表删行 → 索引插入行 → 正文插入骨架。无归档时，仅 `已修` 行的非空判据进入 `**验收判据**`；`延后`、`决定不改`、`不是缺陷`、`范围外`、`撤回`、`并入`、`未分类` 等其他关闭状态的单元格内容写入 `**关闭理由**`，不冒充验收标准。空判据仍可重开，命令在 stderr 提醒补写；W261 保持可见，`--strict` 可能失败直到补齐判据。

当唯一 `## 附录` 里存在唯一同号归档时，`reopen` 恢复正文并回收归档。存在重复附录时，`close --keep-body` 与从已关闭表 `reopen` 退出 2 并列出标题行号。没有附录时，`close --keep-body` 可创建新节并写入 `<!-- issuemd:appendix:auto -->`。`reopen` 只回收带此标记且移走归档后没有其他内容的节。已有空附录和含用户内容的附录保留。**没有可还原归档时**，`reopen` 从表格行重建骨架（`**现象** / **根因** / **期望**` + 判据），并在 stderr 明说「本次正文是骨架、原自由正文不在库里」，给出 `git log -p -- FILE` 的恢复路径与 `close --keep-body`/`close --note` 的替代（dogfood #191，ADR-0003 不变更 close 默认）。新归档格式为 `### #N <摘要>（已关闭，正文保留）`、`kept-body:v3`、start marker、`lines:N` 元数据、恰好 N 条 payload 行记录、一个空 frame 行与 end marker；payload 内的 marker-shaped 行是普通数据。v2 保留已提交格式与 pre-commit positional separator 兼容形态；markerless 旧归档按 legacy 格式处理。所有版本都由同一 archive locator 读取；v2/v3 malformed envelope 报 W269，reopen/prune fail closed。`reopen` 逐行恢复 payload；若关闭表判据不在归档正文中，会在恢复内容之后另存 `**关闭时判据**`。`prune` 对 end marker 后非空尾注拒绝，防止删除 H3 后使尾注失去归属。裸 hash 从关闭表格回填正文时会用行内代码标记；W202 将行内代码中的 hash 作为字面证据。普通关闭项没有可恢复的正文，`--keep-body` 是保留证据的方式。

**恢复顺序（第三十六轮）**：

1. 同一 id 既有 `## 附录` 里的 kept-body 归档、又有指针（只可能来自手改或版本错位）→ exit 3，点名两处行号，手工删掉陈旧的那个后重试。
2. 只有 kept-body 归档 → 照旧恢复。
3. 只有指针 → 从归档文件取 sha 前缀匹配、去重后唯一的帧，逐行恢复正文并删除指针行；归档文件不动（只追加）。帧缺失、前缀不唯一、文件缺失或不可读 → exit 3，点名原因并给出 `issuemd reopen FILE ID --skeleton`。归档文件在、只是归属头指向别的台账（改名）→ exit 3，给出改头的办法，不提示 `--skeleton`。同一 id 多条指针 → exit 3。
4. 都没有 → 照旧用骨架重建。
5. 第四十一轮 E3：附录有该 id 的 body 丢失记录（`sync --archive-lost` 写的 `> 外移内容已丢失：kind=body …`）→ 骨架重建，带不带 `--skeleton` 都 exit 0（记录行保留）。单元格以 `（全文已丢失）` 结尾 → exit 2：摘要不是判据，先 `issuemd close FILE ID --criteria "TEXT"` 写出判据再 reopen。

`reopen --skeleton` 只在第 3 种失败时（以及第 5 种，等同不带）有意义：用骨架重开，删除指针，归档文件原样保留（stderr 说明这一点）。往返承诺：默认 close → reopen 后，正文块的行与 close 前逐行相同（块间空行按现有规则规范化），不承诺整份文件逐字节相同。

**表格判据写回正文（#237、#354）**：恢复出正文（kept-body 或归档帧）后，明确的 `close --criteria` 覆盖由指纹匹配的 `criteria-items:v2` 记录授权，表格判据成为现行判据。旧记录和无记录的单元格只作为条目边界或原文的证据；与现行正文冲突时保留 `**关闭时判据**` 和当前块，由 W285 阻止下次从正文静默关闭。「表格条目」与关闭态 `show --json` 的 `criteriaItems` 同一来源：有关闭判据记录用记录；否则正文判据原文等于单元格时用正文条目；再否则对单元格切分；单元格已外移（`（全文已外移）`）时按帧里的原单元格与记录。先照旧逐行校验恢复出的原 payload，校验通过后才在候选上改写：在原第一个判据块的位置写新的 `**验收判据**`（多条为编号列表，单条为一行；裸 hash 同样加行内代码），其后空一行，原有的**所有**判据块（canonical 与别名，如 `**追加判据**`）合成一个 `**重开前的验收条件**` 历史块——第一个块的标签改名，其余块的标签去掉加粗（`追加判据：`）作为历史块内容并挪到它后面，内容行逐字保留。`重开前的验收条件` 不是判据标签或别名、不是复核/轮次头、也不是句子标签，所以之后的 `close --criteria-from-body`、`criteriaItems` 都只读新判据（reopen 前后 `criteriaItems` 相等）。`**关闭时判据**` 行照旧追加（见下段）。stderr 给 `note: #ID criteria in the table differ from the body; the table's N items are now 验收判据, the old block is kept as **重开前的验收条件**`（`--dry-run` 为 `would become`），`--json` 带 `criteriaPromoted: {from, to}`（正文旧条目、表格条目）。只有 `已修` 行的单元格算判据（与无归档骨架选 `**验收判据**`/`**关闭理由**` 同一条件）：其他关闭状态的单元格是关闭理由，不提升，照旧只追加 `**关闭时判据**`。条目相同、单元格为空、或正文没有任何判据块时行为同样不变（后者照旧追加 `**关闭时判据**` 并给 W261 提示）。这取代第十八轮「正文判据保持现行」的规则。

**`**关闭时判据**` 就地更新（第四十一轮 I3）**：恢复的载荷里已有 `**关闭时判据**`（上一次 reopen 写的）时，不再追加第二行：最后一处若是单行形态（`**关闭时判据**：…`，其后块内只有空行）且与本次单元格的保留写法不同，就地替换成 `**关闭时判据**：<本次单元格>`（hash 同样加行内代码）；相同则不动；多行的手写块不改，新行照旧追加在载荷末尾（最后一处为准）。这一行是工具派生的历史行，就地更新是「载荷逐行恢复」的唯一例外，恢复校验按更新后的行核对。连续两次「改判据 → 关闭 → 重开」后正文只有一处 `**关闭时判据**`。非 `已修` 行重开后它与 `**验收判据**` 不同时 `check` 报 W285，再从正文关闭会被拒绝（§7.2）；`已修` 行的提升路径让两者一致，不报。

已是开放项时不再 exit 2：不带 `--status`、或目标状态与本行相同，都是无操作（stdout `(no changes)`、exit 0；`--dry-run` 同样并给 `snapshot`）；只有**显式** `--status` 给出另一个开放状态时，才按 `status` 更新该单元格（不做重复摘要检查——本行已是开放项，不会新增第二个开放行）（第十四轮；复审后明确「不带 --status 不改 `观察`」）。

### 7.5a `body` / `priority` / `split`（2026-11-24 补齐，设计见 `docs/superpowers/specs/2026-11-24-ledger-verbs-design.md`）

- `body FILE ID --body-file PATH|- [--append]` 默认替换开放 issue 标题以下的正文。`--append` 在原文末尾新增一段，保留原有正文行和文档格式；若正文最后一个标签属于判据且追加内容不以标签开头，放入首个未使用的 `**复测记录（YYYY-MM-DD）**`、`**复测记录（YYYY-MM-DD） 2**` 等标签（第三十八轮 R8：标签带写入日期）。追加段首行若是粗体标题（含带括注、整句等 `bodyLabels` 认不出的形状），该标题折进注入的标签行（`**复测记录（YYYY-MM-DD）**：<原标题>`），不会留下一个只有冒号的空父标签（dogfood #172）。追加段中的可见判据标签或会改变判据归属的写入 exit 2。引用判据原文时用代码围栏；同时记录复核与新增判据用 `narrow --note-file … --add-item …`，只加判据用可重复的 `criteria --add-item`（拒绝文案给出这两条命令，第二十七轮 #475）；修订判据时用正文替换。空白追加/替换都是无操作。判据块在已有列表项后遇到空行及普通段落时结束；缩进达到列表 marker 内容列的续行（制表符按 4 列 tab stop 计算）仍属该项。如果之后在同一标签范围内还有列表项或 fence，则这些内容仍属于判据。两种模式的输入规则同 `new --body-file`，已关闭 id exit 2，开放项缺正文块时可按编号位置新建。**整体替换会比较写前/写后的 canonical 判据条目**（去列表标记、折叠空白后的多重集）：从 N>0 条变成 0 条时 exit 2、字节不变，点名条数与首行，并列出三条出路：新正文带上原 `**验收判据**` 块（`show FILE ID --body-only` 可取；条目不减即放行）、改用 `criteria` 只改判据、或显式 `--drop-criteria`（只对替换有效，`--append` 不接受）；部分删除写入但 stderr 点名删掉的条目（`warning: removed N of M criteria items for #ID: …`，`--json` 为 W276，见 §6.2）；`--drop-criteria` 的全部删除同样报 W276（message 注明 on purpose），文本回执只有一行判据回执 `removed N of M criteria items with **验收判据** (L lines, B bytes)`：被清空的判据块不再在 `removed non-empty block(s)` 里重复，也不出 W280（`--json` 的 `blocks.removed` 仍列出它；第三十九轮，dogfood #257）。条目重排不算删除（dogfood #182）。新正文让某个标签重复时，stderr 打印 `warning: duplicate label **X** in #ID (Lx, Ly)`（第三十六轮）。
- `body FILE --from-manifest PATH (--dry-run | --if-plan TOKEN)`：一次替换多条正文，单快照、原子提交（dogfood #159/#161）。manifest 为严格 JSON `{"version":1,"items":[{"id":"…","file":"…"}]}`（复用 `body-manifest.ts` 的捕获：严格 UTF-8、拒绝重复键/别名/软链/FIFO/裸 CR，路径相对 manifest 目录）。每个 id 必须是唯一开放单号、恰好一个归属正文块；正文按 `--body-file` 同一套规则规范化。写前证明：剔除被替换区间后旧/新行数组逐字节相同；选中正文不得把已存在于其他位置的链接引用 `[ref]:` 重定向到不同目标；所有 kept-body 归档 framing/payload 不变。预演给整批 diff 与 `plan: v2:<预览日期>:…`；`--if-plan` 重算并比对 token，不一致 exit 4，全批 no-op 在 token 核对之后才判。`--dry-run`/`--if-plan` 互斥，均不得与 ID、`--body-file`、`--append`、`--before`、`--move-evidence`、`--drop-criteria` 同用。第三十六轮（dogfood #210）：
  - 第四十一轮（F2b/G3）：某项与现状只差末尾空行视为无变化，不打「replaced」回执（只比较两侧去掉首尾空行后的内容，中间行仍逐字节）；全部无变化时只打 `(no changes)`。
  - 条目字段为 `id`、`file`，可选 `"dropCriteria": true` 与 `"allowRemove": ["LABEL", …]`。删除或清空一个非空的非判据块，必须把它的标签列进该条目的 `allowRemove`，否则整批 exit 2，点名 `#id` 与标签；删除全部判据条目必须 `"dropCriteria": true`（仍报 W276）。第一个标签之前的无标签散文记作块 `(preamble)`，同样须列进 `allowRemove`；单条 `body --body-file` 对同类丢失给 `warning: #ID loses text in …` 但照写。块（含 `(preamble)`）被删除、清空或缩水（非空行减少）时两条路径都报 W280（见 §6.2），缩水不需要 `allowRemove`（第三十八轮 #215）。
  - `--json`（预演与真写）带 `items: [{id, bytes, blocks:{added, removed:[{label, lines, bytes, emptied?}], renamed?:[{from, to}]}, criteria:{from, to, removed}}]`，删掉的判据条目另报 W276，删除/清空/缩水的块另报 W280。
  - manifest 模式拒绝 `--if-unchanged`（exit 2）：守卫是预演给出的 `--if-plan` token。token 绑定路径与字节；在副本上预演的 token 用到原文件 exit 4。
  - 错误只带一次前缀并点名条目文件，如 `issuemd body --from-manifest: #2: item file 'x.md' may not contain…`。
- `body FILE --append --from-manifest PATH (--dry-run | --if-plan TOKEN)`：对清单中每条现有的唯一开放正文做末尾追加；不接受替换权限、插入锚点或缺正文的 id。各次追加复用单条规划，并合成一个候选通过完整写入门禁；输入改变、令牌换用、归档见证改变则不写，预演日期用于应用盖章。全空白时不签令牌。批量替换则在预演与应用报告和 `items[].blocks.replacedNewest` / `removedNewest` 中点名被改写、删去或清空的最新复核轮子块。关联轮次优先看同一父轮次章，不能把别轮的同名子块当作它的替身；轮次章本身不算块的取证内容。删除或清空非空块仍须 `allowRemove`。
- `body FILE ID --body-file PATH|-` 整篇替换时，写入回执与 `--dry-run` 点名被删除/新增的可见标签块：`body blocks: +a -b (标签…)`，删除非空块时另起一行 `removed non-empty block(s) …`。这是可见性提示，不改变既有的判据条目闸门（dogfood #196）。第三十八轮（#215）：同一次比较给出 W280（删除、清空、缩水各一条，进 `--json` 的 `warnings`），`--json` 的 `blocks` 字段保留（兼容，可带 `renamed`）；重复标签的一份改名（`复核记录` → `复核记录 2`，内容相同或保留原块第一行非空内容）记为改名，不再误报删除；内容无关时仍是删除。
- **轮次章（第三十八轮，设计见 `docs/superpowers/specs/2026-12-02-round38-round-stamps-design.md`，§9 > §8 > §4）**：工具在写入一个复核轮次时，在该轮第一个标签行**行尾**加一个空格和 `<!-- issuemd:seq N YYYY-MM-DD -->`（N 为正整数，日期为写入时本地日期），例如 `**复测记录（2026-12-02）**：结论 <!-- issuemd:seq 7 2026-12-02 -->`。章随标签行逐字节搬运（`--move-evidence`、`--to-archive`/`--from-archive`、`--before`、manifest），行内注释渲染时不可见。
  - **谁盖章**：`body --append`（含 `--before` 与开放项缺正文时由追加新建正文）、`narrow --note`。盖在本次写入的**第一个非停止标签**上，同一次写入里其后的轮次类标签盖同一个 N；第一个非停止标签是续接类（`本轮`/`补充`/`同轮` 开头）时这次写入是续写，不盖章。写入文本自带的章先剥掉（计入 `stripped`），工具独占章。**不盖章**：`new --body-file`（初始正文不是复核轮次；其中复制来的章与整篇替换新建正文一样剥掉并计数）、`body --body-file` 整篇替换与 `--from-manifest`（只对齐已有章，见下条）、搬运类命令（原样搬）。
  - **编号**：N = 1 + 该 id 现有最大章号，统计开放正文、台账附录里该 id 的 `### Evidence from Issue #ID` 帧，以及（仅当该 id 有归档指针时）归档文件里该 id 的 body/evidence 帧；只看围栏与 HTML 注释之外的标签行。归档文件不存在时不计；存在但读不了或解析不了时**不盖章**。标签行以未闭合的 `<!--` 或行内代码、或硬换行（两个空格、`\`）结尾时也不盖章。不盖章时 stderr 一行 `note: #ID round not stamped: <原因>; its order falls back to the label`，写入照常。
  - **章不是受控内容**：标签名、`bodyLabels`、句子形判定与判据条目文本都先剥章再解析；`managedReason`/`managedProblem` 豁免章（新版 `--to-archive`、`--block`、`--drop-block` 都能搬或删带章的块）；章不进第三十七轮的外移标记丢失守卫，丢章只让排序降级，从不拒绝写入。
  - **旧客户端**（第三十六、三十七轮构建）读带章台账：`check` 0 error、`show --label` 原样输出章；它们把章当成 `issuemd:` 受控行，因此 `body --drop-block` 带章的块 exit 3（安全方向），第三十七轮 `--to-archive --keep-latest` 把含章的轮次块（包括随旧块走的带章 `**日志**`）列为 `skip … [contains an issuemd marker]`，不搬。旧客户端追加的无章块在新版排序里按下文规则保留或推断。实测见 `docs/superpowers/plans/2026-12-02-round38-rehearsal.md`。
  - **已知边界（§9 Q7，不是缺陷）**：只有一个无日期、无轮次号旧块的 issue 永远不会被精简；`reopen` 时没恢复正文、也没有指针，章号可能从 1 重新开始，这无害：重开后的正文里没有旧章可比。
- 轮次章是「正文文件原样写入」的唯一例外（第三十八轮 §8 R7/R9、§9 Q4）：`body --body-file` 整篇替换（含开放项缺正文时的新建）与 `body --from-manifest` 在 `criteriaLoss`、标记守卫、W280 块比较与 `--if-plan` 摘要**之前**先对齐章；只看围栏与 HTML 注释之外的章，引用里的章字面原样保留。章的身份是章的**文本**（多重集）：旧正文有的章可以出现在新正文任意一行（改名、挪位都保留），次数不超过旧正文；超出的、旧正文没有的章一律剥掉（工具独占章）。标签行没有章、而标签名在新旧正文里都唯一时按名补回旧章，除非该章已在新正文别处出现。既没保留也没补回的旧章计为丢弃。回执：`--json` 带 `stamps: {restored, dropped, stripped}`（全为 0 时省略；manifest 另在 `items[].stamps` 给逐条计数；对齐后不变的条目也列出，带 `noChanges: true`，总数恒为各条之和），文本模式 stderr 一行 `stamps: restored R, dropped D, stripped S`；不进 `warnings[]`，不影响 `--strict`。只补回章的替换照常是 `(no changes)`；补回的章不算块变化，不产生 W280。
- `body FILE ID --append` 拒绝把已有标签变成第二次出现（`after > max(1, before)`）：否则 `--before` 之后无法定位该标签，一次「成功」写入就把它永久变成歧义（dogfood #201）。`Q`/`A` 对话块按 W206 口径豁免；自动注入的 `复测记录 N` 走既有唯一化。
- 第四十一轮（#265 尾，设计 A3）：`body --append`（含 `--before`）追加文本的首个标签若是带日期的复核族标签（`^(复核|复测|复跑)记录（YYYY-MM-DD）(?: N)?$`）且与已有标签重复，工具在盖章与重复检查之前把它改名为下一个未用的 `… 2`/`… 3`（与 `narrow` 同一个 `unusedReviewLabel(base, used)`），stderr 打 `note: renamed **X** to **X 2** (already used in #ID)`，`--json` 带 `relabeled: {from, to}`，改名后的标签行照常盖章；其他标签（如 `**现象**`）重复仍 exit 2、文案不变。因此 close 拒绝文案推荐的 `printf … | body FILE ID --append --body-file -` 同一天可重复使用。
- `priority FILE ID P`：只改 `P` 单元格，开放/已关闭都行；`P` 只能是 `P0`–`P3` 或空。
- `priority FILE ID [ID…] P` / `status FILE ID [ID…] S`（第三十五轮，dogfood #198）：多个 id 一次候选、一次提交、一个 snapshot；每个 id 走单号同样的检查（不存在 exit 1、合并行/区间/跨开闭 exit 2），任一失败整批不写并逐条点名；已是目标值的 id 跳过并在 stderr 说明，全部已是目标值为 `(no changes)`；`--json` 信封用 `ids` 代替 `id`。逗号写法（`263,262`）提示改为分开传参。`rename` 收到多个 id 时 exit 2（标题逐条不同，一次一条）。
- `split FILE ID`：把 ID 所在的多号行或区间行拆成每号一行（字段原样复制、升序原位）。**不替任何号补正文**：原本没有正文的号拆分后仍然没有，E102 继续报出（区间行会从「第一个缺失号」变成逐号报出），split 在 stderr 提示用 `issuemd body` 补写。缺失编号超过 3 个时，提示只列总数、首尾编号和省略数，完整清单用 `issuemd check FILE --json` 里的 E102 获取（dogfood #64、#76）。如果拆分新增 W212，命令 exit 0 并在 stderr 概括受影响编号、建议拆分后用 `rename` 区分；完整诊断见 `check --json`（dogfood #90）。单号行 exit 2；超过 1000 个号 exit 2。只解析一次台账（dogfood #70）。
- `reopen --status S`：S 必须是开放分类，默认 `未决`。
- `reopen` 的摘要与某个开放项规范化后相同（例如以 `并入` 关闭的重复项被重开）时 exit 2、不写，点名已有编号并给出 `issuemd rename`；确需重开加 `--allow-duplicate-title`，之后由 W212 持续报出。
- 所有 per-id 命令（close/reopen/status/rename/body/priority）对多号行、区间行用同一句话拒绝，并给出 `issuemd split FILE <id>`；`close`/`reopen` 先判行形状、再判开关状态。

- `body FILE ID --move-evidence LABEL` 把一个唯一可见的证据块移进同文件的附录，并在正文留下链接。用 `--dry-run` 审阅搬移范围和目标，再用 `--if-unchanged` 应用。移动减少活动正文体积，`check` 仍报告整份文件的大小。命令保护判据、编号引用和现有归档。
- `body FILE ID --relabel "OLD" --to "NEW" [--occurrence K] (--dry-run | --if-unchanged S)`（第四十轮，dogfood #216）：只改第 K 个标签名为 OLD 的标签行里 `**…**` 内的名字；冒号、冒号后文字、行尾 `<!-- issuemd:seq N DATE -->` 章原样保留，整份台账其余字节不变（`**X：**` 冒号在内的写法保留冒号；`**X**（…）` 是一个整名，整体换成 `**NEW**`）。OLD 未命中（列出各标签与行号，同 `--before`）、OLD 重复且无 `--occurrence`（列出行号）、K 越界、NEW 与本正文已有标签重名、OLD 与 NEW 一个是判据标签一个不是（改判据归属走 `body --body-file`）、NEW 为空或含 `**`/换行/结尾冒号、外移指针标签、该 issue 已关闭，均 exit 2 且不写；缺 `--dry-run`/`--if-unchanged` exit 2。与 `--body-file`/`--append`/`--before`/`--move-evidence`/`--drop-block` 互斥。回执 `#ID Lnn relabeled **OLD** → **NEW**`。
- `body FILE ID --drop-block LABEL [--occurrence N] (--dry-run | --if-unchanged S)`（第三十五轮，dogfood #196）：删除开放项正文里一个唯一可见的非判据标签块（标签拼写同 `--before`，未命中给 did-you-mean 与候选；第三十八轮 #199 起有 did-you-mean 时 stderr 至多 3 行——带建议的错误、一行语义提示（如有）、`show FILE ID --json` 指针——只有无近似建议时才逐行列出候选，`--before`、`--move-evidence`、`show --label` 同此）。判据类标签、重复标签 exit 2（`关闭时判据` 是 reopen 的历史记录，不是当前判据；只有确实要清除该段历史时才使用此动词）；未命中 exit 2（第三十七轮起，与 `--before`、`--move-evidence` 一致：标签拼写不对是用法错误；此前为 1）；块内含受管数据、链接定义/锚点/脚注、被别处链接的标题、会释放仍被保留的编号，或删除后判据读法（`extractCriteria` 与 W268 边界）变化，exit 3。与 `--body-file`/`--append`/`--move-evidence`/`--drop-criteria` 互斥。回执 `dropped **LABEL** (N lines, B bytes) from #ID`；`--json` 带 `blocks.removed`。相邻标签行保持相邻（只有下一行是标题时才补空行）。第四十二轮（#283）起，未带 `--dry-run` 或 `--if-unchanged` 时 exit 2，并给可直接执行的预览命令。用预览的 `nextCommand` 应用，快照变化时 exit 4。删除不会因最后一个证据入口而被拒绝；之后用 `issuemd check FILE --strict` 查 W289，并用 `issuemd body FILE ID --append --body-file -` 补写入口。
- `body FILE ID --to-archive (--keep-latest N [--keep LABEL …] | --block LABEL … [--occurrence N]) (--dry-run | --if-plan TOKEN) [--json]`（第三十七轮 C §5，§15.3/§15.4 优先）：把开放项正文里的旧复核轮次搬进 `<stem>.archive.md`。**轮次头**是同时带序号（`第N轮` 或日期）与复核词（`复核|复测|复跑|补记|实测|现场验收|踩中`）的标签，且不是停止标签；**停止标签**（骨架 `现象/根因/期望/影响/诚实边界`、判据族、结论/决策族、指针族 `外置|外移|历史|历轮|更早`）永不搬走并结束前一轮；仅本轮实测、同轮、补充、复测结果等明确续接标签随前一轮。轮次块在下一轮、独立结构标签或标题处结束；不明归属的标签默认原地保留（#357）。
  - `--keep-latest N`（N ≥ 1；0 exit 2，要全搬用 `--block`）：保留最新 N 轮，其余搬走；`--keep LABEL` 保护可见标签（随行标签保护所属轮次）；命中的轮次不计入 N。单条找不到标签或整批没有任何可操作条目命中时 exit 2。排序规则见下一条（第三十八轮起）；没有任何章的 issue 仍按序号比较：两个块都有轮次数时可比、按轮次数比（即使其中一个还带日期；轮次数相同再比日期），否则都带日期时按日期比；只有日期的块与只有轮次数的块不可比（第三十九轮 #240，owner 裁定，改第三十七轮「日期与轮次混用不可比」）。三个以上的块因日期与轮次数互相矛盾成环时按 `conflicting evidence` 处理。轮次数互比只用于无章块之间，有章块仍以章为准。排不出顺序时该 id 是 `unordered`，单 id exit 3，出口是 `--block`。含受控内容（`--move-evidence` 链接、轮次章以外的 `issuemd:` 行、未闭合围栏或注释）的块不搬，预演写明原因。
  - **排序（第三十八轮 §4.3，经 §8 R2/R12 与 §9 Q1–Q3 修订）**：
    - **有章标签的分类**：章记录写入，不自行把结构小节（如 `**编号对照**`、`**日志**`）升格为可自动搬移的历史轮次。只有可辨识的复核头可以用章排序，续接标签的章不参与排序，骨架、判据、结论和指针保持停止边界。块的序号**只取轮次头那一行的章**。
    - **有章的块**按 N 排序，且比无章块新（标 `may be newer` 的无章块除外）。N 相同的块是同一次写入的一轮：一起保留或一起搬走，计入 N 时只算一次。
    - **无章块只有可证明更旧时才可搬**。有两个以上不同章号时，按章号在文档中的排列定方向。只有一个不同章号时，按无章块之间可比对的方向定；同一次写入的多个轮次头仍只算一个章号。
      - **方向已知**：无章块须位于所有有章块的「旧侧」。有标签日期时，日期须早于最早的章日期。没有标签日期时，轮次号若大于所有有章块的轮次号则保留，若小于某个有章块的轮次号则可搬，其余情况须有无章块之间的可比对与该方向一致。
      - **只有一个不同章号、方向未知**（第四十二轮 #278）：只看无章块自身的证据。它的轮次号须严格小于所有带轮次号的有章块中的最小轮次号；有章块都没有轮次号时，无章块的轮次号不构成证据。它的标签日期若存在，须严格早于最早的章日期。至少有一种可比较的证据，且每一种都须指向更旧。证据矛盾、任一证据未指向更旧，或没有可比较的证据时，一律保留。文档位置不参与判断。
      - 有多个不同章号且排列方向冲突时，无章块全部保留。凡无法证明更旧的无章块都标 `may be newer`，**不计入 N**（停止标签与 `--keep` 也不计入）。混合正文若已有本项的历史指针，不因较早的比较证据不再内联而放宽排序；保留无章块并说明原因（#358）。
    - **没有章的 issue**：所有块两两可比时按解析顺序（`parsed`，同第三十七轮）；有不可比的块对时，若所有可比对都同向且至少有一对，按文档顺序或其逆序补全（`inferred-forward` / `inferred-reverse`）；证据冲突（`conflicting evidence`）或没有可比对（`no evidence`）时 `unordered`。
    - **只在需要时要求全序**：有章块数 ≥ N 时最新 N 个都是有章块，可证明更旧的无章块之间的先后不影响结果，不判 `unordered`；只有第 N 新的边界落在无章块里时才需要上一条的顺序。推断每次规划时重算，不写回台账。
    - **无序复核头（第三十九轮 #240，§12 第 5 条；任务审阅收窄）**：无章、标签头（去掉括号内容后）恰为复核头名词 `^(?:复核|复测|复跑)(?:记录)?(?:\s*\d+)?$`、读不出日期或轮次数的标签（如 `**复核记录**`、`**复核记录 2**`、`**复测**`）不再随上一轮搬走；只是含有复核词的标签（`**复测结果**`、`**未复核项**`、`**踩中的坑**` 等）仍是随行标签，与第三十九轮之前相同。无序复核头它结束前一轮，自身不成块、不参与排序、不计入 N、永不作为随行标签，它与其后到下一个轮次头/停止标签之间的内容原地保留；它也不改变其他块的方向与证据条件。规划把它记入 `skipped`（`reason: "review head without order"`），预演逐条打 `#ID skip Ln **LABEL** [review head without order]`；`check --json` 的 `compaction.unordered` 为这样的 id 加一条 `{id, reason: "review head without order"}`。因此 `unordered` 与 `candidates` 可以重叠：因排序失败（`conflicting evidence` / `no evidence`）列入 `unordered` 的 id 什么都不搬，不进 `candidates`；只因含无序复核头列入的 id，其余轮次照常排序，有可搬块时同时出现在 `candidates`（无序复核头本身不搬、不计入 `blocks`/`bytes`）；一个 id 在 `unordered` 中至多一条。一个 id 只有无序复核头、没有轮次块时，预演的 order 行写 `#ID order: unordered review heads`。结果为 `(no changes)` 时 stderr 每个 id 再加一行 `#ID note: K review heads carry no stamp, date or round number, so --keep-latest cannot rank them and they stay in place; move one by name: issuemd body 'FILE' ID --to-archive --block LABEL`，同名标签出现多次时行尾加 `(add --occurrence N for a label that appears more than once)`。**旧版 `narrow --note` 的日期**：只对 `narrow` 写出的标签（标签头恰为 `复核记录` 或 `复核记录 N`）生效，标签冒号后紧跟的 `YYYY-MM-DD`（`**复核记录**：2026-12-02 …`，冒号与日期之间只允许空格）算该头的日期，它因此是带日期的轮次头；正文后面出现的日期、其他标签冒号后的日期都不算。
    - **输出**：预演每个有轮次的 id 先打一行 `#ID order: stamps | parsed | inferred (document order) | inferred (reverse document order) | unordered (<原因>)`；`--json` 的 item 带 `order`（`stamps`/`parsed`/`inferred-forward`/`inferred-reverse`/`unordered`），`unordered` 时另带 `orderReason`（`conflicting evidence` / `no evidence`）；单 id 的 unordered 退出 3 时 `--json` 信封同样带这两个字段。保留的块以 `keep … [may be newer]`、`[latest N]`、`[--keep]`、`[stop label]` 列出。
  - `--block LABEL`（可重复，与 `--keep-latest` 互斥）：搬走指定块；标签是轮次头时取轮次块，否则取标签块。停止标签 exit 2，块含受控内容 exit 3，重复标签用 `--occurrence N`（只能配一个 `--block`）。
  - 每个连续区间一帧（`kind=evidence key=ID`，帧标题 `### #ID 外移的旧轮次：<首个轮次头>（N 块；issuemd 外置，勿手改）`）、一个原位指针块（两行，替换区间本身，区间前后的空行留在台账）。预演 stderr 每块一行 `#ID move La-Lb (N lines, B bytes) **LABEL** [round n, date]`，附首行正文、剩余行数与随行标签；另列 `keep`/`skip` 行与 `#ID total: move K blocks in R runs, B bytes; keep k; skip s`。stdout 给台账 diff 与新帧的帧头摘要（不打印载荷 diff）。
  - 单条及批量 `body --to-archive` 与仅证据外移的 `compact --bodies` 默认签发 `e1` 效果令牌。绑定选择范围、操作、日期、台账身份及逐字搬移与指针效果；无关伴档变化不作废审阅。超过 16 KiB 预算只省略冲突诊断明细，不改用整账门禁。提交仍绑定本次实际采用的伴档版本（含已确认缺席），发布并验回后才替换主台账。`body` 预演仍提供精确同日 S-I；旧令牌按旧规则匹配，不因升级而放宽。`--from-archive` 不变。
  - 锁内对最终候选核对：把每个指针块换回载荷后与原台账逐字节相同；该 id 的 `criteria`/`criteriaItems` 不变；其他 id 不变；任一不成立 exit 3、不写。搬走的散文里引用的编号仍计为保留号（§15.2），`new` 不会重发。**表格同此（第三十九轮，#248）**：evidence 帧载荷里的自由表格按载荷仍位于 `## 正文` 下读取，与正文里同一套 `citedRows` 判定（表头编号列、W225 形或状态词行，无 ceiling），其编号继续占号——移动前后占号集合相同，搬走带编号表格的轮次不再「释放」编号（单 id 不再 exit 3，`--all-open` 不再跳过），`new` 的默认分配与移动前一致，`new --id N` 对这类编号 exit 2（`a table in archived evidence frame KEY cites it`），默认取号跳过时 note 写 `reserved by a cited table in archived evidence frame KEY`。closed-body 帧照旧不占号（散文与表格都不计）。仍会释放编号的拒绝（例如 `prune --to-archive` 搬走附录里带编号表格的 kept body、`section --drop`）逐个写出保留位置（`#485 at L12`；来自归档帧时 `in archived <kind> frame KEY`），被表格占用时再加 `— Ln is cited in a table under '## …' (…); if that table's numbers are not issues, rename its '#' column`，与 `new --id` 的拒绝同一出口。归档文件读不到时 `new` 照常取号但给 warning（`ids cited only inside it are not reserved`）；台账里有任何归档标记而归档文件缺失时同样给 warning。
  - 合并的开放行（`| 3, 4 |` 或区间）exit 2，提示先 `split`；已关闭 id exit 2。
- `body FILE --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-plan TOKEN) [--json]`：对每个开放 id 跑一遍 `--keep-latest`，一个快照、一次提交。逐 id 的跳过不算错误，在预演里点名：序号不可比的 id（`#ID skip: unordered — …`，给出 `--block` 命令）、本身有轮次块的合并开放行（`#3, 4 skip: the ids share open row Ln; split it first`；没有轮次块的合并行不提）、含受控内容的块（`--keep` 的标签若未命中任何可操作条目，整批拒绝，而不是忽略保护）、搬走会释放保留编号的 id（`#ID skip: moving its older rounds would free ids they reserve by reference (#485, …)`；`--json` item 的 `runs` 为空并带 `skip: {reason: "would free referenced ids", ids}`。先整批核对一次；有释放时只对搬走文本提到被释放编号的 id 按文档顺序逐个核对，其余照搬，保证留下的整批不释放任何编号。单 id 的 `body FILE ID --to-archive` 仍 exit 3，第三十八轮演练；第三十九轮 #248 起轮次里带编号的自由表格不再触发此跳过，见 `body --to-archive` 的「表格同此」）。**整批退出码**：任一 id 有输入错误（例如一个 id 有两段正文）→ exit 2；结构错误（搬走的轮次标签无法写成帧标题、锁内守恒核对失败）→ exit 3；两种情况都什么都不写。没有可搬的轮次 → `(no changes)`。写后回执（`wrote …`）只列前 10 个搬动的 id，其余写 `… and N more`；`--json` 的 `receipt` 列出全部（`compact` 同）。同一 id 里与另一段（本次写入中更早的一段，或该正文已搬走的一段）载荷完全相同的连续区间不搬，以 `kept` 列出、理由 `identical to …`，避免同一 `(kind, key, sha16)` 的标记出现两次。
- **`check` 的可外移候选（第三十八轮 §4.4、§8 R10）**：`check --json` 顶层附 `compaction: {keepLatest: 1, candidates: [{id, blocks, bytes, order}], unordered: [{id, reason}], skipped: [{id, reason, ids}], bytes, blocked?}`，用与 `body FILE --all-open --to-archive --keep-latest 1 --dry-run` 同一个规划函数算出：`candidates` 只列有块要搬的 id，`blocks`/`bytes` 等于该预演 `--json` 里此 id 各 run 的块数与 `bytes` 之和，`order` 同 item 的 `order`（`stamps`/`parsed`/`inferred-forward`/`inferred-reverse`）；`unordered` 列被跳过的序号不可比 id，`reason` 同 `orderReason`；`skipped` 列搬走会释放保留编号而被跳过的 id（`reason: "would free referenced ids"`，`ids` 同预演），它们不进 `candidates`；有候选、但归档文件这一层会拒绝写入时（例如台账有指针而归档文件缺失、归档文件损坏或属于别的台账、硬链接），`blocked` 给出与写命令相同的拒绝理由，整批预演照旧 exit 3；合并开放行等其他跳过规则相同（不列出）；顶层 `bytes` 为候选之和。整批规划会报错的台账（例如某 id 有两段正文）与缺骨架（E120）的台账给空列表。文本 `check` 只在有候选时于汇总行后加一行 `compaction: N issue(s) hold X KiB of older rounds — issuemd body 'FILE' --all-open --to-archive --keep-latest 1 --dry-run`（FILE 按 shell 单引号转义）；`blocked` 时改为 `compaction: N issue(s) hold X KiB of older rounds, but archive writes are blocked: <理由>`，不给会失败的命令；`check -`（读 stdin）没有可写的文件，行尾不带命令。它不是 warning，不计入任何计数，不改变退出码与 `--strict`；只在 CLI 的 `check` 里计算，不进入 `checkParsedLedger`。
- **`check` 的瘦身提示（第四十一轮 B2）**：`check --json` 的 `size.openBodies: {bytes, share, largest: [{id, bytes}]}`，`bytes` 是开放正文字节之和（每块从 `### Issue N:` 标题行到正文末，含标题行，每行字节 + 1 的 LF 计），`share` = `bytes` / `size.bytes` 取两位小数，`largest` 取前 5，按字节降序、同字节按 id 升序。文本 `check` 仅当台账 ≥ 131072 字节（`SIZE_HINT_MIN_BYTES`）且 `share` ≥ 0.5（`SIZE_HINT_MIN_SHARE`）时，在 compaction 行之后（没有 compaction 行就在汇总行之后）多一行 `size: open bodies hold <X> KiB (<P>%); largest #124 17.0 KiB, #158 …; closing a finished issue moves its body to <archive name> (issuemd close 'FILE' ID --dry-run)`（`<archive name>` 是真实归档文件名，stdin 回落 `<stem>.archive.md`；FILE 按 shell 单引号转义，`ID` 照写；`check -` 无括号）；归档写入被阻塞时整句收尾改为：已有 compaction 行（它已写出理由与出路）→ `; archive writes are blocked (see the compaction line above), so closing issues will not shrink it`；没有 compaction 行 → `; archive writes are blocked (<理由>), so closing issues will not shrink it`，理由只出现一次——归档文件缺失时理由本身已含 restore 与 `issuemd sync 'FILE' --archive-lost --dry-run`（或只剩 kept body 时的 `issuemd reopen 'FILE' ID`），其中 FILE 换成真实路径，不再另接一遍（终审 Minor 2：实测台账上旧文案约 900 字符、出路说两遍）。较小或已关闭为主的台账文本输出不变。不是 warning，不计数，不改退出码与 `--strict`。
- `body FILE ID --from-archive (--dry-run | --if-unchanged S) [--json]`：把该 id 正文里每个 evidence 指针块原位换回帧载荷（帧留在归档文件里）。帧缺失、sha 前缀不唯一或归档文件读不到 exit 3，提示看 W278，不做部分恢复；没有指针块 `(no changes)`；已关闭 id exit 2（关闭项的正文连同指针块在 body 帧里，先 `reopen` 再搬回）。
- 读回：`show FILE ID --archived`（不带 `--label`）对已关闭项打印正文帧原样，帧里嵌套的 evidence 指针块不展开（要读先 reopen）；对开放项把正文里的指针块原位展开，stderr 逐处注明 `note: L<n> expanded from <name> frame L<m>`；`show --json` 带 `archivedEvidence: [{file, sha256, lines, bytes, line}]`（`line` 是标记在台账里的行号，不内联全文）；`find` 搜索 evidence 帧（`where:"evidence"`，记在所属 id 下）。
- 标记守卫（§15.6）：其他写命令丢掉 evidence 标记 exit 2 并给出口：先 `body FILE ID --from-archive`；整篇替换确实要丢时 `body --body-file … --allow-archived-drop` 或 manifest 条目 `allowRemove: ["(archived)"]`（stderr 列出成为孤儿的帧，W279 继续报）。`--move-evidence`/`--drop-block` 指向指针块 exit 2（`这是外移指针，用 --from-archive`；带 `--occurrence N` 时只看被选中的那一份）。默认 `close` 时标记随正文进入 body 帧，`--keep-body` 时随正文进入附录载荷，`--drop-body` 放行但给 warning。守卫按 `(所属, kind, key, sha16)` 计数：evidence 标记的所属是它所在的正文（该正文仍覆盖标记自己的 id 时记为该 id，合并或拆分不影响），section 标记的所属是按位置拥有它的节；把指针块挪进别的正文或别的节算丢失。只留下标记行、丢了上一行 `**外移记录[ k]**` 标签也算丢失；写入前就没有标签的标记（已报 W278）只要还在即可。kept-body 载荷与本次写成帧的载荷里的标记不论所属。
- `section FILE "TITLE" --drop (--dry-run | --if-unchanged S)`（第三十五轮，dogfood #159）：删除一个可见、唯一的自定义 H2 节（含标题，至下一个可见 H1/H2）。真写必须带 `--if-unchanged`（缺则 exit 2）。核心节与表格节 exit 2（附录用 `prune`）；标题不存在 exit 1、重复 exit 2；节内 Issue 标题 exit 2；归档、关闭备注、criteria 记录、`issuemd:` 标记、链接安全、占号变化、接缝可见性不变量失败 exit 3。预演 stderr 给 `section "TITLE": La–Lb, N lines, B bytes`，并点名引用该标题的行（删除后会出现 W203）。`--json` 带 `section: {title, lines, bytes}`。跨文件外移（`--move-to`、`--archive-to`）推迟，见 round35 spec B §7；导出用 `issuemd read FILE "TITLE"`。
- `section FILE "### TITLE" --drop (--dry-run | --if-unchanged S)`（第三十六轮，dogfood #214）：删除可见 `## 附录` 内的一个 H3 小节，到下一个可见 H1–H3 或附录结尾为止。issuemd 自己的帧拒绝：kept-body 归档（用 `prune`）、关闭复核记录、关闭判据记录、外移证据。同名 H3（或 H2）exit 2 并列出各行号，提示 `--occurrence N`；`--occurrence N` 选按文档顺序第 N 处同名标题（从 1 起，与标签选择器同名同义），超出范围 exit 2 并列出匹配行，非正整数 exit 2（第三十七轮，dogfood #214：没有改名标题的命令，「rename one first」无路可走）。只给裸标题、没有 H2 命中但附录里有同名 H3 时 exit 1，错误提示改传 `"### TITLE"`。裸标题同时命中 H2 与附录 H3 时 exit 2，什么都不写，逐个列出候选的行号与级别（`L75 (## T), L85 (### T)`），提示改传 `"## TITLE"` 或 `"### TITLE"`（该级仍有多处时再加 `--occurrence N`）；`--to-archive`/`--from-archive` 同（第三十八轮，dogfood #214 判据 2）。`--drop` 预演只在删除后 W203 会新报的 guide 引用行上给 note。删除 `## 附录` 本身仍 exit 2，并指向 `prune` 与 `"### TITLE"`。
- `section FILE "TITLE"|"### TITLE" --to-archive [--occurrence N] (--dry-run | --if-unchanged S)`（第三十七轮 C §4.2/§6.1/§15.7）：把一节的内容搬进 `<stem>.archive.md`，**标题行留在台账**，后面换成两行指针块：`` **外移记录**：本节 N 行（B 字节）已外移到归档文件（逐字保留；`issuemd read FILE "TITLE" --archived` 可读） `` 加 `<!-- issuemd:archived kind=section key=s-<12 位> sha256=<16 位> -->`（附录 H3 写 `"### TITLE"`）。定位、`--occurrence` 与拒绝规则同 `--drop`（核心节含 `## 附录` 与表格节 exit 2，节内 Issue 标题 exit 2，未闭合围栏、kept-body 归档、关闭备注、criteria 记录、其他 `issuemd:` 标记、链接安全 exit 3），但放行**本节自己的** section 标记。区间（§15.7）：从标题（或本节最后一个指针块）之后的第一个非空行，到下一个同级或更高级标题前的最后一个非空行；H2 含其下 H3/H4；不含首尾空行，所以把指针块两行换回载荷即与原文逐字节相同（写入前与锁内各校验一次，否则 exit 3）。key = `s-` + sha256(标题行 + "\n" + 载荷) 前 12 位；同一节再次外移只搬最后一个指针块之后的内容，沿用首次的 key，新指针块标 `**外移记录 k**`，写在被搬走的位置。只剩指针块（或空节）时 `(no changes)`，exit 0。最后一个指针块之后的文字与本节某个已外移区间逐字节相同（sha256 前缀等于已有指针的）时同样 `(no changes)`，stderr 注明 `identical to the run already moved at L<n>`，文字留在原处，不写第二个同 `(kind, key, sha16)` 的指针（否则 W278；与正文证据外移同口径，第三十八轮）；`compact --section` 同。节与帧的对应以标记所在位置为准：section 标记属于它上方最近的可见 H2，或可见 `## 附录` 内最近的 H3。只在被搬走的文字里引用的编号仍然保留（帧载荷计入保留号）。预演 stderr 给 `section "TITLE": move La–Lb (N lines, B bytes) as **外移记录 k**`、节内 issue 引用与 guide 引用；stdout 的归档部分只列帧头。`--json` 带 `section: {title, level, key, from, to, lines, bytes, sha256, k, refs: {guide, issues}}` 与 `archive{…}`。
- `section FILE "TITLE" --from-archive [--occurrence N] (--dry-run | --if-unchanged S)`：把本节每个指针块按位置换回帧载荷（帧留在归档文件里）。帧缺失或 sha 前缀不唯一 exit 3，不做部分恢复；没有指针块时 `(no changes)`。`--json` 带 `section: {title, restored}`。
- `compact FILE [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest PATH] [--close-notes keep-latest=N] (--dry-run | --if-plan TOKEN) [--json]`：一次预演和提交，顺序 criteria → sections → bodies → close notes。后一部分在前一部分产出的内存台账上规划；保留编号、标记及各原子操作的守恒规则。无可搬项时 `(no changes)`。若四个部分均未选择，仍以 exit `0` 结束且不写，报告可选的部分；`--json` 给 `reason: "no-parts"`、`selectedParts: []`，与「选了但没有候选」区分。`--json` 带 `plan`、分类型 `items[]` 与 `archive`。
  - 混合压缩使用第四十三轮 v3（#279）：`v3:DATE:PAYLOAD:HASH`；仅 `--bodies` 的非空预演使用上述 `e1` 效果令牌。base64url JSON 载荷带预览快照和有序 `{kind, selector, labels, sha256, pointers}` 意图；校验绑定文件身份、规范选项和 manifest。只重规划已审阅的选择器，范围外新增内容原样保留。`--bodies` 的选择器是整个开放集合：重新选出所有可搬移轮次，先前不搬的条目若现在新增可搬移内容，也报告 `added`。已审阅的块增、改、缺或指针变化，退出 `4`，`reason: "plan-changed"`、`changed: [{id,label,why}]`，不写。意图超过 16 KiB 则说明原因并使用绑定全台账的 v2；旧 compact v1/v2 维持旧校验。v3 接受当天和前一天，帧日期仍取预演日。
  - 第四十三轮归档恢复（#281）：未被认领且唯一可解析的 evidence 帧可复用完整相邻块，section 可复用唯一可归属且不截断结构的前缀。仅写未覆盖片段；现有帧不改不删。逐条验证新指针回填后原文逐字节相等，不能证明则走旧整段安全路径或拒绝。预演后出现未认领帧，应用的指针布局可能变化，搬移文字仍受同一意图约束。
  - 守恒证明、manifest 解析、规划在锁外；锁内复核当前台账与已读文件身份和原始字节。只有明确未发布时的台账竞争才重试 v3（最多三次总尝试），每次重核选区及守恒；发布后不自动重试。应用了新快照时回执给 `applied on newer bytes`。
- `read FILE "TITLE" --archived [--occurrence N]`：按标记顺序打印本节各帧载荷，帧与帧之间空一行；stderr 逐帧注明 `<name>:L<帧行> section <key> sha256 <16 位> (pointer L<n>, N lines)`。节内没有指针块 exit 1；帧缺失 exit 3；stdin exit 2。不带 `--archived` 时 `read` 照旧打印台账里的 H2。
- 其他写命令丢掉 section 标记时由标记守卫拒绝（exit 2），提示 `issuemd section FILE "TITLE" --from-archive`（标题按标记位置给出）；只丢标签行或把指针块挪到别的节下同样算丢失。
- `close FILE ID --criteria-to-archive [--summary TEXT | --summary auto | --summary none] (--dry-run | --if-unchanged S)`（第三十七轮 C §4.3/§6.2）：把已关闭单 id 行的判据单元格搬进 `<stem>.archive.md` 的一帧 `kind=criteria`（帧标题 `### #ID 外移的判据（issuemd 外置，勿手改）`）。载荷第 1 行是单元格的原始字节（转义后的形态）；该 id 有关闭判据记录（§7.2）时空一行后接记录帧的全部原始行，记录随之从附录删除。单元格换成短文本 + 固定后缀 `（全文已外移）`；`--summary auto`（默认）写「N 条判据」，N 取记录条数，没有记录时取兼容启发式的条数。`--summary TEXT` 必须单行（含换行 exit 2），`|` 按单元格约定转义，含 `\|` exit 2，比原单元格长时 stderr 给 `warning: … longer than the original cell`。附录指针块加 `<!-- issuemd:archived kind=criteria key=ID sha256=<16 位> -->`。开放 id、不存在的 id、空单元格 exit 2；`并入` 行的单元格是合并指针（W210 读的 `并入 #N`），不是判据，exit 2；该 id 的关闭判据记录已过期或与未经证明的切分一致时 exit 3，先 `issuemd sync FILE --criteria-items --drop-record ID`；同一 id 有多条 criteria 指针时 exit 3（W278）；与别的 id 合并的行（`| 3, 5 |`、区间）exit 2 并提示先 `split`；已外移的 id 再次执行为 `(no changes)`。**认领丢了指针的帧（第四十轮 §11 B3，dogfood #249）**：该 id 没有 criteria 指针、而归档里该 id **最新**的 criteria 帧与本次要搬的判据条目化后相等（有记录用记录，否则用兼容启发式；逐项去首尾空白后比较，所以空白、连接符的字节差异不算）时，不写新帧，指针直接指向那一帧（单元格照常换成短文本、记录照常从附录删除）；预演与回执的该行末尾带 `; reuses archived frame <16 位> (same items; its pointer was lost), no new frame; the cell's bytes are replaced by the archived frame's (item-equal) text`（读回与 `reopen` 用那一帧的文字，单元格自己的字节差异不保留），`--json` 的条目带 `claimed: "<16 位>"`。本次单元格有关闭判据记录而那一帧没有时不认领（否则会丢掉已证明的条目边界），照常追加。条目不等（例如 reopen 后改过判据再关闭）照常追加新帧；旧帧是历史，W279 不报。逐字节相同的载荷本来就由归档写入复用。`close --criteria-manifest` 与 `compact --criteria-manifest` 同一规则。状态、正文指针与其他行不变。`--json` 带 `items: [{id, summary, original, record, sha256, warnings?}]` 与 `archive{…}`；预演的归档部分只列帧头。
- `close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S)` 与 `compact FILE --close-notes keep-latest=N (--dry-run | --if-plan TOKEN)`（第四十轮 §4/§11 S2，dogfood #235）：把该 id（compact 为每个 id）除最新 N 条（按 key）以外的 `### 关闭复核记录` 帧逐字搬进 `<stem>.archive.md` 的 `kind=close-note` 帧（key `ID.N`，帧标题 `### #ID.N 外移的关闭复核记录（issuemd 外置，勿手改）`；载荷是原帧全部行，含 `close-note:v1` 标记，`supersedes=` 随之保留）。`N` 必填（§9 第 4 条：无默认），缺失、非整数或 0 exit 2。附录在被移走的第一帧（文件顺序）原位置留一个指针块：`**外移记录**：N 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE ID 可读）` + 每帧一条 `<!-- issuemd:archived kind=close-note key=ID.N sha256=<16 位> -->`（文件顺序）；其余被移走的帧连同相邻一个空行删去。该 id 已有指针块时不新建：改写标签里的条数，新标记接在旧标记之后。指针形状与 evidence 指针同族（标签 + 标记），但位于附录、每帧一条标记、一个 id 可有多条——`ARCHIVED_POINTER`（body/evidence/section/criteria）不认它，由 `close-notes.ts` 单独解析。读回：`show` 文本与外移前相同（同样的 note、同样的顺序；外移 note 的 `L<n>` 是其指针标记在台账里的行），`show --json` 的 `closeNotes` 每项多 `archived: true|false`（`line` 同上），`supersedes`/`supersededBy`/`beforeReopen` 不变；归档文件缺失或帧不可读时这些 note 不列出，`closeNotesComplete: false`。`find` 搜外移帧（`archive-file` 命中，`kind: "close-note"`，id 为所属 id）。保留号：下一条 `close --note` 的 key 取附录帧与外移指针的最大值 + 1，`--supersedes` 可指外移的 key；该 id 有外移 note 读不回（归档文件缺失、帧丢失，W278）时 `--supersedes` exit 3（已有的更正关系未知，先恢复归档文件）；`check` 读到归档文件时把外移 note 并入清单，W273 也覆盖涉及外移 note 的 `supersedes` 关系。外移帧所属 id 对 `new` 仍保留（归档里的 close-note 帧也算）：这一保留走 `new` 取号与 `drop.ts` 的 `allocation()`，**不**走 `archivedReferences`——与 §11 S2「`archivedReferences` 读 close-note 帧的保留号」的字面不同，是经审阅认可的偏离：close-note 正文在台账里本就不参与散文引用保留（`closeNoteProtectedLines` 被散文扫描跳过），外移后同样不读，只保留所属 id。守恒中指针块的 `**外移记录**` 标签行也受保护：写入不得删掉或改写它，唯一例外是改成该块新条数的规范标签（再次外移时）。守恒：写入闸门的 `closeNotesPreserved` 改为「台账内帧 ∪ 指针所指外移帧」逐字节不变（留在台账的帧顺序与字节不变；离开的帧必须有同 key、sha 前缀等于原帧全部行之 sha256 的指针；指针不得消失，也不得无帧出现），本动词另证明除帧与指针块外台账逐行相同，锁内重证；写帧后回读。该 id 有 W273 exit 3；单 id 形式只收一个 ID（多个 exit 2 并点名 `compact --close-notes`），不与 `--note`/`--status`/`--criteria…` 等混用（exit 2）；只有 ≤N 条时 `(no changes)`。`compact` 在 bodies 之后执行这一部分，plan token 绑定 `closeNotes: N`。没有反向动词：note 是历史，`show` 原地读回。`compact --section 附录`、`section 附录 --to-archive` 与 `"### 关闭复核记录 …"` 标题的拒绝文案直接点名这两个动词（不再互指 `--occurrence`/`"### TITLE"`）。`--json` 带 `moved: [{id, keys, kept}]`（compact 为 `items[{kind: "close-note", id, keys, kept}]`）与 `archive{…}`。`check --json` 的 `size.archivedOut.closeNote` 数指针，`size.appendixFrames: {closeNote, criteriaItems}` 给附录帧的 `{frames, bytes}`，`size.archiveFile.byKind` 给归档文件按 kind 的 `{frames, bytes}`。
- `close FILE --criteria-manifest PATH (--dry-run | --if-plan TOKEN)`（§6.3）：一次提交外移多条。manifest 是 `[{"id": "191", "summary": "TEXT" | null}]`（`null` 即 auto），也接受 `{"version": 1, "items": [...]}`；只许 `id`（规范 id 字符串，不得重复）与 `summary` 两个键。读取沿用 `body --from-manifest` 的安全读取（常规非符号链接文件、严格 UTF-8、拒绝重复键、不得与台账同一文件）。条目按顺序在同一份内存台账上计算，任一条目出错（开放 id、合并行、不存在、summary 含换行等）整批不写，逐条点名，exit 2（只有结构问题时 exit 3）；已外移的条目记为 note 跳过。`--dry-run` 在 stderr 给 `plan: v2:<预览日期>:<64 hex>`；token 绑定台账快照与台账身份（第四十轮 #259）、manifest 的路径与字节、条目与候选台账。`--if-plan` 不符 exit 4；锁内重新读取 manifest，字节变化 exit 4，不写任何东西。不接受 `--if-unchanged`。**记录行号（第三十九轮 #236）**：条目在前一条的候选上计算，但预览/回执里的 `the criteria items record at Lx-Ly moves with it` 与 `--json` 的 `items[].recordLines: [start, end]` 一律是**输入台账**里该 id 关闭判据记录的行号（标题行到 `criteria-items:end` 行，标题下一行即 marker），与条目顺序无关；`compact --criteria-manifest` 同此。
- **判据单一来源**（§6.3）：`show --json`、`list --json --with-body`、`show --archived`、reopen、`sync --criteria-items` 与 W274 都经 `closedCriteriaSource` 读取已关闭判据。单元格已外移（附录有该 id 的 criteria 指针且单元格仍以 `（全文已外移）` 结尾）时：`criteria` 是当前短文本，另带 `criteriaArchived: {file, sha256}`；`criteriaItems` 由帧载荷计算（有记录用记录，否则对原单元格用现有启发式，与外移前逐项相同）。帧或归档文件不可用（缺失、不可读、stdin、sha 不唯一）时 `criteriaItems: []` 并带 `criteriaUnavailable: <原因>`，stderr 给 `warning: #ID's criteria were moved to the archive file but cannot be read: …`，**绝不**对短文本切分；W278 照常报。`show FILE ID --archived` 对已关闭项先打印正文帧，空一行后打印一行 `**判据（外移原文）**：<原单元格>`（没有正文时只打印这一行），stderr 注明 `note: #ID criteria read from <name> (frame L<n>, sha256 <16 位>)`；帧不可用时 exit 3。reopen 的 `**关闭时判据**` 与骨架正文都用原判据，并删除 criteria 标记（帧保留）；帧不可用时 reopen exit 3。`sync --criteria-items` 跳过已外移的单元格，W274 不计它们。**改写已外移的单元格（第四十轮 §5、§11 S6，dogfood #249）**：`close FILE ID --criteria TEXT`（或单行 `--criteria-file`）遇到附录有该 id 的 criteria 指针时 exit 2、零写入：`issuemd close: #ID's criteria are in the archive file (pointer L<n>, frame <16 位>); rewriting the cell would drop the pointer and leave the frame an orphan. Nothing written. Read the archived text with 'issuemd show FILE ID --archived'; 'issuemd reopen FILE ID' puts it back into the body. To replace the cell anyway, add --replace-archived-criteria (the frame stays; check reports it as W279)`。不重开就把原文放回单元格的动词并不存在（`body --from-archive` 只管开放项的 evidence），所以文案只点名读原文与 reopen。带 `--replace-archived-criteria` 时照写、删除 criteria 标记并给 `note: #ID criteria were archived; the new cell replaces the short summary, the archived frame <16 位> stays and is now an orphan (W279)`；`check` 立刻报 W279（见 §6 W279 的 criteria 规则）。以后再把同样的判据外移会认领该帧（见上），W279 随之消失。给出的文本等于当前短文本时仍是 `(no changes)`。该标志只修饰已关闭 id 的 `--criteria`/`--criteria-file`：单独给出 exit 2，开放 id 上 exit 2；单元格未外移时无作用。帧不可用时 reopen 的 exit 3 提示出口：先 `issuemd close FILE ID --criteria "TEXT" --replace-archived-criteria` 改写单元格再 reopen（`--skeleton` 只替代丢失的正文，不管判据）。`check --verify-commits` 只看台账里的单元格，**看不到已外移单元格里的提交哈希**；要核对它们，先 reopen 或用 `show FILE ID --archived` 读原文。锁内重读 manifest 时同时核对路径、字节与父目录身份，任一变化 exit 4。
- `body FILE ID --append` 没给 `--body-file` 时 exit 2，stderr 只有一行 `issuemd body: pass --body-file PATH (stdin: --body-file -)`，不贴 usage（第三十九轮 #255，与 `criteria`/`narrow` 点名缺失参数一致）。
- `body --append`（无 `--before`）因判据边界提示增加被拒时（exit 2、字节不变），文案以两条出路收尾：以标签行开头（`**复核记录（YYYY-MM-DD）**：…` 或任意 `**名称**：…`），或 `--before 验收判据`。追加文本首个非空行是句子形整句粗体（与 `sentenceLabels` 同一判定）时，文案另点明 `reads as a sentence, not a label`。第四十一轮（#262，B1/E2）：判据与提示在**盖章之后**的候选上比较（与写入的字节一致；`--before` 同此），所以首行是会被盖章的标签（如 `**现场**：补充。`、`**r78 补记**：补充。`、`**第 78 轮**：补充。`）后接列表时照常写入、不新增 W268；首行是续写类标签（`补充…`、`本轮…`、`同轮…`）时不盖章，仍按原规则判断。首行已是非句子标签却仍被拒（如独立的 `**现场**` 或 `**结论**：数据已失真。` 后接续编号的 `3. 丙。`）时，第一条出路改为 `start the text with a review label ('**复核记录（YYYY-MM-DD）**：…')`，不再说 `or any '**名称**：…'`。`body --append`/`--body-file` 的预演与真写一样，在候选新增 W281 时于 stderr 打印 `note: #ID criteria list continues at Ln under another label (W281); …`，`--json` 的 `warnings` 含 W281（第四十轮 #262）。
- `body FILE ID --append --before LABEL` 把追加段插在唯一可见标签行之前，而不是正文末尾。`LABEL` 按标签名精确匹配（`验收判据` 与 `**验收判据**` 等价）；0 个匹配时 exit 2 并列出可用标签（正文顺序，每个不同标签一行：`**名称** (L86, L88) — ×2, add --occurrence N`，判据类标签加 `(criteria)`，其余 `**名称** (L80)`；保留近似建议；第四十轮 #260），多个匹配时列出各行号并拒绝。写前比较判据文本、各判据块的 `label/kind/lines` 与 `criteriaBoundaryHints` 的 `detail` 多重集合（不看绝对行号，因为插入点在判据之前；第四十一轮起比较盖章之后的候选）；任一变化或新增 W268/W264/W261 都 exit 2、字节不变。`LABEL` 是未盖章的句子形粗体（见「句子形标签」）时 exit 2、字节不变：`'…' is a sentence, not a label; --before needs a label`（第三十九轮 #155）；带轮次章的句子形标签是复核头，照常可锚定。追加段必须自带标签（如 `**复核记录**：…`），否则会归属到前一标签块。`--before` 单独出现 exit 2。
- `narrow FILE ID --criteria TEXT [--status S] [--note TEXT | --note-file PATH]` 一次完成收窄判据、切换到另一个开放状态、在判据前插入带日期复核记录。`--criteria` 与 `criteria` 同口径（一行正文、`\|` 保持字面）；`--status` 必须是开放状态，闭合状态 exit 2 并提示 `close`；`--note` 与 `--note-file` 互斥。note 的首行可以是复核类标签（`**复核记录**：…`、`**第 N 轮复核**（日期）：…`）：原样插入，与已有标签重名时改名为 `复核记录（YYYY-MM-DD）`（再重名加 ` 2`、` 3`）并在回执标注；首行不是标签时加 `**复核记录（YYYY-MM-DD）**：` 前缀，日期在标签里，正文不再补日期（第三十八轮 Q5）。其余行不得含标签行、顶层标题或 HTML 注释定界符，首行也不得是判据类标签（会制造竞争判据）。`close --note` 与 `body --append` 对同一段文本结论一致（dogfood #170 / #163）。三步之间重新解析，不依赖旧行号；复核记录标签在 `复核记录（YYYY-MM-DD）`、`复核记录（YYYY-MM-DD） 2`… 中取首个未使用名。写前比较目标判据（按读视图的空白折叠）并拒绝新增 W268/W264/W206/W261；三项都无变化时为 `(no changes)`。已关闭项 exit 2。
- `criteria` / `narrow` 的判据条目（第三十六轮，dogfood #220/#225）：两者**从不拒绝收窄**，但删掉的条目以 W276 报出（文本 `warning: removed N of M criteria items for #ID: …`，`--json` 的 `warnings`）；条目数变化时 `--dry-run` 另打印 `criteria items: A → B`。多条判据用 `--criteria-file PATH|-` 传列表（每行一项）。把 `show --json` 的 `.criteria`（`；` 连接的扁平字符串）回灌给 `criteria --criteria` 会把列表压成一条，W276 点名被删掉的条目；应改用 `--criteria-file`。例外（第三十七轮 B1）：单行 `--criteria` 若能按 #211 规则（与 `sync --criteria-items` 同一切分器）证明切分——以列表标记开头、各段续同一列表、切点不在行内代码里——就按列表写入，报告（含 `--dry-run`）打印 `note: split flat criteria into N items`；不能证明的仍写成一条。

### 7.6 `counts`

```bash
issuemd counts FILE [--json | --markdown]
```

输出每个状态与整表的**编号数**。不写盘（canonical 里没有计数可修）。`--markdown` 输出同一条计数的一行 Markdown 列表项（`- open N (状态 n, …) · closed M`），便于直接粘进头注；`--markdown --json` exit 2。

### 7.6a `find`

`find FILE PATTERN [--json] [--positions]` 按大小写敏感的字面字符串匹配开放和已关闭摘要、关闭表判据、开放正文以及唯一归属的可读归档。结果按源文件行序输出，每个字段的匹配行只输出一次；同一行摘要先于判据。JSON 每项有 `column` 和 `columns`（所有非重叠匹配，源行中从 1 开始按 Unicode code point 计数）；表格转义会映射回原始单元格列。正文/归档行内命中可见编号引用时 `where` 为 `reference`，`id` 仍是引用所在条目；关闭表判据为 `criteria`；模式本身是编号（`91`、`#91`、`393b`）时，持有该编号的表格行（含区间行）另报一条 `where:"id"`（第三十五轮，dogfood #127）。文本默认保持原格式，`--positions` 加入 `C列,列` 字段。JSON 顶层含 `file`、`snapshot`、`diagnostics`、`scope` 和 `matches`；`scope` = `{summaries, criteria, bodies, archives, archivesSkipped, complete}`：分别统计扫描的开放行、关闭行、开放正文块、成功归属的归档载荷，以及未搜索的归档（归属不唯一/不可定位/被隐藏），`complete` 表示「find 打算搜索的每个区域都搜索了」，因存在不可读表行或未搜索归档而为 false，不表示全文每行都扫过（附录散文、前言、guide/状态口径本就不在范围）。文本零命中打印 `(no matches; scanned N rows, N bodies, N archives, N note/evidence frames, skipped N)`。空结果 exit 0（不是 1）。以 `-` 开头的模式用 `issuemd find FILE --json -- PATTERN`；`find FILE -file` 被当成未知选项 exit 2，并给出完整的 `issuemd find 'FILE' -- '-file'`（第三十六轮，dogfood #208）。

第三十六轮（dogfood #219）起 `find` 也搜索关闭复核记录帧（`where:"close-note"`）与外移证据帧（`where:"evidence"`），命中记在帧的所属编号下；`scope` 增加 `frames`（已搜索的帧数）与 `framesSkipped`（未能搜索的帧数），`framesSkipped > 0` 时 `complete` 为 false。手写的附录散文仍不在范围内。

第三十六轮起 `find` 默认也搜索归档文件（§7.2a）的帧：命中带 `where:"archive-file"`、`id`（帧的 key）、`kind`、`file`（归档文件名）与 `line`（**归档文件里**的行号）；`table` 照常给出该 id 当前所在的表。`scope` 增加 `archiveFrames`（已搜索的帧数）与 `archiveFileSkipped`（明确依赖的归档无法定位，或整个伴档读不了时为 true）。部分可读时保留可验证的命中；缺帧、坏帧、截断尾或不可解析的活记录成员使 `archiveFilePartial:true`。两者皆使 `complete:false`，但命令仍 exit 0。即使有命中，文本也向 stderr 说明归档漏搜，JSON 在 `diagnostics` 提供 W277/W278；无归档依赖且不存在伴档不算漏搜。文本零命中括号仍列出 `N archive-file frames`。
归档文件命中的属主在 `expunged` marker 且已无同号行时，`find` 的 `table` 为 `expunged`。若对应的完整 ID 仍有表行，按活动表归类。导出命中的 `table` 为 `expunged`。`list` 的 `table` 仍只有 open/closed。

`find FILE PATTERN --include-expunged` 还搜索 `expunged-to` 记录的导出文件。路径相对于台账解析后的实际目录，和 `check` 一致。每个不同的记录路径逐行读取一次。只有归属头可核对、记录中的行和附件属主可验证的导出文件才返回命中。后缀导出要求源台账有对应的完整退休号。命中来自记录编号的表行和生成附件，带 `where:"expunge"`、`table:"expunged"`、目标路径 `file` 与文件内行号。`scope.expungeTargets` 逐目标报告 `searched`（含命中数）、`missing`、`skipped` 或 `not-searched`。缺失、无法验证和 stdin 无法定位的目标都使 `complete:false`。默认搜索范围和 `expungedTargetsNotSearched` 保持原有含义。

### 7.7 `sync`

只做机械修复：

| 开关 | 行为 |
|---|---|
| `--titles` | 对齐正文标题与索引摘要。摘要和正文标题相同时是 no-op；不同时必须明确选择：`--prefer table` 保留表格摘要并改正文标题；`--prefer body --move-progress` 把旧摘要完整保存为正文进展后改表格摘要；`--prefer body --drop-progress` 明确丢弃旧摘要并改表格摘要。只给 `--titles` 或只给 `--prefer body` 都 exit 3、不写。W260 护栏保留：正文优先需显式 move/drop，表格优先命中 W260 仍拒绝。所有真实或 dry-run 标题变化都在 stderr 点名旧值、新值。多号行仍跳过并点名，提示先拆行 |
| `--criteria-labels` | 当开放项没有 `**验收判据**`、只有一个非空安全近似标签（`判据`、`验收判据…`、`追加判据…`、`修复判据…`、以 `的判据` 结尾，或整词同义词 `验收标准`/`完成标准`/`判定标准`/`必须满足`）时，将标签名改为 `验收判据`，保留正文行与内容。默认只改**含至少一个可见列表项**的块；单行散文需显式 `--force`，否则 skip 并提示用 `issuemd criteria FILE ID --criteria-file -` 写真正的判据，以免把状态句升级成判据。已有正式标签时 skip 理由后附 `merge it with issuemd sync FILE --merge-nearby`（第三十七轮，dogfood #104）。多个近似标签、已有正式标签、空块及历史标签（如 `关闭时判据`）不自动处理；纯指针块（`判据（不变）` 等）不是候选。每项在 stderr 报告，dry-run 与真实写入一致 |
| `--merge-nearby` | 把开放项正文里 canonical `**验收判据**` 之后的补充判据块并入 canonical：纯指针（`判据（不变）` 且无列表、无内联条件）与条目完全相同的块只删除；含新列表项的块把列表项追加到 canonical 末尾。合并前验证 canonical 重新读取后仍包含全部条目，否则不写。散文形状、无法安全折入的块（含「标注不变但条目不在 canonical 中」的矛盾块；canonical 为空时 `判据（不变）` + 列表没有可矛盾的对象，按补充块并入，dogfood #176）、带编号的指针及带注释、围栏或其他标记的块保留并在 stderr 点名；同一 issue 任一候选不安全时整条跳过，不影响其他 issue。与其它模式互斥。dry-run 与真实写入的合并和跳过报告一致。有跳过项时 JSON 给 `skipped: [{id, line, reason}]`，exit 0 仍表示本次命令执行成功而非全部修复。说明性散文走受审 `body --relabel`，仅在可证明不改变判据、续项和正文边界时允许。正文有多个 canonical `**验收判据**` 块时（第三十七轮，#123），若每个后续块都是裸标签下的纯列表（无内联文字、散文、缩进或标记），则按顺序把其条目追加进第一个块（有序列表续编号，紧接原列表不留空行），完全相同的条目丢弃，后续块删除（回执 `merged`/`dropped duplicate **验收判据**`）；列表标记不同（bullet 与有序、不同的 bullet 字符或有序分隔符）时整条跳过：`list markers differ; merge by hand`；否则整条跳过并点名 `not a plain list` 的行号 |
| `--expunged` | 第四十轮（dogfood #245）：把 `check` 当前报告的 W282 缺号全部并入 `<!-- issuemd:expunged: … -->`（与已有 marker 合并；没有 high-water marker 时一并写入）。`--dry-run` 给出退休集合与 marker 的前后值，应用用预演的 `--if-unchanged S-I`；可用可重复的 `--ids 1-10,15` 明确选择子集，其余缺号仍可见（有缺号时二者必选其一，否则 exit 2）；无缺号输出 `(no changes)`。第四十一轮起登记集合 = W282 缺号 ∪ W271「registered, row removed」类的号（与 `check` 共用 `registeredRemovedIds`；skipped、已 expunged、带后缀兄弟行的整数号不登记），`--dry-run` 的 stderr 多一行 `note: if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good`。 |
| `--archive-lost` | 第四十一轮 B3/E3：归档文件永久丢失时，把指向它的每个指针换成一行可见的丢失记录，见 §7.7a。 |
| `--repair-export ID` | #342：仅修复已退休整数 ID 的既有 W289 定义。预演验证登记导出、附件、原正文帧及独占引用；应用先发布并验真导出，再移走主台账中的原定义。归属不明、读取漂移或无法确认发布时拒绝；中断后重新预演可复用唯一同字节附件。伴随归档不改。Windows 仅预演。 |
| `--fix-hashes` | 把开放正文与普通附录文本中可安全包裹的 W202 命中包进行内代码，一次修复所有出现处。dry-run 显示精确 diff；真实写入报告每个改动位置和新 snapshot。跳过所有解析表格单元格、code fence、行内代码（含跨行 code span）、Markdown 链接目标、bare URL/autolink、raw HTML block/属性、无法安全闭合的行内代码、归档标题/正文，以及**更长标识符内部**的命中（`g-a4533921`、`orca/g-7bc46b3e`、`v1.2.3-abcdef1`、`src/abc1234.ts`、`sha256:deadbeef`）：整段跳过并报 `part of a longer identifier: <token>`，`--require-complete` 因此 exit 3，不再把 id 拆成两段（dogfood #179）。坏归档子树也不改，命中位置在 stderr 点名原因。HTML 注释只按列判断（第四十一轮 A5）：命中的列落在本行某个 `<!-- … -->` 之内才以 `HTML comment text` / `HTML comment syntax` 跳过；同一行里注释之外的 hash（如带轮次章的标签行 `**复核记录（z）**：修复在 1a2b3c4d 提交。 <!-- issuemd:seq 1 … -->`）照常被包上反引号，章原样保留 |
| `--criteria-items` | 预览可机械切分（`；` 后紧跟列表标记）但没有记录的已关闭单元格，及需替换的过期记录；真实写入必须 `--confirm --if-unchanged <预览快照>`，无法证明边界的单元格逐条 skip 并点名，绝不猜（何为可证明见 §7.2）。不带 `--dry-run` 也不带 `--confirm` 时就是预览，与 `--dry-run` 完全相同：exit 0、同样的输出，`--json` 是同一个 `ok:true` 信封（带 `snapshot`、`report`、`diff` 与 `nextCommand`）（第三十九轮，#212/#233；此前 exit 2、`ok:false`）；`--dry-run --json` 的信封只在 `diff` 里给 diff，不再在 `stdout` 里重复（第三十六轮，dogfood #212）。`--drop-record ID`（第三十七轮 B2）删除该 id 的记录帧及工具写的空行（与 reopen 回收的范围相同），同一预览/`--confirm --if-unchanged` 协议；之后读侧按单元格本身回退（不带 `--confirm` 同样是 exit 0 的预览）；记录已不在时，用当前快照重跑 `--confirm --if-unchanged` 为 `(no changes)`、exit 0（可安全重试）。存在「旧切分器写下的错误记录」时，预览逐条列出（`wrong-split record #ID (Lx): cut at offset N of '<单元格>'`），`--confirm` 拒绝（exit 2、不写）并指向 `--drop-record`：在错误记录仍是「记录真相」时写其余记录，会让台账看似已核实。 |
| `--fix-tables` | 补 `\|---\|`（修 E122），列数按表头补齐或报 E108 |
| `--guide` | 刷新 `## 怎么用`，规范化已有的合法状态声明并保留词表顺序。缺少标记或声明无效时拒绝写入 |
| `--statuses --add NAME --class open\|closed` | 在已有合法声明中登记状态。先执行 `--dry-run`，核对后运行输出的 `next:` 命令 |
| `--move-progress` / `--drop-progress` | 仅与显式 `--prefer body` 配用：保留旧摘要为正文进展 / 明确丢弃旧摘要 |
| `--dry-run` | 输出 diff；须能验证「只改了 N 行」 |

`--fix-hashes` 只处理能证明是普通正文文本的位置。一个 W202 命中若在表格、链接目标、raw HTML 属性、不完整的 inline-code 行、受管理标题或归档区，修复命令会保留原字节并在 stderr 说明位置；摘要/标题应通过 `rename` 或人工编辑处理。给正文加反引号可能增加文件体积，检查 W201 与 size 指标确认影响。

`check` 与关单拒绝从同一正文修复判断生成 W264 建议。列表可无损并入且不会丢掉其它判据边界时，预演 `sync FILE --merge-nearby --ids ID --dry-run`；能无损改名的解释性散文给带空闲标签和必要 `--occurrence` 的 `body --relabel` 预演。只有作者能确认那段文字是否是解释。命名文件的路径按 POSIX shell 引用，`check -` 用 `FILE` 占位。显式 `--ids` 绑定完整 S-I，要求唯一开放行及其正文；任一选中项不安全则整批拒绝。无 `--ids` 保留批量跳过语义。

`sync` 不移行、不改状态；只有 `--merge-nearby` 会删除被折入 `验收判据` 的补充判据块（文本已并入 canonical，或指针/重复块）。这条边界让 agent 敢无人值守跑 `sync --dry-run`。`--titles` 跳过的多号行（摘要与某个正文标题不一致）在 stderr 逐条列出，提示先拆行。

**选择护栏**：`--prefer` 只能配 `--titles`。变更摘要时必须显式选一侧；`--prefer body` 还必须配 `--move-progress` 或 `--drop-progress`，保证摘要文本得到保留或由用户明确舍弃。命中 W260 时同样要求 move/drop，`--prefer table` 命中 W260 则拒绝，因为它会把进展写入正文标题。每项变更在 stderr 输出 `updated #N summary/body title: "旧值" → "新值"`，dry-run 与真实运行一致。无事可做的 `--titles --dry-run` 仍输出 `(no changes)` 并在 stderr 给 `snapshot`。

写命令找不到编号时 exit 1，提示写在 stderr（不混进 `--dry-run` 的 stdout diff）；读命令 `show` 仍在 stdout 打 `(no such issue: N)`；`show --body-only` 时 stdout 为空，提示在 stderr。`show --json` 按 id 未命中（exit 1）或 id 不合法（exit 2）时，stdout 是失败信封 `{ok:false, code, command:"show", id, error, snapshot}`（与 `--label` 未命中、写动词失败同形；`error` 是完整的 stderr 文本，含 cited/结构提示），stderr 仍是人读文本（第三十九轮 #243）。

---

### 7.7a `sync --archive-lost`（第四十一轮 B3/E3）

台账指向的 `<stem>.archive.md` 永久丢失时的显式出口。前提：归档文件**不存在**（存在、读不了、归属头不对、名字有歧义 → exit 3，沿用 W278 文案）；同目录有含全部帧的 `*.archive.md`（#258 副本检测）→ exit 2，让用户复制/改名而不是宣告丢失；台账里没有任何指向它的指针/marker → `(no changes)`。有指针时必须先 `--dry-run` 再 `--if-unchanged S`（裸命令 exit 2）。动作：把每个指针换成一行可见的**丢失记录**（不是 marker），其余字节不动：`> 外移内容已丢失：kind=<kind> key=<key> sha256=<16 位>（<归档名> 缺失，<YYYY-MM-DD> 由 issuemd sync --archive-lost 记录）`。

逐种类：附录的 body / criteria 指针（已关闭 id）→ 原位一行记录，该 id 单元格的 `（全文已外移）` 改为 `（全文已丢失）`；开放正文里的 evidence 指针块、任意标题下的 section 指针块（`**外移记录[ k]**` 标签 + marker）→ 原位一行记录；附录 close-note 指针块 → 每个 marker 一行记录、去掉标签行。**不改**（`left:`，W278 照报）：kept-body 载荷里的 marker（裁定 J1：归档缺失时 prune 两种形式都会拒绝，只能 reopen；`left: inside kept body #ID (reopen it first: issuemd reopen FILE ID, rerun --archive-lost, then close ID --keep-body again if you still want it kept)`，FILE 为实际路径；剩下的全在 kept body 时 `(no changes)` 末行给 `next: issuemd reopen FILE ID`）、错位/游离 marker、缺标签行的 marker、重复指针、开放 id 或未知 id 上的 body/criteria 指针、与 kept body 并存的 body 指针；围栏/注释里的 marker 形文本不是 marker，不动。改写后 `check` 不再报该归档名的 W278（`left` 的除外），不引入新码，再跑一次为 `(no changes)`；下一次需要归档的写入按现有规则新建 `<stem>.archive.md`。

输出：预演 stdout 为 diff；stderr 以 `preview: sync --archive-lost: N pointer(s) into <name> recorded as lost` 开头，每条一行 `#<id> <kind> <key> sha256=<16 位> → recorded as lost`（section 无 `#id`），每个不改的一行 `left: <原因>: L<n> …`，再一行 `note: irreversible — if <name> is found later, put it back with git instead of reusing it; its frames would be orphans (W279)`，最后 `snapshot:` 与 `next:`；真写回执带同样的逐条行与 note。`--json` 额外带 `lost: [{id?, kind, key, sha256, line}]` 与 `left: [{id?, kind, key, sha256, line, reason}]`（`line` 为改写前的行号）。**不可逆**：找回旧归档后不要再放回原名，用 git 恢复改写前的台账；否则旧帧全成 W279 孤儿。

丢失记录行由 `src/ledger.ts` 的一个正则识别：close-note 的 key 仍算已用（`close --note` 取 `max+1` 时计入，不复用；`supersedes` 与 W283 也计入）；附录里的记录行算受管行（不算 W284 游离文本，也不算附录前言）；它的 sha 与 section key 不报 W202；`show` 在 stderr 原样列出该 id 的附录记录行（`note: L<n> > 外移内容已丢失：…`）；`show --json` / `list --json --with-body` 对 `（全文已丢失）` 单元格带 `criteriaLost: true` 且 `criteriaItems: []`（不把摘要切成判据）。reopen 见 §7.5。

**判据不变（终审 C1）**：丢失记录行像 `**外移记录**` 标签行一样结束它上方的标签块（`ledger-edit.ts` 的 `endsLabelBlock`：标签行或丢失记录行；所有块边界判定都经过它），所以紧跟 `**验收判据**` 的 evidence 指针块换成记录行后不会变成判据条目。兜底：写入前对每个开放 id 比较改写前后的 `criteriaItems`、判据边界提示（W268 的来源），以及 check 对该 id 报的判据类诊断 W206/W261/W264/W268/W281/W285（码 + 文案，行号屏蔽；例如 `**外移记录**` 下续编号的 `3. 丙` 的 W281 不得悄悄消失），任一不同 → exit 3，消息点名这些 id，`nothing written`。

归档缺失的 W278 文案、`check --json.compaction.blocked` 与写入拒绝都在末尾给出这个出口：`if it cannot be found, record the loss with issuemd sync FILE --archive-lost --dry-run`。丢失记录行不是指针，不报 W278。当剩下的指针全是 kept-body 载荷里的 marker 时，这一句换成 reopen 建议：`if it cannot be found, the pointers left are inside kept body #ID: reopen it first (issuemd reopen FILE ID), then follow check again; close ID --keep-body later if you still want it kept`。`expunge`（裁定 J2）把该 id 的丢失记录行（body、criteria、close-note）与其他附属物一起搬进 `## Attachments of #ID`。

### 7.7b `sync --blank-lines`（第四十二轮 A4/#271）

`## 附录` 内连续 ≥ 2 个空行（`trim() === ""`，纯空白行也算），只有整段两侧的非空行都是普通正文，或正好连接两个已经验证的内联关闭复核帧时，才收成 1 个。普通正文边界缺失、缩进（空格或 tab）、或以 `-`、`*`、`+`、`>`、`|`、`#` 开头就保留整段；触及受管帧或字面块内部的空行也不动。帧间接缝的例外只用 ledger-only 清单，排除其中的 W273 和同 key 丢失记录。**不新增空行**，原本 0 空行处保持 0。必须 `--dry-run` 预演、再 `--if-unchanged S`（或 `--if-unchanged S-I`）应用；预演 stderr 逐段列 `L<a>–L<b>: <n> → 1`，末行 `next:`；无可收时 `(no changes)`。W286（advisory）与这个动词用同一阈值与同一排除判定（`src/blank-lines.ts` 的 `appendixBlankRuns`），`check --json.size.blankRunLines` 是这些 run 的空行总数。写入侧同口径的不变量：插入受管块时相邻已是空行就不再多加一个，删除受管块后把编辑点上下空行合并为 1 个（`insertBlock` / `collapseDeletionBlanks`）；`section --to-archive`/`--from-archive` 不参与（其守恒证明要求逐行还原）。

### 7.7c `sync --appendix-strays`（W284）

用 `issuemd sync FILE --appendix-strays --dry-run` 预演，对能证明安全的 W284 物理区间原位插入确定且不冲突的 H3 标题。一次预演、一份完整 S-I、一笔原子提交；原行字节和顺序不变，不外移正文。遇 H4–H6、受管内容或歧义区间不写该段；`appendixStrays.wrapped`／`skipped` 给范围及标题／原因，全跳过无 `nextCommand`。最终按普通 `section` 的实际范围和未修复 W284 的新行号复核，证据变化或令牌失效不写。`check` 不改文件；W284 仍非 advisory。

### 7.8 `prune`

```bash
issuemd prune FILE ID --dry-run                 # 预览要删除的字节，stderr 给出 snapshot
issuemd prune FILE ID --confirm --if-unchanged SNAPSHOT
```

只删除**一个**可验证的 v2/v3 keep-body 归档，或一个**可安全删除的 markerless legacy** 归档；保留已关闭表行、判据和其他附录内容。归档可以位于附录的任意位置（首块、中间块或末块），不要求按顺序删除；每次 `--confirm` 前应重新预演，因为上一次删除会改变 snapshot。要求目标为唯一的已关闭单号行；开放区间行、逗号行、不可读行同时占用该 id 时 exit 2。附录 H2 与 archive H3 必须是真实可见标题；v2 的固定 metadata/end markers 与 v3 计数行、frame/end 必须满足对应版本规则。存在重复 `## 附录`、重复同号归档、malformed envelope、end marker 后的非空尾注时拒绝。无版本的 legacy 归档需通过安全门禁：其载荷区不得含任何 `<!-- issuemd:kept-body:` 标记，候选区间不得与 `hiddenArchives`（被 fence/注释/raw HTML 遮住的后继归档）重叠，也不得含被遮挡的归档标题；不满足时拒绝（否则删除会吞掉后继归档的信封）。v1 不猜边界，也不做批量或按时间的清理。

真实删除必须使用预览得到的 snapshot；两个参数缺失、同时给 `--dry-run --confirm`、`--confirm` 无 snapshot、或 snapshot 单独出现都 exit 2，过期 snapshot exit 4。写入前重新检查：既有 error 的多重集合（code/id/message/expected/actual，忽略行号漂移）必须不变，其他归档的 id、payload 与 framing 必须逐字节不变（忽略删块后前一块尾部多出的分隔空行），否则 exit 3。预览与落盘共用同一候选字节。**删除区间**是归档标题到信封末尾（legacy 归档按已验证的载荷边界）；相邻的已有分隔空行收成一个，原本没有分隔空行就不补；因此连续 prune 不会在 `## 附录` 或 EOF 堆积空行（dogfood #162）。`terminate` 的 EOF 归一化对 prune 生效（`preserveTrailingBlanks` 只用于 `reopen` 的 `restoreAtEof`、`criteria` 编辑与 close 的 EOF 归档三处）。成功后 stderr 给出 `wrote … #ID archive pruned (snapshot S)`。

**`prune FILE ID --to-archive (--dry-run | --confirm --if-unchanged S)`（第三十六轮）**：不删除，而是把该 id 在 `## 附录` 里的 kept-body 归档（v2/v3，以及 prune 能证明边界的 legacy）迁成归档文件里的一帧，台账里的归档块换成一行指针，reopen 照旧能恢复。单个 id，门禁与普通 `prune` 相同。预演 stdout 依次给台账 diff 与归档文件 diff，stderr 给 `moved #ID kept body (Lx-Ly, K lines) to <name>` 与 `archive: <name> sha256 <前 16 位>`；真写回执为 `#ID kept body moved to <name>`，新建归档文件时另有 `note: created <name> — commit it together with the ledger`，`--json` 带与 close 相同的 `archive{…}`。归档文件尾部必须完整；相同帧已存在则复用。迁出会让正文里的散文引用不再保留编号时 exit 3 并点名编号（与 `section --drop` 一致）。已有的附录归档不会自动迁出。

对**只有指针、没有附录归档**的 id 跑普通 `prune` → exit 2：`#N's kept body is in <stem>.archive.md; frames there are never pruned (v1)`。v1 不定义删帧。

### 7.8a `expunge`（第四十轮，§3.1/§3.2/§11 B1/B2/S1/S5，dogfood #246）

```bash
issuemd expunge FILE ID [ID…] --to PATH --dry-run       # 预演：台账 diff + 目标文件 diff
issuemd expunge FILE ID [ID…] --to PATH --if-unchanged S-I
```

把已关闭表里的单号行**逐字节**（行尾除外：目标文件只用 LF）移到一个纯 Markdown 文件 `PATH`，连同该 id 在台账里挂着的东西一起移走，并把这些号并入前言的 `<!-- issuemd:expunged: … -->` marker（§4.4；台账没有高水位 marker 时先补写一个，值为当前最大号，含 expunged）。expunged 号永不再分配；`show N` / `reopen N` / `new --id N` 的口径见 §4.4。已有去向时，`show N`、`reopen N`、`new --id N` 与再次 `expunge N` 的拒绝文案带 `(moved to PATH)`，`--json` 失败信封带 `expungedTo`。目标文件就是普通 Markdown。

**新导出使用分组 v2（#353）。** 在原有精确退休 marker 旁写入分组去向、逐 ID 摘要与必验证 ID 集。导出携带被选条目依赖的原始归档帧，包括归档正文间接依赖的证据，因而可脱离伴随归档阅读。`check` 以台账记录的摘要核对行和附件，分类只看坏在哪里：台账内的导出记录损坏是 E134（error，拦写入）；导出文件缺失、损坏或未检查是 W291（`integrity`，`--strict` 失败，普通 `check` 与写入照常）。同一文件同一原因只报一条，带 `file` 与 `ids`；内容按登记属主核对，核对通过而台账已改名时才给出 `--relocate` 命令。完成目标的持久性确认和读回后，最后检查依赖与台账字节再提交源台账。`expunge FILE ID [ID…] --relocate --to PATH --dry-run` 按原登记属主验真 v2 内容，发布到新的独立目标并只更新所选 ID 的去向，保留旧文件。具体格式和上限见[分组 v2 规格](superpowers/specs/2026-12-15-expunge-v2-routes.md)。

旧版 v1 兼容规则（第四十二轮，#280）：同一事务写入前言的 `<!-- issuemd:expunged-to: 3,5-7 path="closed.md" -->`。命令的相对 `--to` 从进程当前目录出发，父目录逐段解析链接与 `..`；记录以台账解析符号链接后的所在目录为基准，已有记录保持原解释。旧目标仍用 advisory W287 检查存在、可辨识的属主和有界表形状；多条记录指向同一路径时只报一条，带 `file` 与 `ids`。v1 无逐条内容证明。大批量回执仍按物理行数，裸号为 number，后缀号为 string。

- **随行移走的附件（owner 裁定）**：该 id 的附录 `kind=body` / `kind=criteria` 指针行；不在任何正文里的 evidence 指针（及其正上方只属于它的 `**外移记录**` 标签行）；附录里该 id 的 close-note 帧（标题到 end 标记）；该 id 的 close-note 指针块（`**外移记录**` 标签 + `kind=close-note` 标记）；该 id 的 criteria-items 记录；该 id 的 kept-body 归档（标题到 end 标记，边界须能被 `prune` 证明，否则 exit 3 并给出 prune 的理由）。移走后被删区段两侧的空行收拢为原来上方的那个分隔。`<stem>.archive.md` 里的帧**不动**，作为历史保留：`check` 的 W279 不报属主 id 在 expunged marker 里（且已没有表行）的 evidence/criteria/close-note 帧，W278 也因指针随行移走而无可报。
- **目标格式**：不存在时新建，首行 `# Expunged rows from <台账文件名>`、空行、台账已关闭表的表头行与分隔行（原样复制）、行；然后每个有附件的 id 一节：空行、`## Attachments of #ID`、空行，每段连续被删的行放进一个围栏块（反引号围栏，长度比该段里最长的反引号串多 1，至少 3），段与段之间一个空行；围栏内是台账原行，逐字节（行尾除外：目标文件只用 LF，CRLF 台账的行以 LF 写出）。只有空串行算分隔空行；只含空白的行是内容，随附件一起复制或留在台账里。已存在时：第一张表的表头两行必须与台账已关闭表逐字相同（否则 exit 3）；缺的行插到这张表最后一行之后，缺的附件节追加到文件末尾；原有字节不动。判断「已有」只看这张表自己的行，以及表后在行首、且不在任何围栏里的 `## Attachments of #ID` 节——引在别的附件围栏里的同样文字不算。同 id 已有内容不同的节 exit 3。必须是 LF、UTF-8、无 BOM（否则 exit 3）。
- **`--to` 校验**：等于台账本身（realpath 比较）、任何 `*.archive.md` 或带归档文件头的文件、能被识别为 issuemd 台账的文件（有 `## 索引`、`## 已关闭`、`## 正文`）、目录不存在 → exit 2。目录不可写 → exit 2（点名 `--to`）。符号链接或特殊文件、与台账不在同一设备、有其他硬链接 → exit 3（与归档文件同一套保护）。
- **逐号门禁**：已关闭后缀单号（如 `27b`）可直接迁出；开放行 exit 2；逗号行/区间行 exit 2，可处理的行点名 `split`，超过 1000 个成员的行须手工拆分并保留每个完整 ID；没有行且在 marker 里 exit 2 `already expunged`；没有行也不在 marker 里 exit 1 `no such issue`。exit 3：`## 正文` 下仍有该 id 的正文块；evidence 指针在别的 issue 正文里；kept-body 边界无法证明；附件区段与别的 id 的重叠；close-note 历史有损（W273，先修）；后缀号的归档指针不可验证；expunged 或 skipped marker 损坏或重复（E133）；删行与附件会让别的号失去保留（与 `section --drop` 同规则；被 expunge 的号本身由 marker 保留）。任一号被拒则整条命令不写。
- **悬空的`并入`（第四十二轮 §A2，#276）**：留下的关闭行里有 `并入 #N`（W210 的同一判定，只读状态为 `并入` 的行判据里第一个 `#N`，保留后缀），而 N 在本次删除前被任一表行覆盖、删除后不再被任一 open 或 closed 行覆盖（`spanCovers`，不枚举区间）时 exit 2、字节不变。文案逐条 `issuemd expunge: #91 is merged into #98; expunging #98 would leave it dangling (W210); add 91 to the ids, or keep 98`（来源单号按完整 ID 加进同一批；区间或多号行可先 `split`，最多 1000 个成员，超过上限时手工拆分并保留每个完整 ID），按受影响行数从多到少列（同数按目标号），超过 5 条只列前 5 条并加 `… and N more`。被删行自身指向剩余行的合并不受限；删除前就悬空（W210 已报）的关系不算本次造成，不拦。
- **守恒（白名单）**：写入闸门只放行被 expunge 的 id 的这些删除：`closeNotesPreserved` 带 expunged id 白名单（只有这些 id 的帧与指针可以消失，其余逐字节不变）；标记守卫只放行落在被删附件区段内的 evidence/section 标记；另证明其他 id 的 body/criteria/evidence/section 指针、criteria-items 记录、close-note 帧与指针、kept-body 归档的载荷与框架（`archivePayloadSnapshot` / `archiveFramingSnapshot` 排除 expunged id 集合）都不变，否则 exit 3。
- **附录取证（#301）**：只有可证明是 `body --move-evidence` 生成的完整锚点、标题与围栏，且从该号 kept body 或已校验的归档正文找到明确入链，才连同原行一起进附件。保留内容、其他归档帧或不明来源的同锚点引用会拒绝；证据有损、失联或归属不唯一也拒绝。不自动修复历史孤儿，不检索外部导出。
- **目标及归档受预演令牌约束**：`--if-unchanged S-I` 绑定台账、已解析的目标状态（不存在，或文件身份与字节摘要）与归档见证。目标或归档变动、只给裸 `S` 或使用尚未绑定归档的旧预演，均须重新预演（exit 4）；锁内发布目标前重验归档与目标。涉及后缀选择或混合退休记录时使用新版操作标识，旧令牌须重新预演。第一次退休后缀号之前，先升级所有写入端。恢复时，已有同号不同字节、重复行、异主生成标题或异样附件都拒绝，不追加平行副本。
- **写入顺序（§11 B1，与 §7.2a 同）**：锁外读与门禁 → 加锁 → 锁内重读台账字节，与预演快照不同 exit 4 → 目标文件：其字节必须仍是锁外读到的（否则 exit 4）；新建走 tmp → fsync → link（绝不覆盖中途出现的文件），已有文件走整文件原子替换（`O_NOFOLLOW` 读、按读到的 sha 守卫、rename）→ 回读逐字节比对（不同 exit 3，台账不动）→ 原子替换台账。
- **崩溃重跑**：目标文件里已有逐字节相同的行、已有逐字节相同的附件节就不再写（`appendedRows: 0`、`appendedAttachments: 0`，仍 fsync）；台账里删行与附件、补 marker。某号已在 marker 里但表里还有行（目标写完、台账未写时崩溃，或手改）时，重跑 `expunge` 同一 id（新预演）照常完成：marker 不变，目标不重复。`check` 对这种号报 W265（`#N is in the expunged marker but still has a row`，非 advisory）。窄情形（第四十轮修复波）：崩溃之后、重跑之前又有别的写入改了该 id 留在台账里的附件（例如又追加了一条关闭复核记录），重跑拟写的 `## Attachments of #ID` 节与目标里已有的同 id 节内容不同，按上一条规则 exit 3、什么都不写；此时用一个**新的 `--to` 文件**重跑（旧目标里那份是崩溃前的附件，作为历史保留），而不是手改旧目标。
- **输出**：预演 stdout 为台账 diff 加目标文件 diff（新建为 `--- /dev/null`）；stderr 以 `preview: expunge #3, #5: 2 row(s) → PATH (+N bytes, creates the file|appends)` 开头，随后逐行列出被移走的行与每个 id 的附件行数/块数、`snapshot:` 与 `next:`。真写回执 `wrote FILE expunged #3, #5 → PATH (destination recorded in issuemd:expunged-to) (snapshot S)`；新建时另有 `note: created PATH — commit it together with the ledger`。`--json` 额外带 `ids`、`expunged: [ids]`、`attachments: [{id, blocks, lines}]` 与 `target: { file, appendedRows, appendedAttachments, created }`。

## 8. 写入安全

| 要求 | 判据 | 对应 |
|---|---|---|
| BOM 保留且首个标题可见 | 带 BOM 台账的 TOC 必须列出 H1 | D1 |
| 层级只改真标题 | fence 内 `#` 行在 `promote/demote/mv` 后逐字节不变 | D2 |
| 重复选择器报错 | 匹配 >1 时 exit 2，列出所有 `L行号 标题`，不写文件 | D3 |
| 行尾保持 | CRLF 输入写后仍 `CRLF`，无混合行 | D4 |
| body 输入 | 只有 `--body-file PATH\|-`；`--body` 等内联写法 exit 2 并给出 `--body-file -` 示例（第三十六轮 #226） | D5 |
| 结构校验 | `promote` 若使某节与祖先同级则拒绝并提示 `mv` | D6 |
| 表感知 | 台账命令删正文时同步删行；通用 `rm` 在台账上拒绝 | D7 |
| 尾换行 | 原文件无尾换行时写后仍无 | 新增 |
| 模式位 | 写后权限不变 | 新增 |
| 并发保护 | 写前核对文件身份与时间，原子替换前再核对当前字节摘要；变化则 exit 4（E130，可重试）。不承诺拦住绕过锁且恰在最后核对与 rename 之间的外部写者 | 新增 |

lilmd 的 7 个缺陷实测见附录 A.1。它们的**根因是 `writeFileSync` 直接覆盖 + 正则扫全文**；issuemd 改为「先按 fence 感知切块，再行级拼接，最后原子写」。

**残锁清除（第三十六轮，dogfood #222）**：`issuemd unlock FILE (--dry-run | --confirm) [--json]` 只在以下各项**全部**成立时删除 `.<文件名>.issuemd-lock`：是普通文件；记录的 host 是本机；记录的 pid 不在运行；锁龄至少 60 秒；pid 命名空间（第三十九轮 §6：锁的 `pidns=` 与本进程相同，或双方都没有（「none」= 非 Linux，或读不到 `/proc`）；锁没记 `pidns` 而本进程有时也通过，细节注明「older issuemd」——由执行 `unlock` 的人担保；锁记的 `pidns` 与本进程不同则不通过，且 pid 存活状态记为无法检查）；删除前一刻锁文件字节未变。台账路径不存在 exit 1；任一项不成立 exit 3 并逐项列出未通过的检查（删除时先把锁改名移开，字节有变则用 link 放回，绝不删掉期间新建的锁）（`ok`/`FAIL` 行；`--json` 为 `checks: [{name, ok, detail}]` 与 `removed`）。只有 pid 的旧版锁不记录 host，无法排除共享盘上另一台机器的写者：不带 `--legacy` 时拒绝（exit 3），文案点名 `--legacy` 及其条件；显式 `unlock FILE --confirm --legacy`（预览 `--dry-run --legacy`）在「pid 不在本机运行、锁文件 mtime 至少 10 分钟、删除前一刻字节未变」时删除（第三十七轮 B3）。`--legacy` 用在记录了 host 的锁上 exit 2。

**写命令自动回收残锁（第三十八轮，#222，推翻第三十六轮 Q4）**：写命令等锁期间，若锁按 `unlock --confirm` 的**同一组检查**可证明失效（普通文件；记录了 pid、host、started；host 是本机；pid 不在运行；锁龄至少 60 秒；锁的 `pidns` 与本进程相同，或双方都读不到命名空间（非 Linux，或 /proc 不可读）；删除前一刻字节未变），就用与 `unlock` 相同的「改名移开、比对字节、删除或 link 放回」顺序回收，stderr 打印一行 `note: reclaimed a stale lock left by pid N on HOST (started …)`，然后照常以排他创建（`O_EXCL`）重新争锁——两个写者同时回收时只有一个能建成新锁，另一个继续正常等待，超时仍 exit 4。永不自动回收：另一台主机的锁、只有 pid 的旧版锁、不足 60 秒的锁、持有者仍在运行的锁、另一个 pid 命名空间的锁（超时提示点名 `pid namespace`，让人确认后手工删除）、没记 `pidns` 而本进程读得到命名空间的锁（第三十九轮前写的锁；超时提示说明原因并给出 `unlock` 命令）；这些情形与之前一样等待后 exit 4，提示走 `unlock`。并发保护：所有删锁者（`unlock --confirm` 与自动回收的写者）删锁期间都持有排他哨兵 `.<文件名>.issuemd-lock.reclaim`（`O_EXCL` 创建，只由持有者按字节比对后删除；哨兵超过 10 秒（按 mtime）且「持有者 pid 在本机、同一 pid 命名空间（与锁同一规则：`pidns` 相同或双方都没有）内已死」或「读不出 pid/host」（删锁者在创建与写入之间被杀，留下空的或乱码的哨兵）时，下一个删锁者按同样的改名-比对顺序清掉它；若移开后发现已不是检查过的字节、又无法 link 放回，移开的那份原样留下、不删除，因此不会有两个进程同时以为自己持有哨兵），因此不会有删锁者把别的写者刚拿到的新锁改名移走；哨兵被占时 `unlock` exit 4（`another process is removing this lock`），写者继续等待。来自另一台主机、另一个 pid 命名空间、没记 `pidns` 而本进程读得到命名空间（第三十九轮），或 pid 在本机仍在运行（可能是 pid 被复用）的哨兵永不自动清除：`unlock` 的 exit 4 与写者超时的 exit 4 都另起一行点名哨兵路径、持有者（读得出时给 pid/host）与年龄，并给出处置——可自动清除的提示「满 10 秒后重试」；主人无法从本机核实的（另一台主机、pid 仍在运行）提示确认没有写者或 unlock 在运行后手工删除该哨兵文件。每个写者在提交改名（台账，以及会写归档文件时的归档帧）之前再读一次自己的锁字节，锁已不在或被替换就 exit 4（`the write lost its lock …`），台账不变。回收过程中任何文件系统错误（如 Windows 上的 EPERM/EBUSY）都算「未回收」，回到等待/exit 4 的原路径。残余风险：旧版本的删锁者与手工 `rm` 不认哨兵（锁字节复核仍能拦下，只剩复核与改名之间的微秒窗口）；共享主机名但不共享 pid 命名空间的容器会把仍在运行的持有者看成已死——第三十九轮（§6）起锁记录 `pidns=`（Linux `readlink /proc/self/ns/pid`），自动回收只在同一命名空间内进行，回收哨兵同此规则，因此只剩双方都读不到命名空间（非 Linux，或读不到 `/proc`）时 60 秒锁龄门槛这一道保护。

**刚死的锁与锁龄（第四十一轮，A4/A7）**：同主机、pid 已不在运行、唯一不满足的检查是锁龄（且命名空间为 same/none）时，写超时（exit 4）的文案为 `issuemd reclaims it automatically once it is 60 s old — retry in about K s`，`unlock --confirm` exit 3 并说 `not removed: the lock is only M s old; retry in about K s (or let the next write reclaim it)`；两处都不再指向 `unlock` 或手删。其他失败组合文案不变。`started` 晚于本机时钟时改用 mtime 计龄并附 `(its start time is in the future; clock skew?)`；任何锁龄（含 mtime 计龄）下限为 0。manifest 路径（`--criteria-manifest`、`--from-manifest`）的文件或父目录从未存在时 exit 2，捕获过程中变化仍 exit 4。

**快照与计划的作用域（dogfood #213）**：预演的 `--if-unchanged S-I` 与 `--if-plan` 都绑定台账身份。读视图的裸 `--if-unchanged S` 只校验内容，可用于字节相同的副本。第四十轮（#259，§12 R1）起四个 `--if-plan` 动词一致：`close --note`（开放项与已关闭项补记两条分支）、`compact`、`close --criteria-manifest` 与 `body --from-manifest` 的 token 值都带同一个台账身份 `ledger: {real, parent}`（`ledgerIdentity`：台账的 realpath 与其所在目录的 `<dev>:<ino>`；跟随符号链接，所以符号链接与其目标、相对与绝对路径是同一台账，而另一目录或同目录另一文件名的逐字节副本是另一台账）。在副本上预演的 token 用到另一文件 exit 4、目标字节不变、不生成目标的 `*.archive.md`；不匹配的文案在原首行后追加 `(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on FILE)`（FILE 为命令行给出的路径，含空格等字符时按 shell 规则加引号；原首行里旧的 `re-run --dry-run and retry` 一类尾巴已删去，重跑的指示只出现一次）。第四十轮之前预演的 v1/v2 token 因 token 值加入身份而不再匹配（exit 4，重新预演即可）。`body --from-manifest` 仍拒绝符号链接台账（其安全读取不跟随链接）。

**v2 plan token（第三十九轮 §5.1/§12 第 7 条，#229/#230）**：预演打印 `plan: v2:YYYY-MM-DD:<64 hex>`，日期是预演当天；哈希覆盖日期与计划（`sha256(canonical({date, plan}))`），改动 token 里的日期即 exit 4。`--if-plan v2:…` 应用时，该 plan 动词**自己写出的帧**用 token 里的日期生成（`close --note` 的关闭复核帧标题——开放项与已关闭项补记两条分支、判据条目记录、归档帧 `date=`；`close --criteria-manifest` 与 `compact` 的归档帧），再与 token 比对哈希，不符照旧 exit 4；`body --from-manifest` 不写日期，token 只多带一个日期。v2 token 不设过期：快照绑定已防止过期内容，隔周重放写出的仍是审阅过的字节，这是有意的。`v1:<64 hex>` 仍接受，按今天的日期重算（只在预览当天有效）。用法校验：`--if-plan` 必须是 `v1:<64 hex>` 或 `v2:YYYY-MM-DD:<64 hex>` 且日期是真实日历日（`v2:2026-02-30:…` exit 2）。`--if-unchanged` 路径不受影响，日期一律是写入当天。

---

### 8.1 受审应用边界

`criteria`、`narrow`、正文整篇替换在携带读快照时拒绝未审阅的有变更写入（exit 4），仍允许无令牌直接写。`body`、`section`、`close` 的归档外移使用预演打印的完整 `S-I`，正文、小节和关闭判据外移还绑定归档见证，持锁重验；这三种动作升级前的完整票也需重预演。关闭复核记录按台账选择，保留精确归档帧复用。显式空 `--body-file` 是输入错误，不产生编号或写入；省略该参数仍可创建骨架，`new --allow-empty-body` 用于刻意创建空正文。`--dry-run --json.receipt` 描述待执行动作或无改动，不能当成写后回执。

### 逻辑轮与定向判据修复

`--keep-latest` 按逻辑轮保留。`compaction.skipped` 也会列出整组保护导致跳过的 issue。相邻的有戳写入只有在所有轮次头带相同轮号和标签日期时合并，受管内容和显式 `--keep` 保护整组。物理外移区间仍各自保留原位指针。`body --to-archive --keep-latest` 与 `compact --bodies` 的旧预演需要重做。详见 [归档工作流](../skills/issuemd/references/compaction.md)。

`sync FILE --criteria-labels --ids ID --dry-run` 只预演指定开放项的可机械修复标签，应用使用该预演的完整令牌。限定判据仍需审阅后显式改名。W261 会指出唯一可修或竞争来源的行号。详见 [单条判据修复](../skills/issuemd/references/writing.md#fix-a-criteria-label-on-one-issue)。

`criteria` 的局部编辑（#327）接受 `--add-item TEXT …`、`--set-item N --item-text TEXT`、`--remove-item N` 之一。`N` 为 `show --json.criteriaItems` 从 1 开始的位置，不是 Markdown 中写的列表号。单项编辑每次只改一个开放项的一个单行条目；`--add-item` 可重复，按参数顺序作为一个候选一次性验证与写入，原条目、标签、编号及无关字节不变；多项或组合复核新增在 JSON 中使用有序 `criteriaItemChanges`，单项仍使用 `criteriaItemChange: {index, before?, after?}`。局部编辑须先预演并用完整 `S-I` 应用；目标列表、相邻条目边界或列表号已无法证明（例如多行续项、围栏、竞争标签、编号超过上限）时整笔拒绝，不按猜测位置改写。删完保留判据标题。`narrow FILE ID` 可在 `--note` / `--note-file` 之外重复 `--add-item` 一次记录复核并追加判据，沿用开放项状态与复核块规则，预演使用完整 r1 令牌并绑定最终候选、日期、输入及操作；不接受裸快照、r2/r3/r4 或其他动词的受审令牌。组合新增仍须 `--dry-run`，失败零写；无复核的独立追加用 `criteria`，整块替换仍用 `--criteria` / `--criteria-file`。

## 9. 命令参考

> 见 ADR 0006：`issuemd` 只有一个入口、只做台账。lilmd 的读命令与通用写命令（`toc` / `ls` / `grep` / `set` / `rm` / `promote` / `mv` …）**已删除**，本表是唯一权威，须与 `issuemd --help` 一致。

```text
  issuemd check   FILE [--json] [--strict] [--verify-commits]
  issuemd list    FILE [--status S] [--priority P] [--open | --closed | --all] [--expand] [--json [--ids-only | [--relations] [--with-body [--fields LIST|all]]]]
  issuemd show    FILE ID [--body-only | --archived | [--json] [--label NAME [--occurrence N] [--archived]]]
  issuemd find    FILE PATTERN [--json] [--positions] [--include-expunged]  (a pattern with a leading dash goes after '--': issuemd find FILE -- '-x')
  issuemd counts  FILE [--json | --markdown]
  issuemd read    FILE <H2 heading> | FILE "TITLE"|"### TITLE" --archived [--occurrence N] | FILE --orphan-section KEY SHA256 [--json]
                or: issuemd read FILE --retired-section KEY SHA256 [--json]
  issuemd --version

  [write — atomic, keeps BOM/line endings/mode; --dry-run prints a diff]:
  issuemd limits  FILE [--body-bytes N] [--body-lines N] [--clear] [--dry-run | --if-unchanged S-I] [--json]
                or: issuemd limits FILE --id ID [--json]
  issuemd new     FILE --title T [--id N] [--status S] [--priority P] [--criteria TEXT | --criteria-file PATH|- | --body-file PATH|- [--allow-empty-body]] [--allow-duplicate-title] [--create] [--dry-run | --if-unchanged S-I] [--json]
                or: issuemd new FILE --from-manifest PATH [--create] (--dry-run | --if-plan TOKEN) [--json]
  issuemd close   FILE ID [--status S] [--criteria TEXT | --criteria-file PATH|- [--replace-archived-criteria] | --criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|-] [--supersedes KEY] [--dry-run [--archive-patch] | --if-unchanged S-I | --if-plan TOKEN] [--json]
                or: issuemd close FILE ID ID… [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|- | --notes-manifest PATH | --notes-dir DIR] (--dry-run | --if-unchanged S[-I]) [--json]
                or: issuemd close FILE ID --criteria-to-archive [--summary TEXT | --summary auto | --summary none] (--dry-run | --if-unchanged S-I) [--json]
                or: issuemd close FILE --criteria-manifest PATH (--dry-run | --if-plan TOKEN) [--json]
                or: issuemd close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S-I) [--json]
  issuemd reopen  FILE ID [--status S] [--allow-duplicate-title] [--skeleton] [--dry-run | --if-unchanged S-I] [--json]
  issuemd status  FILE ID [ID…] NEW_STATUS [--dry-run | --if-unchanged S-I] [--json]
  issuemd rename  FILE ID "NEW TITLE" [--allow-duplicate-title] [--dry-run | --if-unchanged S-I] [--json]
  issuemd body    FILE ID (--body-file PATH|- [--append [--before LABEL [--occurrence N]]] | --move-evidence LABEL [--occurrence N]) [--drop-criteria] [--allow-archived-drop] [--dry-run | --if-unchanged TOKEN] [--json]
                or: issuemd body FILE ID --drop-block LABEL [--occurrence N] (--dry-run | --if-unchanged S-I) [--json]
                or: issuemd body FILE ID --relabel "OLD" --to "NEW" [--occurrence K] (--dry-run | --if-unchanged S) [--json]
                or: issuemd body FILE [--append] --from-manifest PATH (--dry-run | --if-plan TOKEN) [--json]
                or: issuemd body FILE ID --to-archive (--keep-latest N [--keep LABEL …] | --block LABEL … [--occurrence N]) (--dry-run | --if-plan TOKEN | --if-unchanged S-I) [--json]
                or: issuemd body FILE --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-plan TOKEN | --if-unchanged S-I) [--json]
                or: issuemd body FILE ID --from-archive (--dry-run | --if-unchanged S) [--json]
  issuemd criteria FILE ID (--criteria TEXT | --criteria-file PATH|-) [--replace-archived-criteria] [--dry-run | --if-unchanged S-I] [--json]
                or: issuemd criteria FILE ID (--add-item TEXT … | --set-item N --item-text TEXT | --remove-item N) (--dry-run | --if-unchanged S-I) [--json]
  issuemd narrow  FILE ID (--criteria TEXT | --criteria-file PATH|-) [--status S] [--note TEXT | --note-file PATH|-] [--dry-run | --if-unchanged S-I] [--json]
                or: issuemd narrow FILE ID (--note TEXT | --note-file PATH|-) [--add-item TEXT …] [--status S] [--dry-run | --if-unchanged S-I] [--json]
                or: issuemd narrow FILE ID (--note TEXT | --note-file PATH|-) --status OPEN (--dry-run | --if-unchanged S-I) [--json]
  issuemd priority FILE ID [ID…] P0|P1|P2|P3|"" [--dry-run | --if-unchanged S-I] [--json]
  issuemd split   FILE ID [--dry-run | --if-unchanged S-I] [--json]
  issuemd prune   FILE ID [--to-archive] (--dry-run | --confirm --if-unchanged S-I) [--json]
  issuemd expunge FILE ID [ID…] [--relocate] --to PATH (--dry-run | --if-unchanged S-I) [--json] (records PATH relative to the resolved ledger)
  issuemd sync    FILE [--guide | --fix-tables | --titles [--prefer body|table] [--move-progress | --drop-progress] | --criteria-labels [--force] [--ids ID…] | --merge-nearby [--ids LIST (--dry-run | --if-unchanged S-I)] | --criteria-items [--drop-record ID | --accept-flat ID] [--confirm] | --fix-hashes [--require-complete] | --blank-lines (--dry-run | --if-unchanged S) | --archive-lost (--dry-run | --if-unchanged S) | --expunged [--ids ID[-ID][,ID…]] (--dry-run | --if-unchanged S-I) | --repair-export ID (--dry-run | --if-unchanged S-I)] [--json]
                or: issuemd sync FILE --statuses --add NAME --class open|closed (--dry-run | --if-unchanged S-I) [--json]
                or: issuemd sync FILE --skipped --ids LIST (--dry-run | --if-unchanged S-I) [--json]
                or: issuemd sync FILE --appendix-strays (--dry-run | --if-unchanged S-I) [--json]
  issuemd section FILE "TITLE"|"### TITLE" (--drop | --to-archive | --from-archive) [--occurrence N] (--dry-run | --if-unchanged SNAPSHOT) [--json]
                or: issuemd section FILE "### TITLE" --retire [--occurrence N] (--dry-run | --if-plan TOKEN) [--json]
                or: issuemd section FILE KEY SHA256 --restore-retired (--dry-run | --if-plan TOKEN) [--json]
  issuemd compact FILE [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest PATH] [--close-notes keep-latest=N] (--dry-run | --if-plan TOKEN) [--json]
                or: issuemd compact FILE --closed-records [--ids LIST] (--dry-run | --if-plan TOKEN) [--json]
  issuemd archive FILE --adopt SOURCE (--dry-run | --if-plan TOKEN) [--json]
  issuemd adopt   FILE [--status-class NAME=open|closed …] [--dry-run [--report PATH] | --if-unchanged S-I | --report PATH] [--json]
  issuemd relate  FILE ID --depends-on ID [--remove] [--dry-run | --if-unchanged S-I] [--json]
  issuemd unlock  FILE (--dry-run | --confirm) [--legacy] [--json]
```

`read FILE <H2 标题>` 精确匹配顶层标题，无选择器/正则；`read FILE "TITLE" --archived` 读该节已外移的内容。`--version` 打印包版本与运行中的构建目录。`adopt` 是一次性迁移，不进运行时；`unlock` 只删可证明的残锁，见 §8。上表逐行与 `issuemd --help` 的 Usage 一致（`src/round40-fixwave.test.ts` 守护）。

**显式依赖（#285/#379）**：`relate FILE FROM --depends-on TO` 存储单一有向 `FROM` 依赖 `TO` 关系，可预演后用完整 S-I 应用；`--remove` 移除这一条。工具的前言受管块是唯一来源，普通写入不能改写或丢失它，正文中的引用不构成边。登记以完整 ID 识别，拒绝环、自环和不明确端点；已退休端点有别于缺失，仍可从边读出。`list --json --relations` 同一快照增加 `relations` 和 `relationNodes`，不需 `--expand`；筛选只选行，端点 `selected` 说明是否入选。畸形或成环时出图视图拒绝，并用 E135 给行号。项目脚本 `scripts/dependency-graph.mjs` 消费该 JSON 生成 DOT；Graphviz 的 SVG 是可重建派生物，不写回台账。

关闭时用 `--note TEXT` 或 `--note-file PATH|-` 保存独立的附录复核记录（开放项须同时给 `--status`，第四十轮 #265）；备注不代替判据，可与 `--keep-body` 配合。预演输出记录键、摘要和 `plan: v2:<预览日期>:…`，使用相同备注与选项及 `--if-plan TOKEN` 应用，快照、日期或候选变化时 exit 4。直接关闭未绑定计划时，如果回执丢失，查看 `show --json` 可见历史，但不能证明同日同文的哪条记录属于本次请求。

退出码：0 成功 / 1 没有这条 issue 或结果为空 / 2 用法或 I/O 错误 / **3 check 发现 error** / **4 文件在读取后被改动（E130），或 `--if-unchanged S-I` 的文件身份、输入与预演不符（E132），重读/重新预演后重试**。`issuemd FILE` 不是命令简写，exit 2。写命令算出的内容与原文逐字节相同时不落盘，stdout 打 `(no changes)`（与 `--dry-run` 同一措辞）、exit 0——重试的调用方能区分「已经改过」与「刚才改成功」；真正有改动时 stdout 仍为空（`new` 只有编号一行）（dogfood #66）。`adopt` 无改动时同样先打一行 `(no changes)`，再打迁移报告，与该命令的 `--dry-run` 一致（第十四轮）。

每个命令只接受自己的选项（见 `issuemd <command> --help`）；给了别的命令的选项（`list --title`、`new --json`、`check --closed`）一律 exit 2，不静默忽略。未知命令即使带 `--help` 也保持 exit 2，不把全局帮助误报为探测成功。`list --status` / `--priority` 的值既不在词表也不在台账中时 exit 2；实际出现在台账中的未声明状态仍可过滤，但 stderr 提示 W220。关闭类状态单独（或全为关闭类）给出时自动读已关闭表（第四十轮 #263）；开放与关闭类状态混给而无 `--all` 为 exit 2 并提示 `--all`；开放类状态配 `--closed` 为 exit 2。`list --all` 一次解析列出两表（先开放后已关闭，文本两段之间空一行，开放段前一行 `## 索引`、已关闭段前一行 `## 已关闭`（台账里的真实小节名；某张表为空则该段连同表头都不打印；第四十一轮 G6）；`--json` 为 `table: "all"`，`issues[]` 每项带 `table`，`rowCount`/`issueCount` 为两表之和，唯一 `snapshot`），与 `--closed` 同给为 exit 2。`--json` 下 `list` 以 exit ≥ 2 失败时 stdout 为错误信封 `{ok:false, code, command:"list", error}`，exit 1（无匹配）保持原信封。优先级只在另一张表中出现时也会提示切表。

读命令遇到不可读的表行时在 stderr 说明结果不完整，`list --json` 附 `unreadableRows`；外来表保留的编号不属于不可读行。`list --json`（开放与 `--closed` 都）附 `citedRows: [{ line, reason, ids }]`（没有时省略），agent 不必跑 `check` 也知道哪些编号不会被分配（第十二轮；W225 表引用的编号若同时是已登记的 issue 也照列）。`check --json` 与 `counts --json` 也在有引用时附同一 `citedRows`。`show` 查到的编号若还出现在某条不可读行（如 E124 的旧表）里，照常输出并在 stderr 点名那一行；`list --json` 每项带 `ids` 与 `count`，顶层带 `rowCount` / `issueCount`（`issueCount` 与 `counts` 一致）。

**读视图与 `check` 的一致性（第十三轮，dogfood #63；第十八轮）**：`check` 有 error 时，`list` / `counts` / `show` 的退出码仍是 0/1（读一份坏台账去修它是正当用法），但会在 stderr 写一行 `note: 'issuemd check' reports N error(s) (first: CODE L… )`。三者的 `--json` 始终附 `diagnostics: { errors: [...], warnings: [...] }`，数组可为空并始终存在；诊断与同快照的 `check --json` 按 `code` / `line` / `id` 对齐，包含 E106 的 `expected` / `actual`。`N` 是 `check` 报告的全部 error 数（包括不可读行）；错误全部落在不可读行上时也照常出现，只是与 `unreadableNote` 的逐行说明并列（第十四轮）。**读视图逐字节一致**指同一快照下 `issues`、计数与行号字段不变；`snapshot` 与 `size` 会因前言元数据（如高水位标记）变化而不同，不属于该口径。

**纯正文（dogfood #97；JSON 回灌 #108；归档读取 #127；读视图归一化 #144）**：`show FILE ID --body-only` 输出该 issue 标题以下的正文，去除首尾分隔空行，保留内容空白与行尾约定，并**恒以一个账单 EOL 结尾**（即使正文位于文件末尾且原文件无尾换行）；未编辑时可回灌 `body FILE ID --body-file -` 并保持字节不变。`show --json` 的 `body.content` 与 `--body-only` 同一归一化口径（去首尾空行，JSON 使用 LF），但**无尾换行**：`body.content + EOL == --body-only`（同 EOL 下）。`body.text` 保留旧的含标题视图以兼容既有消费者。`list --json --with-body` 也附 `body.content`，可批量读取后直接回灌。对只有一个可识别 keep-body 归档的已关闭项，同一命令输出**归一化后的归档正文**（与开放态 `--body-only` 逐字节相同）；`show --json` 的 `body` 加 `archived: true`、`lineCount`，其 `content` 为归一化读视图，`text` 保留**原始 payload**（含框架前后空行，`reopen` 依赖这份快照逐字节还原，两字段可能不同）。v3 的 N 条 payload 行记录逐行保留（包括空行和 marker-shaped 行），frame 与 metadata 不计入。legacy 归档不猜测 provenance note 边界，`text` 展示标题后至可见 end marker / H3 边界的全部文字，`content` 为其归一化视图。`list --closed --json --with-body` 同样附唯一归档的归一化 `content` 与原始 `text`。无归档的已关闭项、缺正文或借用兄弟项的正文仍 exit 1，stdout 为空。`--body-only` 与 `--json`、`--label` 互斥。

**归档文件里的正文（第三十七轮 A1）**：默认 close 把正文备份进 `<stem>.archive.md`（§7.2a）后，`show`、`show --body-only`、`show --label`（含 `--archived`）与 `list --json --with-body` 都按附录指针读取那一帧，校验方式与 reopen 相同（唯一指针、kind/key/sha 前缀唯一匹配、载荷 sha256 与帧头一致）。`--body-only` 输出与同一正文以 `--keep-body` 保留时逐字节相同；文本 `show` 打印正文，stderr 加 `note: #N body read from <stem>.archive.md (frame L<a>, sha256 <前 16 位>)`；JSON 的 `body` 带 `source: "archive-file"`、`archiveFile`、`sha256` 与归档文件坐标 `frameLine`（帧标题行）、`payloadLine`/`payloadEnd`（载荷首末行），**不带** `body.line`/`body.end`——那两个字段只表示台账行号，混用会让消费者按归档文件行号切台账（kept-body 的 JSON 不变）。归档文件缺失、不可读、归属不符或帧缺失/被手改时不再说「无保留正文」：stderr 给 `warning: #N's body was backed up to '<name>' (pointer L<p>) but cannot be read: <原因>; see W277/W278 in: issuemd check FILE`，JSON 给 `bodyUnavailable: { source, id, archiveFile, pointerLine, problem }` 且无 `body`，文本 `show` 仍 exit 0，`--body-only` exit 1（与缺正文同码）。`list --with-body` 每次调用最多读一次归档文件。stdin（`-`）没有目录、读不到归档文件：指针仍报 `bodyUnavailable`，stderr 提示改传台账路径（不会指向 `issuemd check -`），文本 `show` 写「台账从 stdin 读取，无法定位它」。

**正文归属（dogfood #69）**：`show` 先找本号自己的 `### Issue N:` 块；找不到时沿用「同一行只在首号写一段正文」的历史写法，借同一行其他号的正文——逗号行任一 id、区间行任一被覆盖的 id（`5–7` 的正文挂在 `6` 也算）——但某个 id 自己有独立行时（重复编号，E103）不借它的正文，`show` 与 `list --with-body` 同口径（第十四轮复审）；`--json` 的 `body` 带 `id`（正文真正属于哪个号）与 `inherited: true`，`criteria` 另带 `criteriaFrom`，文本模式在 stderr 写 `note: the body shown belongs to #N`、stdout 写明「正文属于 #N」。`check` 仍对没有自己正文的号报 E102。

**已关闭项的默认文本（#452）**：归档正文是本号自己的、判据确实与显示的表格值相同时，只显示正文里的那份。不同判据、借来的正文、外移或丢失占位符仍保留表格信息。`--body-only`、`--archived`、JSON 和写入口径不变。

**已关闭项的 `--label`（dogfood #157）**：已关闭行有两个判据视图——表格 `判据` 列（权威，等于 `show --json .criteria`）与附录里的关闭时正文快照。`show FILE ID --label 验收判据` 默认输出**表格判据**（与 `show --json .criteria`、`判据:` 行一致，去掉标签行后逐字节相等）；`--archived` 改为读归档正文并在 stderr 标注来源。其他标签（如 `--label 现象`）仍读归档，但 stderr 提示「归档快照，表格判据才权威」。开放项 `--label` 行为不变。`--archived` 只能配 `--label`，不能与 `--body-only` 同用。`--label` 接受 `**LABEL**` 与裸名两种写法（与 `--before` 同一规范化），未命中时标签列表逐行带 `**` 输出，可直接复制（dogfood #194/#192）；前缀或编辑距离 ≤ 2 的近似名另给 `did you mean **X**?`（与 `--before` 同一规则）。`--json` 下未命中、空标签或已关闭行无判据时 stdout 给错误信封 `{ok:false, code:1, command:"show", id, label, error, candidates?, suggestion?, line?, snapshot}`，人读文字仍在 stderr，exit 1（第三十七轮 #192；此前 stdout 为空）。标签在正文中出现多次时输出第一处，stderr 打印 `note: **X** occurs N times in #ID (Lx, Ly); showing the first (Lx)…` 并附改名往返命令，`--json` 增加 `labelOccurrences: [行号…]`（第三十六轮，dogfood #216）。`show` 文本视图把「关闭复核记录」排在判据之后、正文之前（dogfood #194）。`close --keep-body` 的回执点名归档标题的绝对行号 `… in 附录 at L<n>`（dogfood #194）。

**`list --json --with-body`（dogfood #67；lossless labels #125；criteria structure #120/#123）**：每项附 `labels` 的单行摘要及 `labelBlocks` 的原始 Markdown 行；含判据标签时，另附 `criteriaBlocks: [{ line, label, kind, lines }]`，保留每次 canonical 判据与首个 canonical 块之后的非空别名块。**新增可选 `criteriaItems: string[]`**：按 canonical 块的原始列表项切分，条目内保留分号；空行后的非缩进新段落也另起条目，缩进续行仍属当前条目；`criteria` 与 `criteriaBlocks` 不变。已关闭单元格的条目优先取 `close` 写入的关闭判据记录（§7.2），其次取与单元格逐字一致的唯一归档；两者都没有时才用兼容启发式（§7.2，第三十六轮收紧：以列表标记开头且每段延续同一列表才切分，code span 内的 `；` 不切），无法证明时 `criteriaItems` 为 `[criteria]` 并带 `criteriaJoined: true`（`criteriaJoined` 只表示「含 `；` 且无法证明条目边界」，不再等于「边界已丢失」，dogfood #173）。开放项没有判据时恒输出 `criteria: ""` 与 `criteriaItems: []`，与关闭项省略字段的旧口径区别开（dogfood #182）。`line` 是台账中的 1-based 绝对行号；`lines` 含标签行及其正文，仅去掉块尾空行；`kind` 为 `canonical` 或 `supplement`。空 canonical 块和重复 canonical 块保留，历史标签 `关闭时判据` 不算补充判据。开放项带 `body.content`（不含正文标题，可回灌 `body --body-file -`），`criteria` / `criteriaSource: "body"`；已关闭项的 `criteria` 带 `criteriaSource: "table"`，且唯一 keep-body 归档会附 `body.archived: true`、payload 与从同一 payload 计算的 `criteriaBlocks`。未展开的闭合区间行仅在其中有唯一可用归档时附带正文结构；多归档保持歧义并省略。正文来自同行兄弟号时附 `bodyFrom`。`show --json` 同样附 `labelBlocks`、`body.content`、`criteriaItems` 与 `criteriaBlocks`，`body.text` 保持原有含标题语义；`show --json --label` 另附 `paragraphLines`。原有扁平 `labels` / `paragraph` / `criteria` 保持兼容。`show --json` 与 `list --json --with-body` 另附 `preamble` / `preambleLines`：首个标签之前的正文（不含 `### Issue N:` 标题、去掉首尾空行、保留内部空行），为空时字段不出现（dogfood #180）；`paragraph`/`paragraphLines` 仍只在 `--label` 下出现。所有条目来自同一次解析，顶层 `snapshot` 一份，批量分析不必逐条 `show`。`--with-body` 必须配 `--json`（否则 exit 2）。

**`list --json --with-body` 的默认字段（第三十六轮，dogfood #223）**：默认每项只带行字段（`id`/`ids`/`count`/`status`/`priority`/`summary`）、`body.content` 及 `body.line`/`body.end`/`body.id`（唯一归档另带 `body.archived`/`body.lineCount`）、`criteria`、`criteriaItems`、`criteriaSource`（适用时带 `criteriaJoined`）。上文的 `labels`、`labelBlocks`、`criteriaBlocks`、`preamble`、`body.text` 改为按需：`--fields labels,labelBlocks,criteriaBlocks,preamble,bodyText`（任选子集，`bodyText` 对应 `body.text`）或 `--fields all`；`--fields` 只能配 `--json --with-body`，否则 exit 2。867 KB 台账上默认输出从 3.1 MB 降到 0.87 MB。`show --json` 不受影响。

**句子形标签（第三十七轮 B4，dogfood #155；owner 裁定 D2′：标签语法与 W268 边界规则不变；第三十九轮起见下段）**：`show --json`（以及带 `labels` 或 `labelBlocks` 字段的 `list --json --with-body`）新增 `sentenceLabels: string[]`，列出读起来是句子而非字段名的标签键；`labels`/`labelBlocks` 的形状不变。判定与 `criteriaLabelHint` 共用一处常量（`SENTENCE_LABEL_CHARS = 12` 与子句标点 `。！？.!?，,；;：:`）：以 `。！？.!?` 结尾，或（先去掉末尾的 ` N` 副本序号，第三十九轮 #252：`复核记录（2026-12-02） 2` 不是句子）去掉末尾一个 `（…）` 后长于 12 个字符或含子句标点。带日期括注的复核标签（`复核记录（2026-12-01 第三轮）`）因此仍是标签，整行粗体 `**第六十轮真实 team 任务实测（2026-12-01 14:40，HEAD …）**` 是句子。对句子形粗体用 `show --label` 照常生效（`body --to-archive --block` 也照常可指向它），stderr 另打 `note: **X** is a sentence, not a label (sentenceLabels); … still anchors on it`。

**第三十九轮 #155（设计 §12 第 1 条）**：未盖章的句子形粗体不再是读视图里**可寻址的标签**。`show --json` 与 `list --json --with-body` 的 `labels`/`labelBlocks` 不再以它为键：它的行（含粗体行本身）并入上一个**非判据**块——`labelBlocks[上一标签]` 延伸到句子块末尾（中间空行原样保留），`labels[上一标签]` 以 `；` 接上句子块的一行形式（粗体标记保留）；上一块是未输出的重复副本时随之不输出。**例外（controller 裁定）**：上一块是判据类块（`验收判据` 及别名）或它前面没有任何标签时，句子保留自己的键，与第三十八轮相同——判据键 `labels.验收判据`/`labelBlocks.验收判据` 因此始终等于判据解析读到的内容。`sentenceLabels` 照旧列出全部句子名（含仍为键的这些）。带轮次章的句子形标签是复核头（第三十八轮 §9 Q3），照常是键、不进 `sentenceLabels`，`--before` 可锚定，`show --label` 指向它时也不打上述句子 note。`body --append --before` 指向未盖章的句子 exit 2（见 `--before`）。共用层不变：判据仍在句子处终止（`criteria`/`criteriaItems`/`criteriaBlocks` 不含句子块），compaction 的停止、盖章选「首个非停止标签」、W206/W275、W280 块配对、`--drop-block`、manifest 都照旧把句子当块边界。

### 9.1 不要把这些命令加回来

`toc` / `read`（除台账版 H2 读取外）/ `ls` / `grep` / `code` / `links` / `set` / `append` / `insert` / `rm` / `promote` / `demote` / `mv` 以及选择器语法都不存在。要读普通 Markdown 的某一节，用 `issuemd read FILE <H2 标题>`；要编辑普通 Markdown，用编辑器或 lilmd。原因见 ADR 0006，不重复。

---

## 10. `adopt`：一次性转写

不做兼容层，旧台账由 agent 转写。`adopt` 只承担**机械且可验证**的部分，其余进待决清单。

```bash
issuemd adopt old.md --dry-run --report decisions.md
```

机械改动（会出现在 diff 里）：

1. 补全骨架节（`## 索引` / `## 已关闭` / `## 正文` / `## 附录`）。
2. 删掉索引中 `closed` 分类的行（信息已在已关闭表）。
3. 去掉所有标题末尾的 `（N）` 计数（与 E121 同一规则：`（2025）` 这类四位年份保留）。报告里这一条点名（最多列前 5 处，其余以 `…` 省略）`源 L…`，`### Issue N:` 标题另带 `#N` 与新旧标题（第十四轮）。
4. 给所有管道块补分隔行。
5. 把正文块内的 `####` 小标题降级为 `**加粗标签**`。正文块 = 从 `Issue` 标题（H1–H3；旧 cafe 用 `## Issue N:` 加 `### 期望` 子节）到下一个同级或更高级标题；外来小节里的 `####` 原样保留（第十二轮）。标题行首可有 0–3 个空格、`#` 后可以是制表符，与 CommonMark 和 check 的读法一致。开放项摘要与正文标题用同一规则去掉末尾计数，两边都带计数时不报 `open-title-conflict`。
6. 索引加 `状态` 列；已关闭表加 `状态` 列（由原 H3 分组名映射到词表）。
7. 把 `## 怎么用` 里的手写编辑协议替换为工具生成块（原文进 `-` 行）。

写入待决清单（**不自动决定**）：

| 待决项 | 判据 | 建议默认 |
|---|---|---|
| 摘要与正文标题冲突 | 逐条列出两边文本 | `--prefer=body` |
| 表摘要含进展词 | W260 判据 | 搬进正文，附 `> **进展（来自旧表）**：…` |
| 已关闭但仍有正文 | E111 判据（cafe 13 条） | 判据提升进表；正文搬 `## 附录` |
| 状态词不在词表 | I13 判据 | 列出现有词与最接近的映射 |
| 一格多号 | 解析出多个 id | 拆成多行 / 保留合并行 |
| 编号区间 | 解析出 `1–199` | 保留区间行 |
| 语义分组名 | H3 分组不属于任何状态 | 列出，供人决定丢弃或映射 |
| 附录性内容 | `复核记录`、证据转录 | 原样搬 `## 附录` |

`adopt` 的承诺只有一条：**不做你没批准的事**。它不保证语义正确，也不追求一步到位；输出必须能被 `check` 判为 0 error（附录内容除外）。

2026-11-24 dogfooding 后的补充（实现见 `src/adopt.ts`）：

- **已合规就不动**：输入 `check` 0 error 且无 W220 时，原样返回；没有任何 W225 表时报告「已是规范台账」，有 W225 表时报告写「结构合法（check 0 error）；另有 N 张表按 W225 原样保留、不迁移，无需转换」——不再让「无需转换」一句话盖住仍在文件里的非规范表（dogfood #57）。空 TEMPLATE 不再被判成「不是台账」；已有的空 `## 附录` 不删。规范骨架加一节旧表（`## 待处理`）的混合文件因 E124 不算合规，照常转换；规范表只有表头时视为重建，不当说明文字复制进附录。
- **内容守恒自检**：除了被转换成表行的行（及其表头/分隔行）、重建的规范标题、受控块和正文里的 `**状态**` 行，**每一行输入**都必须在输出里出现，否则拒绝写入（exit 3，列出源行号）。输入表格里的每个编号也必须出现在输出表格里。两项检查都通过时，报告的「机械改动」里会写一行 `守恒自检：issue N → N；表格行以外的 K 行原文都在输出里`。
- 表格小节（`## 待处理` 等）里的 `### Issue N:` 是正文块，不是叙述：开放项进 `## 正文`，已关闭项进归档，不再另外当作「小节说明」复制一份（dogfood #50）。
- 不在 `## 正文` 和表格小节里的 `### Issue N:` 正文块（H1 下面、外来小节里）同样是正文：搬进 `## 正文` 或归档，原处的逐字副本里去掉这几行，不留第二份。
- 第一个 H2 之前（H1 下面，或文件没有 H1）的正文块不算说明文字：adopt 采用的那份搬进 `## 正文`、归档，或作为孤立正文进附录，说明与前言的副本里去掉它；同号的另一份（`## 正文` 里那份优先）与区间标题留在原处，标题转义成文字。前言（H1 之前的文字）进附录时同样转义。
- adopt 只从台账表小节名（`待处理`、`总览`…）下读表行；其他小节里即使是 `| # | 摘要 |` 的表也原样保留，不迁移（与 W225 一致）。报告（含「已是规范台账」的早退）对每张 W225 表写一条 `cited-table`，说明它不迁移、编号已占用。被迁移的表里没有编号的行（`| 备注 | a | b |`）按原文移入附录并写 `kept-row`，不再当表头丢掉（第十一轮复审）。无表头的三列表默认按 `# | 摘要 | 判据` 读；**逐行**判断：第二格恰好是状态词的那一行（`| 7 | 未决 | 甲 |`）按 `# | 状态 | 摘要` 读（dogfood #56）。
- **外来小节搬进附录时**：标题里的 `（N）` 计数会被剥掉，报告必须点名改名（`标题去掉（N）计数后移入附录（L…「原名」→「新名」）`），不再写成「原样移入附录」；原级别是 H2 的小节另写「以原级别 H2 并入附录」，不悄悄改变结构，也不降级（降级会让里面的表脱离 W225 视野、编号不再保留）（dogfood #72）。
- **开放项摘要里的 `（N）` 计数**（dogfood #73）：表摘要与正文标题都带同一个计数 → 静默剥掉；只有一侧带计数 → 剥掉并出一条 `summary-count-stripped`（带 id 与新旧摘要，列在「按默认处理、请复核」）；两侧计数不同（`甲（3）` vs `甲（4）`）→ `open-title-conflict`，不当成「剥完就一样」。不带计数的真实漂移（`甲2025` vs `甲2026`）照旧冲突。
- 输入 `## 附录` 里已有的 `### Issue N:` 不当正文用：原地留在附录，标题改成 `### #N 摘要（附录里原有的正文）`，出 `orphan-body` 决定；N 是开放项时正文用 `## 正文` 里那份或补骨架，决定里提示用 `issuemd body` 换。
- `### Issue 3–5:` 这类不是单个编号的正文标题挂不到任何 issue：连同内容原样（标题转义）移入附录，出 `foreign-section` 决定；对应的开放行照常逐号补骨架。
- **H1 下的原有说明**留在原处；`## 怎么用` / `## 状态口径` 只重写 marker 之间的块，块外文字原样保留（出 `kept-section-text`）。
- **表格小节里非表行的内容**（分组说明 `> owner 裁决…`、叙述性 H3、映射不了的表）连同分组标题搬进附录（出 `section-prose`）。
- 带括注的规范标题（`## 正文（按编号）`、`## 已关闭（只留判据）`）按规范节处理，括注去掉并记入机械改动。
- **列映射**：表头有 `#` + `摘要/标题` 时按名映射；无 `判据` 时 `裁决/说明/理由/原因/结论/备注` 当判据；其余列以「列名：值」追加进判据。没有摘要列时按宽度 2–5 猜（只在台账表格小节内），宽度 ≥6 不猜、原样保留。
- **哪些表是 issue 表（第一次使用第二轮 §5）**：小节名像台账表（`isTableSection`：索引/总览/待处理/待办/已关闭/closed/open/issue(s)）的 H2 里的表一律读。**首次转换**（文件里还没有规范的 `## 索引` / `## 已关闭`）时，另外读表头同时有编号列和 `状态` 列的表，不论它在什么标题下（`## 问题列表`、`## Bugs`、直接在 H1 下或文件开头都行），`## 正文`/`## 附录`/`## 状态口径`/`## 怎么用` 下与 `### Issue N:` 正文里的除外；这些标题只在本次转换里按台账表处理，机械改动里点名「按表头识别为 issue 表：…」。判定在源文件上做一次（标题比较去掉（N）计数），adopt 的后续步骤都用这一个判定。已有规范索引/已关闭表的文件仍只按小节名读，与 check 的 E124/W225 一致。一行 issue 行都没读到时，报错点名有编号列却没被读的表及其标题与行号，并说明加 `状态` 列或移到 `## 索引` 这类标题下即可；表头有编号列和 `状态` 列、却没有可作摘要的列的表（`| # | 状态 |`）迁移不了（issue 必须有标题），没读到行时报错点名它并说明加 `摘要` 列，转换成功时也以 `titleless-table` 决定点名（第三轮 §4）；纯笔记文件仍指向 `new … --create`。英文列名（`Status`、`Title`）不在此列。
- **状态**：行内状态列 > 判据格开头的状态词（`决定不改：……` → 状态 `决定不改`，判据取冒号后）> 分组标题。都没有时开放表记 `未决`、已关闭表记 **`未分类`**（从不默认 `已修`），并出 `unknown-status`。没有字母的状态格（`-`、`—`、`?`）等于没写。
- **台账自己的状态词（第一次使用规格 §1，第二轮 §1–3）**：只从具名的状态列造新词（分组标题、无表头三列猜测、判据格开头只认已有词）。状态格先按已有词（含两套起始词表，任意大小写，取起始拼写）认：只差强调符（`**未决**`）或大小写（`open` → `Open`）是中性写法，什么都不丢、不写备注也不出决定；去掉开头勾号（`✅ 已修`）、结尾括注（`已修（v2）`）或理由（`延后：等 v2`）才认得出的算丢了信息，原格写成 `原状态：…` 并出 `unknown-status`「去掉格式后按…处理」。认不出、但像一个词（合法状态名、≤ 12 字、含字母、不含 `：:，,；;。/`、任意大小写都不是 `P0`–`P3`）的是候选新词，同词不同大小写取首次出现的拼写。`❌ 已修`、`已修？` 这类否定/存疑写法是独立的词。造不了词的格（句子、`已修 / 待验证`、`~~已修~~`、`P1`）按开放 `未决` / 已关闭 `未分类` 处理，原格以 `原状态：X` 写进输出并出 `unknown-status`。
- **决定行（第二轮 §2–3）**：每个 issue 的状态只由一行决定。有一份在已关闭类小节里的 issue，取第一份读得出词的已关闭副本，没有就取第一份读得出词的其他副本（cafe：索引有状态、已关闭表只有判据）；其他 issue 取第一份读得出词的行。只有决定行造词，且只有成为某个 issue 最终状态的词才加入输出的 `## 状态口径`（源词表行在前，新词按首次出现追加），每个词一条 `added-status`（锚在词表行）。新词分类依次取：`--status-class NAME=open|closed`（可重复，按最后一个 `=` 切分；名字不是本文件里的候选词、或同名给两种分类时 exit 2；是候选词但没决定任何 issue 时在机械改动里点名「未生效」）→ 起始词表里的分类 → 常见词表（`src/statuses.ts`，整词、任意大小写：`已完成`、`done`… 为 closed，`进行中`、`todo`… 为 open；只定分类，拼写保留台账自己的）→ 它决定的 issue 都有已关闭副本则 closed → 否则 open。最终状态：没有已关闭副本的 issue 取决定词，按其分类放表；有已关闭副本时，决定词为 closed 就取它；为 open 时，若这个开放词就写在已关闭副本里、且分类是已知的（词表、起始词、常见词或 `--status-class`），issue 移回索引并出决定（错开放看得见），否则保持关闭为 `未分类` 并出决定（按 open 造的词不重开已关闭的 issue）。每一份状态格读不成最终状态中性写法的行（落败副本、丢了信息的、造不了词的）都把原格写成 `原状态：…`。猜出来的分类（常见词或按表推断）附带改类提示，按模式给：预演时是「预览时加 `--status-class`」；已写入时是「把 `## 状态口径` 里这一行的分类改掉，再运行 `issuemd check FILE`，每条 E112 给出移动它的命令」（第三轮 §1）。`close` 允许消掉它所关闭 issue 自己的 E112（索引里的关闭状态，关闭就是修复）；`split` 允许本行的 E112 落到拆出的每一行（拆行不改状态）。`--status-class` 的名字不分大小写匹配，同名不同大小写给了不同分类时 exit 2；名字不是本文件里读到的新词时 exit 2，报错分开列出「会加入的词」和「其他读到的新词」（第三轮 §3）。
- **同号多行**（索引与已关闭表各一行，或同一张表里重复）按字段合并：状态见上「决定行」（`duplicate-row` 写「状态与优先级取索引」或「状态取已关闭表那一行，优先级取索引」，两份状态不同时加「两处状态矛盾（…），需人工确认」）；优先级取索引；摘要跟随最终所在的表（仍开放取索引的，已关闭取已关闭表的）；没被采用的摘要在 `duplicate-row` 里逐字列出（已关闭项的「索引 vs 已关闭表」那一对仍由 `closed-title-conflict` 列两边文本）。
- 开放行在旧表里带的判据追加到正文末尾的 `**原表格判据**`，附加列（`负责人` 等非判据列、超出表头的格）与 `原状态：…` 追加到 `**原表格列**`（第一次使用规格 §1；后者不是判据标签，W264 不把它当判据补充）。只有真的带判据或附加列时出 `extra-columns`。两者都**从不**进骨架的 `**验收判据**`——否则之后一个不带参数的 `close` 会把它当判据提升；已关闭行的判据格是「判据；附加列；原状态」。
- **开放的多号行 / 区间行**（`2, 3`、`7–9`）按 `check` 的 E102 规则逐号补正文：已有 `### Issue N:` 的挂上去，没有的补骨架（`missing-body` 列出编号）；标题统一用行摘要，原正文标题不同的写成正文开头的 `**原正文标题**` 并出 `open-title-conflict`。超过 1000 个号的开放区间不展开，出 `id-range`。
- 首格像编号却解析不出（`9–7`、超出安全整数的区间）的行仍按原文移入附录，但单独出 `id-range` 点名，说明其中的编号不会被保留；比表头多出来的格（多半是没转义的 `|`）接在判据后并出 `extra-columns`。
- 已关闭仍有正文的条目，归档格式与 `close --keep-body` 相同（`reopen` 可恢复）。
- 转换结果仍有 error 时，诊断给**源文件行号**（`source L…`）；决策的行号指向输出文件，定位不到时给 `源 L…`，不再出现 `L0`。
- `--report PATH` 只允许独占创建新文件；已有文件（包括旧报告）、符号链接与锁保留名均拒绝，重复导出请用新路径。`--dry-run` 时照样写报告，台账不动。
- 报告分三段（第十一轮起为英文，§3.6）：Mechanical changes / Kept as is / Defaults to review。

---

## 11. Skill 设计

目录：`skills/issuemd/`——`SKILL.md` 是核心（agent 每次整篇读入），`references/*.md` 是按任务点名的分册（第三十七轮，dogfood #224）。`references/navigation.md` 从动词或精确诊断码跳到规则原文，不另抄用法；`src/skill-navigation.test.ts` 校验命令注册表、源码诊断码字面量和锚点（第四十六轮，#296）。

触发：issue 台账 / 台账 / 状态总览 / 待处理 / 关一条 issue / 新增 issue / 核对台账 / `issuemd`。

骨架（沿用 lilmd 的节奏：探测 → loop → 写作规则 → 陷阱）：

1. **探测**：`command -v issuemd`。
2. **survey**：`issuemd list FILE`（`issuemd FILE` 不是命令简写，exit 2）。
3. **读一条**：`issuemd show FILE 65`（要单段用 `--label 验收判据`）。
4. **改状态的唯一姿势**：`new` / `close` / `status` / `rename` / `reopen`。**禁止**用 `set` 手改状态表。
5. **改完必跑** `issuemd check FILE`；exit 3 就是没拉齐。
6. **陷阱**（可 grep）：
   - 表格必须有 `|---|`（`E122`）。
   - 一格可写多个编号与区间；**计数按编号算，不按行算**。
   - 计数不要写进标题（`E121`）。
   - 正文块内不许有标题（`E110`），用 `**标签**`。
   - 已关闭项不能留正文（`E111`）。
   - 单元格里的 `|` 写 `\|`（`E108`/`W205`）。
   - 编号 `\d+[a-z]?`，不回收旧号（显式 `--id` 落在历史最大号以内时 `new` 打 `W211`）。
   - 正文只经 `--body-file PATH|-` 传入（没有 `--body`）；文件首尾空行会被剥掉。
   - 状态只在表里（`E107`）。
7. **交给 owner 的写法**：结论必须带 `file:line` + 可复制命令 + 原始输出；不写死 HEAD，给查法（`git log --oneline -3`）。

SKILL 的机械约束（第三十六轮，dogfood #207/#224；由 `src/round36-small.test.ts` 检查）：

- skill 目录里每一处 `except W201/W202/…/W275 (advisory)` 都必须与 `STRICT_EXEMPT_WARNINGS` 完全一致，且 `SKILL.md` 与 `references/check-codes.md` 各写一次；`check --help` 的 advisory 列表也由该集合生成。改 advisory 集合时保持这一行的格式。
- skill 目录里每行不超过 1,000 个字符：长段落写成一句主句加缩进子条目，一条约束一行。
- `SKILL.md` ≤ 8,000 B，开头说明加载方式（核心整篇读，分册按需打开）；`## Quick reference` 是「任务 → 命令 → 分册」表；`## Reference index` 链接 `references/` 下的每个文件且只链接存在的文件。
- 核心保留不可违反的规则：不手改表与正文、写后 `check`、`--dry-run` → `--if-unchanged S` / `--if-plan TOKEN`、归档文件与台账一起提交。
- skill 里反引号或代码块中的每个 `issuemd <命令>` 都必须出现在 `issuemd --help` 的命令列表里。
- 分册：`reading.md`（list/show/find/counts 与 JSON 字段）、`new-and-close.md`（第三十八轮，#224：新建 + 关闭的最短路径，≤ 2,000 B，与 `SKILL.md` 合计 ≤ 8 KB；Quick reference 的 New issue / Close 两行路由到它）、`writing.md`（new/body/criteria/narrow/close/reopen 及闸门）、`check-codes.md`（E/W 码、strict 与 advisory、sync）、`compaction.md`（精简流程与撤销、compact、body/section --to-archive、判据外移、归档文件、prune、section --drop、--move-evidence）、`concurrency.md`（快照、plan token、锁、unlock）、`format-and-adopt.md`（格式规则与 adopt）。npm 包的 `files` 含整个 `skills/issuemd`。

---

## 12. 实施计划

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0 脚手架** ✅ | 拷贝 lilmd `src/` + `bin/`，改包名为 `@blrbiran/issuemd`，MIT LICENSE，裁掉 vector/embed/banner/pretty | `npm test` 全绿；`issuemd FILE` 与 `lilmd FILE` 对同一输入逐字节相同 |
| **P1 修 7 缺陷** ✅ | D1–D7，每条先写 RED（直接取附录 A.1 探针），再实现原子写与行级拼接 | 13 个用例红→绿；真实 shell 下复验七个缺陷；模式位/E130 覆盖 |
| **P2 台账模型** ✅ | 管道块、多编号与区间、规范骨架和 `issuemd check FILE --json` | 合规样本 3 条开放、17 个关闭编号、0 个错误。坏例逐条报告 13 个 `E111`，带原文件行号 |
| **P3 台账写** ✅ | `new`/`close`/`status`/`rename`/`reopen`/`sync`/`counts`；原子写 + `--dry-run` | 每个命令的 diff 与预期行数逐字相符 |
| **P4 `adopt`** ✅ | 机械改动 + 待决清单 + `--report` | 对 cafe 形状的 mock 输出清单条目数与预期一致 |
| **P5 skill + 文档 + 清理** ✅ | SKILL.md、README、`--help`、TEMPLATE.md；删 `check-issues.mjs` 与 `verify-facts.mjs`；`SKILL.md` 打进 npm 包 | 无上下文 subagent 只读 SKILL.md 能完成三件事 |

依赖：P0 → P1 → P2 → {P3, P4} → P5。

---

## 13. 验收（mock fixtures）

不使用真实台账。`fixtures/` 下有四份合成文档，各自固定一组验收数据：

| 编号 | fixture | 用途 | 关键断言 |
|---|---|---|---|
| F1 | `fixtures/canonical-clean.md` | 规范格式 | `check` exit 0，开放 3 条，关闭 17 个编号，最大编号 20 |
| F2 | `fixtures/cafe-shaped.md` | 旧全量表布局 | `adopt` 列出 13 条仍有正文的已关闭项、2 条开放项标题冲突和 1 条携带进展的摘要 |
| F3 | `fixtures/orca-shaped.md` | 旧分组布局 | `adopt` 识别 11 个缺分隔行的管道块、12 个计数标题、1 处计数不符，保留无表头块的首行数据 |
| F4 | `fixtures/crlf-bom.md` | 编码边界 | 首个标题可读，写入后保留 BOM 和 CRLF，末尾仍无换行 |

`fixtures/*.expected.json` 记录人工核对过的结果。F1 用于 `check` 和 `counts`，F2/F3 用于 `adopt`，F4 用于字节保持测试。

---

## 14. 风险与开放问题

| # | 问题 | 现状 | 建议 |
|---|---|---|---|
| Q1 | 关闭即删正文后，`reopen` 只能从判据反推，原描述不可逆 | 已接受；`--keep-body` 的归档会被 `reopen` 恢复 | `--keep-body` 把正文搬 `## 附录`，信息可找回 |
| Q2 | `adopt --prefer` 在两边标题都「还行」时会丢信息 | 存在 | 默认 `--prefer=body`；`--dry-run` 必看 |
| Q3 | 单元格含换行/代码块 | 不支持 | `E108` 并提示拆行 |
| Q4 | >10k 行解析耗时 | 已测（2026-11-24）：10k issue / ~35k 行 ≈ 44ms 解析 + 79ms 完整 `check`；40k issue / 120k 行 ≈ 155ms + 270ms，无明显超线性 | `tests/scale.test.ts` 是上限守卫（2s/4s），不是微基准；解析器保持线性 |
| Q5 | 若团队需要第二套状态词 | v1 不支持 | 改工具或等 config |
| Q6 | 给旧台账补分隔行属于「改文档」 | 由 `adopt` 承担 | 默认 `--dry-run`；真应用需显式确认 |

---

## 15. 自查记录：被数据推翻的结论

| 曾以为 | 实测 | 教训 |
|---|---|---|
| `check-issues.mjs` 已丢失 | 在本仓库根目录，60 行、未入 git、只认 orca | 别信二手报告，先 `find` 两次 |
| 两份台账都「关闭即删正文」 | cafe 有 13 条孤儿正文；其协议明写「正文不动」 | 协议本身可能互相矛盾，先读协议再看数据 |
| cafe 的 27/28 是漂移 | 现在 15/15，且差异来自「短标签 vs 完整描述」 | 先分清列语义，再定不变量 |
| 已关闭表按编号升序 | cafe 按修复批次排序 | 升序只约束正文区，不约束已关闭表 |
| orca 的待处理只有 12 条 | 无分隔行的管道块没有表头，朴素实现把首行当表头 | 解析单位是管道块 |

---

## 附录 A：实测原始输出

> 环境：macOS，`node v22.23.4`，`npm 10.9.9`，`bun 1.3.14`，lilmd 0.5.0，pandoc。

### A.1 lilmd 7 个缺陷探针（已复现）

```bash
printf '\xef\xbb\xbf# T\n\n## A\n\na\n' > bom.md && lilmd bom.md
# bom.md  L1-5  1 heading
#   ## A  L3-5                     ← H1 消失（D1）

printf '# T\n\n## A\n\nbody\n\n```md\n## not a heading\n```\n\n## B\n\nb\n' > f.md
lilmd demote f.md "=A"; grep -n 'not a heading' f.md
# 8:### not a heading              ← fence 内被改写（D2）

printf '# T\n\n## Dup\n\none\n\n## Dup\n\ntwo\n' > d.md
lilmd set d.md "=Dup" --body 'X'
# 静默改第一个 Dup（D3）

printf '# T\r\n\r\n## A\r\n\r\nold\r\n' > crlf.md
lilmd set crlf.md "=A" --body 'new'; od -c crlf.md | head -2
# 0000000   # T \r \n \r \n # #    A \r \n  \n   n e w
#                                          ^^ 混入 LF（D4）

printf 'new-from-stdin\n' | lilmd set p.md "=A"
# lilmd set: --body <text> is required (or pipe content via stdin)   exit=2  ← 文案说谎（D5）

printf '# T\n\n## A\n\n#### deep\n\nx\n' > lv.md
lilmd promote lv.md "=A"
# # T
# # A                             ← 两个 H1（D6）

lilmd rm led.md "/Issue 1:/"
# 状态表 `| 1 | 未决 |` 仍在（D7）
```

### A.2 结构规模（当前文件）

| 文件 | 行数 | H2 | H3 | 管道块（合法 / 非表） | 索引 | 正文 | 已关闭 |
|---|---|---|---|---|---|---|---|
| cafe `issue-20261119.md` | 2701 | 5 | 36 | 44 / 0 | 76 行 | 28（13 条已关闭仍在） | 61 编号 |
| orca `issue-20261023.md` | 2108 | 5 | 42 | 17 / **11** | 16 行 | 16 | 273 编号 / 261 行 |

### A.3 orca 按编号计数（实测）

```text
未决 13 / 部分解决 3 / 已修 211（标题声明 212）
owner 裁决不跟踪 23 / 早期已关闭 5 / 决定不改 7（2 行）
延后 6 / 不是缺陷·产品裁决 7（3 行）/ 未分类 5（1 行）
范围外 3 / 撤回 3 / 并入 3
合计 289 个唯一编号；含（N）的标题 12 个
```

### A.4 cafe 漂移（实测）

```text
索引 76 行 = 已修 61 + 部分解决 7 + 未决 8
已关闭表 61 行 = 索引中已修集合（完全相等）
正文块 28 = 开放 15 + 孤儿 13（#56–60, #65–70, #75, #76）
开放项正文标题 vs 索引摘要：15/15 不同
已关闭项摘要 vs 索引摘要：60/61 不同
```

### A.5 渲染验证（pandoc GFM）

```bash
pandoc -f gfm orca/issue-20261023.md -t html | grep -c '<table'   # 17
pandoc -f gfm orca/issue-20261023.md -t html | grep -c '^<p>|'    # 11
pandoc -f gfm cafe/issue-20261119.md  -t html | grep -c '<table'  # 44
```

### A.6 正文风格差异（解释为什么骨架是 lint 而非硬约束）

| 台账 | H4 数量 | `**加粗标签**` | 判据位置 |
|---|---|---|---|
| cafe | 174 | 0 | 正文 `#### 验收判据`（28/28） |
| orca | 0 | 125 | 正文 7 / 表格判据列 9 |

canonical 只允许加粗标签（S6）；cafe 的 174 个 H4 由 `adopt` 降级。

### A.7 lilmd 代码规模（拷贝基线）

| 文件 | 行数 | 处置 |
|---|---|---|
| `src/cli.ts` | 1155 | 拆分为 `cli/` 下按命令分组 |
| `src/write.ts` | 231 | 重写（行级 + 原子） |
| `src/select.ts` | 179 | 保留，修分词器 |
| `src/scan.ts` | 173 | 保留，加 fence 状态输出 |
| `src/banner.ts` | 153 | 删除 |
| `src/vector.ts` | 135 | 删除 |
| `src/render.ts` | 115 | 保留 |
| `src/sections.ts` | 89 | 保留 |
| `src/pretty.ts` | 58 | 删除 |
| `src/embed.ts` | 52 | 删除 |

测试基线：7 个文件（cli 80 / render 16 / scan 17 / sections 12 / select 27 / write 27 / integration 8）。可平移，但 `write` 的 27 个断言需按新写入语义重写。

**裁掉的依赖**：`@huggingface/transformers`、`@libsql/client`、`terminal-image`、`chalk`、`marked`、`marked-terminal` → **零运行时依赖**。

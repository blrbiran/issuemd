# 附录有歧义时：读照常认，写只拦一处，原因只说一次（第十四轮）

日期：2026-12-20。对象：测试者台账 #435、#436，以及本轮分析时查出的同根缺陷 N2–N5。上一轮规格：`2026-12-20-hidden-duplicates-design.md`（§2.3 附录写入门，§2.4 解除遮挡的说法）；标题模型：`2026-12-19-heading-model-design.md`（模型 B）。

## 0. 问题

「附录有歧义」= 有两个以上结构附录（W266），或唯一的结构附录被注释/raw HTML 遮住（W262/W292）。修法已经统一：先解除遮挡，再 `adopt` 合并（第十三轮）。但在这种台账上：

- **#435**：`body --move-evidence` 被附录门拒绝时 exit 2，其它附录写入都是 3。
- **#436**：`close --notes-to-archive`、`compact --close-notes` 报 W273「close note history is damaged or ambiguous (Close note frame has no unambiguous appendix boundary); repair it first」，`compact --closed-records` 以 W273 为理由跳过。
- **N2（本轮查出）**：`check` 在 W266 之外把附录里每条完好的关闭备注帧报成 W273，W273 没有下一步；`show N` 说「close reviews incomplete; run check」。
- **N3（本轮查出）**：`close N --note`（台账已有该号的备注帧时）报 W273；`sync --fix-hashes`（不写附录）报「W273 … repair close note history first」。
- **N4（本轮查出，下一步有害）**：附录里有退休槽时，`check` 报 W278「retirement slot: section retirement marker needs one visible ## 附录; recover the matching ledger and archive」，伴档里那条帧随之成了 W279「… put a pointer back or restore the text by hand」。台账和伴档都没坏，照做会改坏台账。附录 H3 下的章节外移指针被报成 W278「sits under '## 附录' … move the marker back under that heading by hand」，可它就在自己的标题下；`read FILE '### T' --archived` 说「no visible '### T' inside ## 附录」，`section --retire` 说「no ordinary appendix H3 has that title」。
- **N5（本轮查出，修法有害）**：附录重复且有关闭备注时，`rename` 一个保留了正文的已关闭 issue（它会改附录里正文块的标题）被提交时的备注保护拒绝，提示「the history above is already damaged … a hand-written `### Close review #N` heading … rename it or remove it」——让人去改一条完好的帧。

## 1. 根因

| 事实 | 现在 | 后果 |
|---|---|---|
| 「这一块在附录里吗」 | 正文块（`archiveInventory().archives`）、正文/判据指针（`archivedPointers`）、备注指针、丢失记录在**每个**结构附录里都认；关闭备注帧（`close-notes.ts`）、退休槽（`section-claims.ts`）、附录 H3 作为章节（`sectionPositions` 的 `cuts`/`ordinary`、`sectionOwners`、`drop.ts` 的 managed 索引）只在**恰好一个**附录时才认，否则判损坏或当作不存在。 | N2、N4、N5、#436 的 W273；同一个附录里正文块被认、旁边的备注帧被判损坏。 |
| 「这次写入能不能动附录」 | 第十三轮的门只有「要找落点」的写入方各自去问；其余写入方（备注外移、`compact --closed-records`、`section --retire`、`sync --appendix-strays`、expunge、rename 改正文块标题……）没有问，靠上一行的「不认 → 判损坏」**顺带**挡住，挡的理由和下一步都是错的。退出码由每个调用方自己写。 | #435（写成 2）、#436、N5。 |
| 「这个结构标题被遮住了」 | W262/W292 已经点名（附带解除步骤）；关闭备注帧被遮住时 W273 又说一遍「hidden or has an unproven literal fence」，写入方再各自报「damaged」。 | N2 的遮住变体、#436 的遮住变体。 |

如果一开始就有这些需求：**识别**只问「在不在附录角色的小节里」，与附录有几个无关；**写入**是否碰了有歧义的附录由提交处一处判定；**原因**只在根上报一次。三节分别做到。

## 2. 设计

### 2.1 识别：附录角色下的托管块与章节，在每个结构附录里都认（规则 A）

「结构附录」= `archiveInventory(ledger).appendices`（模型 B：只有代码围栏能让它不是结构）。下列判定去掉「附录恰好一个」的条件，改成「在某个结构附录小节内」：

1. `close-notes.ts` `computeCloseNotes`：帧的附录取包含它的那个（`appendices.find(…)` 已经如此），删掉 `appendices.length !== 1`。「帧越过它所在附录的结尾」与 `uncertainAfter` 两个条件保留。
2. `section-claims.ts` `sectionPositions`：`cuts`、`ordinary` 中的 `appendices.length === 1 && appendix` 改为 `appendix`（附录 H3 在任一结构附录下都是附录章节）；`sectionClaimInventory` 的退休槽 `!appendix || positions.appendices.length !== 1` 改为 `!appendix`，消息「needs one visible ## 附录」随之只剩「不在附录下」一种情形，改为 `section retirement marker is not under ## 附录`。
3. `ledger.ts` `sectionOwners`：「在附录里」由「是唯一附录的那一行」改为「是某个结构附录的标题行」。
4. `drop.ts` 的 managed 索引：删掉 `appendices.length === 1` 的前提。

不变：遮挡（注释/raw HTML/围栏）的规则不变——被遮住的帧照旧不是帧；附录被遮住时下面的块照旧被遮住。同名 H3 出现在两个附录里时，按现有的「同名章节有歧义」规则处理（选择器要求唯一，与同一附录里两个同名 H3 相同）。

只用于**写入落点**的「恰好一个」判断不在此列，由 §2.2 统一：`appendixIntroEnd`（落点在介绍文字之后，调用方已过门）、`reclaimEmptyAutoAppendix`（写后回收空的自动附录，只回收唯一的那个）、`move-evidence.ts` 写后复核（写后的台账必有唯一附录）、`stray-appendix.ts` 的 W284（散落文字只在唯一附录里判，重复时 W266 优先）。`expunge-evidence.ts` 与 `appendix-strays.ts` 里把「附录不止一个」当拒绝/跳过理由的条件删掉：它们的写入由 §2.2 拦。

结果：可见重复的台账上，`check` 不再有 W273/W278/W279 的连带诊断（N2、N4；W250 的「cannot prune: <门的句子>」照旧，见 §5 次要 7）；`show` 显示复核记录；`read --archived`、`find` 照常；不碰附录的写入不再被挡（N3）；rename 不再被备注保护以「损坏」拒绝（N5；原地改正文块标题不算写附录，见 §2.2 第 3 步）。

### 2.2 写入：附录有歧义时，任何改动附录字节的写入都在提交处被同一句话拒绝（规则 C）

一条规则：**附录有歧义时，不改附录的字节**。先按提示解除遮挡、`adopt` 合并，再写。它与 W266 自己的措辞（「resolve the ambiguity before … writing archives」）和第十三轮的门一致，只是执行点从「每个写入方记得去问」改到「提交时统一检查」：

- `ledger.ts` 新增 `appendixWriteRefusal(source, candidate: readonly string[]): string | undefined`，与 `writableAppendix` 放在一起：
  1. `source` 的附录没有歧义（结构附录 ≤1 且 `hiddenAppendixHeadings(source)` 为空）→ `undefined`。两项都有缓存，正常台账零额外开销。
  2. 否则解析 `candidate`，`writableAppendix(source, planned)` 不拒绝（这次写入解除了歧义，例如移走的正文带走了遮挡块，第十三轮的规则）→ `undefined`。
  3. 否则比较两边「附录内容」：所有结构附录小节的全部行（含附录标题行与空行），按文档顺序。相同 → `undefined`（写入没碰附录，例如 N1 那样的默认 close）；行数相同、每一处不同的行在两边都是同一个号的正文块标题（`ARCHIVE_HEADING`）→ 也是 `undefined`：rename 原地改正文块标题，dogfood #23 起它要让所有附录里的副本同步，这不是往附录写东西；其余 → 返回 `writableAppendix(source, planned)` 的那句话。空行也算内容：它能结束 raw HTML 块、拆开一个帧（§5 次要 8）。
- 执行器 `commitPlan` 在 `unprovenMarkers` 处一起检查（同一行 `??`，守卫本身在 `write/marker-provenance.ts` 的 `appendixWriteGuard`），拒绝为 `issuemd VERB: <句子>\n`、exit 3，`VERB` 是 `argv[0]`。`adopt` 是唯一不带门禁的 planner（它就是修法），不经过这里。伴档帧、expunge 目标、退休依赖的写出都在这一检查之后（审阅已核实），拒绝时什么也没写。例外：`--if-plan` 的 apply 经 `wrapIfPlanFailure` 变为 exit 4 重新预演（只在预演与应用之间台账才变得有歧义时出现）；计划不变（`unchanged`）的写入不检查，照旧「no changes」；`body --from-manifest` 的 `ungatedPreview` 在此之前返回，它不碰附录。
- 写入方自己的门仍然存在，只负责**拿落点**：`requireWritableAppendix` 拿目标，拒绝抛 `AppendixRefusal`，由执行器的 `planRefusingAppendix` 转成 exit 3；按单条返回拒绝的写入方（close 的几处在批量 close 里逐条返回，`sync --criteria-items`）返回 `appendixRefusal(verb, problem)`。`appendixRefusal` 挪到叶子模块 `cli-result.ts`，`planRefusingAppendix` 与守卫都用它，于是「附录拒绝 = exit 3」只写在这一处，调用方无从选错（#435：`body --move-evidence` 改用 `requireWritableAppendix`，planner 用 `planRefusingAppendix("body --move-evidence", …)` 包住这一步，前缀不变）。只有 reopen 保留条件判断（附录被遮住总拒、仅可见重复时只在 #N 有归档或指针时拒，第十三轮 G3），它有自己的拒绝类型，码照旧 3。
- 结果：
  - #435：`body --move-evidence` 的附录拒绝 exit 3，句子不变；标签不存在等用法错误仍 2。
  - #436：备注外移在可见重复时识别正常、计划会改附录 → 提交处 W266 句子 exit 3；附录被遮住时见 §2.3。`compact --closed-records`：它把附录里的指针换成行里的记录，是找落点的写入：第一个要处理（迁移或跳过）的号先问 `requireWritableAppendix`，附录有歧义时整条命令以门的句子 exit 3（不再逐条以 W273 或「round trip cannot be proved」跳过；修法是一步 adopt，按条跳过只会让人以为别的记录处理完了）。没有可迁移的号时照旧「no changes」。
  - N5：rename 一个保留了正文的已关闭 issue，在附录有歧义时照常成功（所有附录里的正文块标题一起改，与 dogfood #23 的决定一致）。
  - `section --retire`/`--to-archive`（附录 H3）、`sync --appendix-strays`、expunge、`sync --criteria-items`/`--archive-lost`/`--expunged` 等在附录有歧义、且计划会改附录时一律同一句话 exit 3（原来分别是「找不到标题」「跳过 ambiguous-appendix」「generated anchor … does not match」等）。
  - `sync --fix-hashes` 会改附录正文里的 hash（审阅重要 2）：附录有歧义时，附录行按条跳过，理由就是门的句子；正文照常修，计划不碰附录，守卫放行。
  - reopen（审阅重要 3）：reopen 会顺手回收该号在附录里的判据记录与关闭备注帧。守卫之下，仅可见重复时，#N 在附录里有归档、指针、判据记录或备注帧都会被拒（第十三轮 G3 只列了前两种）。这就是「改到附录就拒」，接受这一收紧；G3 的条件判断留在 reopen 里（它决定先给哪句话），不再是唯一的门。

### 2.3 原因只说一次：被 W262/W292 点名的帧不再报 W273，写入方的 W273 拒绝共用一个说法（规则 B）

- `ledger.ts` 新增 `namedHiddenHeadings(ledger): Set<number>`：W262/W292 点名的结构标题行（raw HTML 块遮住的全部；注释遮住的，限于其开头行有 W262 的）。这是 `checkAppendix` 现在内联的那段计算，挪出来共用（按 `lines` 缓存）。
- `check`：关闭备注清单的问题行在 `namedHiddenHeadings` 里的，不报 W273（遮住的帧标题就是被 W262/W292 点名的那一行，解除步骤已在那里）。W283 对这些号照旧跳过（`damaged` 集合不变，问题仍在清单里）。
- 清单本身不变：问题仍在 `problems` 里，写入方照旧不会在看不见的帧上分配新键。
- `computeCloseNotes`：被遮住、但能按标记读出整帧的帧，报一个问题（在标题行）后整帧跳过；原来只跳过标记行，帧尾的 `<!-- issuemd:close-note:end -->` 又被当成一条无主的「Malformed」帧（审阅重要 1）。
- `namedHiddenHeadings` 取解析期的 W262（`ledger.warnings`）与 `renderHiddenStructure`，按 `lines` 缓存；`checkAppendix` 原来内联的同一段计算改用它（审阅重要 5）。
- `close-notes.ts` 新增 `closeNoteProblemText(ledger, problem)`，写入方拒绝/跳过时统一用它：
  - 问题行被点名遮住：附录标题本身被遮住时用 `writableAppendix(ledger)` 的句子（与附录门同一句）；否则 `### … at L66 is hidden from rendering: <unhideStep>, then retry`。
  - 其它：`W273 at L65 (#2): close note history is damaged (<message>); repair it first (see 'issuemd check')`。
  - 调用点：`compaction.ts` `planCloseNoteArchive`、`closed-record.ts` 两处跳过理由、`close.ts` `--note`、`sync --fix-hashes`、`expunge.ts`。现在这六处各写一句，措辞与信息量不同。
- 提交时备注保护（`cli-commit.ts`）与 `adopt` 的保护不改：附录有歧义而写入碰了附录时，§2.2 先拒绝；没碰附录的写入保护照常通过。

## 3. 不做

- 不改 W266/W262/W292 的措辞与 `next`。
- 不改 `show` 的「close reviews incomplete; run check」：可见重复时它不再出现；遮住时 `check` 的 W262/W292 给出解除步骤。
- 不放宽第十三轮 G3（reopen 的口径），也不让「就地修改已识别的块」在附录有歧义时通过：那要逐个写入方分类，与「一条规则、一处执行」相反；附录有歧义少见，修法只要一步。
- 不检查「写入制造出第二个附录」：没有写入方会在已有附录时新建附录；正文输入里的 `## 附录` 由已有的正文校验处理。

## 4. 兼容与验证

- 读取：可见重复的台账上更多东西被认出（帧、槽、附录章节），只会减少诊断、让读取成功。遮挡规则不变。
- 写入：附录有歧义时，原来靠「不认」顺带挡住的写入，现在由提交处以正确的句子挡住，码统一 3。原来能成功、但会改附录字节的写入（`sync --blank-lines` 改附录里的空行等；rename 原地改正文块标题除外）变为拒绝——这是 W266 一直声明的规则，原来因为漏检才通过。
- 性能：附录没有歧义时只多两次缓存查询；有歧义时多一次候选解析。
- 黄金：预计变化集中在「重复/遮住附录 + 关闭备注/退休槽/章节指针」的 `check` 输出与这类台账上的写入拒绝，以及写入方 W273 拒绝的统一措辞。两个平台分别审计（win32 下备注与记录写在台账附录里，差异可能不同，审阅次要 11），逐例审计后重录。
- 回归：新增 `tests/cli/appendix-ambiguity.test.ts`，夹具三种（可见重复、遮住的唯一附录 `<div>`/`<pre>`/注释、可见加遮住），覆盖：`check` 无连带 W273/W278/W279；`show`/`read --archived` 可读；`body --move-evidence` exit 3；`close --notes-to-archive`、`compact --close-notes`、`compact --closed-records`、`close --note`、`rename`、`section --retire`、`sync --appendix-strays` 一律附录门句子 exit 3；`sync --fix-hashes` 不再被 W273 挡；adopt 合并后备注外移成功；附录唯一可见时真实损坏的帧仍 W273（写入方与 check）。

## 5. 独立审阅后的修订（0 阻断、5 重要、6 次要）

审阅对照 main 的代码核实，结论与处理：

- **重要 1**（遮住的帧尾被另报一条 W273）：采纳，见 §2.3 第一条；回归用 `<div>` 遮住帧标题的夹具，check 只剩 W292。
- **重要 2**（`--fix-hashes` 会改附录正文）：采纳前一种：附录行按条跳过，理由是门的句子（§2.2）。
- **重要 3**（守卫收紧 G3）：接受收紧并写明（§2.2 reopen 一条），列为需要 owner 审核的偏差。
- **重要 4**（「planned 无歧义就放行」太宽：有的 planner 按 source 的 `appendices[0]` 取落点）：不采纳。source 有两个附录而 planned 只剩一个，只有 adopt 能做到，而它不经过守卫；source 的唯一附录被遮住、planned 里不再被遮住时，两边都只有这一个附录，按 source 取到的 `appendices[0]` 就是它，写进去正确。这一步只是把第十三轮写入方各自用 planned 判断的规则搬到提交处。
- **重要 5**（`namedHiddenHeadings` 的来源）：采纳，取解析期的 W262（§2.3）。
- **次要 6**（§1 漏列的「取第一个附录」）：`archivePruneFacts`/`prunableArchive`（ledger.ts）、`reopen-workflow.ts` 与 `closed-record.ts` 的 `appendices[0]` 都在写入门之后，或是内存展开（`expandRecords`），附录有歧义时到不了它们。归入 §2.1「不在此列」。
- **次要 7**（W250 每条重复门的句子）：不改。每条 W250 说的是一个不同的保留正文块，句子正确、可执行；去掉它会让 W250 少了「为什么不能 prune」。
- **次要 8**（只比非空行是启发式）：采纳，比较全部行（§2.2 第 3 步）。代价：附录有歧义时 `sync --blank-lines` 若要改附录里的空行也被拒，这与规则一致。
- **次要 9、10**（`--if-plan` 的 exit 4、动词前缀、`unchanged`、`ungatedPreview`）：写进 §2.2。
- **次要 11**（平台差异）：黄金分平台审计；win32 模拟跑全量。
- **审阅外，实现时查到**：`compact --closed-records` 在附录标题被 `<pre>`/注释遮住时，不会经过守卫，而是以「the record round trip cannot be proved」逐条跳过（计划不变）。它把附录指针换成记录，是找落点的写入，改为在第一个要处理的号之前问门（§2.2）。
- **黄金审计时查到**：round20 的三个黄金用例（`duplicate-appendix-rename` 等）钉住「重复附录时 rename 同步所有附录里的正文块标题」，这是 dogfood #23 修过的口径。守卫初版把它拒成 W266；改为守卫认出「原地改同一号正文块标题」不算写附录（§2.2 第 3 步），这三例恢复原样。最终黄金差异 10 例 × 2 平台，全部属预期：`body --move-evidence` 的附录拒绝 exit 2→3（3 例，#435）；写入方的 W273 拒绝改用统一句子（7 例：`close --note` 4、`sync --fix-hashes` 2、expunge 1，新句子点名具体问题与 `see 'issuemd check'`）。cases/inputs 逐字节不变。

## 6. 代码审阅后的修订（1 阻断、2 重要、5 次要）

- **阻断 1**（以多余空行结尾的文件，最后一个附录在末尾时所有写入都被拒）：候选台账 `join` 后没补回结尾换行，`parseLedger` 少读一个末尾空行，附录行数对不上。修：按 `source.finalNewline` 补回（与 `structuralView` 同一做法）。回归：四种形态各加「以 `\n\n` 结尾」的变体，`status`/`rename`/`new` 照常。
- **重要 2**（E120 时 W273 被压掉、W292 却没报）：W292 只在没有 E120 时由 check 发出，W262 在 E120 时解析提前返回也不发。修：`namedHiddenHeadings` 在 E120 时为空，check 与写入方都照旧报 W273。回归已加。
- **重要 3**（「写入方不问门也溜不过去」对在未闭合围栏里新建第一个附录不成立）：不改机制（会新建附录的写入方都先问门），把注释改准确。
- **次要 4**（`retitled` 只比 id）：限定为 source 里真实正文块的标题行。
- **次要 5**（`namedHiddenHeadings` 按 `lines` 缓存却读 `warnings`）：接受。审阅核实现有调用方都带解析期警告；`structuralView` 与 `parse()` 都新建 lines 数组，不会串缓存。
- **次要 6**（`--fix-hashes` 每个跳过行都打一遍门的长句）：每行改短理由 `ambiguous appendix (see W266/W262 in 'issuemd check')`。
- **次要 7**（`compact --closed-records` 任一号要处理即问门）：接受。现有跳过理由都与附录有关，规格 §2.2 已写明。
- **次要 8**（expunge 只点名第一个 W273 行）：接受，统一句子换来具体原因。
- **测试缺口**：补了三种遮住形态下 `section --to-archive`（不问门、只靠提交守卫）的拒绝用例。改正文块 id 的写入经 CLI 不可达，没有加反向用例。

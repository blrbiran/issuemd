# 遮住的重复小节与附录写入门（第十三轮）

日期：2026-12-20。对象：测试者台账 #432、#433，以及本轮查出的同类缺陷 N1。上一轮规格：`2026-12-20-words-from-the-ledger-design.md`（§3 一个角色一个小节）；标题模型：`2026-12-19-heading-model-design.md`（模型 B）。

## 0. 问题

- **#432（丢内容）**：重复附录里一行字面的 `<!-- issuemd:appendix:auto -->` 放在 `<pre>`/`<div>`/HTML 注释里，`adopt` 合并时把它当作真实自动附录标记删掉，报告不提，`check --strict` 通过。
- **#433（下一步不可执行）**：重复小节里有一个标题被 HTML 注释或 raw HTML 遮住时，E112/W266 仍给 `preview the merge with issuemd adopt FILE --dry-run`；adopt 按规定不合并遮住的标题，只回「已规范」（附录）或拒绝（索引等）。
- **N1（本轮查出）**：英文起始台账加第二个可见 `## Appendix`，默认 `close FILE 1`（无正文备份、走「去掉旧指针」那一支）exit 3，消息是 `cannot update the archive pointer in Appendix: Archive pointers need exactly one visible ## Appendix`——底层断言漏到用户面前，没有下一步；同一台账 `close --keep-body` 却给 W266 + adopt。一可见一遮住时，`close --keep-body` 说「去 adopt」（不可执行），默认 close 照样报那句断言；`reopen`/`prune` 只查重复、不查遮住；退出码 close 3、reopen/prune 2。

## 1. 根因：同一个事实在多处各自判断

| 事实 | 现在 | 后果 |
|---|---|---|
| 「这一行显示不显示」 | 两种含义：结构可见（只排除围栏，模型 B：标题是不是结构只看围栏）与内容可见（围栏、注释、raw HTML 都遮）。字段 `ledger.visible` 是前者，名字像后者；内容可见的判定 `renderHidden` 是 `ledger.ts` 的私有函数，另有约 8 处逐字内联。 | #432：merge-sections 用 `ledger.visible` 判断内容标记。 |
| 「这一行是真的 `APPENDIX_AUTO`」 | stray-appendix、section-claims 用内容可见，merge-sections 用结构可见，三处各写。 | #432。 |
| 「这组重复能不能被 adopt 合并」 | merge-sections 只合并渲染可见的 H2；E112/W266/拒写的 `next` 对整组无条件给 adopt。 | #433。 |
| 「附录能不能写」 | 每个写命令自己先查（遮住、重复，顺序与措辞各异），`rewritePointers` 再以断言兜底。 | N1 与措辞、退出码分叉。 |

如果一开始就有这些需求：每个事实只有一个判定函数，名字准确；提示由判定生成；写附录只有一个入口。下面三节分别做到这一点。

## 2. 设计

### 2.1 两种可见性，各有准确的名字（#432）

- `parseLedger` 结果的 `visible` 改名 `unfenced`（含义不变：不在代码围栏里的行，1 起）。改名让「结构可见」不再被误读成「渲染可见」。
- `parseLedger` 内部同名的参数（`pipeBlocks`、`commentSpans`、`strayRows`）一并改名，免得一个事实两个叫法。
- `ledger.ts` 导出 `contentHidden(masks, index)`（即现在私有的 `renderHidden`：围栏、raw HTML、注释任一遮住即为真；只用于内容，不用于标题）。全部逐字相同的内联三项判断（审阅数到约 13 处）与 `archiveMarkerScope().hidden` 改用它；这是纯机械替换，行为不变。带 `commentOpeners` 等变体的判断语义不同，不动。
- `ledger.ts` 导出 `isAutoMarker(lines, masks, line)`：该行逐字等于 `APPENDIX_AUTO` 且 `!contentHidden`。stray-appendix（W284 的「自有行」）、section-claims（附录尾标）、merge-sections（移动附录时去掉）三处共用。section-claims 另外的 `!inPayload` 条件保留在调用处（那是「不在归档载荷里」，另一个事实）。
- 已验证（脚本）：真实的单行标记在注释遮罩里不被标为遮住；`<pre>`、`<div>` 与多行注释里的同名行被标为遮住。所以 `isAutoMarker` 不会把真标记误判成隐藏。

结果：#432 的四种位置（`<pre>`、`<div>`、HTML 注释、代码围栏）里的字面行都逐字保留并参与 `mergeConserves` 的守恒证明（它们不再进 `dropped`）；可见的移动标记仍去掉；第一个附录的规则不变。

### 2.2 重复小节一个模型，提示由它生成（#433）

模型 B 不变：被注释或 raw HTML 遮住的 H2 仍是结构（所以仍算重复，E112/W266 照报），但 adopt 不移动它（猜不出用户注释掉它的意图；移动会改变注释的内容）。因此一组重复的修复是两步：**先解除遮挡，再合并**。

- 「哪些结构标题被渲染遮住、被哪个块遮住」只有一个来源：`renderHiddenStructure`（W262/W292 已经用它）。它按 `sections` 数组缓存（WeakMap），`parseLedger` 只算一次，check、adopt、merge 复用（现在每次 check 至少算 3 次）。
- merge-sections 的 `rendered` 改为「不在 `renderHiddenStructure` 的结果里」，不再另写一份遮罩判断（两者对注释起始行的处理本来就不同）。「adopt 合并哪些」与「提示说哪些被遮住」因此是同一个判定。
- `ledger.ts` 的 `duplicateSectionsNext(lines, hidden, group)`（`group` 是同一角色的全部结构 H2，文档顺序；`hidden` 是上面的结果；签名不要 `ledger`，因为 E112 在 `parseLedger` 内生成）：
  - 组内有遮住的标题：每个遮住它的块给一段 §2.4 的解除步骤，以 `; ` 连接（最多 3 段，其余 `and N more`），再接 `, then preview the merge with issuemd adopt FILE --dry-run`。
  - 全部显示：`preview the merge with issuemd adopt FILE --dry-run`（`MERGE_SECTIONS_NEXT`）。
  - 解除遮挡后整组都显示，所以一次 adopt 就能合并完，「then」是真的。
- E112 `Duplicate section`（状态口径除外，仍无 `next`）与 W266 重复附录的 `next` 都用它；同一组的每条诊断给同一句。
- 无重复的台账零额外开销。
- adopt 行为不变：合并显示的重复；遮住的留下，早退报告照旧计入剩余的 `--strict` 失败；完整转换遇到遮住的结构标题照旧拒绝并点名块（措辞改用 §2.4）。

### 2.3 写附录的目标只从一处拿（N1，审阅 B1）

审阅查出除 close/reopen/prune/`body --move-evidence` 外，`sync --archive-lost`（`closed-record.ts` 的 `insertAtAppendixTop`）与 `sync --criteria-items` 直接写 `archiveInventory(...).appendices[0]`，既不查重复也不查遮住：有重复时写进第一个，附录被遮住时把标记写进注释、之后谁也扫不到。所以「判能不能写」与「找写到哪」必须是同一个函数，拿到目标就等于已经过门：

- `ledger.ts` 导出 `writableAppendix(source, planned = source): { appendix: Section | undefined } | { problem: string }`。`appendix` 为 `undefined` 表示没有附录（由写入方按各自的规则新建，与今天相同）。判定顺序：
  1. **有重复**（≥2 个结构附录，`planned` 上判）：`W266 multiple ## Appendix sections (L62, L64); <duplicateSectionsNext>, then retry`。组内有遮住的标题时 `duplicateSectionsNext` 本身先给解除步骤，所以一句话里不会出现两次「关闭块」（审阅 I2）。行号取自 `source`（审阅 I2b：close 归档路径现在用删除正文之后的视图，附录在正文后时行号会偏）。
  2. **只有遮住**（现 `hiddenAppendixHeadings` 的规则，`planned` 上判、行号优先取 `source`）：结构附录被注释/raw HTML 遮住 → `## 附录 at L65 is hidden from rendering: <§2.4 的解除步骤> (or remove that heading), then retry`，标题按原文称呼（现在用台账的附录名，一可见 `## Appendix`、一遮住 `## 附录` 时会说 `## Appendix at L65`，指错了对象）；围栏里的附录形行（无结构附录或未闭合围栏吞掉它）→ 现措辞 `…; move it out or remove it, then retry`。
  3. 否则返回唯一的结构附录（或 `undefined`）。
- 所有写附录的地方只经它拿目标：`rewritePointers`（`setArchivedPointer`/`removeArchivedPointer`）、`insertAtAppendixTop`、`insertCloseFrames`、close 的 `--keep-body` 归档路径与 `keptBodyRefusal`、关闭备注 planner、`sync --criteria-items`、`body --move-evidence`；reopen 与 prune（按附录找要删的帧）也经它。`hiddenAppendixGuard`、`duplicateAppendixRefusal`、`duplicateAppendixProblem` 与各处的 `appendices[0]` 写入点删除。
- 底层函数（`rewritePointers`、`insertAtAppendixTop`）拿到 `problem` 时抛 `AppendixRefusal`（专用错误类型，消息就是那句话）；调用方的 catch 遇到这一类原样转出 `issuemd VERB: <problem>`，不再加 `cannot update the archive pointer…`、`kept body cannot become an archive frame:`、`#id:` 之类前缀（审阅 I4）。能先查的调用方仍先调 `writableAppendix` 拿目标。
- `rewritePointers` 先判「要删的指针不存在」→ 原样返回：删一个不存在的东西不需要知道附录在哪。`archivedPointers` 扫描全部结构附录，所以第二个附录里的旧指针不会走这条捷径，照样过门被拒（审阅已核实）。N1 的默认 close 因此正常关闭（它在附录里什么也不写；W266 本来只挡归档写入）。
- **退出码统一为 3**（台账状态不允许这次写入，与 close 现行一致）：reopen、prune、`close --keep-body` 的拒绝由 2 变 3；`sync --archive-lost`/`--criteria-items` 新增的拒绝是 3。汇总多个结果的地方照旧按各自规则（`compact` 的「有 3 就 3」，`close --criteria-manifest` 的「有 2 就 2」），在黄金审计里逐例看（审阅 I3）。

### 2.4 解除遮挡的说法只有一处（审阅 I1）

`unhideStep(masks, opener, target)` 给出「让 `target` 显示出来」的动作，W262、W292、`duplicateSectionsNext`、`writableAppendix`、adopt 的拒绝共用：

- 注释：`close the HTML comment at L64 with a line starting with --> before L65`。
- raw HTML、空行结束的块（`<div>` 等 6、7 型，`endsAtBlank`）：`put a blank line before L65 to end the raw HTML block <div> at L64`（加 `</div>` 没用）。
- raw HTML、闭合标签结束的块（`<pre>` 等）：`close the raw HTML block <pre> at L64 before L65`。

W262/W292 现在的句子（`Close the comment with a line starting with --> before it`、`put a blank line before it`/`close the block before it`）已经区分了这三种；它们改为以「it/them」作 `target` 调同一函数，字面不变。adopt 的拒绝现在对所有 raw HTML 都说 `close the block before them`，对 `<div>` 是错的，改用它。

## 3. 不做

- 不改模型 B（遮住的标题仍是结构）：改成跟随渲染会让一个没闭合的 `<pre>`/`<!--` 把后面的 issue 从所有读取里删掉（标题模型规格的拒绝理由仍成立）。
- 不让 adopt 合并或删除遮住的标题。
- 不改 E112 与 W266 的报告条数风格（E112 报多余的、W266 报全部）。
- 不顺带统一 `ledger.visible` 之外其他「visible」命名（如 `splitRecordCell().visible`，那是单元格里显示的部分，含义准确）。

## 4. 兼容与验证

- 回归用例：`sync --archive-lost`/`--criteria-items` 遇重复附录拒绝（exit 3、W266 句子）；`<div>` 遮住时提示说加空行；#432 四种位置（早退与完整转换两条路径）；#433 注释与 raw HTML 遮住的附录与索引，两个可见加一个遮住；N1 默认 close（可见重复：正常关闭、字节只改表行；带旧指针时：拒绝且是 W266 句子）、`--keep-body` 一可见一遮住（先说关闭块）、reopen/prune 的退出码 3。
- 黄金：遮住重复的 E112/W266 `next`、重复附录拒写的退出码与措辞会变；按 `golden.mjs audit` 逐例分类后 `record --rebless-retired`，cases/inputs 逐字节不变。
- 三份真实台账：无重复小节、无遮住标题，`check` 与 `adopt --dry-run` 预期逐字相同（`real-ledger-probe`）。
- 增长门禁对上一版 main 4 项；win32 模拟；全量。

## 5. 独立审阅后的修订（1 阻断、5 重要、5 次要，全部处理）

- **B1**（阻断）写入方不止规格列的几处：`sync --archive-lost`、`sync --criteria-items` 直接写 `appendices[0]`。改为 §2.3 的 `writableAppendix`：判定与取目标是一个函数，拿到目标即已过门。
- **I1** `<div>` 这类块靠空行结束，注释要在标题之前关闭：新增 §2.4 `unhideStep`，五处共用。
- **I2** 遮住与重复同时出现时整句以重复为主、解除步骤在前，不重复说两遍，`then retry` 为真。
- **I2b** 重复拒绝的行号一律取自 `source`。
- **I3** 退出码汇总点（compact、`close --criteria-manifest`）列出并在黄金审计中逐例看。
- **I4** 底层抛 `AppendixRefusal`，调用方原样转出，不加误导性的前缀。
- **M1** `duplicateSectionsNext` 不收 `ledger`（E112 在 `parseLedger` 内）；`renderHiddenStructure` 按 `sections` 缓存，一次 check 只算一次。
- **M2** merge 的「显示」判定直接来自 `renderHiddenStructure`。
- **M3** `contentHidden` 替换全部逐字相同的内联判断与 `archiveMarkerScope().hidden`。
- **M4** `parseLedger` 内部同名参数一并改名。
- **M5** §0 对默认 close 的描述按实测改正。

## 6. 代码审阅后的修订（0 阻断、3 重要、8 次要）

- **I1** `close --criteria … --replace-archived-criteria` 在附录有重复时，`removeArchivedPointer` 抛出的 `AppendixRefusal` 没人接，进程带栈退出 1（main 上同样崩溃，只是错误类型不同）。修法：写入执行器调用 planner 时统一接住 `AppendixRefusal`，转成 `issuemd VERB: <句子>`、exit 3（`write/policy.ts` 的 `planRefusingAppendix`）。漏查的写入方以后也只会给出这句话。
- **I2** `sync --archive-lost` 的拒绝行号取自删除指针之后的视图；改为 `requireWritableAppendix(ledger, parsed)`，行号取自原台账。
- **I3** reopen 对没有归档、也没有指针的 #N 也因可见的重复附录拒绝，与 close「不写附录就不挡」不对称；`archives`/`archivedPointers` 本来就覆盖全部结构附录。改为：附录被遮住时总是拒绝（遮住的帧查不到）；只有可见的重复附录时，#N 在附录里有归档或指针才拒绝。
- **M1** move-evidence 漏掉的一处内联三项判断改用 `contentHidden`。**M2** `hiddenAppendixHeadings` 去掉无人使用的 `lines` 参数。**M5** 靠空行结束的块下有多个重复标题时，只点名第一个（加一个空行后其余也显示）。**M7** 去掉多余的 `!!`/括号。**M8** `docs/spec.md` §3.7 的旧说法指向 §3.8。**M4** `prunableArchive` 也过门（附录被遮住时 W250 的修剪提示、expunge 同样说不能修剪），写进 §3.8。
- 接受、不改：**M3** 拒绝句子以 `then retry` 结尾，个别调用方再接 `; nothing written` 或前缀，读来略重复，但每句仍正确，统一改动的面大于收益。**M6** 标题行本身打开注释（`## Appendix <!--`）时标题文字不再是角色名，不参与合并，无需另测。
- 新增回归：I1 的路径、I3 的放宽、`<div>`/`<pre>` 遮住单个附录时的整句。

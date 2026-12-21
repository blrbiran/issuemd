# 围栏一处判定；块在容器里按内容列算；`--!>`；代码跨度不跨 HTML 块（第十九轮）

日期：2026-12-21。owner 在第十九轮开场选：围栏判定统一、三条边缘写法本轮都修、L1（表格扫描的独占 `-->`）保持例外、本轮授权推送。L2（`reopen` 标签改写猜接续状态）不需要裁定，一并修。三份真实台账没有本轮涉及的任何写法（引用块里的围栏/HTML、列表内容列 ≥ 4 的 HTML、`--!>` 均为 0），变化只在边缘写法上。

## 0. 问题

1. **围栏规则有四份。** 开围栏「行首 ≤ 3 空格的 ``` ``` ``` 或 `~~~`，反引号围栏的信息串不能含反引号」、关围栏「同字符、不短于开头、其后只有空白」分别写在 `scan.ts` 的 `scanFences`、`walkBody`（注释自称「scanFences' body rules, ported line for line」）、`openTopLevelFence`/`closesTopLevelFence`，以及 `ledger-check.ts` 的 `ignoredFenceLines`。
2. **块的起始按绝对列数判断。** CommonMark 里围栏、HTML 块（含第 2 类注释块）的「行首至多 3 个空格」是相对于所在容器的内容列：列表项的内容列（`1.  x` 是 4）、引用块的 `>` 之后。现在：
   - 正文里列表项内容列 ≥ 4 时，项内的 `<div>`/`<!--` 不被认作块的开头（围栏已经按列表内容列算，HTML 块没有）；
   - 引用块里的 `> <div>`、`> <!-- a`、`` > ``` `` 都不被认作块的开头，引用块结束也不结束其中的围栏或 HTML 块。
3. **`--!>` 不结束注释。** 浏览器的 HTML 分词器把 `--!>` 当作注释结束（解析错误，但结束）；我们只认 `-->`，`<!-- a --!> b` 之后的一切都被当成注释遮住。仓库对注释用的是渲染视图（第十八轮），应与浏览器一致。CommonMark 第 2 类块的结束条件仍只认 `-->`（块的范围不变）。
4. **跨行代码跨度会跨过 HTML 块。** `inlineCodeSpanEnds` 以空行、标题、分隔线、列表项、围栏为段落边界，但 HTML 块（第 1–6 类与注释块；第 7 类不能打断段落）也打断段落，且块内不做行内解析。现在 `` a `b `` / `<!-- c --> d`` ` 会把第二行当成代码跨度的一部分。
5. **L2：** `reopen-workflow.ts` 的 `rewriteLabelSpan` 靠「`-->` 在 `<!--` 之前」猜这一行是否接着上一行的注释，且不跳转义与代码；正文视图已经算出了每行开头的注释状态（`commentOpenAtLineStart`），没有用。

## 1. 设计

### 1.1 容器内容（一处）

`scan.ts` 新增 `lineContent(line, listMargin = 0): { quote: number; indent: number; text: string }`：先剥去至多 3 个前导空格后的引用标记 `>`（每个 `>` 后可有一个空格，连续多层），`quote` 为层数；再在剩下的文字上量缩进（制表符按 4 列），`indent` 为相对 `listMargin` 的列数（不足 `listMargin` 时为负，表示不在该列表项内），`text` 为去掉缩进后的内容。所有「块的开头」判断都在 `text` 上、以 `indent ≤ 3` 为前提做。

### 1.2 围栏（一处）

- `fenceOpener(text): { char; length } | undefined` 与 `closesFence(text, fence): boolean`：只看容器内容（已去缩进），开/关规则只写在这两个函数里。`openTopLevelFence`/`closesTopLevelFence` 改为「`indent ≤ 3` + 这两个函数」，`ledger-check.ts` 的 `ignoredFenceLines` 改用它们。
- `FenceTracker`（类，`inBody` 决定是否跟踪列表项内容列）：`step(line, index): boolean` 推进一行并返回该行是否在围栏里；`unclosed` 给出未闭合围栏的开头行。围栏记下开在第几层引用；某行的引用层数少于它（引用块结束）时围栏结束，与「缩进小于列表内容列时结束」同一处处理。`scanFences` 与 `walkBody` 都用它，`walkBody` 删除照抄的那一份。

### 1.3 HTML 块与注释块按容器内容判断

- `htmlBlockStart`、`startsCommentBlock`、`rawHtmlBlockEnd` 收容器内容 `text`（去缩进后），由调用方先做 `indent ≤ 3` 判断。`walkBody` 用 `FenceTracker` 当前的列表内容列；`markdownBlockMasks`（整本台账/附录，不跟踪列表，与非正文的围栏扫描一致）只剥引用标记。
- 原始 HTML 块记下开在第几层引用；引用层数变少时块结束（与围栏同规则）。注释不受容器限制：没闭合的 `<!--` 在渲染里遮到下一个结束符，与第十八轮一致。
- `expunge-to.ts` 的 `exportHtmlEnd`（第 2 类块的结束条件）收进 `scan.ts` 的 `htmlBlockEnd(text)`：覆盖第 1–7 类（含注释块：本行含 `-->` 则当场结束，否则到含 `-->` 的行），供 `exportHtmlEnd` 与 §1.5 共用。

### 1.4 `--!>` 结束注释

`commentEnd` 与 `scanComments` 的接续关闭找第一个 `-->` 或 `--!>`（从开头偏移 +2 起；接续时从行首起）。第 2 类块的范围（`htmlBlockEnd`）仍只认 `-->`。

### 1.5 跨行代码跨度停在 HTML 块

`inlineCodeSpanEnds` 遇到「能打断段落的 HTML 块开头」（`htmlBlockEnd` 给出的第 1–6 类与注释块，在容器内容上判断）时结算段落，并在块内（到其结束条件为止）不收反引号。

### 1.6 L2

`reopen-workflow.ts` 在算正文视图时一并取 `commentOpenAtLineStart`，`rewriteLabelSpan(raw, openAtStart, …)` 用 `scanComments(raw, openAtStart, openerSkip(raw), visit)` 得到注释区间，在区间之外找标签。

## 2. 不做

- 不实现完整的 CommonMark 容器模型（引用块的惰性续行、列表项的完整开闭规则）：只做「块的开头按容器内容列判断」与「引用块结束时结束其中的围栏/HTML 块」。
- 非正文扫描（整本台账、附录）仍不跟踪列表项内容列，与现有的结构标题模型一致。

## 3. 测试与门禁

- 单元：`lineContent`、`fenceOpener`/`closesFence`、`FenceTracker`（列表、引用块、引用块结束关围栏）、`commentEnd` 的 `--!>`、`inlineCodeSpanEnds` 遇注释块与 `<div>` 停止。
- 两处遍历对拍：引用块里的 `<!--`/`<div>`、列表内容列 4 的 `<div>`。
- `reopen` 改写：接续注释行上的标签。
- 黄金逐例（有差异则 `golden.mjs audit` 审计、分类）；全量与 win32；增长门禁对 main；三份真实台账 `real-ledger-probe` 与 `adopt --dry-run` 不变。

## 4. 规格审阅（独立子代理）与范围修订（以本节为准）

审阅 3 阻断 6 重要 5 次要。阻断 B1（块里的 `>` 是内容，按块的引用层剥前缀）、B2（`archiveMasks` 的围栏其实跟踪列表内容列，§1.3「非正文不跟踪列表」不对）、重要 I3（列表与引用的嵌套顺序要一个容器栈）、I4（引用里的空行）都说明：**容器支持（§0.2、§1.1、§1.3 的容器部分）需要一个按状态剥前缀的容器栈**，接近一个 CommonMark 块解析器，远大于开场时向 owner 描述的规模，而三份真实台账（及审阅者另查的一份）里一处都没有。按 owner 的约定（需要判断的先跳过、最后报给 owner），**容器支持本轮不做**，连同审阅结论一并报 owner 下一轮裁定。本轮只做边界清楚的部分：

1. **围栏一处（§1.2，零行为变化）。** `fenceOpener(line, at)` / `closesFence(line, at, fence)` 直接在原行上从内容起点判断（不切片，次要 S5）；`FenceTracker` 由 `scanFences` 与 `walkBody` 共用（含列表内容列规则，次要 S3 的另一份 `orderedItemStarts` 不在本轮）；`openTopLevelFence`/`closesTopLevelFence` 与 `ledger-check.ts` 的 `ignoredFenceLines` 改用这两个函数。不认引用块（B1 的前提消失）。用新旧差分随机测试证明零变化。
2. **`--!>`（§1.4，按审阅 B3 修订）。** `commentCloseAt(text, from)`：第一个 `-->`，或第一个 `--!>`；`commentEnd(text, open)` = 从 `open + 2` 找 `-->`、从 `open + 4` 找 `--!>`，取早者（`<!--!>`、`<!---!>` 不结束注释）。所有找关闭符的地方（含审阅 I1 列出的预过滤：`walkBody`、`visibilityPass`、`markdownBlockMasks`、`multilineCommentLines` 的「本行有没有关闭符」，`sync.ts` 的 `continuesComment`，`expunge-to.ts` 的切词）都用它；L1 的独占关闭改为 `^[ \t]*--!?>`。行首开的注释由 `--!>` 关掉而本行没有 `-->` 时，第 2 类 HTML 块仍开到含 `-->` 的行：两处遍历把它当一个以 `/-->/` 结束的原始 HTML 块（块里还能再开注释）。
3. **跨行代码跨度停在 HTML 块（§1.5，按审阅 I5 修订）。** `inlineCodeSpanEnds` 自带一个词法的块状态（只看行首：第 1–6 类与注释块的开头和各自的结束条件），在 `fenced` 判断之前先看块状态；块开头行即使没有反引号也要看（首个非空字符为 `<` 时）。已经传入去掉注释/HTML 的文字的调用方（`inlineCodeRangesInDocument`）用参数关掉这层判断。`markdownBlockMasks` 里因此成为死逻辑的分支删掉。
4. **`htmlBlockLines` 建在 `rawHtmlBlockEnd` 之上（审阅 I2）。** 它几乎逐字重写了 HTML 块的开始与结束条件；改为调用 `rawHtmlBlockEnd`，用新旧差分随机测试确认等价，差异逐条解释。`limitsRecords`、`preambleVisibility` 的注释状态改用 `commentCloseAt`。
5. **L2 已在本轮单独提交**（`rewriteLabelSpan` 用正文视图的接续状态；提升的判据块放到注释之上）。审阅 I6 建议用「可见文字 → 原文」的位置映射代替回搜：现在的回搜只在注释区间之外找、取第一个，与解析器读到的标签一致（标签必在行首可见文字的开头）；写为接受的限制。

**不做（报 owner）：** 引用块与列表项内的块按容器内容列判断（需容器栈：块内按块的引用层剥 `>`、列表内容列随引用层重置、引用里的空行与惰性续行）；次要 S2（合并五个 HTML 块函数为一个）、S4（围栏扫描输出每行角色）留作后续整理。

## 5. 代码审阅（独立子代理，围栏差分 6 万例 0 差异）与处理

0 阻断 4 重要 5 次要。

- **重要 1、2：多行注释被 `--!>` 结束后，第 2 类块的剩余部分没有开头行**：遮住的结构标题 W292/W262 都不报；`preambleEnd` 退回到注释里面。修：关闭行登记为原始 HTML 块的开头（W292 在那里点名，标记 `<!--`）；`preambleEnd` 从这样的开头继续退到注释的开头。
- **重要 3：`walkBody` 的 `commentStartsBlock` 过期**（原始 HTML 里开的注释沿用上一个行首注释的值）。修：两条「HTML 块里开注释」的路径同时清掉它。
- **重要 4：行首注释的块在本行已结束（含 `-->`）时，仍被当成开着。** 修：第 2 类块的结束规则收成一个 `commentBlockEnd(line)`（`expunge-to.ts` 的 `exportHtmlEnd` 也用它），「块是否仍开着」= 开头行上 `commentBlockEnd` 不为 null。
- **次要 5：W292 文案的块名是 `<`。** 修：块名识别 `<!--`。
- **次要 6：第 2 类块的结束规则三份。** 修：见重要 4；侧枝的 `htmlBlockAt` 在合入时改用同一函数。
- **次要 7：标题、伴档头、帧标题只拒 `-->`。** 修：都改用 `commentCloseAt`（也拒 `--!>`）；帧标题的报错文字不变（避免改动黄金语料）。
- **次要 8：侧枝 `inlineCodeSpanEnds` 的「在段落里」判断偏粗**（分隔线、setext 下划线、缩进代码之后的单独标签仍不开块）。接受为已知：只影响边缘写法里第 7 类标签之后的代码跨度。
- **次要 9：只合主线、不合侧枝时，`--!>` 落在跨行代码跨度里会两处读法不一致**（主线按「块仍开着」隐藏，代码跨度那边当代码）。记入交接：两条分支应一起合；侧枝等 owner 批准语料改动。

# 一个注释词法：HTML 注释在哪开、在哪关，全仓只算一处（第十八轮）

日期：2026-12-21。owner 选「统一为一个注释词法」（第十八轮开场）。承接第十七轮 §6 记入交接的「已知未修」①②。

## 0. 问题（均在 main 上复现）

1. **`<!-->`、`<!--->` 是完整的空注释**（HTML 分词器与 CommonMark 0.31 的行内 HTML 都这样认；第 2 类 HTML 块的结束条件「行里含 `-->`」对它们也成立，因为 `<!-->` 本身含 `-->`）。我们到处写 `indexOf("-->", open + 4)`，从开头 `<!--` 之后才找，把它们当成没闭合：`<!--> tail` 之后的一切都被当作注释遮住（`archiveMasks` 的 comments `0111`，正文视图 hidden `0111`）。
2. **闭合行上又开新注释**（`<!-- a` / `b --> x <!-- c` / `### H` / `-->`）：处理「接续的注释在本行关闭」的地方只找第一个 `-->`，不再看其后的 `<!--`，于是新注释没被认出，`### H` 当作可见（附录遮挡 comments `011000`；正文视图 hidden `010000`）。
3. **规则散落**：`src/` 里手写「从 `<!--` 找到 `-->`」的扫描约 12 处，各写一份，开头偏移、接续关闭、同行再开、代码/转义跳过各不相同。上面两个缺陷就是这样来的，以后还会再分叉。

## 1. 规则（一处定义）

- 注释从一个可用的 `<!--`（调用方用 `skip(at)` 排除转义、代码跨度等文字）开始，**在 `<!--` 之后第一个 `-->` 处结束，查找从开头偏移 +2 起**（于是 `<!-->`、`<!--->` 当场结束；`<!-- a -->` 不受影响：+2 处是 `--` 后跟空格）。
- 接续的注释（上一行开的）在本行第一个 `-->` 处结束。
- 一个注释结束后，同一行其后的文字照常扫描新的 `<!--`。
- 不认 `--!>`（HTML 会结束注释、带解析错误；CommonMark 第 2 类块只认 `-->`），保持现状，写为非目标。

## 2. 接口（`src/scan.ts`，最底层，所有调用方都已依赖它）

```ts
/** `text` 在 `open`（一个 `<!--`）开的注释结束于哪里：`-->` 之后的下标；本行不结束为 -1。 */
export function commentEnd(text: string, open: number): number
/** 一行里的注释区间（[start, end)，按出现顺序）与行末是否仍开着。openAtStart：上一行的注释开到本行。skip：哪些 `<!--` 是文字。 */
export function lineComments(line: string, openAtStart: boolean, skip?: (at: number) => boolean):
  { spans: [number, number][]; openAtEnd: boolean; opener: number /* 行末仍开着的那个 `<!--`，否则 -1 */ }
```

`unclosedCommentOpener(line, skip)` 变成 `lineComments(line, false, skip).opener` 的薄包装（或直接被替换）。

## 3. 调用方迁移

| 位置 | 现在 | 改为 |
|---|---|---|
| `scan.ts` `unclosedCommentOpener` | 自写循环，+4 | `lineComments` |
| `scan.ts` `commentOpenAfter` | 接续关闭后切片再找 | `lineComments(line, open, () => false).openAtEnd` |
| `scan.ts` `walkBody` 注释分支 | 只找第一个 `-->`，不再开 | 用 `lineComments` 得到本行渲染文字与行末状态（缺陷 2） |
| `scan.ts` `renderComments` 与 `visibilityPass` 内联的同一循环 | 两份相同的渲染循环 | 一个 `renderComments` 基于 `lineComments`，`visibilityPass` 调它 |
| `ledger.ts` `markdownBlockMasks` 注释状态 | `includes("-->")` 关闭，不再开 | 关闭行用 `lineComments(line, true, skip)`：行末仍开则继续是注释（缺陷 2） |
| `ledger.ts` 表格可见性扫描（约 L325–351） | 自写循环，+4 | `commentEnd` |
| `ledger.ts` 代码跨度候选里跳过注释（约 L1032） | +4 | `commentEnd` |
| `ledger.ts` `multilineCommentLines` | `includes("-->")` 关闭 | `lineComments` |
| `markdown-comments.ts` `inCommentSpan` | 自写循环，+4 | `lineComments(...).spans` |
| `hash-scan.ts` `commentSpans` | 自写循环，+4 | `lineComments(...).spans` |
| `round-stamp-syntax.ts` `openSpan` | 自写循环，+4 | `lineComments(...).openAtEnd` |
| `reopen-workflow.ts` 粗体标签改写 | 自写状态机 | `lineComments` 的区间 |
| `write/planners/sync.ts` `continuesComment` | `includes("-->")` 前置判断 | 不变（只是快速排除，真判定在 `commentOpenAtLineStart`）|
| `expunge-to.ts` `exportHtmlEnd` | 第 2 类块结束条件 `includes("-->")` | 不变：块结束条件按 CommonMark 是「行含 `-->`」，`<!-->` 已满足 |

**不在范围**：解析 issuemd 自己的标记（`<!-- issuemd:… -->`：`round-stamp-syntax.ts` 的 `hasNonStampMarker`、`close-notes.ts` 的标记键）——它们读的是格式固定的托管行，不是渲染语义。各调用方原有的「哪些 `<!--` 是文字」（转义、同行代码、跨行代码、表格行）不变，只通过 `skip` 传入。

## 4. 测试

- `commentEnd` / `lineComments` 单元：`<!-->`、`<!--->`、`<!---->`、`<!-- a -->`、未闭合、接续关闭后再开、跳过转义与代码。
- 两个遍历的对拍：缺陷 1、2 的排列在 `archiveMasks` 与 `bodyVisibility` 上结论一致。
- 经 CLI：附录里 `<!--> x` 之后的结构 H3 不再被当作注释遮住（不报 W262），`b --> x <!-- c` 之后被遮的结构 H3 报 W262。
- 黄金 9,346 例逐例审计；预期零差异或极少（真实台账没有这些写法）；三份真实台账 `real-ledger-probe` 不变。
- 增长门禁：词法是每行一次线性扫描，与现状同阶，不得回退。

## 5. 规格审阅（独立子代理）与修订（以本节为准）

- **阻断 1、2：清单漏了 5 处。** 接受，全部并入：`expunge-to.ts` 的 `preambleVisibility`（按 `` `+|<!--|--> `` 切词：`<!--` 若是空注释 `<!-->`/`<!--->` 就当场结束、不改状态，判断用 `commentEnd`）；`compaction.ts` 的 `managedReason` 与 `ledger-edit.ts` 的 `blockHasVisibleContent`（`/<!--[\s\S]*?-->/g` 跨行剥注释 → `withoutComments(text)`，基于 `commentEnd`，在整段文字上跑，保持「不看转义与代码」的现状）；`ledger-search.ts` 两处 `/<!--(?:.*?-->|.*$)/g` 按行抹注释 → `blankComments(line)`；`ledger.ts` 约 L1127 自写的「第一个可用 `<!--`」循环 → `scanComments` 的第一个区间。
- **重要 3、4：缺陷 2 的论证改为「沿用仓库的渲染近似」。** 仓库的规则一直是「一个没闭合的 `<!--` 遮到下一个 `-->`」（渲染后浏览器里就是这样；CommonMark 的语法树另有说法，pandoc 与 cmark 对第 2 类块的结束也不一致）。缺陷 2 是这条近似在「新开行」上成立、在「接续关闭行」上没做，两处不一致；修的是一致性，判据不引 pandoc。第 2 类块的结束以 cmark/GitHub 为准（从行首找 `-->`，`<!-->` 本行结束）。
- **重要 5、6：接续行的代码跨度与 `skip` 约定。** 采用审阅的第二种：词法先找接续注释的结束，`skip(at, from)` 额外收「本次扫描从哪开始」，调用方只对 `from` 之后的文字算同行代码跨度（标准实现 `openerSkip(line, crossLine?)`：转义 + 同行代码 + 跨行代码，按 `from` 惰性计算、单调游标）。约定：`skip` 按位置严格递增调用，每个候选 `<!--` 至多一次。不采用「词法自己认反引号」（会改变 `` <!-- `a --> `<!--` `` 一类写法，超出本轮）。
- **重要 7：`ledger.ts` 表格可见性扫描只认独占一行的 `-->` 作接续关闭**（「别处顺带提到的 `-->` 不改变前面表格的可见性」）。保留为有意的例外，并在代码注释里写明；它的「同行开注释在哪关」改用 `commentEnd`。
- **重要 8：`reopen-workflow.ts` 的标签改写**靠「`-->` 在 `<!--` 之前」猜接续状态，且不跳转义与代码。本轮只把它的「开注释在哪关」换成 `commentEnd`（修 `<!-->`）；接续状态的推断保持原状，写为已知限制（标签改写只在 reopen 时对正文第一行附近生效，真实台账没有这种排列）。
- **次要 9：性能。** 接口收成一个零分配的函数，替代 §2 的 `lineComments`：

  ```ts
  /** 扫描 text 里的注释（接续的先找 `-->`）；visit 收每个区间 [start, end)（行末仍开时 end = text.length）。返回行末状态：-1 都关了；-2 接续的注释本行没关；≥0 行末仍开着的那个 `<!--`。 */
  export function scanComments(text: string, openAtStart: boolean, skip?: (at: number, from: number) => boolean, visit?: (start: number, end: number) => void): number
  ```

  在注释里的行：`indexOf("-->")` 找不到直接返回 -2，不分配。只要状态的调用方不传 `visit`。
- **次要 10：写死的语义。** 接续且本行未关 → -2。闭合行上又开新注释：这一行仍从注释里开始，**不是** opener 行，不记进 `commentOpeners`（代码审阅阻断 2，见 §6），`block` 沿用原注释的值（这一行属于原来的块或段落）；`walkBody` 的 `commentBlock`、`paragraph` 同样沿用，等新注释关闭时再按 §第十七轮规则定。
- **次要 11：不在范围（只检测分隔符、不做词法，或解析托管标记）**：`ledger-edit.ts` 的 L1455/1545/1605/1742/1786、`criteria-lines.ts`、`commands/criteria-item-input.ts`、`issue-relations.ts` 的 opener 位置、`close-notes.ts` 的标记键、`expunge-to.ts` 的 `exportHtmlEnd`、`scan.ts` 的 `startsCommentBlock`、`sync.ts` 的 `continuesComment` 前置判断、`round-stamp-syntax.ts` 的 `hasNonStampMarker`。
- **次要 12、13：分层无问题；行为变化只在 `<!-->`、`<!--->`、闭合后同行再开三种写法。** 接受。

## 6. 代码审阅（独立子代理，差分模糊测试 4 万例）与处理

除「关闭后同一行再开」以外，新旧版本在 `bodyVisibility`、`commentOpenAtLineStart`、`archiveMasks` 全部字段、`htmlBlockLines` 上逐字一致。

- **阻断 1：`withoutComments` 把没闭合的注释也删了**，`managedReason` 的「unclosed HTML comment」从此不触发（全量里 `roundBlocks flags an unclosed HTML comment as managed` 失败），`blockHasVisibleContent` 对只有 `<!--` 的块也变了。修：未闭合的注释原样保留（与旧正则一致），补单元测试。
- **阻断 2：重开行被登记进 `commentOpeners`**，而 `preambleEnd`、`renderHiddenStructure`、retirement slot 识别、`drop.ts` 都用 `comments[i] && !commentOpeners.has(i)` 判断「这一行从注释里开始」——前言写入点会落进注释。修：不登记（`issue-relations.ts` 本来就不需要），§5 次要 10 的措辞随之修正；补 `preambleEnd` 回归测试。
- **次要 1：接续注释的每一行都分配闭包与字符串。** 修：三处遍历在「接续且本行没有 `-->`」时直接判隐藏、跳过，与旧版同样只做一次 `indexOf`。
- **次要 2：`unclosedCommentOpener` 已无调用方**，删除；`expunge-to.ts` 的 `commentEnd` 只算一次。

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

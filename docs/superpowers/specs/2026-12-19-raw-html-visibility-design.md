# Raw HTML in an issue body is read the way it renders: one body view (2026-12-19)

> **Revised after independent review (same day).** The first draft also moved headings (main parse, `physicalSectionLayout`), made fences HTML-aware everywhere and changed body input. The review (2 blockers, 5 important) showed that headings are decided by more views than the draft listed: `computeArchiveInventory`/`sectionOwners`/`hiddenArchives` filter sections by `markdownBlockMasks` (which runs an unclosed `<pre>` to EOF and hides headings in comments), and `read FILE TITLE`, `isLedger` and `adopt` call the fence-only `scan()`. Changing two of those views would create new disagreements (a stray `<pre>`: main parse sees `## 附录`, the inventory does not), and accepting `<pre>## 附录</pre>` as body input would make `read FILE 附录` report two headings while `check` reports one. Fence awareness of raw HTML would also make the code-span input circular (the reason the 8-pass fixpoint existed). So this round does the body view only; headings get their own design (§ Next).

Dogfood #401. Owner decision 2026-12-19: one view, diagnostics read what the reader reads; criteria rewrites approved.

## Problem

Inside one issue body there are two answers to "is this line Markdown structure?":

- the **read view** (`fencedLines` → `bodyVisibility` → `labelBlocksIn` / `criteriaOccurrences`), used by `show`, `close --criteria-from-body`, E107, W261, knows fences and comments and treats raw HTML as prose;
- the **diagnostic view** (`diagnosticVisibilityOf`, src/body-scope.ts), used by W268/W281/W290 and `criteria-repair`, hides `<pre>/<script>/<style>/<textarea>` by an up-to-8-pass fixpoint in which raw text also suppresses fences, plus `htmlBlockLines(includeInlineTags)` for other HTML, and says "complex HTML and fence boundaries require criteria review" when it does not converge.

Every #401 symptom is the gap: `<pre>**验收判据**：fake</pre>` satisfies W261 and closes into the criteria cell as `fake </pre>`; `1. real` then `<pre>2. fake</pre>` yields `criteriaItems ["real","<pre>","fake </pre>"]`; `<pre>**状态**：已修</pre>` raises E107.

Measured: the three real dogfood ledgers have no raw HTML block; 44 of 3,710 golden inputs hold a `<pre>`-family block.

## Decisions

### D1. One joint walk for the body view, no fixpoint

(Second review: a fence-first layering loses W268 in `sentence-label-guard.test.ts:126-128`, where a ```` ``` ```` or `<!--` sits inside `<textarea>`; the walk must be joint.)

The body view (`fencedLines(lines, true)`, `bodyVisibility`, `commentOpenAtLineStart`) comes from one cached forward walk per lines array, in CommonMark order:

0. precompute code-span candidates with `inlineCodeSpanEnds` on the plain fence scan (`scanFences`, HTML-unaware); a candidate is used only when its opener is visible in the walk (the `visibleCodeOnLine` pattern of `markdownBlockMasks`), which breaks the circularity that the 8-pass fixpoint papered over;
1. inside a fence → fence (close on a matching delimiter; the list-margin rule of `scanFences` is ported);
2. inside a raw HTML block → html (close on its end condition). Inside `<script>/<style>/<textarea>` a `<!--` is literal; inside other raw HTML an unclosed `<!--` carries out of the block as an open comment, as `markdownBlockMasks` already does;
3. inside a comment → today's `visibilityPass` rules (hidden until `-->`, text after the closer visible, pipe-table rows neither hidden nor closing, the index-0 issue heading never opening one); a fence opener inside a comment still opens a fence (today's rule);
4. a fence opener → open a fence;
5. a raw HTML block start (`rawHtmlBlockEnd`, CommonMark types 1, 3–7). Type 7 (a lone complete tag or a custom element) cannot interrupt a paragraph, so it starts only after a blank line or another block. A block whose end never comes runs to the end of the body (input ending inside one is refused, #400);
6. otherwise the `visibilityPass` comment-opener rules.

The walk's fences are exposed as `bodyFences(lines)` (and `fencesOf`): HTML-aware, a ```` ``` ```` inside `<pre>` is HTML. They are read only by the body semantics: the label/criteria layer (`ledger-edit.ts` defaults), `checkBodies`, `criteria-repair`, and the criteria of `show`/`list --with-body`. `fencedLines`/`scanFences` stay the plain scan for every other caller, including every whole-ledger view (archive masks, markers, W266/W270, the input gate, writers), because the ledger heading scan is fence-only (implementation note: making `fencedLines(lines, true)` itself HTML-aware dropped W266 for a fence inside `<pre>` that swallows `## 附录`; the golden audit caught it). When a caller passes the plain fences, `bodyVisibility` still reads raw HTML around them. The body view and the ledger scan differ only on a fence delimiter inside raw HTML, which the input gate refuses and W266/W270 report; that disagreement belongs to § Next.

Only the fences and whether the body has a raw HTML start are cached per array; visibility is computed per call (an array edited in place after its first analysis must not see a stale view; `visibilityOf` caches per array as before).

Linear: one pass, O(1) state per line, no lookahead. Fast path: no fence delimiter and no line starting (0–3 spaces) with `<` → every line is text.

`BodyVisibility` becomes `{ hidden, text, html }`: a raw HTML line is `hidden` (never a label, list item, status line or criteria text) and `html` (a block boundary, D2). Inline tags inside prose (`<b>注意</b>：…`) are text, not HTML blocks (today the diagnostic view's `includeInlineTags` counted them; intended change).

### D2. A raw HTML block is an opaque paragraph

Per consumer of `hidden` (the review's I5 list):

| place | raw HTML line |
|---|---|
| `labelBlockAt` main loop: label/heading boundary tests | skipped (cannot end a block, never `boundary`) |
| `labelBlockAt` look-ahead after a blank, and the first line of a block not preceded by a blank | **a prose paragraph**: the existing "prose after a list" decision runs from it (the block ends there unless a later list continues the same list, in which case `ambiguousProse` is set → W268) |
| `labelBlockAt` "does a later list continue" loop | transparent (a `**示例**` inside `<pre>` does not stop it) |
| `labelBlockText`, `blockListItems`, `continuesCriteriaList`, `bodyLabels`, E107, `blockHasListItems` | skipped (no text) |
| `criteriaCandidates`, `criteriaBoundaryHints` second loop | skipped as today's diagnostic view did (`html` lines `continue`), including the `hiddenBoundary` rule, which tests `endsLabelBlock` on the **raw** line |

An HTML block indented into a list item (`isListContinuation`) stays inside the item and contributes no text.

Results: `1. real`, `<pre>2. fake</pre>`, nothing after → criteria `["real"]`, no W268. `1. 甲`, `<pre>…</pre>`, `2. 乙` → W268 at the `<pre>` line, criteria `["甲","乙"]`, `close --criteria-from-body` refuses on W268 as today. `**验收判据**：` whose content is only raw HTML → no criteria → W261, `close --criteria-from-body` refuses. A label inside `<pre>` is not a label → W261 still fires for a `<pre>`-only `**验收判据**`.

### D3. One view for reading and diagnosing

`criteriaCandidates`, `criteriaBoundaryHints`, `criteria-repair` (`protectedHtml`, `boundaries`) and `checkBodies` use the read view's `fenced`/`visibility` (`html` included). Deleted: `computeDiagnosticVisibility`, `DiagnosticEntry`, `diagnosticVisibilityOf`, `criteriaDiagnosticView`, the `rawText`/`unresolvedRawText` masks and the "complex HTML and fence boundaries" hint. The functions keep their optional parameters for callers that pass their own views.

`ignoredFenceLines` (src/ledger-check.ts, W270 scopes) is unchanged this round (structural, plain fences). `expunge-closure.ts` uses `visibility.html` instead of a second `htmlBlockLines` call.

### D4. Body input: same rules, clearer message

Heading checks in `normaliseBodyText` are unchanged (a `#`/`##`/`### Issue N:` line not in a fence is refused), because every heading scan still reads such a line as a heading. When the refused heading is inside raw HTML or a comment, the message says so and points to a code fence. `endsInsideHtml` and the manifest seams are unchanged (#400).

## Not in this round (§ Next: one heading model)

Headings inside raw HTML (`<pre>### Issue 9</pre>` → E101/E111; `<pre>## 示例</pre>` refused as input) stay as they are. Making them text needs one heading predicate shared by `ledgerSections`/`scan`, `physicalSectionLayout`, `computeArchiveInventory`, `sectionOwners`, `hiddenArchives`, `read FILE TITLE`, `isLedger`, `adopt`, `normaliseBodyText` and the `visible` row set; D2-style bounding of unclosed blocks in `markdownBlockMasks` (with memoised next-terminator positions, O(n)); a decision for comments (measured: comments hiding headings lets one stray `<!--` plus any marker's `-->` swallow sections — golden `7fb98326`); and a diagnostic that names the HTML opener when it hides a heading. That is its own design and review.

## Tests

- #401 CLI fixtures: W261 fires for a `<pre>`-only label and `close --criteria-from-body` refuses without writing `</pre>`; `criteriaItems` contain no HTML text; `<pre>2. fake</pre>` after the list → `["real"]` and no W268/W281/W290; `<pre>**状态**：已修</pre>` → no E107; a refused heading inside `<pre>` names the fence alternative.
- `bodyVisibility` unit tests: each start condition, type 7 not interrupting a paragraph, `<pre>` inside a comment, fence inside `<pre>` (fence wins), unclosed `<pre>` to the end, inline tags stay text, the fast path.
- Kept verdicts: `sentence-label-guard.test.ts` HTML cases, `lexing.test.ts` (its bare `<pre` at end of line now opens a block, as CommonMark type 1 does: intended rewrite), `html-block-mask.test.ts`.
- Golden: every changed case audited old build vs new (posix and win32) and classified as a D1–D4 change before re-recording.

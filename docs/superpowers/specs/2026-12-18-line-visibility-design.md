# One line classifier for what is Markdown and what is not (2026-12-18)

> **Status after independent review and a first implementation attempt (same day).**
> Done this round: #399 (one `preambleInsertionLine` for limits/high-water/skipped/expunged; after a raw HTML block the marker goes right before the H2, so its reader sees it; set/set/clear round-trips) and #400 (input ending inside an HTML comment or raw HTML block exits 2; see the write-gate spec).
> Deferred, with what was learned:
> 1. The review's two BLOCKERs stand: an unclosed comment or `<pre>` must not hide every later structural heading (W262 deliberately bounds comments at H1/H2/issue/archive headings, history #100), and fence classification must stay independent (`scanFences` is computed without HTML/comments; 73 call sites). Heading-level unification is therefore limited to *closed* raw HTML blocks.
> 2. Hiding raw HTML in `bodyVisibility` (the obvious #401 fix) was tried and reverted: it also erases a `<pre>` block as a **boundary** in criteria lists, so `1. 甲` / `<pre>…</pre>` / `2. 乙` stops raising W268 and `close --criteria-from-body` silently takes `乙` (tests/check/sentence-label-guard.test.ts, lexing.test.ts bug 4). The model #401 needs is three-way: a raw HTML block is neither a label nor criteria content, but it still ends a list. That is a change to `criteriaOccurrences`/`labelBlocksIn`, not to visibility alone; it needs its own design and golden audit (126 affected inputs).
> 3. The rule inventory the review lists (pipe rows never hidden; `-->` anywhere vs line start; structural-title exemptions; `rawUntilBlank`; `includeInlineTags`; precedence; bare `<pre`; cross-line code spans; size-scan and expunge-to visibility) is the input to that design.

Dogfood #399, #400 (input side), #401. Owner decision Q3′ (2026-12-18): unify visibility everywhere, the heading scan included.

## Problem

"Is this line Markdown structure, or text inside a fence / comment / raw HTML block?" is answered by several models that disagree:

| function | hides | callers |
|---|---|---|
| `scan()` (headings) / `scanSections` | fences | every parse |
| `fencedLines` / `scanFences` | fences | 59 + 14 calls |
| `bodyVisibility` | fences, HTML comments (line and inline) | 43 calls: labels, criteria, E107, W261 |
| `htmlBlockLines` / `markdownBlockMasks` / `archiveMasks` | fences, comments, raw HTML blocks (CommonMark types 1–7, CDATA, PI) | 27 calls: archive inventory, W266/W284, markers |
| `diagnosticVisibilityOf` | the above plus `<pre>/<script>/<style>/<textarea>`, by an iterative fixpoint of up to 8 passes | W268/W281/W290 |
| `physicalSectionLayout` | raw-HTML-aware headings | only when section-retirement syntax is present |

Consequences: `limits` writes its marker inside a raw HTML block where `limitsRecords` cannot see it (#399); body input that ends inside `<pre>` passes the fence-only input check and swallows `## 附录` (#400); `<pre>**验收判据**：fake</pre>` satisfies W261 and closes into the criteria cell with `</pre>` (#401); a `### Issue 9` inside `<pre>` is a real heading to `check` (E101/E111) but text to every Markdown reader.

Measured on the three real dogfood ledgers: the models disagree on **0** lines (no raw HTML or comment hides a heading, label or list there). In the golden corpus, raw HTML hides body-visible lines in 126 of 3,710 inputs and comments/raw HTML hide a scanned heading in 41; these are the deliberately adversarial cases, and they are where behaviour changes.

## Design

### The classifier

`src/line-kinds.ts` (new): `lineKinds(lines, options)` walks the lines once, in CommonMark block order, and returns, per line, one of

- `text`: Markdown structure is read here;
- `fence`: a fence delimiter or a line inside a fenced code block;
- `comment`: a line wholly inside an HTML comment (block or inline, multi-line);
- `html`: a line inside a raw HTML block (types 1, 3–7: `<pre>`/`<script>`/`<style>`/`<textarea>` to their close tag, `<?…?>`, `<!X…>`, `<![CDATA[…]]>`, block tags and lone tags to the next blank line);

plus, for `text` lines that hold an inline comment, the line's text with the comment removed (what `bodyVisibility.text` gives today), and the open state at the end (`undefined`, or the opener's line and kind), which is what an input check needs.

State machine, one pass: outside any block, a line that opens a fence enters `fence`; otherwise a line that starts an HTML block (`rawHtmlBlockEnd`, which already implements the seven start conditions and their end conditions) enters `html`/`comment` until its end condition; otherwise the line is `text`, and an unescaped `<!--` outside a code span opens an inline comment that runs to its `-->` (lines fully inside are `comment`). Inside an HTML block nothing else starts (CommonMark: a fence inside `<pre>` is HTML). This removes the fixpoint: the order of precedence is the scan order.

Kept deliberate rules from today's models (each has a test): the `### Issue N:` heading line never opens an inline comment from its title (#100); pipe-table rows do not open or close comments (bodyVisibility's rule); a comment opener inside a code span, including a multi-line one, is text; `inBody` fence rules (`scanFences(lines, true)`) unchanged.

Options: `scope: "ledger" | "body"` (the existing `inBody` difference only).

Cache: a `WeakMap` keyed by the lines array, as `archiveMasks` does, so every projection of one parse costs one pass.

### Projections (call sites unchanged in the first step)

- `fencedLines(lines, inBody)` → `kind === "fence"`.
- `bodyVisibility(lines, fenced)` → `hidden = kind !== "text"` (or text emptied by an inline comment), `text` as today. **Behaviour change**: raw HTML lines are hidden from labels, criteria, E107, W261, W290 (fixes #401).
- `htmlBlockLines` / `archiveMasks` → `{ fenced, rawHtml: kind === "html", comments: kind === "comment", commentOpeners }`.
- `diagnosticVisibilityOf` → the same projection (the 8-pass loop goes).
- `scan()` / `scanSections` headings → only `text` lines are headings. **Behaviour change**: a heading inside raw HTML or a multi-line comment is text (fixes the #401 heading case). `physicalSectionLayout` keeps its own selector logic but takes its masks from the classifier.
- Diagnostics that exist *because* structure can be hidden keep working from the same classifier: W266 (a hidden `## 附录`), W262 (an unclosed comment), W270 (unclosed fence), and a new message on the same codes for an unclosed raw HTML block (`<pre> at L120 is never closed; it hides N headings`), so hiding is loud, never silent.

### Writers that place text use the classifier

- Preamble markers (`limits`, `high-water`, `expunged`, `skipped`; one helper `preambleInsertionPoint` used by `writeLimitsMarker`, `writeHighWaterMark`, `setIdMarker`): directly before the first `text` H2, with a blank line before the marker when the previous line is not blank, so the marker never lands inside a block that the previous lines opened (#399). The readers (`limitsRecords`, id markers) use the same classifier, so a written marker is always read back; `limits` verifies it by reading back, and `--clear` finds every marker the reader sees.
- Body input (`normaliseBodyText`): the input's end state must be closed; otherwise exit 2 naming the opener (`--body-file ends inside <pre> opened at input L3`), the same check for fences, comments, raw HTML, CDATA and PIs (#400). The manifest seam checks call the same function.

### Steps

1. Add `lineKinds` with its own unit tests (CommonMark block-start table, the kept rules above).
2. Re-implement the projections on it; run the full suite and the golden corpus; audit every changed golden case (old vs new build) and classify each as the intended visibility change or a regression.
3. Fix the writers (#399) and the input check (#400) on it.
4. Later and optional: move hot call sites from the projections to `lineKinds` directly where it removes a second pass; no behaviour change.

## What does not change

- Fences: identical classification (the fence scanner is reused).
- Comments: identical, including inline and multi-line rules.
- Ledgers without raw HTML: byte-identical behaviour (the three real ledgers, measured).

## Tests

- #401 fixtures: `<pre>` fake criteria → W261 still fires, `criteriaItems` has no `</pre>`, `close --criteria-from-body` refuses; `<pre>2. fake</pre>` not an item, no W268/W281/W290; `<pre>**状态**：已修</pre>` no E107; `<pre>## 示例</pre>` and `<pre>### Issue 9</pre>` not headings (body accepts the former; no E101/E111 for the latter).
- #399: the `<div>` preamble fixture: marker outside the block, `check --json.limits` reflects it, set/set/clear returns the original bytes; same for `new --id`, `sync --expunged`, `sync --skipped`.
- #400: the input-side cases of the gate spec, via the classifier.
- Classifier unit tests: each HTML block type's start and end, nesting precedence (fence in `<pre>`, comment in `<pre>`, `<pre>` in a comment), inline comments across lines, the kept rules.
- Perf: `check` on the 17,600-item growth fixture within the growth gate; the 12,800-row `list --expand --with-body` benchmark under its budget.

## Cost and risk

Classifier ~200 lines replacing ~250 lines of overlapping passes. Risk is concentrated in step 2; the golden corpus (9,346 cases, 126 + 41 affected inputs) is the regression net, with a dual-build audit of every changed case.

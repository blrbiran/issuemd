# One heading model: only a code fence quotes structure

Dogfood #401, heading part (the body part shipped in `2026-12-19-raw-html-visibility-design.md`, whose § Next this replaces). Owner decision 2026-12-19: model B below; the #401 criterion 2 wording for headings is rewritten accordingly (approved).

> **Revised after independent review (same day).** Two blockers: (B1) the rendered-view mask opens a type-7 raw HTML block after a paragraph line (`para` / `<img src=x>` / `### Issue 9` masks the heading, which renders), so W292 on top of it would be a false integrity warning; (B2) for a ledger with a retirement slot the *main* parse already takes its sections from `physicalSectionLayout`, which hides raw HTML and comments. Important: more heading filters (`stray-appendix.ts`, `size-scan.ts`, `adopt.ts`'s status scope), `physicalSectionLayout`'s comment skip also guarded `KEPT_BODY_END`, slot-shaped lines in a comment would become ordinary selectable H3s, `hiddenAppendixHeadings` relied on "a masked block cannot contain a visible heading", one cause was reported twice (W292 + W266). The decisions below are the revised ones; the review's simpler alternative (one heading source, post-processed) is adopted as D1.

## Problem

"Is this line a section heading?" has several answers in one ledger:

| view | hides a heading in a fence | in raw HTML | in a comment |
|---|---|---|---|
| main parse `scan`/`scanSections` (`list`, `show`, `read FILE TITLE`, `isLedger`, `adopt`, E1xx) | yes | no | no |
| `parseLedger` `visibleTop` (状态口径 sections) | yes | yes | yes |
| `parseLedger` comment boundaries (W262 scopes) | yes | yes | no |
| `computeArchiveInventory`, `sectionOwners` (`archiveMasks`) | yes | yes | yes |
| `physicalSectionLayout` (ledgers with a retirement slot) | yes | yes | yes, except an opener line |
| body input `normaliseBodyText` | yes | no | no |

Measured on golden inputs: 41 hold a heading that the archive views hide and the main parse does not; 21 of them hide a structural one. `95ac3d1d`: one unclosed `<pre>` makes W266 say `## 附录` is hidden while the main parse still lists Issue 3 and Issue 4 below the same `<pre>` as open issues. The three real ledgers (issuemd and cafe dogfood, `docs/spec.md`) hold no raw HTML block and no hidden heading.

## Decision: model B

**A heading is structure exactly when it is an ATX heading outside a code fence.** Raw HTML blocks and HTML comments never hide structure. This is already the main parse, the body input gate, and the W262 comment model ("a comment stays open at most to the next section, issue heading or archive boundary"); the views that disagree are brought to it.

Rejected: model A (follow rendering — headings in raw HTML or comments are text). A stray `<pre>` or `<!--` would delete issues and sections from every read (`95ac3d1d`, `28075d7d`, `7fb98326` are exactly that), so A needs a bounding rule for unclosed blocks that itself departs from rendering, plus changes to the main parse, `read`, `isLedger`, `adopt` and body input. It buys only `<pre>## 示例</pre>` as body input, which a code fence already expresses and no real ledger has used.

Why fences and not HTML: a fence is the documented way to quote an example, it is unambiguous, and an unclosed one is W270; raw HTML has seven block types with different end rules, and comments are issuemd's own marker syntax.

### D0. The rendered-view mask follows CommonMark on type 7

`markdownBlockMasks` carries one boolean, "the previous line is paragraph text", so a type-7 start (a lone complete tag, a custom element) does not open a raw HTML block after a paragraph line, as the body walk already does (`walkBody`). It also records each raw HTML block's opening line and tag (`rawOpeners`, like `commentOpeners`), so diagnostics need not infer blocks from runs of masked lines. This corrects today's archive views on their own.

### D1. One heading source

`ledger.sections` (from `scanSections`, fence-only) is the only list of headings. `physicalSectionLayout` no longer runs its own heading loop: it takes the `scan` headings and post-processes them — drops headings inside verified v3 kept-body frames (`frozenThrough`), marks managed retirement slots. Slot recognition still requires the slot line to be visible in rendering (the retirement spec's eligibility rule: a slot is authority); a slot-shaped heading that is not a managed slot (for example inside a comment) is a protected boundary (`managed: "appendix"` in `section-claims.ts`), never a user section. `KEPT_BODY_END` and other content lines keep the full masks.

Callers that filtered headings through masks read `ledger.sections` (or the physical layout's sections) as they are: `parseLedger` (`visibleTop` for status sections, comment boundaries), `sectionOwners`, `computeArchiveInventory`, `stray-appendix.ts` (W284 runs, `appendixIntroEnd`). `size-scan.ts`, a fourth heading scanner that followed rendering, is deleted; size sections come from the same `scan` (an unclosed fence still makes them incomplete).

Kept on purpose: `adopt`'s status-declaration scope (quoted status examples in 状态口径 stay content during migration); content masks (pointer markers, payloads, criteria-items frames, evidence, status markers).

Behaviour change to note: in a ledger with a retirement slot, a heading inside raw HTML or a comment now bounds issue bodies and sections as in every other ledger.

### D2. Archive frames and the appendix under a comment or raw HTML

A kept-body heading `### #N …（已关闭，正文保留）` under 附录 is a section boundary whatever wraps it (D1). Whether it is a usable frame stays the job of `locateArchivePayload`, which already refuses a frame whose heading or header markers are hidden ("archive heading is hidden inside a literal block"); `reopen`, `prune`, `close`, `expunge`, `drop`, criteria reads keep refusing or skipping it as today (every consumer already handles a missing range). `check`'s per-line W250–W253 stay off for a render-hidden frame heading (`isVisible`): W262/W292 and the frame refusal speak for it.

`hiddenArchives` (W269 "kept-body archive heading is hidden by …", `hiddenArchiveRefusal`) keeps only frame-shaped lines that are not structure: fenced ones.

`hiddenAppendixHeadings` is rewritten: a fenced `## 附录` keeps today's rule (refused when no structural 附录 exists, or when an unclosed fence swallows it); any other `## 附录` is structural and is refused for archive writes exactly when it is hidden in rendering (writing frames into a hidden region would produce markers every marker scan ignores). W266's hidden variant is therefore only ever about a fenced 附录; a render-hidden structural one is reported by W262/W292 (no double report).

Span writers (`section --to-archive`, `drop`, `prune`, `expunge`) already refuse a span whose boundary sits inside an unclosed fence, comment or raw HTML block; the golden audit checks every such refusal still refuses.

### D3. Say when rendering disagrees

One message shape for both causes, naming the hidden structural headings (at most 3, then `and N more`), at the opening line of the block:

- **W292** (new, integrity), raw HTML: `raw HTML block <pre> hides L70 "### Issue 3: …" from rendering, but it is still structure to issuemd. Quote examples in a code fence, or close the block before it`; for a block that a blank line ends (types 6–7) the hint is `put a blank line before it`.
- **W262** (existing, integrity), comment: when the open comment hides structural headings, its message names them the same way (`Unclosed HTML comment hides L… from rendering; …close it with a line starting with --> before it`); at EOF it keeps today's text.

Structural headings here: H1/H2, `### Issue N:` under 正文, any H3 under 附录. Messages name other lines only (location-free rule).

### D4. Body input

Unchanged: a heading line outside a fence is refused; inside raw HTML or a comment the message already points to a code fence.

### Not changed

Fence-only structure vs the HTML-aware body view for labels and criteria (previous spec D1): they differ only on a fence delimiter inside raw HTML, which W270 and the input gate report. Content masks (pointer markers, payload, criteria-items frames, evidence, status markers) keep reading comments and raw HTML as hiding.

## #401 criterion 2 (rewritten, owner-approved)

Old: "`<pre>## 示例</pre>` 与 `<pre>### Issue 9</pre>` 不再被当作标题（合法 body 可写入，手工台账不报 E101/E111）".

New: "raw HTML 或注释里的 `##`/`### Issue N:` 不会被静默改读：正文输入拒绝并提示改用代码围栏；手写进台账的仍按结构读取，并由 W292（raw HTML）或 W262（注释）在块的起始行点名被遮住的标题；所有视图（list/show/check/read/归档清单）对同一行给出同一判定。"

## Tests

- Unit: a heading in raw HTML and in a comment is a section for `archiveInventory`, `sectionOwners`, `physicalSectionLayout` (with a retirement slot present) and `parseLedger` status sections, as for `scanSections`. Mask: `para` / `<img src=x>` / `### Issue 9` hides nothing; after a blank line it does.
- A slot-shaped H3 inside a comment is not retire-able or selectable.
- CLI: `95ac3d1d`-shape (unclosed `<pre>` before Issue 3/4 and 附录): `check` lists Issue 3/4, reports W292 at the `<pre>` line naming them, `--strict` 3; archive write refuses (the structural 附录 is hidden in rendering). `<div>note</div>` directly above `## 附录` → W292 mentions the blank line. A kept body in `<!-- … -->`: W262, `reopen`/`prune` refuse with the frame reason, no W269. A fenced kept body: W269 as today.
- Location-free guard covers W292 and the new W262 text.
- Golden: every changed case audited old vs new build (posix and win32) with `golden.mjs audit`, classified D1–D3.

## Tooling (same round)

`scripts/golden.mjs` gains the audit and re-record steps that so far lived in throwaway scripts: `audit OLD NEW (--only IDS | --report FILE) --out DIR` replays both builds (posix and win32) and writes a full unified diff per differing case plus a summary; `record … --rebless-retired` re-records retired cases (observed = expected, faithful) instead of refusing, for a reviewed, owner-approved criteria rewrite only.

## Implementation notes (found while implementing)

- `adopt`: the status-scope heading filter is gone (one heading source). A source whose raw HTML or comment hides structural headings is refused (`refusing to convert: a raw HTML block at source L… hides L… "## …" from rendering; quote examples in a code fence …`): converting would pick one of two readings. A fenced example converts as before.
- Preamble writers (`preambleInsertionLine`, the relations block): when the first H2 is hidden in a raw HTML block, the preamble ends before the block's opener (`preambleEnd`), so nothing lands inside the block.
- `locateSection` (section move/drop): a range that ends while a fence, comment or raw HTML block is still open is refused (`it ends inside an unclosed fence, comment or HTML block`) even when no heading inside the range is hidden: the next heading now ends the range, and moving it would cut the block in two (review I2).
- `locateArchivePayload` names the mask: `archive heading is hidden by a code fence | raw HTML | an HTML comment`.
- Messages avoid `issuemd <word>` so the skill-doc command lint does not read them as commands: `…, but it is still structure to issuemd.`

## Revisions from the golden audit (same day)

- **One fence rule.** `scan` used a margin-free fence while every whole-ledger view used `fencedLines(lines, true)`, which also sees a fence indented into a list item. `scan` now reads the same cached fence scan (`scanHeadings(lines)` over `plainBodyFences`), so `read FILE 附录` and `check` no longer disagree on `  ## 附录` inside a list-item fence (golden `a16d7d79`: W266 duplicate + W270 before, one appendix and #4's full body after). Measured: 0 additional golden changes, 4 fewer. W240 keeps its documented scope (hashes in list-item fences are verified) through an explicit margin-free scan.
- **A frame is authority (like a managed slot).** A kept-body heading under a comment or raw HTML is a section boundary but not a frame: it stays out of `archives` and in `hiddenArchives` with its mask, so `show`/`reopen`/`prune` refuse with today's reasons and an example frame in `<pre>` cannot make the real frame ambiguous (golden `24297ea8`). `check` reports it once: W269 only for a fenced frame, W262/W292 for a comment or raw HTML one.
- **Section moves:** the refusal checks the real document: the heading that ends the range is hidden by an open comment or raw HTML block → `an unclosed comment or HTML block in it hides L88 ('### 下一节') from rendering; close it first`. (Probing the range on its own refused a trailing `<div>` at EOF: golden `769b8abb`.)
- **Hidden appendix reason** for a structural 附录: `## 附录 at L76 is hidden from rendering by an open comment or raw HTML block above it; close that block before it, then retry`.
- **Diagnostic identity:** W262/W292 are keyed by code (and id) alone; the named headings are detail, so a write that changes which headings an existing open block hides does not list the block as new.

## Code review (independent, same day)

Fixed: a comment opened on a table row (masked, but invisible to the W262 scan) made an archive write refuse with no check line — W266 now covers a hidden structural 附录 that W262/W292 do not name; `preambleEnd` also walks back over a comment that hides the first H2 (relate refused before); the type-7 paragraph flag is not set by a thematic break, a setext underline or indented code; a heading under both an open comment and a raw HTML block is the comment's (W262), not W292's; adopt's other fence uses take the same list-aware fence as `scan`; `renderHiddenStructure` returns early without any opener.

Accepted: W262/W292 identity is the code alone, so a write that closes one block and opens another (count unchanged) is not "introduced" (the gate is a multiset count; `check` still reports the new block). Retirement-shaped ledgers with backticks use code-span-aware masks for W292/archive refusal while W262 naming uses the plain masks: a rare naming difference, no structural one.

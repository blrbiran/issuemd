/**
 * Markdown heading scanner — the engine behind every read-path command.
 *
 * Instead of building a full CommonMark AST we walk the source line by line
 * and recognize only what `lilmd` actually needs: ATX headings and fenced code
 * blocks (so `#` inside code doesn't count as a heading).
 *
 * Numbers on MDN content (see BENCHMARK.md): ~180 MB/s end-to-end on a
 * 10 MB fixture, roughly 7x faster than markdown-it and ~1000x faster than
 * mdast-util-from-markdown while returning the exact same section.
 *
 * Deliberate limitations:
 * - Setext headings (`===` / `---` underlines) are NOT recognized. lilmd is
 *   aimed at agent-authored markdown where ATX is ubiquitous.
 * - HTML blocks are not detected. A `<pre>` containing an ATX-looking line
 *   would be misread as a heading. That's an acceptable tradeoff for 100x
 *   speed; a future `--strict` flag could hand off to markdown-it.
 * - Fenced code blocks *inside a list item* that are indented 4+ spaces are
 *   not recognized as fences — we only look at the first 3 columns for the
 *   fence opener. A `# fake` line inside such a block would be scanned as a
 *   heading. Rare in practice; document-your-way-out rather than fix.
 * - An unclosed fence at EOF leaves the scanner in "still in fence" state
 *   to the end of the file, so any `#`-looking lines after it are ignored.
 *   That's the conservative choice — prefer under-counting to over-counting.
 */

import { testStage } from "./io.js";
import { noteProjection } from "./ledger-facts.js";

const THEMATIC_BREAK = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
export const isThematicBreak = (line: string): boolean => THEMATIC_BREAK.test(line);

export const HTML_BLOCK_TAGS = new Set([
  "address", "article", "aside", "base", "basefont", "blockquote", "body", "caption", "center", "col", "colgroup",
  "dd", "details", "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
  "frame", "frameset", "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hr", "html", "iframe",
  "legend", "li", "link", "main", "menu", "menuitem", "meta", "nav", "noframes", "ol", "optgroup", "option",
  "p", "param", "pre", "script", "search", "section", "style", "summary", "table", "tbody", "td", "textarea",
  "tfoot", "th", "thead", "title", "tr", "track", "ul",
]);

/** Raw HTML block openers other than comments. `null` means it ends on this line (types 1-5 only). */
export function rawHtmlBlockEnd(line: string, literalOnly = false): RegExp | "blank" | null | undefined {
  const literal = /^ {0,3}<(pre|script|style|textarea)(?=[ \t>]|$)/i.exec(line);
  const end = literal ? new RegExp(`</${literal[1]}\\s*>`, "i")
    : /^ {0,3}<!\[CDATA\[/.test(line) ? /\]\]>/
    : /^ {0,3}<\?/.test(line) ? /\?>/
    : /^ {0,3}<![A-Z]/.test(line) ? />/
    : undefined;
  if (end) return end.test(line) ? null : end;
  if (literalOnly) return undefined;
  const tag = /^ {0,3}<(\/)?([a-z][a-z0-9-]*)(?=[ \t/>]|$)/i.exec(line);
  if (!tag) return undefined;
  const name = tag[2]!.toLowerCase();
  // CommonMark type 6: a block tag runs to the next blank line, even when its
  // own closing tag is on the same line (`<div>x</div>` then `## 附录` is raw).
  if (HTML_BLOCK_TAGS.has(name)) return "blank";
  return name.includes("-") || /^ {0,3}<\/?[a-z][a-z0-9:-]*(?:[ \t]+[^<>]*)?\/?>[ \t]*$/i.test(line) ? "blank" : undefined;
}

/** Ranges of inline tags, honoring quoted `>` in attributes. */
export function htmlTagSpans(line: string, requireClosed = false): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (let at = 0; at < line.length; at++) {
    at = line.indexOf("<", at);
    if (at < 0) break;
    if (!/[A-Za-z/]/.test(line[at + 1] ?? "")) continue;
    let quote = "";
    let end = at + 1;
    for (; end < line.length; end++) {
      const char = line[end]!;
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === "'" || char === '"') {
        quote = char;
      } else if (char === ">" || (requireClosed && char === "<")) {
        break;
      }
    }
    // Write guards can conservatively mask a broken tag to EOF, but an
    // unterminated tag cannot own delimiters in Markdown prose.
    if (requireClosed && line[end] !== ">") { at = end - 1; continue; }
    spans.push({ start: at, end: Math.min(end + 1, line.length) });
    if (end < line.length) at = end;
    else break;
  }
  return spans;
}

/** Markdown indentation advances tabs to the next multiple of four columns. */
function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === " ") width++;
    else if (char === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

export type Heading = {
  /** 1..6 */
  level: number;
  /** Heading text with trailing closing hashes stripped. */
  title: string;
  /** 1-indexed line number. */
  line: number;
};

/**
 * Return every ATX heading in `src`, in document order.
 * Runs in a single pass; O(n) in source length, O(headings) in space.
 */
export function scan(src: string, outsideFence?: (line: number) => void): Heading[] {
  return scanDocument(src, outsideFence).headings;
}

/** `scan`, plus the line of a fence left open at the end (the size report's "sections complete"). */
export function scanDocument(src: string, outsideFence?: (line: number) => void): { headings: Heading[]; unclosedFence?: number } {
  // A UTF-8 BOM is an encoding marker, not content; without this the first
  // heading is invisible and the file appears to have none.
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

  const out: Heading[] = [];
  const len = src.length;

  let i = 0;
  let lineNo = 0;

  // Fence state: when inFence is true every line is ignored until we see a
  // matching closing fence (same char, length >= opening length).
  let inFence = false;
  let fenceChar = 0; // charCode of ` or ~
  let fenceLen = 0;
  let fenceLine = 0;

  while (i <= len) {
    // Slice one line without the trailing newline. A trailing \r from CRLF
    // is stripped below.
    const start = i;
    while (i < len && src.charCodeAt(i) !== 10 /* \n */) i++;
    let line = src.slice(start, i);
    if (line.length > 0 && line.charCodeAt(line.length - 1) === 13 /* \r */) {
      line = line.slice(0, line.length - 1);
    }
    lineNo++;

    const fence = matchFence(line);
    if (fence) {
      if (!inFence && !(fence.char === 96 && fence.rest.includes("`"))) {
        inFence = true;
        fenceChar = fence.char;
        fenceLen = fence.len;
        fenceLine = lineNo;
      } else if (inFence && fence.char === fenceChar && fence.len >= fenceLen && /^[ \t]*$/.test(fence.rest)) {
        inFence = false;
      }
    } else if (!inFence) {
      outsideFence?.(lineNo);
      const h = matchHeading(line, lineNo);
      if (h) out.push(h);
    }

    if (i >= len) break;
    i++; // skip the \n
  }

  return inFence ? { headings: out, unclosedFence: fenceLine } : { headings: out };
}

/**
 * If `line` opens or closes a fenced code block, return the fence char code
 * (` or ~) and the number of fence characters. Otherwise null.
 *
 * A fence is 0–3 spaces, then 3+ of a single fence char, then optional info
 * string. The caller uses the remaining text to distinguish a closer from
 * a fence-like line inside the block.
 */
function matchFence(line: string): { char: number; len: number; rest: string } | null {
  // Skip up to 3 leading spaces.
  let p = 0;
  while (p < 3 && line.charCodeAt(p) === 32) p++;
  const ch = line.charCodeAt(p);
  if (ch !== 96 /* ` */ && ch !== 126 /* ~ */) return null;
  let run = 0;
  while (line.charCodeAt(p + run) === ch) run++;
  if (run < 3) return null;
  return { char: ch, len: run, rest: line.slice(p + run) };
}

/**
 * If `line` is an ATX heading, return it. Otherwise null.
 *
 * Rules (CommonMark, simplified):
 * - 0–3 spaces of indent
 * - 1–6 `#`
 * - EITHER end-of-line OR a space/tab followed by content
 * - optional closing sequence: whitespace + trailing `#`s (stripped)
 */
export function matchHeading(line: string, lineNo: number): Heading | null {
  // Skip up to 3 leading spaces.
  let p = 0;
  while (p < 3 && line.charCodeAt(p) === 32) p++;
  if (line.charCodeAt(p) !== 35 /* # */) return null;

  let hashes = 0;
  while (line.charCodeAt(p + hashes) === 35) hashes++;
  if (hashes < 1 || hashes > 6) return null;

  const after = p + hashes;
  const afterCh = line.charCodeAt(after);

  // After the hashes we need either end-of-line or a space/tab. Anything else
  // (including `#` which is caught above by the hashes loop) disqualifies.
  if (after < line.length && afterCh !== 32 && afterCh !== 9 /* \t */) {
    return null;
  }

  // Trim leading whitespace of content and trailing whitespace + closing #s.
  let contentStart = after;
  while (
    contentStart < line.length &&
    (line.charCodeAt(contentStart) === 32 || line.charCodeAt(contentStart) === 9)
  ) {
    contentStart++;
  }

  let end = line.length;
  // Trim trailing whitespace first.
  while (
    end > contentStart &&
    (line.charCodeAt(end - 1) === 32 || line.charCodeAt(end - 1) === 9)
  ) {
    end--;
  }
  // Strip closing `#`s only if they are preceded by whitespace (CommonMark
  // requires the closing sequence to be separated from the content).
  let closing = end;
  while (closing > contentStart && line.charCodeAt(closing - 1) === 35) closing--;
  if (
    closing < end &&
    (closing === contentStart ||
      line.charCodeAt(closing - 1) === 32 ||
      line.charCodeAt(closing - 1) === 9)
  ) {
    end = closing;
    while (
      end > contentStart &&
      (line.charCodeAt(end - 1) === 32 || line.charCodeAt(end - 1) === 9)
    ) {
      end--;
    }
  }

  const title = line.slice(contentStart, end);
  return { level: hashes, title, line: lineNo };
}

/**
 * `true` for every 0-based line index that is *inside* or *is* a fence
 * (delimiters included). Both the criteria extractor and the controlled-block
 * rewriter must ignore fenced lookalikes: a code block in an issue body or the
 * appendix can legitimately contain `**验收判据**：…` or a marker pair.
 *
 * Body consumers also recognize fences relative to a list item's content margin.
 * A standalone indented code block does not open a fence.
 */
export type FenceScan = { fenced: boolean[]; unclosed?: { line: number } };

type TopLevelFence = { char: string; length: number };

export function openTopLevelFence(line: string): TopLevelFence | undefined {
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!open) return undefined;
  const mark = open[1]!;
  return mark.startsWith("`") && line.slice(open[0].length).includes("`") ? undefined : { char: mark[0]!, length: mark.length };
}

export function closesTopLevelFence(line: string, fence: TopLevelFence): boolean {
  const mark = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
  return mark !== undefined && mark[0] === fence.char && mark.length >= fence.length;
}

const leadingFence = /^[ \t]*(?:```|~~~)/;

export function mayContainFence(lines: readonly string[]): boolean {
  return lines.some((line) => leadingFence.test(line));
}

/** Scan fence masks and retain the opener of a fence left open at the range end. */
export function scanFences(lines: string[], inBody = false, ignored: boolean[] = []): FenceScan {
  testStage("fence-scan-request");
  const fenced = new Array<boolean>(lines.length).fill(false);
  // With fresh fence state, neither list indentation nor a mask can open a
  // fence if every line lacks a delimiter.
  if (!mayContainFence(lines)) return { fenced };
  testStage("scan-fences");
  let fence: { char: string; len: number; margin: number; line: number } | undefined;
  let listMargin = 0;
  for (let index = 0; index < lines.length; index++) {
    if (ignored[index]) continue;
    const line = lines[index]!;
    const leading = /^[ \t]*/.exec(line)![0];
    const indent = indentWidth(leading);
    const text = line.slice(leading.length);
    if (fence && fence.margin > indent && text) fence = undefined;
    if (!fence && inBody && text && indent < listMargin) listMargin = 0;
    const margin = fence?.margin ?? listMargin;
    const delimiter = indent >= margin && indent - margin <= 3 ? /^(`{3,}|~{3,})([\s\S]*)$/.exec(text) : null;
    if (!fence) {
      if (delimiter && !(delimiter[1]!.startsWith("`") && delimiter[2]!.includes("`"))) {
        fence = { char: delimiter[1]![0]!, len: delimiter[1]!.length, margin, line: index + 1 };
        fenced[index] = true;
      } else if (inBody && indent - listMargin <= 3) {
        const item = /^(?:[-*+]|\d{1,9}[.)])( {1,4})(?=\S)/.exec(text);
        if (item) listMargin = indent + item[0].length;
      }
      continue;
    }
    fenced[index] = true;
    if (delimiter && delimiter[1]![0] === fence.char &&
        delimiter[1]!.length >= fence.len && /^[ \t]*$/.test(delimiter[2]!)) {
      fence = undefined;
    }
  }
  return { fenced, ...(fence ? { unclosed: { line: fence.line } } : {}) };
}

const fencedCache = new WeakMap<readonly string[], FenceScan>();
/**
 * The plain fence scan, the structural one the ledger heading scan agrees
 * with: a fence delimiter is a fence wherever it is, raw HTML included. The
 * body semantics (labels, criteria) read `bodyFences` instead.
 */
export function fencedLines(lines: string[], inBody = false): boolean[] {
  // One shared `inBody` derivation per array (round 60).
  if (!inBody) return scanFences(lines, inBody).fenced;
  return plainBodyFences(lines).fenced;
}

/** The body view's fences: HTML-aware (a delimiter inside raw HTML is HTML), once per array. */
export function bodyFences(lines: string[]): boolean[] {
  return bodyView(lines).scan.fenced;
}

/**
 * The body view of one lines array (2026-12-19, #401): fences, comments and
 * raw HTML blocks from one walk in CommonMark order, cached per array. A body
 * without a raw HTML block start keeps the plain fence scan and today's
 * comment pass (`html` all false), so ledgers without HTML pay nothing.
 * Structural checks (W270, the input gate, `scanFences` itself) keep the
 * plain scan: the ledger heading scan does not know HTML either.
 */
// Only the fences and whether the body has raw HTML are cached, like the
// plain scan; visibility is walked per call (cached per array only by
// body-scope's visibilityOf), so a caller that edits an array in place after
// reading its fences never gets a visibility shorter than the array.
type BodyView = { scan: FenceScan; walked: boolean };
const bodyViews = new WeakMap<readonly string[], BodyView>();
const HTML_BLOCK_START = /^ {0,3}<(?:[A-Za-z/?]|![A-Za-z[])/;

/** The plain (HTML-unaware) body fence scan, once per array; it is also the body view's when the body has no raw HTML. */
export function plainBodyFences(lines: string[]): FenceScan {
  let scan = fencedCache.get(lines);
  if (!scan) {
    noteProjection("fencedLines");
    scan = scanFences(lines, true);
    fencedCache.set(lines, scan);
  }
  return scan;
}

export function bodyView(lines: string[]): BodyView {
  let view = bodyViews.get(lines);
  if (!view) {
    if (lines.some((line) => HTML_BLOCK_START.test(line))) {
      const walked = walkBody(lines);
      view = { scan: { fenced: walked.fenced, ...(walked.unclosed ? { unclosed: walked.unclosed } : {}) }, walked: true };
    } else {
      view = { scan: plainBodyFences(lines), walked: false };
    }
    bodyViews.set(lines, view);
  }
  return view;
}

/** True when the last line leaves a code fence open in the given context. */
export function endsInFence(lines: string[], inBody = false): boolean {
  testStage("ends-in-fence");
  return scanFences(lines, inBody).unclosed !== undefined;
}

/**
 * Whether `line`, written after `head` and one blank line, would land in a
 * fence under either reading: the structure's (document) or the bodies'
 * (list margins, where an outdented ``` reopens a fence at column 0). A list
 * fence that the outdented line itself closes does not swallow it.
 */
export function fencedAfter(head: string[], line: string): boolean {
  const probe = [...head, "", line];
  return scanFences(probe, false).fenced.at(-1) === true || scanFences(probe, true).fenced.at(-1) === true;
}

export function isEscapedMarkdownChar(text: string, at: number): boolean {
  let slashes = 0;
  for (let cursor = at - 1; cursor >= 0 && text[cursor] === "\\"; cursor--) slashes++;
  return slashes % 2 === 1;
}

/**
 * The `<!--` on a line that stays open past the line end, or -1. Every usable
 * opener counts, not only the first: `<!-- a --> b <!--` leaves a comment
 * open in the rendered HTML (CommonMark's AST ends that type-2 block on its
 * own line; the raw `<!--` it emits still hides what follows on the page).
 * `skip` rejects openers that are text (escaped, inside code).
 */
export function unclosedCommentOpener(line: string, skip: (at: number) => boolean): number {
  let open = line.indexOf("<!--");
  while (open >= 0) {
    if (skip(open)) {
      open = line.indexOf("<!--", open + 4);
      continue;
    }
    const close = line.indexOf("-->", open + 4);
    if (close < 0) return open;
    open = line.indexOf("<!--", close + 3);
  }
  return -1;
}

/** Same-line Markdown code spans delimited by equal backtick runs. */
export function inlineCodeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  if (!text.includes("`")) return ranges;
  const ticks = [...text.matchAll(/`+/g)];
  // next[i]: the first later run of the same length (the closer an opener at
  // i would take), built in one backward pass: O(t), not O(t²) (round 68).
  const next: number[] = Array(ticks.length).fill(-1);
  const lastOfLength = new Map<number, number>();
  for (let index = ticks.length - 1; index >= 0; index--) {
    const length = ticks[index]![0].length;
    next[index] = lastOfLength.get(length) ?? -1;
    lastOfLength.set(length, index);
  }
  for (let at = 0; at < ticks.length; at++) {
    const opening = ticks[at]!;
    if (isEscapedMarkdownChar(text, opening.index!)) continue;
    const closingAt = next[at]!;
    if (closingAt < 0) continue;
    const closing = ticks[closingAt]!;
    ranges.push([opening.index!, closing.index! + closing[0].length]);
    at = closingAt;
  }
  return ranges;
}

const ORDERED_ITEM = /^ {0,3}\d{1,9}[.)][ \t]+/;
const LIST_ITEM = /^[ \t]*(?:(\d{1,9})[.)]|[-+*])([ \t]+)(?=\S)/;
const BLOCK_BREAK = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$)/;

/**
 * Lines whose ordered marker (`2.`, `10)`, any number) starts a list item,
 * in one forward pass over list containers. Only `1.` may interrupt a
 * paragraph inside the innermost open item; a marker left of that item's
 * content margin leaves it, so it starts an item whatever its number
 * (`1. run` / `2. commit` are two items; `1. run` / `   2. commit` is one
 * paragraph). `gap(index)` marks lines that end a paragraph (blank, fenced,
 * masked). Approximates CommonMark containers by columns.
 */
export function orderedItemStarts(lines: string[], gap: (index: number) => boolean): Uint8Array {
  const starts = new Uint8Array(lines.length);
  const margins: number[] = [];
  let paragraph = false;
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!;
    if (gap(index)) {
      paragraph = false;
      continue;
    }
    const indent = indentWidth(text);
    let matched = margins.length;
    while (matched > 0 && indent < margins[matched - 1]!) matched--;
    const item = LIST_ITEM.exec(text);
    if (item && indent - (matched > 0 ? margins[matched - 1]! : 0) <= 3 && !BLOCK_BREAK.test(text)) {
      const interrupts = paragraph && matched === margins.length;
      if (!interrupts || item[1] === undefined || Number(item[1]) === 1) {
        const marker = item[0].trimStart().length - item[2]!.length;
        margins.length = matched;
        margins.push(indent + marker + (item[2]!.length > 4 ? 1 : item[2]!.length));
        if (item[1] !== undefined) starts[index] = 1;
        paragraph = true;
        continue;
      }
    }
    if (BLOCK_BREAK.test(text)) {
      margins.length = matched;
      paragraph = false;
      continue;
    }
    // A lazy line continues an open paragraph; after a break it leaves the
    // items whose content margin it does not reach.
    if (!paragraph) margins.length = matched;
    paragraph = true;
  }
  return starts;
}

type CodeSpanEnd = { line: number; end: number };

/**
 * Possible code spans, indexed by opening line and column. A mixed Markdown
 * scanner can choose only visible openers, so backticks already inside a
 * comment or an HTML block never claim later lines as code.
 */
export function inlineCodeSpanEnds(
  lines: string[], fenced: boolean[], includeHeadings = false, provisionalHeading?: (text: string) => boolean,
): Map<number, Map<number, CodeSpanEnd>> {
  const spans = new Map<number, Map<number, CodeSpanEnd>>();
  let paragraph: { line: number; start: number; length: number }[] = [];
  let itemStarts: Uint8Array | undefined;
  const flush = () => {
    const next = new Map<number, CodeSpanEnd>();
    for (let at = paragraph.length - 1; at >= 0; at--) {
      const { line, start, length } = paragraph[at]!;
      const closing = next.get(length);
      if (closing && !isEscapedMarkdownChar(lines[line]!, start)) {
        const columns = spans.get(line) ?? new Map<number, CodeSpanEnd>();
        columns.set(start, closing);
        spans.set(line, columns);
      }
      next.set(length, { line, end: start + length });
    }
    paragraph = [];
  };
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    // With nothing pending, a line without a backtick can only flush an empty
    // paragraph: a no-op, so skip its three block tests (round 68).
    if (paragraph.length === 0 && !text.includes("`")) continue;
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(text) && !provisionalHeading?.(text);
    const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text);
    const listItem = /^ {0,3}(?:[-+*]|1[.)])[ \t]+/.test(text) ||
      (paragraph.length > 0 && ORDERED_ITEM.test(text) &&
        (itemStarts ??= orderedItemStarts(lines, (index) => fenced[index] || lines[index]!.trim() === ""))[line] === 1);
    if (fenced[line] || text.trim() === "" || thematicBreak || (heading && !includeHeadings)) {
      flush();
      continue;
    }
    if (listItem || heading) flush();
    for (const tick of text.matchAll(/`+/g)) paragraph.push({ line, start: tick.index!, length: tick[0].length });
    if (heading) flush();
  }
  flush();
  return spans;
}

/** Source ranges covered by inline code spans that cross one or more lines. */
export function multilineInlineCodeRanges(lines: string[], fenced: boolean[]): Map<number, [number, number][]> {
  return documentCodeSpanRanges(lines, fenced, false);
}

/** All spans in paragraph order; a cross-line closer cannot open a same-line span. */
export function inlineCodeRangesInDocument(lines: string[], masked: boolean[]): Map<number, [number, number][]> {
  return documentCodeSpanRanges(lines, masked, true);
}

function documentCodeSpanRanges(lines: string[], masked: boolean[], includeSameLine: boolean): Map<number, [number, number][]> {
  const candidates = inlineCodeSpanEnds(lines, masked, includeSameLine);
  const ranges = new Map<number, [number, number][]>();
  const add = (line: number, start: number, end: number) => {
    const current = ranges.get(line) ?? [];
    current.push([start, end]);
    ranges.set(line, current);
  };
  let through: CodeSpanEnd | undefined;
  // Only an opening line can start a span: visit those, in line order, instead
  // of every line of the document (round 68).
  for (const line of [...candidates.keys()].sort((a, b) => a - b)) {
    const text = lines[line]!;
    if (through && line < through.line) continue;
    let tags: ReturnType<typeof htmlTagSpans> | undefined;
    for (const tick of text.matchAll(/`+/g)) {
      const start = tick.index!;
      if (through && (line < through.line || (line === through.line && start < through.end))) continue;
      const end = candidates.get(line)!.get(start);
      if (!end) continue;
      // A tag owns the backticks in its attributes, unless a span that
      // started before the tag already consumed them as literal code.
      if (includeSameLine && text.includes("<") &&
        (tags ??= htmlTagSpans(text, true)).some((tag) => tag.start < start && start < tag.end)) continue;
      through = end;
      if (end.line === line) {
        if (includeSameLine) add(line, start, end.end);
        continue;
      }
      add(line, start, text.length);
      for (let inner = line + 1; inner < end.line; inner++) add(inner, 0, lines[inner]!.length);
      add(end.line, 0, end.end);
    }
  }
  return ranges;
}

/**
 * A line-level view of one issue body; raw lines are never changed. `hidden`:
 * the line is no Markdown structure or text (inside a comment or a raw HTML
 * block). `html`: inside a raw HTML block, which is an opaque paragraph: it
 * holds no label, item or criteria text, but it ends a list (#401).
 */
export type BodyVisibility = { hidden: boolean[]; text: string[]; html: boolean[] };
export function bodyVisibility(lines: string[], fenced: boolean[]): BodyVisibility {
  const view = bodyView(lines);
  if (!view.walked) return { ...visibilityPass(lines, fenced), html: Array(lines.length).fill(false) as boolean[] };
  // The body view's own fences give its own view; any other mask (the plain
  // scan, a slice) is the fence layer of a walk that still reads raw HTML.
  return walkBody(lines, fenced === view.scan.fenced ? undefined : fenced).visibility;
}

/**
 * Per line, whether a comment opened on an earlier line is still open where
 * the line starts: the same pass as bodyVisibility, so `sync --fix-hashes`
 * reads text before a `-->` as comment text exactly where check hides it.
 */
export function commentOpenAtLineStart(lines: string[], fenced: boolean[]): boolean[] {
  const view = bodyView(lines);
  if (view.walked) return walkBody(lines, fenced === view.scan.fenced ? undefined : fenced).openAtStart;
  const open = Array(lines.length).fill(false) as boolean[];
  visibilityPass(lines, fenced, open);
  return open;
}

type BodyWalk = { fenced: boolean[]; unclosed?: { line: number }; visibility: BodyVisibility; openAtStart: boolean[] };
const RCDATA_OPEN = /^ {0,3}<(?:script|style|textarea)(?=[ \t>]|$)/i;
const HTML_TAG_NAME = /^ {0,3}<\/?([a-z][a-z0-9-]*)/i;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

/** A CommonMark raw HTML block start (types 1, 3–7) on this line, if any. */
export function htmlBlockStart(line: string): { end: RegExp | "blank" | null; literal: boolean; type7: boolean } | undefined {
  const end = rawHtmlBlockEnd(line);
  if (end === undefined) return undefined;
  const name = end === "blank" ? HTML_TAG_NAME.exec(line)?.[1]?.toLowerCase() : undefined;
  return { end, literal: RCDATA_OPEN.test(line), type7: name !== undefined && !HTML_BLOCK_TAGS.has(name) };
}

/** Whether `line` leaves a comment open, given whether one was open at its start (raw HTML: no code spans). */
function commentOpenAfter(line: string, open: boolean): boolean {
  let cursor = 0;
  if (open) {
    const close = line.indexOf("-->");
    if (close < 0) return true;
    cursor = close + 3;
  }
  return unclosedCommentOpener(line.slice(cursor), () => false) >= 0;
}

/**
 * The joint walk (spec 2026-12-19 D1): per line, in CommonMark order, inside
 * a fence → inside a raw HTML block → (a fence opener) → inside a comment →
 * a raw HTML block start → a comment opener. A fence opener inside a comment
 * still opens a fence (today's comment rule). Inside `<script>`/`<style>`/
 * `<textarea>` a `<!--` is literal; inside other raw HTML an unclosed `<!--`
 * carries out of the block. Code spans for comment openers come from the
 * plain fence scan, as in `visibilityPass`. One pass, no lookahead.
 */
function walkBody(lines: string[], given?: boolean[]): BodyWalk {
  const count = lines.length;
  const fenced = given ?? Array(count).fill(false) as boolean[];
  const hidden = Array(count).fill(false) as boolean[];
  const html = Array(count).fill(false) as boolean[];
  const openAtStart = Array(count).fill(false) as boolean[];
  const text = [...lines];
  const multilineCode = lines.some((line) => line.includes("<!--"))
    ? multilineInlineCodeRanges(lines, given ?? plainBodyFences(lines).fenced)
    : new Map<number, [number, number][]>();
  let fence: { char: string; len: number; margin: number; line: number } | undefined;
  let listMargin = 0;
  let raw: { end: RegExp | "blank"; literal: boolean } | undefined;
  let inComment = false;
  let paragraph = false;
  for (let index = 0; index < count; index++) {
    const line = lines[index]!;
    openAtStart[index] = inComment;
    const blank = line.trim() === "";
    if (raw) {
      if (raw.end === "blank" && blank) {
        raw = undefined;
        hidden[index] = inComment;
        paragraph = false;
        continue;
      }
      html[index] = hidden[index] = true;
      if (!raw.literal) inComment = commentOpenAfter(line, inComment);
      if (raw.end !== "blank" && raw.end.test(line)) raw = undefined;
      continue;
    }
    if (given) {
      if (fenced[index]) {
        paragraph = false;
        continue;
      }
    } else {
      // scanFences' body rules, ported line for line.
      const leading = /^[ \t]*/.exec(line)![0];
      const indent = indentWidth(leading);
      const rest = line.slice(leading.length);
      if (fence && fence.margin > indent && rest) fence = undefined;
      if (!fence && rest && indent < listMargin) listMargin = 0;
      const margin = fence?.margin ?? listMargin;
      const delimiter = indent >= margin && indent - margin <= 3 ? /^(`{3,}|~{3,})([\s\S]*)$/.exec(rest) : null;
      if (fence) {
        fenced[index] = true;
        if (delimiter && delimiter[1]![0] === fence.char && delimiter[1]!.length >= fence.len && /^[ \t]*$/.test(delimiter[2]!)) fence = undefined;
        paragraph = false;
        continue;
      }
      if (delimiter && !(delimiter[1]!.startsWith("`") && delimiter[2]!.includes("`"))) {
        fence = { char: delimiter[1]![0]!, len: delimiter[1]!.length, margin, line: index + 1 };
        fenced[index] = true;
        paragraph = false;
        continue;
      }
      if (indent - listMargin <= 3) {
        const item = /^(?:[-*+]|\d{1,9}[.)])( {1,4})(?=\S)/.exec(rest);
        if (item) listMargin = indent + item[0].length;
      }
    }
    // The issue heading line never opens a comment (#100); pipe rows neither
    // open nor close one (visibilityPass).
    if ((index === 0 && /^ {0,3}#{1,3}[ \t]+/.test(line)) || /^ {0,3}\|/.test(line)) {
      paragraph = !blank && !ATX_HEADING.test(line);
      continue;
    }
    if (inComment) {
      hidden[index] = true;
      const closeAt = line.indexOf("-->");
      if (closeAt >= 0) {
        inComment = false;
        text[index] = line.slice(closeAt + 3);
        hidden[index] = text[index]!.trim() === "";
      }
      paragraph = !hidden[index];
      continue;
    }
    const start = htmlBlockStart(line);
    // Type 7 cannot interrupt a paragraph (CommonMark).
    if (start && !(start.type7 && paragraph)) {
      html[index] = hidden[index] = true;
      if (start.end !== null) raw = { end: start.end, literal: start.literal };
      if (!start.literal) inComment = commentOpenAfter(line, false);
      paragraph = false;
      continue;
    }
    if (line.includes("<!--")) {
      const rendered = renderComments(line, inlineCodeRanges(line), multilineCode.get(index) ?? []);
      text[index] = rendered.text;
      inComment = rendered.open;
      hidden[index] = rendered.open || rendered.text.trim() === "";
    }
    paragraph = !blank && !hidden[index] && !ATX_HEADING.test(line);
  }
  return {
    fenced, ...(fence ? { unclosed: { line: fence.line } } : {}),
    visibility: { hidden, text, html }, openAtStart,
  };
}

/** visibilityPass' handling of one line outside a comment: text without closed comments; whether one stays open. */
function renderComments(raw: string, code: [number, number][], crossLineCode: [number, number][]): { text: string; open: boolean } {
  let cursor = 0;
  let rendered = "";
  for (;;) {
    const open = raw.indexOf("<!--", cursor);
    if (open < 0) {
      rendered += raw.slice(cursor);
      break;
    }
    const codeRange = code.find(([start, end]) => start <= open && open < end) ??
      crossLineCode.find(([start, end]) => start <= open && open < end);
    if (codeRange) {
      rendered += raw.slice(cursor, codeRange[1]);
      cursor = codeRange[1];
      continue;
    }
    if (isEscapedMarkdownChar(raw, open)) {
      rendered += raw.slice(cursor, open + 4);
      cursor = open + 4;
      continue;
    }
    const close = raw.indexOf("-->", open + 4);
    rendered += raw.slice(cursor, open);
    if (close < 0) return { text: rendered, open: true };
    cursor = close + 3;
  }
  return { text: rendered, open: false };
}

function visibilityPass(lines: string[], fenced: boolean[], openAtStart?: boolean[]): Omit<BodyVisibility, "html"> {
  const hidden = Array(lines.length).fill(false) as boolean[];
  const text = [...lines];
  if (!lines.some((line) => line?.includes("<!--"))) return { hidden, text };
  const multilineCode = multilineInlineCodeRanges(lines, fenced);
  let inComment = false;
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!;
    if (openAtStart) openAtStart[index] = inComment;
    // The issue heading is a structural boundary, not body prose. A literal
    // HTML opener in its title must not hide the body's labels (dogfood #100).
    if (index === 0 && /^ {0,3}#{1,3}[ \t]+/.test(raw)) continue;
    if (fenced[index] || /^ {0,3}\|/.test(raw)) continue;
    if (inComment) {
      hidden[index] = true;
      const closeAt = raw.indexOf("-->");
      if (closeAt >= 0) {
        inComment = false;
        text[index] = raw.slice(closeAt + 3);
        hidden[index] = text[index]!.trim() === "";
      }
      continue;
    }
    if (!raw.includes("<!--")) continue;
    const code = inlineCodeRanges(raw);
    const crossLineCode = multilineCode.get(index) ?? [];
    let cursor = 0;
    let rendered = "";
    for (;;) {
      const open = raw.indexOf("<!--", cursor);
      if (open < 0) {
        rendered += raw.slice(cursor);
        break;
      }
      const codeRange = code.find(([start, end]) => start <= open && open < end) ??
        crossLineCode.find(([start, end]) => start <= open && open < end);
      if (codeRange) {
        rendered += raw.slice(cursor, codeRange[1]);
        cursor = codeRange[1];
        continue;
      }
      if (isEscapedMarkdownChar(raw, open)) {
        rendered += raw.slice(cursor, open + 4);
        cursor = open + 4;
        continue;
      }
      const close = raw.indexOf("-->", open + 4);
      rendered += raw.slice(cursor, open);
      if (close < 0) {
        inComment = true;
        hidden[index] = true;
        cursor = raw.length;
        break;
      }
      cursor = close + 3;
    }
    text[index] = rendered;
    if (raw.includes("<!--") && rendered.trim() === "") hidden[index] = true;
  }
  return { hidden, text };
}

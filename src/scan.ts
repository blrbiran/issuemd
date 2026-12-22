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
import { emptyItemCandidate, OrderedContainers } from "./container-prefix.js";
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

/** Hide closed HTML tags, including attribute values, without moving source columns. */
export function blankHtmlTags(line: string): string {
  if (!line.includes("<")) return line;
  const tags = htmlTagSpans(line, true);
  if (!tags.length) return line;
  let out = "";
  let cursor = 0;
  for (const { start, end } of tags) {
    out += line.slice(cursor, start) + " ".repeat(end - start);
    cursor = end;
  }
  return out + line.slice(cursor);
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
  const lines = src.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.endsWith("\r")) lines[index] = line.slice(0, -1);
  }
  return scanHeadings(lines, outsideFence);
}

/**
 * The headings of `lines` (heading model, 2026-12-19): every ATX heading
 * outside a code fence, with one fence rule for the whole document (the
 * CommonMark fence, one indented into a list item included). The fence scan
 * is the cached one every whole-ledger view shares.
 */
export function scanHeadings(lines: string[], outsideFence?: (line: number) => void, fences = structuralFences(lines)): { headings: Heading[]; unclosedFence?: number } {
  const out: Heading[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (fences.fenced[index]) continue;
    outsideFence?.(index + 1);
    const heading = matchHeading(lines[index]!, index + 1);
    if (heading) out.push(heading);
  }
  return fences.unclosed ? { headings: out, unclosedFence: fences.unclosed.line } : { headings: out };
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

/** A code fence's delimiter: its character and run length. */
export type Fence = { char: string; length: number };

/** The run of `char` in `line` from `at`. */
function runEnd(line: string, at: number, char: string): number {
  let end = at;
  while (line[end] === char) end++;
  return end;
}

/**
 * The fence a line opens with its delimiter at `at` (the caller has checked
 * the indentation): three or more backticks or tildes; a backtick fence's
 * info string holds no backtick. The one opening rule (round 19).
 */
export function fenceOpener(line: string, at: number): Fence | undefined {
  const char = line[at];
  if (char !== "`" && char !== "~") return undefined;
  const end = runEnd(line, at, char);
  if (end - at < 3 || (char === "`" && line.indexOf("`", end) >= 0)) return undefined;
  return { char, length: end - at };
}

/** Whether the line closes `fence` with its delimiter at `at`: the same character, no shorter, then only blanks. The one closing rule. */
export function closesFence(line: string, at: number, fence: Fence): boolean {
  if (line[at] !== fence.char) return false;
  let end = runEnd(line, at, fence.char);
  if (end - at < fence.length) return false;
  while (line[end] === " " || line[end] === "\t") end++;
  return end === line.length;
}

/** Up to three leading spaces (no tab): where a top-level block may start, or -1. */
function topLevelStart(line: string): number {
  let at = 0;
  while (at < 3 && line[at] === " ") at++;
  return line[at] === " " ? -1 : at;
}

export function openTopLevelFence(line: string): Fence | undefined {
  const at = topLevelStart(line);
  return at < 0 ? undefined : fenceOpener(line, at);
}

export function closesTopLevelFence(line: string, fence: Fence): boolean {
  const at = topLevelStart(line);
  return at >= 0 && closesFence(line, at, fence);
}

const LIST_ITEM_PREFIX = /^(?:[-*+]|\d{1,9}[.)])( {1,4})(?=\S)/;

/**
 * Fence state line by line: the one walk `scanFences` and the body view
 * share (round 19). A fence opens at up to three columns past the current
 * margin (in a body, a list item's content column), ends at its closer or
 * at a non-blank line indented less than its margin.
 */
export class FenceTracker {
  private fence: (Fence & { margin: number; line: number }) | undefined;
  private listMargin = 0;
  constructor(private readonly inBody: boolean) {}
  /** The opening line (1-based) of a fence still open. */
  get unclosed(): { line: number } | undefined {
    return this.fence ? { line: this.fence.line } : undefined;
  }
  /** Advance over line `index` (0-based); whether it is part of a fence (opener, content or closer). */
  step(line: string, index: number): boolean {
    let at = 0;
    let indent = 0;
    for (; at < line.length; at++) {
      if (line[at] === " ") indent++;
      else if (line[at] === "\t") indent += 4 - (indent % 4);
      else break;
    }
    const text = at < line.length;
    if (this.fence && this.fence.margin > indent && text) this.fence = undefined;
    if (!this.fence && this.inBody && text && indent < this.listMargin) this.listMargin = 0;
    const margin = this.fence?.margin ?? this.listMargin;
    const delimiter = indent >= margin && indent - margin <= 3;
    if (!this.fence) {
      const opened = delimiter ? fenceOpener(line, at) : undefined;
      if (opened) {
        this.fence = { ...opened, margin, line: index + 1 };
        return true;
      }
      if (this.inBody && indent - this.listMargin <= 3) {
        const item = LIST_ITEM_PREFIX.exec(line.slice(at));
        if (item) this.listMargin = indent + item[0].length;
      }
      return false;
    }
    if (delimiter && closesFence(line, at, this.fence)) this.fence = undefined;
    return true;
  }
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
  const tracker = new FenceTracker(inBody);
  for (let index = 0; index < lines.length; index++) {
    if (!ignored[index] && tracker.step(lines[index]!, index)) fenced[index] = true;
  }
  const unclosed = tracker.unclosed;
  return { fenced, ...(unclosed ? { unclosed } : {}) };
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
type BodyView = { scan: FenceScan; walked: boolean; commentBlocks?: true };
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

const structuralFenceCache = new WeakMap<readonly string[], FenceScan>();

/** Real fences, without an orphan delimiter from a proven literal block. The
 * legacy scan remains available for historical reservations and W240. */
export function structuralFences(lines: string[], ignored?: boolean[]): FenceScan {
  const cached = !ignored && structuralFenceCache.get(lines);
  if (cached) return cached;
  const plain = plainBodyFences(lines);
  const { fences, closedRawTextFences } = containerFacts(lines);
  if (!fences.size && !closedRawTextFences.size) return ignored ? scanFences(lines, true, ignored) : plain;
  const scan = correctedFences(lines, fences, closedRawTextFences, ignored);
  const result = !ignored && scan.unclosed?.line === plain.unclosed?.line && scan.fenced.every((on, at) => on === plain.fenced[at]) ? plain : scan;
  if (!ignored) structuralFenceCache.set(lines, result);
  return result;
}

function correctedFences(lines: string[], nested: ReadonlySet<number>, literal: ReadonlySet<number>, ignored?: boolean[]): FenceScan {
  const scan = scanFences(lines, true, lines.map((_, at) => !!ignored?.[at] || nested.has(at) || literal.has(at)));
  for (const at of nested) if (!ignored?.[at]) scan.fenced[at] = true;
  return scan;
}

const legacyFenceCache = new WeakMap<string[], FenceScan>();
const historicalFenceCache = new WeakMap<string[], FenceScan>();

/** Round-22 title positions are reservation evidence only. */
export function legacyStructuralFences(lines: string[]): FenceScan {
  const cached = legacyFenceCache.get(lines);
  if (cached) return cached;
  const current = containerFacts(lines);
  if (current === emptyContainerFacts) return plainBodyFences(lines);
  const { fences, closedRawTextFences } = legacyContainerFacts(lines);
  const same = (a: ReadonlySet<number>, b: ReadonlySet<number>) => a.size === b.size && [...a].every((at) => b.has(at));
  const scan = same(fences, current.fences) && same(closedRawTextFences, current.closedRawTextFences)
    ? structuralFences(lines)
    : !fences.size && !closedRawTextFences.size
      ? plainBodyFences(lines)
      : correctedFences(lines, fences, closedRawTextFences);
  legacyFenceCache.set(lines, scan);
  return scan;
}

export function historicalFences(lines: string[]): FenceScan {
  if (containerFacts(lines) === emptyContainerFacts) return plainBodyFences(lines);
  const literal = legacyContainerFacts(lines).closedRawTextFences;
  if (!literal.size) return plainBodyFences(lines);
  const cached = historicalFenceCache.get(lines);
  if (cached) return cached;
  // A newly written raw-text block must not blank out legacy evidence in the
  // following bodies. Keep the original view as a separate compatibility read.
  const scan = scanFences(lines, true, lines.map((_, at) => literal.has(at)));
  historicalFenceCache.set(lines, scan);
  return scan;
}

export function bodyView(lines: string[]): BodyView {
  let view = bodyViews.get(lines);
  if (!view) {
    // A `--!>` can leave a type-2 HTML block open past its comment: only
    // the walk reads raw HTML blocks (round 19).
    let commentBlocks = false;
    const raw = lines.some((line) => {
      if (HTML_BLOCK_START.test(line) || line.includes("--!>") || nestedFenceOpener.test(line) || quoteCodeStart.test(line) ||
          (line.includes("<") && (nestedHtmlOpener.test(line) || containerHtmlStart.test(line)))) return true;
      if (line.includes("<!--") && (startsCommentBlock(line) || nestedCommentOpener.test(line))) commentBlocks = true;
      return false;
    });
    if (raw) {
      const walked = walkBody(lines);
      view = { scan: { fenced: walked.fenced, ...(walked.unclosed ? { unclosed: walked.unclosed } : {}) }, walked: true };
    } else {
      view = { scan: plainBodyFences(lines), walked: false, ...(commentBlocks ? { commentBlocks: true } : {}) };
    }
    bodyViews.set(lines, view);
  }
  return view;
}

/** True when the last line leaves a code fence open in the given context. */
export function endsInFence(lines: string[], inBody = false): boolean {
  testStage("ends-in-fence");
  return (inBody ? structuralFences(lines) : scanFences(lines)).unclosed !== undefined;
}

/**
 * Whether `line`, written after `head` and one blank line, would land in a
 * fence under either reading: the structure's (document) or the bodies'
 * (list margins, where an outdented ``` reopens a fence at column 0). A list
 * fence that the outdented line itself closes does not swallow it.
 */
export function fencedAfter(head: string[], line: string): boolean {
  return fencedBoundary([...head, "", line]);
}

export function fencedBoundary(probe: string[], bodyMask = bodyFences(probe)): boolean {
  const structure = structuralFences(probe);
  return structure.fenced.at(-1) === true || bodyMask.at(-1) === true;
}

export function isEscapedMarkdownChar(text: string, at: number): boolean {
  let slashes = 0;
  for (let cursor = at - 1; cursor >= 0 && text[cursor] === "\\"; cursor--) slashes++;
  return slashes % 2 === 1;
}

/**
 * Where the HTML comment that opens at `open` (a `<!--` in `text`) ends: the
 * index just past its `-->`, or -1 when `text` does not close it. The search
 * starts two past the opener, so `<!-->` and `<!--->` are complete (the HTML
 * tokenizer and CommonMark's inline comments agree). The one closing rule
 * (round 18, docs/superpowers/specs/2026-12-21-comment-lexer-design.md).
 */
export function commentEnd(text: string, open: number): number {
  return closerAt(text, open + 2, open + 4);
}

const commentCloser = /--!?>/g;

/** Past the first eligible closer. Never search the full tail for the absent alternative. */
function closerAt(text: string, dash: number, bang: number): number {
  commentCloser.lastIndex = dash;
  for (let match = commentCloser.exec(text); match; match = commentCloser.exec(text)) {
    if (match[0].length === 3 || match.index >= bang) return commentCloser.lastIndex;
  }
  return -1;
}

/**
 * Where a comment already open at `from` (continued from an earlier line)
 * ends: just past the first `-->` or `--!>` (the HTML tokenizer ends a
 * comment at either), or -1. Also the quick test "does this line end one".
 */
export function commentCloseAt(text: string, from = 0): number {
  return closerAt(text, from, from);
}

/**
 * A line-start comment (startsCommentBlock) is a CommonMark type-2 HTML
 * block, which ends on the first line holding `-->` (its own included): for
 * a line of that block, null when the block ends on it, else the end to wait
 * for. The comment itself may end earlier, at a `--!>`; the block runs on.
 * The one type-2 end rule (round 19).
 */
export function commentBlockEnd(line: string): RegExp | null {
  return line.includes("-->") ? null : /-->/;
}

/** scanComments: a comment continued from an earlier line is still open at the end. */
export const CONTINUED_OPEN = -2;

/**
 * The comments of one line, in the rendered view (an unclosed `<!--` hides
 * what follows up to the next `-->`, on any line). A comment `openAtStart`
 * ends at the line's first `-->`; then, and on any other line, every usable
 * `<!--` opens one, closing at `commentEnd`; text after a close is scanned
 * again. `skip(at, from)` says a `<!--` is text (escaped, in code): it is
 * asked once per opener, in increasing order, with `from` where this scan of
 * openers started (after a continued comment's `-->`), so a caller computes
 * code spans on that text only. `visit` gets each span [start, end) (end is
 * the line length when it stays open). Returns -1 when nothing is open at the
 * end, CONTINUED_OPEN when the continued comment did not close, else the
 * `<!--` that stays open. Allocates nothing itself.
 */
export function scanComments(text: string, openAtStart: boolean, skip?: (at: number, from: number) => boolean, visit?: (start: number, end: number) => void): number {
  let from = 0;
  if (openAtStart) {
    const close = commentCloseAt(text);
    if (close < 0) {
      visit?.(0, text.length);
      return CONTINUED_OPEN;
    }
    from = close;
    visit?.(0, from);
  }
  let open = text.indexOf("<!--", from);
  while (open >= 0) {
    if (skip?.(open, from)) {
      open = text.indexOf("<!--", open + 4);
      continue;
    }
    const end = commentEnd(text, open);
    visit?.(open, end < 0 ? text.length : end);
    if (end < 0) return open;
    from = end;
    open = text.indexOf("<!--", from);
  }
  return -1;
}

/**
 * The usual `skip` for scanComments on a Markdown line: an escaped `<!--`, or
 * one inside a code span, or inside a span crossing in from an earlier line.
 * The lexer walks prospective openers once and ignores spans begun in comments.
 */
export function openerSkip(line: string, crossLine: readonly (readonly [number, number])[] = []): (at: number, from: number) => boolean {
  let tags: ReturnType<typeof htmlTagSpans> | undefined;
  let tag = 0, span = 0, tick = 0, tickTag = 0, tickSpan = 0;
  let activeEnd = 0;
  let runs: TickRun[] | undefined;
  let next: number[];
  return (at, from) => {
    if (isEscapedMarkdownChar(line, at)) return true;
    tags ??= htmlTagSpans(line, true);
    while (tags[tag] && tags[tag]!.end <= at) tag++;
    if (tags[tag] && tags[tag]!.start < at) return true;
    while (crossLine[span] && crossLine[span]![1] <= at) span++;
    if (crossLine[span] && crossLine[span]![0] <= at) return true;
    if (activeEnd > at) return true;
    if (!runs) {
      runs = [];
      if (line.includes("`", from)) addTickRuns(runs, line, 0);
      next = nextTickClosers(runs);
    }
    // scanComments visits openers in source order. A real comment advances
    // `from`; none of its backticks may start a span in the remaining prose.
    // Retain one census so long lines with many comments are still linear.
    while (runs[tick] && runs[tick]!.start < at) {
      const opening = runs[tick]!;
      const closingAt = next[tick++]!;
      if (opening.start < from || closingAt < 0) continue;
      while (tags[tickTag] && tags[tickTag]!.end <= opening.start) tickTag++;
      if (tags[tickTag] && tags[tickTag]!.start < opening.start) continue;
      while (crossLine[tickSpan] && crossLine[tickSpan]![1] <= opening.start) tickSpan++;
      const closing = runs[closingAt]!;
      const end = closing.start + closing.length;
      if (crossLine[tickSpan] && crossLine[tickSpan]![0] < end) continue;
      tick = closingAt + 1;
      if (end > at) { activeEnd = end; return true; }
    }
    return false;
  };
}

/**
 * `text` (any number of lines) with every closed comment removed; an
 * unclosed one is kept, `<!--` and all, so a caller can still see it. No
 * escape or code-span rules (callers that strip a block's comments to see
 * what is left).
 */
export function withoutComments(text: string): string {
  let out = "";
  let cursor = 0;
  for (let open = text.indexOf("<!--"); open >= 0; open = text.indexOf("<!--", cursor)) {
    out += text.slice(cursor, open);
    const end = commentEnd(text, open);
    if (end < 0) {
      cursor = open;
      break;
    }
    cursor = end;
  }
  return out + text.slice(cursor);
}

/** One line with each comment (an unclosed one to the line end) blanked to spaces, columns kept; no escape or code rules. */
export function blankComments(line: string, respectInline = false): string {
  if (!line.includes("<!--")) return line;
  let out = "";
  let cursor = 0;
  scanComments(line, false, respectInline ? openerSkip(line) : undefined, (start, end) => {
    out += line.slice(cursor, start) + " ".repeat(end - start);
    cursor = end;
  });
  return out + line.slice(cursor);
}

type TickRun = { line: number; start: number; length: number; literal: 0 | 1 };

function addTickRuns(runs: TickRun[], text: string, line: number) {
  for (const tick of text.matchAll(/`+/g)) {
    const start = tick.index!;
    runs.push({ line, start, length: tick[0].length, literal: isEscapedMarkdownChar(text, start) ? 1 : 0 });
  }
}

/** An escape affects only the opener's first tick. A closer uses the raw run. */
function nextTickClosers(runs: readonly TickRun[]): number[] {
  const next = Array<number>(runs.length).fill(-1);
  const last = new Map<number, number>();
  for (let at = runs.length - 1; at >= 0; at--) {
    const { length, literal } = runs[at]!;
    if (length > literal) next[at] = last.get(length - literal) ?? -1;
    last.set(length, at);
  }
  return next;
}

/** Same-line ranges and genuine unpaired delimiters outside consumed document spans. */
export function inlineCodeFacts(text: string, consumed: readonly (readonly [number, number])[] = []): { ranges: [number, number][]; unmatched: boolean } {
  if (!consumed.length) return codeSegment(text);
  const ranges: [number, number][] = [];
  if (!text.includes("`")) return { ranges, unmatched: false };
  let from = 0;
  let unmatched = false;
  const part = (end: number) => {
    if (end <= from) return;
    const result = codeSegment(text.slice(from, end));
    for (const [start, stop] of result.ranges) ranges.push([from + start, from + stop]);
    unmatched ||= result.unmatched;
  };
  for (const [start, end] of consumed) { part(start); from = Math.max(from, end); }
  part(text.length);
  return { ranges, unmatched };
}

function codeSegment(text: string) {
  const ranges: [number, number][] = [];
  if (!text.includes("`")) return { ranges, unmatched: false };
  const runs: TickRun[] = [];
  addTickRuns(runs, text, 0);
  const next = nextTickClosers(runs);
  let unmatched = false;
  for (let at = 0; at < runs.length; at++) {
    const opening = runs[at]!;
    if (opening.literal === opening.length) continue;
    const closingAt = next[at]!;
    if (closingAt < 0) { unmatched = true; continue; }
    const closing = runs[closingAt]!;
    ranges.push([opening.start + opening.literal, closing.start + closing.length]);
    at = closingAt;
  }
  return { ranges, unmatched };
}

export function inlineCodeRanges(text: string): [number, number][] {
  return inlineCodeFacts(text).ranges;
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

type CodeSpanEnd = { line: number; end: number; start?: number };

/**
 * Possible code spans, indexed by opening line and column. A mixed Markdown
 * scanner can choose only visible openers, so backticks already inside a
 * comment or an HTML block never claim later lines as code.
 */
export function inlineCodeSpanEnds(
  lines: string[], fenced: boolean[], includeHeadings = false, provisionalHeading?: (text: string) => boolean, htmlBlocks = true,
  isolateLine?: (text: string) => boolean,
): Map<number, Map<number, CodeSpanEnd>> {
  const spans = new Map<number, Map<number, CodeSpanEnd>>();
  let paragraph: TickRun[] = [];
  let itemStarts: Uint8Array | undefined;
  const flush = () => {
    if (!paragraph.length) return;
    const next = nextTickClosers(paragraph);
    // Keep the raw run as the lookup key for consumers walking lexical tokens.
    for (let at = paragraph.length - 1; at >= 0; at--) {
      const { line, start, literal } = paragraph[at]!;
      const closing = paragraph[next[at]!];
      if (!closing) continue;
      const columns = spans.get(line) ?? new Map<number, CodeSpanEnd>();
      columns.set(start, { line: closing.line, end: closing.start + closing.length, ...(literal ? { start: start + 1 } : {}) });
      spans.set(line, columns);
    }
    paragraph = [];
  };
  // Round 19: an HTML block (types 1–6, a line-start comment) ends the
  // paragraph and holds no code spans; a lone tag (type 7) starts one only
  // outside a paragraph. Lexical, from line starts (`htmlBlocks` off for
  // callers that pass text with HTML already masked).
  let block: RegExp | "blank" | undefined;
  let inParagraph = false;
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    if (htmlBlocks) {
      if (block !== undefined) {
        if (block === "blank" ? text.trim() === "" : block.test(text)) block = undefined;
        if (block === undefined && text.trim() === "") inParagraph = false;
        continue;
      }
      const end = !fenced[line] ? htmlBlockAt(text) : undefined;
      if (end !== undefined && !(end.type7 && inParagraph)) {
        flush();
        inParagraph = false;
        if (end.end !== null) block = end.end;
        continue;
      }
      if (!fenced[line] && isIndentedCode(text, inParagraph)) {
        flush();
        continue;
      }
      inParagraph = !fenced[line] && paragraphText(text, inParagraph);
    }
    // A pipe row can have inline code, but cannot pair with surrounding prose.
    if (!fenced[line] && isolateLine?.(text)) {
      flush();
      if (text.includes("`")) addTickRuns(paragraph, text, line);
      flush();
      inParagraph = false;
      continue;
    }
    // With nothing pending, a line without a backtick can only flush an empty
    // paragraph: a no-op, so skip its three block tests (round 68).
    if (paragraph.length === 0 && !text.includes("`")) continue;
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(text) && !provisionalHeading?.(text);
    const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text);
    const listItem = /^ {0,3}(?:[-+*]|1[.)])[ \t]+/.test(text) ||
      (paragraph.length > 0 && emptyItemCandidate(text) && containerFacts(lines).emptyItems?.has(line)) ||
      (paragraph.length > 0 && ORDERED_ITEM.test(text) &&
        (itemStarts ??= orderedItemStarts(lines, (index) => fenced[index] || lines[index]!.trim() === ""))[line] === 1);
    if (fenced[line] || text.trim() === "" || thematicBreak || (heading && !includeHeadings)) {
      flush();
      continue;
    }
    if (listItem || heading) flush();
    if (text.includes("`")) addTickRuns(paragraph, text, line);
    if (heading) flush();
  }
  flush();
  return spans;
}

/** Source ranges covered by inline code spans that cross one or more lines. */
export function multilineInlineCodeRanges(lines: string[], fenced: boolean[], htmlBlocks = true): Map<number, [number, number][]> {
  return documentCodeSpanRanges(lines, fenced, false, htmlBlocks);
}

/** All spans in paragraph order; a cross-line closer cannot open a same-line span. */
export function inlineCodeRangesInDocument(lines: string[], masked: boolean[]): Map<number, [number, number][]> {
  return documentCodeSpanRanges(lines, masked, true);
}

/** Whole same-line spans only, without mistaking a multiline span's text for a new opener. */
export function sameLineCodeRangesInDocument(lines: string[], masked: boolean[]): Map<number, [number, number][]> {
  return documentCodeSpanRanges(lines, masked, true, false, false);
}

function documentCodeSpanRanges(lines: string[], masked: boolean[], includeSameLine: boolean, htmlBlocks = !includeSameLine, includeMultiline = true): Map<number, [number, number][]> {
  // The document view's callers pass text whose HTML is already masked.
  const candidates = inlineCodeSpanEnds(lines, masked, includeSameLine, undefined, htmlBlocks);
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
      const at = tick.index!;
      if (through && (line < through.line || (line === through.line && at < through.end))) continue;
      const end = candidates.get(line)!.get(at);
      if (!end) continue;
      const start = end.start ?? at;
      // A tag owns the backticks in its attributes, unless a span that
      // started before the tag already consumed them as literal code.
      if (text.includes("<") &&
        (tags ??= htmlTagSpans(text, true)).some((tag) => tag.start < start && start < tag.end)) continue;
      through = end;
      if (end.line === line) {
        if (includeSameLine) add(line, start, end.end);
        continue;
      }
      if (!includeMultiline) continue;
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
  if (view.commentBlocks) return walkBody(lines, fenced).visibility;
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
  if (view.commentBlocks) return walkBody(lines, fenced).openAtStart;
  if (view.walked) return walkBody(lines, fenced === view.scan.fenced ? undefined : fenced).openAtStart;
  const open = Array(lines.length).fill(false) as boolean[];
  visibilityPass(lines, fenced, open);
  return open;
}

type BodyWalk = { fenced: boolean[]; unclosed?: { line: number }; visibility: BodyVisibility; openAtStart: boolean[] };
const RCDATA_OPEN = /^ {0,3}<(?:script|style|textarea)(?=[ \t>]|$)/i;
const RAW_FENCE_OPAQUE = /^ {0,3}<(?:pre|script|style|textarea)(?=[ \t>]|$)/i;
const HTML_TAG_NAME = /^ {0,3}<\/?([a-z][a-z0-9-]*)/i;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** Independent indented code cannot interrupt a paragraph. */
export const isIndentedCode = (line: string, paragraph: boolean): boolean => !paragraph && indentWidth(line) >= 4;

const quotedPrefix = /^ {0,3}>[ \t]?/;
const nestedCommentOpener = /^(?:[ \t]+| {0,3}>| {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]).*<!--/;
const nestedFenceOpener = /^(?: {1,3}(?=```|~~~)| {0,3}(?:>|(?:[-*+]|\d{1,9}[.)])[ \t]).*)(?:```|~~~)/;
const containerItemPrefix = /^([-*+]|\d{1,9}[.)])([ \t]+)(?=\S)/;
const nestedHtmlOpener = /^(?:[ \t]+| {0,3}>[ \t>]*| {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+)(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?</;
type ContainerFacts = {
  comments: ReadonlySet<number>; fences: ReadonlySet<number>; relativelyUnindented: ReadonlySet<number>;
  rawHtml: ReadonlySet<number>; rawText: ReadonlySet<number>; closedRawTextFences: ReadonlySet<number>;
  indented?: ReadonlySet<number>;
  emptyItems?: ReadonlySet<number>;
  origins: ReadonlyMap<number, number>;
};
const containerFactCache = new WeakMap<string[], ContainerFacts>();
const noLines: ReadonlySet<number> = new Set();
const emptyContainerFacts: ContainerFacts = {
  comments: noLines, fences: noLines, relativelyUnindented: noLines, rawHtml: noLines, rawText: noLines, closedRawTextFences: noLines, origins: new Map(),
};
const absoluteCodeIndent = /^(?: {4}| {0,3}\t)/;

const containerHtmlStart = /^[ \t]*(?:>[ \t]*|(?:[-*+]|\d{1,9}[.)])[ \t]+)+</;
const quoteCodeStart = /^ {0,3}>[ \t>]*(?: {5}|\t)/;
const legacyContainerFactCache = new WeakMap<string[], ContainerFacts>();

/** Legacy numbering evidence uses the pre-round-23 prefix and literal rules. */
export function legacyContainerFacts(lines: string[]): ContainerFacts {
  const cached = legacyContainerFactCache.get(lines);
  if (cached) return cached;
  if (!lines.some((line) => absoluteCodeIndent.test(line) || nestedFenceOpener.test(line) ||
      (line.includes("<") && (nestedHtmlOpener.test(line) || RCDATA_OPEN.test(line))))) {
    legacyContainerFactCache.set(lines, emptyContainerFacts);
    return emptyContainerFacts;
  }
  const comments = new Set<number>();
  const fences = new Set<number>();
  const relativelyUnindented = new Set<number>();
  const rawHtml = new Set<number>();
  const rawText = new Set<number>();
  const closedRawTextFences = new Set<number>();
  const origins = new Map<number, number>();
  const mark = (set: Set<number>, at: number, start: number) => { set.add(at); origins.set(at, start); };
  const margins: number[] = [];
  let activeQuotes = 0;
  let topFence: Fence | undefined;
  let literal: { fence: Fence; quotes: number; margin: number; start: number } | undefined;
  let pending: { start: number; quotes: number; margin: number } | undefined;
  let raw: { end: RegExp | "blank"; quotes: number; margin: number; start: number; nested: boolean; delimiters?: number[] } | undefined;
  let paragraph = false;
  for (const [index, line] of lines.entries()) {
    if (topFence) {
      if (closesTopLevelFence(line, topFence)) topFence = undefined;
      continue;
    }
    let text = line;
    let quotes = 0;
    for (let prefix = quotedPrefix.exec(text); prefix; prefix = quotedPrefix.exec(text)) {
      quotes++;
      text = text.slice(prefix[0].length);
    }
    if (quotes !== activeQuotes) margins.length = 0;
    activeQuotes = quotes;
    const indent = indentWidth(text);
    if (raw) {
      if (quotes >= raw.quotes && (quotes > raw.quotes || indent >= raw.margin || text.trim() === "")) {
        if (raw.end === "blank" && text.trim() === "") raw = undefined;
        else {
          if (raw.nested) mark(rawHtml, index, raw.start);
          if (raw.delimiters) {
            if (text.includes("<!--")) rawText.add(index);
            if (leadingFence.test(text)) raw.delimiters.push(index);
          }
          if (raw.end !== "blank" && raw.end.test(text)) {
            for (const at of raw.delimiters ?? []) closedRawTextFences.add(at);
            raw = undefined;
          }
        }
        continue;
      }
      raw = undefined;
    }
    if (pending) {
      if (quotes >= pending.quotes && (quotes > pending.quotes || indent >= pending.margin || text.trim() === "")) {
        if (text.includes("-->")) {
          for (let at = pending.start; at <= index; at++) mark(comments, at, pending.start);
          pending = undefined;
        }
        continue;
      }
      pending = undefined;
    }
    if (literal) {
      if (quotes >= literal.quotes && (quotes > literal.quotes || indent >= literal.margin || text.trim() === "")) {
        mark(fences, index, literal.start);
        if (quotes === literal.quotes && closesTopLevelFence(atContentColumn(text, literal.margin), literal.fence)) literal = undefined;
        continue;
      }
      literal = undefined;
    }
    if (text.trim() === "") { paragraph = false; continue; }
    let sibling = false;
    while (margins.length && margins.at(-1)! > indent) {
      margins.pop();
      sibling = true;
    }
    let margin = margins.at(-1) ?? 0;
    if (quotes === 0 && margin > 0 && indent >= 4 && indent - margin < 4) relativelyUnindented.add(index);
    text = atContentColumn(text, margin);
    const item = /^ {0,3}/.exec(text)![0].length;
    const prefix = isThematicBreak(text) ? null : containerItemPrefix.exec(text.slice(item));
    if (prefix && (!paragraph || sibling || !/^\d/.test(prefix[1]!) || /^1[.)]$/.test(prefix[1]!))) {
      const start = margin + item + prefix[1]!.length;
      let end = start;
      for (const char of prefix[2]!) end += char === "\t" ? 4 - (end % 4) : 1;
      margin = end - start <= 4 ? end : start + 1;
      margins.push(margin);
      text = " ".repeat(end - margin) + text.slice(item + prefix[0].length);
    }
    const inContainer = quotes > 0 || margin > 0;
    const fence = openTopLevelFence(text);
    if (fence) {
      if (inContainer) {
        mark(fences, index, index);
        literal = { fence, quotes, margin, start: index };
      } else topFence = fence;
      paragraph = false;
      continue;
    }
    const block = htmlBlockAt(text);
    if (block && !(block.type7 && paragraph)) {
      if (inContainer && startsCommentBlock(text)) {
        if (block.end === null) mark(comments, index, index);
        else pending = { start: index, quotes, margin };
      } else {
        const literal = RCDATA_OPEN.test(text);
        if (inContainer) mark(rawHtml, index, index);
        if (literal && text.includes("<!--")) rawText.add(index);
        if (block.end !== null) raw = { end: block.end, quotes, margin, start: index, nested: inContainer, delimiters: literal ? [] : undefined };
      }
      paragraph = false;
      continue;
    }
    paragraph = paragraphText(text, paragraph);
  }
  const facts = { comments, fences, relativelyUnindented, rawHtml, rawText, closedRawTextFences, origins };
  legacyContainerFactCache.set(lines, facts);
  return facts;
}

/** Detect an ordered-container or top-level block without allocating for ordinary paragraphs. */
function needsBlockFacts(line: string): boolean {
  return absoluteCodeIndent.test(line) || leadingFence.test(line) || nestedFenceOpener.test(line) || quoteCodeStart.test(line) || emptyItemCandidate(line) ||
    (line.includes("<") && (HTML_BLOCK_START.test(line) || nestedHtmlOpener.test(line) || containerHtmlStart.test(line)));
}

/** Current literal ownership. Structural recovery uses only proven delimiters, not all HTML. */
export function containerFacts(lines: string[]): ContainerFacts {
  const cached = containerFactCache.get(lines);
  if (cached) return cached;
  if (!lines.some(needsBlockFacts)) {
    containerFactCache.set(lines, emptyContainerFacts);
    return emptyContainerFacts;
  }
  const comments = new Set<number>(), fences = new Set<number>(), relativelyUnindented = new Set<number>();
  const rawHtml = new Set<number>(), rawText = new Set<number>(), closedRawTextFences = new Set<number>();
  const indented = new Set<number>(), origins = new Map<number, number>();
  let emptyItems: Set<number> | undefined;
  type Block = { depth: number; start: number } & (
    { kind: "fence"; fence: Fence } |
    { kind: "comment" } |
    { kind: "html"; end: RegExp | "blank"; rcdata: boolean; delimiters?: number[]; comment?: true }
  );
  const containers = new OrderedContainers();
  let block: Block | undefined;
  let paragraph = false;
  const mark = (at: number, depth: number, start: number, nested: Set<number>) => {
    if (depth > 0) nested.add(at);
    origins.set(at, start);
  };
  for (const [index, line] of lines.entries()) {
    const { text, depth, continued, opened, emptyItem } = containers.read(line, paragraph, block?.depth);
    if (emptyItem) (emptyItems ??= new Set()).add(index);
    const blank = /^[ \t]*$/.test(text);
    if (block && continued) {
      const { kind, start } = block;
      if (kind === "fence") {
        mark(index, depth, start, fences);
        if (closesTopLevelFence(text, block.fence)) block = undefined;
        continue;
      }
      if (kind === "comment") {
        mark(index, depth, start, comments);
        if (text.includes("-->")) block = undefined;
        continue;
      }
      if (block.end !== "blank" || !blank) {
        mark(index, depth, start, rawHtml);
        if (block.rcdata && text.includes("<!--")) rawText.add(index);
        if (block.delimiters && leadingFence.test(text)) block.delimiters.push(index);
        if (block.end !== "blank" && block.end.test(text)) {
          // A comment whose closing line used to be fenced also participates
          // in L1's conservative reservation recovery. Do not change its
          // authority while correcting a shifted delimiter elsewhere.
          if (block.delimiters?.length && (!block.comment || !plainBodyFences(lines).fenced[index])) {
            for (const at of block.delimiters) closedRawTextFences.add(at);
          }
          block = undefined;
        }
        continue;
      }
    }
    if (block || opened) paragraph = false;
    block = undefined;
    if (blank) { paragraph = false; continue; }
    const indent = indentWidth(text);
    if (depth && absoluteCodeIndent.test(line) && indent < 4) relativelyUnindented.add(index);
    if (depth && indent >= 4 && !paragraph) { indented.add(index); continue; }
    const fence = openTopLevelFence(text);
    if (fence) {
      mark(index, depth, index, fences);
      block = { kind: "fence", fence, depth, start: index };
      paragraph = false;
      continue;
    }
    const html = htmlBlockAt(text);
    if (html && !(html.type7 && paragraph)) {
      if (startsCommentBlock(text)) {
        if (depth) {
          mark(index, depth, index, comments);
          if (html.end !== null) block = { kind: "comment", depth, start: index };
        } else if (html.end !== null) {
          // Keep physical ownership for splice comparisons; do not replace
          // the independent rendered-comment state with the HTML block end.
          origins.set(index, index);
          block = { kind: "html", end: html.end, depth, start: index, rcdata: false, delimiters: [], comment: true };
        }
      } else {
        const rcdata = RCDATA_OPEN.test(text);
        mark(index, depth, index, rawHtml);
        if (rcdata && text.includes("<!--")) rawText.add(index);
        if (html.end !== null) block = { kind: "html", end: html.end, depth, start: index, rcdata,
          delimiters: RAW_FENCE_OPAQUE.test(text) ? [] : undefined };
      }
      paragraph = false;
      continue;
    }
    paragraph = paragraphText(text, paragraph);
  }
  const facts = { comments, fences, relativelyUnindented, rawHtml, rawText, closedRawTextFences, indented, emptyItems, origins };
  containerFactCache.set(lines, facts);
  return facts;
}

/** Strip a container margin; split a partially consumed tab at its display column. */
function atContentColumn(text: string, margin: number): string {
  let index = 0;
  let column = 0;
  while (column < margin && index < text.length) {
    column += text[index] === "\t" ? 4 - (column % 4) : 1;
    index++;
  }
  return " ".repeat(Math.max(0, column - margin)) + text.slice(index);
}

/** Paragraph candidates, after the caller has handled fences and HTML blocks. */
export const paragraphText = (line: string, paragraph: boolean): boolean =>
  line.trim() !== "" && !ATX_HEADING.test(line) && !isThematicBreak(line) && !SETEXT_UNDERLINE.test(line) && !isIndentedCode(line, paragraph);

/**
 * Whether the line starts a CommonMark type-2 HTML block (`<!--` after at
 * most three spaces; block structure comes before code spans, so no code
 * check). The block runs to the line holding its `-->`, and all of it is raw
 * HTML, never paragraph text: a type-7 start may follow it directly. A
 * comment opened after text on its line is inline: the paragraph goes on
 * past its `-->`. Both walks that track paragraphs (`walkBody`,
 * `markdownBlockMasks`) read it (round 17).
 */
export function startsCommentBlock(line: string): boolean {
  return /^ {0,3}<!--/.test(line);
}

/**
 * A CommonMark HTML block start on this line, types 1–7 (a line-start
 * comment is type 2: it runs to a line holding `-->`, CommonMark's own end
 * condition), with its end condition (null: ends on this line). Undefined
 * when the line starts none. Cheap for lines not starting with `<`.
 */
function htmlBlockAt(line: string): { end: RegExp | "blank" | null; type7: boolean } | undefined {
  if (line[topLevelStart(line)] !== "<") return undefined;
  if (startsCommentBlock(line)) return { end: commentBlockEnd(line), type7: false };
  return htmlBlockStart(line);
}

/** A CommonMark raw HTML block start (types 1, 3–7) on this line, if any. */
export function htmlBlockStart(line: string): { end: RegExp | "blank" | null; literal: boolean; type7: boolean } | undefined {
  const end = rawHtmlBlockEnd(line);
  if (end === undefined) return undefined;
  const name = end === "blank" ? HTML_TAG_NAME.exec(line)?.[1]?.toLowerCase() : undefined;
  return { end, literal: RCDATA_OPEN.test(line), type7: name !== undefined && !HTML_BLOCK_TAGS.has(name) };
}

/** Whether `line` leaves a comment open, given whether one was open at its start (raw HTML: no code spans). */
function commentOpenAfter(line: string, open: boolean): boolean {
  return scanComments(line, open) !== -1;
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
  const container = containerFacts(lines);
  const fenced = given ? (container.fences.size ? given.slice() : given) : Array(count).fill(false) as boolean[];
  const hidden = Array(count).fill(false) as boolean[];
  const html = Array(count).fill(false) as boolean[];
  const openAtStart = Array(count).fill(false) as boolean[];
  const text = [...lines];
  const multilineCode = lines.some((line) => line.includes("<!--"))
    ? multilineInlineCodeRanges(lines, given ?? plainBodyFences(lines).fenced)
    : new Map<number, [number, number][]>();
  // The body's fence rules (scanFences' walk); raw HTML lines skip it.
  const tracker = new FenceTracker(true);
  const nestedComments = container.comments;
  let raw: { end: RegExp | "blank"; literal: boolean } | undefined;
  let inComment = false;
  let nestedRawOrigin: number | undefined;
  // Whether the open comment is an HTML block (opened at a line start or in
  // raw HTML) rather than inline in a paragraph (startsCommentBlock).
  let commentBlock = false;
  // Whether the open comment started a line: a type-2 HTML block (round 19).
  let commentStartsBlock = false;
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
      if (!raw.literal && !inComment) {
        commentBlock = true;
        commentStartsBlock = false;
      }
      if (!raw.literal) inComment = commentOpenAfter(line, inComment);
      if (raw.end !== "blank" && raw.end.test(line)) raw = undefined;
      continue;
    }
    const nestedHtml = container.rawHtml.has(index);
    const nested = nestedHtml || nestedComments.has(index) ? container.origins.get(index) : undefined;
    if (nested !== undefined && (!inComment || nestedRawOrigin === nested)) {
      html[index] = nestedHtml;
      hidden[index] = true;
      if (!container.rawText.has(index)) inComment = commentOpenAfter(line, inComment);
      nestedRawOrigin = inComment ? nested : undefined;
      commentBlock = true;
      commentStartsBlock = false;
      paragraph = false;
      continue;
    }
    nestedRawOrigin = undefined;
    if (container.fences.has(index) && !inComment) {
      fenced[index] = true;
      paragraph = false;
      continue;
    }
    if (given) {
      if (fenced[index]) {
        paragraph = false;
        continue;
      }
    } else {
      if (!container.closedRawTextFences.has(index) && tracker.step(line, index)) {
        fenced[index] = true;
        paragraph = false;
        continue;
      }
    }
    // The issue heading line never opens a comment (#100); pipe rows neither
    // open nor close one (visibilityPass).
    if ((index === 0 && /^ {0,3}#{1,3}[ \t]+/.test(line)) || /^ {0,3}\|/.test(line)) {
      paragraph = !blank && !ATX_HEADING.test(line);
      continue;
    }
    if (inComment) {
      if (commentCloseAt(line) < 0) {
        hidden[index] = true;
        continue;
      }
      // The continued comment may close and another open on this line: it
      // stays the same block or paragraph until that one closes too.
      const rendered = renderComments(line, true, openerSkip(line, multilineCode.get(index)));
      if (rendered.state !== CONTINUED_OPEN) text[index] = rendered.text;
      hidden[index] = rendered.state !== -1 || rendered.text.trim() === "";
      inComment = rendered.state !== -1;
      if (!inComment) paragraph = !commentBlock;
      // The block's closing line is still raw HTML. Only a visible tail
      // needs the opaque-paragraph bit; a pure comment stays transparent.
      if (commentStartsBlock) {
        const still = commentBlockEnd(line);
        if (!still) {
          commentStartsBlock = false;
          if (rendered.text.trim() !== "") html[index] = hidden[index] = true;
        } else if (!inComment) {
          raw = { end: still, literal: false };
          html[index] = hidden[index] = true;
        }
      }
      continue;
    }
    if (nestedComments.has(index) || container.indented?.has(index)) {
      hidden[index] = true;
      paragraph = false;
      continue;
    }
    if (isIndentedCode(line, paragraph)) continue;
    const start = htmlBlockStart(line);
    // Type 7 cannot interrupt a paragraph (CommonMark).
    if (start && !(start.type7 && paragraph)) {
      html[index] = hidden[index] = true;
      if (start.end !== null) raw = { end: start.end, literal: start.literal };
      if (!start.literal) inComment = commentOpenAfter(line, false);
      commentBlock = true;
      commentStartsBlock = false;
      paragraph = false;
      continue;
    }
    if (line.includes("<!--")) {
      const rendered = renderComments(line, false, openerSkip(line, multilineCode.get(index)));
      text[index] = rendered.text;
      inComment = rendered.state !== -1;
      commentBlock = startsCommentBlock(line);
      // Its type-2 block is still open past this line (no `-->` on it).
      commentStartsBlock = commentBlock && commentBlockEnd(line) !== null;
      const still = !inComment && commentStartsBlock ? commentBlockEnd(line) : null;
      if (still) {
        // `<!-- a --!> b` and no `-->`: the type-2 block is still open.
        raw = { end: still, literal: false };
        html[index] = hidden[index] = true;
        paragraph = false;
        continue;
      }
      const hasTail = rendered.text.trim() !== "";
      html[index] = commentBlock && !commentStartsBlock && hasTail;
      hidden[index] = html[index] || inComment || !hasTail;
    }
    // A line a closed inline comment hides keeps a paragraph going (an
    // indented `    <!-- c -->` continues it); it starts none.
    paragraph = paragraphText(line, paragraph) && !startsCommentBlock(line) && (!hidden[index] || (paragraph && !inComment));
  }
  return {
    fenced, ...(tracker.unclosed ? { unclosed: tracker.unclosed } : {}),
    visibility: { hidden, text, html }, openAtStart,
  };
}

/** visibilityPass' handling of one line outside a comment: text without closed comments; whether one stays open. */
/** The text of `raw` with its comments removed (scanComments), and the state at its end. */
function renderComments(raw: string, openAtStart: boolean, skip: (at: number, from: number) => boolean): { text: string; state: number } {
  let text = "";
  let cursor = 0;
  const state = scanComments(raw, openAtStart, skip, (start, end) => {
    text += raw.slice(cursor, start);
    cursor = end;
  });
  return { text: text + raw.slice(cursor), state };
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
    if (!inComment && !raw.includes("<!--")) continue;
    if (inComment && commentCloseAt(raw) < 0) {
      hidden[index] = true;
      continue;
    }
    const rendered = renderComments(raw, inComment, openerSkip(raw, multilineCode.get(index)));
    inComment = rendered.state !== -1;
    // A line wholly inside a continued comment keeps its raw text (hidden).
    if (rendered.state !== CONTINUED_OPEN) text[index] = rendered.text;
    hidden[index] = inComment || rendered.text.trim() === "";
  }
  return { hidden, text };
}

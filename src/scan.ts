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

export const HTML_BLOCK_TAGS = new Set([
  "address", "article", "aside", "base", "basefont", "blockquote", "body", "caption", "center", "col", "colgroup",
  "dd", "details", "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
  "frame", "frameset", "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hr", "html", "iframe",
  "legend", "li", "link", "main", "menu", "menuitem", "meta", "nav", "noframes", "ol", "optgroup", "option",
  "p", "param", "pre", "script", "search", "section", "style", "summary", "table", "tbody", "td", "textarea",
  "tfoot", "th", "thead", "title", "tr", "track", "ul",
]);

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

  return out;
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

/** Scan fence masks and retain the opener of a fence left open at the range end. */
export function scanFences(lines: string[], inBody = false, ignored: boolean[] = []): FenceScan {
  return scanLiteralBlocks(lines, inBody, ignored, false);
}

/** The closing tag of an HTML block whose content is not Markdown. */
export function rawTextBlockEnd(line: string): RegExp | undefined {
  const tag = /^ {0,3}<(pre|script|style|textarea)(?=[ \t>]|$)/i.exec(line)?.[1];
  return tag == null ? undefined : new RegExp(`</${tag}\\s*>`, "i");
}

/** Prose scans also suppress quoted fences and raw-text HTML blocks. */
export function proseLiteralLines(lines: string[], rawOpeners?: Map<number, string>): boolean[] {
  const fenced = scanLiteralBlocks(lines, true, [], true).fenced;
  // A raw-looking opener in a comment cannot start a block. Real raw
  // blocks still end on the raw closing line, even if their payload contains
  // comment-looking text.
  const { text, hidden } = bodyVisibility(lines, fenced);
  return scanLiteralBlocks(lines, true, [], true, text.map((line, index) =>
    hidden[index] && line === lines[index] ? "" : line), rawOpeners).fenced;
}

function scanLiteralBlocks(
  lines: string[], inBody: boolean, ignored: boolean[], prose: boolean, visible?: string[], rawOpeners?: Map<number, string>,
): FenceScan {
  const fenced = new Array<boolean>(lines.length).fill(false);
  let fence: { char: string; len: number; margin: number; line: number; quoteDepth: number } | undefined;
  let raw: { end: RegExp; quoteDepth: number } | undefined;
  let listMargin = 0;
  let previousQuoteDepth = 0;
  for (let index = 0; index < lines.length; index++) {
    if (ignored[index]) continue;
    let line = lines[index]!;
    let quoteDepth = 0;
    if (prose) {
      // A quote marker inside an existing literal block is payload, not a new
      // container. A literal block cannot outlive its containing quote.
      const limit = fence?.quoteDepth ?? raw?.quoteDepth ?? Infinity;
      for (; quoteDepth < limit; quoteDepth++) {
        const prefix = /^ {0,3}>[ \t]?/.exec(line);
        if (!prefix) break;
        line = line.slice(prefix[0].length);
      }
      if (fence && quoteDepth < fence.quoteDepth) fence = undefined;
      if (raw && quoteDepth < raw.quoteDepth) raw = undefined;
      if (quoteDepth !== previousQuoteDepth) listMargin = 0;
      previousQuoteDepth = quoteDepth;
      const opener = visible?.[index]?.replace(/^(?: {0,3}>[ \t]?)+/, "");
      const end = raw?.end ?? (!fence && opener !== undefined ? rawTextBlockEnd(opener) : undefined);
      if (end) {
        if (!raw && opener !== undefined) rawOpeners?.set(index, opener);
        fenced[index] = true;
        raw = end.test(line) ? undefined : { end, quoteDepth };
        continue;
      }
    }
    const leading = /^[ \t]*/.exec(line)![0];
    let indent = 0;
    for (const char of leading) indent += char === "\t" ? 4 - (indent % 4) : 1;
    const text = line.slice(leading.length);
    if (fence && fence.margin > indent && text) fence = undefined;
    if (!fence && inBody && text && indent < listMargin) listMargin = 0;
    const margin = fence?.margin ?? listMargin;
    const delimiter = indent >= margin && indent - margin <= 3 ? /^(`{3,}|~{3,})([\s\S]*)$/.exec(text) : null;
    if (!fence) {
      if (delimiter && !(delimiter[1]!.startsWith("`") && delimiter[2]!.includes("`"))) {
        fence = { char: delimiter[1]![0]!, len: delimiter[1]!.length, margin, line: index + 1, quoteDepth };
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

export function fencedLines(lines: string[], inBody = false): boolean[] {
  return scanFences(lines, inBody).fenced;
}

export function isEscapedMarkdownChar(text: string, at: number): boolean {
  let slashes = 0;
  for (let cursor = at - 1; cursor >= 0 && text[cursor] === "\\"; cursor--) slashes++;
  return slashes % 2 === 1;
}

/** Same-line Markdown code spans delimited by equal backtick runs. */
export function inlineCodeRanges(text: string): [number, number][] {
  const ticks = [...text.matchAll(/`+/g)];
  const ranges: [number, number][] = [];
  for (let at = 0; at < ticks.length; at++) {
    const opening = ticks[at]!;
    if (isEscapedMarkdownChar(text, opening.index!)) continue;
    const closingAt = ticks.findIndex((candidate, index) => index > at && candidate[0].length === opening[0].length);
    if (closingAt < 0) continue;
    const closing = ticks[closingAt]!;
    ranges.push([opening.index!, closing.index! + closing[0].length]);
    at = closingAt;
  }
  return ranges;
}

/** Source ranges covered by inline code spans that cross one or more lines. */
export function multilineInlineCodeRanges(lines: string[], fenced: boolean[]): Map<number, [number, number][]> {
  return scanCodeSpans(lines, fenced, false);
}

/** Single- and multiline code spans paired together in Markdown reading order. */
export function paragraphInlineCodeRanges(lines: string[], fenced: boolean[]): Map<number, [number, number][]> {
  return scanCodeSpans(lines, fenced, true);
}

function scanCodeSpans(lines: string[], fenced: boolean[], includeSameLine: boolean): Map<number, [number, number][]> {
  const ranges = new Map<number, [number, number][]>();
  const add = (line: number, start: number, end: number) => {
    const current = ranges.get(line) ?? [];
    current.push([start, end]);
    ranges.set(line, current);
  };
  let paragraph: { line: number; text: string; ticks: RegExpMatchArray[] }[] = [];
  const flush = () => {
    const runs = paragraph.flatMap((entry) => entry.ticks.map((tick) => ({
      line: entry.line,
      start: tick.index!,
      length: tick[0].length,
    })));
    for (let at = 0; at < runs.length;) {
      const opening = runs[at]!;
      if (isEscapedMarkdownChar(lines[opening.line]!, opening.start)) {
        at++;
        continue;
      }
      let closingAt = at + 1;
      while (closingAt < runs.length && runs[closingAt]!.length !== opening.length) closingAt++;
      if (closingAt >= runs.length) {
        at++;
        continue;
      }
      const closing = runs[closingAt]!;
      if (closing.line > opening.line) {
        add(opening.line, opening.start, lines[opening.line]!.length);
        for (let line = opening.line + 1; line < closing.line; line++) add(line, 0, lines[line]!.length);
        add(closing.line, 0, closing.start + closing.length);
      } else if (includeSameLine) {
        add(opening.line, opening.start, closing.start + closing.length);
      }
      at = closingAt + 1;
    }
    paragraph = [];
  };

  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(text);
    const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text);
    const listItem = /^ {0,3}(?:[-+*]|1[.)])[ \t]+/.test(text);
    if (fenced[line] || text.trim() === "" || heading || thematicBreak) {
      flush();
      if (includeSameLine && heading && !fenced[line]) {
        for (const [start, end] of inlineCodeRanges(text)) add(line, start, end);
      }
      continue;
    }
    if (listItem) flush();
    const ticks = [...text.matchAll(/`+/g)];
    paragraph.push({ line, text, ticks });
  }
  flush();
  return ranges;
}

/** A line-level view of comments in one issue body; raw lines are never changed. */
export type BodyVisibility = { hidden: boolean[]; text: string[] };
export function bodyVisibility(lines: string[], fenced: boolean[]): BodyVisibility {
  const hidden = Array(lines.length).fill(false) as boolean[];
  const text = [...lines];
  const codeSpans = paragraphInlineCodeRanges(lines, fenced);
  let inComment = false;
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!;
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
    const code = codeSpans.get(index) ?? [];
    let cursor = 0;
    let rendered = "";
    for (;;) {
      const open = raw.indexOf("<!--", cursor);
      if (open < 0) {
        rendered += raw.slice(cursor);
        break;
      }
      const codeRange = code.find(([start, end]) => start <= open && open < end);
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

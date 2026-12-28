import { noteProjection } from "./ledger-facts.js";
import { historicalFences, structuralFences, htmlBlockStart, rawHtmlBlockEnd, commentBlockEnd, commentCloseAt, commentEnd, containerFacts, legacyContainerFacts, htmlTagSpans, inlineCodeRanges, inlineCodeSpanEnds, isEscapedMarkdownChar, isIndentedCode, openerSkip, paragraphText, scanComments, startsCommentBlock } from "./scan.js";

/** Where a raw HTML block opens (0-based line): its tag as written, and whether a blank line ends it (types 6-7). */
export type RawHtmlOpener = { tag: string; endsAtBlank: boolean };
export type ArchiveMasks = {
  fenced: boolean[]; rawHtml: boolean[]; comments: boolean[];
  indentedCode: ReadonlySet<number>; nestedComments: ReadonlySet<number>; nestedFences: ReadonlySet<number>; commentOpeners: ReadonlyMap<number, number>;
  rawText: ReadonlySet<number>;
  /** Nested comments that close and reopen on one line, which still starts inside the first. */
  commentRestarts?: ReadonlySet<number>;
  rawOpeners: ReadonlyMap<number, RawHtmlOpener>;
  /** Conservative whole-line protection for managed markers, not a Markdown block. */
  inlineTagLines: ReadonlySet<number>;
  /** Line-start HTML comment openers owned by this line, not an enclosing block. */
  ownCommentStarts: ReadonlySet<number>;
  /** Visible code ranges after lexical arbitration, when needed by comments. */
  inlineCode?: ReadonlyMap<number, [number, number][]>;
};
const archiveMaskCache = new WeakMap<string[], ArchiveMasks>();

type BoundaryCodeScan = {
  candidates: ReturnType<typeof inlineCodeSpanEnds>;
  ranges: Map<number, [number, number][]>;
  through?: { line: number; end: number };
};

/** Code can own a comment opener only if the opening backticks were visible. */
function visibleCodeOnLine(text: string, index: number, code: BoundaryCodeScan): [number, number][] {
  const ranges: [number, number][] = [];
  let cursor = 0;
  if (code.through && index <= code.through.line) {
    cursor = index === code.through.line ? code.through.end : text.length;
    ranges.push([0, cursor]);
  }
  const candidates = code.candidates.get(index);
  if (candidates && cursor < text.length) {
    let tags: ReturnType<typeof htmlTagSpans> | undefined;
    for (const token of text.matchAll(/`+|<!--/g)) {
      const at = token.index!;
      if (at < cursor) continue;
      if (token[0] === "<!--") {
        if (isEscapedMarkdownChar(text, at)) continue;
        const end = commentEnd(text, at);
        if (end < 0) break;
        cursor = end;
        continue;
      }
      const end = candidates.get(at);
      if (!end || (text.includes("<") && (tags ??= htmlTagSpans(text, true)).some((tag) => tag.start < at && at < tag.end))) continue;
      code.through = end;
      cursor = end.line === index ? end.end : text.length;
      ranges.push([end.start ?? at, cursor]);
    }
  }
  if (ranges.length) code.ranges.set(index, ranges);
  return ranges;
}

/** One pass over Markdown blocks: comment syntax inside raw HTML stays raw text. */
export function markdownBlockMasks(lines: string[], fenced: boolean[], code?: BoundaryCodeScan, legacyProse = false, round22 = legacyProse): Omit<ArchiveMasks, "fenced"> {
  const rawHtml = Array(lines.length).fill(false) as boolean[];
  const comments = Array(lines.length).fill(false) as boolean[];
  const commentOpeners = new Map<number, number>();
  let commentRestarts: Set<number> | undefined;
  const rawOpeners = new Map<number, RawHtmlOpener>();
  const inlineTagLines = new Set<number>();
  const ownCommentStarts = new Set<number>();
  const indentedCode = new Set<number>();
  const { comments: nestedComments, fences: nestedFences, relativelyUnindented, rawHtml: nestedHtml, rawText, indented, origins } =
    (round22 ? legacyContainerFacts : containerFacts)(lines);
  const opens = (index: number, endsAtBlank: boolean) => rawOpeners.set(index, {
    tag: /^ {0,3}(<!--|<!\[CDATA\[|<\?|<![A-Za-z]+|<\/?[A-Za-z][A-Za-z0-9-]*)/.exec(lines[index]!)?.[1] ?? "<!--", endsAtBlank,
  });
  // A type-7 start (a lone tag, a custom element) cannot interrupt a
  // paragraph (CommonMark): `text` / `<img src=x>` / `### H` renders the H.
  let paragraph = false;
  // A comment's `block`: it is an HTML block (startsCommentBlock), so its
  // closing line ends any paragraph; an inline one leaves the paragraph on.
  // `starts`: the comment opened a line, a type-2 HTML block (round 19).
  let state: { kind: "comment"; block: boolean; starts: boolean } | { kind: "raw"; end: RegExp } | { kind: "blank" } | undefined;
  // A raw HTML block whose line also left a comment open: it stays raw to the
  // next blank line while the comment runs on to its `-->`.
  let rawUntilBlank = false;
  let nestedOrigin: number | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const blank = /^[ \t]*$/.test(line);
    // Physical ownership and HTML comment lexing have separate end rules.
    const nested = !round22 && (nestedHtml.has(index) || nestedComments.has(index)) ? origins.get(index) : undefined;
    if (nested !== undefined && !rawUntilBlank && (!state || nestedOrigin === nested)) {
      const continuing = state?.kind === "comment";
      const open = rawText.has(index) ? -1 : scanComments(line, continuing);
      if (nestedHtml.has(index)) rawHtml[index] = true;
      if (continuing || open !== -1) comments[index] = true;
      if (open >= 0) {
        commentOpeners.set(index, open);
        if (continuing) (commentRestarts ??= new Set()).add(index);
      }
      state = open === -1 ? undefined : { kind: "comment", block: true, starts: false };
      nestedOrigin = state ? nested : undefined;
      paragraph = false;
      continue;
    }
    nestedOrigin = undefined;
    if (rawUntilBlank) {
      if (blank) rawUntilBlank = false;
      else rawHtml[index] = true;
    }
    if (state?.kind === "comment") {
      comments[index] = true;
      // The comment may close and another open on this line (round 18): the
      // line still starts inside a comment, so it is no opener line, and it
      // stays in the same block or paragraph until the new one closes.
      if (commentCloseAt(line) >= 0 && scanComments(line, true, openerSkip(line)) === -1) {
        paragraph = !state.block;
        // A line-start comment's type-2 block runs on to a `-->` (round 19).
        const still = state.starts ? commentBlockEnd(line) : null;
        state = still ? { kind: "raw", end: still } : undefined;
        if (still) {
          // The rest of the block hides from this line on (W292 names it).
          rawHtml[index] = true;
          opens(index, false);
        }
      }
      continue;
    }
    if (rawUntilBlank) continue;
    if (state?.kind === "raw") {
      rawHtml[index] = true;
      if (state.end.test(line)) state = undefined;
      paragraph = false;
      continue;
    }
    if (state?.kind === "blank") {
      paragraph = false;
      if (blank) {
        state = undefined;
        continue;
      }
      rawHtml[index] = true;
      if (line.includes("<!--")) {
        const open = scanComments(line, false, openerSkip(line));
        if (open >= 0) {
          comments[index] = true;
          commentOpeners.set(index, open);
          state = { kind: "comment", block: true, starts: false };
          rawUntilBlank = true;
        }
      }
      continue;
    }
    if (fenced[index]) {
      paragraph = false;
      continue;
    }

    if (!legacyProse && nestedHtml.has(index)) {
      rawHtml[index] = true;
      paragraph = false;
      continue;
    }
    if (nestedComments.has(index) || nestedFences.has(index)) {
      paragraph = false;
      continue;
    }
    if (indented?.has(index) || isIndentedCode(line, paragraph)) {
      if (indented?.has(index) || !relativelyUnindented.has(index)) indentedCode.add(index);
      continue;
    }
    const startsInCode = code?.through !== undefined && index <= code.through.line;
    const visibleCode = code && visibleCodeOnLine(line, index, code);
    const codeRanges = visibleCode?.length ? visibleCode : code?.ranges.get(index);
    const codeAt = (at: number) => startsInCode || codeRanges?.some(([from, to]) => from <= at && at < to) === true;
    if (line.includes("<!--") && !codeAt(0) && startsCommentBlock(line)) ownCommentStarts.add(index);
    const literal = codeAt(0) ? undefined : rawHtmlBlockEnd(line, true);
    if (literal !== undefined) {
      rawHtml[index] = true;
      opens(index, false);
      if (literal instanceof RegExp) state = { kind: "raw", end: literal };
      paragraph = false;
      continue;
    }
    if (line.includes("<!--")) {
      const quoted = codeRanges ?? inlineCodeRanges(line);
      let range = 0;
      const tags = htmlTagSpans(line, true);
      let tag = 0;
      // The opener search is monotone. Reuse its code cursor rather than
      // walking every code span for every comment on the line.
      const skip = (at: number) => {
        while (quoted[range] && quoted[range]![1] <= at) range++;
        while (tags[tag] && tags[tag]!.end <= at) tag++;
        return isEscapedMarkdownChar(line, at) || (quoted[range] !== undefined && quoted[range]![0] <= at) ||
          (tags[tag] !== undefined && tags[tag]!.start < at);
      };
      let firstEnd = -1;
      const open = scanComments(line, false, skip, (_start, end) => {
        if (firstEnd < 0) firstEnd = end;
      });
      if (open >= 0) {
        // The unclosed `<!--` reaches the rendered HTML and hides what
        // follows, whichever opener it is on the line (rendered view, not
        // the CommonMark AST: `<!-- a --> b <!--` is a type-2 block there,
        // ended on this line, but the browser still sees `<!--` open: a
        // later `-->` reaches it escaped, so what follows stays hidden).
        comments[index] = true;
        commentOpeners.set(index, open);
        // Block: the line starts the comment or an HTML block that holds it.
        const holder = startsInCode ? undefined : htmlBlockStart(line);
        // A type-2 block that does not end on this line (no `-->` on it).
        const starts = !startsInCode && startsCommentBlock(line) && commentBlockEnd(line) !== null;
        state = { kind: "comment", block: starts || (!startsInCode && holder !== undefined && !(holder.type7 && paragraph)), starts };
        // A later opener on a line that starts a raw HTML block (`<div><!--
        // a --> <!-- b`): the line and the block stay raw HTML as well.
        if (holder?.end === "blank" && !(holder.type7 && paragraph)) {
          rawHtml[index] = true;
          rawUntilBlank = true;
          opens(index, true);
        }
        paragraph = false;
        continue;
      }
      if (!startsInCode && startsCommentBlock(line) && firstEnd >= 0 &&
          commentBlockEnd(line) === null && line.slice(firstEnd).trim() !== "") {
        rawHtml[index] = true;
        paragraph = false;
        continue;
      }
    }

    // `<!-- a --!> b` and no `-->`: the type-2 block is still open (round 19).
    const still = !startsInCode && startsCommentBlock(line) ? commentBlockEnd(line) : null;
    if (still) {
      rawHtml[index] = true;
      opens(index, false);
      state = { kind: "raw", end: still };
      paragraph = false;
      continue;
    }
    const start = startsInCode ? undefined : htmlBlockStart(line);
    const html: RegExp | "blank" | null | undefined = start && !(start.type7 && paragraph) ? start.end : undefined;
    // The archive marker scan protects these lines without promoting them to
    // HTML blocks for callers reading the surrounding prose.
    if (!startsInCode && html === undefined && /^ {0,3}<\/?[a-z][a-z0-9-]*(?=[ \t/>]|$)/i.test(line)) inlineTagLines.add(index);
    rawHtml[index] = html !== undefined || inlineTagLines.has(index);
    if (html === "blank") {
      state = { kind: "blank" };
      opens(index, true);
    }
    // Paragraph text only: not a heading, thematic break, setext underline or
    // a line of indented code (which cannot start a paragraph).
    // A line-start comment is a type-2 HTML block, closed on this line (an
    // open one took the comment branch above): raw HTML, not text (round 17).
    paragraph = html === undefined && paragraphText(line, paragraph) && (startsInCode || !startsCommentBlock(line));
  }
  return { rawHtml, comments, commentOpeners, rawOpeners, inlineTagLines, ownCommentStarts, indentedCode, nestedComments, nestedFences, rawText,
    ...(commentRestarts && { commentRestarts }) };
}

/** Whether a line starts inside a comment already open above it. */
export const startsInsideComment = (masks: ArchiveMasks, at: number): boolean =>
  !!masks.comments[at] && (!masks.commentOpeners.has(at) || masks.commentRestarts?.has(at) === true);

/** Does a retained line start in, and remain masked by, the same kinds of blocks? */
export function sameLiteralVisibility(left: ArchiveMasks, from: number, right: ArchiveMasks, to: number): boolean {
  return !!left.fenced[from] === !!right.fenced[to] && !!left.rawHtml[from] === !!right.rawHtml[to] &&
    !!left.comments[from] === !!right.comments[to] && startsInsideComment(left, from) === startsInsideComment(right, to);
}

export function archiveMasks(lines: string[], fenced?: boolean[]): ArchiveMasks {
  const cached = archiveMaskCache.get(lines);
  if (cached) return cached;
  noteProjection("archiveMasks");
  fenced ??= structuralFences(lines).fenced;
  const code = lines.some((line) => line.includes("`")) ? {
    candidates: inlineCodeSpanEnds(lines, fenced, true, true, (line) => /^ {0,3}\|/.test(line)),
    ranges: new Map<number, [number, number][]>(),
  } : undefined;
  const masks = { fenced, ...markdownBlockMasks(lines, fenced, code), ...(code ? { inlineCode: code.ranges } : {}) };
  archiveMaskCache.set(lines, masks);
  return masks;
}

const proseMaskCache = new WeakMap<string[], ArchiveMasks>();

/** Keep compatibility reservations separate from the authority to edit content. */
export function legacyProseMasks(lines: string[], current: ArchiveMasks): ArchiveMasks {
  const fenced = historicalFences(lines).fenced;
  if (fenced === current.fenced && containerFacts(lines).rawHtml.size === 0) return current;
  const cached = proseMaskCache.get(lines);
  if (cached) return cached;
  const masks = { fenced, ...markdownBlockMasks(lines, fenced, undefined, true) };
  proseMaskCache.set(lines, masks);
  return masks;
}

/** A line-start metadata comment begins here, outside enclosing literal blocks. */
export const ownsMetadataLine = (masks: ArchiveMasks, index: number): boolean => masks.ownCommentStarts.has(index);

/** Table operations recognize the same physical, visible pipe rows. */
export const visiblePipeLine = (text: string, masks: ArchiveMasks, index: number): boolean =>
  /^ {0,3}\|/.test(text) && !masks.fenced[index] && !masks.nestedFences.has(index) && !masks.rawHtml[index] &&
  (!masks.comments[index] || masks.commentOpeners.has(index));

/** Resolve a unique ordered marker pair, with zero-based source coordinates. */
export function managedMarkerPair(lines: string[], begin: string, end: string, from: number, to: number, exact = true) {
  const masks = archiveMasks(lines);
  let start: number | undefined;
  let stop: number | undefined;
  for (let index = from; index < to; index++) {
    if (!ownsMetadataLine(masks, index)) continue;
    const line = exact ? lines[index]! : lines[index]!.trim();
    if (line === begin) {
      if (start !== undefined || stop !== undefined) return null;
      start = index;
    } else if (line === end) {
      if (start === undefined || stop !== undefined) return null;
      stop = index;
    }
  }
  return start !== undefined && stop !== undefined ? { begin: start, end: stop } : null;
}

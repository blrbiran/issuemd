import { inlineCodeRanges, isEscapedMarkdownChar, multilineInlineCodeRanges } from "./scan.js";
import { testStage } from "./io.js";

type HashSpan = { hash: string; start: number; end: number };

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * Find W202-shaped tokens in one original source line.
 * Offsets are UTF-16 code units so callers can slice/insert without re-encoding.
 * UUIDs and all-numeric date/timestamp runs are excluded using the checker's
 * existing classification rule; so are all-letter runs (`deadbeef`,
 * `cafebabe`): a candidate needs at least one digit (round 39 #27).
 */
export function hashSpans(text: string): HashSpan[] {
  const searchable = text.replace(UUID, (uuid) => " ".repeat(uuid.length));
  const spans: HashSpan[] = [];
  for (const match of searchable.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    const hash = match[0];
    if (!/[a-f]/.test(hash) && hash.length !== 40) continue;
    if (!/[0-9]/.test(hash)) continue;
    const start = match.index!;
    spans.push({ hash, start, end: start + hash.length });
  }
  return spans;
}

type HashRepairContext = {
  links: Map<number, [number, number][]>;
  tags: Map<number, [number, number][]>;
  multilineCode: Map<number, [number, number][]>;
};

function addRange(ranges: Map<number, [number, number][]>, line: number, start: number, end: number) {
  if (end <= start) return;
  const current = ranges.get(line);
  if (current) current.push([start, end]);
  else ranges.set(line, [[start, end]]);
}

function referenceLabelRanges(lines: string[], links: Map<number, [number, number][]>): void {
  const definitions = new Set<string>();
  for (const line of lines) {
    const match = /^ {0,3}\[([^\]]+)\]:/.exec(line);
    if (match) definitions.add(match[1]!.trim().toLowerCase());
  }
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    for (const match of text.matchAll(/(!?)\[([^\]]+)\]/g)) {
      const start = match.index! + match[1]!.length + 1;
      const label = match[2]!.trim().toLowerCase();
      if (!definitions.has(label)) continue;
      const after = match.index! + match[0].length;
      if (/^\s*\[[^\]]+\]:/.test(text) && match.index! === text.indexOf("[")) continue;
      const next = text[after];
      if (next === "(") continue;
      addRange(links, line, start, start + match[2]!.length);
    }
  }
}

function referenceTitleRanges(lines: string[], links: Map<number, [number, number][]>): void {
  for (let line = 0; line < lines.length; line++) {
    if (!/^ {0,3}\[[^\]]+\]:/.test(lines[line]!)) continue;
    for (let titleLine = line + 1; titleLine < lines.length; titleLine++) {
      const next = lines[titleLine]!;
      if (!/^ {0,3}["'(]/.test(next)) break;
      addRange(links, titleLine, 0, next.length);
      if (/["')]\s*$/.test(next)) break;
    }
  }
}

/** `open`, when given, collects every line (blank ones too) an HTML tag is still open on. */
export function hashRepairRanges(lines: string[], fenced: boolean[], open?: Set<number>): HashRepairContext {
  const links = markdownLinkDestinationRanges(lines);
  referenceLabelRanges(lines, links);
  referenceTitleRanges(lines, links);
  return {
    links,
    tags: htmlTagRanges(lines, open),
    multilineCode: multilineInlineCodeRanges(lines, fenced),
  };
}

export function hashRepairContextSkipReason(
  line: string,
  lineIndex: number,
  span: HashSpan,
  ranges: HashRepairContext,
): string | undefined {
  if ((ranges.links.get(lineIndex) ?? []).some(([start, end]) => span.start >= start && span.end <= end)) {
    return "Markdown link destination";
  }
  if ((ranges.tags.get(lineIndex) ?? []).some(([start, end]) => span.start >= start && span.end <= end)) {
    return "raw HTML tag or attribute";
  }
  if ((ranges.multilineCode.get(lineIndex) ?? []).some(([start, end]) => span.start >= start && span.end <= end)) {
    return "multiline inline-code span";
  }
  if (span.start > 0 && line[span.start - 1] === "\\") return "escaped by a preceding backslash";
  return undefined;
}

const IDENT_CHAR = /[A-Za-z0-9_\-/:]/;

/**
 * The whole identifier a hash-shaped run sits inside, or undefined when the
 * run stands alone. A run is embedded when an identifier character (or a dot
 * that joins alphanumerics) touches it directly: `g-a4533921`, `v1.2.3-abcdef1`,
 * `src/abc1234.ts`, `sha256:deadbeef`, `file.a1b2c3d`.
 */
function identifierAround(line: string, span: HashSpan): string | undefined {
  const left = line[span.start - 1];
  const right = line[span.end];
  const leftJoined = left !== undefined &&
    (IDENT_CHAR.test(left) || (left === "." && IDENT_CHAR.test(line[span.start - 2] ?? "")));
  const rightJoined = right !== undefined &&
    (IDENT_CHAR.test(right) || (right === "." && /[A-Za-z0-9]/.test(line[span.end + 1] ?? "")));
  if (!leftJoined && !rightJoined) return undefined;
  let start = span.start;
  while (start > 0) {
    const char = line[start - 1]!;
    if (IDENT_CHAR.test(char)) start--;
    else if (char === "." && IDENT_CHAR.test(line[start]!)) start--;
    else break;
  }
  let end = span.end;
  while (end < line.length) {
    const char = line[end]!;
    if (IDENT_CHAR.test(char)) end++;
    else if (char === "." && /[A-Za-z0-9]/.test(line[end + 1] ?? "")) end++;
    else break;
  }
  return line.slice(start, end);
}

/** Why an otherwise-W202 source span is unsafe to wrap in inline code. */
export function hashRepairSkipReason(line: string, span: HashSpan): string | undefined {
  return hashRepairSkipReasonFromFacts(lineRepairFacts(line), span);
}

type Range = { start: number; end: number };

/**
 * Everything `hashRepairSkipReason` decides about one line, computed once.
 * The prose scan asks about every `#N` on a line; before this each span
 * re-ran the email, URL, tag and link matchers over the whole line, which is
 * O(references × line length) on a dense line (round 78). The reasons and
 * their priority are unchanged.
 */
export type LineRepairFacts = string | {
  line: string;
  commentSpans: Range[];
  unmatchedCodeDelimiter: boolean;
  destinations?: Range[];
  referenceDefinition: boolean;
  tags?: Range[];
  unterminatedTag: boolean;
  emails?: Range[];
  urls?: Range[];
};

function commentSpans(line: string, code: [number, number][]): Range[] {
  const inCode = (at: number) => code.some(([start, end]) => start <= at && at < end);
  const spans: Range[] = [];
  let cursor = 0;
  for (;;) {
    const open = line.indexOf("<!--", cursor);
    if (open < 0) return spans;
    if (inCode(open) || isEscapedMarkdownChar(line, open)) { cursor = open + 4; continue; }
    const close = line.indexOf("-->", open + 4);
    const end = close < 0 ? line.length : close + 3;
    spans.push({ start: open, end });
    if (close < 0) return spans;
    cursor = end;
  }
}

/** Build one line's facts. Stages `hash-line-scan` so tests can pin the count. */
export function lineRepairFacts(line: string): LineRepairFacts {
  testStage("hash-line-scan");
  // Without one of these delimiters only adjacency to an identifier matters.
  // Avoid allocating the position index for ordinary prose, even with many ids.
  if (!/[<\[\]`@]|:\/\/|www\./i.test(line)) return line;
  const codeRanges = inlineCodeRanges(line);
  const inCode = (at: number) => codeRanges.some(([start, end]) => start <= at && at < end);
  let unmatchedCodeDelimiter = false;
  for (const marker of line.matchAll(/`+/g)) {
    if (!inCode(marker.index!)) { unmatchedCodeDelimiter = true; break; }
  }
  return {
    line,
    commentSpans: line.includes("<!--") ? commentSpans(line, codeRanges) : [],
    unmatchedCodeDelimiter,
    referenceDefinition: /^\s*\[[^\]]+\]:/.test(line),
    unterminatedTag: /<[A-Za-z][^>]*$/.test(line),
  };
}

/** The ranges arrive in start order. Keep the farthest end across nested links. */
function coverRanges(ranges: Range[]): Range[] {
  let farthest = 0;
  for (const range of ranges) {
    farthest = Math.max(range.end, farthest);
    range.end = farthest;
  }
  return ranges;
}

function within(ranges: readonly Range[], start: number, end: number): boolean {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ranges[mid]!.start <= start) low = mid + 1;
    else high = mid;
  }
  return low > 0 && ranges[low - 1]!.end >= end;
}

function matchRanges(line: string, pattern: RegExp): Range[] {
  return Array.from(line.matchAll(pattern), (match) => ({ start: match.index!, end: match.index! + match[0].length }));
}

/** `hashRepairSkipReason` against precomputed facts: same reasons, same order. */
function syntaxSkipReason(facts: Exclude<LineRepairFacts, string>, { start, end }: HashSpan): string | undefined {
  const { line } = facts;
  // Only a hash inside a comment is comment text; a stamp elsewhere on the line is not (round 41 A5).
  if (within(facts.commentSpans, start, start + 1)) return "HTML comment syntax";
  if (facts.unmatchedCodeDelimiter) return "unmatched inline-code delimiter";
  if (within(facts.destinations ??= coverRanges(markdownLinkDestinations(line)), start, end)) return "Markdown link destination";
  if (facts.referenceDefinition) return "Markdown reference definition";
  if (within(facts.tags ??= htmlTagSpans(line), start, end)) return "raw HTML tag or attribute";
  if (facts.unterminatedTag) return "unterminated raw HTML tag";
  facts.emails ??= line.includes("@") ? matchRanges(line, /<?[A-Z0-9.!#$%&'*+\/?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z0-9-]+>?/gi) : [];
  if (within(facts.emails, start, end)) return "email autolink";
  if (within(facts.urls ??= matchRanges(line, /(?:\b[a-z][a-z0-9+.-]{0,31}:\/\/|\bwww\.)[^\s<>]+/gi), start, end)) return "bare URL";
  return undefined;
}

export function hashRepairSkipReasonFromFacts(facts: LineRepairFacts, span: HashSpan): string | undefined {
  if (typeof facts !== "string") {
    const reason = syntaxSkipReason(facts, span);
    if (reason) return reason;
  }
  // A hash-shaped run inside a longer identifier is not a hash: `g-a4533921`,
  // `orca/g-7bc46b3e`, `v1.2.3-abcdef1`, `src/abc1234.ts`, `sha256:deadbeef`.
  // Wrapping half of it makes the id unusable, so skip the whole token and
  // name it (dogfood #179). Specific reasons above win: a bare URL's reason
  // should not degrade to "part of a longer identifier".
  const identifier = identifierAround(typeof facts === "string" ? facts : facts.line, span);
  if (identifier) return `part of a longer identifier: ${identifier}`;
  return undefined;
}

function inlineLinkClose(source: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let at = from; at < source.length; at++) {
    const char = source[at]!;
    if (char === "\\") { at++; continue; }
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(") {
      depth++;
    } else if (char === ")") {
      if (depth === 0) return at;
      depth--;
    }
  }
  return source.length;
}

function markdownLinkDestinationRanges(lines: string[]): Map<number, [number, number][]> {
  const source = lines.join("\n");
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  const ranges = new Map<number, [number, number][]>();
  const add = (start: number, end: number) => {
    if (end <= start) return;
    let low = 0;
    let high = lineStarts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (lineStarts[mid]! <= start) low = mid + 1;
      else high = mid;
    }
    let line = Math.max(0, low - 1);
    while (line < lines.length && lineStarts[line]! < end) {
      const from = Math.max(start, lineStarts[line]!) - lineStarts[line]!;
      const to = Math.min(end, lineStarts[line]! + lines[line]!.length) - lineStarts[line]!;
      if (to > from) {
        const current = ranges.get(line);
        if (current) current.push([from, to]);
        else ranges.set(line, [[from, to]]);
      }
      line++;
    }
  };
  const escaped = (at: number) => {
    let slashes = 0;
    for (let cursor = at - 1; cursor >= 0 && source[cursor] === "\\"; cursor--) slashes++;
    return slashes % 2 === 1;
  };
  for (let line = 0; line < lines.length; line++) {
    const definition = /^ {0,3}\[[^\]]+\]:/.exec(lines[line]!);
    if (!definition) continue;
    const lineStart = lineStarts[line]!;
    add(lineStart + definition[0].length, lineStart + lines[line]!.length);
    for (let titleLine = line + 1; titleLine < lines.length && /^[ \t]+\S/.test(lines[titleLine]!); titleLine++) {
      add(lineStarts[titleLine]!, lineStarts[titleLine]! + lines[titleLine]!.length);
    }
  }

  for (const match of source.matchAll(/\]\(/g)) {
    const closeBracket = match.index!;
    if (escaped(closeBracket)) continue;
    let cursor = closeBracket + 2;
    while (/\s/.test(source[cursor] ?? "")) cursor++;
    if (source[cursor] === "<") {
      const start = ++cursor;
      for (; cursor < source.length; cursor++) {
        if (source[cursor] === "\\") { cursor++; continue; }
        if (source[cursor] === ">") break;
      }
      add(start, inlineLinkClose(source, cursor + 1));
      continue;
    }

    const start = cursor;
    let depth = 0;
    for (; cursor < source.length; cursor++) {
      const char = source[cursor]!;
      if (char === "\\") { cursor++; continue; }
      if (char === "(") depth++;
      else if (char === ")") {
        if (depth === 0) break;
        depth--;
      } else if (/\s/.test(char) && depth === 0) break;
    }
    add(start, inlineLinkClose(source, cursor));
  }
  return ranges;
}

export function htmlTagRanges(lines: string[], open?: Set<number>): Map<number, [number, number][]> {
  const ranges = new Map<number, [number, number][]>();
  let pending: { line: number; start: number; end: number }[] | undefined;
  let quote = "";
  const add = (line: number, start: number, end: number) => addRange(ranges, line, start, end);

  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    let at = 0;
    if (pending) {
      for (; at < text.length; at++) {
        const char = text[at]!;
        if (quote) {
          if (char === quote) quote = "";
        } else if (char === "'" || char === '"') {
          quote = char;
        } else if (char === ">") {
          pending.push({ line, start: 0, end: at + 1 });
          for (const span of pending) add(span.line, span.start, span.end);
          pending = undefined;
          at++;
          break;
        }
      }
      if (pending) {
        pending.push({ line, start: 0, end: text.length });
        open?.add(line);
        continue;
      }
    }
    for (; at < text.length; at++) {
      at = text.indexOf("<", at);
      if (at < 0) break;
      if (!/[A-Za-z/]/.test(text[at + 1] ?? "")) continue;
      let end = at + 1;
      quote = "";
      for (; end < text.length; end++) {
        const char = text[end]!;
        if (quote) {
          if (char === quote) quote = "";
        } else if (char === "'" || char === '"') {
          quote = char;
        } else if (char === ">") {
          add(line, at, end + 1);
          at = end;
          break;
        }
      }
      if (end >= text.length) {
        pending = [{ line, start: at, end: text.length }];
        open?.add(line);
        break;
      }
    }
  }
  if (pending) for (const span of pending) add(span.line, span.start, span.end);
  return ranges;
}

function markdownLinkDestinations(line: string): { start: number; end: number }[] {
  const destinations: { start: number; end: number }[] = [];
  for (const match of line.matchAll(/\]\(/g)) {
    const open = match.index! + match[0].length - 1;
    let start = open + 1;
    if (line[start] === "<") {
      start++;
      const end = line.indexOf(">", start);
      if (end >= 0 && (line[end + 1] === ")" || /\s/.test(line[end + 1] ?? ""))) destinations.push({ start, end });
      continue;
    }
    let depth = 1;
    let escaped = false;
    for (let at = start; at < line.length; at++) {
      const char = line[at]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
      } else if (char === "(") {
        depth++;
      } else if (char === ")" && --depth === 0) {
        destinations.push({ start, end: at });
        break;
      }
    }
  }
  return destinations;
}

function htmlTagSpans(line: string): { start: number; end: number }[] {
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
      } else if (char === ">") {
        break;
      }
    }
    spans.push({ start: at, end: Math.min(end + 1, line.length) });
    if (end < line.length) at = end;
    else break;
  }
  return spans;
}

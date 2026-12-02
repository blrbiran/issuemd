/**
 * Round-order stamps (round 38, spec §4.1): ` <!-- issuemd:seq N YYYY-MM-DD -->`
 * at the end of a label line. This module owns the grammar; it never decides
 * which line gets a stamp or how blocks are ordered.
 */
import { bodyVisibility, fencedLines, inlineCodeRanges, isEscapedMarkdownChar } from "./scan.js";

export type Stamp = { seq: number; date: string };

// N is 1..999999999; the date has a real month (01–12) and day (01–31).
const SEQ = "[1-9]\\d{0,8}";
const DATE = "\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])";
const TRAILING_STAMP = new RegExp(` <!-- issuemd:seq (${SEQ}) (${DATE}) -->$`);
const STAMP_COMMENT = new RegExp(`^<!-- issuemd:seq ${SEQ} ${DATE} -->$`);

/** The stamp at the end of `line`, if it has exactly the stamp grammar. */
export function parseStamp(line: string): Stamp | undefined {
  const match = TRAILING_STAMP.exec(line);
  return match ? { seq: Number(match[1]), date: match[2]! } : undefined;
}

/** `line` without its trailing stamp and that stamp's one leading space. */
export function stripSeqStamp(line: string): string {
  // Fast path: label parsing calls this on every body line.
  if (!line.endsWith(" -->")) return line;
  const match = TRAILING_STAMP.exec(line);
  return match ? line.slice(0, match.index) : line;
}

/** True for the text of one seq stamp comment, `<!-- issuemd:seq N YYYY-MM-DD -->`. */
export function isSeqStampComment(text: string): boolean {
  return STAMP_COMMENT.test(text);
}

/**
 * Whether `line` holds an issuemd marker other than seq stamps. Seq stamps
 * are not managed data (§8 R4): losing one only weakens ordering.
 */
export function hasNonStampMarker(line: string): boolean {
  for (let at = line.indexOf("<!-- issuemd:"); at >= 0; at = line.indexOf("<!-- issuemd:", at + 1)) {
    const close = line.indexOf("-->", at);
    if (close < 0 || !isSeqStampComment(line.slice(at, close + 3))) return true;
  }
  return false;
}

/**
 * Why a stamp may not go at the end of `line` (R5), or undefined when it may:
 * a stamp after an unclosed comment or code span would be swallowed by it,
 * and one after a hard break would change the rendering.
 */
function unstampable(line: string): string | undefined {
  if (parseStamp(line)) return "already stamped";
  if (/(?: {2}|\\)$/.test(line)) return "ends with a hard line break";
  return openSpan(line);
}

/** An inline code span or HTML comment that `line` opens and does not close. */
function openSpan(line: string): string | undefined {
  const code = inlineCodeRanges(line);
  const inCode = (at: number) => code.some(([start, end]) => start <= at && at < end);
  for (const tick of line.matchAll(/`+/g)) {
    if (!inCode(tick.index!) && !isEscapedMarkdownChar(line, tick.index!)) return "has an unclosed code span";
  }
  let cursor = 0;
  for (;;) {
    const open = line.indexOf("<!--", cursor);
    if (open < 0) return undefined;
    if (inCode(open) || isEscapedMarkdownChar(line, open)) {
      cursor = open + 4;
      continue;
    }
    const close = line.indexOf("-->", open + 4);
    if (close < 0) return "has an unclosed HTML comment";
    cursor = close + 3;
  }
}

/**
 * The stamp that renders as a stamp on a visible label line: the trailing
 * stamp, unless an earlier comment or code span on the line swallows it.
 * Callers pass only lines outside fences and HTML comments.
 */
export function visibleStamp(line: string): Stamp | undefined {
  const stamp = parseStamp(line);
  return stamp && !openSpan(stripSeqStamp(line)) ? stamp : undefined;
}

/** `line` with `stamp` appended, or undefined when stamping it is unsafe (R5). */
export function stampLine(line: string, stamp: Stamp): string | undefined {
  if (unstampable(line)) return undefined;
  return `${line} <!-- issuemd:seq ${stamp.seq} ${stamp.date} -->`;
}

/**
 * The largest stamp number for numbering the next round. Lines in fences or
 * inside HTML comments are quoted text and do not count. Any other trailing
 * stamp counts, even one an earlier span on its line may swallow: numbering
 * may skip a value but must never reuse one, so over-counting is the safe
 * side. 0 when there is none.
 */
export function maxStampSeq(lines: readonly string[]): number {
  if (!lines.some((line) => TRAILING_STAMP.test(line))) return 0;
  const all = [...lines];
  const fenced = fencedLines(all, true);
  const visibility = bodyVisibility(all, fenced);
  let max = 0;
  all.forEach((line, at) => {
    const stamp = parseStamp(line);
    if (!stamp || fenced[at] || visibility.hidden[at]) return;
    max = Math.max(max, stamp.seq);
  });
  return max;
}

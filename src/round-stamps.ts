/**
 * Round-order stamps (round 38, spec §4.1): ` <!-- issuemd:seq N YYYY-MM-DD -->`
 * at the end of a label line. This module owns the grammar; it never decides
 * which line gets a stamp or how blocks are ordered.
 */
import { bodyLabels } from "./ledger-edit.js";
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
 * Whether the 1-based UTF-16 `column` of `line` falls inside an HTML comment
 * span of that line: `<!-- … -->`, an unclosed `<!--` running to the end, or
 * text before a `-->` that closes a comment opened on an earlier line.
 * Comment openers inside inline code or escaped are not comments.
 */
export function inCommentSpan(line: string, column: number): boolean {
  const at = column - 1;
  const code = inlineCodeRanges(line);
  const inCode = (index: number) => code.some(([start, end]) => start <= index && index < end);
  let cursor = 0;
  const firstClose = line.indexOf("-->");
  const firstOpen = line.indexOf("<!--");
  if (firstClose >= 0 && (firstOpen < 0 || firstClose < firstOpen) && at < firstClose + 3) return true;
  for (;;) {
    const open = line.indexOf("<!--", cursor);
    if (open < 0) return false;
    if (inCode(open) || isEscapedMarkdownChar(line, open)) {
      cursor = open + 4;
      continue;
    }
    const close = line.indexOf("-->", open + 4);
    const end = close < 0 ? line.length : close + 3;
    if (at >= open && at < end) return true;
    if (close < 0) return false;
    cursor = end;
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

/** The largest stamp number the grammar accepts. */
export const MAX_STAMP_SEQ = 999_999_999;

/**
 * Why `stamp` may not go at the end of `line`, or undefined when it may: the
 * line is unsafe to stamp (R5), or the stamp itself is outside the grammar,
 * so `parseStamp` would not read back what was written.
 */
export function stampRefusal(line: string, stamp: Stamp): string | undefined {
  if (!Number.isInteger(stamp.seq) || stamp.seq < 1 || stamp.seq > MAX_STAMP_SEQ) return `would need stamp number ${stamp.seq}, past ${MAX_STAMP_SEQ}`;
  if (!new RegExp(`^${DATE}$`).test(stamp.date)) return `would need an invalid stamp date ${stamp.date}`;
  return unstampable(line);
}

/** `line` with `stamp` appended, or undefined when `stampRefusal` names a reason. */
export function stampLine(line: string, stamp: Stamp): string | undefined {
  if (stampRefusal(line, stamp)) return undefined;
  return `${line} <!-- issuemd:seq ${stamp.seq} ${stamp.date} -->`;
}

/**
 * Strip every visible stamp on lines [from, to) of `lines` (0-based), with
 * fence and comment masks computed on all of `lines`: an append's text is
 * the caller's, and only the tool writes stamps. Returns the new lines and
 * how many stamps went.
 */
export function stripVisibleStamps(lines: readonly string[], from: number, to: number): { lines: string[]; stripped: number } {
  const out = [...lines];
  let stripped = 0;
  for (const at of visibleStamps(lines).keys()) {
    if (at < from || at >= to) continue;
    out[at] = stripSeqStamp(out[at]!);
    stripped++;
  }
  return { lines: out, stripped };
}

/**
 * The largest stamp number for numbering the next round. Only a visible
 * label line carries a stamp: lines in fences or inside HTML comments are
 * quoted text, and a stamp on a prose line is not one (it would let pasted
 * text inflate numbering). A trailing stamp on a label line counts even when
 * an earlier span on the line may swallow it: numbering may skip a value but
 * must never reuse one, so over-counting is the safe side. 0 when there is
 * none.
 */
export function maxStampSeq(lines: readonly string[]): number {
  if (!lines.some((line) => TRAILING_STAMP.test(line))) return 0;
  const all = [...lines];
  let max = 0;
  for (const at of labelLines(all).keys()) {
    const stamp = parseStamp(all[at]!);
    if (stamp) max = Math.max(max, stamp.seq);
  }
  return max;
}

export type StampCounts = { restored: number; dropped: number; stripped: number };

/** The stamps that render as stamps: on lines outside fences and comments, by line index. */
function visibleStamps(lines: readonly string[]): Map<number, string> {
  const found = new Map<number, string>();
  if (!lines.some((line) => TRAILING_STAMP.test(line))) return found;
  const all = [...lines];
  const fenced = fencedLines(all, true);
  const visibility = bodyVisibility(all, fenced);
  all.forEach((line, at) => {
    if (fenced[at] || visibility.hidden[at]) return;
    const stamp = visibleStamp(line);
    if (stamp) found.set(at, `${stamp.seq} ${stamp.date}`);
  });
  return found;
}

/** `visibleStamps` on visible label lines only: the stamps that count (round 38 §4.1). */
function labelStamps(lines: readonly string[], labels = labelLines(lines)): Map<number, string> {
  return new Map([...visibleStamps(lines)].filter(([at]) => labels.has(at)));
}

/** Visible label lines of a body (0-based index → label name). */
function labelLines(lines: readonly string[]): Map<number, string> {
  const all = [...lines];
  return new Map([...bodyLabels(all, 1, all.length)].map(({ label, line }) => [line - 1, label]));
}

/**
 * Keep the stamps of a replaced body honest (round 38 spec §8 R7, §9 Q4).
 * Stamp identity is the stamp text: a stamp of the old body may sit on any
 * label line of the new one (a renamed or moved label keeps it), at most as
 * many times as the old body had it; any other visible stamp, and any stamp
 * on a line that is not a label line, is stripped, since only the tool writes
 * stamps and only a label line carries one. A label line left without a stamp
 * gets its old one back when its name is unique in both bodies and that
 * stamp text has budget left (one append gives several labels the same
 * stamp). Old stamps neither kept nor restored are dropped. Only stamps
 * outside fences and HTML comments count on either side; quoted stamp text
 * is left as written. `oldBody`/`newBody` are the
 * body lines below the heading.
 */
export function reconcileStamps(oldBody: readonly string[], newBody: readonly string[]): StampCounts & { lines: string[] } {
  const lines = [...newBody];
  const oldStamps = labelStamps(oldBody);
  const budget = new Map<string, number>();
  for (const text of oldStamps.values()) budget.set(text, (budget.get(text) ?? 0) + 1);
  let stripped = 0;
  const newLabelLines = labelLines(newBody);
  for (const [at, text] of visibleStamps(newBody)) {
    const left = budget.get(text) ?? 0;
    if (left > 0 && newLabelLines.has(at)) {
      budget.set(text, left - 1);
    } else {
      lines[at] = stripSeqStamp(lines[at]!);
      stripped++;
    }
  }
  let restored = 0;
  if (oldStamps.size > 0) {
    const oldLabels = labelLines(oldBody);
    const newLabels = labelLines(lines);
    const unique = (labels: Map<number, string>) => {
      const counts = new Map<string, number>();
      for (const name of labels.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
      return (name: string) => counts.get(name) === 1;
    };
    const uniqueOld = unique(oldLabels);
    const uniqueNew = unique(newLabels);
    const oldByName = new Map<string, string>();
    for (const [at, name] of oldLabels) {
      const text = oldStamps.get(at);
      if (text && uniqueOld(name)) oldByName.set(name, text);
    }
    for (const [at, name] of newLabels) {
      const text = oldByName.get(name);
      if (!text || !uniqueNew(name) || (budget.get(text) ?? 0) <= 0 || parseStamp(lines[at]!)) continue;
      const [seq, date] = text.split(" ");
      const stamped = stampLine(lines[at]!, { seq: Number(seq), date: date! });
      if (!stamped) continue;
      lines[at] = stamped;
      budget.set(text, budget.get(text)! - 1);
      restored++;
    }
  }
  const dropped = [...budget.values()].reduce((sum, left) => sum + left, 0);
  return { lines, restored, dropped, stripped };
}

/** The one stderr line for non-zero stamp counts (round 38 §8 R9), or "". */
export function stampCountsLine(counts: StampCounts): string {
  return counts.restored + counts.dropped + counts.stripped === 0 ? "" :
    `stamps: restored ${counts.restored}, dropped ${counts.dropped}, stripped ${counts.stripped}\n`;
}

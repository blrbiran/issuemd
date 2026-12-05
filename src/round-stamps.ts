/** Reconcile round stamps against the ledger body label rules. */
import { bodyLabels } from "./ledger-edit.js";
import { bodyVisibility, fencedLines } from "./scan.js";
import { hasTrailingStamp, parseStamp, stampLine, stripSeqStamp, visibleStamp } from "./round-stamp-syntax.js";

export { inCommentSpan } from "./markdown-comments.js";
export { hasNonStampMarker, isSeqStampComment, MAX_STAMP_SEQ, parseStamp, stampLine, stampRefusal, stripSeqStamp, visibleStamp, type Stamp } from "./round-stamp-syntax.js";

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
  if (!lines.some(hasTrailingStamp)) return 0;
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
  if (!lines.some(hasTrailingStamp)) return found;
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

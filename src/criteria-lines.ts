/**
 * The one rule for criteria text, whatever carries it: `criteria`/`narrow`
 * (`--criteria`, `--criteria-file`) and since round 10 `new` and its
 * manifest items. Pure: commands read the input, this decides what it may be.
 */
import { provenCellParts } from "./criteria-items-record.js";
import { bodyLabels } from "./ledger-edit.js";
import { labelLine, ZH_VOCABULARY } from "./vocabulary.js";
import { CRITERIA_ITEM_MARKER } from "./criteria-list-item.js";

export const CRITERIA_ONE_LINE_HINT = "pass the criteria as a list with --criteria-file PATH|-";

function criteriaBlockProblem(lines: string[]): string | undefined {
  if (lines.some((line) => /<!--|-->/.test(line))) return "it contains an HTML comment delimiter";
  // Interior blank lines change how the block reads as a list and would be
  // filtered out on the way in; refuse rather than silently drop them
  // (independent review of #169).
  const interiorBlank = lines.findIndex((line, index) =>
    line.trim() === "" && lines.slice(0, index).some((prior) => prior.trim() !== "") &&
    lines.slice(index).some((later) => later.trim() !== ""));
  if (interiorBlank >= 0) return "blank lines are not allowed inside the criteria block; write one item per line with no separators";
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.some((line) => /^ {0,3}#{1,6}(?:\s|$)/.test(line))) return "it contains a top-level heading";
  // A single line that is itself a list item must stay a list: writing it
  // inline (`**验收判据**：1. only`) changes how the item is read.
  if (nonEmpty.length === 1) {
    const only = nonEmpty[0]!;
    if (parseLabelLineSafe(only)) return "it looks like a bold label line, not criteria text";
    return undefined;
  }
  // Multiple lines: every line must be a list item or an indented continuation
  // of one, and the first line must open a list.
  if (!LIST_ITEM_ANY.test(nonEmpty[0]!)) return "the first line of a multi-line block must be a list item (`1. …` or `- …`)";
  for (const line of nonEmpty) {
    if (parseLabelLineSafe(line)) return `'${line.trim()}' is a bold label line, not a list item`;
    if (LIST_ITEM_ANY.test(line) || /^[ \t]+\S/.test(line)) continue;
    return `'${line.trim()}' is plain prose; write one item per line (a line that is not a list item ends the block)`;
  }
  return undefined;
}

/**
 * The one rule for criteria text, whatever carries it (`--criteria`,
 * `--criteria-file`, a `new` manifest item). `inline`: the lines are one
 * `--criteria` line, which may be the flat `；`-joined form show/find print.
 */
export function criteriaLines(lines: string[], inline: boolean): { lines: string[]; note?: string } | { problem: string } {
  // The flat `；`-joined form that show/find print is not a list, but when the
  // #211 rule proves its boundaries (same splitter as sync --criteria-items),
  // write it back as the list it came from instead of collapsing it into one
  // item (round 37 B1, dogfood #220 criterion 3). Unprovable text stays one item.
  let note: string | undefined;
  if (inline && lines.length === 1) {
    const parts = provenCellParts(lines[0]!);
    if (parts && criteriaBlockProblem(parts) === undefined) {
      lines = parts;
      note = `note: split flat criteria into ${parts.length} items\n`;
    }
  }
  const problem = criteriaBlockProblem(lines);
  if (problem) return { problem };
  return { lines, ...(note ? { note } : {}) };
}

/** A `new` manifest item's `criteria`: a `--criteria` string, or one-line items without list markers. */
export function manifestCriteriaLines(value: string | readonly string[]): { lines: string[] } | { problem: string } {
  if (typeof value === "string") {
    if (value.trim() === "" || /[\r\n\u2028\u2029]/.test(value)) return { problem: "criteria must be one non-blank line (or an array of items)" };
    return criteriaLines([value], true);
  }
  if (value.length === 0 || value.some((item) => item.trim() === "" || /[\r\n\u2028\u2029]/.test(item) || LIST_ITEM_ANY.test(item))) {
    return { problem: "criteria items must be non-blank single lines without list markers" };
  }
  return criteriaLines(value.length === 1 ? [value[0]!] : value.map((item, index) => `${index + 1}. ${item}`), false);
}

const LIST_ITEM_ANY = new RegExp(String.raw`^ {0,3}(?:${CRITERIA_ITEM_MARKER})[ \t]+\S`);

function parseLabelLineSafe(line: string): boolean {
  // Mirrors the reader's label grammar closely enough to refuse a label line
  // that would split the criteria block; `bodyLabels` is the authority. Read
  // it under a criteria label: a colon-less `**X**（…）` there is content
  // (round 39 §12 item 6), not a split.
  return [...bodyLabels([labelLine(ZH_VOCABULARY, ZH_VOCABULARY.criteria), line], 1, 2)].some((found) => found.line === 2);
}


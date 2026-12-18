/**
 * `criteria` and `narrow`: replace an issue's criteria, and record a review round.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { executeWrite, previewRequired, UNGUARDED } from "../write/executor.js";
import { needsFullToken, needsPreview } from "../write/text.js";
import { criteriaItemInput } from "./criteria-item-input.js";
import { planCriteria, planNarrow } from "../write/planners/criteria.js";
import { type RunContext, checkPreviewInputs } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { provenCellParts } from "../criteria-items-record.js";
import { bodyLabels, trimBlank } from "../ledger-edit.js";
import { reviewNoteInput } from "../write/review-note.js";
import { COMMANDS } from "../cli-help.js";
import { err, CliResult } from "../cli-result.js";
import { readBodyFile, readCriteriaFile } from "./write-shared.js";
import { operationDigest } from "../preview-operation.js";
import { retryPreview } from "../cli-token.js";
import { CRITERIA_ITEM_MARKER } from "../criteria-list-item.js";

const CRITERIA_ONE_LINE_HINT = "pass the criteria as a list with --criteria-file PATH|-";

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

function criteriaInput(context: RunContext, v: Values, verb: "criteria" | "narrow"): { lines: string[]; note?: string } | CliResult {
  if (v.criteria != null && v["criteria-file"] != null) {
    return err(`issuemd ${verb}: choose --criteria or --criteria-file\n`, 2);
  }
  let lines: string[];
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(context, v["criteria-file"], verb);
    if ("code" in read) return read;
    lines = read.lines;
  } else if (v.criteria != null) {
    if (v.criteria.trim() === "") {
      return err(`issuemd ${verb}: --criteria is empty; write the criteria text, or use --criteria-file\n`, 2);
    }
    if (/[\r\n\u2028\u2029]/.test(v.criteria)) {
      return err(`issuemd ${verb}: --criteria must be one line; ${CRITERIA_ONE_LINE_HINT}\n`, 2);
    }
    lines = [v.criteria];
  } else {
    return err(`issuemd ${verb}: pass --criteria TEXT or --criteria-file PATH|-\n`, 2);
  }
  // The flat `；`-joined form that show/find print is not a list, but when the
  // #211 rule proves its boundaries (same splitter as sync --criteria-items),
  // write it back as the list it came from instead of collapsing it into one
  // item (round 37 B1, dogfood #220 criterion 3). Unprovable text stays one item.
  let note: string | undefined;
  if (v.criteria != null) {
    const parts = provenCellParts(v.criteria);
    if (parts && criteriaBlockProblem(parts) === undefined) {
      lines = parts;
      note = `note: split flat criteria into ${parts.length} items\n`;
    }
  }
  const problem = criteriaBlockProblem(lines);
  if (problem) return err(`issuemd ${verb}: --criteria cannot be used here because ${problem}\n`, 2);
  return { lines, ...(note ? { note } : {}) };
}

const LIST_ITEM_ANY = new RegExp(String.raw`^ {0,3}(?:${CRITERIA_ITEM_MARKER})[ \t]+\S`);

function parseLabelLineSafe(line: string): boolean {
  // Mirrors the reader's label grammar closely enough to refuse a label line
  // that would split the criteria block; `bodyLabels` is the authority. Read
  // it under a criteria label: a colon-less `**X**（…）` there is content
  // (round 39 §12 item 6), not a split.
  return [...bodyLabels(["**验收判据**：", line], 1, 2)].some((found) => found.line === 2);
}

export function cmdCriteria(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  const item = criteriaItemInput(v);
  if (item) {
    if ("code" in item) return item;
    if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
    // A pre-upgrade preview of a pasted marker described a different physical line.
    if (item.prefixed && context.operation != null) context.operation = operationDigest("criteria-item-prefix-v1", [context.operation], {});
    return executeWrite(context, file, !!v["dry-run"], previewRequired(needsPreview("issuemd criteria item edit:"),
      needsFullToken("issuemd criteria", "item edit")), planCriteria, { idText, edit: { item: item.mutation } });
  }
  if (file != null && idText != null && rest.length === 2) {
    const inputRefusal = checkPreviewInputs(context, file, "criteria", v, "criteria-file");
    if (inputRefusal) return inputRefusal;
  }
  const input = criteriaInput(context, v, "criteria");
  if ("code" in input) return input;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
  }
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planCriteria, { idText, edit: input, replaceArchived: !!v["replace-archived-criteria"] });
}

export function cmdNarrow(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.narrow.usage}\n`, 2);
  }
  if (v.note != null && v["note-file"] != null) return err("issuemd narrow: choose --note or --note-file\n", 2);
  const inputRefusal = checkPreviewInputs(context, file, "narrow", v, "criteria-file", "note-file");
  if (inputRefusal) return inputRefusal;
  const replacing = v.criteria != null || v["criteria-file"] != null;
  const transition = !replacing && v.status != null;
  if (transition && v.note == null && v["note-file"] == null) return err("issuemd narrow: use issuemd status for a status-only change\n", 2);
  if (!replacing && v.note == null && v["note-file"] == null) {
    return err("issuemd narrow: pass --criteria TEXT or --criteria-file PATH|- to replace criteria, or --note TEXT or --note-file PATH|- to record a review\n", 2);
  }
  const input = replacing ? criteriaInput(context, v, "narrow") : undefined;
  if (input && "code" in input) return input;
  let noteLines: string[] = [];
  if (v.note != null) {
    if (/[\r\n]/.test(v.note)) return err("issuemd narrow: --note must be one line; use --note-file for more\n", 2);
    if (v.note.trim() !== "") noteLines = [v.note.trim()];
  } else if (v["note-file"] != null) {
    const read = readBodyFile(context, v["note-file"], "narrow", "note-file");
    if ("code" in read) return read;
    noteLines = trimBlank(read.lines);
  }
  if ((v.note != null || v["note-file"] != null) && !noteLines.some((line) => line.trim() !== "")) {
    return err(`issuemd narrow: --${v.note != null ? "note" : "note-file"} is empty; supply a nonblank note or omit that option\n`, 2);
  }
  const review = reviewNoteInput(noteLines, !replacing);
  if ("code" in review) return review;
  if (replacing && !review.copiedStamp && context.gate?.reviewedEffect) {
    return retryPreview(context, "issuemd narrow: this reviewed token needs the original review input; re-run --dry-run\n", "plan-changed");
  }
  const guard = transition ? previewRequired(needsPreview("issuemd narrow: recording a review and changing status"), needsFullToken("issuemd narrow")) : UNGUARDED;
  return executeWrite(context, file, !!v["dry-run"], replacing && !review.copiedStamp ? guard : { ...guard, reviewedLedger: true }, planNarrow, {
    idText, ...input, review, status: v.status,
  });
}

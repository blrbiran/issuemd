/**
 * `criteria` and `narrow`: replace an issue's criteria, and record a review round.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { nextStampSeq } from "../stamp-advice.js";
import { commitFrom, openLedger } from "../cli-commit.js";
import { type RunContext, checkPreviewInputs } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { statusCategory, trimBlank, Values } from "../cli-shared.js";
import { idText } from "../issue-id.js";
import { parseLedger, Diagnostic } from "../ledger.js";
import { checkParsedLedger } from "../ledger-check.js";
import { provenCellParts } from "../criteria-items-record.js";
import { escapeCell, isCriteriaLabel, editOpenCriteria, bodyLabels, criteriaItemsFromBlock, unescapeCell, insertBlock, replaceCell } from "../ledger-edit.js";
import { findRow, viewIssue } from "../ledger-read.js";
import { COMMANDS } from "../cli-help.js";
import { unreadableHolding } from "../cli-format.js";
import { err, missingIssue, CliResult } from "../cli-result.js";
import { localDate } from "../local-date.js";
import { perIdRefusal, readBodyFile, readCriteriaFile, CriteriaLoss, criteriaLoss, criteriaChangedLine, criteriaChangedJson, criteriaLossLine, criteriaLossDiagnostic, stampWrittenRound, unusedReviewLabel } from "./write-shared.js";

export const CRITERIA_ONE_LINE_HINT = "pass the criteria as a list with --criteria-file PATH|-";

export function criteriaBlockProblem(lines: string[]): string | undefined {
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

export function criteriaInput(context: RunContext, v: Values, verb: "criteria" | "narrow"): { lines: string[]; note?: string } | CliResult {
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

export const LIST_ITEM_ANY = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;

export function parseLabelLineSafe(line: string): boolean {
  // Mirrors the reader's label grammar closely enough to refuse a label line
  // that would split the criteria block; `bodyLabels` is the authority. Read
  // it under a criteria label: a colon-less `**X**（…）` there is content
  // (round 39 §12 item 6), not a split.
  return [...bodyLabels(["**验收判据**：", line], 1, 2)].some((found) => found.line === 2);
}

export function withBackslashPipeNote<T extends { report?: string }>(id: string, items: string[], result: T): T {
  const notes = items.flatMap((item, index) => unescapeCell(escapeCell(item)) === item ? [] : [
    `warning: #${id} criteria item ${index + 1} contains '\\|' (a backslash directly before a pipe); a later ` +
      "'close --criteria-from-body' will refuse it because a table cell cannot store it. Write the pipe without the backslash, " +
      "or close with --status S --criteria TEXT (or --no-criteria, which backs the body up verbatim)\n",
  ]);
  return notes.length ? { ...result, report: (result.report ?? "") + notes.join("") } : result;
}

export function criteriaLossReport(id: string, line: number, loss: CriteriaLoss): { report?: string; writeWarnings: Diagnostic[]; extra?: Record<string, unknown> } {
  const counts = loss.before.length !== loss.after.length ? `criteria items: ${loss.before.length} → ${loss.after.length}\n` : "";
  const changed = criteriaChangedLine(id, loss);
  const extra = loss.changed.length > 0 ? { extra: { criteriaChanged: criteriaChangedJson(id, loss) } } : {};
  if (loss.lost.length === 0) return { ...(counts + changed ? { report: counts + changed } : {}), writeWarnings: [], ...extra };
  return { report: counts + changed + criteriaLossLine(id, loss), writeWarnings: [criteriaLossDiagnostic(id, line, loss)], ...extra };
}

export function cmdCriteria(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file != null && idText != null && rest.length === 2) {
    const inputRefusal = checkPreviewInputs(context, file, "criteria", v, "criteria-file");
    if (inputRefusal) return inputRefusal;
  }
  const input = criteriaInput(context, v, "criteria");
  if ("code" in input) return input;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("criteria", idText);
  const refused = perIdRefusal("criteria", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd criteria: #${idText} is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell\n`, 2);
  }
  const bodies = bodyBlocksFor(ledger, idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd criteria: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }
  const block = bodies[0]!;
  const edit = editOpenCriteria(loaded.lines.slice(block.line - 1, block.end), input.lines, block.line - 1);
  if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
  const lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
  const loss = criteriaLoss(loaded.lines.slice(block.line - 1, block.end), edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const report = (input.note ?? "") + (lossReport.report ?? "");
  return commitFrom(context, file, opened, lines, !!v["dry-run"], {
    receipt: `#${idText} acceptance criteria updated`,
    preserveTrailingBlanks: true,
    baselineWarnings: { parsed: ledger, warnings: baselineWarnings },
    ...lossReport,
    ...(report ? { report } : {}),
  });
}

export function cmdNarrow(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.narrow.usage}\n`, 2);
  }
  if (v.note != null && v["note-file"] != null) return err("issuemd narrow: choose --note or --note-file\n", 2);
  const inputRefusal = checkPreviewInputs(context, file, "narrow", v, "criteria-file", "note-file");
  if (inputRefusal) return inputRefusal;
  const input = criteriaInput(context, v, "narrow");
  if ("code" in input) return input;
  let noteLines: string[] = [];
  if (v.note != null) {
    if (/[\r\n]/.test(v.note)) return err("issuemd narrow: --note must be one line; use --note-file for more\n", 2);
    if (v.note.trim() !== "") noteLines = [v.note.trim()];
  } else if (v["note-file"] != null) {
    const read = readBodyFile(context, v["note-file"], "narrow", "note-file");
    if ("code" in read) return read;
    noteLines = trimBlank(read.lines);
  }
  // A note is a paragraph; a leading `**复核记录**：` label is allowed (SKILL
  // recommends it), but an inner label or a heading would split the block
  // (dogfood #170). Only line 1 may be a label, and it must be a review label.
  // A heading or comment delimiter is refused anywhere; an inner label only
  // after line 1. Name the offending line: "may not contain labels" without a
  // line made authors bisect the file (dogfood #184).
  for (let index = 0; index < noteLines.length; index++) {
    const line = noteLines[index]!;
    const label = index > 0 ? [...bodyLabels([line], 1, 1)][0]?.label : undefined;
    const kind = label ? `a **${label}** label` : /^ {0,3}#{1,2}(?:\s|$)/.test(line) ? "a heading" : /<!--|-->/.test(line) ? "an HTML comment delimiter" : undefined;
    if (kind) {
      const snippet = line.trim().slice(0, 40);
      return err(`issuemd narrow: --note has ${kind} at input L${index + 1}: '${snippet}'; only its first line may be a **label**\n`, 2);
    }
  }
  // A criteria-shaped label would create a competing criteria block; only a
  // review-style label may open a note.
  const firstNoteLabel = noteLines.length > 0 ? [...bodyLabels([noteLines[0]!], 1, 1)][0] : undefined;
  if (firstNoteLabel && isCriteriaLabel(firstNoteLabel.label)) {
    return err(`issuemd narrow: --note may not open with the criteria label **${firstNoteLabel.label}**; use a review label such as **复核记录**\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("narrow", idText);
  const refused = perIdRefusal("narrow", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd narrow: #${idText} is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell\n`, 2);
  }
  if (v.status != null && statusCategory(v.status) !== "open") {
    return err("issuemd narrow: --status must be an open status; use close for a closed status\n", 2);
  }
  const bodies = bodyBlocksFor(ledger, idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd narrow: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }

  const block = bodies[0]!;
  const edit = editOpenCriteria(loaded.lines.slice(block.line - 1, block.end), input.lines, block.line - 1);
  if ("error" in edit) return err(`issuemd narrow: #${idText} ${edit.error}\n`, 2);
  let lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
  const loss = criteriaLoss(loaded.lines.slice(block.line - 1, block.end), edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const editedLedger = parseLedger(lines.join("\n"));
  const editedBlock = bodyBlocksFor(editedLedger, idText)[0];
  const editedBody = editedBlock ? lines.slice(editedBlock.line - 1, editedBlock.end) : [];
  const criteriaLine = editedBlock
    ? [...bodyLabels(editedBody, 1, editedBody.length)].find(({ label }) => label === "验收判据")?.line
    : undefined;
  const changes = [criteriaLine ? `criteria replaced at L${editedBlock!.line - 1 + criteriaLine}` : "criteria replaced"];

  let stampNote = "";
  if (noteLines.length > 0) {
    const intermediate = parseLedger(lines.join("\n"));
    const bodyBlock = bodyBlocksFor(intermediate, idText)[0];
    if (!bodyBlock) return err("issuemd narrow: could not locate the body after the criteria edit\n", 3);
    const bodyLines = lines.slice(bodyBlock.line - 1, bodyBlock.end);
    const labels = [...bodyLabels(bodyLines, 1, bodyLines.length)];
    const canonical = labels.find(({ label }) => label === "验收判据");
    if (!canonical) return err("issuemd narrow: the criteria edit produced no **验收判据** block\n", 3);
    const used = labels.map((entry) => entry.label);
    let label: string;
    let note: string[];
    const authorLabel = firstNoteLabel?.label;
    if (authorLabel) {
      // Keep the author's label; rename only when it collides with an
      // existing one, and never add a second date (dogfood #170).
      label = used.includes(authorLabel) ? unusedReviewLabel(`复核记录（${localDate()}）`, new Set(used)) : authorLabel;
      note = [`**${label}**：${noteLines[0]!.replace(/^ {0,3}\*\*[^*]+\*\*[ \t]*[:：]?[ \t]*/u, "")}`, ...noteLines.slice(1)];
    } else {
      // The label carries the date now; the note text stays as written.
      label = unusedReviewLabel(`复核记录（${localDate()}）`, new Set(used));
      note = [`**${label}**：${noteLines[0]}`, ...noteLines.slice(1)];
    }
    const at = bodyBlock.line - 1 + canonical.line;
    const inserted = insertBlock(lines, at, note);
    const grown = inserted.length - lines.length;
    const stamped = stampWrittenRound(inserted, { from: bodyBlock.line - 1, to: bodyBlock.end + grown },
      { from: at - 1, to: at - 1 + grown }, () => nextStampSeq(ledger, idText, file));
    if (stamped.note) stampNote = `note: #${idText} round not stamped: ${stamped.note}; its order falls back to the label\n`;
    lines = stamped.lines;
    changes.push(`note inserted at L${at} as **${label}**${authorLabel ? " (author label)" : ""}`);
  }

  if (v.status != null && v.status !== found.row.status) {
    const intermediate = parseLedger(lines.join("\n"));
    const row = findRow(intermediate, idText);
    if (!row) return err("issuemd narrow: could not locate the row after editing\n", 3);
    lines[row.row.line - 1] = replaceCell(lines[row.row.line - 1]!, 1, v.status);
    changes.push(`status ${found.row.status} → ${v.status}`);
  }

  const result = commitFrom(context, file, opened, lines, !!v["dry-run"], {
    receipt: `#${idText} narrowed`,
    report: `${input.note ?? ""}${changes.join("\n")}\n${lossReport.report ?? ""}`,
    writeWarnings: lossReport.writeWarnings,
    ...(lossReport.extra ? { extra: lossReport.extra } : {}),
    validateCandidate(candidate) {
      const view = viewIssue(candidate, idText);
      if (!view) return err(`issuemd narrow: the edited ledger no longer has #${idText}\n`, 3);
      // The read view reports the promoted criteria; compare item by item so a
      // list block is checked as a list, not as one folded line.
      const expected = criteriaItemsFromBlock(["**验收判据**", ...input.lines]);
      const landed = view.criteriaItems ?? (view.criteria == null ? [] : [view.criteria]);
      const normalize = (items: string[]) => items.map((item) => item.replace(/\s+/g, " ").trim());
      if (JSON.stringify(normalize(landed)) !== JSON.stringify(normalize(expected))) {
        return err(`issuemd narrow: the edit did not land as the criteria items given; nothing written\n`, 3);
      }
      const after = checkParsedLedger(candidate, file);
      // Compare counts per code: a second W264 beside a pre-existing one is
      // still new damage even though the code was already present.
      const keys = ["W268", "W264", "W206", "W261", "W275"];
      // The baseline is the checker's own report from openLedger, so comparing
      // per-code counts needs no second check of the source.
      const count = (warnings: readonly Diagnostic[], code: string) =>
        warnings.filter((warning) => warning.id === idText && warning.code === code).length;
      const introduced = keys.filter((code) => count(after.warnings, code) > count(baselineWarnings, code));
      if (introduced.length > 0) {
        return err(`issuemd narrow: refusing to write; the edit introduces ${introduced.join(", ")} for #${idText}\n`, 2);
      }
      return undefined;
    },
  });
  return result.code === 0 && stampNote ? { ...result, stderr: result.stderr + stampNote } : result;
}

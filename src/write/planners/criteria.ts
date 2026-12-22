import { bodyVocabulary, isCanonicalCriteriaLabel, PARSE_FRAME } from "../../vocabulary.js";
// `criteria` and `narrow` share the open-issue criteria writer and loss reporting.
import { err, type CliResult } from "../../cli-result.js";
import { unreadableHolding } from "../../cli-format.js";
import { bodyBlocksFor } from "../../document-index.js";
import { type Diagnostic, parseLedger } from "../../ledger.js";
import { criteriaReplacementPreview, editOpenCriteria, editOpenCriteriaItem, editOpenCriteriaItems, type CriteriaItemMutation, escapeCell, unescapeCell, bodyLabels, criteriaItemsFromBlock, replaceCell } from "../../ledger-edit.js";
import { criteriaLoss, needsFullToken, type CriteriaLoss } from "../text.js";
import { criteriaLossReport, criteriaReview } from "../criteria-effect.js";
import { insertNarrowReviewNote, reviewNoteLanded, type ReviewNoteDraft } from "../review-note.js";
import { perIdRow } from "../refusals.js";
import { planClosedCriteria } from "./close.js";
import { LEDGER } from "../../cli-text.js";
import type { Planner } from "../types.js";
import type { TailAppendScope } from "../local-append-effect.js";
import { malformedStatusMessage, statusChoices } from "../../statuses.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { findRow, viewIssue } from "../../ledger-read.js";

function withBackslashPipeNote<T extends { report?: string }>(id: string, items: string[], result: T, first = 1): T {
  const notes = items.flatMap((item, index) => unescapeCell(escapeCell(item)) === item ? [] : [
    `warning: #${id} criteria item ${index + first} contains '\\|' (a backslash directly before a pipe); a later ` +
      "'close --criteria-from-body' will refuse it because a table cell cannot store it. Write the pipe without the backslash, " +
      "or choose a closed status and pass reviewed criteria with --criteria (or --no-criteria, which backs the body up verbatim)\n",
  ]);
  return notes.length ? { ...result, report: (result.report ?? "") + notes.join("") } : result;
}

type CriteriaInput = {
  idText: string;
  edit: { lines: string[]; note?: string } | { item: CriteriaItemMutation } | { items: string[] };
  /** `--replace-archived-criteria`: a closed issue only, as on close. */
  replaceArchived?: boolean;
};

export const planCriteria: Planner<CriteriaInput> = (snap, { idText, edit: input, replaceArchived }) => {
  const { loaded, ledger } = snap.source;
  const found = perIdRow("criteria", ledger, idText);
  if ("code" in found) return found;
  if (found.table === "closed") {
    // A closed issue's criteria are its table cell: whole replacement only,
    // planned exactly as `close ID --criteria` (list items join with ；).
    if ("item" in input || "items" in input) {
      return err(`issuemd criteria: #${idText} is closed; its criteria are one table cell, so replace them whole: issuemd criteria ${LEDGER} ${idText} --criteria TEXT --dry-run\n`, 2);
    }
    return planClosedCriteria(snap, idText, input.lines.map((line) => line.replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/u, "").trim()).filter(Boolean), !!replaceArchived);
  }
  if (replaceArchived) return err(`issuemd criteria: --replace-archived-criteria applies to a closed issue; #${idText} is open\n`, 2);
  const bodies = bodyBlocksFor(ledger, idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd criteria: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }
  const block = bodies[0]!;
  const original = loaded.lines.slice(block.line - 1, block.end);
  const candidateOf = (body: string[]) => [...loaded.lines.slice(0, block.line - 1), ...body, ...loaded.lines.slice(block.end)];
  if ("items" in input) {
    const edit = editOpenCriteriaItems(original, input.items, block.line - 1, bodyVocabulary(ledger.statuses));
    if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
    const report = `#${idText} criteria items appended: ${edit.changes.map(({ index }) => index).join(", ")}\n` +
      edit.changes.map(({ index, after }) => `#${idText} criteria item ${index}: (new) → ${JSON.stringify(after)}\n`).join("");
    const candidate = candidateOf(edit.body);
    if (!loaded.doc.finalNewline && candidate.at(-1) === "") return err(`issuemd criteria: #${idText}: this item edit would remove unselected final blank lines; nothing written\n`, 2);
    return { change: { candidate }, gate: {
      ...withBackslashPipeNote(idText, edit.changes.map(({ after }) => after!), { report }, edit.changes[0]!.index),
      receipt: `#${idText} criteria items appended`, previewReceipt: `#${idText} append ${edit.changes.length} criteria items`,
      preserveTrailingBlanks: true, writeWarnings: [], extra: { criteriaItemChanges: edit.changes },
    } };
  }
  if ("item" in input) {
    const edit = editOpenCriteriaItem(original, input.item, block.line - 1, bodyVocabulary(ledger.statuses));
    if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
    const { index, before, after } = edit.change;
    const action = input.item.kind;
    const report = `#${idText} criteria item ${index}: ${before == null ? "(new)" : JSON.stringify(before)} → ${after == null ? "(removed)" : JSON.stringify(after)}\n`;
    const writeWarnings: Diagnostic[] = after === undefined ? [{ code: "W276", id: idText, line: block.line,
      message: `removed criteria item ${index} (${edit.countBefore} → ${edit.countBefore - 1})`, removed: [before!], from: edit.countBefore, to: edit.countBefore - 1 }] : [];
    const candidate = candidateOf(edit.body);
    if (!loaded.doc.finalNewline && candidate.at(-1) === "") return err(`issuemd criteria: #${idText}: this item edit would remove unselected final blank lines; nothing written\n`, 2);
    return { change: { candidate }, gate: {
      ...withBackslashPipeNote(idText, after === undefined ? [] : [after], { report }, index),
      receipt: `#${idText} criteria item ${index} ${action === "add" ? "added" : action === "set" ? "updated" : "removed"}`,
      previewReceipt: `#${idText} ${action} criteria item ${index}`,
      preserveTrailingBlanks: true, writeWarnings, extra: { criteriaItemChange: edit.change },
    } };
  }
  const edit = editOpenCriteria(original, input.lines, block.line - 1, bodyVocabulary(ledger.statuses));
  if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
  const candidate = candidateOf(edit.body);
  const loss = criteriaLoss(original, edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const report = (input.note ?? "") + (lossReport.report ?? "");
  return {
    change: { candidate },
    requiresFullToken: needsFullToken("issuemd criteria", "replacement"),
    ...criteriaReview("criteria", loss),
    gate: {
      receipt: `#${idText} acceptance criteria updated`,
      previewReceipt: `update acceptance criteria for #${idText}`,
      preserveTrailingBlanks: true,
      ...lossReport,
      ...(report ? { report } : {}),
    },
  };
};

type NarrowInput = {
  idText: string;
  /** The criteria items, already validated; omitted for a review-only write. */
  lines?: string[];
  /** Ordered additions, already validated; exclusive with lines. */
  items?: string[];
  /** criteriaInput's note (a flat value split into items). */
  note?: string;
  /** Validated review text and optional authored heading, empty when omitted. */
  review: ReviewNoteDraft;
  status?: string;
};

export const planNarrow: Planner<NarrowInput> = (snap, input) => {
  const { idText, review, status } = input;
  const { lines: noteLines, authorLabel, copiedStamp } = review;
  const { file } = snap;
  const { loaded, ledger, warnings: baselineWarnings } = snap.source;
  const found = perIdRow("narrow", ledger, idText);
  if ("code" in found) return found;
  if (found.table === "closed") {
    return err(`issuemd narrow: #${idText} is closed; preview correcting its table cell with ${criteriaReplacementPreview(file, idText, true)}\n`, 2);
  }
  const malformed = status == null ? undefined : malformedStatusMessage(ledger.statuses);
  if (malformed) return err(`issuemd narrow: ${malformed}\n`, 3);
  if (status != null && ledger.statuses.classOf.get(status) !== "open") {
    return err(`issuemd narrow: --status must be an open status; use close for a closed status${ledger.statuses.classOf.has(status) ? "" : statusChoices(ledger.statuses, "open")}\n`, 2);
  }
  const bodies = bodyBlocksFor(ledger, idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd narrow: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }

  const block = bodies[0]!;
  const original = loaded.lines.slice(block.line - 1, block.end);
  const criteria = input.lines;
  const additions = input.items;
  if (criteria !== undefined && additions !== undefined) {
    return err("issuemd narrow: choose replacement criteria or --add-item, not both\n", 2);
  }
  let lines = loaded.lines;
  let editedBlock = block;
  let loss: CriteriaLoss | undefined;
  let lossReport: ReturnType<typeof criteriaLossReport> = { writeWarnings: [] };
  let itemChanges: Exclude<ReturnType<typeof editOpenCriteriaItems>, { error: string }> | undefined;
  const changes: string[] = [];
  if (additions !== undefined) {
    const edit = editOpenCriteriaItems(original, additions, block.line - 1, bodyVocabulary(ledger.statuses));
    if ("error" in edit) return err(`issuemd narrow: #${idText} ${edit.error}\n`, 2);
    itemChanges = edit;
    lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
    changes.push(`criteria items appended: ${edit.changes.map(({ index }) => index).join(", ")}`);
    changes.push(...edit.changes.map(({ index, after }) => `criteria item ${index}: (new) → ${JSON.stringify(after)}`));
    editedBlock = { ...block, end: block.end + edit.body.length - original.length };
  } else if (criteria === undefined) {
    changes.push("criteria unchanged");
  } else {
    const edit = editOpenCriteria(original, criteria, block.line - 1, bodyVocabulary(ledger.statuses));
    if ("error" in edit) return err(`issuemd narrow: #${idText} ${edit.error}\n`, 2);
    lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
    loss = criteriaLoss(original, edit.body);
    lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
    const placed = bodyBlocksFor(parseLedger(lines.join("\n")), idText)[0];
    if (placed) editedBlock = placed;
    else if (noteLines.length > 0) return err("issuemd narrow: could not locate the body after the criteria edit\n", 3);
    const editedBody = placed ? lines.slice(placed.line - 1, placed.end) : [];
    const criteriaLine = [...bodyLabels(editedBody, 1, editedBody.length)].find(({ label }) => isCanonicalCriteriaLabel(label))?.line;
    changes.push(criteriaLine ? `criteria replaced at L${editedBlock.line - 1 + criteriaLine}` : "criteria replaced");
  }

  let stampNote = "";
  let addedLabel: string | undefined;
  let localAppend: TailAppendScope | undefined;
  if (noteLines.length > 0) {
    const dates = snap.dates();
    const inserted = insertNarrowReviewNote(lines, editedBlock, review, criteria === undefined,
      () => dates.given ?? dates.today, () => snap.archive().nextStampSeq(ledger, idText, copiedStamp));
    if ("code" in inserted) return inserted;
    if (inserted.stampNote) stampNote = `note: #${idText} round not stamped: ${inserted.stampNote}; its order falls back to the label\n`;
    if (inserted.reviewSplice && additions === undefined && (status !== undefined || !inserted.reviewSplice.wholeOnly)) {
      localAppend = { id: idText, ...inserted.reviewSplice, ...(status !== undefined ? { status } : {}) };
    }
    lines = inserted.lines;
    addedLabel = inserted.label;
    changes.push(`note inserted at L${inserted.at} as **${inserted.label}**${authorLabel ? " (author label)" : ""}`);
  }

  if (status != null && status !== found.row.status) {
    const intermediate = parseLedger(lines.join("\n"));
    const row = findRow(intermediate, idText);
    if (!row) return err("issuemd narrow: could not locate the row after editing\n", 3);
    lines[row.row.line - 1] = replaceCell(lines[row.row.line - 1]!, 1, status);
    changes.push(`status ${found.row.status} → ${status}`);
  }

  if (itemChanges && !loaded.doc.finalNewline && lines.at(-1) === "") {
    return err(`issuemd narrow: #${idText}: this item edit would remove unselected final blank lines; nothing written\n`, 2);
  }
  const report = `${input.note ?? ""}${changes.join("\n")}\n${lossReport.report ?? ""}`;
  return {
    change: { candidate: lines },
    requiresFullToken: needsFullToken("issuemd narrow", criteria === undefined ? "review note" : "replacement"),
    ...(localAppend ? { localAppend } : {}),
    ...criteriaReview("narrow", loss),
    gate: {
      receipt: criteria === undefined && additions === undefined ? `#${idText} review recorded` : `#${idText} narrowed`,
      previewReceipt: criteria === undefined && additions === undefined ? `record review for #${idText}` : `narrow #${idText}`,
      ...(criteria === undefined ? { preserveTrailingBlanks: true } : {}),
      report: itemChanges ? withBackslashPipeNote(idText, itemChanges.changes.map(({ after }) => after!), { report }, itemChanges.changes[0]!.index).report : report,
      writeWarnings: lossReport.writeWarnings,
      ...(lossReport.extra ? { extra: lossReport.extra } : {}),
      ...(itemChanges ? { extra: { criteriaItemChanges: itemChanges.changes } } : {}),
      validateCandidate(candidate) {
        const view = viewIssue(candidate, idText);
        if (!view) return err(`issuemd narrow: the edited ledger no longer has #${idText}\n`, 3);
        if (criteria === undefined) {
          const landed = bodyBlocksFor(candidate, idText)[0];
          const body = landed ? candidate.lines.slice(landed.line - 1, landed.end) : [];
          if (view.status !== (status ?? found.row.status) || !addedLabel || !reviewNoteLanded(itemChanges?.body ?? original, body, addedLabel, noteLines)) {
            return err(`issuemd narrow: the note would change the status, criteria or review boundary for #${idText}; nothing written\n`, 3);
          }
        } else {
          // Compare item by item so a list is not validated as one folded line.
          const expected = criteriaItemsFromBlock([PARSE_FRAME.criteriaHead, ...criteria]);
          const landed = view.criteriaItems ?? (view.criteria == null ? [] : [view.criteria]);
          const normalize = (items: string[]) => items.map((item) => item.replace(/\s+/g, " ").trim());
          if (JSON.stringify(normalize(landed)) !== JSON.stringify(normalize(expected))) {
            return err(`issuemd narrow: the edit did not land as the criteria items given; nothing written\n`, 3);
          }
        }
        const after = checkParsedLedger(candidate, file);
        // Compare counts per code: a second W264 beside a pre-existing one is
        // still new damage even though the code was already present.
        const keys = ["W268", "W264", "W206", "W261", "W275"];
        // The baseline is the checker's own report from opening the ledger, so comparing
        // per-code counts needs no second check of the source.
        const count = (warnings: readonly Diagnostic[], code: string) =>
          warnings.filter((warning) => warning.id === idText && warning.code === code).length;
        const introduced = keys.filter((code) => count(after.warnings, code) > count(baselineWarnings, code));
        if (introduced.length > 0) {
          return err(`issuemd narrow: refusing to write; the edit introduces ${introduced.join(", ")} for #${idText}\n`, 2);
        }
        return undefined;
      },
    },
    finish: (result: CliResult) => result.code === 0 && stampNote ? { ...result, stderr: result.stderr + stampNote } : result,
  };
};

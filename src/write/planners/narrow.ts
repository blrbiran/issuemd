/**
 * `narrow` (round 73 Task 8): replace an open issue's criteria, optionally
 * record a review note under them and change its open status, in one write.
 *
 * @internal
 */
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import { unreadableHolding } from "../../cli-format.js";
import { statusCategory } from "../../cli-shared.js";
import { bodyBlocksFor } from "../../document-index.js";
import { parseLedger, type Diagnostic } from "../../ledger.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { bodyLabels, criteriaItemsFromBlock, editOpenCriteria, insertBlock, replaceCell } from "../../ledger-edit.js";
import { findRow, viewIssue } from "../../ledger-read.js";
import { criteriaLoss, stampWrittenRound, unusedReviewLabel } from "../../commands/write-shared.js";
import { perIdRefusal } from "../refusals.js";
import type { Planner } from "../types.js";
import { criteriaLossReport, withBackslashPipeNote } from "./criteria.js";

export type NarrowInput = {
  idText: string;
  /** The criteria items, already validated. */
  lines: string[];
  /** criteriaInput's note (a flat value split into items). */
  note?: string;
  /** The review note's lines, already validated; empty for none. */
  noteLines: string[];
  /** The note's leading label, when its first line opens with one. */
  authorLabel?: string;
  status?: string;
};

export const planNarrow: Planner<NarrowInput> = (snap, input) => {
  const { idText, noteLines, authorLabel, status } = input;
  const { file } = snap;
  const { loaded, ledger, warnings: baselineWarnings } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("narrow", idText);
  const refused = perIdRefusal("narrow", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd narrow: #${idText} is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell\n`, 2);
  }
  if (status != null && statusCategory(status) !== "open") {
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
    const today = () => snap.dates().today;
    let label: string;
    let note: string[];
    if (authorLabel) {
      // Keep the author's label; rename only when it collides with an
      // existing one, and never add a second date (dogfood #170).
      label = used.includes(authorLabel) ? unusedReviewLabel(`复核记录（${today()}）`, new Set(used)) : authorLabel;
      note = [`**${label}**：${noteLines[0]!.replace(/^ {0,3}\*\*[^*]+\*\*[ \t]*[:：]?[ \t]*/u, "")}`, ...noteLines.slice(1)];
    } else {
      // The label carries the date now; the note text stays as written.
      label = unusedReviewLabel(`复核记录（${today()}）`, new Set(used));
      note = [`**${label}**：${noteLines[0]}`, ...noteLines.slice(1)];
    }
    const at = bodyBlock.line - 1 + canonical.line;
    const inserted = insertBlock(lines, at, note);
    const grown = inserted.length - lines.length;
    const stamped = stampWrittenRound(inserted, { from: bodyBlock.line - 1, to: bodyBlock.end + grown },
      { from: at - 1, to: at - 1 + grown }, () => snap.archive().nextStampSeq(ledger, idText), today);
    if (stamped.note) stampNote = `note: #${idText} round not stamped: ${stamped.note}; its order falls back to the label\n`;
    lines = stamped.lines;
    changes.push(`note inserted at L${at} as **${label}**${authorLabel ? " (author label)" : ""}`);
  }

  if (status != null && status !== found.row.status) {
    const intermediate = parseLedger(lines.join("\n"));
    const row = findRow(intermediate, idText);
    if (!row) return err("issuemd narrow: could not locate the row after editing\n", 3);
    lines[row.row.line - 1] = replaceCell(lines[row.row.line - 1]!, 1, status);
    changes.push(`status ${found.row.status} → ${status}`);
  }

  return {
    change: { candidate: lines },
    gate: {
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

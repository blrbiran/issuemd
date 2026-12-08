/**
 * `criteria` (round 73 Task 8): replace an open issue's 验收判据 block.
 * The criteria-loss report it shares with `narrow` lives here too.
 *
 * @internal
 */
import { err, missingIssue } from "../../cli-result.js";
import { unreadableHolding } from "../../cli-format.js";
import { bodyBlocksFor } from "../../document-index.js";
import type { Diagnostic } from "../../ledger.js";
import { editOpenCriteria, escapeCell, unescapeCell } from "../../ledger-edit.js";
import { findRow } from "../../ledger-read.js";
import { criteriaChangedJson, criteriaChangedLine, criteriaLoss, criteriaLossDiagnostic, criteriaLossLine, type CriteriaLoss } from "../../commands/write-shared.js";
import { perIdRefusal } from "../refusals.js";
import type { Planner } from "../types.js";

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

export type CriteriaInput = { idText: string; lines: string[]; note?: string };

export const planCriteria: Planner<CriteriaInput> = (snap, { idText, lines: items, note }) => {
  const { loaded, ledger } = snap.source;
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
  const edit = editOpenCriteria(loaded.lines.slice(block.line - 1, block.end), items, block.line - 1);
  if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
  const candidate = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
  const loss = criteriaLoss(loaded.lines.slice(block.line - 1, block.end), edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const report = (note ?? "") + (lossReport.report ?? "");
  return {
    change: { candidate },
    gate: {
      receipt: `#${idText} acceptance criteria updated`,
      preserveTrailingBlanks: true,
      ...lossReport,
      ...(report ? { report } : {}),
    },
  };
};

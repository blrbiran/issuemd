/**
 * `rename` (round 73 Task 7): one issue's title in every copy (table
 * summary, body heading, kept-body archive headings).
 *
 * @internal
 */
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import { renameEdits } from "../../edit-plan.js";
import { summaryKey } from "../../ledger-check.js";
import { findRow, spanText } from "../../ledger-read.js";
import { perIdRefusal } from "../../commands/write-shared.js";
import type { Planner } from "../types.js";

export type RenameInput = {
  idText: string;
  /** The normalized, already validated title. */
  next: string;
  allowDuplicateTitle: boolean;
};

export const planRename: Planner<RenameInput> = (snap, { idText, next, allowDuplicateTitle }) => {
  const { ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("rename", idText);
  const refused = perIdRefusal("rename", idText, found);
  if (refused) return refused;
  // The table summary may already match while the body or kept-body archive
  // has drifted. Only bypass duplicate detection here; let the full candidate
  // reach the gate, whose byte comparison decides whether this is a no-op.
  const sameSummary = next === found.row.summary;
  // Renaming is the other way two open rows end up with one summary; refuse
  // it like `new` does (dogfood #34).
  if (!sameSummary && found.table === "open" && !allowDuplicateTitle) {
    const twin = ledger.rows.open.find(
      (row) => row.line !== found.row.line && summaryKey(row.summary) === summaryKey(next),
    );
    if (twin) {
      return err(
        `issuemd rename: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          "nothing written. To use it anyway, add --allow-duplicate-title\n",
        2,
      );
    }
  }

  const { edits, changes } = renameEdits(snap.source, found, idText, next);
  return {
    change: { edits },
    gate: { receipt: `#${idText} renamed` },
    finish: (result: CliResult) => {
      if (result.code !== 0) return result;
      const titles = changes.map(({ copy, old }) => `updated #${idText} ${copy}: ${JSON.stringify(old)} → ${JSON.stringify(next)}\n`).join("");
      const pipe = next.includes("|") ? "W205: the new title contains a pipe; it was escaped in the table cell\n" : "";
      return { ...result, stderr: result.stderr + titles + pipe };
    },
  };
};

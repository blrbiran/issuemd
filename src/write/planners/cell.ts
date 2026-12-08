/**
 * `status` and `priority` (round 73 Task 7): set one cell of one or more
 * index rows. A batch refuses as a whole when any id is refused, and skips
 * ids already at the value.
 *
 * @internal
 */
import { statusCategory } from "../../cli-shared.js";
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import type { LineEdit } from "../../edit-plan.js";
import { replaceCell } from "../../ledger-edit.js";
import { findRow } from "../../ledger-read.js";
import { createParseIndex } from "../../parse-index.js";
import { perIdRefusal } from "../../commands/write-shared.js";
import type { Planner } from "../types.js";

export type CellInput = {
  verb: "priority" | "status";
  ids: string[];
  next: string;
  /** The status category of `next`; undefined for priority. */
  to: "open" | "closed" | undefined;
  /** For the batch refusal's meta. */
  dryRun: boolean;
};

export const planCell: Planner<CellInput> = (snap, { verb, ids, next, to, dryRun }) => {
  const { loaded, ledger } = snap.source;
  const batch = ids.length > 1;
  const index = batch ? createParseIndex(() => ledger) : undefined;
  const problems: CliResult[] = [];
  const edits: LineEdit[] = [];
  const receipts: string[] = [];
  const skipped: string[] = [];
  const describe = (value: string) => verb === "priority" ? value || "(none)" : value;
  for (const id of ids) {
    const found = index ? index.findRow(id) : findRow(ledger, id);
    if (!found) { problems.push(missingIssue(verb, id)); continue; }
    const refused = perIdRefusal(verb, id, found);
    if (refused) { problems.push(refused); continue; }
    if (to) {
      // For a misspelled status, repair within the table the row lives in.
      const current = statusCategory(found.row.status) ?? found.table;
      if (current !== to) {
        problems.push(err(`issuemd status: #${id} is ${found.row.status} (${current}); ${next} is ${to} — use '${to === "closed" ? "issuemd close" : "issuemd reopen"}'\n`, 2));
        continue;
      }
    }
    const from = found.row[verb];
    if (batch && from === next) { skipped.push(`#${id} already ${describe(next)}`); continue; }
    const line = found.row.line;
    edits.push({ line, text: replaceCell(loaded.lines[line - 1]!, verb === "priority" ? 2 : 1, next) });
    receipts.push(`#${id} ${verb} ${describe(from)} → ${describe(next)}`);
  }
  if (problems.length > 0) {
    if (!batch) return problems[0]!;
    const code = problems.some((problem) => problem.code === 2) ? 2 : 1;
    return {
      code, stdout: "", stderr: problems.map((problem) => problem.stderr).join("") + `issuemd ${verb}: nothing written (${problems.length} of ${ids.length} id(s) refused)\n`,
      meta: { dryRun, snapshot: "", warnings: [], ids },
    };
  }
  return {
    change: { edits },
    gate: {
      ...(skipped.length ? { report: `${skipped.join("; ")}\n` } : {}),
      receipt: receipts.join(", "),
    },
    ...(batch ? { finish: (result: CliResult) => result.meta ? { ...result, meta: { ...result.meta, ids } } : result } : {}),
  };
};

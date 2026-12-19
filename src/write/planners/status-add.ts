import { err } from "../../cli-result.js";
import { insertLines } from "../../ledger-edit.js";
import { malformedStatusMessage, statusRowLine, type StatusEntry } from "../../statuses.js";
import type { Planner } from "../types.js";

export const planSyncStatusAdd: Planner<StatusEntry> = (snap, entry) => {
  const { ledger, loaded } = snap.source;
  const { statuses } = ledger;
  const { name, kind } = entry;
  const verb = "issuemd sync --statuses";
  if (statuses.state === "malformed") return err(`${verb}: ${malformedStatusMessage(statuses)}\n`, 3);
  if (statuses.state === "default") return err(`${verb}: an existing valid status declaration is required\n`, 3);
  const existing = statuses.classOf.get(name);
  if (existing && existing !== kind) return err(`${verb}: ${JSON.stringify(name)} is already declared ${existing}\n`, 2);
  const otherTable = kind === "open" ? "closed" : "open";
  const conflict = ledger.rows[otherTable].find((row) => row.status === name);
  if (conflict) return err(`${verb}: ${JSON.stringify(name)} conflicts with a row in the ${otherTable} table at L${conflict.line}\n`, 3);
  if (existing) return { change: { unchanged: { preview: snap.dryRun, diff: true, snapshotNote: true } }, gate: {} };

  return {
    change: { candidate: insertLines(loaded.lines, statuses.range.lastRow + 1, [statusRowLine(entry)]) },
    gate: {
      receipt: `declared status ${name} (${kind})`,
      previewReceipt: `declare status ${name} (${kind})`,
      preserveTrailingBlanks: true,
      validateCandidate(candidate) {
        if (candidate.statuses.state !== "declared" || candidate.statuses.classOf.get(name) !== kind) {
          return err(`${verb}: candidate did not retain the new declaration\n`, 3);
        }
        return undefined;
      },
    },
  };
};

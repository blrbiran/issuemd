/**
 * `body --from-archive` (round 73 Task 9a): put an open issue's archived
 * evidence rounds back in place of their pointer blocks; the frames stay.
 *
 * @internal
 */
import { err, missingIssue } from "../../../cli-result.js";
import { planEvidenceRestore } from "../../../compaction.js";
import { inPlaceMarkers } from "../../../ledger.js";
import { findRow } from "../../../ledger-read.js";
import { noChanges } from "../../noop.js";
import type { Planner } from "../../types.js";

export type FromArchiveInput = { idText: string };

export const planBodyFromArchive: Planner<FromArchiveInput> = (snap, { idText }) => {
  const verb = "issuemd body --from-archive";
  const { file, dryRun } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  if (found.table === "closed") {
    return err(`${verb}: #${idText} is closed; its body, pointer blocks included, is in its body frame. ` +
      `Reopen it first (issuemd reopen ${file} ${idText}), then run --from-archive\n`, 2);
  }
  const pointers = inPlaceMarkers(ledger).filter((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody);
  if (pointers.length === 0) return { done: noChanges({ preview: dryRun, diff: false, snapshotNote: true }, snap.context, loaded) };
  const read = snap.archive().readOrProblem();
  if (!read.parsed || read.problem) {
    return err(`${verb}: #${idText} has ${pointers.length} evidence pointer block(s) but ${read.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planEvidenceRestore(ledger, idText, read.parsed.frames);
  if ("error" in restored) return err(`${restored.error}; nothing restored\n`, restored.code);
  return {
    change: { candidate: restored.lines },
    gate: {
      report: `#${idText} restore ${pointers.length} evidence pointer block(s) from ${read.name} (the frames stay there)\n`,
      receipt: `#${idText} evidence restored from ${read.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      archivedMarkers: { allowDrop: (marker) => marker.kind === "evidence" && marker.id === idText },
    },
  };
};

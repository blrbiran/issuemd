import { err } from "../../cli-result.js";
import { checkGapArchive } from "../../archive-gap-proof.js";
import { expungedIds, formatIdRanges, ID_MARKER_LIMIT, setIdMarker, skippedIds } from "../../ledger.js";
import { inventoryRelations } from "../../issue-relations.js";
import type { Planner } from "../types.js";

const verb = "issuemd sync --skipped";

export const planSyncSkipped: Planner<{ selected: readonly number[] }> = (snap, { selected }) => {
  const { loaded, ledger } = snap.source;
  const skipped = skippedIds(ledger);
  const markerProblem = [...skipped.problems, ...expungedIds(ledger).problems].at(0);
  if (markerProblem) return err(`${verb}: E133 at L${markerProblem.line}: ${markerProblem.message}; nothing written\n`, 3);
  const ids = selected.filter((id) => !skipped.ids.has(id));
  if (ids.length === 0) return { change: { candidate: loaded.lines }, gate: { receipt: "sync --skipped" } };

  const archive = snap.archive().readCaptured();
  if ("code" in archive) return archive;
  const proof = checkGapArchive(ledger, snap.file, archive);
  if ("problem" in proof) return err(`${verb}: ${proof.problem}; nothing written\n`, 3);
  const dependencies = inventoryRelations(ledger);
  if (dependencies.problems.length) return err(`${verb}: repair the dependency block before declaring unused IDs\n`, 3);
  const related = new Set(dependencies.edges.flatMap(({ from, to }) => [from, to]));
  const reserved = ids.filter((id) => proof.reserves(id, true) || related.has(String(id)));
  if (reserved.length) return err(`${verb}: ids reserved by the archive or a dependency: ${formatIdRanges(reserved)}; nothing written\n`, 2);
  const notGaps = ids.filter((id) => !proof.missing.has(id));
  if (notGaps.length) return err(`${verb}: ${formatIdRanges(notGaps)} not confirmed as a current W282 gap; nothing written\n`, 2);

  const after = [...skipped.ownedIds, ...ids];
  if (after.length > ID_MARKER_LIMIT) return err(`${verb}: the skipped marker would exceed the ${ID_MARKER_LIMIT}-id limit\n`, 3);
  const knownGaps = { ids, before: formatIdRanges([...skipped.ownedIds]), after: formatIdRanges(after) };
  return {
    change: { candidate: setIdMarker(loaded.lines, ledger, "skipped", after) },
    gate: { receipt: "sync --skipped", extra: { knownGaps }, beforeReplace: snap.archive().capturedGuard(),
      report: `skipped marker: ${knownGaps.before || "(none)"} → ${knownGaps.after}\n` +
        "Applying asserts these ids were never registered or that you have explicitly approved reuse. W282 cannot prove history; restore deleted rows or leave uncertain gaps advisory.\n" },
  };
};

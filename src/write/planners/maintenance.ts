/** Plan pruning; the executor owns publication and recovery. */
import { createdNote } from "../../cli-commit.js";
import { err, type CliResult } from "../../cli-result.js";
import { archiveNameOf } from "../../archive-file.js";
import { terminate } from "../../edit-plan.js";
import { joinDocument } from "../../io.js";
import { archivedPointers, parseLedger, type Diagnostic } from "../../ledger.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { keptBodyAdvice } from "../../kept-body-advice.js";
import { moveKeptBody, withoutKeptBody } from "../../kept-body-move.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";
import { planOnLegacyForm } from "../record-source.js";
import { missingRow } from "../refusals.js";
import { movedRowOf } from "../../archived-row.js";

type PruneInput = { idText: string; toArchive: boolean };

const errorIdentity = (diagnostics: Diagnostic[]) => diagnostics
  .map(({ code, id, message, expected, actual }) => `${code}|${id ?? ""}|${message}|${expected ?? ""}|${actual ?? ""}`)
  .sort()
  .join("\n");

/** #385: a recorded id prunes on its legacy form; its kept body joins the record as a member (or is dropped). */
export const planPrune: Planner<PruneInput> = (snap, input) => {
  if (movedRowOf(snap.source.ledger, input.idText) !== undefined) return missingRow("prune", snap.source.ledger, input.idText);
  const recorded = snap.source.ledger.rows.closed.some((row) => row.record?.id === input.idText) ? [input.idText] : [];
  return planOnLegacyForm(snap, "issuemd prune", recorded, recorded, (legacy) => planPruneLegacy(legacy, input));
};

const planPruneLegacy: Planner<PruneInput> = (snap, { idText, toArchive }) => {
  const { file } = snap;
  const { loaded, ledger, errors } = snap.source;
  const found = snap.archive().prunableArchive(ledger, idText);
  if (found.refusal) {
    // A body already moved to the archive file has a pointer instead of a
    // kept-body archive (round 36 spec §8). Frames are never deleted in v1;
    // re-running --to-archive is a no-op once the frame is proven present.
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    if (found.refusal.code === 1 && own.length === 1) {
      const frame = snap.archive().readArchivedFrame("body", idText, own[0]!.sha16);
      if (!toArchive) {
        return err(`issuemd prune: #${idText}'s kept body is in ${frame.name ?? "the archive file"}; frames there are never pruned (v1)\n`, 2);
      }
      if ("problem" in frame) return err(`issuemd prune: #${idText}'s pointer leads nowhere: ${frame.problem}; nothing written (see 'issuemd check')\n`, 3);
      return { change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true } }, gate: {} };
    }
    const locations = found.refusal.lines.map((line) => `L${line}`).join(", ");
    const where = locations ? ` (${locations})` : "";
    return err(`issuemd prune: #${idText}: ${found.refusal.reason}${where}; nothing written\n`, found.refusal.code);
  }
  const { start, end } = found.target;
  const rest = withoutKeptBody(ledger, idText, found.target);
  if (!rest) return err("issuemd prune: refusing to write; another archive's payload or framing would change\n", 3);
  const candidateLines = terminate(rest, loaded.doc, loaded.lines);
  const afterErrors = checkParsedLedger(parseLedger(joinDocument(candidateLines, loaded.doc)), file).errors;
  if (errorIdentity(errors) !== errorIdentity(afterErrors)) {
    return err("issuemd prune: refusing to write; the deletion would change existing check errors\n", 3);
  }
  if (!toArchive) {
    return {
      change: { candidate: candidateLines },
      gate: {
        report: `${snap.dryRun ? "would prune" : "pruned"} #${idText} archive at L${start}-L${end}\n`,
        receipt: `#${idText} archive pruned`,
        previewReceipt: `prune archive for #${idText}`,
        archivedMarkers: { hint: `To keep its pointers, ${keptBodyAdvice(file, idText)}\n` },
      },
    };
  }
  return planToArchive(snap, idText);
};

function planToArchive(snap: WriteSnapshot, idText: string): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const plan = moveKeptBody(ledger, idText, snap.dates().today, () =>
    archiveReservationFactsOf(snap.archive().reservations().archive?.frames ?? [], ({ payload }) => payload, ledger.statuses.classOf));
  if ("problem" in plan) return err(`issuemd prune: ${plan.problem}; nothing written\n`, 3);
  const { lines: moved, frame, target: { start, end } } = plan;
  const { payload } = frame;
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  return {
    change: { candidate: moved },
    frames: [frame],
    gate: {
      report: `${snap.dryRun ? "would move" : "moved"} #${idText} kept body (L${start}-L${end}, ${payload.length} lines) to ${archiveName}\n`,
      receipt: `#${idText} kept body moved to ${archiveName}`,
      previewReceipt: `#${idText} move kept body to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd prune: ${reason}; nothing written\n` }),
    },
    finish(result, { archive: written }) {
      if (result.code !== 0 || !written || !result.meta) return result;
      // Same `archive` envelope as a backing-up close, so scripts read one shape.
      const described = written.frames[0]!;
      return {
        ...result,
        stderr: result.stderr + createdNote(written),
        meta: { ...result.meta, extra: { ...result.meta.extra, archive: {
          file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
          bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
        } } },
      };
    },
  };
}

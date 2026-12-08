/**
 * `prune` (round 73 Task 11): delete an issue's kept-body archive from 附录,
 * or with `--to-archive` move it into a frame in the archive file (leaving a
 * pointer; the executor publishes the frame). The `--dry-run` xor `--confirm
 * --if-unchanged` guard is the executor's.
 *
 * @internal
 */
import { createdNote } from "../../cli-commit.js";
import { err, type CliResult } from "../../cli-result.js";
import { archiveNameOf, payloadSha, serializeArchiveFrame, type FrameInput } from "../../archive-file.js";
import { freedIds } from "../../drop.js";
import { terminate } from "../../edit-plan.js";
import { joinDocument } from "../../io.js";
import {
  archivedPointers, archiveInventory, archiveFramingSnapshot, archivePayloadSnapshot, locateArchivePayload, parseLedger, type ArchivePruneTarget, type Diagnostic,
} from "../../ledger.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { setArchivedPointer } from "../../ledger-edit.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";

export type PruneInput = { idText: string; toArchive: boolean };

const errorIdentity = (diagnostics: Diagnostic[]) => diagnostics
  .map(({ code, id, message, expected, actual }) => `${code}|${id ?? ""}|${message}|${expected ?? ""}|${actual ?? ""}`)
  .sort()
  .join("\n");

export const planPrune: Planner<PruneInput> = (snap, { idText, toArchive }) => {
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
      if ("problem" in frame) return err(`issuemd prune: #${idText}'s pointer leads nowhere: ${frame.problem} (W278); nothing written\n`, 3);
      return { change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true } }, gate: {} };
    }
    const locations = found.refusal.lines.map((line) => `L${line}`).join(", ");
    const where = locations ? ` (${locations})` : "";
    return err(`issuemd prune: #${idText}: ${found.refusal.reason}${where}; nothing written\n`, found.refusal.code);
  }
  const { start, end } = found.target;
  const candidate = removeAppendixBlock(ledger, start, end);
  const candidateLines = terminate(candidate, loaded.doc, loaded.lines);
  const candidateDoc = parseLedger(joinDocument(candidateLines, loaded.doc));
  const afterErrors = checkParsedLedger(candidateDoc, file).errors;
  if (errorIdentity(errors) !== errorIdentity(afterErrors)) {
    return err("issuemd prune: refusing to write; the deletion would change existing check errors\n", 3);
  }
  if (JSON.stringify(archivePayloadSnapshot(candidateDoc, idText)) !== JSON.stringify(archivePayloadSnapshot(ledger, idText)) ||
      JSON.stringify(archiveFramingSnapshot(candidateDoc, idText)) !== JSON.stringify(archiveFramingSnapshot(ledger, idText))) {
    return err("issuemd prune: refusing to write; another archive's payload or framing would change\n", 3);
  }
  if (!toArchive) {
    return {
      change: { candidate: candidateLines },
      gate: {
        report: `pruned #${idText} archive at L${start}-L${end}\n`,
        receipt: `#${idText} archive pruned`,
        archivedMarkers: { hint: `Move the kept body into a frame instead, pointers included: issuemd prune ${file} ${idText} --to-archive\n` },
      },
    };
  }
  return planToArchive(snap, idText, found.target, candidateLines);
};

/**
 * --to-archive: the frame payload is exactly what reopen would restore from
 * this archive (spec §2): the v2/v3 payload, or for legacy the lines after
 * the heading, original H3 and provenance included.
 */
function planToArchive(snap: WriteSnapshot, idText: string, target: ArchivePruneTarget, candidateLines: string[]): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const { start, end } = target;
  const inventory = archiveInventory(ledger);
  const located = locateArchivePayload(ledger, target.section, inventory.masks).range!;
  const payload = located.version === "legacy"
    ? loaded.lines.slice(target.section.line_start, located.end)
    : loaded.lines.slice(located.start - 1, located.end);
  let frame: FrameInput;
  let moved: string[];
  try {
    frame = { kind: "body", key: idText, date: snap.dates().today, payload };
    serializeArchiveFrame(frame);
    moved = setArchivedPointer(candidateLines, parseLedger(candidateLines.join("\n")), idText, payloadSha(payload).slice(0, 16));
  } catch (error) {
    return err(`issuemd prune: #${idText}'s kept body cannot become an archive frame: ${(error as Error).message}; nothing written\n`, 3);
  }
  // Unlike close, moving a kept body is optional: refuse rather than let
  // `new` reuse ids that only its prose kept reserved (same rule as section --drop).
  const freed = freedIds(ledger, parseLedger(joinDocument(moved, loaded.doc)), snap.archive().reservations().archive);
  if (freed) {
    return err(`issuemd prune: moving #${idText}'s kept body out would free ids it reserves by reference (${freed}); nothing written\n`, 3);
  }
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  return {
    change: { candidate: moved },
    frames: [frame],
    gate: {
      report: `moved #${idText} kept body (L${start}-L${end}, ${payload.length} lines) to ${archiveName}\n`,
      receipt: `#${idText} kept body moved to ${archiveName}`,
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

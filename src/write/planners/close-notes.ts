/**
 * `close ID --notes-to-archive --keep-latest N` (round 73 Task 10c, moved
 * from commands/close.ts): move one id's older close notes to close-note
 * frames in the archive file, keeping the newest N in 附录; the executor
 * publishes the frames, and the conservation proof runs again under the lock.
 *
 * @internal
 */
import { createdNote } from "../../cli-commit.js";
import { receiptIds } from "../../cli-format.js";
import { err, missingIssue } from "../../cli-result.js";
import { archiveNameOf } from "../../archive-file.js";
import { closeNoteMoveProblem, planCloseNoteArchive, type CloseNoteMove } from "../../compaction.js";
import { freedIds } from "../../drop.js";
import { joinDocument } from "../../io.js";
import { parseLedger } from "../../ledger.js";
import { findRow } from "../../ledger-read.js";
import { noChanges } from "../noop.js";
import type { Planner } from "../types.js";

export function closeNoteMoveLines(moves: readonly CloseNoteMove[], archiveName: string, dry: boolean): string[] {
  return moves.map(({ id, keys, kept }) => `#${id} close note${keys.length === 1 ? "" : "s"} ${keys.join(", ")} ${dry ? "would move" : "moved"} to ${archiveName} (kept in 附录: ${kept.join(", ")})`);
}

export type NotesToArchiveInput = { idText: string; keepLatest: number; json: boolean };

export const planCloseNotesToArchive: Planner<NotesToArchiveInput> = (snap, { idText, keepLatest, json }) => {
  const verb = "issuemd close --notes-to-archive";
  const { dryRun: dry } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("close", idText);
  const plan = planCloseNoteArchive(ledger, [found.id], keepLatest, snap.dates().today, verb);
  if ("error" in plan) return err(`${plan.error}; nothing written\n`, plan.code);
  const { candidate, frames, moves } = plan;
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  if (frames.length === 0) {
    // `extra` after `warnings`, as before.
    const none = noChanges({ preview: dry, diff: false, snapshotNote: true }, snap.context, loaded);
    return { done: { ...none, meta: { ...none.meta!, extra: { moved: [] } } } };
  }
  const early = closeNoteMoveProblem(loaded.lines, candidate, frames);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const reservations = snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this move would free ids the notes reserve (${freed}); nothing written\n`, 3);
  const report = closeNoteMoveLines(moves, archiveName, dry).join("\n") + "\n";
  const ids = receiptIds(moves.map(({ id }) => `#${id}`), json);
  return {
    change: { candidate },
    frames,
    gate: {
      report: report + reservations.warning,
      receipt: `${ids}: ${frames.length} close note frame(s) moved to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      beforePublish: (lockedLines, finalLines) => {
        const problem = closeNoteMoveProblem(lockedLines, finalLines, frames);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      archiveSummary: true,
    },
    finish(result, { archive: written, preview }) {
      if (result.code !== 0 || !result.meta) return result;
      const archive = written
        ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
        : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
      return {
        ...result,
        stderr: result.stderr + createdNote(written),
        meta: { ...result.meta, extra: { ...result.meta.extra, moved: moves, ...(archive ? { archive } : {}) } },
      };
    },
  };
};

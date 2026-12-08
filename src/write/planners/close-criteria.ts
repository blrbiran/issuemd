/**
 * `close --criteria-to-archive` and `close --criteria-manifest` (round 73
 * Task 10c, moved from commands/close.ts): move closed rows' criteria cells
 * to criteria frames in the archive file; the executor publishes the frames.
 *
 * One id is gated by `--if-unchanged`. The manifest batch is opened with its
 * manifest (`ApplyPolicy.open` kind `criteria`) and gated by its plan token,
 * which the executor computes (`criteriaManifestTokenOf`), compares, prints
 * and puts on every result (`planToken.gatesApply`); under the lock the
 * manifest is captured again (`snap.recapture()`), so an edit after the
 * preview is exit 4.
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { createdNote, manifestRetryReason, type StalePlan } from "../../cli-commit.js";
import { err, type CliResult } from "../../cli-result.js";
import { shellQuote, shortenNote } from "../../cli-text.js";
import { archiveNameOf, payloadSha, serializeArchiveFrame } from "../../archive-file.js";
import { planCriteriaBatch } from "../../archive-edit-plans.js";
import { parsePlanToken, planTokenFor } from "../../body-manifest.js";
import { planCriteriaMove, type PlannedCriteriaMove } from "../../criteria-source.js";
import { terminate } from "../../edit-plan.js";
import { joinDocument } from "../../io.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";

export const manifestHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export const criteriaAlreadyNote = (unchanged: string[]) =>
  unchanged.length > 0 ? `note: already in the archive file: ${unchanged.map((id) => `#${id}`).join(", ")}\n` : "";

export function criteriaMoveLines(moves: PlannedCriteriaMove[], path: string): string[] {
  return moves.flatMap((move) => [
    `#${move.frame.key} criteria → ${archiveNameOf(path) ?? "the archive file"}: cell ${shortenNote(move.summary)} (was ${[...move.original].length} characters` +
      `${move.record ? `; the criteria items record at L${move.record.start}-L${move.record.end} moves with it` : ""})` +
      (move.claimed ? `; reuses archived frame ${move.claimed} (same items; its pointer was lost), no new frame; the cell's bytes are replaced by the archived frame's (item-equal) text` : ""),
    ...move.warnings.map((warning) => `warning: ${warning}`),
  ]);
}

export const criteriaMoveItems = (moves: PlannedCriteriaMove[]) => moves.map((move) => ({
  id: move.frame.key, summary: move.summary, original: move.original, record: move.record != null,
  ...(move.claimed ? { claimed: move.claimed } : {}),
  ...(move.record ? { recordLines: [move.record.start, move.record.end] } : {}),
  sha256: payloadSha(move.frame.payload), ...(move.warnings.length ? { warnings: move.warnings } : {}),
}));

export function unserialisableCriteria(moves: PlannedCriteriaMove[]): string | undefined {
  for (const move of moves) {
    try {
      serializeArchiveFrame(move.frame);
    } catch (error) {
      return `#${move.frame.key} cannot become an archive frame: ${(error as Error).message}`;
    }
  }
  return undefined;
}

export type CriteriaToArchiveInput = { idText: string; summary: string | null };

export const planCloseCriteriaToArchive: Planner<CriteriaToArchiveInput> = (snap, { idText, summary }) => {
  const verb = "issuemd close --criteria-to-archive";
  const { ledger } = snap.source;
  const planned = planCriteriaMove(ledger, idText, summary, snap.dates().today, shellQuote(snap.file), snap.archive().onceArchive());
  if ("error" in planned) return err(`${verb}: ${planned.error}; nothing written\n`, planned.code);
  if ("unchanged" in planned) {
    const note = `note: #${idText}'s criteria are already in the archive file\n`;
    return { change: { unchanged: { preview: snap.dryRun, diff: false, notesBeforeSnapshot: note, snapshotNote: true } }, gate: {} };
  }
  return criteriaMovesPlan(snap, [planned], planned.candidate, verb);
};

export type CriteriaManifestInput = { manifest: string };

/**
 * The plan token (round 37 §6.3): the ledger's snapshot and identity, the
 * manifest's path, parent and bytes, its items and the candidate, dated by
 * the given v2 token or today; a given v1 token is compared as v1.
 */
export function criteriaManifestTokenOf(snap: WriteSnapshot, manifest: string, given: string | undefined, candidate: readonly string[]): string {
  const { manifest: captured, items } = snap.input(manifest, { criteriaManifest: true });
  const { loaded } = snap.source;
  const { today, given: givenDate } = snap.dates();
  return planTokenFor({
    version: 1,
    mode: "criteria-manifest",
    snapshot: loaded.snapshot,
    ledger: snap.identityKey(),
    manifest: { path: captured.path, parent: captured.parentIdentity, hash: manifestHash(captured.bytes) },
    items,
    candidate: createHash("sha256").update(joinDocument(terminate([...candidate], loaded.doc, loaded.lines), loaded.doc), "utf8").digest("hex"),
  }, givenDate ?? today, given != null ? parsePlanToken(given) : undefined);
}

export const planCloseCriteriaManifest: Planner<CriteriaManifestInput> = (snap, { manifest }) => {
  const verb = "issuemd close --criteria-manifest";
  const { manifest: first, items } = snap.input(manifest, { criteriaManifest: true });
  const { loaded, ledger } = snap.source;
  const dates = snap.dates();
  const batch = planCriteriaBatch(ledger, loaded.doc, items, dates.given ?? dates.today, shellQuote(snap.file), snap.archive().onceArchive());
  const { moves, refusals, unchanged } = batch;
  if (refusals.length > 0) {
    const code = refusals.some((refusal) => refusal.code === 2) ? 2 : 3;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const already = criteriaAlreadyNote(unchanged);
  if (moves.length === 0) {
    return { change: { unchanged: { preview: snap.dryRun, diff: true, notesBeforeSnapshot: already, snapshotNote: true } }, gate: {} };
  }
  // Under the lock the ledger bytes are re-proven by the frame branch; the
  // manifest is captured again here, so an edit after the preview is exit 4.
  const recheck = () => {
    try {
      const again = snap.recapture().manifest();
      return manifestHash(again.bytes) === manifestHash(first.bytes) && again.path === first.path && again.parentIdentity === first.parentIdentity
        ? undefined
        : { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
    } catch (error) {
      return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
    }
  };
  return criteriaMovesPlan(snap, moves, batch.candidate!, verb, { already, recheck });
};

/** The frames, report and `extra` of one or more criteria moves (the old `commitCriteriaMoves`). */
function criteriaMovesPlan(
  snap: WriteSnapshot,
  moves: PlannedCriteriaMove[],
  candidate: string[],
  verb: string,
  batch?: { already: string; recheck: () => StalePlan | undefined },
): WritePlan | CliResult {
  const { loaded } = snap.source;
  const unserialisable = unserialisableCriteria(moves);
  const refusal = unserialisable ? err(`${verb}: ${unserialisable}; nothing written\n`, 3) : undefined;
  // A batch refuses this after its plan-token compare, as before round 73.
  // The trigger is currently unreachable (no probe found a planned move whose frame fails to serialize).
  if (refusal && !batch) return refusal;
  const lines = criteriaMoveLines(moves, loaded.path);
  // A batch's `plan:` line follows on a preview (the executor's, `gatesApply`).
  const report = `${lines.join("\n")}\n${batch?.already ?? ""}`;
  const ids = moves.map((move) => `#${move.frame.key}`).join(", ");
  return {
    change: { candidate },
    frames: moves.map((move) => move.frame),
    ...(refusal ? { afterToken: () => refusal } : {}),
    gate: {
      report,
      receipt: `${ids}: criteria moved to ${archiveNameOf(loaded.path) ?? "the archive file"}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      archiveSummary: true,
      ...(batch ? { beforePublish: () => batch.recheck() } : {}),
    },
    finish(result, { archive: written, preview }) {
      if (result.code !== 0 || !result.meta) return result;
      const archive = written
        ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
        : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
      return {
        ...result,
        stderr: result.stderr + createdNote(written),
        meta: { ...result.meta, extra: { ...result.meta.extra, items: criteriaMoveItems(moves), ...(archive ? { archive } : {}) } },
      };
    },
  };
}

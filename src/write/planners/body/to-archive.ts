/**
 * `body --to-archive [--all-open]` (round 73 Task 9b): move an open issue's
 * older review rounds (or the named blocks) to evidence frames in the
 * archive file, leaving pointer blocks; the executor publishes the frames.
 *
 * @internal
 */
import { createdNote } from "../../../cli-commit.js";
import { receiptIds } from "../../../cli-format.js";
import { err, missingIssue } from "../../../cli-result.js";
import { archiveNameHint } from "../../../cli-shared.js";
import { shellQuote } from "../../../cli-text.js";
import { conservationProblem, planEvidenceMove, REVIEW_HEAD_WITHOUT_ORDER, type EvidencePlan, type EvidenceSelect } from "../../../compaction.js";
import { archiveNameOf } from "../../../archive-file.js";
import { evidenceBatch, orderLine, planAllOpenEvidence, planEvidenceCandidate, unorderedPair } from "../../../evidence-workflow.js";
import { findRow } from "../../../ledger-read.js";
import { validateEvidenceMove } from "../../../commands/body-advice.js";
import { noChanges } from "../../noop.js";
import type { Planner } from "../../types.js";

export type ToArchiveInput = {
  /** Undefined for `--all-open`. */
  idText: string | undefined;
  select: EvidenceSelect;
  json: boolean;
};

export function reviewHeadsNote(plans: EvidencePlan[], file: string): string {
  return plans.flatMap((plan) => {
    const labels = plan.skipped.filter(({ reason }) => reason === REVIEW_HEAD_WITHOUT_ORDER).map(({ label }) => label);
    const count = labels.length;
    if (count === 0) return [];
    const repeated = new Set(labels).size < count ? " (add --occurrence N for a label that appears more than once)" : "";
    const heads = count === 1 ? "1 review head carries" : `${count} review heads carry`;
    return [`#${plan.id} note: ${heads} no stamp, date or round number, so --keep-latest cannot rank ${count === 1 ? "it" : "them"} and ` +
      `${count === 1 ? "it stays" : "they stay"} in place; move one by name: issuemd body ${shellQuote(file)} ${plan.id} --to-archive --block LABEL${repeated}\n`];
  }).join("");
}

export const planBodyToArchive: Planner<ToArchiveInput> = (snap, { idText, select, json }) => {
  const verb = "issuemd body --to-archive";
  const { file, dryRun: dry } = snap;
  const { loaded, ledger } = snap.source;
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  if (idText !== undefined) {
    const found = findRow(ledger, idText);
    if (!found) return missingIssue("body", idText);
    if (found.table === "closed") {
      return err(`${verb}: #${idText} is closed; old rounds move out of open bodies only (a closed body is already in ${archiveNameHint(file)} or 附录)\n`, 2);
    }
    const planned = planEvidenceMove(ledger, idText, select);
    if ("error" in planned) return err(`${planned.error}\n`, planned.code);
    if (planned.unordered) {
      const refused = err(`${verb}: #${idText}: order: ${orderLine(planned)} — ${unorderedPair(planned)}; ` +
        `--keep-latest cannot pick the newest. Name the blocks to move instead: issuemd body ${file} ${idText} --to-archive --block LABEL (repeatable)\n`, 3);
      return { ...refused, meta: { id: idText, dryRun: dry, snapshot: loaded.snapshot, warnings: [], order: planned.order!, orderReason: planned.orderReason! } };
    }
    plans.push(planned);
  } else {
    const { keepLatest, keep } = select as { keepLatest: number; keep: string[] };
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep, [], undefined, () => snap.archive().reservations().archive?.frames ?? []);
    if ("error" in all) return err(`${all.error}; nothing written\n`, all.code);
    plans.push(...all.plans);
    notes.push(...all.notes);
  }

  const snapshot = snap.archive().reuseSnapshot(ledger);
  const evidence = planEvidenceCandidate(ledger, loaded.lines, plans, notes, snap.dates().today, snapshot);
  if ("error" in evidence) return err(`${verb}: ${evidence.error}; nothing written\n`, evidence.code);
  const { frames, report, candidate, restored, items } = evidence;
  const batch = idText === undefined ? evidenceBatch(items) : undefined;
  const batchLine = batch?.line;
  const extra = { items, ...(batch ? { batch: batch.totals } : {}) };
  if (frames.length === 0) {
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: (report ?? "") + reviewHeadsNote(plans, file), snapshotNote: true, report }, snap.context, loaded);
    return { done: { ...none, meta: { ...none.meta!, extra, batchLine } } };
  }

  const reservations = validateEvidenceMove(loaded, ledger, evidence, () => snap.archive().moveReservations());
  if ("code" in reservations) return reservations;

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const ids = receiptIds(plans.filter((plan) => plan.runs.length > 0).map((plan) => `#${plan.id}`), json);
  return {
    change: { candidate },
    frames,
    gate: {
      ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
      report: (report ?? "") + reservations.warning,
      receipt: `${ids}: ${frames.length} evidence run(s) moved to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd body: ${reason}; nothing written\n` }),
      beforePublish: (lockedLines, finalLines) => {
        const problem = conservationProblem(lockedLines, finalLines, restored);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      archiveSummary: true,
    },
    finish(result, { archive: written, preview: planned }) {
      if (result.code !== 0 || !result.meta) return result;
      const archive = written
        ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
        : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
      const created = createdNote(written);
      return {
        ...result,
        stderr: result.stderr + created,
        meta: { ...result.meta, ...(batchLine ? { batchLine } : {}), extra: { ...result.meta.extra, ...extra, ...(archive ? { archive } : {}) } },
      };
    },
  };
};

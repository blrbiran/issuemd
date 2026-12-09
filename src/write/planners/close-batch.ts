/**
 * `close FILE ID ID…` (round 73 Task 10b, moved from commands/close.ts):
 * every id is planned on the previous id's gated candidate (spec §6.5: the
 * per-step gate runs inside the planner, `gateCandidate` has no IO), and the
 * final plan carries every step's notes and items records as arrays, its
 * frames, and `preserveTrailingBlanks` (each step already applied its own
 * trailing-blank rule).
 *
 * @internal
 */
import { createdNote, editBaseline, gateCandidate, toArray, type ArchiveRefusalText, type CommitOptions } from "../../cli-commit.js";
import { replayCommand, shellWord } from "../../cli-preview.js";
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import type { Values } from "../../cli-shared.js";
import { planCloseBatchSteps } from "../../close-workflow.js";
import { validateSerializedArchive, type Diagnostic } from "../../ledger.js";
import { findRow } from "../../ledger-read.js";
import type { PublishedFrame } from "../../archive-file.js";
import { perIdRefusal } from "../refusals.js";
import type { Planner } from "../types.js";
import { closeServices, type CloseNoteText } from "./close-open.js";

export type CloseBatchInput = {
  ids: string[];
  /** The command's flags, read only. */
  v: Values;
  note: CloseNoteText | undefined;
  /** The closed status every id takes (`--status`, default 已修). */
  status: string;
  /** Neither `--dry-run` nor `--if-unchanged`: a batch is never applied blind. */
  ungated: boolean;
  /** Created by the command layer (commands/close.ts closeIO): it does the lstat. */
  archiveNameHint: (file: string) => string;
  /** Created by the command layer (closeIO): retryPreview reads the current snapshot. */
  stale: (message: string) => CliResult;
};

export const planCloseBatch: Planner<CloseBatchInput> = (snap, { ids, v, note, status, ungated, archiveNameHint, stale }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const today = snap.dates().today;
  // §3/§12 R11: --note on open issues closes them, so the status is named;
  // the refusal names the first open id and replays the whole batch. It comes
  // before the gate check (fix wave) so one retry fixes both: with no gate the
  // replay also adds --dry-run.
  if (note && v.status == null) {
    const first = ids.find((id) => findRow(ledger, id)?.table === "open");
    if (first != null) {
      return err(
        `issuemd close: #${first} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
          `  to close it:            ${replayCommand(snap.context.argv, new Set(["--if-plan"]), ungated ? "--status 已修 --dry-run" : "--status 已修")}\n` +
          `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${today}）**：…`)} | ` +
          `issuemd body ${shellWord(file)} ${shellWord(first)} --append --body-file -\n`,
        2,
      );
    }
  }
  // A batch is never applied blind: the preview shows every id's diff.
  if (ungated) {
    return err(`issuemd close: closing several ids needs a reviewed preview; run it with --dry-run, then apply with the --if-unchanged it prints\n`, 2);
  }
  // §12 N1: an --if-unchanged apply dates its frames with today.
  const closeDate = today;

  const { steps, refused, current, finalParse } = planCloseBatchSteps({
    opened: snap.source, ids, file, v, note, closeDate, services: closeServices(snap, archiveNameHint, stale),
    find(ledger, id) {
      const found = findRow(ledger, id);
      return found ? perIdRefusal("close", id, found) ?? found : missingIssue("close", id);
    },
    gate: (source, lines, options) => gateCandidate(file, source.loaded, source.errors, lines, {
      ...options, baselineWarnings: editBaseline(source),
    }),
  });
  const meta = { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [] as Diagnostic[], ids };
  if (refused.length > 0) {
    // §12 R6, as `status`/`priority` batches list theirs: every refused id
    // with its own message, then one summary line; nothing is written.
    const listed = refused.map(({ idText, result }) => `#${idText}: ${result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`}`).join("");
    return {
      code: Math.max(...refused.map(({ result }) => result.code)), stdout: "",
      stderr: listed + `issuemd close: nothing written (${refused.length} of ${ids.length} refused)\n`,
      meta,
    };
  }

  const frames = steps.flatMap(({ plan }) => plan.frame ? [plan.frame] : []);
  const planned = new Set(ids);
  const kept = steps.filter(({ plan }) => plan.keepBody);
  const notes = steps.flatMap(({ plan }) => toArray(plan.options.appendedNote));
  const items = steps.flatMap(({ plan }) => toArray(plan.options.appendedItems));
  let overLimit: Diagnostic[] = [];
  const keys = notes.map(({ key }) => ({ id: key.slice(0, key.lastIndexOf(".")), key }));
  const options: CommitOptions = {
    report: steps.map(({ plan }) => plan.options.report ?? "").join(""),
    appendedNote: notes,
    appendedItems: items,
    observeCheck(report) { overLimit = report.warnings.filter(({ code, id }) => code === "W201" && id != null && kept.some((step) => step.idText === id)); },
    // §12 R4: the E102 of every id in the batch may go; kept archives are
    // checked again on the final candidate.
    allowLost: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && planned.has(diagnostic.id),
    validateCandidate(candidate) {
      for (const { idText, plan } of kept) {
        const invalid = plan.keptPayload && validateSerializedArchive(candidate, idText, plan.keptPayload);
        if (invalid) return err(`issuemd close: refusing to write v3 archive for #${idText}: ${invalid}\n`, 3);
      }
      return undefined;
    },
    // Every step already applied its own trailing-blank rule (R4), so the
    // final candidate is taken as is. The last step parsed exactly these
    // bytes; the gate still runs, only its parse is reused.
    candidateParse: finalParse,
    preserveTrailingBlanks: true,
    receipt: `${ids.map((id) => `#${id}`).join(", ")} closed as ${status}`,
    extra: { closed: ids, ...(keys.length > 0 ? { notes: keys } : {}) },
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  const keptNotes = (): string => kept.map(({ idText }) =>
    `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n`).join("") +
    overLimit.map(({ id, message }) => `W201: #${id} ${message}\n`).join("");
  const withIds = (result: CliResult): CliResult => ({ ...result, meta: { ...(result.meta ?? meta), ids } });
  const change = { candidate: current.loaded.lines };
  // §12 R7: no backup frame, no archive file: a plain commit.
  if (frames.length === 0) {
    return {
      change, gate: options,
      finish: (result) => withIds(result.code === 0 && kept.length > 0 ? { ...result, stderr: result.stderr + keptNotes() } : result),
    };
  }
  const backedUp = steps.filter(({ plan }) => plan.backup);
  const named = ids.map((id) => `#${id}`).join(", ");
  // §12 R3: one refusal for the batch. A race never suggests --drop-body.
  const archiveRefusal = (reason: string, code: number): ArchiveRefusalText => code === 4 ? {
    meta,
    stderr: `issuemd close: the archive file changed while closing ${named}; nothing was deleted — retry the same command (${reason})\n`,
  } : {
    meta: { ...meta, prose: backedUp.map(({ idText, plan }) => ({ id: idText, ...plan.backup!.prose })) },
    stderr: `issuemd close: the bodies of ${backedUp.map(({ idText }) => `#${idText}`).join(", ")} cannot be backed up: ${reason}.\n` +
      backedUp.map(({ idText, plan }) => `  #${idText}: ${plan.backup!.prose.lines} line(s), ${plan.backup!.prose.bytes} bytes ${plan.backup!.what}\n`).join("") +
      "Choose: --keep-body (archive the bodies in 附录; reopen restores them) or --drop-body (delete them; git history keeps them)\n",
  };
  const shape = (name: string, created: boolean, list: PublishedFrame[]) => ({
    file: name, created, frames: list.map(({ key, sha256, lines, bytes, appended }) => ({ key, sha256, lines, bytes, appended })),
  });
  return {
    change, frames,
    gate: { ...options, archiveRefusal, archiveSummary: !v["archive-patch"] },
    finish(result, { archive: written, preview }) {
      if (result.code !== 0 || !result.meta) return withIds(result);
      if (preview) {
        return withIds({ ...result, meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(preview.name, preview.created, preview.frames) } } });
      }
      if (!written) return withIds(result);
      return withIds({
        ...result,
        stderr: result.stderr + createdNote(written) + keptNotes(),
        meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(written.name, written.created, written.frames) } },
      });
    },
  };
};

/**
 * `sync --expunged | --archive-lost | --blank-lines` (round 73 Task 11):
 * retire ids whose rows are gone, record pointers into a missing archive
 * file as lost, and collapse blank runs in 附录. Each previews with
 * `--dry-run` and applies with `--if-unchanged` once there is something to
 * write (checked after the open, in the old order).
 *
 * @internal
 */
import { basename } from "node:path";
import { err, type CliResult } from "../../cli-result.js";
import { shellQuote } from "../../cli-text.js";
import { archiveCopyFix, archiveHolders } from "../../archive-file.js";
import { reliedPointers } from "../../archive-edit-plans.js";
import { criteriaProjectionChanges, describeLostPointer, planArchiveLost } from "../../archive-lost.js";
import { collapseBlankRuns } from "../../blank-lines.js";
import { expungedIds, setIdMarker } from "../../ledger.js";
import { checkParsedLedger, missingIdsNotes, registeredRemovedIds } from "../../ledger-check.js";
import { archivedCitations, missingProseReferences } from "../../ledger-search.js";
import type { Planner, WriteSnapshot } from "../types.js";
import type { NoInput } from "./sync-structure.js";

/** A mode with something to write previews with --dry-run and applies with --if-unchanged. */
const previewFirst = (snap: WriteSnapshot, mode: string): CliResult | undefined => !snap.dryRun && snap.context.gate == null
  ? err(`issuemd sync --${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2)
  : undefined;

export const planSyncExpunged: Planner<NoInput> = (snap) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const archive = snap.archive().archiveForCheck();
  const report = checkParsedLedger(ledger, file, archive ? { archive } : {});
  // Round 41 A9: ids W271 calls "registered, row removed" are retired too;
  // the same helper words them in check, so the two cannot disagree.
  const framed = archivedCitations(archive?.parsed).flatMap(({ ids }) => ids);
  const removed = registeredRemovedIds(ledger, missingProseReferences(ledger, framed));
  const missing = [...new Set([...(report.warnings.find(({ code }) => code === "W282")?.missingIds ?? []), ...removed])].sort((a, b) => a - b);
  const notes = missingIdsNotes(ledger).map((note) => `note: ${note}\n`).join("");
  if (missing.length === 0) {
    return {
      change: { candidate: loaded.lines },
      gate: { receipt: "sync --expunged" },
      finish: (result) => notes && result.stdout === "(no changes)\n" ? { ...result, stdout: notes + result.stdout } : result,
    };
  }
  const refused = previewFirst(snap, "expunged");
  if (refused) return refused;
  return {
    change: { candidate: setIdMarker(loaded.lines, ledger, "expunged", [...expungedIds(ledger).ids, ...missing]) },
    gate: { receipt: "sync --expunged" },
    finish: (result) => snap.dryRun && result.code === 0
      ? { ...result, stderr: result.stderr + "note: if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good\n" }
      : result,
  };
};

export const planSyncArchiveLost: Planner<NoInput> = (snap) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const relied = reliedPointers(ledger);
  if (relied.length === 0) return { change: { candidate: loaded.lines }, gate: { receipt: "sync --archive-lost" } };
  const refused = previewFirst(snap, "archive-lost");
  if (refused) return refused;
  const read = (() => {
    try {
      return { prepared: snap.archive().prepareArchive(relied), thrown: undefined };
    } catch (error) {
      return { prepared: undefined, thrown: error as Error };
    }
  })();
  if (read.thrown) return err(`issuemd sync --archive-lost: ${read.thrown.message}\n`, 2);
  const prepared = read.prepared!;
  if (!("refusal" in prepared)) {
    return err(`issuemd sync --archive-lost: '${prepared.name}' is there; --archive-lost only records pointers into a missing archive file. ` +
      "Nothing written; see 'issuemd check' W278 for the pointers' state\n", 3);
  }
  if (!prepared.archiveMissing) {
    // The refusal is worded for close; --keep-body/--drop-body mean nothing here.
    const reason = prepared.refusal.replace(/;? ?(?:nothing written; )?use --keep-body or --drop-body$/, "");
    return err(`issuemd sync --archive-lost: ${reason}; --archive-lost only applies when the archive file is missing (see 'issuemd check' W278). Nothing written\n`, 3);
  }
  const name = prepared.archiveName!;
  const holders = archiveHolders(prepared.siblings ?? [], relied);
  if (holders.length > 0) {
    const named = holders.slice(0, 3).map(({ name: sibling }) => `'${sibling}'`).join(", ");
    return err(`issuemd sync --archive-lost: ${named} beside the ledger ${holders.length === 1 ? "holds" : "each hold"} every frame it points to, so nothing is lost: ` +
      `${archiveCopyFix(holders.length === 1 ? named : "the one it came from", name, basename(loaded.path))} (see 'issuemd check' W278). Nothing written\n`, 2);
  }
  const plan = planArchiveLost(ledger, loaded.lines, name, snap.dates().today, shellQuote(file));
  // Final review C1: recording a loss must never change how an open issue's criteria read.
  const moved = criteriaProjectionChanges(ledger, plan.lines);
  if (moved.length > 0) {
    return err(`issuemd sync --archive-lost: the rewrite would change how the criteria of ${moved.map((id) => `#${id}`).join(", ")} read ` +
      `(criteriaItems, boundaries or W206/W261/W264/W268/W281/W285); nothing written. Review those bodies (issuemd check ${shellQuote(file)}) and report this\n`, 3);
  }
  const leftLines = plan.left.map((entry) => `left: ${entry.reason}: L${entry.line} ${describeLostPointer(entry)}\n`).join("");
  const extra = { lost: plan.lost, left: plan.left };
  if (plan.lost.length === 0) {
    // Round 41 J1: only kept bodies hold what is left; reopening one is the way on.
    const kept = plan.left.length > 0 && plan.left.every(({ keptId }) => keptId !== undefined) ? plan.left[0]!.keptId! : undefined;
    return {
      change: { candidate: loaded.lines },
      gate: { receipt: "sync --archive-lost", ...(leftLines ? { report: leftLines } : {}), extra },
      // Its own next command (spec §6.5): the reopen, not an apply.
      finish(result) {
        if (result.code !== 0 || kept === undefined) return result;
        const nextCommand = `issuemd reopen ${shellQuote(file)} ${kept}`;
        return { ...result, stderr: result.stderr + `next: ${nextCommand}\n`, meta: { ...result.meta!, nextCommand } };
      },
    };
  }
  const receipt = `sync --archive-lost: ${plan.lost.length} pointer(s) into ${name} recorded as lost`;
  const report = (snap.dryRun ? `preview: ${receipt}\n` : "") +
    plan.lost.map((entry) => `${describeLostPointer(entry)} → recorded as lost\n`).join("") + leftLines +
    `note: irreversible — if ${name} is found later, put it back with git instead of reusing it; its frames would be orphans (W279)\n`;
  return {
    change: { candidate: plan.lines },
    gate: { receipt, report, extra, archivedMarkers: { allowDrop: plan.allowDrop }, lostNotes: plan.lostNotes },
  };
};

export const planSyncBlankLines: Planner<NoInput> = (snap) => {
  const refused = previewFirst(snap, "blank-lines");
  if (refused) return refused;
  const { loaded, ledger } = snap.source;
  const { lines, changed } = collapseBlankRuns(ledger);
  if (changed.length === 0) return { change: { candidate: loaded.lines }, gate: { receipt: "sync --blank-lines" } };
  const perRun = changed.map((run) => `L${run.start}–L${run.end}: ${run.lines} → 1`).join("\n");
  const report = `${snap.dryRun ? "preview: " : ""}collapse ${changed.length} blank run(s) in ## 附录 to 1 line each\n${perRun}\n`;
  return { change: { candidate: lines }, gate: { receipt: `sync --blank-lines: collapsed ${changed.length} run(s)`, report, extra: { blankRuns: changed } } };
};

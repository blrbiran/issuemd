/**
 * `reopen` (round 73 Task 10a): move a closed row back to the open table and
 * rebuild its body (from a backup frame, a kept body in 附录, or a skeleton).
 * An id that is already open is a no-op, or a plain status update when
 * `--status` names another open status.
 *
 * @internal
 */
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import { expungedRefusal, isExpunged } from "../../cli-shared.js";
import { shellQuote } from "../../cli-text.js";
import { expungedDestination } from "../../expunge-to.js";
import { summaryKey } from "../../ledger-check.js";
import { extractCriteria, replaceCell } from "../../ledger-edit.js";
import { findRow, spanText } from "../../ledger-read.js";
import { planReopenCandidate, REOPEN_HISTORY_LABEL } from "../../reopen-workflow.js";
import { perIdRefusal, titleProblem } from "../refusals.js";
import type { Planner } from "../types.js";

export type ReopenInput = {
  idText: string;
  /** The open status the row reopens as (`--status`, default 未决). */
  reopenStatus: string;
  /** `--status` as given; on an already-open id only an explicit, different status changes anything. */
  wanted: string | undefined;
  skeleton: boolean;
  allowDuplicateTitle: boolean;
  /** The archive file's name for the skeleton note, resolved when the note is printed. */
  archiveHint: () => string;
};

export const planReopen: Planner<ReopenInput> = (snap, { idText, reopenStatus, wanted, skeleton, allowDuplicateTitle, archiveHint }) => {
  const { file, dryRun } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found && isExpunged(ledger, idText)) {
    const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
    return expungedRefusal(`issuemd reopen: no such issue: ${idText}; #${idText} was expunged${suffix} and cannot be reopened`, 2, path, notes);
  }
  if (!found) return missingIssue("reopen", idText);
  const refused = perIdRefusal("reopen", idText, found);
  if (refused) return refused;
  if (found.table === "open") {
    // Already open. Without --status there is nothing to do: the default
    // target is 未决, but silently turning 观察 into 未决 is a change nobody
    // asked for (round 14 review). An explicit, different open status is a
    // plain status update. Neither can create a second open row, so the
    // duplicate-summary guard below does not apply to this branch.
    if (wanted == null || wanted === found.row.status) {
      return { change: { unchanged: { preview: dryRun, diff: false, snapshotNote: true } }, gate: {} };
    }
    const edit = { line: found.row.line, text: replaceCell(loaded.lines[found.row.line - 1]!, 1, wanted) };
    return { change: { edits: [edit] }, gate: { receipt: `#${idText} status ${found.row.status} → ${wanted}` } };
  }
  // Closed rows may carry summaries that cannot be a body heading (older
  // ledgers); reopening needs one, so name the fix instead of failing the gate.
  const badSummary = titleProblem(found.row.summary);
  if (badSummary) {
    return err(
      `issuemd reopen: #${idText}'s summary cannot be a body heading: ${badSummary}\n` +
        `rename it first: issuemd rename ${file} ${idText} "…"\n`,
      2,
    );
  }
  // Reopening is the third way two open rows end up with one summary (a
  // duplicate closed as 并入, then reopened); refuse it like new/rename.
  if (!allowDuplicateTitle) {
    const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(found.row.summary));
    if (twin) {
      return err(
        `issuemd reopen: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          `nothing written. Rename one of them (issuemd rename ${file} ${idText} "…") or add --allow-duplicate-title\n`,
        2,
      );
    }
  }

  const plan = planReopenCandidate({
    source: snap.source, found, file, quotedFile: shellQuote(file), idText, reopenStatus, skeleton,
    readCriteriaArchive: () => snap.archive().archiveForCheck(),
    readBodyFrame: (sha16) => snap.archive().readArchivedFrame("body", idText, sha16),
  });
  if ("code" in plan) return err(plan.message, plan.code);
  const { edit: { source: _source, ...change }, criteriaPromoted, skeletonReason, bodyLines, restored } = plan;
  return {
    change,
    gate: {
      preserveTrailingBlanks: plan.preserveTrailingBlanks,
      receipt: `#${idText} reopened as ${reopenStatus}`,
      ...(criteriaPromoted ? { extra: { criteriaPromoted } } : {}),
    },
    finish(committed: CliResult) {
      if (committed.code !== 0) return committed;
      const promotedNote = criteriaPromoted
        ? `note: #${idText} criteria in the table differ from the body; the table's ${criteriaPromoted.to.length} item${criteriaPromoted.to.length === 1 ? "" : "s"} ` +
          `${dryRun ? "would become" : "are now"} 验收判据, the old block is kept as **${REOPEN_HISTORY_LABEL}**\n`
        : "";
      const result = promotedNote ? { ...committed, stderr: committed.stderr + promotedNote } : committed;
      // With no kept-body archive the reopened body is a skeleton rebuilt from the
      // row, not the text that was there before close. Say so instead of letting an
      // empty `**现象**：` look like the real (now-deleted) body (dogfood #191).
      const skeletonNote = skeletonReason !== undefined
        ? `note: #${idText} was reopened with a skeleton body because its backed-up body cannot be restored (${skeletonReason}); ` +
          `the archive pointer was removed and the archive file left as it is\n`
        : !restored
        ? `note: #${idText} had no kept-body archive, so this reopened body is a skeleton rebuilt from the table row; ` +
          `its acceptance criteria (and closure reason, if any) were restored, but the previous free-form body is not available here. ` +
          `Recover it from git (git log -p -- ${file}). A default close backs a prose body up to ${archiveHint()} so reopen can restore it; ` +
          `'close --note' records evidence without reopening.\n`
        : "";
      if (extractCriteria(bodyLines.slice(1)) != null) {
        return skeletonNote ? { ...result, stderr: result.stderr + skeletonNote } : result;
      }
      return {
        ...result,
        stderr: result.stderr + skeletonNote + `issuemd reopen: #${idText} has no acceptance criteria; add **验收判据** before closing (W261)\n`,
      };
    },
  };
};

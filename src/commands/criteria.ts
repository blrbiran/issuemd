/**
 * `criteria` and `narrow`: replace an issue's criteria, and record a review round.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { executeWrite, previewRequired, UNGUARDED } from "../write/executor.js";
import { needsFullToken, needsPreview } from "../write/text.js";
import { criteriaItemInput } from "./criteria-item-input.js";
import { planCriteria, planNarrow } from "../write/planners/criteria.js";
import { type RunContext, checkPreviewInputs } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { trimBlank } from "../ledger-edit.js";
import { reviewNoteInput } from "../write/review-note.js";
import { COMMANDS } from "../cli-help.js";
import { err, usageError, CliResult } from "../cli-result.js";
import { readBodyFile } from "./write-shared.js";
import { operationDigest } from "../preview-operation.js";
import { retryPreview } from "../cli-token.js";
import { LEDGER } from "../cli-text.js";
import { criteriaInput } from "./criteria-text-input.js";

export function cmdCriteria(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  const item = criteriaItemInput(v, "criteria");
  if (item) {
    if ("code" in item) return item;
    if (v["replace-archived-criteria"]) return usageError("issuemd criteria: --replace-archived-criteria only qualifies --criteria or --criteria-file on a closed issue\n");
    if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
    // A pre-upgrade preview of a pasted marker described a different physical line.
    if (item.prefixed && context.operation != null) context.operation = operationDigest("criteria-item-prefix-v1", [context.operation], {});
    const itemGuard = previewRequired(needsPreview("issuemd criteria item edit:"), needsFullToken("issuemd criteria", "item edit"));
    if ("items" in item) {
      return executeWrite(context, file, !!v["dry-run"], itemGuard, planCriteria, { idText, edit: { items: item.items } });
    }
    return executeWrite(context, file, !!v["dry-run"], itemGuard, planCriteria, { idText, edit: { item: item.mutation } });
  }
  if (file != null && idText != null && rest.length === 2) {
    const inputRefusal = checkPreviewInputs(context, file, "criteria", v, "criteria-file");
    if (inputRefusal) return inputRefusal;
  }
  const input = criteriaInput(context, v, "criteria");
  if ("code" in input) return input;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
  }
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planCriteria, { idText, edit: input, replaceArchived: !!v["replace-archived-criteria"] });
}

export function cmdNarrow(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.narrow.usage}\n`, 2);
  }
  if (v.note != null && v["note-file"] != null) return err("issuemd narrow: choose --note or --note-file\n", 2);
  const item = criteriaItemInput(v, "narrow");
  if (item && "code" in item) return item;
  const batch = item && "items" in item ? item : undefined;
  const inputRefusal = checkPreviewInputs(context, file, "narrow", v, "criteria-file", "note-file");
  if (inputRefusal) return inputRefusal;
  const replacing = v.criteria != null || v["criteria-file"] != null;
  if (batch) {
    if (v.note == null && v["note-file"] == null) {
      return err(`issuemd narrow: --add-item needs a nonblank --note or --note-file (append criteria alone with: issuemd criteria ${LEDGER} ${idText} --add-item TEXT --dry-run)\n`, 2);
    }
    if (context.gate && context.gate.reviewedEffect?.version !== "r1") {
      return retryPreview(context, "issuemd narrow: --add-item needs an r1 preview token; re-run --dry-run\n", "plan-changed");
    }
  }
  const transition = !replacing && !batch && v.status != null;
  if (transition && v.note == null && v["note-file"] == null) return err("issuemd narrow: use issuemd status for a status-only change\n", 2);
  if (!replacing && !batch && v.note == null && v["note-file"] == null) {
    return err("issuemd narrow: pass --criteria TEXT or --criteria-file PATH|- to replace criteria, --add-item TEXT to append criteria with a review, or --note TEXT or --note-file PATH|- to record a review\n", 2);
  }
  const input = replacing ? criteriaInput(context, v, "narrow") : undefined;
  if (input && "code" in input) return input;
  let noteLines: string[] = [];
  if (v.note != null) {
    if (/[\r\n]/.test(v.note)) return err("issuemd narrow: --note must be one line; use --note-file for more\n", 2);
    if (v.note.trim() !== "") noteLines = [v.note.trim()];
  } else if (v["note-file"] != null) {
    const read = readBodyFile(context, v["note-file"], "narrow", "note-file");
    if ("code" in read) return read;
    noteLines = trimBlank(read.lines);
  }
  if ((v.note != null || v["note-file"] != null) && !noteLines.some((line) => line.trim() !== "")) {
    return err(`issuemd narrow: --${v.note != null ? "note" : "note-file"} is empty; supply a nonblank note or omit that option\n`, 2);
  }
  // Combined additions require a strict review block (nonblank after a label,
  // no internal headings/labels), as do note-only reviews.
  const review = reviewNoteInput(noteLines, !replacing);
  if ("code" in review) return review;
  if (replacing && !review.copiedStamp && context.gate?.reviewedEffect) {
    return retryPreview(context, "issuemd narrow: this reviewed token needs the original review input; re-run --dry-run\n", "plan-changed");
  }
  const guard = transition ? previewRequired(needsPreview("issuemd narrow: recording a review and changing status"), needsFullToken("issuemd narrow")) : UNGUARDED;
  if (batch) {
    const batchGuard = previewRequired(needsPreview("issuemd narrow: --add-item"),
      needsFullToken("issuemd narrow", "criteria append"));
    return executeWrite(context, file, !!v["dry-run"], { ...batchGuard, reviewedLedger: true }, planNarrow, {
      idText, items: batch.items, review, status: v.status,
    });
  }
  return executeWrite(context, file, !!v["dry-run"], replacing && !review.copiedStamp ? guard : { ...guard, reviewedLedger: true }, planNarrow, {
    idText, ...input, review, status: v.status,
  });
}

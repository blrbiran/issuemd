/**
 * `body`: append, replace, relabel, drop a block, manifests, and the evidence/close-note archive moves.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { nextStampSeq } from "../stamp-advice.js";
import { retryPreview } from "../cli-token.js";
import { writeBlockReason, commitWithArchive, createdNote, manifestRetryReason, openLedger } from "../cli-commit.js";
import { commitEditPlan } from "../write/executor.js";
import { type RunContext, checkPreviewInputs, snapshotNote } from "../cli-preview.js";
import { replayCommand } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { archiveNameHint, bodyContentEnd, labelKey, parseOccurrence, readArchiveOrProblem, renameCopyHint, suggestLabel, trimBlank, unusableLedger, Values } from "../cli-shared.js";
import { basename } from "node:path";
import { reconcileStamps, stampCountsLine, visibleStamp, StampCounts } from "../round-stamps.js";
import { decodeDocument, joinDocument, Document } from "../io.js";
import { archiveNameOf } from "../archive-file.js";
import { captureManifest, ledgerIdentity, parsePlanToken, planTokenFor } from "../body-manifest.js";
import { planBlockDrop } from "../drop.js";
import { archiveForReservations } from "../archive-reservations.js";
import { shellQuote } from "../cli-text.js";
import { evidenceBatch, orderLine, planAllOpenEvidence, planEvidenceCandidate, unorderedPair } from "../evidence-workflow.js";
import { conservationProblem, isPointerLabel, planEvidenceMove, planEvidenceRestore, REVIEW_HEAD_WITHOUT_ORDER, EvidencePlan, EvidenceSelect } from "../compaction.js";
import { inPlaceMarkers, archivePayloadSnapshot, archiveFramingSnapshot, bodyBlocks, parseLedger, Diagnostic } from "../ledger.js";
import { checkParsedLedger } from "../ledger-check.js";
import { buildMoveEvidence, validateMoveEvidence } from "../move-evidence.js";
import { bodyVisibility, criteriaOccurrences, criteriaTextFromOccurrences, criteriaBoundaryHints, criteriaCandidates, isCriteriaLabel, isSentenceLikeLabel, bodyLabels, labelBlocksIn, insertBlock, labelName, removeLines, fencedLines, relabelLine, bodyInsertAt } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { unifiedDiff } from "../write.js";
import { snapshotOf } from "../ledger-document.js";
import { bindWriteSource, terminate } from "../edit-plan.js";
import { COMMANDS } from "../cli-help.js";
import { criteriaCutNote, receiptIds } from "../cli-format.js";
import { err, missingIssue, CliResult } from "../cli-result.js";
import { ARCHIVED_REMOVE, lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, LostMarker } from "../marker-guard.js";
import { reuseSnapshot } from "../archive-edit-plans.js";
import { localDate } from "../local-date.js";
import { archiveBodyAdvice, validateEvidenceMove } from "./body-advice.js";
import { perIdRefusal } from "../write/refusals.js";
import { readBodyFile, normaliseBody, introducedDuplicateNote, criteriaAliasWriteHint, planBound, extraArguments, labelArgument, withBodyBudget, withStampCounts, criteriaLoss, criteriaChangedLine, criteriaChangedJson, shownItems, criteriaLossLine, criteriaLossDiagnostic, givenPlan, planDate, stampWrittenRound, unusedReviewLabel } from "./write-shared.js";

export function bodyInsertLine(ledger: ReturnType<typeof parseLedger>, found: NonNullable<ReturnType<typeof findRow>>): number {
  const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
  return section ? bodyInsertAt(ledger, found.span, section.line_end) - 1 : ledger.lines.length;
}

export function unclosedFenceBefore(warnings: readonly Diagnostic[], limit: number): string | undefined {
  const fence = warnings.find(({ code, line }) => code === "W270" && line <= limit);
  return fence ? `L${fence.line} (${fence.id ? `in the body of #${fence.id}` : "in 附录"})` : undefined;
}

export function visibleBlocks(body: string[]): { label: string; lines: string[] }[] {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  return labelBlocksIn(body, 1, body.length, fenced, visibility)
    .filter((block) => block.lines.some((line) => line.trim() !== ""))
    .map((block) => ({ label: block.label, lines: block.lines }));
}

export function appendedDuplicate(before: string[], after: string[], idText: string, offset = 0): string {
  const count = (body: string[]) => {
    const map = new Map<string, number[]>();
    for (const { label, line } of bodyLabels(body, 1, body.length)) {
      if (label === "Q" || label === "A") continue;
      const lines = map.get(label) ?? [];
      lines.push(line);
      map.set(label, lines);
    }
    return map;
  };
  const old = count(before);
  for (const [label, lines] of count(after)) {
    const was = old.get(label)?.length ?? 0;
    if (lines.length > Math.max(1, was)) {
      const existing = old.get(label)?.map((line) => `L${line + offset}`).join(", ");
      const added = lines.slice(was).map((line) => `L${line + offset}`).join(", ");
      // A label new in both appended copies has no "existing" part (round 37).
      const where = [existing ? `existing at ${existing}` : "", added ? `new at ${added}` : ""].filter(Boolean).join(", ");
      return `issuemd body: append would create duplicate label **${label}** in #${idText}` +
        `${where ? ` (${where})` : ""}; ` +
        "rename it (e.g. a new label), insert before the existing block with --before **LABEL** (only when the appended text uses a different label), " +
        "or replace the whole body with --body-file\n";
    }
  }
  return "";
}

export function formatLabelChoices(available: string[], more: string, detail?: Map<string, string>): string {
  if (available.length === 0) return "no labels";
  const shown = available.slice(0, 6);
  const lines = [`available (${available.length}):`, ...shown.map((label) => `  **${label}**${detail?.get(label) ?? ""}`)];
  if (available.length > shown.length) lines.push(`  … ${available.length - shown.length} more; all of them (the labels field): ${more}`);
  return lines.join("\n");
}

export function labelMissChoices(suggestion: string, available: string[], more: string, detail?: Map<string, string>): string {
  // The command ends the line and is never wrapped in quotes, so it pastes
  // back into a shell as is (the path is shell-quoted, as describeLock does).
  return suggestion ? `all ${available.length} labels (the labels field): ${more}` : formatLabelChoices(available, more, detail);
}

export function cmdBodyArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const toArchive = !!v["to-archive"];
  const fromArchive = !!v["from-archive"];
  if (toArchive && fromArchive) return err("issuemd body: --to-archive and --from-archive are mutually exclusive\n", 2);
  if (!toArchive && !fromArchive) return err("issuemd body: --all-open, --keep-latest, --keep and --block apply to --to-archive\n", 2);
  const mode = toArchive ? "--to-archive" : "--from-archive";
  const mixed = ([
    ["body-file", v["body-file"] != null], ["append", !!v.append], ["before", v.before != null],
    ["move-evidence", v["move-evidence"] != null], ["drop-block", v["drop-block"] != null],
    ["from-manifest", v["from-manifest"] != null], ["drop-criteria", !!v["drop-criteria"]], ["allow-archived-drop", !!v["allow-archived-drop"]],
    ["if-plan", v["if-plan"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`issuemd body: ${mode} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`issuemd body: ${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const file = rest[0];
  if (file == null) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;

  if (fromArchive) {
    if (v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null || occurrence != null) {
      return err("issuemd body: --from-archive restores every evidence pointer block of one issue; it takes no --all-open, --keep-latest, --keep, --block or --occurrence\n", 2);
    }
    if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    return bodyFromArchive(context, file, rest[1]!, v);
  }

  const keep = (v.keep ?? []).map(labelArgument);
  const block = (v.block ?? []).map(labelArgument);
  const allOpen = !!v["all-open"];
  if (allOpen) {
    if (rest.length !== 1) return err("issuemd body: --all-open takes no ID; it runs --keep-latest on every open issue\n", 2);
    if (v["keep-latest"] == null) return err("issuemd body: --all-open needs --keep-latest N\n", 2);
    if (block.length > 0 || occurrence != null) return err("issuemd body: --block and --occurrence name blocks of one issue; they do not combine with --all-open\n", 2);
  } else {
    if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    if ((v["keep-latest"] != null) === (block.length > 0)) {
      return err("issuemd body: --to-archive needs exactly one of --keep-latest N or --block LABEL (repeatable)\n", 2);
    }
  }
  if (keep.length > 0 && v["keep-latest"] == null) return err("issuemd body: --keep applies to --keep-latest\n", 2);
  if (occurrence != null && block.length !== 1) return err("issuemd body: --occurrence applies to a single --block\n", 2);
  let select: EvidenceSelect;
  if (v["keep-latest"] != null) {
    if (!/^\d{1,6}$/.test(v["keep-latest"])) return err(`issuemd body: --keep-latest expects a whole number, got '${v["keep-latest"]}'\n`, 2);
    select = { keepLatest: Number(v["keep-latest"]), keep };
  } else {
    select = { block, ...(occurrence != null ? { occurrence } : {}) };
  }
  return bodyToArchive(context, file, allOpen ? undefined : rest[1]!, select, v);
}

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

export function bodyToArchive(context: RunContext, file: string, idText: string | undefined, select: EvidenceSelect, v: Values): CliResult {
  const verb = "issuemd body --to-archive";
  const dry = !!v["dry-run"];
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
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
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep);
    if ("error" in all) return err(`${all.error}; nothing written\n`, all.code);
    plans.push(...all.plans);
    notes.push(...all.notes);
  }

  const snapshot = reuseSnapshot(loaded.path, ledger);
  const evidence = planEvidenceCandidate(ledger, loaded.lines, plans, notes, localDate(), snapshot);
  if ("error" in evidence) return err(`${verb}: ${evidence.error}; nothing written\n`, evidence.code);
  const { frames, report, candidate, restored, items } = evidence;
  const batch = idText === undefined ? evidenceBatch(items) : undefined;
  const batchLine = batch?.line;
  const extra = { items, ...(batch ? { batch: batch.totals } : {}) };
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report, warnings: [], extra, batchLine };
    return { code: 0, stdout: "(no changes)\n", stderr: (report ?? "") + reviewHeadsNote(plans, file) + (dry ? snapshotNote(context, loaded) : ""), meta };
  }

  const reservations = validateEvidenceMove(file, loaded, ledger, evidence);
  if ("code" in reservations) return reservations;

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const ids = receiptIds(plans.filter((plan) => plan.runs.length > 0).map((plan) => `#${plan.id}`), !!v.json);
  const { result, archive: written, preview: planned } = commitWithArchive(context, file, loaded, errors, candidate, dry, frames, {
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    report: (report ?? "") + reservations.warning,
    receipt: `${ids}: ${frames.length} evidence run(s) moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `issuemd body: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, finalLines) => {
      const problem = conservationProblem(lockedLines, finalLines, restored);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    archiveSummary: true,
  });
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
}

export function bodyFromArchive(context: RunContext, file: string, idText: string, v: Values): CliResult {
  const verb = "issuemd body --from-archive";
  const dry = !!v["dry-run"];
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  if (found.table === "closed") {
    return err(`${verb}: #${idText} is closed; its body, pointer blocks included, is in its body frame. ` +
      `Reopen it first (issuemd reopen ${file} ${idText}), then run --from-archive\n`, 2);
  }
  const pointers = inPlaceMarkers(ledger).filter((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody);
  if (pointers.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), warnings: [] };
    return { code: 0, stdout: "(no changes)\n", stderr: dry ? snapshotNote(context, loaded) : "", meta };
  }
  const read = readArchiveOrProblem(loaded.path);
  if (!read.parsed || read.problem) {
    return err(`${verb}: #${idText} has ${pointers.length} evidence pointer block(s) but ${read.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planEvidenceRestore(ledger, idText, read.parsed.frames);
  if ("error" in restored) return err(`${restored.error}; nothing restored\n`, restored.code);
  return commitEditPlan(context, file, { source: opened, candidate: restored.lines }, dry, {
    report: `#${idText} restore ${pointers.length} evidence pointer block(s) from ${read.name} (the frames stay there)\n`,
    receipt: `#${idText} evidence restored from ${read.name}`,
    // The restored pointers go; their frames stay and now match ledger text.
    archivedMarkers: { allowDrop: (marker) => marker.kind === "evidence" && marker.id === idText },
  });
}

export function cmdBody(context: RunContext, rest: string[], v: Values): CliResult {
  if (v["to-archive"] || v["from-archive"] || v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null) {
    return cmdBodyArchive(context, rest, v);
  }
  if (v["from-manifest"] != null) return cmdBodyFromManifest(context, rest, v);
  if (v.relabel != null || v.to != null) return bodyRelabel(context, rest, v);
  if (rest.length > 2) return extraArguments("body", rest.slice(2));
  const file = rest[0];
  const idText = rest[1];
  const moving = v["move-evidence"] != null;
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  if (occurrence != null && v.before == null && v["drop-block"] == null && !moving) {
    return err("issuemd body: --occurrence needs --before, --drop-block or --move-evidence\n", 2);
  }
  if (v["drop-block"] != null) {
    if (moving || v["body-file"] != null || v.append || v.before != null || v["drop-criteria"] || v["allow-archived-drop"]) {
      return err("issuemd body: --drop-block is its own mode; do not combine it with --body-file, --append, --move-evidence, --drop-criteria or --allow-archived-drop\n", 2);
    }
    if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    return bodyDropBlock(context, file, idText, v);
  }
  // `body FILE ID --append` lacks only its input: name it, as `criteria`
  // and `narrow` do, instead of the five-form usage (#255).
  if (file != null && idText != null && rest.length === 2 && !moving && v.append && v["body-file"] == null) {
    return err("issuemd body: pass --body-file PATH (stdin: --body-file -)\n", 2);
  }
  if (file == null || idText == null || rest.length !== 2 ||
      (moving ? (v.append || v["body-file"] != null) : v["body-file"] == null)) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v.before != null && !v.append) return err("issuemd body: --before applies to --append\n", 2);
  if (v["drop-criteria"] && (v.append || moving)) {
    return err("issuemd body: --drop-criteria only applies to a body replacement (--body-file without --append)\n", 2);
  }
  if (v["allow-archived-drop"] && (v.append || moving)) {
    return err("issuemd body: --allow-archived-drop only applies to a body replacement (--body-file without --append)\n", 2);
  }
  const inputRefusal = checkPreviewInputs(context, file, "body", v, "body-file");
  if (inputRefusal) return inputRefusal;
  let incoming: string[] = [];
  let originalIncoming: string[] = [];
  if (!moving) {
    const read = readBodyFile(context, v["body-file"]!, "body");
    if ("code" in read) return read;
    originalIncoming = read.lines;
    incoming = trimBlank(read.lines);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, warnings } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body: #${idText} is closed; a closed issue has no body. ` +
      `To record a review or retest, append a note without reopening: issuemd close ${file} ${idText} --note TEXT (or --note-file PATH|-). ` +
      `To edit the body itself: issuemd reopen ${file} ${idText}, edit, then close again; the default close backs the body up to ${archiveNameHint(file)} ` +
      `(reopen restores it; --keep-body only if you want it inline in 附录)\n`, 2);
  }
  if (moving) {
    // Same label spelling rules as show --label / --before: `**根因**`, `根因：`
    // and `根因` name one label (dogfood #194).
    const requested = labelName(v["move-evidence"]!.trim().replace(/^\*+|\*+$/g, "").trim());
    const pointer = pointerBlockRefusal(ledger, file, idText, requested, "--move-evidence", occurrence);
    if (pointer) return pointer;
    const built = buildMoveEvidence(ledger, idText, requested, occurrence);
    if ("error" in built) {
      const owned = bodyBlocksFor(ledger, idText)[0];
      const available = owned ? [...new Set(visibleBlocks(trimBlank(ledger.lines.slice(owned.line, owned.end))).map((block) => block.label))] : [];
      const miss = built.error.startsWith("no visible ") && available.length > 0
        ? `${suggestLabel(requested, available)}\n${labelMissChoices(suggestLabel(requested, available), available, `issuemd show ${shellQuote(file)} ${idText} --json`)}`
        : "";
      return err(`issuemd body --move-evidence: ${built.error}${miss}\n`, built.code);
    }
    const hadW201 = warnings.some(({ code, id }) => code === "W201" && id === idText);
    let remaining: Diagnostic | undefined;
    const result = commitEditPlan(context, file, { source: opened, candidate: built.move.lines }, !!v["dry-run"], {
      receipt: `#${idText} evidence moved to ${built.move.anchor}`,
      observeCheck(report) { remaining = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
      validateCandidate(candidate) {
        const refusal = validateMoveEvidence(ledger, candidate, built.move);
        return refusal ? err(`issuemd body --move-evidence: ${refusal}; nothing written\n`, 3) : undefined;
      },
    });
    if (result.code !== 0) return result;
    // Only report W201 when the issue had it: "cleared" on a body that was
    // never over the limit reads as a fix that did not happen (dogfood #194).
    const state = remaining ? `W201 remains active for #${idText}: ${remaining.message}\n` : hadW201 ? `W201 cleared for #${idText}\n` : "";
    return { ...result, stderr: `${result.stderr}${state}` };
  }
  const block = bodyBlocksFor(ledger, idText)[0];
  // A hand-written unclosed fence at or before the write hides every heading
  // after it: the body "ends" at EOF, so text lands after `## 附录`, and a
  // hidden `### Issue N:` gets a second one (dogfood #228). Refuse like close.
  const openFence = unclosedFenceBefore(warnings, block ? block.end : bodyInsertLine(ledger, found));
  if (openFence) {
    return err(`issuemd body: an unclosed code fence opens at ${openFence}; everything after it reads as code, so #${idText}'s body ` +
      "cannot be located safely; close the fence first; nothing written\n", 3);
  }
  let lines = loaded.lines;
  let dropReceipt = "";
  let duplicateNotice = "";
  let changedNotice = "";
  let criteriaChanged: { id: string; from: string; to: string }[] = [];
  const bodyWarnings: Diagnostic[] = [];
  let blockDelta = "";
  let blockChange: ReturnType<typeof blockReport>["changes"];
  let stampNote: string | undefined;
  let stampCounts: StampCounts | undefined;
  let relabeled: { from: string; to: string } | undefined;
  if (incoming.length === 0) {
    return commitEditPlan(context, file, { source: opened, candidate: lines }, !!v["dry-run"]);
  }
  if (block) {
    if (v.append) {
      const currentBody = lines.slice(block.line - 1, block.end);
      const incomingLabels = [...bodyLabels(incoming, 1, incoming.length)];
      // A block that opens with its own bold heading needs no empty parent
      // label: fold that heading into the injected label instead, so the text
      // stays inside a block the reader can address (dogfood #172).
      const firstContent = incoming.findIndex((line) => line.trim() !== "");
      const boldOpen = firstContent >= 0 ? /^ {0,3}\*\*(.+?)\*\*(.*)$/u.exec(incoming[firstContent]!) : null;
      const incomingCriteria = incomingLabels.find(({ label }) => isCriteriaLabel(label));
      if (incomingCriteria) {
        return err(`issuemd body: append contains criteria label **${incomingCriteria.label}** at input L${incomingCriteria.line}; ` +
          "put quoted criteria inside a code fence or replace the body with reviewed criteria\n", 2);
      }
      const currentLabels = [...bodyLabels(currentBody, 1, currentBody.length)];
      const lastLabel = currentLabels.at(-1)?.label;
      const underCriteria = !!lastLabel && isCriteriaLabel(lastLabel);
      // Appended under a criteria block, a colon-less `**X**（…）` is content
      // there (round 39 §12 item 6), so it is folded into the injected label
      // like any other bold heading the reader does not split on.
      const placedLabels = underCriteria
        ? [...bodyLabels(["**验收判据**：", ...incoming], 1, incoming.length + 1)].filter(({ line }) => line > 1).map(({ label, line }) => ({ label, line: line - 1 }))
        : incomingLabels;
      const opensWithLabel = boldOpen != null && placedLabels[0]?.line === firstContent + 1;
      let addition = incoming;
      if (underCriteria && placedLabels[0]?.line !== 1 && !opensWithLabel) {
        const reserved = new Set([...currentLabels, ...incomingLabels].map(({ label }) => label));
        // Dated (round 38 §8 R8): without its stamp the label still reads as
        // a round head, so a lost stamp only weakens the order.
        const dated = `复测记录（${localDate()}）`;
        const reviewLabel = unusedReviewLabel(dated, reserved);
        if (boldOpen) {
          const heading = incoming[firstContent]!.trim();
          addition = [`**${reviewLabel}**：${heading}`, ...incoming.slice(firstContent + 1)];
        } else {
          addition = [`**${reviewLabel}**：`, "", ...incoming];
        }
      }
      // A repeated dated review label is renamed to the next free serial
      // before stamping and the duplicate check (round 41 A3); any other
      // repeated label still falls through to the refusal.
      const firstLabel = [...bodyLabels(addition, 1, addition.length)][0];
      const family = firstLabel ? REVIEW_FAMILY_LABEL.exec(firstLabel.label) : null;
      if (firstLabel && family && currentLabels.some(({ label }) => label === firstLabel.label)) {
        const used = new Set([...currentLabels, ...[...bodyLabels(addition, 1, addition.length)].slice(1)].map(({ label }) => label));
        const renamed = unusedReviewLabel(family[1]!, used);
        const rawLine = addition[firstLabel.line - 1]!;
        if (rawLine.includes(`**${firstLabel.label}**`)) {
          addition = addition.map((line, index) => index === firstLabel.line - 1 ? line.replace(`**${firstLabel.label}**`, `**${renamed}**`) : line);
          relabeled = { from: firstLabel.label, to: renamed };
        }
      }
      const end = bodyContentEnd(lines, block.line, block.end);
      if (v.before != null) {
        const wanted = labelName(v.before.trim().replace(/^\*+|\*+$/g, "").trim());
        const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
        const anchor = ({ label, line }: { label: string; line: number }) =>
          !isSentenceLikeLabel(label) || !!visibleStamp(currentBody[line - 1] ?? "");
        const matches = labels.filter(({ label }) => label === wanted);
        if (matches.length === 0) {
          const available = [...new Set(labels.filter(anchor).map(({ label }) => label))];
          const suggestion = suggestLabel(wanted, available);
          // One line per distinct label in body order: where it is, and which
          // copy to pick when it repeats (round 40 §9, #260).
          const detail = labelListingDetail(labels, block.line, available);
          for (const name of available.filter(isSentenceLikeLabel)) {
            const copies = labels.filter(({ label }) => label === name);
            const choices = copies.flatMap((entry, index) => anchor(entry)
              ? [`L${block.line + entry.line - 1}${copies.length > 1 ? `; --occurrence ${index + 1}` : ""}`] : []);
            detail.set(name, ` (${choices.join(", ")})`);
          }
          const near = available.find((name) => suggestion.includes(`**${name}**`));
          const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, detail);
          const hint = "--before LABEL inserts the new text just before that label" +
            (near && isSentenceLikeLabel(near) ? detail.get(near) : "");
          return err(`issuemd body: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
        }
        if (occurrence != null && occurrence > matches.length) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
        }
        if (matches.length > 1 && occurrence == null) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => `L${block.line + line - 1}`).join(", ")}); ${occurrenceHint(matches.length)}${renameCopyHint(file, idText, wanted)}\n`, 2);
        }
        const chosen = matches[(occurrence ?? 1) - 1]!;
        // Round 39 #155 (§12 item 1): an unstamped sentence bold is content,
        // not a label, in the read views; inserting before it would split a
        // block mid-prose. A stamped one is a review head and still anchors.
        if (!anchor(chosen)) {
          return err(`issuemd body: '${wanted}' is a sentence, not a label; --before needs a label\n` +
            `labels of #${idText} (the labels field): issuemd show ${shellQuote(file)} ${idText} --json\n`, 2);
        }
        const at = block.line - 1 + chosen.line;
        const candidate = insertBlock(lines, at, addition);
        const candidateLedger = parseLedger(candidate.join("\n"));
        const candidateBlock = bodyBlocksFor(candidateLedger, idText)[0];
        if (!candidateBlock) return err("issuemd body: could not locate the body after inserting\n", 3);
        const candidateBody = candidate.slice(candidateBlock.line - 1, candidateBlock.end);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the inserted text as its own round.
        const stamped = stampWrittenRound(candidate, { from: candidateBlock.line - 1, to: candidateBlock.end },
          { from: at - 1, to: at - 1 + candidate.length - lines.length }, () => nextStampSeq(ledger, idText, file));
        const stampedBody = stamped.lines.slice(candidateBlock.line - 1, candidateBlock.end);
        const beforeOccurrences = criteriaOccurrences(currentBody);
        const afterOccurrences = criteriaOccurrences(stampedBody);
        const normalized = (occurrences: typeof beforeOccurrences) => occurrences.map(({ label, kind, lines }) => ({ label, kind, lines }));
        const sameCriteria = criteriaTextFromOccurrences(beforeOccurrences) === criteriaTextFromOccurrences(afterOccurrences) &&
          JSON.stringify(normalized(beforeOccurrences)) === JSON.stringify(normalized(afterOccurrences));
        const hints = (body: string[]) => [
          criteriaBoundaryHints(body).map(({ detail }) => detail).sort(),
          criteriaCandidates(body).map(({ line, firstItemLine, reason }) => [reason, body[line - 1], body[firstItemLine - 1]]),
        ];
        if (!sameCriteria || JSON.stringify(hints(currentBody)) !== JSON.stringify(hints(stampedBody))) {
          return err(`issuemd body: --before **${wanted}** would change or obscure criteria for #${idText}; choose another label\n`, 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      } else {
        const candidate = insertBlock(lines, end + 1, addition);
        const candidateBody = candidate.slice(block.line - 1, block.end + candidate.length - lines.length);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the appended text as its own round.
        const stamped = stampWrittenRound(candidate, { from: block.line - 1, to: block.end + candidate.length - lines.length },
          { from: end, to: end + candidate.length - lines.length }, () => nextStampSeq(ledger, idText, file));
        const stampedBody = stamped.lines.slice(block.line - 1, block.end + candidate.length - lines.length);
        const before = criteriaOccurrences(currentBody);
        const after = criteriaOccurrences(stampedBody);
        const previousHints = new Set(criteriaBoundaryHints(currentBody).map(({ line, detail }) => `${line}:${detail}`));
        const newHint = criteriaBoundaryHints(stampedBody).find(({ line, detail }) => !previousHints.has(`${line}:${detail}`));
        if (JSON.stringify(before) !== JSON.stringify(after) || newHint) {
          const where = newHint ? ` at L${block.line + newHint.line - 1}` : "";
          // The first line decides the advice: a sentence-form bold is not a
          // label, so the list after it can continue the criteria (#262).
          const openLabel = boldOpen ? labelName(boldOpen[1]!.trim()) : "";
          const sentence = boldOpen && isSentenceLikeLabel(openLabel)
            ? `the first line '**${openLabel}**' reads as a sentence, not a label, so the list after it could continue the criteria; `
            : "";
          // Already opening with a plain label, "any label" is no way out
          // (round 41 B1 §2): only a review label or --before helps.
          const way = opensWithLabel && !sentence
            ? "start the text with a review label ('**复核记录（YYYY-MM-DD）**：…') "
            : "start the text with a label line ('**复核记录（YYYY-MM-DD）**：…' or any '**名称**：…'), ";
          return err(`issuemd body: append would change or obscure criteria for #${idText}${where}: ${sentence}` +
            way + "or insert it before the criteria with --before 验收判据\n", 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      }
    } else {
      const current = trimBlank(lines.slice(block.line, block.end));
      // Stamps first (round 38 §8 R7): criteriaLoss, the marker guard and the
      // W280 comparison must see the stamps the tool will write, so a
      // restored stamp is never reported as an edit.
      const reconciled = reconcileStamps(current, incoming);
      incoming = reconciled.lines;
      stampCounts = reconciled;
      // A body-only round trip should preserve the ledger's original spacing.
      if (current.length === incoming.length && current.every((line, index) => line === incoming[index])) {
        return withStampCounts(commitEditPlan(context, file, { source: opened, candidate: lines }, !!v["dry-run"]), stampCounts);
      }
      // A whole-body rewrite is the only way to edit prose, and it can drop
      // criteria without any structural error: W261 is advisory and does not
      // say whether the criteria were deleted or never written (dogfood #182).
      // Refuse a loss unless the caller opts in with --drop-criteria.
      const loss = criteriaLoss(lines.slice(block.line - 1, block.end), [`### Issue ${idText}: x`, "", ...incoming]);
      const { before, after, lost } = loss;
      // Deleting every criterion turns "closed by criteria" into "never had
      // any": W261 is advisory and cannot tell the two apart (dogfood #182),
      // so the full wipe is a hard refusal. A partial loss is named on stderr
      // and written, as the issue asks; --drop-criteria is the explicit opt-in
      // for the wipe.
      // Only a real loss is refused: a fixture body that never had a criteria
      // block is not "all criteria deleted". A body with an empty label line
      // (`**验收判据**：` with nothing) counts as having none.
      if (lost.length > 0 && before.length > 0 && after.length === 0 && !v["drop-criteria"]) {
        return err(
          `issuemd body: would remove all ${before.length} criteria items for #${idText}: ${shownItems(lost)}. ` +
            "To keep them, include the original **验收判据** block in the new body (issuemd show FILE ID --body-only prints it), " +
            "or edit only the criteria with 'issuemd criteria FILE ID --criteria TEXT'; to delete them on purpose, pass --drop-criteria\n",
          2,
        );
      }
      const heading = lines[block.line - 1]!;
      // Name the visible blocks this rewrite adds, drops or shrinks: a
      // whole-body replacement can delete or cut a `**根因**` block with no
      // structural error and `check` stays green (dogfood #196, #215). Report
      // only (W280); a deliberate trim keeps working, but it is visible.
      // A --drop-criteria wipe names the criteria block in its own receipt
      // (W276), not a second time as a removed block (#257).
      const wiped = lost.length > 0 && after.length === 0;
      const report = blockReport(idText, block.line, [heading, "", ...trimBlank(lines.slice(block.line, block.end))], [heading, "", ...incoming],
        { criteriaWiped: wiped });
      if (lost.length > 0) {
        const blocks = report.wipedCriteria.map((entry) => `**${entry.label}** (${entry.lines} lines, ${entry.bytes} bytes)`).join(", ");
        dropReceipt = wiped
          ? `removed ${lost.length} of ${before.length} criteria items${blocks ? ` with ${blocks}` : ""}`
          : criteriaLossLine(idText, loss).trimEnd();
        bodyWarnings.push(criteriaLossDiagnostic(idText, block.line, loss, wiped));
      }
      changedNotice = criteriaChangedLine(idText, loss);
      criteriaChanged = criteriaChangedJson(idText, loss);
      duplicateNotice = duplicateLabelNotice(idText, [lines[block.line - 1]!, "", ...incoming], block.line - 1);
      lines = removeLines(lines, block.line, block.end - block.line + 1);
      lines = insertBlock(lines, block.line, [heading, "", ...incoming]);
      blockDelta = report.delta + removedTextNotice(idText, report.lost) + report.shrinkNotice;
      blockChange = report.changes;
      bodyWarnings.push(...report.warnings);
    }
  } else {
    const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
    if (!section) return err("issuemd body: the 正文 section is missing\n", 3);
    const at = bodyInsertAt(ledger, found.span, section.line_end);
    // A new body has no stamps to keep: any stamp in it is foreign (§8 R7).
    if (!v.append) {
      const reconciled = reconcileStamps([], originalIncoming);
      originalIncoming = reconciled.lines;
      incoming = trimBlank(originalIncoming);
      stampCounts = reconciled;
    }
    lines = insertBlock(lines, at, [`### Issue ${idText}: ${found.row.summary}`, "", ...originalIncoming]);
    if (v.append) {
      // An append that creates the body writes a round like any append
      // (round 38 §8 R5/R6): copied stamps go, then the tool stamps it.
      const created = bodyBlocks(parseLedger(lines.join("\n"))).find((entry) => spanText(entry.id) === idText);
      if (!created) return err("issuemd body: could not locate the body after inserting\n", 3);
      const stamped = stampWrittenRound(lines, { from: created.line - 1, to: created.end },
        { from: created.line + 1, to: created.end }, () => nextStampSeq(ledger, idText, file));
      stampNote = stamped.note;
      if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
      lines = stamped.lines;
    }
  }
  const bytes = Buffer.byteLength(incoming.join("\n"));
  const receipt = v.append ? `#${idText} body appended, ${bytes} bytes` : `#${idText} body replaced, ${bytes} bytes`;
  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const result = commitEditPlan(context, file, { source: opened, candidate: lines }, !!v["dry-run"], {
    receipt,
    writeWarnings: bodyWarnings,
    archivedMarkers: { allowDrop: !!v["allow-archived-drop"], warn: "--allow-archived-drop" },
    observeCheck(report, candidate) {
      if (report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
    },
  });
  if (result.code !== 0) return result;
  const aliasHint = criteriaAliasWriteHint(file, lines, idText);
  const roundNote = stampNote ? `note: #${idText} round not stamped: ${stampNote}; its order falls back to the label\n` : "";
  // A preview says what the write would say (round 40 §8, #262).
  const continuation = criteriaCutNote((result.meta?.warnings ?? []).filter(({ code }) => code === "W281"), new Set([idText]));
  const relabelNote = relabeled ? `note: renamed **${relabeled.from}** to **${relabeled.to}** (already used in #${idText})\n` : "";
  const notes = `${relabelNote}${aliasHint}${continuation}${introducedDuplicateNote(result.meta?.warnings, idText)}${blockDelta}${changedNotice}${dropReceipt ? `${dropReceipt}\n` : ""}${duplicateNotice}${roundNote}`;
  const extra = {
    ...(blockChange ? { blocks: blockChange } : {}),
    ...(criteriaChanged.length > 0 ? { criteriaChanged } : {}),
    ...(relabeled ? { relabeled } : {}),
  };
  const tagged = result.meta
    ? { ...result, meta: { ...result.meta, id: idText, ...(Object.keys(extra).length > 0 ? { extra } : {}) } }
    : result;
  const withNotes = notes ? { ...tagged, stderr: tagged.stderr + notes } : tagged;
  return withStampCounts(withBodyBudget(withNotes, file, loaded, idText, budgetCandidate, (candidate, load) => archiveBodyAdvice(file, idText, candidate, load)), stampCounts);
}

export function occurrenceHint(count: number): string {
  return `pick one copy with --occurrence N (1–${count}), or `;
}

export function blockContent(block: { label: string; lines: string[] }): string {
  const [first = "", ...rest] = block.lines;
  const inline = first.replace(/^\s{0,3}\*\*[^*]+\*\*[ \t]*[:：]?/u, "");
  return [inline, ...rest].join("\n").trim();
}

export const PREAMBLE_BLOCK = "(preamble)";

export function contentBlocks(block: string[]): { label: string; lines: string[] }[] {
  const body = block.slice(1);
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const labelled = labelBlocksIn(body, 1, body.length, fenced, visibility);
  const firstLabel = labelled[0]?.line ?? body.length + 1;
  const preamble = body.slice(0, firstLabel - 1);
  const head = preamble.some((line) => line.trim() !== "") ? [{ label: PREAMBLE_BLOCK, lines: preamble }] : [];
  return [...head, ...visibleBlocks(block)];
}

export function removedTextNotice(id: string, removed: { label: string; emptied?: true }[]): string {
  const extra = removed.filter((block) => block.emptied || block.label === PREAMBLE_BLOCK);
  return extra.length === 0 ? "" :
    `warning: #${id} loses text in ${extra.map((block) => block.label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${block.label}** (emptied)`).join(", ")}\n`;
}

export type TextBlock = { label: string; lines: string[] };

export type BlockPair = { before: TextBlock; after: TextBlock; occurrence?: number };

export type BlockComparison = { pairs: BlockPair[]; removed: (TextBlock & { occurrence?: number })[]; added: TextBlock[] };

export const nonEmptyLines = (block: TextBlock) => block.lines.filter((line) => line.trim() !== "").length;

export const trimmedBytes = (block: TextBlock) => Buffer.byteLength(trimBlank(block.lines).join("\n"), "utf8");

export function compareBlocks(before: TextBlock[], after: TextBlock[]): BlockComparison {
  const counts = new Map<string, number>();
  for (const block of before) counts.set(block.label, (counts.get(block.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const occurrences = before.map((block) => {
    const nth = (seen.get(block.label) ?? 0) + 1;
    seen.set(block.label, nth);
    return (counts.get(block.label) ?? 0) > 1 ? nth : undefined;
  });
  const partner: (number | undefined)[] = before.map(() => undefined);
  const taken = new Set<number>();
  const labelsBefore = new Set(before.map((block) => block.label));
  const pass = (accept: (b: TextBlock, a: TextBlock) => boolean) => {
    before.forEach((block, index) => {
      if (partner[index] != null) return;
      const match = after.findIndex((candidate, at) => !taken.has(at) && accept(block, candidate));
      if (match >= 0) { partner[index] = match; taken.add(match); }
    });
  };
  pass((b, a) => a.label === b.label && blockContent(a) === blockContent(b));
  pass((b, a) => a.label === b.label);
  const renamable = (b: TextBlock, a: TextBlock) => (counts.get(b.label) ?? 0) > 1 && b.label !== PREAMBLE_BLOCK &&
    a.label !== PREAMBLE_BLOCK && !labelsBefore.has(a.label);
  pass((b, a) => renamable(b, a) && blockContent(b) !== "" && blockContent(a) === blockContent(b));
  // A numbered rename (`X` -> `X 3`) needs a content tie too (round 38
  // review): the same content, or the before block's first non-empty content
  // line kept as a line. Unrelated content under `X N` is a removal.
  const contentTie = (b: TextBlock, a: TextBlock) => {
    const was = blockContent(b);
    const now = blockContent(a);
    if (was === now) return true;
    const first = was.split("\n").map((text) => text.trim()).find((text) => text !== "");
    return first != null && now.split("\n").some((text) => text.trim() === first);
  };
  pass((b, a) => {
    const key = labelKey(b.label);
    const other = labelKey(a.label);
    return renamable(b, a) && other.startsWith(key) && /^[\s_-]*\d+$/u.test(other.slice(key.length)) && contentTie(b, a);
  });
  const pairs: BlockPair[] = [];
  const removed: BlockComparison["removed"] = [];
  before.forEach((block, index) => {
    const occurrence = occurrences[index];
    const at = partner[index];
    if (at == null) removed.push({ ...block, ...(occurrence != null ? { occurrence } : {}) });
    else pairs.push({ before: block, after: after[at]!, ...(occurrence != null ? { occurrence } : {}) });
  });
  return { pairs, removed, added: after.filter((_, at) => !taken.has(at)) };
}

export function blockReport(id: string, line: number, beforeBody: string[], afterBody: string[], { criteriaWiped = false } = {}) {
  const comparison = compareBlocks(contentBlocks(beforeBody), contentBlocks(afterBody));
  const labelled = <T extends TextBlock>(blocks: T[]) => blocks.filter((block) => block.label !== PREAMBLE_BLOCK);
  const removed = labelled(comparison.removed);
  // `body --drop-criteria` reports the wiped criteria blocks in its one
  // criteria receipt and W276 (#257): no second `removed non-empty block` or W280.
  const wipedBlock = (block: TextBlock) => criteriaWiped && block.label !== PREAMBLE_BLOCK && isCriteriaLabel(block.label);
  const added = labelled(comparison.added);
  const renamed = comparison.pairs.filter(({ before, after }) => before.label !== after.label)
    .map(({ before, after }) => ({ from: before.label, to: after.label }));
  const size = (block: TextBlock) => ({ label: block.label, lines: block.lines.length, bytes: Buffer.byteLength(block.lines.join("\n"), "utf8") });
  // The text gate keeps its round-36 meaning: a block whose content is gone.
  const lost: { label: string; lines: number; bytes: number; emptied?: true }[] = [];
  for (const block of comparison.removed) if (blockContent(block) !== "") lost.push(size(block));
  for (const { before, after } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") lost.push({ ...size(before), emptied: true });
  }
  const warnings: Diagnostic[] = [];
  const name = (label: string, occurrence?: number) =>
    `${label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**`}${occurrence != null ? ` (occurrence ${occurrence})` : ""}`;
  const record = (change: "removed" | "emptied" | "shrunk", before: TextBlock, after: TextBlock | undefined, occurrence?: number) => {
    const lines = { before: nonEmptyLines(before), after: after ? nonEmptyLines(after) : 0 };
    const bytes = { before: trimmedBytes(before), after: after ? trimmedBytes(after) : 0 };
    const verb = change === "shrunk" ? "shrank" : change;
    warnings.push({
      code: "W280", id, line,
      message: `${verb} block ${name(before.label, occurrence)}: ${lines.before} → ${lines.after} non-empty lines, ${bytes.before} → ${bytes.after} bytes`,
      label: before.label, ...(occurrence != null ? { occurrence } : {}), change, lines, bytes,
    });
  };
  for (const block of comparison.removed) if (nonEmptyLines(block) > 0 && !wipedBlock(block)) record("removed", block, undefined, block.occurrence);
  const shrunk: string[] = [];
  for (const { before, after, occurrence } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") record("emptied", before, after, occurrence);
    else if (nonEmptyLines(after) < nonEmptyLines(before)) {
      record("shrunk", before, after, occurrence);
      shrunk.push(`${name(before.label, occurrence)} ${nonEmptyLines(before)} → ${nonEmptyLines(after)}`);
    }
  }
  let delta = "";
  if (removed.length > 0 || added.length > 0 || renamed.length > 0) {
    const labels = [...new Set([...removed, ...added].map((block) => block.label))];
    const renames = renamed.map(({ from, to }) => `${from} → ${to}`).join(", ");
    delta = `body blocks: +${added.length} -${removed.length}${labels.length ? ` (${labels.join(", ")})` : ""}${renames ? `; renamed ${renames}` : ""}\n`;
    const named = removed.filter((block) => !wipedBlock(block));
    if (named.length > 0) {
      const names = named.map((block) => `${block.label} (${block.lines.length} lines, ${Buffer.byteLength(block.lines.join("\n"), "utf8")} bytes)`).join("; ");
      delta += `removed non-empty block(s) from this body: ${names}; use --append or edit only that block if this was accidental\n`;
    }
  }
  const shrinkNotice = shrunk.length === 0 ? "" :
    `warning: W280 #${id} blocks shrank (non-empty lines): ${shrunk.slice(0, 3).join(", ")}${shrunk.length > 3 ? `, … ${shrunk.length - 3} more` : ""}\n`;
  const changes = removed.length > 0 || added.length > 0 || renamed.length > 0
    ? { added: added.map((block) => block.label), removed: removed.map(size), ...(renamed.length > 0 ? { renamed } : {}) }
    : undefined;
  const wipedCriteria = removed.filter(wipedBlock).map(size);
  return { delta, changes, added: added.map((block) => block.label), renamed, lost, warnings, shrinkNotice, wipedCriteria };
}

export function duplicateLabelNotice(id: string, body: string[], offset: number): string {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const seen = new Map<string, number[]>();
  for (const block of labelBlocksIn(body, 1, body.length, fenced, visibility)) {
    seen.set(block.label, [...(seen.get(block.label) ?? []), offset + block.line]);
  }
  return [...seen].filter(([, at]) => at.length > 1).map(([label, at]) =>
    `warning: duplicate label **${label}** in #${id} (${at.map((line) => `L${line}`).join(", ")}); ` +
    "--before, --drop-block and --move-evidence refuse it until one copy is renamed in a body rewrite\n").join("");
}

export function pointerBlockRefusal(ledger: ReturnType<typeof parseLedger>, file: string, idText: string, label: string, flag: string, occurrence?: number): CliResult | undefined {
  if (!isPointerLabel(label)) return undefined;
  let chosen: number | undefined;
  if (occurrence !== undefined) {
    const body = bodyBlocksFor(ledger, idText)[0];
    if (!body) return undefined;
    const payload = ledger.lines.slice(body.line, body.end);
    const fenced = fencedLines(payload, true);
    const copy = labelBlocksIn(payload, 1, payload.length, fenced, bodyVisibility(payload, fenced)).filter((entry) => entry.label === label)[occurrence - 1];
    // Out of range: the verb itself names the valid range.
    if (!copy) return undefined;
    chosen = body.line + copy.line;
  }
  const pointer = inPlaceMarkers(ledger).find((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody &&
    (chosen === undefined ? (ledger.lines[marker.line - 2] ?? "").startsWith(`**${label}**`) : marker.line - 1 === chosen));
  if (!pointer) return undefined;
  return err(`issuemd body ${flag}: **${label}** at L${pointer.line - 1} is an archive pointer (#${idText} evidence ${pointer.sha16}), not evidence; ` +
    `这是外移指针，用 \`--from-archive\`: put the archived rounds back with 'issuemd body ${file} ${idText} --from-archive', then edit them\n`, 2);
}

export function labelListingDetail(labels: { label: string; line: number }[], blockLine: number, available: string[]): Map<string, string> {
  const detail = new Map<string, string>();
  for (const name of available) {
    const at = labels.filter(({ label }) => label === name).map(({ line }) => `L${blockLine + line - 1}`);
    detail.set(name, ` (${at.join(", ")})${isCriteriaLabel(name) ? " (criteria)" : ""}` +
      (at.length > 1 ? ` — ×${at.length}, add --occurrence N` : ""));
  }
  return detail;
}

export function bodyRelabel(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (v.relabel == null || v.to == null) return err("issuemd body: --relabel OLD and --to NEW go together\n", 2);
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-block"] != null ||
      v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --relabel: it is its own mode; do not combine it with --body-file, --append, --before, --move-evidence, --drop-block, --drop-criteria or --allow-archived-drop\n", 2);
  }
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd body --relabel: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  const wanted = labelArgument(v.relabel);
  const next = v.to.trim();
  if (wanted === "") return err("issuemd body --relabel: OLD is empty\n", 2);
  if (next === "" || next.includes("**") || /[\r\n]/.test(v.to)) {
    return err("issuemd body --relabel: --to NEW must be a single line of text, not empty and without '**'\n", 2);
  }
  if (labelName(next) !== next) {
    return err(`issuemd body --relabel: --to '${next}' ends with a colon; give the name only, the line keeps its own colon\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body --relabel: #${idText} is closed; a closed issue has no body. Reopen it first: issuemd reopen ${file} ${idText}\n`, 2);
  }
  const block = bodyBlocksFor(ledger, idText)[0];
  if (!block) return err(`issuemd body --relabel: #${idText} has no body block\n`, 2);
  const pointer = pointerBlockRefusal(ledger, file, idText, wanted, "--relabel", occurrence);
  if (pointer) return pointer;
  const lines = loaded.lines;
  const currentBody = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
  const matches = labels.filter(({ label }) => label === wanted);
  const at = (line: number) => `L${block.line + line - 1}`;
  if (matches.length === 0) {
    const available = [...new Set(labels.map(({ label }) => label))];
    const suggestion = suggestLabel(wanted, available);
    const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, labelListingDetail(labels, block.line, available));
    const hint = "--relabel OLD renames one existing label line";
    return err(`issuemd body --relabel: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
  }
  if (occurrence != null && occurrence > matches.length) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
  }
  if (matches.length > 1 && occurrence == null) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => at(line)).join(", ")}); ${occurrenceHint(matches.length).replace(/, or $/, "")}\n`, 2);
  }
  if (next === wanted) return err(`issuemd body --relabel: **${wanted}** is already named that; nothing to rename\n`, 2);
  const clash = labels.find(({ label }) => label === next);
  if (clash) {
    return err(`issuemd body --relabel: **${next}** is already a label of #${idText} (${at(clash.line)}); pick a name that is not in use\n`, 2);
  }
  if (isCriteriaLabel(wanted) !== isCriteriaLabel(next)) {
    return err(`issuemd body --relabel: **${wanted}** → **${next}** would ${isCriteriaLabel(wanted) ? "turn criteria into plain text" : "make plain text criteria"}; ` +
      `changing which block is the criteria goes through issuemd body ${shellQuote(file)} ${idText} --body-file PATH (review it there)\n`, 2);
  }
  const chosen = matches[(occurrence ?? 1) - 1]!;
  const index = block.line - 1 + chosen.line - 1;
  const changed = relabelLine(lines[index]!, wanted, next);
  if (changed === undefined) {
    return err(`issuemd body --relabel: ${at(chosen.line)} is not a line this verb can rename; use issuemd body ${shellQuote(file)} ${idText} --body-file PATH\n`, 3);
  }
  // The renamed line must read back as exactly this one label with the new name.
  const after = currentBody.slice();
  after[chosen.line - 1] = changed;
  const expected = labels.map(({ label, line }) => (line === chosen.line ? { label: next, line } : { label, line }));
  if (JSON.stringify([...bodyLabels(after, 1, after.length)]) !== JSON.stringify(expected)) {
    return err(`issuemd body --relabel: **${next}** would not read back as a label on ${at(chosen.line)}; nothing written\n`, 2);
  }
  return commitEditPlan(context, file, { source: opened, edits: [{ line: index + 1, text: changed }] }, !!v["dry-run"], {
    receipt: `#${idText} ${at(chosen.line)} relabeled **${wanted}** → **${next}**`,
  });
}

export function bodyDropBlock(context: RunContext, file: string, idText: string, v: Values): CliResult {
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd body: --drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n" +
      `${replayCommand(context.argv, new Set(), "--dry-run")}\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { ledger } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") return err(`issuemd body: #${idText} is closed; a closed issue has no body\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  const pointer = pointerBlockRefusal(ledger, file, idText, labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim()), "--drop-block", occurrence);
  if (pointer) return pointer;
  const plan = planBlockDrop(ledger, idText, v["drop-block"]!, occurrence, archiveForReservations(file).archive);
  if ("error" in plan) {
    const wanted = labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim());
    const suggestion = plan.candidates?.length ? suggestLabel(wanted, plan.candidates) : "";
    const miss = plan.candidates?.length ? `${suggestion}\n${labelMissChoices(suggestion, plan.candidates, `issuemd show ${shellQuote(file)} ${idText} --json`)}` : "";
    return err(`issuemd body --drop-block: ${plan.error}; nothing written${miss}\n`, plan.code);
  }
  const label = labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim());
  const kept = plan.removed.filter((line) => line.trim() !== "");
  const bytes = Buffer.byteLength(kept.join("\n"), "utf8");
  const result = commitEditPlan(context, file, { source: opened, candidate: plan.lines }, !!v["dry-run"], {
    receipt: `dropped **${label}** (${kept.length} lines, ${bytes} bytes) from #${idText}`,
  });
  if (!result.meta) return result;
  return { ...result, meta: {
    ...result.meta, id: idText,
    extra: { blocks: { removed: [{ label, lines: kept.length, bytes }] } },
  } };
}

export function cmdBodyFromManifest(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const manifest = v["from-manifest"]!;
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --from-manifest: use the manifest alone (no ID, --body-file, --append, --before, --move-evidence, --drop-criteria, --allow-archived-drop); " +
      "opt in per item with \"dropCriteria\": true or \"allowRemove\": [labels, \"(archived)\"]\n", 2);
  }
  // The plan token binds the ledger bytes, path and every input, which is
  // stronger than a snapshot; accepting --if-unchanged and ignoring it would
  // promise a guard that is not there (dogfood #218).
  if (v["if-unchanged"] != null) {
    return err("issuemd body --from-manifest: --if-unchanged does not apply here; the --if-plan token from --dry-run already binds the reviewed ledger\n", 2);
  }
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (dry === (plan != null)) {
    return err("issuemd body --from-manifest: choose exactly one of --dry-run or --if-plan TOKEN\n", 2);
  }
  if (plan != null && !parsePlanToken(plan)) {
    return err("issuemd body --from-manifest: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  let captured;
  try {
    captured = captureManifest(manifest, file);
  } catch (error) {
    const message = `issuemd body --from-manifest: ${(error as Error).message}\n`;
    const reason = manifestRetryReason(error);
    return reason ? retryPreview(context, message, reason) : err(message, 2);
  }
  const blocked = writeBlockReason(captured.ledger.bytes);
  // writeBlockReason only treats a bare CR as a line-ending problem when close
  // notes are present; the manifest path refuses it unconditionally.
  if (blocked === "utf8" || blocked === "eol" || captured.ledger.bytes.toString("latin1").includes("\r") && !captured.ledger.bytes.toString("latin1").includes("\r\n")) {
    return err("issuemd body --from-manifest: the ledger is not clean UTF-8 with one line-ending style; normalise it first\n", 2);
  }
  const doc: Document = { ...decodeDocument(captured.ledger.bytes), stat: captured.ledger.stat };
  const lines = doc.text === "" ? [] : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
  const source = joinDocument(lines, doc);
  const ledger = parseLedger(source);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const { errors, warnings: checked } = checkParsedLedger(ledger, file);
  const loaded = bindWriteSource({ doc, lines, path: captured.ledger.path, links: 1, snapshot: snapshotOf(source) }, { content: source, parsed: ledger });

  // Resolve each manifest item to one open, uniquely-owned body block.
  const blocks = bodyBlocks(ledger);
  type Target = { id: string; incoming: string[]; block: (typeof blocks)[number]; dropCriteria: boolean; allowRemove: string[] };
  const targets: Target[] = [];
  const itemStamps = new Map<string, StampCounts>();
  const unchangedViews: Record<string, unknown>[] = [];
  for (const item of captured.items) {
    const ownerRows = [
      ...ledger.rows.open.map((row) => ({ table: "open" as const, row })),
      ...ledger.rows.closed.map((row) => ({ table: "closed" as const, row })),
    ].filter(({ row }) => row.ids.some((span) => spanText(span) === item.id));
    const unreadable = ledger.unreadable.filter((row) => (row.ids ?? []).some((span) => spanText(span) === item.id));
    const owners = ownerRows.length + unreadable.length;
    if (owners !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owners} owners; each id must appear exactly once\n`, 2);
    if (unreadable.length > 0 || ownerRows[0]!.table !== "open") {
      return err(`issuemd body --from-manifest: #${item.id} is not an open issue\n`, 2);
    }
    const owned = blocks.filter((block) => spanText(block.id) === item.id);
    if (owned.length !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owned.length} body blocks; expected exactly one\n`, 2);
    // Same rule as one `body` write (dogfood #228): a block an unclosed fence
    // runs on from ends at EOF, and replacing it would swallow what follows.
    const openFence = unclosedFenceBefore(checked, owned[0]!.end);
    if (openFence) {
      return err(`issuemd body --from-manifest: an unclosed code fence opens at ${openFence}; #${item.id}'s body cannot be located safely; ` +
        "close the fence first; nothing written\n", 3);
    }
    const normalised = normaliseBody(item.bytes.toString("utf8"), "body --from-manifest", `#${item.id}: item file '${basename(item.path)}'`);
    if ("code" in normalised) return normalised;
    // Identical bodies are a no-op; skipping them keeps the original spacing
    // instead of re-normalising it through insertBlock.
    const current = trimBlank(lines.slice(owned[0]!.line, owned[0]!.end));
    // Stamps first (round 38 §8 R7): every check below, and the --if-plan
    // digest of the candidate, sees the reconciled lines.
    const reconciled = reconcileStamps(current, normalised.lines);
    const counts = { restored: reconciled.restored, dropped: reconciled.dropped, stripped: reconciled.stripped };
    if (stampCountsLine(counts)) itemStamps.set(item.id, counts);
    // An item the reconciled text leaves unchanged writes nothing; like a
    // single restore-only replace it still reports its stamp counts, in an
    // items[] entry marked noChanges, so the total stays the items' sum.
    // Round 41 G3: trailing blank lines alone are no change (middle lines stay byte-exact).
    const wanted = trimBlank(reconciled.lines);
    if (current.length === wanted.length && current.every((line, index) => line === wanted[index])) {
      if (itemStamps.has(item.id)) unchangedViews.push({ id: item.id, noChanges: true, stamps: counts });
      continue;
    }
    targets.push({ id: item.id, incoming: reconciled.lines, block: owned[0]!, dropCriteria: !!item.dropCriteria, allowRemove: item.allowRemove ?? [] });
  }
  const totalStamps: StampCounts = { restored: 0, dropped: 0, stripped: 0 };
  for (const counts of itemStamps.values()) {
    totalStamps.restored += counts.restored;
    totalStamps.dropped += counts.dropped;
    totalStamps.stripped += counts.stripped;
  }
  // Overlapping payloads would make the reverse-order splice ambiguous.
  const spans = targets.map((target) => [target.block.line, target.block.end] as const).sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < spans.length; index++) {
    if (spans[index]![0] <= spans[index - 1]![1]) {
      return err("issuemd body --from-manifest: two selected bodies overlap; split the row first\n", 2);
    }
  }

  // Build the candidate by replacing each block's content in reverse order.
  let candidate = [...lines];
  const criteriaReports: string[] = [];
  const blockReports: string[] = [];
  const batchWarnings: Diagnostic[] = [];
  const itemViews: Record<string, unknown>[] = [];
  const refusals: string[] = [];
  for (const target of [...targets].sort((a, b) => b.block.line - a.block.line)) {
    const { block, incoming } = target;
    const heading = candidate[block.line - 1]!;
    const beforeBody = candidate.slice(block.line, block.end);
    // The same criteria rule as one `body --body-file` (dogfood #217): a wipe
    // needs the item's own "dropCriteria": true; a partial loss is named.
    const loss = criteriaLoss([heading, "", ...beforeBody], [heading, "", ...incoming]);
    if (loss.lost.length > 0 && loss.before.length > 0 && loss.after.length === 0 && !target.dropCriteria) {
      refusals.push(`#${target.id} would remove all ${loss.before.length} criteria items for #${target.id}: ${shownItems(loss.lost)}; ` +
        "keep them, or set \"dropCriteria\": true on that item");
    }
    if (loss.before.length !== loss.after.length) criteriaReports.push(`#${target.id} criteria: ${loss.before.length} → ${loss.after.length}`);
    if (loss.lost.length > 0) {
      if (loss.after.length > 0) criteriaReports.push(criteriaLossLine(target.id, loss).trimEnd());
      batchWarnings.push(criteriaLossDiagnostic(target.id, block.line, loss, loss.after.length === 0, "\"dropCriteria\": true"));
    }
    const reworded = criteriaChangedLine(target.id, loss).trimEnd();
    if (reworded) criteriaReports.push(reworded);
    // A batch can drop the newest review round with no structural error
    // (dogfood #215); every removed or emptied non-empty block must be named
    // in the item's "allowRemove". Criteria blocks follow the criteria rule.
    // Shrinks and removals are W280 records as in a single `body --body-file`
    // (round 38): one comparison, reported, never gated beyond allowRemove.
    const blocksReport = blockReport(target.id, block.line, [heading, "", ...beforeBody], [heading, "", ...incoming]);
    const removed = blocksReport.lost;
    batchWarnings.push(...blocksReport.warnings);
    // A pointer block's removal is governed by the marker rule below:
    // "(archived)" covers both the marker and its **外移记录** label.
    const archivedOk = target.allowRemove.includes(ARCHIVED_REMOVE);
    const unlisted = removed.filter(({ label }) => !isCriteriaLabel(label) && !target.allowRemove.includes(label) &&
      !(archivedOk && isPointerLabel(label)));
    if (unlisted.length > 0) {
      refusals.push(`#${target.id} would remove non-empty block(s) ${unlisted.map(({ label, emptied }) => label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**${emptied ? " (emptied)" : ""}`).join(", ")}; ` +
        `list them in that item's "allowRemove" to delete them on purpose`);
    }
    const duplicate = duplicateLabelNotice(target.id, [heading, "", ...incoming], block.line - 1);
    if (duplicate) blockReports.push(duplicate.trimEnd());
    // Name the item on every block line: a batch report mixes several ids.
    const delta = blocksReport.delta.trimEnd();
    if (delta) blockReports.push(delta.split("\n").map((line) => `#${target.id} ${line}`).join("\n"));
    const emptied = removedTextNotice(target.id, removed).trimEnd();
    if (emptied) blockReports.push(emptied);
    if (blocksReport.shrinkNotice) blockReports.push(blocksReport.shrinkNotice.trimEnd());
    itemViews.unshift({
      id: target.id,
      bytes: Buffer.byteLength(incoming.join("\n"), "utf8"),
      blocks: { added: blocksReport.added, removed, ...(blocksReport.renamed.length > 0 ? { renamed: blocksReport.renamed } : {}) },
      criteria: { from: loss.before.length, to: loss.after.length, removed: loss.lost, ...(loss.changed.length > 0 ? { changed: loss.changed } : {}) },
      ...(itemStamps.has(target.id) ? { stamps: itemStamps.get(target.id) } : {}),
    });
    // Same splice as a single `body --body-file`, so a batch and the
    // equivalent serial writes leave identical bytes (separator blank line
    // before the next heading included).
    candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, "", ...incoming]);
  }
  const candidateContent = joinDocument(candidate, doc);
  const candidateDoc = parseLedger(candidateContent);
  // The marker guard (spec §15.6), per item: a dropped evidence pointer needs
  // that item's allowRemove: ["(archived)"]. Checked here as well as in the
  // gate because --dry-run never reaches the gate.
  const archivedAllowed = (marker: LostMarker) => targets.some((target) => target.allowRemove.includes(ARCHIVED_REMOVE) &&
    marker.line > target.block.line && marker.line <= target.block.end);
  const lostMarkers = lostArchiveMarkers(ledger, candidateDoc);
  const unexcused = unexcusedMarkers(lostMarkers, archivedAllowed);
  if (unexcused.length > 0) {
    const refusal = markerLossRefusal(file, unexcused, undefined, ledger);
    return { ...refusal, stderr: refusal.stderr.replace(/^issuemd:/, "issuemd body --from-manifest:") };
  }
  const orphaned = orphanWarning(lostMarkers, 'allowRemove: ["(archived)"]');
  if (orphaned) blockReports.push(orphaned.trimEnd());
  if (refusals.length > 0) {
    return err(`issuemd body --from-manifest: nothing written:\n${refusals.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }

  // Proof 1: everything outside the selected bodies is byte-identical. Remove
  // the selected blocks from both sides and compare what is left.
  const strip = (source: string[], selected: (typeof targets)[number]["block"][]) => {
    const sorted = [...selected].sort((a, b) => b.line - a.line);
    let out = [...source];
    for (const block of sorted) out = [...out.slice(0, block.line - 1), ...out.slice(block.end)];
    return out;
  };
  const oldSelected = targets.map((target) => target.block);
  const newBlocks = bodyBlocks(candidateDoc);
  const newSelected = targets.map((target) => {
    const found = newBlocks.find((block) => spanText(block.id) === target.id);
    if (!found) return undefined;
    return found;
  });
  if (newSelected.some((block) => block == null)) {
    return err("issuemd body --from-manifest: a selected body vanished from the candidate; nothing written\n", 3);
  }
  const oldRemainder = strip(lines, oldSelected);
  const newRemainder = strip(candidate, newSelected as (typeof targets)[number]["block"][]);
  if (JSON.stringify(oldRemainder) !== JSON.stringify(newRemainder)) {
    return err("issuemd body --from-manifest: the batch would change bytes outside the selected bodies; nothing written\n", 3);
  }
  // Proof 2: a selected body must not (re)define a link reference that already
// exists elsewhere in the ledger with a different target — an untouched
// `[x][ref]` elsewhere would then silently follow the new definition. The body
// being replaced does not carry that definition away, so comparing the whole
// document's old/new maps misses it; compare selected-body definitions against
// everything outside the selected bodies.
  const refDefs = (source: string[]) => {
    const map = new Map<string, string>();
    for (const line of source) {
      const match = /^\s{0,3}\[([^\]]+)\]:\s*(\S.*)$/.exec(line);
      if (match) map.set(match[1]!.trim().toLowerCase(), match[2]!.trim());
    }
    return map;
  };
  const outsideRefs = refDefs(oldRemainder);
  for (const target of targets) {
    for (const [name, targetUrl] of refDefs([`### Issue ${target.id}: x`, "", ...target.incoming])) {
      const existing = outsideRefs.get(name);
      if (existing != null && existing !== targetUrl) {
        return err(`issuemd body --from-manifest: #${target.id} retargets link reference [${name}] (already ${existing}); nothing written\n`, 3);
      }
    }
  }
  // Proof 3: no archive (visible, hidden or malformed) changes its framing or payload.
  if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidateDoc) ||
      archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(candidateDoc)) {
    return err("issuemd body --from-manifest: the batch would change a kept-body archive; nothing written\n", 3);
  }

  const token = planTokenFor({
    version: 1,
    ledger: { ...ledgerIdentity(captured.ledger.path), hash: createHash("sha256").update(captured.ledger.bytes).digest("hex") },
    manifest: { path: captured.manifestPath, parent: captured.manifestParentIdentity, hash: createHash("sha256").update(captured.manifestBytes).digest("hex") },
    items: captured.items.map((item) => ({ id: item.id, path: item.path, parent: item.parentIdentity, hash: createHash("sha256").update(item.bytes).digest("hex") })),
    candidate: createHash("sha256").update(joinDocument(terminate(candidate, doc, lines), doc), "utf8").digest("hex"),
    options: { apply: true },
  }, planDate(v), givenPlan(v));
  const report = [
    ...targets.map((target) => `#${target.id} body replaced, ${Buffer.byteLength(target.incoming.join("\n"), "utf8")} bytes`),
    ...criteriaReports,
    ...blockReports.filter(Boolean),
  ].join("\n");

  const unchangedExtra = unchangedViews.length > 0 ? { extra: { items: unchangedViews } } : {};
  if (dry) {
    if (targets.length === 0) {
      return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: loaded.snapshot, diff: "(no changes)", plan: token, warnings: [], ...unchangedExtra } }, totalStamps);
    }
    const diff = unifiedDiff(lines, candidate, file, doc.finalNewline, doc.eol, doc.bom ? "﻿" : "");
    return withStampCounts({
      code: 0,
      stdout: diff || "(no changes)\n",
      stderr: `${report}\nplan: ${token}\nsnapshot: ${loaded.snapshot}\n`,
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", plan: token, report, warnings: batchWarnings, extra: { items: [...itemViews, ...unchangedViews] } },
    }, totalStamps);
  }
  // The plan binds the exact inputs; a mismatch means something changed after
  // review, so refuse with exit 4 (retryable), never write half a batch.
  if (token !== plan) {
    return retryPreview(context, `issuemd body --from-manifest: the ledger, manifest or a body changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (targets.length === 0) {
    return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [], ...unchangedExtra } }, totalStamps);
  }
  const result = commitEditPlan(context, file, { source: { loaded, ledger, errors, warnings: checked }, candidate }, false, {
    candidateParse: { content: candidateContent, parsed: candidateDoc },
    receipt: `body --from-manifest (${targets.length} bodies)`, writeWarnings: batchWarnings, archivedMarkers: { allowDrop: archivedAllowed },
  });
  if (result.code !== 0) return result;
  const tagged = result.meta ? { ...result, meta: { ...result.meta, report, extra: { items: [...itemViews, ...unchangedViews] } } } : result;
  return withStampCounts({ ...tagged, stderr: result.stderr + (report ? `${report}\n` : "") }, totalStamps);
}

export const REVIEW_FAMILY_LABEL = /^((?:复核|复测|复跑)记录（\d{4}-\d{2}-\d{2}）)(?: \d+)?$/u;

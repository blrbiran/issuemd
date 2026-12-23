/**
 * The `body` planners (round 73 Tasks 9a/9b), with the pure block helpers
 * they share (moved from commands/body.ts, so planners never import a command module):
 * - `--body-file` / `--append [--before LABEL]`: replace an open body, or append a round; a missing body is created.
 * - `--move-evidence LABEL`: move one block to its evidence anchor, and say whether W201 cleared.
 * - `--relabel OLD --to NEW` and `--drop-block`: rename one label line, or delete one labelled block (both `preview-required`).
 * - `--from-archive`: put archived evidence rounds back in place of their pointer blocks; the frames stay.
 * - `--to-archive [--all-open]`: move older review rounds (or named blocks) to evidence frames, leaving pointer blocks.
 * - `--from-manifest`: replace several open bodies in one reviewed batch. The executor opens the ledger with the
 *   manifest (`ApplyPolicy.open`), computes and compares the plan token (`manifestPlanTokenOf`), and previews
 *   without the gate, as before.
 */
import { bodyVocabulary, criteriaLabelName, isCanonicalCriteriaLabel, ledgerVocabulary } from "../../vocabulary.js";
import { err, type CliResult } from "../../cli-result.js";
import { labelKey, renameCopyHint, suggestLabel } from "../../cli-shared.js";
import { numberedCopiesHint, occurrenceOutOfRange } from "../../label-selection.js";
import { isPointerLabel, planEvidenceRestore, conservationProblem, planEvidenceMove, REVIEW_HEAD_WITHOUT_ORDER, type EvidencePlan, type EvidenceSelect } from "../../compaction.js";
import { bodyBlocksFor } from "../../document-index.js";
import { preservesProseRelabel } from "../../criteria-repair.js";
import { sectionName, inPlaceMarkers, type Diagnostic, parseLedger, bodyBlocks, archivePayloadSnapshot, archiveFramingSnapshot } from "../../ledger.js";
import {
  bodyInsertAt, bodyLabels, bodyVisibility, fencedLines, isCriteriaLabel, labelBlocksIn, criteriaBoundaryHints, criteriaCandidates, criteriaOccurrences,
  criteriaAliasRepair, criteriaOccurrencesFromLabelBlocks, criteriaTextFromOccurrences, historicalCriteriaLabel, insertBlock, insertLines, isProseCriteriaSupplement, isSentenceLikeLabel, labelName, padBlock, removeLines, relabelLine, trimBlank,
} from "../../ledger-edit.js";
import { findRow, spanText } from "../../ledger-read.js";
import { missingRow, perIdRow } from "../refusals.js";
import { LEDGER } from "../../cli-text.js";
import { criteriaReplacementPreview } from "../../ledger-edit.js";
import { criteriaCutNote, receiptIds } from "../../cli-format.js";
import { reconcileStamps, visibleStamp, type StampCounts, stampCountsLine } from "../../round-stamps.js";
import {
  criteriaAliasWriteHint, criteriaChangedJson, criteriaChangedLine, criteriaLoss, criteriaLossDiagnostic, criteriaLossLine, shownItems, stampWrittenRound,
  withBodyBudget, withStampCounts, normaliseBody, needsFullToken,
} from "../text.js";
import type { Planner } from "../types.js";
import { buildMoveEvidence, validateMoveEvidence } from "../../move-evidence.js";
import { planRefusingAppendix } from "../policy.js";
import { planBlockDrop } from "../../drop.js";
import { noChanges } from "../noop.js";
import { archiveNameOf } from "../../archive-file.js";
import { evidenceBatch, evidenceMoveIntent, orderLine, planAllOpenEvidence, planEvidenceCandidate, reviewedEvidenceMoveIntent, unorderedPair } from "../../evidence-workflow.js";
import { boundedEvidenceIntent, changedEvidenceIntent, compareCompactIntent, intentDateCurrent, moveConflictSummary, verifyCompactIntent, verifyEvidenceIntent, type DecodedCompactIntent, type DecodedEvidenceIntent } from "../../compact-intent.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import { validateEvidenceMove } from "../../body-advice.js";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { terminate } from "../../edit-plan.js";
import { joinDocument } from "../../io.js";
import { ARCHIVED_REMOVE, lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, type LostMarker } from "../../marker-guard.js";
import { compactPlanToken, parsePlanToken, planTokenFor } from "../../body-manifest.js";
import type { WriteSnapshot } from "../snapshot.js";
import { newestRoundChanges, type RemovedBlock } from "../newest-round.js";
import { stripSeqStamp } from "../../round-stamps.js";
import { appendBoundaryRefusal, appendedDuplicate, planTailAppend, prepareAppend } from "../append-edit.js";
import { capturePreviewArchive, readSetDigest } from "../../cli-preview.js";
import { isLocalReview } from "../../cli-token.js";
import { firstReferenceDefinitions, referenceDefinitions, referenceLabelsIn } from "../reference-definitions.js";
import type { TailAppendScope } from "../local-append-effect.js";

function bodyInsertLine(ledger: ReturnType<typeof parseLedger>, found: NonNullable<ReturnType<typeof findRow>>): number {
  const section = ledger.sections.find((candidate) => candidate.role === "body");
  return section ? bodyInsertAt(ledger, found.span, section.line_end) - 1 : ledger.lines.length;
}

function unclosedFenceBefore(warnings: readonly Diagnostic[], limit: number, appendix: string): string | undefined {
  const fence = warnings.find(({ code, line }) => code === "W270" && line <= limit);
  return fence ? `L${fence.line} (${fence.id ? `in the body of #${fence.id}` : `in ${appendix}`})` : undefined;
}

function visibleBlocks(body: string[]): { label: string; lines: string[] }[] {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  return labelBlocksIn(body, 1, body.length, fenced, visibility)
    .filter((block) => block.lines.some((line) => line.trim() !== ""))
    .map(({ label, lines }) => ({ label, lines }));
}

function formatLabelChoices(available: string[], more: string, detail?: Map<string, string>): string {
  if (available.length === 0) return "no labels";
  const shown = available.slice(0, 6);
  const lines = [`available (${available.length}):`, ...shown.map((label) => `  **${label}**${detail?.get(label) ?? ""}`)];
  if (available.length > shown.length) lines.push(`  … ${available.length - shown.length} more; all of them (the labels field): ${more}`);
  return lines.join("\n");
}

/** The end of a label miss: the near name, the same day's other reviews (a suggestion hides the list), then where to look. */
function labelMissTail(wanted: string, available: string[], idText: string): string {
  const suggestion = suggestLabel(wanted, available);
  const copies = suggestion ? numberedCopiesHint(wanted, available.map((label) => ({ label }))) : "";
  return `${suggestion}${copies}\n${labelMissChoices(suggestion, available, `issuemd show ${LEDGER} ${idText} --json`)}`;
}

function labelMissChoices(suggestion: string, available: string[], more: string, detail?: Map<string, string>): string {
  // The command ends the line and is never wrapped in quotes, so it pastes
  // back into a shell as is (the path is shell-quoted, as describeLock does).
  return suggestion ? `all ${available.length} labels (the labels field): ${more}` : formatLabelChoices(available, more, detail);
}

function occurrenceHint(count: number): string {
  return `pick one copy with --occurrence N (1–${count}), or `;
}

function blockContent(block: { label: string; lines: string[] }): string {
  const [first = "", ...rest] = block.lines;
  const inline = (block.label === PREAMBLE_BLOCK ? first : stripSeqStamp(first)).replace(/^\s{0,3}\*\*[^*]+\*\*[ \t]*[:：]?/u, "");
  return [inline, ...rest].join("\n").trim();
}

const PREAMBLE_BLOCK = "(preamble)";

function contentBlocks(block: string[]): TextBlock[] {
  const body = block.slice(1);
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const labelled = labelBlocksIn(body, 1, body.length, fenced, visibility);
  const firstLabel = labelled[0]?.line ?? body.length + 1;
  const preamble = body.slice(0, firstLabel - 1);
  const head = preamble.some((line) => line.trim() !== "") ? [{ label: PREAMBLE_BLOCK, lines: preamble }] : [];
  return [...head, ...visibleBlocks(block)];
}

function removedTextNotice(id: string, removed: { label: string; emptied?: true }[]): string {
  const extra = removed.filter((block) => block.emptied || block.label === PREAMBLE_BLOCK);
  return extra.length === 0 ? "" :
    `warning: #${id} loses text in ${extra.map((block) => block.label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${block.label}** (emptied)`).join(", ")}\n`;
}

type TextBlock = { label: string; lines: string[] };

type BlockPair = { before: TextBlock; after: TextBlock; occurrence?: number };

type BlockComparison = { pairs: BlockPair[]; removed: (TextBlock & { occurrence?: number })[]; added: TextBlock[] };

const nonEmptyLines = (block: TextBlock) => block.lines.filter((line) => line.trim() !== "").length;

const trimmedBytes = (block: TextBlock) => Buffer.byteLength(trimBlank(block.lines).join("\n"), "utf8");

function compareBlocks(before: TextBlock[], after: TextBlock[]): BlockComparison {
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

function blockReport(id: string, line: number, beforeBody: string[], afterBody: string[], { criteriaWiped = false } = {}) {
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
    if (!wipedBlock(before) && blockContent(before) !== "" && blockContent(after) === "") lost.push({ ...size(before), emptied: true });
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
  const wipedCriteria = removed.filter(wipedBlock).map(size);
  for (const { before, after, occurrence } of comparison.pairs) {
    if (wipedBlock(before) && blockContent(after) === "") {
      wipedCriteria.push(size(before));
      continue;
    }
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
  return { delta, changes, added: added.map((block) => block.label), renamed, lost, warnings, shrinkNotice, wipedCriteria };
}

function duplicateLabelNotice(id: string, body: string[], offset: number): string {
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

function pointerBlockRefusal(ledger: ReturnType<typeof parseLedger>, idText: string, label: string, flag: string, occurrence?: number): CliResult | undefined {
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
    `put the archived rounds back with 'issuemd body ${LEDGER} ${idText} --from-archive', then edit them\n`, 2);
}

function labelListingDetail(labels: { label: string; line: number }[], blockLine: number, available: string[]): Map<string, string> {
  const detail = new Map<string, string>();
  for (const name of available) {
    const at = labels.filter(({ label }) => label === name).map(({ line }) => `L${blockLine + line - 1}`);
    detail.set(name, ` (${at.join(", ")})${isCriteriaLabel(name) ? " (criteria)" : ""}` +
      (at.length > 1 ? ` — ×${at.length}, add --occurrence N` : ""));
  }
  return detail;
}

/**
 * The row a `body --body-file`/`--append`/`--move-evidence` write edits, or
 * the refusal: missing, sharing a row, or closed.
 */
function writableIssue(snap: WriteSnapshot, ledger: ReturnType<typeof parseLedger>, idText: string): NonNullable<ReturnType<typeof findRow>> | CliResult {
  const found = perIdRow("body", ledger, idText);
  if ("code" in found) return found;
  if (found.table === "closed") {
    return err(`issuemd body: #${idText} is closed; a closed issue has no body. ` +
      `To record a review or retest, append a note without reopening: issuemd close ${LEDGER} ${idText} --note TEXT (or --note-file PATH|-). ` +
      `To edit the body itself: issuemd reopen ${LEDGER} ${idText}, edit, then close again; the default close backs the body up to ${snap.archiveNameHint()} ` +
      `(reopen restores it; --keep-body only if you want it inline in ${sectionName(ledger, "appendix")})\n`, 2);
  }
  return found;
}

type ReplaceInput = {
  idText: string;
  append: boolean;
  /** `--before`, as given (append only). */
  before: string | undefined;
  occurrence: number | undefined;
  /** The body file's lines, normalised, before trimming blank lines. */
  lines: string[];
  firstInputLine: number;
  dropCriteria: boolean;
  allowArchivedDrop: boolean;
};

export const planBodyReplace: Planner<ReplaceInput> = (snap, { idText, append, before, occurrence, lines: read, firstInputLine, dropCriteria, allowArchivedDrop }) => {
  const { loaded, ledger, warnings } = snap.source;
  const today = () => { const { given, today } = snap.dates(); return given ?? today; };
  let originalIncoming = read;
  let incoming = trimBlank(read);
  const found = writableIssue(snap, ledger, idText);
  if ("code" in found) return found;
  const block = bodyBlocksFor(ledger, idText)[0];
  // A hand-written unclosed fence at or before the write hides every heading
  // after it: the body "ends" at EOF, so text lands after `## 附录`, and a
  // hidden `### Issue N:` gets a second one (dogfood #228). Refuse like close.
  const openFence = unclosedFenceBefore(warnings, block ? block.end : bodyInsertLine(ledger, found), sectionName(ledger, "appendix"));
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
  let roundStamp: ReturnType<typeof stampWrittenRound> | undefined;
  let appendLocation: string | undefined;
  let localAppend: TailAppendScope | undefined;
  let stampCounts: StampCounts | undefined;
  let relabeled: { from: string; to: string } | undefined;
  if (incoming.length === 0) return { change: { candidate: lines }, gate: {} };
  if (block) {
    if (append) {
      const currentBody = lines.slice(block.line - 1, block.end);
      const prepared = prepareAppend(currentBody, incoming, idText, today, firstInputLine, ledgerVocabulary(lines));
      if ("code" in prepared) return prepared;
      const { addition } = prepared;
      relabeled = prepared.relabeled;
      if (before != null) {
        const wanted = labelName(before.trim().replace(/^\*+|\*+$/g, "").trim());
        const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
        const anchor = ({ label, line }: { label: string; line: number }) =>
          !isSentenceLikeLabel(label) || !!visibleStamp(currentBody[line - 1] ?? "");
        const matches = labels.filter(({ label }) => label === wanted);
        const at = (line: number) => `L${block.line + line - 1}`;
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
          const choices = labelMissChoices(suggestion, available, `issuemd show ${LEDGER} ${idText} --json`, detail);
          const hint = "--before LABEL inserts the new text just before that label" +
            (near && isSentenceLikeLabel(near) ? detail.get(near) : "");
          return err(`issuemd body: no visible label **${wanted}** in #${idText}${suggestion}${suggestion ? numberedCopiesHint(wanted, labels, at) : ""}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
        }
        if (occurrence != null && occurrence > matches.length) {
          return err(`issuemd body: ${occurrenceOutOfRange(wanted, idText, occurrence, matches, labels, at)}\n`, 2);
        }
        if (matches.length > 1 && occurrence == null) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => at(line)).join(", ")}); ${occurrenceHint(matches.length)}${renameCopyHint(idText, wanted)}\n`, 2);
        }
        const chosen = matches[(occurrence ?? 1) - 1]!;
        // Round 39 #155 (§12 item 1): an unstamped sentence bold is content,
        // not a label, in the read views; inserting before it would split a
        // block mid-prose. A stamped one is a review head and still anchors.
        if (!anchor(chosen)) {
          return err(`issuemd body: '${wanted}' is a sentence, not a label; --before needs a label\n` +
            `labels of #${idText} (the labels field): issuemd show ${LEDGER} ${idText} --json\n`, 2);
        }
        const target = block.line - 1 + chosen.line;
        if (snap.dryRun) appendLocation = `append in #${idText} (heading L${block.line}) before **${wanted}** at L${target}\n`;
        const padded = padBlock(addition, lines[target - 2], lines[target - 1]);
        const candidate = insertLines(lines, target, padded);
        const candidateLedger = parseLedger(candidate.join("\n"));
        const candidateBlock = bodyBlocksFor(candidateLedger, idText)[0];
        if (!candidateBlock) return err("issuemd body: could not locate the body after inserting\n", 3);
        const candidateBody = candidate.slice(candidateBlock.line - 1, candidateBlock.end);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1, {
          at: target - candidateBlock.line + 1, padded, inputLine: prepared.inputLine,
        });
        if (duplicate) return duplicate;
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the inserted text as its own round.
        const stamped = stampWrittenRound(candidate, { from: candidateBlock.line - 1, to: candidateBlock.end },
          { from: target - 1, to: target - 1 + candidate.length - lines.length }, () => snap.archive().nextStampSeq(ledger, idText), today);
        const stampedBody = stamped.lines.slice(candidateBlock.line - 1, candidateBlock.end);
        const boundaryRefusal = appendBoundaryRefusal(currentBody, stampedBody, target - candidateBlock.line, padded.length, idText);
        if (boundaryRefusal) return boundaryRefusal;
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
        roundStamp = stamped;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      } else {
        const edit = planTailAppend(lines, block, idText, prepared, () => snap.archive().nextStampSeq(ledger, idText), today);
        if ("code" in edit) return edit;
        if (snap.dryRun) appendLocation = `append in #${idText} (heading L${block.line}) at the end of its body, after L${edit.at}\n`;
        roundStamp = edit.stamp;
        if (edit.stamp.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: edit.stamp.stripped };
        lines = insertLines(lines, edit.at + 1, edit.added);
        if ((snap.dryRun || isLocalReview(snap.context.gate)) && !edit.stamp.note && !edit.stamp.protectedHead &&
            !incoming.some((line) => /[<>]/u.test(line))) {
          localAppend = { id: idText, at: edit.at, lines: edit.added };
        }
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
        const counts = stampCounts;
        return { change: { candidate: lines }, gate: {}, finish: (result) => withStampCounts(result, counts) };
      }
      // A whole-body rewrite is the only way to edit prose, and it can drop
      // criteria without any structural error: W261 is advisory and does not
      // say whether the criteria were deleted or never written (dogfood #182).
      // Refuse a loss unless the caller opts in with --drop-criteria.
      const original = lines.slice(block.line - 1, block.end);
      const loss = criteriaLoss(original, [`### Issue ${idText}: x`, "", ...incoming]);
      const originalCriteria = () => criteriaLabelName(criteriaOccurrences(original), bodyVocabulary(ledger.statuses).criteria);
      const { before, after, lost } = loss;
      // Deleting every criterion turns "closed by criteria" into "never had
      // any": W261 is advisory and cannot tell the two apart (dogfood #182),
      // so the full wipe is a hard refusal. A partial loss is named on stderr
      // and written, as the issue asks; --drop-criteria is the explicit opt-in
      // for the wipe.
      // Only a real loss is refused: a fixture body that never had a criteria
      // block is not "all criteria deleted". A body with an empty label line
      // (`**验收判据**：` with nothing) counts as having none.
      if (lost.length > 0 && before.length > 0 && after.length === 0 && !dropCriteria) {
        return err(
          `issuemd body: would remove all ${before.length} criteria items for #${idText}: ${shownItems(lost)}. ` +
            `To keep them, include the original **${originalCriteria()}** block in the new body (issuemd show ${LEDGER} ${idText} --body-only prints it), ` +
            `or preview editing only the criteria with ${criteriaReplacementPreview(snap.file, idText)}; to delete them on purpose, pass --drop-criteria\n`,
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
      // Keep an empty current-criteria block so a later criteria edit has a
      // place to write. An explicitly supplied empty block keeps its position.
      if (wiped && dropCriteria && !criteriaOccurrences([heading, "", ...incoming]).some(({ kind }) => kind === "canonical")) {
        incoming = [...incoming, "", `**${originalCriteria()}**`];
      }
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
    const section = ledger.sections.find((candidate) => candidate.role === "body");
    if (!section) return err(`issuemd body: the ${sectionName(ledger, "body")} section is missing\n`, 3);
    const at = bodyInsertAt(ledger, found.span, section.line_end);
    // A new body has no stamps to keep: any stamp in it is foreign (§8 R7).
    if (!append) {
      const reconciled = reconcileStamps([], originalIncoming);
      originalIncoming = reconciled.lines;
      incoming = trimBlank(originalIncoming);
      stampCounts = reconciled;
    }
    lines = insertBlock(lines, at, [`### Issue ${idText}: ${found.row.summary}`, "", ...originalIncoming]);
    if (append) {
      // An append that creates the body writes a round like any append
      // (round 38 §8 R5/R6): copied stamps go, then the tool stamps it.
      const created = bodyBlocks(parseLedger(lines.join("\n"))).find((entry) => spanText(entry.id) === idText);
      if (!created) return err("issuemd body: could not locate the body after inserting\n", 3);
      if (snap.dryRun) appendLocation = `append in #${idText} by creating its body at L${created.line}\n`;
      const stamped = stampWrittenRound(lines, { from: created.line - 1, to: created.end },
        { from: created.line + 1, to: created.end }, () => snap.archive().nextStampSeq(ledger, idText), today);
      roundStamp = stamped;
      if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
      lines = stamped.lines;
    }
  }
  const bytes = Buffer.byteLength(incoming.join("\n"));
  const receipt = append ? `#${idText} body appended, ${bytes} bytes` : `#${idText} body replaced, ${bytes} bytes`;
  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const written = lines;
  return {
    change: { candidate: written },
    ...(localAppend ? { localAppend } : {}),
    ...(!append ? { requiresFullToken: needsFullToken("issuemd body", "replacement") } : {}),
    gate: {
      receipt,
      report: appendLocation,
      previewReceipt: `${append ? "append" : "replace with"} ${bytes} bytes ${append ? "to" : "for"} #${idText}`,
      writeWarnings: bodyWarnings,
      archivedMarkers: { allowDrop: allowArchivedDrop, warn: "--allow-archived-drop" },
      observeCheck(report, candidate) {
        if (report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
      },
    },
    finish(result) {
      if (result.code !== 0) return result;
      const aliasHint = criteriaAliasWriteHint(snap.file, written, idText, snap.dryRun);
      const roundNote = roundStamp?.note ? `note: #${idText} round not stamped: ${roundStamp.note}; its order falls back to the label\n` : "";
      const stop = roundStamp?.protectedHead;
      const stopNote = !stop ? "" : `note: #${idText} ${snap.dryRun ? "candidate " : ""}L${stop.line} **${stop.label}** is a protected stop label; no round stamp added. ` +
        `Put evidence that should be eligible for archiving under a separate **${ledgerVocabulary(ledger.lines).review}** heading.\n`;
      // A preview says what the write would say (round 40 §8, #262).
      const continuation = criteriaCutNote((result.meta?.warnings ?? []).filter(({ code }) => code === "W281"), new Set([idText]));
      const relabelNote = relabeled ? `note: renamed **${relabeled.from}** to **${relabeled.to}** (already used in #${idText})\n` : "";
      const notes = `${relabelNote}${aliasHint}${continuation}${blockDelta}${changedNotice}${dropReceipt ? `${dropReceipt}\n` : ""}${duplicateNotice}${roundNote}${stopNote}`;
      const extra = {
        ...(blockChange ? { blocks: blockChange } : {}),
        ...(criteriaChanged.length > 0 ? { criteriaChanged } : {}),
        ...(relabeled ? { relabeled } : {}),
      };
      const tagged = result.meta
        ? { ...result, meta: { ...result.meta, id: idText, ...(Object.keys(extra).length > 0 ? { extra } : {}) } }
        : result;
      const withNotes = notes ? { ...tagged, stderr: tagged.stderr + notes } : tagged;
      return withStampCounts(withBodyBudget(withNotes, loaded, idText, budgetCandidate, (candidate, load) => snap.archive().bodyAdvice(idText, candidate, load)), stampCounts);
    },
  };
};

type MoveEvidenceInput = {
  idText: string;
  /** `--move-evidence`, as a label name. */
  requested: string;
  occurrence: number | undefined;
};

export const planBodyMoveEvidence: Planner<MoveEvidenceInput> = (snap, { idText, requested, occurrence }) => {
  const { ledger, warnings } = snap.source;
  const found = writableIssue(snap, ledger, idText);
  if ("code" in found) return found;
  const pointer = pointerBlockRefusal(ledger, idText, requested, "--move-evidence", occurrence);
  if (pointer) return pointer;
  // An ambiguous appendix is the gate's refusal, exit 3 (round 14, #435).
  const built = planRefusingAppendix("body --move-evidence", () => buildMoveEvidence(ledger, idText, requested, occurrence));
  if ("stderr" in built) return built;
  if ("error" in built) {
    const owned = bodyBlocksFor(ledger, idText)[0];
    const available = owned ? [...new Set(visibleBlocks(trimBlank(ledger.lines.slice(owned.line, owned.end))).map((block) => block.label))] : [];
    const miss = built.error.startsWith("no visible ") && available.length > 0
      ? labelMissTail(requested, available, idText)
      : "";
    return err(`issuemd body --move-evidence: ${built.error}${miss}\n`, built.code);
  }
  const hadW201 = warnings.some(({ code, id }) => code === "W201" && id === idText);
  let remaining: Diagnostic | undefined;
  return {
    change: { candidate: built.move.lines },
    gate: {
      receipt: `#${idText} evidence moved to ${built.move.anchor}`,
      previewReceipt: `#${idText} move evidence to ${built.move.anchor}`,
      observeCheck(report) { remaining = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
      validateCandidate(candidate) {
        const refusal = validateMoveEvidence(ledger, candidate, built.move);
        return refusal ? err(`issuemd body --move-evidence: ${refusal}; nothing written\n`, 3) : undefined;
      },
    },
    finish(result) {
      if (result.code !== 0) return result;
      // Only report W201 when the issue had it: "cleared" on a body that was
      // never over the limit reads as a fix that did not happen (dogfood #194).
      const state = remaining ? `W201 remains active for #${idText}: ${remaining.message}\n` : hadW201 ? `W201 cleared for #${idText}\n` : "";
      return { ...result, stderr: `${result.stderr}${state}` };
    },
  };
};

export type RelabelInput = {
  idText: string;
  /** OLD, as a label name. */
  wanted: string;
  /** NEW, validated: one line, no `**`, no trailing colon. */
  next: string;
  occurrence: number | undefined;
};

export const planBodyRelabel: Planner<RelabelInput> = (snap, { idText, wanted, next, occurrence }) => {
  const { loaded, ledger } = snap.source;
  const found = perIdRow("body", ledger, idText);
  if ("code" in found) return found;
  if (found.table === "closed") {
    return err(`issuemd body --relabel: #${idText} is closed; a closed issue has no body. Reopen it first: issuemd reopen ${LEDGER} ${idText}\n`, 2);
  }
  const block = bodyBlocksFor(ledger, idText)[0];
  if (!block) return err(`issuemd body --relabel: #${idText} has no body block\n`, 2);
  const pointer = pointerBlockRefusal(ledger, idText, wanted, "--relabel", occurrence);
  if (pointer) return pointer;
  const lines = loaded.lines;
  const currentBody = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
  const matches = labels.filter(({ label }) => label === wanted);
  const at = (line: number) => `L${block.line + line - 1}`;
  if (matches.length === 0) {
    const available = [...new Set(labels.map(({ label }) => label))];
    const suggestion = suggestLabel(wanted, available);
    const choices = labelMissChoices(suggestion, available, `issuemd show ${LEDGER} ${idText} --json`, labelListingDetail(labels, block.line, available));
    const hint = "--relabel OLD renames one existing label line";
    return err(`issuemd body --relabel: no visible label **${wanted}** in #${idText}${suggestion}${suggestion ? numberedCopiesHint(wanted, labels, at) : ""}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
  }
  if (occurrence != null && occurrence > matches.length) {
    return err(`issuemd body --relabel: ${occurrenceOutOfRange(wanted, idText, occurrence, matches, labels, at)}\n`, 2);
  }
  if (matches.length > 1 && occurrence == null) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => at(line)).join(", ")}); ${occurrenceHint(matches.length).replace(/, or $/, "")}\n`, 2);
  }
  if (next === wanted) return err(`issuemd body --relabel: **${wanted}** is already named that; nothing to rename\n`, 2);
  const clash = labels.find(({ label }) => label === next);
  if (clash) {
    return err(`issuemd body --relabel: **${next}** is already a label of #${idText} (${at(clash.line)}); pick a name that is not in use\n`, 2);
  }
  const chosen = matches[(occurrence ?? 1) - 1]!;
  const demotion = isCriteriaLabel(wanted) && !isCriteriaLabel(next);
  const originalBlocks = demotion ? labelBlocksIn(currentBody) : undefined;
  const sources = originalBlocks && criteriaOccurrencesFromLabelBlocks(originalBlocks);
  const supplement = sources?.find(({ line }) => line === chosen.line);
  const safeDemotion = demotion && supplement && isProseCriteriaSupplement(supplement) &&
    !isPointerLabel(next) && !historicalCriteriaLabel(next) && !!criteriaTextFromOccurrences(sources!);
  if (isCriteriaLabel(wanted) !== isCriteriaLabel(next) && !safeDemotion) {
    return err(`issuemd body --relabel: **${wanted}** → **${next}** would ${isCriteriaLabel(wanted) ? "turn criteria into plain text" : "make plain text criteria"}; ` +
      `changing which block is the criteria goes through issuemd body ${LEDGER} ${idText} --body-file PATH (review it there)\n`, 2);
  }
  const repair = isCanonicalCriteriaLabel(next) ? criteriaAliasRepair(currentBody, block.line - 1) : undefined;
  if (repair?.reason === "multiple nearby criteria labels need review") {
    const locations = repair.candidates.map(({ line, label }) => `L${line} **${label}**`).join(", ");
    return err(`issuemd body --relabel: competing criteria at ${locations}; review the current criteria first; nothing written\n`, 2);
  }
  const index = block.line - 1 + chosen.line - 1;
  const changed = relabelLine(lines[index]!, wanted, next);
  if (changed === undefined) {
    return err(`issuemd body --relabel: ${at(chosen.line)} is not a line this verb can rename; use issuemd body ${LEDGER} ${idText} --body-file PATH\n`, 3);
  }
  // The renamed line must read back as exactly this one label with the new name.
  const after = currentBody.slice();
  after[chosen.line - 1] = changed;
  const expected = labels.map(({ label, line }) => (line === chosen.line ? { label: next, line } : { label, line }));
  if (JSON.stringify([...bodyLabels(after, 1, after.length)]) !== JSON.stringify(expected)) {
    return err(`issuemd body --relabel: **${next}** would not read back as a label on ${at(chosen.line)}; nothing written\n`, 2);
  }
  if (safeDemotion && originalBlocks && !preservesProseRelabel(currentBody, after, originalBlocks, chosen.line, next)) {
    return err(`issuemd body --relabel: the change would alter a criteria or body boundary at ${at(chosen.line)}; nothing written\n`, 2);
  }
  return {
    change: { edits: [{ line: index + 1, text: changed }] },
    ...(safeDemotion ? { requiresFullToken: needsFullToken("issuemd body --relabel", "criteria demotion") } : {}),
    gate: { ...(safeDemotion ? { preserveTrailingBlanks: true } : {}), receipt: `#${idText} ${at(chosen.line)} relabeled **${wanted}** → **${next}**`, previewReceipt: `#${idText} ${at(chosen.line)} relabel **${wanted}** → **${next}**` },
  };
};

type DropBlockInput = {
  idText: string;
  /** `--drop-block`, as given. */
  block: string;
  /** `--occurrence`, already validated. */
  occurrence: number | undefined;
};

export const planBodyDropBlock: Planner<DropBlockInput> = (snap, { idText, block, occurrence }) => {
  const { ledger } = snap.source;
  const found = perIdRow("body", ledger, idText);
  if ("code" in found) return found;
  if (found.table === "closed") return err(`issuemd body: #${idText} is closed; a closed issue has no body\n`, 2);
  const label = labelName(block.trim().replace(/^\*+|\*+$/g, "").trim());
  const pointer = pointerBlockRefusal(ledger, idText, label, "--drop-block", occurrence);
  if (pointer) return pointer;
  const plan = planBlockDrop(ledger, idText, block, occurrence, snap.archive().reservations().archive);
  if ("error" in plan) {
    const miss = plan.candidates?.length ? labelMissTail(label, plan.candidates, idText) : "";
    return err(`issuemd body --drop-block: ${plan.error}; nothing written${miss}\n`, plan.code);
  }
  const kept = plan.removed.filter((line) => line.trim() !== "");
  const bytes = Buffer.byteLength(kept.join("\n"), "utf8");
  return {
    change: { candidate: plan.lines },
    gate: { receipt: `dropped **${label}** (${kept.length} lines, ${bytes} bytes) from #${idText}`, previewReceipt: `drop **${label}** (${kept.length} lines, ${bytes} bytes) from #${idText}` },
    finish: (result) => result.meta ? { ...result, meta: {
      ...result.meta, id: idText,
      extra: { blocks: { removed: [{ label, lines: kept.length, bytes }] } },
    } } : result,
  };
};

export type FromArchiveInput = { idText: string };

export const planBodyFromArchive: Planner<FromArchiveInput> = (snap, { idText }) => {
  const verb = "issuemd body --from-archive";
  const { dryRun } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingRow("body", ledger, idText);
  if (found.table === "closed") {
    return err(`${verb}: #${idText} is closed; its body, pointer blocks included, is in its body frame. ` +
      `Reopen it first (issuemd reopen ${LEDGER} ${idText}), then run --from-archive\n`, 2);
  }
  const pointers = inPlaceMarkers(ledger).filter((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody);
  if (pointers.length === 0) return { done: noChanges({ preview: dryRun, diff: false, snapshotNote: true }, snap.context, loaded) };
  const read = snap.archive().readOrProblem();
  if (!read.parsed || read.problem) {
    return err(`${verb}: #${idText} has ${pointers.length} evidence pointer block(s) but ${read.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planEvidenceRestore(ledger, idText, read.parsed.frames);
  if ("error" in restored) return err(`${restored.error}; nothing restored\n`, restored.code);
  return {
    change: { candidate: restored.lines },
    gate: {
      report: `#${idText} restore ${pointers.length} evidence pointer block(s) from ${read.name} (the frames stay there)\n`,
      receipt: `#${idText} evidence restored from ${read.name}`,
      previewReceipt: `#${idText} restore evidence from ${read.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      archivedMarkers: { allowDrop: (marker) => marker.kind === "evidence" && marker.id === idText },
    },
  };
};

export type ToArchiveInput = {
  /** Undefined for `--all-open`. */
  idText: string | undefined;
  select: EvidenceSelect;
  json: boolean;
  given?: string;
  intent?: DecodedCompactIntent;
  review?: DecodedEvidenceIntent;
};

function reviewHeadsNote(plans: EvidencePlan[]): string {
  return plans.flatMap((plan) => {
    const labels = plan.skipped.filter(({ reason }) => reason === REVIEW_HEAD_WITHOUT_ORDER).map(({ label }) => label);
    const count = labels.length;
    if (count === 0) return [];
    const repeated = new Set(labels).size < count ? " (add --occurrence N for a label that appears more than once)" : "";
    const heads = count === 1 ? "1 review head carries" : `${count} review heads carry`;
    return [`#${plan.id} note: ${heads} no stamp, date or round number, so --keep-latest cannot rank ${count === 1 ? "it" : "them"} and ` +
      `${count === 1 ? "it stays" : "they stay"} in place; move one by name: issuemd body ${LEDGER} ${plan.id} --to-archive --block LABEL${repeated}\n`];
  }).join("");
}

export const planBodyToArchive: Planner<ToArchiveInput> = (snap, { idText, select, json, given, intent, review }) => {
  const verb = "issuemd body --to-archive";
  const { context, dryRun: dry } = snap;
  const { loaded, ledger } = snap.source;
  const { today, given: priorDate } = snap.dates();
  const date = review?.date ?? intent?.date ?? priorDate ?? today;
  const mode = "body-evidence" as const;
  const stale = `${verb}: file, selection or archive changed since the preview; re-run --dry-run\n`;
  const binding = { mode, ledger: snap.openedIdentityKey(), options: { mode, proof: 1, id: idText ?? null,
    select: "keepLatest" in select ? { keepLatest: select.keepLatest, keep: [...new Set(select.keep)].sort() } : select } };
  const legacy = () => ({ ...binding, options: { ...binding.options, archive: readSetDigest(context) } });
  const compare = (items: DecodedCompactIntent["items"]) => {
    const changed = review ? changedEvidenceIntent(review, items) : intent ? compareCompactIntent(intent.items, items) : undefined;
    if (changed && (review || changed.length)) {
      const detail = changed.length ? ` (${moveConflictSummary(changed)})` : "";
      return snap.retryPreview(`${verb}: the reviewed move changed${detail}; re-run --dry-run\n`, "plan-changed", changed.length ? { changed } : {});
    }
  };
  if (review ? !intentDateCurrent(review.date, today) || !verifyEvidenceIntent(review, binding)
    : given != null && (intent ? !verifyCompactIntent(intent, legacy()) : given !== compactPlanToken(loaded.snapshot, legacy().options, binding.ledger, date))) {
    return snap.retryPreview(stale, "plan-changed");
  }
  const canWrite = snap.archive().writesSupported();
  if (review && !canWrite) return err("issuemd body: archive file writes are not supported on this platform; nothing written\n", 2);
  const selected = canWrite && (dry || review) ? snap.archive().reviewedSelection(ledger) : undefined;
  if (selected && "code" in selected) return selected;
  if (dry && selected) capturePreviewArchive(context, selected.prepared.path, selected.prepared.sha);
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  if (idText !== undefined) {
    const found = findRow(ledger, idText);
    if (!found) return compare([]) ?? missingRow("body", ledger, idText);
    if (found.table === "closed") {
      return compare([]) ?? err(`${verb}: #${idText} is closed; old rounds move out of open bodies only (a closed body is already in ${snap.archiveNameHint()} or ${sectionName(snap.source.ledger, "appendix")})\n`, 2);
    }
    const planned = planEvidenceMove(ledger, idText, select);
    if ("error" in planned) return err(`${planned.error}\n`, planned.code);
    if (planned.unordered) {
      const refused = err(`${verb}: #${idText}: order: ${orderLine(planned)} — ${unorderedPair(planned)}; ` +
        `--keep-latest cannot pick the newest. Name the blocks to move instead: issuemd body ${LEDGER} ${idText} --to-archive --block LABEL (repeatable)\n`, 3);
      return { ...refused, meta: { id: idText, dryRun: dry, snapshot: loaded.snapshot, warnings: [], order: planned.order!, orderReason: planned.orderReason! } };
    }
    if (planned.roundSplit) {
      const { key, groups } = planned.roundSplit;
      return err(`${verb}: #${idText}: ${key} spans ${groups} non-adjacent appends and --keep-latest would move only part of it; ` +
        `keep them together (a larger --keep-latest N) or name the blocks to move with --block LABEL\n`, 3);
    }
    plans.push(planned);
  } else {
    const { keepLatest, keep } = select as { keepLatest: number; keep: string[] };
    const all = planAllOpenEvidence(ledger, keepLatest, keep, [], () => selected?.frames ?? snap.archive().reservations().archive?.frames ?? []);
    if ("error" in all) return err(`${all.error}; nothing written\n`, all.code);
    // Loops, not `push(...x)`: one entry per open issue can exceed a call's argument limit.
    for (const plan of all.plans) plans.push(plan);
    for (const note of all.notes) notes.push(note);
  }

  const snapshot = selected ?? snap.archive().reuseSnapshot(ledger);
  const evidence = planEvidenceCandidate(ledger, loaded.lines, plans, notes, date, snapshot);
  if ("error" in evidence) return (intent && compare([])) || err(`${verb}: ${evidence.error}; nothing written\n`, evidence.code);
  const { frames, report, candidate, restored, items } = evidence;
  const moved = selected ? reviewedEvidenceMoveIntent(ledger, plans, evidence, selected)
    : intent ? evidenceMoveIntent(ledger, plans, evidence, snapshot) : [];
  if ("error" in moved) return review ? snap.retryPreview(`${verb}: ${moved.error}; re-run --dry-run\n`, "plan-changed") : err(`${verb}: ${moved.error}; nothing written\n`, 3);
  const initial = compare(moved);
  if (initial) return initial;
  const batch = idText === undefined ? evidenceBatch(items) : undefined;
  const batchLine = batch?.line;
  const extra = { items, ...(batch ? { batch: batch.totals } : {}) };
  if (frames.length === 0) {
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: (report ?? "") + reviewHeadsNote(plans), snapshotNote: true, report }, snap.context, loaded);
    return { done: { ...none, meta: { ...none.meta!, extra, batchLine } } };
  }

  const reservations = validateEvidenceMove(loaded, ledger, evidence, () => selected
    ? { facts: archiveReservationFactsOf(selected.frames, selected.loadTransient, ledger.statuses.classOf), warning: "" }
    : snap.archive().moveReservations());
  if ("code" in reservations) return reservations;

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const ids = receiptIds(plans.filter((plan) => plan.runs.length > 0).map((plan) => `#${plan.id}`), json);
  const plan = given ?? (dry ? boundedEvidenceIntent(date, { snapshot: loaded.snapshot, items: moved }, binding) : undefined);
  const replan = intent || review;
  return {
    change: { candidate },
    frames,
    ...(plan ? { token: { value: plan, stale } } : {}),
    ...(replan ? { replan: { attempts: 3 } } : {}),
    gate: {
      ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
      archiveMoveReview: dry ? { exactGate: snap.applyToken() } : {},
      ...(replan ? { allowPrePublishReplan: true } : {}),
      report: (report ?? "") + reservations.warning,
      receipt: `${ids}: ${frames.length} evidence run(s) moved to ${archiveName}`,
      previewReceipt: `${ids}: move ${frames.length} evidence run(s) to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd body: ${reason}; nothing written\n` }),
      beforeLock: (finalLines) => {
        const problem = conservationProblem(loaded.lines, finalLines, restored);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      archiveSummary: true,
      previewPointerLines: json,
    },
    archiveReceipt: { extra, batchLine },
  };
};

type FromManifestInput = { manifest: string };

/**
 * The plan token (round 39): the ledger's identity and bytes, the manifest's
 * and every item's path, parent and bytes, the candidate, dated by the given
 * v2 token or today; a given v1 token is compared as v1.
 */
export function manifestPlanTokenOf(snap: WriteSnapshot, manifest: string, given: string | undefined, candidate: readonly string[], append = false): string {
  const captured = snap.input(manifest, { manifest: true });
  const { doc, lines } = snap.source.loaded;
  const { today, given: givenDate } = snap.dates();
  return planTokenFor({
    version: 1,
    ledger: { ...snap.identityKey(), hash: createHash("sha256").update(captured.ledger.bytes).digest("hex") },
    manifest: { path: captured.manifestPath, parent: captured.manifestParentIdentity, hash: createHash("sha256").update(captured.manifestBytes).digest("hex") },
    items: captured.items.map((item) => ({ id: item.id, path: item.path, parent: item.parentIdentity, hash: createHash("sha256").update(item.bytes).digest("hex") })),
    candidate: createHash("sha256").update(joinDocument(terminate([...candidate], doc, lines), doc), "utf8").digest("hex"),
    options: append ? { apply: true, mode: "append", reads: readSetDigest(snap.context) } : { apply: true },
  }, givenDate ?? today, given != null ? parsePlanToken(given) : undefined);
}

export const planBodyFromManifest: Planner<FromManifestInput> = (snap, { manifest }) => {
  const { dryRun: dry } = snap;
  const captured = snap.input(manifest, { manifest: true });
  const { loaded, ledger, warnings: checked } = snap.source;
  const { doc, lines } = loaded;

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
    const openFence = unclosedFenceBefore(checked, owned[0]!.end, sectionName(ledger, "appendix"));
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
  const lostBlocksById = new Map<string, Set<string>>();
  const itemViews: { id: string; blocks: Record<string, unknown>; [key: string]: unknown }[] = [];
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
    if (removed.length > 0) lostBlocksById.set(target.id, new Set(removed.map(({ label }) => label)));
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
    const refusal = markerLossRefusal(unexcused, undefined, ledger);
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
  // Compare definitions from retained text as well as from the other new
  // bodies. Markdown resolves the first visible definition, not the last.
  const refs = firstReferenceDefinitions(oldRemainder);
  for (const target of targets) {
    for (const { name, target: url } of referenceDefinitions(target.incoming)) {
      const previous = refs.get(name);
      if (previous != null && previous !== url) {
        return err(`issuemd body --from-manifest: #${target.id} retargets link reference [${name}] (already ${previous}); nothing written\n`, 3);
      }
      refs.set(name, url);
    }
  }
  const oldReferences = firstReferenceDefinitions(lines);
  if (oldReferences.size > 0) {
    const afterReferences = firstReferenceDefinitions(candidate);
    for (const label of referenceLabelsIn(oldRemainder)) {
      const previous = oldReferences.get(label);
      if (previous !== undefined && afterReferences.get(label) !== previous) {
        return err(`issuemd body --from-manifest: change would retarget or remove link reference [${label}] used outside the selected bodies; nothing written\n`, 3);
      }
    }
  }
  // Proof 3: no archive (visible, hidden or malformed) changes its framing or payload.
  if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidateDoc) ||
      archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(candidateDoc)) {
    return err("issuemd body --from-manifest: the batch would change a kept-body archive; nothing written\n", 3);
  }

  for (const item of itemViews) {
    const lost = lostBlocksById.get(item.id);
    const { replacedNewest, removedNewest } = newestRoundChanges(ledger, candidateDoc, item.id, lost
      ? (before, after): RemovedBlock[] => blockReport(item.id, 0, ["", ...before], ["", ...after]).lost.filter(({ label }) => lost.has(label))
      : undefined);
    if (replacedNewest.length > 0) item.blocks.replacedNewest = replacedNewest;
    if (removedNewest.length > 0) item.blocks.removedNewest = removedNewest;
    for (const { label, lines, bytes, emptied } of removedNewest) {
      blockReports.push(`#${item.id} ${emptied ? "emptied" : "removed"} block from newest review round **${label}** (${lines} lines, ${bytes} bytes)`);
    }
    for (const { label, lines, bytes, stampKept } of replacedNewest) {
      blockReports.push(`#${item.id} replaced newest review round **${label}** (${lines.before} → ${lines.after} lines, ${bytes.before} → ${bytes.after} bytes)${stampKept ? "; stamp kept" : ""}`);
    }
  }
  const report = [
    ...targets.map((target) => `#${target.id} body replaced, ${Buffer.byteLength(target.incoming.join("\n"), "utf8")} bytes`),
    ...criteriaReports,
    ...blockReports.filter(Boolean),
  ].join("\n");

  if (targets.length === 0) {
    return {
      change: { unchanged: { preview: dry, diff: dry, snapshotNote: false } },
      gate: {},
      finish: (result: CliResult) => withStampCounts(unchangedViews.length > 0 && result.code === 0 && result.meta
        ? { ...result, meta: { ...result.meta, extra: { items: unchangedViews } } } : result, totalStamps),
    };
  }
  return {
    change: { candidate },
    gate: {
      candidateParse: { content: candidateContent, parsed: candidateDoc },
      receipt: `body --from-manifest (${targets.length} bodies)`, writeWarnings: batchWarnings, archivedMarkers: { allowDrop: archivedAllowed },
    },
    ungatedPreview: { report, warnings: batchWarnings },
    finish(result) {
      if (result.code !== 0) return result;
      const items = { items: [...itemViews, ...unchangedViews] };
      // The executor's ungated preview: the items join its meta.
      if (result.meta?.dryRun) return withStampCounts({ ...result, meta: { ...result.meta, extra: items } }, totalStamps);
      const tagged = result.meta ? { ...result, meta: { ...result.meta, report, extra: items } } : result;
      return withStampCounts({ ...tagged, stderr: result.stderr + (report ? `${report}\n` : "") }, totalStamps);
    },
  };
};

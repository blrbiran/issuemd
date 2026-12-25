/**
 * The `sync` planners (round 73 Task 11):
 * - `--guide | --fix-tables | --titles`: rewrite the managed guide blocks, repair tables that lost their
 *   separator, and bring table summaries and body titles back in line.
 * - `--criteria-labels | --merge-nearby`: repair nearby criteria labels and blocks in open bodies.
 * - `--fix-hashes`: wrap W202 pinned-commit hashes in code spans where the text is editable prose, and say why
 *   each other one was skipped.
 * - `--expunged | --archive-lost | --blank-lines`: retire ids whose rows are gone, record pointers into a missing
 *   archive file as lost, and collapse blank runs in 附录. Each previews with `--dry-run` and applies with
 *   `--if-unchanged` once there is something to write (checked after the open, in the old order).
 */
import { labelLine, bodyVocabulary, ledgerVocabulary, tableColumns } from "../../vocabulary.js";
import { err, type CliResult } from "../../cli-result.js";
import { findRow } from "../../ledger-read.js";
import { formatDiagnostics } from "../../cli-format.js";
import { bodyIdsOf, bodyBlocksFor } from "../../document-index.js";
import { AMBIGUOUS_APPENDIX_SEE, AppendixRefusal, parseLedger, type Diagnostic, GUIDE_BEGIN, GUIDE_END, guideMarkerPair, firstProtectedGuideLine, archiveMasks, contentHidden, archiveInventory, bodyBlocks, archivePayloadRange, boundedRetirementList, expungedIds, formatIdRanges, formatRetirementIds, ID_MARKER_LIMIT, setIdMarker, sectionName, writableAppendix } from "../../ledger.js";
import {
  formatRow, guideBlockLines, insertLines, replaceCell, tableRange, unescapeCell, blockHasListItems, criteriaAliasRepair,
  applyNearbyMerge, labelBlock, mergeNearbyCriteria, relabelAdvice, type NearbyMerge, bodyVisibility,
} from "../../ledger-edit.js";
import { spliceLines } from "../../splice-lines.js";
import { criteriaRepairOwners, planScopedNearbyMerge } from "../../criteria-repair.js";
import { spanText } from "../../ledger-read.js";
import { matchProgressCue } from "../../progress-matcher.js";
import type { NoInput, Planner, WriteSnapshot } from "../types.js";
import { LEDGER } from "../../cli-text.js";
import { idText, IdSet } from "../../issue-id.js";
import { collapseBlankRuns } from "../../blank-lines.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "../../close-note-protection.js";
import { closeNoteProblemName, closeNoteProblemText, damagedHistoryStart, inventoryCloseNotes } from "../../close-notes.js";
import { diagnosticHashSpans, hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReasonFromFacts, lineRepairFacts, wrapHashes } from "../../hash-scan.js";
import { completeHistory } from "../../archive-gap-proof.js";
import { type LineEdit, renameEdits } from "../../edit-plan.js";
import { perIdRefusal } from "../refusals.js";
import { inCommentSpan } from "../../round-stamps.js";
import { bodyFences, commentCloseAt, commentOpenAtLineStart, structuralFences } from "../../scan.js";
import { reliedPointers } from "../../archive-edit-plans.js";
import { idMarkerProblem } from "../../archived-row.js";
import { criteriaProjectionChanges, describeLostPointer, lossSummary, planArchiveLost } from "../../archive-lost.js";
import { missingIdsNotes, registeredRemovedIds } from "../../ledger-check.js";
import { archivedIssueOwners } from "../../issue-allocation.js";
import { archiveCloseNoteSpans } from "../../archive-claims.js";
import { archivedCitations, missingProseReferences } from "../../ledger-search.js";
import { STATUS_BEGIN, STATUS_END, malformedStatusMessage, statusBlockLines } from "../../statuses.js";
import { needsPreview } from "../text.js";

export const planSyncGuide: Planner<NoInput> = (snap) => {
  const { loaded, ledger } = snap.source;
  const vocabulary = ledgerVocabulary(ledger.lines);
  const masks = archiveMasks(ledger.lines);
  const guides = ledger.sections.filter(({ role, line_start }) => role === "guide" && !contentHidden(masks, line_start - 1));
  const [guide] = guides;
  if (!guide) return err(`issuemd sync --guide: the ${sectionName(ledger, "guide")} section is missing\n`, 3);
  if (guides.length > 1) return err(`issuemd sync --guide: expected one visible ${sectionName(ledger, "guide")} section; found ${guides.length}\n`, 3);
  const pair = guideMarkerPair(ledger.lines, guide);
  if (!pair) return err(`issuemd sync --guide: 「${sectionName(ledger, "guide")}」 must contain exactly one ordered ${GUIDE_BEGIN} / ${GUIDE_END} pair\n`, 3);
  const protectedLine = firstProtectedGuideLine(ledger.lines, pair);
  if (protectedLine !== undefined) {
    return err(`issuemd sync --guide: L${protectedLine} is literal or comment content inside the guide; move it outside the marker pair before refreshing the guide\n`, 3);
  }

  const { statuses } = ledger;
  if (statuses.state === "default" && statuses.diagnosticLine === undefined) {
    return err(`issuemd sync --guide: the ${sectionName(ledger, "statuses")} section is missing\n`, 3);
  }
  if (statuses.state === "default" || (statuses.state === "malformed" && statuses.problem.message === "expected one visible, ordered status marker pair")) {
    return err(`issuemd sync --guide: 「${sectionName(ledger, "statuses")}」 must contain exactly one ordered ${STATUS_BEGIN} / ${STATUS_END} pair\n`, 3);
  }
  if (statuses.state === "malformed") return err(`issuemd sync --guide: ${malformedStatusMessage(statuses)}\n`, 3);

  const statusRange = statuses.range;
  const rewrites = [
    { start: pair.begin + 1, end: pair.end, content: guideBlockLines(vocabulary) },
    { start: statusRange.begin, end: statusRange.end - 1, content: statusBlockLines(statuses.entries, vocabulary) },
  ];
  const lines = [...loaded.lines];
  for (const { start, end, content } of rewrites.sort((a, b) => b.start - a.start)) {
    spliceLines(lines, start, end - start, content);
  }
  let remaining: Diagnostic[] = [];
  return {
    change: { candidate: lines },
    gate: {
      receipt: "sync --guide",
      observeCheck(report) { remaining = report.warnings.filter(({ code }) => code === "W203"); },
    },
    finish(result) {
      if (result.code !== 0 || remaining.length === 0) return result;
      const heading = `issuemd sync --guide: ${snap.dryRun ? "candidate " : ""}W203 references need manual review (correct or remove the reference, or restore the section):\n`;
      return { ...result, stderr: result.stderr + heading + formatDiagnostics(remaining) + "\n" };
    },
  };
};

export const planSyncFixTables: Planner<NoInput> = (snap) => ({
  change: { candidate: fixTables(snap.source.loaded.lines, snap.source.ledger) },
  gate: { receipt: "sync --fix-tables" },
});

type SyncTitlesInput = {
  prefer: "body" | "table";
  /** `--prefer` as given (undefined when absent: the body is preferred, but not chosen). */
  preferGiven: string | undefined;
  moveProgress: boolean;
  dropProgress: boolean;
};

export const planSyncTitles: Planner<SyncTitlesInput> = (snap, { prefer, preferGiven, moveProgress, dropProgress }) => {
  const { loaded, ledger } = snap.source;
  // Keyed by the full id: `21` and `21a` are different issues and must not
  // resolve to the same body block.
  const byId = new Map([...bodyIdsOf(ledger)].map(([id, list]) => [id, list.at(-1)!] as const));
  const index = tableRange(ledger, "open");
  if (!index) return err(`issuemd sync: the ${sectionName(ledger, "index")} table is missing\n`, 3);

  type Change = { id: string; oldSummary: string; title: string; rowLine: number; bodyLine?: number };
  const changes: Change[] = [];
  // Rows sync cannot touch (several ids share one summary) are reported, so
  // "nothing drifted" and "drifted but skipped" no longer look identical.
  const skipped: string[] = [];
  const unmoved: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
      const drifted = row.ids
        .map((span) => byId.get(spanText(span)))
        .some((block) => block != null && foldWhitespace(unescapeCell(block.title)) !== foldWhitespace(row.summary));
      if (drifted) skipped.push(row.ids.map(spanText).join(", "));
      continue;
    }
    const id = spanText(row.ids[0]!);
    const block = byId.get(id);
    if (!block) continue;
    // `\|` in a heading renders as `|`: not drift (E106 compares the same way).
    const title = unescapeCell(block.title);
    if (foldWhitespace(title) === foldWhitespace(row.summary)) {
      const progress = moveProgress ? matchProgressCue(row.summary) : undefined;
      if (progress) unmoved.push(
        `issuemd sync --titles --move-progress: #${id} still has W260 progress text ` +
        `${JSON.stringify(progress.cue)} at summary column ${progress.column}. ` +
        `Review the issue, use 'issuemd rename ${LEDGER} ${id} <title>', then preserve the progress note with 'issuemd body ${LEDGER} ${id} --append --body-file -'.\n`,
      );
      continue;
    }
    changes.push({ id, oldSummary: row.summary, title, rowLine: row.line, bodyLine: block.line });
  }
  const skippedNote = skipped.length === 0
    ? ""
    : `issuemd sync --titles: skipped ${skipped.length} multi-id row(s) whose summary differs from a body title ` +
      `(split the row first, then re-run): ${skipped.map((ids) => `#${ids}`).join("; ")}\n`;
  const notes = skippedNote + unmoved.join("");
  // Same contract as every other dry-run: say "(no changes)", give the snapshot (the notes follow it).
  if (changes.length === 0) return { change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true, notesAfterSnapshot: notes } }, gate: {} };

  // Only --prefer body loses the table wording; --prefer table copies it into
  // the heading, so there only real progress words are refused (review 11).
  const progress = changes.filter((change) => prefer === "body" || matchProgressCue(change.oldSummary) != null);
  if (prefer === "body" && progress.length > 0 &&
      (preferGiven !== "body" || (!moveProgress && !dropProgress))) {
    const listed = progress.map(({ id, oldSummary, title }) => `  #${id}  ${ledgerVocabulary(ledger.lines).columns.summary}: ${oldSummary}; body title: ${title}`).join("\n");
    return err(
      `issuemd sync --titles: ${progress.length} summary(ies) differ from body titles; choosing the body would replace table text, nothing written\n` +
        `${listed}\n` +
        "choose --prefer body --move-progress to preserve the summary in the body, --prefer body --drop-progress to discard it, " +
        "or --prefer table to keep the summary\n",
      3,
    );
  }

  // --prefer table would copy the progress text into the body heading,
  // spreading exactly the drift W260 is about.
  if (prefer === "table" && progress.length > 0) {
    const listed = progress.map(({ id, oldSummary }) => `  #${id}  ${oldSummary}`).join("\n");
    return err(
      `issuemd sync --titles --prefer table: ${progress.length} table summary(ies) carry progress text; nothing written\n` +
        `${listed}\n` +
        "use --prefer body with --move-progress (keep it in the body) or --drop-progress, or rename those issues first\n",
      3,
    );
  }

  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.rowLine - a.rowLine)) {
    if (prefer === "body") {
      lines[change.rowLine - 1] = replaceCell(lines[change.rowLine - 1]!, 3, change.title);
    } else if (change.bodyLine != null) {
      lines[change.bodyLine - 1] = `### Issue ${change.id}: ${change.oldSummary}`;
    }
  }

  if (prefer === "body" && moveProgress) {
    // Insert from the bottom up so earlier line numbers remain valid.
    const words = ledgerVocabulary(ledger.lines);
    const note = (summary: string) => `> ${labelLine(words, words.progressFromTable, summary)}`;
    for (const change of progress.sort((a, b) => (b.bodyLine ?? 0) - (a.bodyLine ?? 0))) {
      if (change.bodyLine == null) continue;
      // Anchor to the heading, not to "heading + 2": a body written with no
      // blank line after its heading would put the note in the next issue.
      const after = lines[change.bodyLine];
      lines = after !== undefined && after.trim() === ""
        ? insertLines(lines, change.bodyLine + 2, [note(change.oldSummary), ""])
        : insertLines(lines, change.bodyLine + 1, ["", note(change.oldSummary), ""]);
    }
  }

  return {
    change: { candidate: lines },
    gate: { receipt: "sync --titles" },
    finish(result) {
      if (result.code !== 0) return notes ? { ...result, stderr: result.stderr + notes } : result;
      const changesNote = changes.map((change) => prefer === "body"
        ? `updated #${change.id} summary: ${JSON.stringify(change.oldSummary)} → ${JSON.stringify(change.title)}`
        : `updated #${change.id} body title: ${JSON.stringify(change.title)} → ${JSON.stringify(change.oldSummary)}`
      ).join("\n");
      const note = changesNote ? `${changesNote}\n` : "";
      return { ...result, stderr: result.stderr + note + notes };
    },
  };
};

function fixTables(lines: string[], ledger: ReturnType<typeof parseLedger>): string[] {
  const vocabulary = ledgerVocabulary(lines);
  const result: string[] = [];
  const tableSections = ledger.sections.filter(({ role }) => role === "index" || role === "closed");
  let section = 0;
  let cursor = 0;
  const copyTo = (end: number) => { while (cursor < end) result.push(lines[cursor++]!); };
  for (const block of ledger.blocks) {
    if (block.separator) continue;
    const width = block.rows[0]!.length;
    const separator = `|${"---|".repeat(width)}`;
    while (tableSections[section] && tableSections[section]!.line_end < block.line) section++;
    const inLedgerTable = tableSections[section] !== undefined && block.line > tableSections[section]!.line_start;
    // A short separator (the right number of `---` cells, wrong count) is the
    // case the parser flags as "missing separator". Replacing that row is the
    // only fix that does not leave a malformed data row behind.
    const second = block.rows[1];
    const isShortSeparator =
      second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    const kind = width === 4 ? "open" : width === 5 ? "closed" : undefined;
    const needsHeader = inLedgerTable && (kind === undefined || block.rows[0]!.join(" | ") !== tableColumns(vocabulary, kind).join(" | "));
    if (isShortSeparator) {
      copyTo(block.line);
      result.push(separator);
      cursor++;
    } else if (needsHeader) {
      copyTo(block.line - 1);
      result.push(formatRow([...tableColumns(vocabulary, kind === "open" ? "open" : "closed")]), separator);
    } else {
      copyTo(block.line);
      result.push(separator);
    }
  }
  copyTo(lines.length);
  return result;
}


const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

/** `notes` follow every result the commit makes. */
const withNotes = (notes: string) => (result: CliResult): CliResult => notes ? { ...result, stderr: result.stderr + notes } : result;

export const planSyncMergeNearby: Planner<{ selected?: Set<string> }> = (snap, { selected }) => {
  const { loaded, ledger } = snap.source;
  const verb = "issuemd sync --merge-nearby";
  const label = bodyVocabulary(ledger.statuses).criteria;
  const invalid = selected && criteriaSelectionError(verb, ledger, selected);
  if (invalid) return invalid;
  const edits: { block: ReturnType<typeof bodyBlocks>[number]; edit: NearbyMerge; body: string[] }[] = [];
  const skipped: { id: string; line: number; reason: string }[] = [];
  const ids = selected ?? new Set(ledger.rows.open.flatMap(({ ids }) =>
    ids.length === 1 && ids[0]!.start === ids[0]!.end ? [spanText(ids[0]!)] : []));
  for (const id of ids) {
    const block = bodyBlocksFor(ledger, id)[0];
    if (!block) continue;
    const bodyLines = loaded.lines.slice(block.line - 1, block.end);
    const merged: ReturnType<typeof planScopedNearbyMerge> = selected ? planScopedNearbyMerge(bodyLines, block.line - 1, undefined, label) : mergeNearbyCriteria(bodyLines, block.line - 1, undefined, false, label);
    if ("error" in merged) {
      if (selected) return err(`${verb}: #${id}: ${merged.error}; nothing written\n`, 2);
      skipped.push({ id, line: merged.line ?? block.line, reason: merged.error });
      continue;
    }
    if (merged.edit && (merged.edit.removals.length > 0 || merged.edit.canonical)) {
      edits.push({ block, edit: merged.edit, body: merged.candidate ?? applyNearbyMerge(bodyLines, merged.edit) });
    }
  }
  const finish = (result: CliResult) => {
    if (skipped.length === 0) return result;
    const text = skipped.map(({ id, reason }) => `#${id} ${reason}`).join("; ");
    return {
      ...result,
      stderr: result.stderr + `issuemd sync --merge-nearby: skipped ${text}\n`,
      ...(result.code === 0 && result.meta ? { meta: { ...result.meta, extra: { ...result.meta.extra, skipped } } } : {}),
    };
  };
  if (edits.length === 0) return { change: { candidate: loaded.lines }, gate: {}, finish };

  edits.sort((a, b) => a.block.line - b.block.line);
  const lines: string[] = [];
  let cursor = 0;
  for (const { block, body } of edits) {
    while (cursor < block.line - 1) lines.push(loaded.lines[cursor++]!);
    for (const line of body) lines.push(line);
    cursor = block.end;
  }
  while (cursor < loaded.lines.length) lines.push(loaded.lines[cursor++]!);
  const receipts: string[] = [];
  for (const { block, edit } of edits.reverse()) {
    const id = idText(block.id);
    for (const { line, label, reason } of edit.removals) {
      const verb = reason === "merged" ? "merged" : reason === "pointer" ? "dropped pointer" : "dropped duplicate";
      // Report the absolute ledger line, like every other verb.
      receipts.push(`#${id} L${block.line + line - 1}: ${verb} **${label}**`);
    }
  }
  return {
    change: { candidate: lines },
    gate: { receipt: "sync --merge-nearby", report: `${receipts.join("\n")}\n` },
    finish,
  };
};

function criteriaSelectionError(verb: string, ledger: ReturnType<typeof parseLedger>, selected: Set<string>): CliResult | undefined {
  const isOwner = criteriaRepairOwners(ledger);
  for (const id of selected) {
    if (isOwner(id)) continue;
    const row = findRow(ledger, id);
    const why = row?.table === "closed" ? "is closed" : !row ? "is missing" : "needs one open row and one body";
    return err(`${verb}: #${id} ${why}; nothing written\n`, row ? 2 : 1);
  }
}

type SyncCriteriaLabelsInput = { force: boolean; selected?: Set<string> };

export const planSyncCriteriaLabels: Planner<SyncCriteriaLabelsInput> = (snap, { force, selected }) => {
  const { loaded, ledger } = snap.source;
  // The unscoped mode preserves its existing last-body behavior for repeated ids.
  const bodies = bodyIdsOf(ledger);
  const changes: { id: string; line: number; oldLabel: string; newLine: string }[] = [];
  const words = bodyVocabulary(ledger.statuses);
  const skipped: string[] = [];
  const invalid = selected && criteriaSelectionError("issuemd sync --criteria-labels", ledger, selected);
  if (invalid) return invalid;
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    if (selected && !selected.has(id)) continue;
    const body = bodies.get(id)?.at(-1);
    if (!body) continue;
    const bodyLines = loaded.lines.slice(body.line - 1, body.end);
    const repair = criteriaAliasRepair(bodyLines, body.line - 1);
    if (!repair) continue;
    if (!repair.eligible) {
      // With a canonical label present, the nearby block is merged, not renamed (dogfood #104).
      const merge = repair.canonical ? `; review whether to merge it with issuemd sync ${LEDGER} --merge-nearby --ids ${id} --dry-run` : "";
      const relabel = repair.qualified ? `; ${relabelAdvice(id, repair.qualified.label, words.criteria)}` : "";
      skipped.push(`#${id}: ${repair.reason ?? "nearby criteria labels need review"}${merge}${relabel}`);
      continue;
    }
    const candidate = repair.eligible;
    // Renaming prose that is not criteria-shaped would erase W261 and
    // promote a status sentence into the acceptance criteria (dogfood #104).
    const aliasBlock = labelBlock(bodyLines, candidate.line - body.line + 1, bodyLines.length, candidate.label);
    if (!blockHasListItems(aliasBlock) && !force) {
      skipped.push(`#${id}: the **${candidate.label}** block has no list items (prose is not criteria); write real criteria with ` +
        `issuemd criteria ${LEDGER} ${id} --criteria-file - (--force renames the prose anyway)`);
      continue;
    }
    const source = loaded.lines[candidate.line - 1]!;
    const parsed = /^([ \t]{0,3})\*\*([^*]+)\*\*(.*)$/.exec(source);
    if (!parsed) continue;
    const colonInside = /[:：]\s*$/u.exec(parsed[2]!)?.[0] ?? "";
    const newLine = `${parsed[1]}**${words.criteria}${colonInside}**${parsed[3]}`;
    changes.push({ id, line: candidate.line, oldLabel: candidate.label, newLine });
  }
  const skippedNote = skipped.length ? `issuemd sync --criteria-labels: skipped ${skipped.join("; ")}\n` : "";
  if (changes.length === 0) return { change: { candidate: loaded.lines }, gate: {}, finish: withNotes(skippedNote) };
  const lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.line - a.line)) lines[change.line - 1] = change.newLine;
  return {
    change: { candidate: lines },
    gate: { receipt: "sync --criteria-labels" },
    finish(result) {
      if (result.code !== 0) return result;
      const receipt = changes.map(({ id, line, oldLabel }) =>
        `updated #${id} criteria label at L${line}: ${JSON.stringify(oldLabel)} → ${JSON.stringify(words.criteria)}`).join("\n");
      return { ...result, stderr: `${result.stderr}${receipt}\n${skippedNote}` };
    },
  };
};

type SyncFixHashesInput = { requireComplete: boolean };

export const planSyncFixHashes: Planner<SyncFixHashesInput> = (snap, { requireComplete }) => {
  const { loaded, ledger, warnings } = snap.source;
  // Damaged close-note history is read-only from where the write gate
  // protects it (round 15 §2.3); the bodies are still repaired. Only damage
  // outside every appendix, which nothing bounds, refuses the repair.
  const notes = hasCloseNoteSignatures(ledger.lines) ? inventoryCloseNotes(ledger) : undefined;
  const problem = notes?.problems[0];
  const damagedFrom = problem && damagedHistoryStart(ledger, notes!);
  if (problem && damagedFrom === undefined) return err(`issuemd sync --fix-hashes: ${closeNoteProblemText(ledger, problem)}\n`, 3);
  // As `check` names it (round 16 §2.5): a hidden frame is not damage.
  const damagedReason = problem && (({ code, line }) =>
    `close note history is ${code === "W273" ? "damaged" : "hidden from rendering"} (${code} at L${line})`)(closeNoteProblemName(ledger, problem));
  const lines = [...loaded.lines];
  const hashWarnings = warnings.filter(({ code }) => code === "W202");
  const fenced = structuralFences(lines).fenced;
  const bodyMask = bodyFences(lines);
  const visibility = bodyVisibility(lines, bodyMask);
  // Whether a comment opened above is still open where a line starts: only
  // then is text before a `-->` comment text. One pass, on first need.
  let openAtStart: boolean[] | undefined;
  const continuesComment = (index: number) => commentCloseAt(lines[index]!) >= 0 &&
    (openAtStart ??= commentOpenAtLineStart(lines, bodyMask))[index] === true;
  const repairRanges = hashRepairRanges(lines, fenced);
  // The lines that carry a title, with the id they carry it for.
  const titleLines = new Map<number, string>();
  for (const { line, ids: [id, ...more] } of [...ledger.rows.open, ...ledger.rows.closed]) if (id && !more.length) titleLines.set(line, idText(id));
  const tableLines = new Set<number>();
  for (const block of ledger.blocks) {
    for (let offset = 0; offset < block.rows.length; offset++) tableLines.add(block.line + offset);
  }
  const openIds = new IdSet(ledger.rows.open.flatMap((row) => row.ids));
  const closedIds = new IdSet(ledger.rows.closed.flatMap((row) => row.ids));
  const allBodyLines = new Set<number>();
  const editableBodyLines = new Set<number>();
  const headings = new Set<number>(ledger.sections.map(({ line_start }) => line_start));
  for (const block of bodyBlocks(ledger)) {
    titleLines.set(block.line, idText(block.id));
    for (let line = block.line; line <= block.end; line++) allBodyLines.add(line);
    if (!openIds.has(block.id) || closedIds.has(block.id)) continue;
    for (let line = block.line + 1; line <= block.end; line++) editableBodyLines.add(line);
  }
  const appendixLines = new Set<number>();
  const archivePayloadLines = new Set<number>();
  const malformedArchiveLines = new Set<number>();
  const noteLines = closeNoteProtectedLines(ledger);
  const archiveIndex = archiveInventory(ledger);
  for (const appendix of archiveIndex.appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) appendixLines.add(line);
  }
  // An ambiguous 附录 is not written (round 14 §2.2): its lines are skipped
  // with the gate's sentence, and the bodies are still repaired.
  const appendixRefused = "problem" in writableAppendix(ledger);
  for (const { id, section: archive } of archiveIndex.archives) {
    headings.add(archive.line_start);
    titleLines.set(archive.line_start, id);
    const range = archivePayloadRange(ledger, archive, fenced);
    if (!range) {
      for (let line = archive.line_start; line <= archive.line_end; line++) malformedArchiveLines.add(line);
    } else {
      for (let line = range.start; line <= range.end; line++) archivePayloadLines.add(line);
    }
  }

  const repairFacts = new Map<number, ReturnType<typeof lineRepairFacts>>();
  const edits: { line: number; column: number; hash: string; id?: string; start: number; end: number }[] = [];
  const skipped: { line: number; column?: number; reason: string }[] = [];
  // A title is one text in several places: `renameEdits` says which, and
  // either every copy is wrapped or none is.
  const titled: typeof edits = [];
  const titleCopies: LineEdit[] = [];
  const titles = new Map<string, string | undefined>();
  const wrapTitle = (id: string): string | undefined => {
    const found = findRow(ledger, id);
    if (!found || perIdRefusal("sync", id, found)) return "the title is not one table row's";
    const { summary } = found.row;
    const wrapped = wrapHashes(summary);
    if ("reason" in wrapped) return wrapped.reason;
    const { edits: copies, changes } = renameEdits(snap.source, found, id, wrapped.text);
    if (changes.some(({ old }) => old.trim() !== summary.trim())) return `the copies of #${id}'s title differ; make them agree first`;
    const frozen = copies.find(({ line }) => appendixLines.has(line) && (appendixRefused || (damagedFrom !== undefined && line >= damagedFrom)));
    if (frozen) return appendixRefused ? AMBIGUOUS_APPENDIX_SEE : damagedReason!;
    titleCopies.push(...copies);
    return undefined;
  };
  for (const warning of hashWarnings) {
    const line = lines[warning.line - 1] ?? "";
    const span = diagnosticHashSpans.get(warning);
    if (!span || line.slice(span.start, span.end) !== span.hash) {
      skipped.push({ line: warning.line, column: warning.column, reason: "source span could not be resolved" });
      continue;
    }
    let reason: string | undefined;
    const title = titleLines.get(warning.line);
    if (title !== undefined) {
      if (!titles.has(title)) titles.set(title, wrapTitle(title));
      reason = titles.get(title);
      if (reason === undefined) {
        titled.push({ line: warning.line, column: warning.column!, ...span, id: title });
        continue;
      }
    } else if (tableLines.has(warning.line)) reason = "parsed table cell; preserve table ids and syntax";
    else if (headings.has(warning.line)) reason = "managed or structural heading";
    else if (noteLines.has(warning.line) || hasCloseNoteSignatures([line])) reason = "frozen close note history";
    else if (malformedArchiveLines.has(warning.line)) reason = "malformed archive subtree is read-only";
    else if (archivePayloadLines.has(warning.line)) reason = "frozen archive payload";
    else if (hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) != null) {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges);
    }
    else if (archiveIndex.masks.nestedComments.has(warning.line - 1)) reason = "HTML comment text";
    else if (archiveIndex.masks.indentedCode.has(warning.line - 1)) reason = "indented code";
    else if (visibility.html[warning.line - 1]) reason = "raw HTML block";
    else if (fenced[warning.line - 1]) reason = "fenced code";
    else if (visibility.hidden[warning.line - 1] || inCommentSpan(line, span.start + 1, continuesComment(warning.line - 1))) reason = "HTML comment text";
    else if (appendixRefused && appendixLines.has(warning.line)) reason = AMBIGUOUS_APPENDIX_SEE;
    else if (damagedFrom !== undefined && warning.line >= damagedFrom) reason = damagedReason!;
    else if (!editableBodyLines.has(warning.line) && !appendixLines.has(warning.line)) {
      reason = allBodyLines.has(warning.line) ? "body is not open" : "outside open bodies and appendix prose";
    } else {
      const index = warning.line - 1;
      let facts = repairFacts.get(index);
      if (facts === undefined) {
        facts = lineRepairFacts(line, repairRanges.multilineCode.get(index));
        repairFacts.set(index, facts);
      }
      reason = hashRepairSkipReasonFromFacts(facts, span);
    }
    if (reason) skipped.push({ line: warning.line, column: warning.column, reason });
    else edits.push({ line: warning.line, column: warning.column!, ...span, ...(warning.id ? { id: warning.id } : {}) });
  }

  for (const { line, text } of titleCopies) lines[line - 1] = text;
  const editsByLine = new Map<number, typeof edits>();
  for (const edit of edits) {
    const group = editsByLine.get(edit.line) ?? [];
    group.push(edit);
    editsByLine.set(edit.line, group);
  }
  for (const [lineNo, group] of editsByLine) {
    let text = lines[lineNo - 1]!;
    for (const edit of group.sort((a, b) => b.start - a.start)) {
      text = `${text.slice(0, edit.start)}\`${text.slice(edit.start, edit.end)}\`${text.slice(edit.end)}`;
    }
    lines[lineNo - 1] = text;
  }
  const wrappedAll = [...edits, ...titled].sort((a, b) => a.line - b.line || a.column - b.column);
  // Set by the gate's check of the candidate; every result reports it.
  let remaining = 0;
  return {
    change: { candidate: lines },
    gate: {
      ...(wrappedAll.length ? { receipt: "sync --fix-hashes" } : {}),
      observeCheck(report) {
        remaining = report.warnings.filter(({ code }) => code === "W202").length;
      },
      validateCandidate() {
        if (requireComplete && remaining > 0) {
          return err(`issuemd sync --fix-hashes: --require-complete found ${remaining} remaining W202 warning(s); nothing written\n`, 3);
        }
        return undefined;
      },
    },
    finish(result) {
      const wrapVerb = result.code === 0 ? "wrapped" : "would wrap";
      const notes = [
        ...wrappedAll.map(({ line, column, id, hash }) => `${wrapVerb} W202${id ? ` #${id}` : ""} at L${line}:${column}: ${hash}`),
        ...skipped.map(({ line, column, reason }) => `skipped W202 at L${line}${column == null ? "" : `:${column}`}: ${reason}`),
      ];
      const summary = `W202: wrapped ${wrappedAll.length}, skipped ${skipped.length}, remaining ${remaining}\n`;
      return { ...result, stderr: `${result.stderr}${summary}${notes.length ? `${notes.join("\n")}\n` : ""}` };
    },
  };
};

/** A mode with something to write previews with --dry-run and applies with --if-unchanged. */
const previewFirst = (snap: WriteSnapshot, mode: string): CliResult | undefined => !snap.dryRun && snap.context.gate == null
  ? err(needsPreview(`issuemd sync --${mode}`), 2)
  : undefined;

/** `--ids` for `sync --expunged`: undefined retires every gap; a list retires only those ids (#326). */
export type SyncExpungedInput = { selected?: number[] };

export const planSyncExpunged: Planner<SyncExpungedInput> = (snap, { selected }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const marker = expungedIds(ledger);
  const badMarker = idMarkerProblem(ledger);
  if (badMarker) return err(`issuemd sync --expunged: E133 at L${badMarker.line}: ${badMarker.message}; repair it before retiring more ids; nothing written\n`, 3);
  const archive = snap.archive().archiveForCheck(false);
  const history = completeHistory(ledger, file, archive ?? {});
  if (history.problem !== undefined) return err(`issuemd sync --expunged: ${history.problem}; nothing written\n`, 3);
  const { report } = history;
  // Round 41 A9: ids W271 calls "registered, row removed" are retired too;
  // the same helper words them in check, so the two cannot disagree.
  const framed = archivedCitations(archive?.parsed, ledger.statuses.classOf).flatMap(({ ids }) => ids);
  for (const span of archiveCloseNoteSpans(archive?.parsed?.frames ?? [])) framed.push(span);
  const registeredRemoved = registeredRemovedIds(ledger, missingProseReferences(ledger, framed), framed, archivedIssueOwners(archive?.parsed?.frames ?? []));
  const missing = report.warnings.find(({ code }) => code === "W282")?.missingIds ?? [];
  const candidates = new Set([...missing, ...registeredRemoved]);
  const ids = selected ?? [...candidates].sort((a, b) => a - b);
  // A named id the scan did not find is a selection error, not a silent no-op.
  if (selected != null) {
    const outside = selected.filter((id) => !candidates.has(id));
    if (outside.length > 0) {
      return err(`issuemd sync --expunged: ${formatIdRanges(outside)} ${outside.length === 1 ? "is" : "are"} not a known gap (no W282 or cited id within the allocation range); nothing written\n`, 2);
    }
  }
  const notes = missingIdsNotes(ledger).map((note) => `note: ${note}\n`).join("");
  if (ids.length === 0) {
    return {
      change: { candidate: loaded.lines },
      gate: { receipt: "sync --expunged" },
      finish: (result) => notes && result.stdout === "(no changes)\n" ? { ...result, stdout: notes + result.stdout } : result,
    };
  }
  const refused = previewFirst(snap, "expunged");
  if (refused) return refused;
  const before = [...marker.ownedIds];
  const after = [...before, ...ids];
  const formatted = boundedRetirementList(after);
  if (formatted === undefined) return err(`issuemd sync --expunged: the expunged marker would exceed the ${ID_MARKER_LIMIT}-id limit; nothing written\n`, 3);
  const chosen = selected == null ? candidates : new Set(ids);
  const retirement = { ids, missing: missing.filter((id) => chosen.has(id)), registeredRemoved: registeredRemoved.filter((id) => chosen.has(id)),
    before: formatRetirementIds(before), after: formatted };
  return {
    change: { candidate: setIdMarker(loaded.lines, ledger, "expunged", after) },
    gate: {
      receipt: "sync --expunged",
      ...(snap.dryRun ? {
        extra: { retirement },
        report: `retire ${ids.length} id(s): ${formatIdRanges(ids)}\n` +
          `sources: W282 ${formatIdRanges(missing) || "(none)"}; cited ids within the allocation range ${formatIdRanges(registeredRemoved) || "(none)"}\n` +
          `expunged marker: ${retirement.before || "(none)"} → ${retirement.after}\n`,
      } : {}),
    },
    finish: (result) => snap.dryRun && result.code === 0
      ? { ...result, stderr: result.stderr + "note: if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good\n" }
      : result,
  };
};

export const planSyncArchiveLost: Planner<NoInput> = (snap) => {
  const { loaded, ledger } = snap.source;
  const badMarker = idMarkerProblem(ledger);
  if (badMarker) return err(`issuemd sync --archive-lost: E133 at L${badMarker.line}: ${badMarker.message}; repair it first, so that every lost row is named; nothing written\n`, 3);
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
    return err(`issuemd sync --archive-lost: ${prepared.refusal}; --archive-lost only applies when the archive file is missing (see 'issuemd check' W278). Nothing written\n`, 3);
  }
  const name = prepared.archiveName!;
  const recovery = prepared.missingRecovery!;
  if (recovery.available) {
    return err(`issuemd sync --archive-lost: a matching companion may still be available; ${recovery.hint} (see 'issuemd check' W278). Nothing written\n`, 2);
  }
  let plan: ReturnType<typeof planArchiveLost>;
  try {
    plan = planArchiveLost(ledger, loaded.lines, name, snap.dates().today);
  } catch (error) {
    if (error instanceof AppendixRefusal) return err(`issuemd sync --archive-lost: ${error.message}\n`, 3);
    throw error;
  }
  // Final review C1: recording a loss must never change how an open issue's criteria read.
  const moved = criteriaProjectionChanges(ledger, plan.lines);
  if (moved.length > 0) {
    return err(`issuemd sync --archive-lost: the rewrite would change how the criteria of ${moved.map((id) => `#${id}`).join(", ")} read ` +
      `(criteriaItems, boundaries or W206/W261/W264/W268/W281/W285); nothing written. Review those bodies (issuemd check ${LEDGER}) and report this\n`, 3);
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
        const nextCommand = `issuemd reopen ${LEDGER} ${kept}`;
        return { ...result, stderr: result.stderr + `next: ${nextCommand}\n`, meta: { ...result.meta!, nextCommand } };
      },
    };
  }
  const receipt = `sync --archive-lost: ${plan.lost.length} pointer(s) into ${name} recorded as lost`;
  const report = (snap.dryRun ? `preview: ${receipt}\n` : "") +
    plan.lost.map((entry) => `${describeLostPointer(entry)} → recorded as lost\n`).join("") + leftLines +
    lossSummary(ledger, plan.lost) +
    `note: irreversible — this ledger will not point into ${name} again; if that file is found later, restore the ledger from git together with it\n`;
  return {
    change: { candidate: plan.lines },
    gate: { receipt, previewReceipt: `sync --archive-lost: record ${plan.lost.length} pointer(s) into ${name} as lost`, report, extra,
      beforeReplace: snap.archive().absentGuard(recovery.path),
      archivedMarkers: { allowDrop: plan.allowDrop }, lostNotes: plan.lostNotes, sectionTransfer: new Set(plan.lost.filter(({ kind }) => kind === "section").map(({ line }) => line)) },
  };
};

export const planSyncBlankLines: Planner<NoInput> = (snap) => {
  const refused = previewFirst(snap, "blank-lines");
  if (refused) return refused;
  const { loaded, ledger } = snap.source;
  const { lines, changed } = collapseBlankRuns(ledger);
  if (changed.length === 0) return { change: { candidate: loaded.lines }, gate: { receipt: "sync --blank-lines" } };
  const perRun = changed.map((run) => `L${run.start}–L${run.end}: ${run.lines} → 1`).join("\n");
  const report = `${snap.dryRun ? "preview: " : ""}collapse ${changed.length} blank run(s) in ## ${sectionName(ledger, "appendix")} to 1 line each\n${perRun}\n`;
  return { change: { candidate: lines }, gate: { receipt: `sync --blank-lines: collapsed ${changed.length} run(s)`, previewReceipt: `sync --blank-lines: collapse ${changed.length} run(s)`, report, extra: { blankRuns: changed } } };
};

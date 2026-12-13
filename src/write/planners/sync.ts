/**
 * The `sync` planners (round 73 Task 11):
 * - `--guide | --fix-tables | --titles`: rewrite the managed guide blocks, repair tables that lost their
 *   separator, and bring table summaries and body titles back in line.
 * - `--criteria-labels | --merge-nearby | --criteria-items [--drop-record]`: repair criteria labels and nearby
 *   criteria blocks in open bodies, and record (or drop) closed rows' criteria item boundaries.
 * - `--fix-hashes`: wrap W202 pinned-commit hashes in code spans where the text is editable prose, and say why
 *   each other one was skipped.
 * - `--expunged | --archive-lost | --blank-lines`: retire ids whose rows are gone, record pointers into a missing
 *   archive file as lost, and collapse blank runs in 附录. Each previews with `--dry-run` and applies with
 *   `--if-unchanged` once there is something to write (checked after the open, in the old order).
 */
import { err, type CliResult } from "../../cli-result.js";
import { findRow } from "../../ledger-read.js";
import { formatDiagnostics } from "../../cli-format.js";
import { bodyIdsOf, bodyBlocksFor } from "../../document-index.js";
import {
  parseLedger, type Diagnostic, APPENDIX_AUTO, archiveFramingSnapshot, archiveInventory, bodyBlocks, archivePayloadRange, htmlBlockLines, boundedRetirementList, expungedIds, formatIdRanges, formatRetirementIds, ID_MARKER_LIMIT, setIdMarker, skippedIds,
} from "../../ledger.js";
import {
  formatRow, guideBlockLines, insertLines, markerPair, removeLines, replaceCell, tableRange, unescapeCell, blockHasListItems, criteriaAliasRepair,
  endsInFence, insertBlock, labelBlock, mergeNearbyCriteria, relabelAdvice, type NearbyMerge, bodyVisibility, fencedLines,
} from "../../ledger-edit.js";
import { spliceLines } from "../../splice-lines.js";
import { spanText } from "../../ledger-read.js";
import { matchProgressCue } from "../../progress-matcher.js";
import type { NoInput, Planner, WritePlan, WriteSnapshot } from "../types.js";
import { clip, shellQuote, shortenNote } from "../../cli-text.js";
import { archivedCriteriaPointers } from "../../criteria-source.js";
import {
  criteriaCellFingerprint, criteriaItemsFromCell, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord, unprovenCriteriaItemsRecords, unprovenCutOffsets,
  type CriteriaItemsRecord,
} from "../../criteria-items-record.js";
import { joinDocument } from "../../io.js";
import { idText as idTextOf, IdSet, parseId } from "../../issue-id.js";
import { appendixIntroEnd } from "../../stray-appendix.js";
import { removeAppendixBlock, collapseBlankRuns } from "../../blank-lines.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "../../close-note-protection.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReason, hashSpans } from "../../hash-scan.js";
import { inCommentSpan } from "../../round-stamps.js";
import { commentOpenAtLineStart } from "../../scan.js";
import { basename } from "node:path";
import { archiveCopyFix, archiveHolders } from "../../archive-file.js";
import { reliedPointers } from "../../archive-edit-plans.js";
import { criteriaProjectionChanges, describeLostPointer, planArchiveLost } from "../../archive-lost.js";
import { checkParsedLedger, missingIdsNotes, registeredRemovedIds } from "../../ledger-check.js";
import { archivedCitations, missingProseReferences } from "../../ledger-search.js";
import { STATUS_BEGIN, STATUS_END, malformedStatusMessage, statusBlockLines } from "../../statuses.js";
import { needsPreview } from "../text.js";

export const planSyncGuide: Planner<NoInput> = (snap) => {
  const { loaded, ledger } = snap.source;
  const guideStart = "<!-- issuemd:guide:begin -->";
  const guideEnd = "<!-- issuemd:guide:end -->";
  const guide = ledger.sections.find(({ level, title }) => level === 2 && title === "怎么用");
  if (!guide) return err("issuemd sync --guide: the 怎么用 section is missing\n", 3);
  const pair = markerPair(loaded.lines, guideStart, guideEnd, { start: guide.line_start, end: guide.line_end });
  if (!pair) return err(`issuemd sync --guide: 「怎么用」 must contain exactly one ordered ${guideStart} / ${guideEnd} pair\n`, 3);

  const { statuses } = ledger;
  if (statuses.state === "default" && statuses.diagnosticLine === undefined) {
    return err("issuemd sync --guide: the 状态口径 section is missing\n", 3);
  }
  if (statuses.state === "default" || (statuses.state === "malformed" && statuses.problem.message === "expected one visible, ordered status marker pair")) {
    return err(`issuemd sync --guide: 「状态口径」 must contain exactly one ordered ${STATUS_BEGIN} / ${STATUS_END} pair\n`, 3);
  }
  if (statuses.state === "malformed") return err(`issuemd sync --guide: ${malformedStatusMessage(statuses)}\n`, 3);

  const statusRange = statuses.range;
  const rewrites = [
    { start: pair.begin + 1, end: pair.end, content: guideBlockLines() },
    { start: statusRange.begin, end: statusRange.end - 1, content: statusBlockLines(statuses.entries) },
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
  if (!index) return err("issuemd sync: the 索引 table is missing\n", 3);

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
        "Review the issue, use 'issuemd rename FILE ID <title>', then preserve the progress note with 'issuemd body FILE ID --append --body-file -'.\n",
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
    const listed = progress.map(({ id, oldSummary, title }) => `  #${id}  摘要: ${oldSummary}；正文标题: ${title}`).join("\n");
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
    const note = (summary: string) => `> **进展（来自旧表）**：${summary}`;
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
  const missing = ledger.blocks.filter((block) => !block.separator);
  let result = [...lines];
  for (const block of [...missing].sort((a, b) => b.line - a.line)) {
    const width = block.rows[0]!.length;
    const separator = `|${"---|".repeat(width)}`;
    const inLedgerTable = ledger.sections.some(
      (section) =>
        (section.title === "索引" || section.title === "已关闭") &&
        block.line > section.line_start &&
        block.line <= section.line_end,
    );
    // A short separator (the right number of `---` cells, wrong count) is the
    // case the parser flags as "missing separator". Replacing that row is the
    // only fix that does not leave a malformed data row behind.
    const second = block.rows[1];
    const isShortSeparator =
      second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    const needsHeader = inLedgerTable && block.rows[0]!.join(" | ") !== COLUMN_HEADERS[width];
    if (isShortSeparator) {
      result = insertLines(removeLines(result, block.line + 1, 1), block.line + 1, [separator]);
    } else if (needsHeader) {
      result = insertLines(result, block.line, [canonicalHeaderLine(width), separator]);
    } else {
      result = insertLines(result, block.line + 1, [separator]);
    }
  }
  return result;
}

function canonicalHeaderLine(width: number): string {
  return width === 4 ? formatRow(["#", "状态", "P", "摘要"]) : formatRow(["#", "状态", "P", "摘要", "判据"]);
}

const COLUMN_HEADERS: Record<number, string> = {
  4: "# | 状态 | P | 摘要",
  5: "# | 状态 | P | 摘要 | 判据",
};

const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

/** `notes` follow every result the commit makes. */
const withNotes = (notes: string) => (result: CliResult): CliResult => notes ? { ...result, stderr: result.stderr + notes } : result;

export const planSyncMergeNearby: Planner<NoInput> = (snap) => {
  const { loaded, ledger } = snap.source;
  const edits: { block: ReturnType<typeof bodyBlocks>[number]; edit: NearbyMerge }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const block = bodyBlocksFor(ledger, id)[0];
    if (!block) continue;
    const bodyLines = loaded.lines.slice(block.line - 1, block.end);
    const merged = mergeNearbyCriteria(bodyLines, block.line - 1);
    // One prose-shaped supplement must not block every other issue in the
    // ledger; name it and keep going, like `--criteria-labels` does.
    if ("error" in merged) {
      skipped.push(`#${id} ${merged.error}`);
      continue;
    }
    if (merged.edit && (merged.edit.removals.length > 0 || merged.edit.canonical)) edits.push({ block, edit: merged.edit });
  }
  const skippedNote = skipped.length ? `issuemd sync --merge-nearby: skipped ${skipped.join("; ")}\n` : "";
  if (edits.length === 0) return { change: { candidate: loaded.lines }, gate: {}, finish: withNotes(skippedNote) };

  let lines = [...loaded.lines];
  const receipts: string[] = [];
  // Apply from the bottom up so earlier line numbers stay valid.
  for (const { block, edit } of edits.sort((a, b) => b.block.line - a.block.line)) {
    const body = lines.slice(block.line - 1, block.end);
    // Remove from the bottom up first, then replace the canonical block, so
    // the canonical line numbers (computed before removal) stay valid.
    for (const { line, count } of [...edit.removals].sort((a, b) => b.line - a.line)) {
      body.splice(line - 1, count);
      // Collapse the separator the removed block left behind.
      if (body[line - 2]?.trim() === "" && body[line - 1]?.trim() === "") body.splice(line - 2, 1);
    }
    if (edit.canonical) spliceLines(body, edit.canonical.line - 1, edit.canonical.count, edit.canonical.lines);
    lines = [...lines.slice(0, block.line - 1), ...body, ...lines.slice(block.end)];
    const id = idTextOf(block.id);
    for (const { line, label, reason } of edit.removals) {
      const verb = reason === "merged" ? "merged" : reason === "pointer" ? "dropped pointer" : "dropped duplicate";
      // Report the absolute ledger line, like every other verb.
      receipts.push(`#${id} L${block.line + line - 1}: ${verb} **${label}**`);
    }
  }
  return {
    change: { candidate: lines },
    gate: { receipt: "sync --merge-nearby", report: `${receipts.join("\n")}\n` },
    finish: withNotes(skippedNote),
  };
};

type SyncCriteriaLabelsInput = { force: boolean; selected?: Set<string> };

export const planSyncCriteriaLabels: Planner<SyncCriteriaLabelsInput> = (snap, { force, selected }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  // The unscoped mode preserves its existing last-body behavior for repeated ids.
  const bodies = bodyIdsOf(ledger);
  const changes: { id: string; line: number; oldLabel: string; newLine: string }[] = [];
  const skipped: string[] = [];
  if (selected) {
    const ownership = new Map<string, number>();
    const shared = [];
    for (const row of ledger.rows.open) {
      if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
        for (const span of row.ids) shared.push(span);
        continue;
      }
      const id = spanText(row.ids[0]!);
      ownership.set(id, (ownership.get(id) ?? 0) + 1);
    }
    const otherOwners = new IdSet([
      ...shared,
      ...ledger.rows.closed.flatMap(({ ids }) => ids),
      ...ledger.unreadable.flatMap(({ ids }) => ids ?? []),
    ]);
    for (const id of selected) {
      if (ownership.get(id) === 1 && bodies.get(id)?.length === 1 && !otherOwners.has(parseId(id)!)) continue;
      const row = findRow(ledger, id);
      const why = row?.table === "closed" ? "is closed" : !row ? "is missing" : "needs one open row and one body";
      return err(`issuemd sync --criteria-labels: #${id} ${why}; nothing written\n`, 2);
    }
  }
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
      const merge = repair.reason?.startsWith("a canonical") ? `; merge it with issuemd sync ${shellQuote(file)} --merge-nearby` : "";
      const relabel = repair.qualified ? `; ${relabelAdvice(file, id, repair.qualified.label)}` : "";
      skipped.push(`#${id}: ${repair.reason ?? "nearby criteria labels need review"}${merge}${relabel}`);
      continue;
    }
    const candidate = repair.eligible;
    // Renaming prose that is not criteria-shaped would erase W261 and
    // promote a status sentence into the acceptance criteria (dogfood #104).
    const aliasBlock = labelBlock(bodyLines, candidate.line - body.line + 1, bodyLines.length, candidate.label);
    if (!blockHasListItems(aliasBlock) && !force) {
      skipped.push(`#${id}: the **${candidate.label}** block has no list items (prose is not criteria); write real criteria with ` +
        `issuemd criteria ${shellQuote(file)} ${id} --criteria-file - (--force renames the prose anyway)`);
      continue;
    }
    const source = loaded.lines[candidate.line - 1]!;
    const parsed = /^([ \t]{0,3})\*\*([^*]+)\*\*(.*)$/.exec(source);
    if (!parsed) continue;
    const colonInside = /[:：]\s*$/.test(parsed[2]!);
    const newLine = `${parsed[1]}**验收判据${colonInside ? "：" : ""}**${parsed[3]}`;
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
        `updated #${id} criteria label at L${line}: ${JSON.stringify(oldLabel)} → "验收判据"`).join("\n");
      return { ...result, stderr: `${result.stderr}${receipt}\n${skippedNote}` };
    },
  };
};

type SyncCriteriaItemsInput = { confirm: boolean; dropRecord: string | undefined };

/**
 * Heuristic splits describe what the cell *could* have been, not what it
 * was; a frame written from them would turn a guess into record truth
 * (independent review of #169). Preview lists the proposed items and the
 * snapshot; applying needs --confirm --if-unchanged, so the operator has
 * seen and accepted these exact boundaries. Without --confirm this is a
 * preview, exactly like --dry-run (#212/#233): the command runs it as one.
 */
export const planSyncCriteriaItems: Planner<SyncCriteriaItemsInput> = (snap, { confirm, dropRecord }) => {
  const { loaded, ledger } = snap.source;
  const inventory = inventoryCriteriaItemsRecords(ledger);
  if (dropRecord != null) return planDropRecord(snap, inventory, dropRecord, confirm);
  // A record the pre-#211 splitter wrote is fingerprint-valid, so nothing
  // here would replace it. Name it in the preview, and refuse --confirm while
  // it exists: applying other boundaries would look like "the ledger's items
  // are now verified" while a wrong split is still record truth (#211
  // criterion 3). The exit is --drop-record ID.
  const wrong = unprovenCriteriaItemsRecords(ledger).map(({ id, line, cell }) => {
    const offsets = unprovenCutOffsets(cell);
    return `wrong-split record #${id} (L${line}): cut at offset ${offsets.join(", ")} of '${clip(cell)}' is not a provable boundary; ` +
      `remove it with --drop-record ${id}`;
  });
  const recorded = new Map(inventory.records.map((record) => [record.id, record]));
  const replace: CriteriaItemsRecord[] = [];
  const create: { id: string; row: (typeof ledger.rows.closed)[number]; items: string[] }[] = [];
  const skipped: string[] = [];
  // A cell moved to the archive file is a short summary; its items are in
  // the frame (round 37 §6.3), so it never gets a record of its own.
  const moved = archivedCriteriaPointers(ledger);
  for (const row of ledger.rows.closed) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = `${row.ids[0]!.start}${row.ids[0]!.suffix}`;
    if (moved.has(id)) continue;
    const cell = criteriaItemsFromCell(row.criteria);
    const existing = recorded.get(id);
    if (existing) {
      if (criteriaCellFingerprint(row.criteria) !== existing.cell) {
        if (cell.items.length > 1) replace.push(existing);
        else skipped.push(`#${id} (L${row.line}): stale record, and the corrected cell has no provable split; remove it with --drop-record ${id}`);
      }
      continue;
    }
    if (cell.items.length > 1) create.push({ id, row, items: cell.items });
    else if (cell.joined) skipped.push(`#${id} (L${row.line}): cannot prove item boundaries in '${shortenNote(row.criteria)}'`);
  }
  const candidates = [
    ...replace.map((record) => ({ id: record.id, record: record as CriteriaItemsRecord | undefined, items: [] as string[] })),
    ...create.map(({ id, items }) => ({ id, record: undefined as CriteriaItemsRecord | undefined, items })),
  ];
  if (candidates.length === 0) {
    const notes = [...(skipped.length ? [`skipped ${skipped.join("; ")}`] : []), ...wrong];
    if (confirm && wrong.length > 0) {
      return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
    }
    // Nothing to record: a preview still says so with the snapshot (no next command: nothing to apply).
    const notesBeforeSnapshot = notes.map((line) => `issuemd sync --criteria-items: ${line}\n`).join("");
    return { change: { unchanged: { preview: snap.dryRun, diff: false, notesBeforeSnapshot, snapshotNote: true } }, gate: {} };
  }
  // The operator confirms these exact boundaries, so show the text, not a
  // count: a heuristic split must be read before it becomes record truth.
  const preview = [
    ...candidates.map(({ id, record, items }) => {
      const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
      const proposed = record ? criteriaItemsFromCell(row.criteria).items : items;
      return [`${record ? "replace" : "record"} #${id} from cell '${shortenNote(row.criteria, 80)}':`,
        ...proposed.map((item, index) => `  ${index + 1}. ${item}`)].join("\n");
    }),
    ...skipped.map((entry) => `skip ${entry}`),
    ...wrong,
  ].join("\n") + "\n";
  const previewOnly = snap.dryRun;
  if (!previewOnly && snap.context.gate?.ledger !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items: --confirm needs --if-unchanged ${snap.applyToken()} (the previewed state's S-I token)\n`, 2);
  }
  if (!previewOnly && wrong.length > 0) {
    return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists; nothing written:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }
  // Round 42 A4: records are joined by one blank; the edges' blanks are the
  // insertion point's job (insertBlock), so none is doubled.
  const today = snap.dates().today;
  const frames = candidates.flatMap(({ id, record, items: proposed }, index) => {
    const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
    const items = record ? criteriaItemsFromCell(row.criteria).items : proposed;
    return [...(index === 0 ? [] : [""]), ...serializeCriteriaItemsRecord(id, today, row.criteria, items)];
  });
  const priorRecords = candidates.flatMap(({ record }) => record ? [record] : []);
  const appendix = archiveInventory(ledger).appendices[0];
  let lines = loaded.lines;
  for (const record of [...priorRecords].sort((a, b) => b.start - a.start)) {
    lines = removeAppendixBlock(parseLedger(joinDocument(lines, loaded.doc)), record.start, record.end);
  }
  const fresh = parseLedger(lines.join("\n"));
  const target = archiveInventory(fresh).appendices[0];
  const at = target ? appendixIntroEnd(fresh) ?? target.line_start : appendix?.line_start;
  if (at != null) {
    lines = insertBlock(lines, at + 1, frames);
  } else {
    if (endsInFence(lines, true)) return err("issuemd sync --criteria-items: ledger ends inside an unclosed fence\n", 3);
    lines = [...lines, "", "## 附录", "", ...frames, "", APPENDIX_AUTO];
  }
  return {
    change: { candidate: lines },
    gate: {
      report: preview,
      receipt: `recorded criteria items for ${candidates.length} closed row(s)`,
      previewReceipt: `record criteria items for ${candidates.length} closed row(s)`,
      validateCandidate(candidate) {
        if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidate)) {
          return err("issuemd sync --criteria-items: refusing to write; existing archive framing would change\n", 3);
        }
        return undefined;
      },
    },
  };
};

function planDropRecord(
  snap: WriteSnapshot, inventory: ReturnType<typeof inventoryCriteriaItemsRecords>, idText: string, confirm: boolean,
): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const ownProblems = inventory.problems.filter((problem) => problem.id === idText);
  if (ownProblems.length > 0) {
    return err(`issuemd sync --criteria-items --drop-record: #${idText}'s record is malformed (${ownProblems.map((p) => `L${p.line}: ${p.message}`).join("; ")}); nothing written\n`, 3);
  }
  const previewOnly = snap.dryRun;
  const record = inventory.records.find((candidate) => candidate.id === idText);
  // Every result the commit (or the no-op) makes names the record's id.
  const finish = (result: CliResult): CliResult => result.meta ? { ...result, meta: { ...result.meta, id: idText } } : result;
  // A retry of an applied drop, guarded by the current snapshot, asks for the
  // state the ledger is already in: same answer as every other write verb.
  if (!record && confirm && snap.context.gate?.ledger === loaded.snapshot) {
    return { change: { unchanged: { preview: previewOnly, diff: false, snapshotNote: true } }, gate: {}, finish };
  }
  if (!record) return err(`issuemd sync --criteria-items --drop-record: no criteria items record for #${idText}; nothing written\n`, 2);
  const row = ledger.rows.closed.find((candidate) => candidate.ids.length === 1 && `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === idText);
  const fallback = row ? criteriaItemsFromCell(row.criteria).items : [];
  const preview = [
    `drop record #${idText} (L${record.start}-L${record.end}) with ${record.items.length} item(s):`,
    ...record.items.map((item, index) => `  ${index + 1}. ${item}`),
    row
      ? `after: #${idText} reads its cell '${clip(row.criteria)}' as ${fallback.length} item(s)`
      : `after: no closed row #${idText} uses this record`,
  ].join("\n") + "\n";
  if (!previewOnly && snap.context.gate?.ledger !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items --drop-record: --confirm needs --if-unchanged ${snap.applyToken()} (the previewed state's S-I token)\n`, 2);
  }
  return {
    change: { candidate: removeAppendixBlock(ledger, record.start, record.end) },
    gate: {
      report: preview,
      receipt: `#${idText} criteria items record dropped`,
      previewReceipt: `drop criteria items record for #${idText}`,
      validateCandidate(candidate) {
        const others = (inv: ReturnType<typeof inventoryCriteriaItemsRecords>) =>
          JSON.stringify(inv.records.filter((r) => r.id !== idText).map(({ id, cell, items }) => ({ id, cell, items })));
        const after = inventoryCriteriaItemsRecords(candidate);
        if (others(after) !== others(inventory) || after.records.some((r) => r.id === idText)) {
          return err("issuemd sync --criteria-items --drop-record: refusing to write; another record would change\n", 3);
        }
        return undefined;
      },
    },
    finish,
  };
}

type SyncFixHashesInput = { requireComplete: boolean };

export const planSyncFixHashes: Planner<SyncFixHashesInput> = (snap, { requireComplete }) => {
  const { loaded, ledger, warnings } = snap.source;
  const problem = hasCloseNoteSignatures(ledger.lines) ? inventoryCloseNotes(ledger).problems[0] : undefined;
  if (problem) return err(`issuemd sync --fix-hashes: W273 at L${problem.line}; repair close note history first\n`, 3);
  const lines = [...loaded.lines];
  const hashWarnings = warnings.filter(({ code }) => code === "W202");
  const fenced = fencedLines(lines, true);
  const visibility = bodyVisibility(lines, fenced);
  const rawHtml = htmlBlockLines(lines, fenced);
  // Whether a comment opened above is still open where a line starts: only
  // then is text before a `-->` comment text. One pass, on first need.
  let openAtStart: boolean[] | undefined;
  const continuesComment = (index: number) => lines[index]!.includes("-->") &&
    (openAtStart ??= commentOpenAtLineStart(lines, fenced))[index] === true;
  const repairRanges = hashRepairRanges(lines, fenced);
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
  for (const { section: archive } of archiveIndex.archives) {
    headings.add(archive.line_start);
    const range = archivePayloadRange(ledger, archive, fenced);
    if (!range) {
      for (let line = archive.line_start; line <= archive.line_end; line++) malformedArchiveLines.add(line);
    } else {
      for (let line = range.start; line <= range.end; line++) archivePayloadLines.add(line);
    }
  }

  const edits: { line: number; column: number; hash: string; id?: string; start: number; end: number }[] = [];
  const skipped: { line: number; column?: number; reason: string }[] = [];
  for (const warning of hashWarnings) {
    const line = lines[warning.line - 1] ?? "";
    const hash = /Possible pinned commit hash: ([0-9a-f]{7,40})/.exec(warning.message)?.[1];
    const span = hashSpans(line).find((candidate) => candidate.hash === hash &&
      Array.from(line.slice(0, candidate.start)).length + 1 === warning.column);
    if (!span) {
      skipped.push({ line: warning.line, column: warning.column, reason: "source span could not be resolved" });
      continue;
    }
    let reason: string | undefined;
    if (tableLines.has(warning.line)) reason = "parsed table cell; preserve table ids and syntax";
    else if (headings.has(warning.line)) reason = "managed or structural heading";
    else if (noteLines.has(warning.line) || hasCloseNoteSignatures([line])) reason = "frozen close note history";
    else if (malformedArchiveLines.has(warning.line)) reason = "malformed archive subtree is read-only";
    else if (archivePayloadLines.has(warning.line)) reason = "frozen archive payload";
    else if (hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) != null) {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges);
    }
    else if (rawHtml[warning.line - 1]) reason = "raw HTML block";
    else if (fenced[warning.line - 1]) reason = "fenced code";
    else if (visibility.hidden[warning.line - 1] || inCommentSpan(line, span.start + 1, continuesComment(warning.line - 1))) reason = "HTML comment text";
    else if (!editableBodyLines.has(warning.line) && !appendixLines.has(warning.line)) {
      reason = allBodyLines.has(warning.line) ? "body is not open" : "outside open bodies and appendix prose";
    } else {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) ?? hashRepairSkipReason(line, span);
    }
    if (reason) skipped.push({ line: warning.line, column: warning.column, reason });
    else edits.push({ line: warning.line, column: warning.column!, hash: span.hash, ...(warning.id ? { id: warning.id } : {}), start: span.start, end: span.end });
  }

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
  // Set by the gate's check of the candidate; every result reports it.
  let remaining = 0;
  return {
    change: { candidate: lines },
    gate: {
      ...(edits.length ? { receipt: "sync --fix-hashes" } : {}),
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
        ...edits.map(({ line, column, id, hash }) => `${wrapVerb} W202${id ? ` #${id}` : ""} at L${line}:${column}: ${hash}`),
        ...skipped.map(({ line, column, reason }) => `skipped W202 at L${line}${column == null ? "" : `:${column}`}: ${reason}`),
      ];
      const summary = `W202: wrapped ${edits.length}, skipped ${skipped.length}, remaining ${remaining}\n`;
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
  const badMarker = [...marker.problems, ...skippedIds(ledger).problems][0];
  if (badMarker) return err(`issuemd sync --expunged: E133 at L${badMarker.line}: ${badMarker.message}; repair it before retiring more ids; nothing written\n`, 3);
  const archive = snap.archive().archiveForCheck(false);
  if (archive && !archive.missing && (archive.problem || !archive.parsed || archive.parsed.problems.length > 0 || archive.parsed.tornTail != null)) {
    return err(`issuemd sync --expunged: cannot prove the retirement set with an unreadable or damaged archive${archive.name ? ` '${archive.name}'` : ""}; restore it first; nothing written\n`, 3);
  }
  const report = checkParsedLedger(ledger, file, archive ? { archive } : {});
  // Round 41 A9: ids W271 calls "registered, row removed" are retired too;
  // the same helper words them in check, so the two cannot disagree.
  const framed = archivedCitations(archive?.parsed, ledger.statuses.classOf).flatMap(({ ids }) => ids);
  const registeredRemoved = registeredRemovedIds(ledger, missingProseReferences(ledger, framed)).sort((a, b) => a - b);
  const missing = report.warnings.find(({ code }) => code === "W282")?.missingIds ?? [];
  const candidates = new Set([...missing, ...registeredRemoved]);
  const ids = selected ?? [...candidates].sort((a, b) => a - b);
  // A named id the scan did not find is a selection error, not a silent no-op.
  if (selected != null) {
    const outside = selected.filter((id) => !candidates.has(id));
    if (outside.length > 0) {
      return err(`issuemd sync --expunged: ${formatIdRanges(outside)} ${outside.length === 1 ? "is" : "are"} not a known gap (no W282 or registered row removed); nothing written\n`, 2);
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
  const before = [...marker.ids];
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
          `sources: W282 ${formatIdRanges(missing) || "(none)"}; registered row removed ${formatIdRanges(registeredRemoved) || "(none)"}\n` +
          `expunged marker: ${retirement.before || "(none)"} → ${retirement.after}\n`,
      } : {}),
    },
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
    return err(`issuemd sync --archive-lost: ${prepared.refusal}; --archive-lost only applies when the archive file is missing (see 'issuemd check' W278). Nothing written\n`, 3);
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
    gate: { receipt, previewReceipt: `sync --archive-lost: record ${plan.lost.length} pointer(s) into ${name} as lost`, report, extra, archivedMarkers: { allowDrop: plan.allowDrop }, lostNotes: plan.lostNotes },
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
  return { change: { candidate: lines }, gate: { receipt: `sync --blank-lines: collapsed ${changed.length} run(s)`, previewReceipt: `sync --blank-lines: collapse ${changed.length} run(s)`, report, extra: { blankRuns: changed } } };
};

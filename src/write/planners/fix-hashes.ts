/**
 * `sync --fix-hashes`: wrap W202 pinned-commit hashes in code spans where the
 * text is editable prose or an issue's title, and say why each other one was
 * skipped.
 */
import { err } from "../../cli-result.js";
import { findRow } from "../../ledger-read.js";
import { AMBIGUOUS_APPENDIX_SEE, archiveInventory, bodyBlocks, archivePayloadRange, writableAppendix } from "../../ledger.js";
import { bodyVisibility } from "../../ledger-edit.js";
import type { Planner } from "../types.js";
import { idText, IdSet } from "../../issue-id.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "../../close-note-protection.js";
import { closeNoteProblemName, closeNoteProblemText, damagedHistoryStart, inventoryCloseNotes } from "../../close-notes.js";
import { diagnosticHashSpans, hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReasonFromFacts, lineRepairFacts, wrapHashes } from "../../hash-scan.js";
import { type LineEdit, renameEdits } from "../../edit-plan.js";
import { perIdRefusal } from "../refusals.js";
import { inCommentSpan } from "../../round-stamps.js";
import { bodyFences, commentCloseAt, commentOpenAtLineStart, structuralFences } from "../../scan.js";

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
  const rowsOf = new Map<string, number>();
  for (const { line, ids: [id, ...more] } of [...ledger.rows.open, ...ledger.rows.closed]) {
    if (!id || more.length) continue;
    titleLines.set(line, idText(id));
    rowsOf.set(idText(id), (rowsOf.get(idText(id)) ?? 0) + 1);
  }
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
    if (!found || perIdRefusal("sync", id, found) || rowsOf.get(id) !== 1) return "the title is not one table row's";
    const { summary } = found.row;
    const wrapped = wrapHashes(summary);
    if ("reason" in wrapped) return wrapped.reason;
    // The scan reads code spans across lines; the title alone has none to add.
    if (wrapped.text === summary) return "already in code; an unpaired backtick above it hides that from the scan";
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

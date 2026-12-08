/**
 * `sync --fix-hashes` (round 73 Task 11): wrap W202 pinned-commit hashes in
 * code spans where the text is editable prose, and say why each other one
 * was skipped.
 *
 * @internal
 */
import { err } from "../../cli-result.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "../../close-note-protection.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReason, hashSpans } from "../../hash-scan.js";
import { IdSet } from "../../issue-id.js";
import { archiveInventory, archivePayloadRange, bodyBlocks, htmlBlockLines } from "../../ledger.js";
import { bodyVisibility, fencedLines } from "../../ledger-edit.js";
import { inCommentSpan } from "../../round-stamps.js";
import type { Planner } from "../types.js";

export type SyncFixHashesInput = { requireComplete: boolean };

export const planSyncFixHashes: Planner<SyncFixHashesInput> = (snap, { requireComplete }) => {
  const { loaded, ledger, warnings } = snap.source;
  const problem = hasCloseNoteSignatures(ledger.lines) ? inventoryCloseNotes(ledger).problems[0] : undefined;
  if (problem) return err(`issuemd sync --fix-hashes: W273 at L${problem.line}; repair close note history first\n`, 3);
  const lines = [...loaded.lines];
  const hashWarnings = warnings.filter(({ code }) => code === "W202");
  const fenced = fencedLines(lines, true);
  const visibility = bodyVisibility(lines, fenced);
  const rawHtml = htmlBlockLines(lines, fenced);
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
    else if (visibility.hidden[warning.line - 1] || inCommentSpan(line, span.start + 1)) reason = "HTML comment text";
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

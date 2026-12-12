import { appendixBlankLines, collapseDeletionBlanks } from "./blank-lines.js";
import { bodyBlocksFor } from "./document-index.js";
import { resolveExpungeDestination, targetSha256 } from "./expunge-destination.js";
import { expungeEvidence } from "./expunge-evidence.js";
export { resolveExpungeDestination };
/**
 * Round 40 C (spec §3.1, §3.2, §11 B1/B2/S1/S5; dogfood #246): `expunge`
 * moves closed single-id table rows out of the ledger into a plain Markdown
 * file and records their ids in the `<!-- issuemd:expunged: … -->` marker.
 *
 * The id's ledger-side attachments go with it (controller ruling on Task 2):
 * its body/criteria pointer lines, evidence pointers outside any body, its
 * close-note frames and close-note pointer block, its criteria items record
 * and its kept-body archive in 附录. Each is copied verbatim into the target
 * under `## Attachments of #ID`, one fenced block per contiguous run.
 * Frames in `<stem>.archive.md` stay there as history.
 *
 * The target is plain Markdown (spec §9 item 2): `# Expunged rows from
 * <ledger>`, a blank line, the ledger's closed-table header and separator,
 * the rows (byte for byte), then the attachment sections. There is no
 * read-back verb.
 *
 * `planExpunge` is pure: gates and the candidate ledger lines.
 * `prepareExpungeTarget` checks the target outside the lock;
 * `publishExpungeTarget` writes it under the ledger lock with the archive
 * file's protections (no symlinks, one link, the ledger's device, whole-file
 * atomic replace guarded by the bytes read, read-back).
 */
import { randomUUID } from "node:crypto";
import { accessSync, closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { archiveHeaderLedger, directoryEntries, fileId, type ArchiveRead } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { expungedDestination } from "./expunge-to.js";
import { fsyncDir, fsyncFile, readBytesNoFollow, testStage, writeBufferAtomically } from "./io.js";
import { compareIds, idText, parseId, parseIds, spanCovers, SPLIT_ID_LIMIT, type IdSpan } from "./issue-id.js";
import {
  archiveFramingSnapshot, archiveInventory, archivedPointers, archivePayloadSnapshot, bodyBlocks, expungedIds, inPlaceMarkers, isLedger, lostRecordLines, lostRecordOwner,
  mergeTargetOf, parseArchivedMarker, POINTER_LABEL_LINE, prunableArchive, setIdMarker, splitCells, strayEvidenceMarkers, type LedgerRow, type parseLedger,
} from "./ledger.js";
import { findRow, spanText } from "./ledger-read.js";
import { unifiedDiff } from "./write.js";

type Ledger = ReturnType<typeof parseLedger>;
type Range = { start: number; end: number };
type ExpungeRefusal = { error: string; code: 1 | 2 | 3; expungedTo?: string; notes?: string[] };
/** One id's removed ledger lines: each chunk is one contiguous run, verbatim. */
export type Attachment = { id: string; chunks: string[][] };
type ExpungePlan = {
  /** The candidate ledger: rows and attachments deleted, expunged marker updated (high-water written if absent). */
  lines: string[];
  /** The ids, ascending, as the receipt names them. */
  ids: string[];
  /** The removed rows' raw lines, in ledger order. */
  rows: string[];
  /** The closed table's header and separator lines, verbatim. */
  header: string[];
  /** Attachments per id, in ledger order; ids without any are left out. */
  attachments: Attachment[];
  /** 1-based source line ranges the attachments occupied (for the write gates' allow-lists). */
  removed: Range[];
};

/**
 * Gate every id, then build the candidate. An id may already be in the
 * expunged marker while its row is still there (a crash between the target
 * write and the ledger write, or a hand edit): it is expunged again and the
 * marker stays as it is. An id with no row that the marker names is "already
 * expunged" (exit 2).
 */
export function planExpunge(ledger: Ledger, file: string, ids: readonly string[], readArchive: () => ArchiveRead): ExpungePlan | ExpungeRefusal {
  const marker = expungedIds(ledger);
  if (marker.problems.length > 0) {
    const at = marker.problems.map(({ line }) => `L${line}`).join(", ");
    return { error: `E133 at ${at}: the expunged id marker cannot be read; repair it before expunging more ids`, code: 3 };
  }
  const wanted = [...new Set(ids)];
  const rows = new Map<number, { id: string; line: number }>();
  for (const given of wanted) {
    const parsed = parseId(given);
    if (!parsed) return { error: `'${given}' is not an issue id`, code: 2 };
    if (parsed.suffix) {
      return { error: `#${given} has a suffix; the expunged marker records whole numbers only, so suffixed ids cannot be expunged`, code: 2 };
    }
    const id = String(parsed.start);
    if ([...rows.values()].some((row) => row.id === id)) continue;
    const found = findRow(ledger, id);
    if (!found) {
      if (marker.ids.has(parsed.start)) {
        const { path, suffix, notes } = expungedDestination(ledger, parsed.start);
        return { error: `#${id} is already expunged${suffix}; nothing to do`, code: 2, expungedTo: path, notes };
      }
      return { error: `no such issue: ${id}`, code: 1 };
    }
    if (found.table === "open") {
      return { error: `#${id} is open; only closed rows can be expunged. Choose the appropriate closed status and preview closing it (see issuemd close --help)`, code: 2 };
    }
    if (found.inRange || found.row.ids.length !== 1) {
      const what = found.row.ids.length > 1 ? `shares a row with other ids (${found.row.ids.map(spanText).join(", ")})` : `is inside the range ${spanText(found.span)}`;
      return { error: `#${id} ${what}; expunge takes single-id rows. Split the row first: issuemd split ${file} ${id}`, code: 2 };
    }
    rows.set(found.row.line, { id, line: found.row.line });
  }
  const ordered = [...rows.values()].sort((left, right) => left.line - right.line);
  const mergeRefusal = danglingMergeRefusal(ledger, ordered);
  if (mergeRefusal) return { error: mergeRefusal, code: 2 };
  const evidence = expungeEvidence(ledger, new Set(ordered.map(({ id }) => id)), readArchive);
  if (typeof evidence === "string") return { error: evidence, code: 3 };
  const notes = inventoryCloseNotes(ledger);
  if (notes.problems.length > 0) {
    const at = notes.problems.slice(0, 3).map(({ line }) => `L${line}`).join(", ");
    return { error: `the close-note history is damaged (W273 at ${at}); repair it before expunging, so the move can be proven`, code: 3 };
  }
  // Each id's attachments: refusals first, then the line ranges.
  const owned: { id: string; range: Range }[] = evidence;
  const blocked: string[] = [];
  for (const { id } of ordered) {
    const found = attachmentRanges(ledger, notes, id);
    if ("refusal" in found) blocked.push(`#${id} cannot be expunged: it ${found.refusal}`);
    else owned.push(...found.ranges.map((range) => ({ id, range })));
  }
  if (blocked.length > 0) return { error: `${blocked.join(". ")}. The row stays`, code: 3 };
  owned.sort((left, right) => left.range.start - right.range.start);
  for (let index = 1; index < owned.length; index++) {
    const previous = owned[index - 1]!;
    const current = owned[index]!;
    if (current.range.start > previous.range.end) continue;
    if (current.id !== previous.id) {
      return { error: `#${current.id}'s attachments overlap #${previous.id}'s at L${current.range.start}; nothing can be moved safely`, code: 3 };
    }
    previous.range = { start: previous.range.start, end: Math.max(previous.range.end, current.range.end) };
    owned.splice(index--, 1);
  }
  const attachments: Attachment[] = [];
  for (const { id } of ordered) {
    const own = owned.filter((entry) => entry.id === id).map(({ range }) => range);
    // Contiguous runs of one id become one chunk.
    const merged: Range[] = [];
    for (const range of own) {
      const last = merged.at(-1);
      if (last && range.start === last.end + 1) last.end = range.end;
      else merged.push({ ...range });
    }
    if (merged.length > 0) attachments.push({ id, chunks: merged.map(({ start, end }) => ledger.lines.slice(start - 1, end)) });
  }

  const drop = deletionMask(ledger, owned.map(({ range }) => range));
  for (const { line } of ordered) drop[line - 1] = true;
  const lines = ledger.lines.filter((_, index) => !drop[index]);
  const added = ordered.map(({ id }) => Number(id)).filter((id) => !marker.ids.has(id));
  // Only a new id changes the marker: a rerun after a crash leaves it byte for byte.
  const candidate = added.length > 0 ? setIdMarker(lines, ledger, "expunged", [...marker.ids, ...added]) : lines;
  const closed = ledger.sections.find((section) => section.level === 2 && section.title === "已关闭")!;
  const table = ledger.blocks.find((block) => block.line > closed.line_start && block.line <= closed.line_end)!;
  return {
    lines: candidate,
    ids: [...ordered].sort((left, right) => Number(left.id) - Number(right.id)).map(({ id }) => id),
    rows: ordered.map(({ line }) => ledger.lines[line - 1]!),
    header: [ledger.lines[table.line - 1]!, ledger.lines[table.line]!],
    attachments,
    removed: owned.map(({ range }) => range),
  };
}

/** Delete only owned attachments and collapse their adjacent appendix separators. */
function deletionMask(ledger: Ledger, ranges: readonly Range[]): boolean[] {
  const drop = ledger.lines.map(() => false);
  for (const { start, end } of ranges) for (let line = start; line <= end; line++) drop[line - 1] = true;
  collapseDeletionBlanks(drop, appendixBlankLines(ledger), undefined, ledger.lines);
  return drop;
}

/**
 * Round 42 A2 (#276): a closed `并入 #N` row that STAYS must not lose its
 * target to this expunge. Only newly dangling relationships count — a target
 * no row held before was already W210 and is not this move's doing. The check
 * is `spanCovers` over the remaining rows' ids (no enumeration), so a range
 * row that still holds N keeps it alive. Named at most five, then the count.
 */
function danglingMergeRefusal(ledger: Ledger, removed: readonly { line: number }[]): string | undefined {
  const removedLines = new Set(removed.map(({ line }) => line));
  // Only closed rows can be expunged (checked above), so open rows all stay.
  const remainingClosed = ledger.rows.closed.filter((row) => !removedLines.has(row.line));
  const remaining = [...ledger.rows.open, ...remainingClosed];
  const holders = [...ledger.rows.open, ...ledger.rows.closed];
  const covered = (rows: readonly LedgerRow[], id: IdSpan) => rows.some((row) => row.ids.some((span) => spanCovers(span, id)));
  const dangling = remainingClosed
    .filter((row) => row.status === "并入")
    .flatMap((row) => {
      const target = mergeTargetOf(row);
      return target && covered(holders, target) && !covered(remaining, target) ? [{ row, target }] : [];
    });
  if (dangling.length === 0) return undefined;
  // Most affected target first, then by target id, then by the dependent row.
  const affected = new Map<string, number>();
  for (const { target } of dangling) affected.set(idText(target), (affected.get(idText(target)) ?? 0) + 1);
  dangling.sort((left, right) =>
    affected.get(idText(right.target))! - affected.get(idText(left.target))! ||
    compareIds(left.target, right.target) || left.row.line - right.row.line);
  const named = dangling.slice(0, 5).map(({ row, target }) => {
    const merged = idText(target);
    // The hint must be a valid command for the shape it names (not a promise
    // that split's own limits accept this row). A single plain id goes with
    // "add"; a plain multi-id row has a one-step `split`; a suffixed member or
    // a row wider than split takes has only the manual route.
    const only = row.ids[0]!;
    const plain = row.ids.length === 1 && only.start === only.end && only.suffix === "";
    const members = row.ids.reduce((total, span) => total + (span.end - span.start + 1), 0);
    const splittable = row.ids.every((span) => span.suffix === "") && members <= SPLIT_ID_LIMIT;
    const remedy = plain
      ? `add ${idText(only)} to the ids, or keep ${merged}`
      : splittable
        ? `split ${row.ids.map(spanText).join(", ")} first (issuemd split FILE ${idText(only)}), then expunge it with the target, or keep ${merged}`
        : `split the source row into plain single ids by hand, then expunge it with the target, or keep #${merged}`;
    return `#${idText(only)} is merged into #${merged}; expunging #${merged} would leave it dangling (W210); ${remedy}`;
  });
  if (dangling.length > 5) named.push(`… and ${dangling.length - 5} more`);
  return named.join("\n  ");
}

/** One id's attachment line ranges, or why it cannot be expunged (spec §11 S1 as ruled for Task 2). */
function attachmentRanges(ledger: Ledger, notes: ReturnType<typeof inventoryCloseNotes>, id: string): { ranges: Range[] } | { refusal: string } {
  const at = (lines: number[]) => lines.map((line) => `L${line}`).join(", ");
  const body = bodyBlocksFor(ledger, id);
  if (body.length > 0) {
    return { refusal: `still has a body under ## 正文 (${at(body.map(({ line }) => line))}); a closed issue's body belongs in 附录 or the archive file — repair it by hand first` };
  }
  const ranges: Range[] = [];
  const inventory = archiveInventory(ledger);
  if (inventory.archives.some((archive) => archive.id === id) || inventory.hiddenArchives.some((hidden) => hidden.id === id)) {
    const kept = prunableArchive(ledger, id);
    if (kept.refusal) {
      const where = kept.refusal.lines.length ? ` (${at(kept.refusal.lines)})` : "";
      return { refusal: `has a kept body in 附录 whose bounds cannot be proven: ${kept.refusal.reason}${where}` };
    }
    ranges.push({ start: kept.target.start, end: kept.target.end });
  }
  const inKept = (line: number) => ranges.some(({ start, end }) => line >= start && line <= end);
  for (const pointer of archivedPointers(ledger)) if (pointer.id === id) ranges.push({ start: pointer.line, end: pointer.line });
  // Evidence pointers of this id outside its kept body: only stray ones
  // outside every body may go (one inside another issue's body is that issue's text).
  const bodies = bodyBlocks(ledger);
  const evidence = [...inPlaceMarkers(ledger), ...strayEvidenceMarkers(ledger)]
    .filter((marker) => marker.kind === "evidence" && marker.id === id && !inKept(marker.line));
  for (const line of [...new Set(evidence.map((marker) => marker.line))]) {
    if (bodies.some((block) => line > block.line && line <= block.end)) {
      return { refusal: `has an evidence pointer inside another issue's body (L${line}); move it by hand first` };
    }
    const next = parseArchivedMarker(ledger.lines[line] ?? "");
    const sameBlock = next?.kind === "evidence" && next.id === id;
    const label = POINTER_LABEL_LINE.test(ledger.lines[line - 2] ?? "") &&
      (sameBlock || !(ledger.lines[line] ?? "").startsWith("<!-- issuemd:archived "));
    ranges.push({ start: label ? line - 1 : line, end: line });
  }
  for (const record of inventoryCriteriaItemsRecords(ledger).records) if (record.id === id) ranges.push({ start: record.start, end: record.end });
  for (const note of notes.notes) if (note.id === id) ranges.push({ start: note.start, end: note.end });
  for (const pointer of notes.pointers) {
    if (pointer.id !== id) continue;
    // The block's `**外移记录**` label sits above its first marker only.
    const label = pointer.labelled && POINTER_LABEL_LINE.test(ledger.lines[pointer.line - 2] ?? "");
    ranges.push({ start: label ? pointer.line - 1 : pointer.line, end: pointer.line });
  }
  // Round 41 J2: the id's lost-record lines (sync --archive-lost) go with it.
  for (const record of lostRecordLines(ledger)) {
    if (lostRecordOwner(record) === id && !inKept(record.line)) ranges.push({ start: record.line, end: record.line });
  }
  return { ranges: ranges.sort((left, right) => left.start - right.start) };
}

/**
 * The write gates' allow-list proof (controller ruling): apart from the
 * expunged ids' rows and attachments, nothing the ledger manages may change —
 * other ids' body/criteria/evidence/section pointers, criteria items records,
 * close notes and note pointers, and kept-body archives. Close notes are also
 * proved by `closeNotesPreserved(…, expunged)` in the commit gate. Preamble
 * metadata (the expunged marker and destination records) can change.
 */
export function expungeConservationProblem(before: Ledger, after: Ledger, plan: Pick<ExpungePlan, "ids" | "removed">): string | undefined {
  const ids = new Set(plan.ids);
  const removedLine = (line: number) => plan.removed.some(({ start, end }) => line >= start && line <= end);
  const bag = (items: string[]) => items.sort().join("\n");
  const pointers = (ledger: Ledger, filter: (line: number, id: string) => boolean) => bag([
    ...archivedPointers(ledger).filter(({ line, id }) => filter(line, id)).map(({ line }) => ledger.lines[line - 1]!),
    ...inPlaceMarkers(ledger).filter(({ line, id }) => filter(line, id)).map(({ line }) => ledger.lines[line - 1]!),
    ...strayEvidenceMarkers(ledger).filter(({ line, id }) => filter(line, id)).map(({ line }) => `stray ${ledger.lines[line - 1]!}`),
    // Round 41 J2: another id's lost-record lines stay exactly as they were.
    ...lostRecordLines(ledger).filter((record) => filter(record.line, lostRecordOwner(record) ?? "")).map(({ text }) => `lost ${text}`),
  ]);
  if (pointers(before, (line, id) => !removedLine(line) && !ids.has(id)) !== pointers(after, () => true)) return "another id's archive pointers would change";
  const records = (ledger: Ledger, keep: (id: string) => boolean) => JSON.stringify(inventoryCriteriaItemsRecords(ledger).records
    .filter((record) => keep(record.id)).map(({ start, end }) => ledger.lines.slice(start - 1, end)));
  if (records(before, (id) => !ids.has(id)) !== records(after, () => true)) return "another id's criteria items record would change";
  const notes = (ledger: Ledger, keep: (id: string) => boolean) => {
    const inventory = inventoryCloseNotes(ledger);
    return JSON.stringify([
      inventory.notes.filter((note) => keep(note.id)).map(({ start, end }) => ledger.lines.slice(start - 1, end)),
      inventory.pointers.filter((pointer) => keep(pointer.id)).map(({ key, sha16 }) => `${key} ${sha16}`),
    ]);
  };
  if (notes(before, (id) => !ids.has(id)) !== notes(after, () => true)) return "another id's close notes would change";
  if (archivePayloadSnapshot(before, ids) !== archivePayloadSnapshot(after) || archiveFramingSnapshot(before, ids) !== archiveFramingSnapshot(after)) {
    return "another kept-body archive's payload or framing would change";
  }
  if (plan.ids.some((id) => archiveInventory(after).archives.some((archive) => archive.id === id))) return "an expunged id's kept body would remain";
  return undefined;
}

/** The fence for one chunk: backticks, one longer than any backtick run in it (at least three). */
function fenceFor(chunk: readonly string[]): string {
  let longest = 0;
  for (const line of chunk) for (const run of line.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** One id's section in the target, without the separating blank line before it; ends with `\n`. */
function attachmentSection({ id, chunks }: Attachment): string {
  return `## Attachments of #${id}\n\n` + chunks.map((chunk) => {
    const fence = fenceFor(chunk);
    return `${fence}\n${chunk.join("\n")}\n${fence}`;
  }).join("\n\n") + "\n";
}


// ---- the target file ---------------------------------------------------

export type PreparedTarget = {
  /** The path as given (for messages and the receipt). */
  shown: string;
  path: string;
  /** Destination relative to the real ledger directory, with parent aliases resolved. */
  recordedPath: string;
  parent: { dev: number; ino: number };
  /** Bytes read, or "absent". */
  sha: string;
  current?: { raw: Buffer; dev: number; ino: number };
  /** A crash between link() and unlink(tmp) on creation left this second name; it is removed under the lock. */
  recoverTmp?: string;
  /** The bytes after the write; equal to `current.raw` when every row and attachment is already there. */
  next: Buffer;
  appendedRows: number;
  appendedAttachments: number;
  addedBytes: number;
  mode: number;
};

// The same digest the preview token binds (expunge-destination.ts).
const sha256Hex = targetSha256;

/** Resolve the destination independently of whether its final file exists. */

/**
 * Everything a target write can check before the lock (spec §11 B1): the path
 * is not the ledger, not an archive file and not another ledger; it is a
 * regular single-link file on the ledger's device (or absent, in an existing
 * directory on that device); an existing file has the same closed-table
 * header in its first table. Missing rows go at the end of that table,
 * missing attachment sections at the end of the file; everything already
 * there stays byte for byte, and a row or section already there is not
 * written twice (a crash rerun, spec §11 B1).
 */
export function prepareExpungeTarget(
  ledgerPath: string, target: string, header: readonly string[], rows: readonly string[], attachments: readonly Attachment[] = [],
): PreparedTarget | { refusal: string; code: 2 | 3 } {
  const ledger = lstatSync(ledgerPath);
  const ledgerReal = realpathSync(ledgerPath);
  const destination = resolveExpungeDestination(target);
  if ("refusal" in destination) return destination;
  const { path, dir, dirStat } = destination;
  let sameAsLedger = path === ledgerReal;
  try {
    sameAsLedger ||= realpathSync(path) === ledgerReal;
  } catch {
    // Absent: compared by its directory's real path above.
  }
  if (sameAsLedger) return { refusal: `--to '${target}' is the ledger itself; name a separate Markdown file`, code: 2 };
  if (/\.archive\.md$/i.test(basename(path))) {
    return { refusal: `--to '${target}' is an archive file (*.archive.md), which holds issuemd frames; name a plain Markdown file`, code: 2 };
  }
  let read: ReturnType<typeof readBytesNoFollow>;
  try {
    read = readBytesNoFollow(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTREG") return { refusal: `--to '${target}' is not a regular file (a symbolic link or special file); issuemd will not write it`, code: 3 };
    if (code === "EACCES" || code === "EPERM") return { refusal: `cannot read --to '${target}': ${code}`, code: 2 };
    throw error;
  }
  const relativePath = relative(dirname(ledgerReal), path);
  if (isAbsolute(relativePath)) return { refusal: "--to must be expressible relative to the ledger's directory", code: 2 };
  // The record is ledger text, read on every platform: "/"-separated, as on
  // POSIX (where sep is "/" and this changes nothing), never "..\\x" (round 74).
  const recordedPath = relativePath.split(sep).join("/");
  const mode = ledger.mode & 0o7777;
  const rowBlock = rows.join("\n") + "\n";
  const sections = attachments.map(attachmentSection);
  if (!read) {
    if (dirStat.dev !== ledger.dev) return { refusal: `--to '${target}' is on another device than the ledger`, code: 3 };
    try {
      accessSync(dir, constants.W_OK);
    } catch (error) {
      return { refusal: `cannot create --to '${target}': ${(error as NodeJS.ErrnoException).code ?? "EACCES"}: the directory '${dir}' is not writable`, code: 2 };
    }
    const next = Buffer.from(`# Expunged rows from ${basename(ledgerReal)}\n\n${header.join("\n")}\n${rowBlock}` + sections.map((section) => `\n${section}`).join(""));
    return { shown: target, path, recordedPath, parent: dirStat, sha: "absent", next, appendedRows: rows.length, appendedAttachments: sections.length, addedBytes: next.length, mode };
  }
  const { raw, stat } = read;
  const text = raw.toString("utf8");
  if (archiveHeaderLedger(text) !== undefined) {
    return { refusal: `--to '${target}' is an archive file, which holds issuemd frames; name a plain Markdown file`, code: 2 };
  }
  if (isLedger(text)) return { refusal: `--to '${target}' is an issuemd ledger (it has ## 索引, ## 已关闭 and ## 正文); name a plain Markdown file`, code: 2 };
  if (stat.dev !== ledger.dev) return { refusal: `--to '${target}' is on another device than the ledger`, code: 3 };
  let recoverTmp: string | undefined;
  if (stat.nlink === 2) {
    const ino = fileId(path);
    const twins = directoryEntries(dir).filter((entry) => entry.ino === ino && entry.name !== basename(path));
    if (twins.length === 1 && /^\.issuemd-[^/]*\.tmp$/.test(twins[0]!.name)) recoverTmp = join(dir, twins[0]!.name);
  }
  if (stat.nlink !== 1 && !recoverTmp) {
    return { refusal: `--to '${target}' has ${stat.nlink - 1} other hard link(s); issuemd will not append to a shared file`, code: 3 };
  }
  try {
    accessSync(path, constants.W_OK);
  } catch (error) {
    return { refusal: `cannot write --to '${target}': ${(error as NodeJS.ErrnoException).code ?? "EACCES"}`, code: 2 };
  }
  if (!Buffer.from(text, "utf8").equals(raw) || text.includes("\r") || text.startsWith("﻿")) {
    return { refusal: `--to '${target}' is not LF-only UTF-8 without a BOM; issuemd appends only to files it can keep byte for byte`, code: 3 };
  }
  const finalNewline = text.endsWith("\n");
  const lines = (finalNewline ? text.slice(0, -1) : text).split("\n");
  const generatedOwner = /^# Expunged rows from (.+)$/.exec(lines[0] ?? "")?.[1];
  if (generatedOwner !== undefined && generatedOwner !== basename(ledgerReal)) {
    return { refusal: `--to '${target}' belongs to another ledger ('${generatedOwner}'); name a different file`, code: 3 };
  }
  const headerAt = generatedOwner !== undefined ? 2 : lines.findIndex((line) => line.trimStart().startsWith("|"));
  const found = headerAt < 0 || headerAt + 1 >= lines.length ? undefined : [lines[headerAt]!, lines[headerAt + 1]!];
  if (!found || found[0] !== header[0] || found[1] !== header[1]) {
    return {
      refusal: `--to '${target}' exists but its first table header is not the closed table's (${header[0]}); ` +
        "append to a file earlier expunges of this ledger wrote, or name a new file",
      code: 3,
    };
  }
  let tableEnd = headerAt + 1;
  while (tableEnd + 1 < lines.length && lines[tableEnd + 1]!.trimStart().startsWith("|")) tableEnd++;
  // An interrupted publication can only be resumed from the exact planned row.
  // A matching id in another row isn't a de-duplication key for different bytes.
  const present = new Set<string>();
  const wanted = new Map(rows.map((row) => [parseIds(splitCells(row)[0]!)![0]!.start, row]));
  const sorted = [...wanted.keys()].sort((a, b) => a - b);
  for (const line of lines.slice(headerAt + 2, tableEnd + 1)) {
    for (const id of parseIds(splitCells(line)[0] ?? "") ?? []) {
      if (id.suffix) continue;
      let lo = 0, hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid]! < id.start) lo = mid + 1;
        else hi = mid;
      }
      const first = sorted[lo];
      if (first == null || first > id.end) continue;
      if (wanted.get(first) !== line || present.has(line)) {
        return { refusal: `--to '${target}' already has a conflicting or duplicate row for #${first}; name a different file`, code: 3 };
      }
      present.add(line);
    }
  }
  const fresh = rows.filter((row) => !present.has(row));
  const existing = attachmentSections(lines.slice(tableEnd + 1));
  const hasAttachment = new Set(attachments.map(({ id }) => id));
  for (const [id, row] of wanted) {
    if (existing.has(String(id)) !== (present.has(row) && hasAttachment.has(String(id)))) {
      return { refusal: `--to '${target}' has an incomplete row and attachment pair for #${id}; name a different file`, code: 3 };
    }
  }
  const withRows = fresh.length === 0 ? text
    : [...lines.slice(0, tableEnd + 1), ...fresh, ...lines.slice(tableEnd + 1)].join("\n") + (finalNewline || tableEnd + 1 >= lines.length ? "\n" : "");
  let next = withRows;
  let appendedAttachments = 0;
  for (const [index, section] of sections.entries()) {
    const already = existing.get(attachments[index]!.id);
    if (already?.length === 1 && already[0] === section) continue;
    if (already) {
      return {
        refusal: `--to '${target}' already has a '## Attachments of #${attachments[index]!.id}' section with other content; ` +
          "it was edited since an earlier expunge wrote it, or belongs to another ledger. Name a new file",
        code: 3,
      };
    }
    next += (next.endsWith("\n") || next === "" ? "" : "\n") + `\n${section}`;
    appendedAttachments++;
  }
  const bytes = Buffer.from(next, "utf8");
  return {
    shown: target, path, recordedPath, parent: dirStat, sha: sha256Hex(raw), current: { raw, dev: stat.dev, ino: stat.ino }, next: bytes, ...(recoverTmp ? { recoverTmp } : {}),
    appendedRows: fresh.length, appendedAttachments, addedBytes: bytes.length - raw.length, mode,
  };
}

/**
 * The `## Attachments of #ID` sections after the target's table, keyed by id:
 * only headings at the start of a line and outside every fence count, so a
 * section quoted inside another id's attachment is text. Each section runs to
 * the next unfenced H1/H2 or EOF, trailing blank lines dropped, `\n`-terminated
 * like `attachmentSection` writes it.
 */
function attachmentSections(lines: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let fence: { char: string; length: number } | undefined;
  let current: { id: string; lines: string[] } | undefined;
  const flush = () => {
    if (!current) return;
    const body = [...current.lines];
    while (body.length > 0 && body.at(-1) === "") body.pop();
    out.set(current.id, [...(out.get(current.id) ?? []), body.join("\n") + "\n"]);
    current = undefined;
  };
  for (const line of lines) {
    if (!fence) {
      const heading = /^##? /.test(line);
      if (heading) {
        flush();
        const own = /^## Attachments of #([1-9]\d*)$/.exec(line);
        if (own) current = { id: own[1]!, lines: [] };
      }
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (open && !(open[1]![0] === "`" && line.slice(open[0].length).includes("`"))) fence = { char: open[1]![0]!, length: open[1]!.length };
    } else {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = undefined;
    }
    current?.lines.push(line);
  }
  flush();
  return out;
}

/** The target part of a preview, as a diff: the whole new file, or what this write inserts. */
export function targetTailDiff(prepared: PreparedTarget): string {
  if (!prepared.current) {
    const added = prepared.next.toString("utf8").replace(/\n$/, "").split("\n");
    return [`--- /dev/null`, `+++ b/${prepared.shown}`, `@@ -0,0 +1,${added.length} @@`, ...added.map((line) => `+${line}`)].join("\n") + "\n";
  }
  if (prepared.next.equals(prepared.current.raw)) return "";
  const split = (data: Buffer) => data.toString("utf8").replace(/\n$/, "").split("\n");
  return unifiedDiff(split(prepared.current.raw), split(prepared.next), prepared.shown, true);
}

type PublishedTarget = { created: boolean; durable: boolean; code?: string };

function targetParentMatches(prepared: PreparedTarget): boolean {
  try {
    const dir = dirname(prepared.path);
    const current = statSync(dir);
    return current.isDirectory() && current.dev === prepared.parent.dev && current.ino === prepared.parent.ino && realpathSync(dir) === dir;
  } catch { return false; }
}

const targetChanged = (prepared: PreparedTarget) => ({
  refusal: `--to '${prepared.shown}' changed after it was read; nothing written. Re-run the preview`, code: 4 as const,
});

/** Create the target without ever overwriting a file that appeared meanwhile: tmp → fsync → link → unlink. */
function createTarget(prepared: PreparedTarget, stillOwned: () => boolean): PublishedTarget | { refusal: string; code: 2 | 4 } | { lockLost: true } {
  const temp = join(dirname(prepared.path), `.issuemd-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      let written = 0;
      while (written < prepared.next.length) written += writeSync(fd, prepared.next, written, prepared.next.length - written);
      fchmodSync(fd, prepared.mode);
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    if (!stillOwned()) return { lockLost: true };
    if (!targetParentMatches(prepared)) return targetChanged(prepared);
    try {
      linkSync(temp, prepared.path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return { refusal: `--to '${prepared.shown}' appeared while this write was running; nothing written. Retry`, code: 4 };
      if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "EOPNOTSUPP") {
        return { refusal: `this filesystem cannot create --to '${prepared.shown}' without overwrite (hard links unsupported: ${code}); nothing written`, code: 2 };
      }
      throw error;
    }
  } finally {
    if (targetParentMatches(prepared)) unlinkSync(temp);
  }
  return { created: true, ...fsyncDir(dirname(prepared.path)) };
}

/**
 * Write the target under the ledger lock (spec §11 B1): its bytes must still
 * be the ones `prepareExpungeTarget` read (else exit 4); then create, replace
 * whole, or — when every row is already there — fsync it as it is; then read
 * it back through a new descriptor and compare every byte.
 */
export function publishExpungeTarget(
  prepared: PreparedTarget, stillOwned: () => boolean,
): PublishedTarget | { refusal: string; code: 2 | 3 | 4 } | { lockLost: true } {
  const changed = targetChanged(prepared);
  if (!targetParentMatches(prepared)) return changed;
  let now: ReturnType<typeof readBytesNoFollow>;
  try {
    now = readBytesNoFollow(prepared.path);
  } catch {
    return changed;
  }
  const same = now
    ? prepared.current !== undefined && sha256Hex(now.raw) === prepared.sha && now.stat.dev === prepared.current.dev && now.stat.ino === prepared.current.ino
    : prepared.sha === "absent";
  if (!same) return changed;
  if (prepared.recoverTmp) {
    const twin = lstatSync(prepared.recoverTmp, { throwIfNoEntry: false });
    if (!twin || twin.ino !== now!.stat.ino || twin.dev !== now!.stat.dev) return changed;
    unlinkSync(prepared.recoverTmp);
    fsyncDir(dirname(prepared.path));
  }
  let published: PublishedTarget;
  if (!prepared.current) {
    const created = createTarget(prepared, stillOwned);
    if (!("created" in created)) return created;
    published = created;
  } else if (!prepared.next.equals(prepared.current.raw)) {
    const written = writeBufferAtomically(prepared.path, prepared.next, prepared.sha, prepared.mode, "expunge-target-renamed", stillOwned, prepared.current,
      () => targetParentMatches(prepared));
    if (!written.ok && "lockLost" in written) return written;
    if (!written.ok) return changed;
    published = { created: false, durable: written.durable, ...(written.code ? { code: written.code } : {}) };
  } else {
    // A crashed earlier run may have left the rows only in the page cache.
    // Windows cannot flush a read-only handle (EPERM), so it opens for
    // writing there; nothing is written through it (round 74).
    const access = process.platform === "win32" ? constants.O_RDWR : constants.O_RDONLY;
    const fd = openSync(prepared.path, access | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.ino !== prepared.current.ino || stat.dev !== prepared.current.dev) return changed;
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    published = { created: false, ...fsyncDir(dirname(prepared.path)) };
  }
  let back: ReturnType<typeof readBytesNoFollow>;
  try {
    back = readBytesNoFollow(prepared.path);
  } catch {
    back = undefined;
  }
  if (!back || !back.raw.equals(prepared.next)) {
    return { refusal: `--to '${prepared.shown}' did not read back as written; the ledger was not changed`, code: 3 };
  }
  testStage("expunge-target-verified");
  return published;
}

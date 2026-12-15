import { appendixBlankLines, collapseDeletionBlanks } from "./blank-lines.js";
import { bodyBlocksFor } from "./document-index.js";
import { resolveExpungeDestination, targetSha256 } from "./expunge-destination.js";
import { expungeEvidence, type ExpungeArchive } from "./expunge-evidence.js";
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
import { accessSync, closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, readFileSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { resolveBodyEvidence } from "./archived-body-claims.js";
import { archiveHeaderLedger, directoryEntries, fileId, indexFrameLookup, type ArchivePhysicalFacts, type FrameIdentity, type FrameMeta } from "./archive-file.js";
import { closedIssueCatalogSource, parseClosedIssueCatalogRoot, resolveClosedIssueArchiveClaims } from "./closed-issue-archive-claims.js";
import { inventoryCloseNotes, parseMovedNotePayload } from "./close-notes.js";
import { CRITERIA_MOVED_SUFFIX, inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { unprovedExportNoteProblems } from "./expunge-closure.js";
import { expungedDestination, exportAttachmentOwner, exportedRowIds, exportHtmlEnd } from "./expunge-to.js";
import { proveExpungeOutput } from "./expunge-output-proof.js";
import { EMBEDDED_FRAME_INFO, MAX_EXPORT_BYTES, MAX_EXPORT_CLOSURE_WORK, type ExportChunkProof } from "./expunge-proof.js";
import type { ExportProofRoute } from "./expunge-routes.js";
import { fsyncDir, fsyncFile, readBytesNoFollow, sameSnapshot, testStage, withRegularFileNoFollow, writeBufferAtomically } from "./io.js";
import { compareIds, exactKey, frameIssueId, IdSet, idText, parseExactId, parseId, singletonSpan, SPLIT_ID_LIMIT, type ExactId, type IdSpan } from "./issue-id.js";
import {
  archiveFramingSnapshot, archiveInventory, archivedPointers, archivePayloadSnapshot, boundedRetirementList, expungedIds, ID_MARKER_LIMIT, inPlaceMarkers, isLedger, LOST_RECORD, lostRecordLines, lostRecordOwner,
  archiveMasks, mappingFor, mergeTargetOf, parseArchivedMarker, POINTER_LABEL_LINE, prunableArchive, retirementId, setIdMarker, skippedIds, splitCells, strayEvidenceMarkers, type LedgerRow, type parseLedger,
} from "./ledger.js";
import { spanText } from "./ledger-read.js";
import { closesTopLevelFence, openTopLevelFence } from "./scan.js";
import { unifiedDiff } from "./write.js";

type Ledger = ReturnType<typeof parseLedger>;
type Range = { start: number; end: number };
type ExpungeRefusal = { error: string; code: 1 | 2 | 3; expungedTo?: string; notes?: string[] };
/** One id's removed ledger lines: each chunk is one contiguous run, verbatim. */
export type Attachment = { id: string; chunks: readonly (readonly string[])[]; frames?: readonly (readonly string[])[] };
type ExpungeExport = {
  /** The removed rows' raw lines, in ledger order. */
  rows: string[];
  rowIds: string[];
  /** The closed table's header and separator lines, verbatim. */
  header: [string, string];
  /** Attachments per id, in ledger order; ids without any are left out. */
  attachments: Attachment[];
};
type ExpungePlan = ExpungeExport & {
  /** The candidate ledger: rows and attachments deleted, expunged marker updated (high-water written if absent). */
  lines: string[];
  /** The ids, ascending, as the receipt names them. */
  ids: string[];
  /** 1-based source line ranges the attachments occupied (for the write gates' allow-lists). */
  removed: Range[];
  /** Ordered exact dependencies for a self-contained export. Numbers and suffixes never share ownership. */
  frameProofs?: ReadonlyMap<string, FrameIdentity[]>;
};
type ExpungeSelection = Omit<ExpungePlan, "lines"> & { rowLines: number[]; wanted: ExactId[]; marker: ReturnType<typeof expungedIds> };

/**
 * Gate every id, then build the candidate. An id may already be in the
 * expunged marker while its row is still there (a crash between the target
 * write and the ledger write, or a hand edit): it is expunged again and the
 * marker stays as it is. An id with no row that the marker names is "already
 * expunged" (exit 2).
 */
export function planExpunge<F extends FrameIdentity>(ledger: Ledger, file: string, ids: readonly string[], archive: ExpungeArchive<F>, proveExport = false): ExpungePlan | ExpungeRefusal {
  const selection = planExpungeSelection(ledger, file, ids, archive, proveExport);
  if ("error" in selection) return selection;
  const { rowLines, wanted, marker, ...plan } = selection;
  const drop = deletionMask(ledger, plan.removed);
  for (const line of rowLines) drop[line - 1] = true;
  const lines = ledger.lines.filter((_, index) => !drop[index]);
  const added = wanted.map(retirementId).filter((id) => !marker.ids.has(id));
  const retired = [...marker.ids, ...added];
  if (added.length > 0 && boundedRetirementList(retired) === undefined) {
    return { error: `the expunged marker would exceed the ${ID_MARKER_LIMIT}-id limit`, code: 3 };
  }
  // An already recorded selection leaves the marker byte for byte.
  return { lines: added.length > 0 ? setIdMarker(lines, ledger, "expunged", retired) : lines, ...plan };
}

function planExpungeSelection<F extends FrameIdentity>(ledger: Ledger, file: string, ids: readonly string[], archive: ExpungeArchive<F>,
  proveExport: boolean, catalogFacts?: ArchivePhysicalFacts): ExpungeSelection | ExpungeRefusal {
  const marker = expungedIds(ledger);
  if (marker.problems.length > 0) {
    const at = marker.problems.map(({ line }) => `L${line}`).join(", ");
    return { error: `E133 at ${at}: the expunged id marker cannot be read; repair it before expunging more ids`, code: 3 };
  }
  const skipped = skippedIds(ledger).problems[0];
  if (skipped) return { error: `E133 at L${skipped.line}: ${skipped.message}; repair it before expunging more ids`, code: 3 };
  const wanted = new Map<string, ExactId>();
  for (const given of ids) {
    const parsed = parseExactId(given);
    if (!parsed) return { error: `'${given}' is not an issue id`, code: 2 };
    wanted.set(exactKey(parsed), parsed);
    if (wanted.size > ID_MARKER_LIMIT) return { error: `expunge selects more than ${ID_MARKER_LIMIT} ids`, code: 2 };
  }
  if (proveExport) {
    const loss = lostRecordLines(ledger).find((record) => wanted.has(lostRecordOwner(record) ?? ""));
    if (loss) return { code: 3, error: `recorded archive loss at L${loss.line} prevents a complete export; restore the evidence first` };
  }
  const selected = new IdSet([...wanted.values()].map(singletonSpan));
  const holders = new Map<string, { row: LedgerRow; span: IdSpan; table: "open" | "closed" }>();
  const ambiguous = new Set<string>();
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) for (const span of row.ids) {
      for (const overlap of selected.overlaps(span)) for (let base = overlap.start; base <= overlap.end; base++) {
        const id = exactKey({ base, suffix: span.suffix });
        if (holders.has(id)) ambiguous.add(id);
        else holders.set(id, { row, span, table });
      }
    }
  }
  const unreadable = new IdSet(ledger.unreadable.flatMap(({ ids }) => ids ?? []));
  const rows: { id: string; line: number; criteria: string }[] = [];
  for (const [id, parsed] of wanted) {
    const found = holders.get(id);
    if (unreadable.has(singletonSpan(parsed))) {
      return { error: `#${id} is held by an unreadable row; repair the row before expunging it`, code: 3 };
    }
    if (!found) {
      if (marker.ids.has(retirementId(parsed))) {
        const { path, suffix, notes } = expungedDestination(ledger, id);
        return { error: `#${id} is already expunged${suffix}; nothing to do`, code: 2, expungedTo: path, notes };
      }
      return { error: `no such issue: ${id}`, code: 1 };
    }
    if (found.table === "open") {
      return { error: `#${id} is open; only closed rows can be expunged. Choose the appropriate closed status and preview closing it (see issuemd close --help)`, code: 2 };
    }
    if (found.span.start !== found.span.end || found.row.ids.length !== 1) {
      const what = found.row.ids.length > 1 ? `shares a row with other ids (${found.row.ids.map(spanText).join(", ")})` : `is inside the range ${spanText(found.span)}`;
      const remedy = rowMembers(found.row) <= SPLIT_ID_LIMIT ? `Split the row first: issuemd split ${file} ${id}` : "Separate the row by hand, preserving each exact id";
      return { error: `#${id} ${what}; expunge takes single-id rows. ${remedy}`, code: 2 };
    }
    if (ambiguous.has(id)) return { error: `#${id} appears in more than one row; repair its ownership before expunging it`, code: 3 };
    rows.push({ id, line: found.row.line, criteria: found.row.criteria });
  }
  const ordered = rows.sort((left, right) => left.line - right.line);
  const mergeRefusal = danglingMergeRefusal(ledger, ordered);
  if (mergeRefusal) return { error: mergeRefusal, code: 2 };
  const catalog = closedIssueCatalogSource(ledger);
  const catalogProblem = catalog.problems[0];
  if (catalogProblem) return { error: `closed catalog at L${catalogProblem.line}: ${catalogProblem.problem} (W278)`, code: 3 };
  const rootIds = new Set(catalog.roots.filter(({ id }) => wanted.has(id)).map(({ id }) => id));
  if (rootIds.size && !catalogFacts) return { error: "closed catalog export publication is disabled", code: 3 };
  const claims = rootIds.size && catalogFacts ? resolveClosedIssueArchiveClaims(ledger, catalogFacts, rootIds) : undefined;
  const claimProblem = claims?.problems[0];
  if (claimProblem) return { error: `closed catalog at L${claimProblem.line}: ${claimProblem.problem} (W278)`, code: 3 };
  if (claims && claims.active.size !== rootIds.size) return { error: "closed catalog export ownership is incomplete (W278)", code: 3 };
  const catalogBodies = new Map<string, FrameIdentity>();
  for (const [id, claim] of claims?.active ?? []) {
    const body = claim.members.find(({ kind }) => kind === "body");
    if (body) catalogBodies.set(id, body);
  }
  const evidence = expungeEvidence(ledger, new Set(wanted.keys()), archive, catalogBodies);
  if (typeof evidence === "string") return { error: evidence, code: 3 };
  const notes = inventoryCloseNotes(ledger);
  const noteProblems = claims ? unprovedExportNoteProblems(notes, new Set([...claims.active.values()].flatMap(({ notes }) => notes.map(({ key }) => key)))) : notes.problems;
  if (noteProblems.length > 0) {
    const at = noteProblems.slice(0, 3).map(({ line }) => `L${line}`).join(", ");
    return { error: `the close-note history is damaged (W273 at ${at}); repair it before expunging, so the move can be proven`, code: 3 };
  }
  // Each id's attachments: refusals first, then the line ranges.
  const owned = evidence;
  const blocked: string[] = [];
  const attachmentFacts = indexAttachments(ledger, notes, wanted);
  for (const { id, criteria } of ordered) {
    if (criteria.trimEnd().endsWith(CRITERIA_MOVED_SUFFIX) && !attachmentFacts.criteria.has(id) && !claims?.active.get(id)?.criteria) {
      blocked.push(`#${id} cannot be expunged: its criteria cell names moved text but it lacks a criteria pointer (W278)`);
      continue;
    }
    const found = attachmentRanges(ledger, attachmentFacts, id);
    if ("refusal" in found) blocked.push(`#${id} cannot be expunged: it ${found.refusal}`);
    else for (const range of found.ranges) owned.push({ id, range });
  }
  if (blocked.length > 0) return { error: `${blocked.join(". ")}. The row stays`, code: 3 };
  owned.sort((left, right) => left.range.start - right.range.start);
  const exclusive: typeof owned = [];
  for (const current of owned) {
    const previous = exclusive.at(-1);
    if (!previous || current.range.start > previous.range.end) {
      exclusive.push(current);
      continue;
    }
    if (current.id !== previous.id) {
      return { error: `#${current.id}'s attachments overlap #${previous.id}'s at L${current.range.start}; nothing can be moved safely`, code: 3 };
    }
    previous.range = { start: previous.range.start, end: Math.max(previous.range.end, current.range.end) };
  }
  const frameProofs = proveExport ? new Map<string, FrameIdentity[]>() : undefined;
  if (frameProofs && exclusive.length) {
    const masks = archiveMasks(ledger.lines);
    for (const { id, range } of exclusive) for (let at = range.start - 1; at < range.end; at++) {
      const raw = ledger.lines[at]!;
      if (masks.fenced[at] || masks.rawHtml[at] || masks.comments[at]) continue;
      if (LOST_RECORD.test(raw)) return { code: 3, error: `#${id} attachment records archive loss at L${at + 1}` };
      if (/^ {0,3}<!-- issuemd:archived(?:\b|$)/u.test(raw) && !attachmentFacts.pointers.has(at + 1)) {
        return { code: 3, error: `#${id} has a malformed or unowned archive pointer at L${at + 1}` };
      }
    }
  }
  const proof = verifyRemovedPointers(attachmentFacts, exclusive, archive, frameProofs);
  if (proof) return { error: proof, code: 3 };
  if (frameProofs) for (const [id, claim] of claims?.active ?? []) {
    frameProofs.set(id, [...claim.nodes, ...claim.members, ...(frameProofs.get(id) ?? [])]);
  }
  const removed = exclusive.map(({ range }) => range);
  const byOwner = new Map<string, Range[]>();
  for (const { id, range } of exclusive) {
    const group = byOwner.get(id) ?? [];
    group.push(range);
    byOwner.set(id, group);
  }
  const attachments: Attachment[] = [];
  for (const { id } of ordered) {
    const own = byOwner.get(id) ?? [];
    // Contiguous runs of one id become one chunk.
    const merged: Range[] = [];
    for (const range of own) {
      const last = merged.at(-1);
      if (last && range.start === last.end + 1) last.end = range.end;
      else merged.push({ ...range });
    }
    const inline = merged.map(({ start, end }) => ledger.lines.slice(start - 1, end));
    const root = claims?.active.get(id)?.root;
    if (root) inline.unshift([ledger.lines[root.line - 1]!]);
    if (inline.length > 0) attachments.push({ id, chunks: inline });
  }

  const closed = ledger.sections.find((section) => section.level === 2 && section.title === "已关闭")!;
  const table = ledger.blocks.find((block) => block.line > closed.line_start && block.line <= closed.line_end)!;
  return {
    marker,
    wanted: [...wanted.values()],
    ids: [...wanted.values()].map(singletonSpan).sort(compareIds).map(idText),
    rows: ordered.map(({ line }) => ledger.lines[line - 1]!),
    rowLines: ordered.map(({ line }) => line),
    rowIds: ordered.map(({ id }) => id),
    header: [ledger.lines[table.line - 1]!, ledger.lines[table.line]!],
    attachments,
    removed,
    ...(frameProofs ? { frameProofs } : {}),
  };
}

class ExpungeSourceBudget extends Error {}

/** A catalog selection can prepare an export, but never a source mutation. */
export function planClosedCatalogExport(ledger: Ledger, file: string, ids: readonly string[], facts: ArchivePhysicalFacts): ExpungeExport | ExpungeRefusal {
  let remaining = MAX_EXPORT_BYTES;
  const budget = { error: "source catalog export payload work budget exhausted", code: 3 } as const;
  let overBudget = false;
  const load = (meta: FrameMeta) => {
    const bytes = meta.payloadEnd - meta.payloadStart + 16;
    remaining -= bytes;
    if (bytes > MAX_EXPORT_CLOSURE_WORK || remaining < 0) {
      overBudget = true;
      throw new ExpungeSourceBudget(budget.error);
    }
    return facts.loadPayload(meta);
  };
  const archive: ExpungeArchive<FrameMeta> = {
    frames: facts.manifest.frames,
    load,
    physicalCount: ({ kind, key, sha256 }) => facts.exact(kind, key, sha256)?.count ?? 0,
  };
  try {
    const plan = planExpungeSelection(ledger, file, ids, archive, true, { ...facts, loadPayload: load });
    if (overBudget) return budget; // The pure node verifier can report a failing read as an unavailable node.
    if ("error" in plan) return plan;
    const attachments = selectExpungeEnvelopes(plan, facts, { allowIssueCatalog: true });
    return "problem" in attachments ? { error: attachments.problem, code: 3 } :
      { header: plan.header, rows: plan.rows, rowIds: plan.rowIds, attachments: attachments.value };
  } catch (error) {
    if (error instanceof ExpungeSourceBudget) return budget;
    throw error;
  }
}

export function selectExpungeEnvelopes(plan: Pick<ExpungePlan, "attachments" | "frameProofs">, facts?: ArchivePhysicalFacts,
  options?: { allowIssueCatalog: true }): { value: Attachment[] } | { problem: string } {
  const attachments = new Map(plan.attachments.map((item) => [item.id, item]));
  const dependencies = [...(plan.frameProofs ?? [])];
  if (dependencies.length) {
    if (!facts) return { problem: "source archive evidence is unavailable" };
    const selected = facts.selectedEnvelopes(dependencies.flatMap(([, frames]) => frames), MAX_EXPORT_BYTES, options);
    if ("problem" in selected) return selected;
    let at = 0;
    for (const [id, frames] of dependencies) {
      const attachment = attachments.get(id) ?? { id, chunks: [] };
      attachments.set(id, { ...attachment, frames: selected.value.slice(at, at + frames.length) });
      at += frames.length;
    }
  }
  return { value: [...attachments.values()] };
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
  const holders = new IdSet([...ledger.rows.open, ...ledger.rows.closed].flatMap(({ ids }) => ids));
  const kept = new IdSet(remaining.flatMap(({ ids }) => ids));
  const dangling = remainingClosed
    .flatMap((row) => {
      const target = mergeTargetOf(row, ledger.statuses.defaults.merged);
      return target && holders.has(target) && !kept.has(target) ? [{ row, target }] : [];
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
    // Split can separate shared rows of exact IDs within its own limit.
    const only = row.ids[0]!;
    const singleton = row.ids.length === 1 && only.start === only.end;
    const remedy = singleton
      ? `add ${idText(only)} to the ids, or keep ${merged}`
      : rowMembers(row) <= SPLIT_ID_LIMIT
        ? `split ${row.ids.map(spanText).join(", ")} first (issuemd split FILE ${idText(only)}), then expunge it with the target, or keep ${merged}`
        : `split the source row into single ids by hand, preserving each exact id, then expunge it with the target, or keep #${merged}`;
    return `#${idText(only)} is merged into #${merged}; expunging #${merged} would leave it dangling (W210); ${remedy}`;
  });
  if (dangling.length > 5) named.push(`… and ${dangling.length - 5} more`);
  return named.join("\n  ");
}

const rowMembers = (row: LedgerRow): number => row.ids.reduce((total, span) => total + (span.end - span.start + 1), 0);

type AttachmentPointer = { kind: string; key: string; sha16: string; line: number; appendix?: true; labelled?: boolean };

/** Build the attachment inventory once for the selected set. */
function indexAttachments(ledger: Ledger, notes: ReturnType<typeof inventoryCloseNotes>, selected: ReadonlyMap<string, unknown>) {
  const ranges = new Map<string, Range[]>();
  const add = (id: string | undefined, start: number, end = start) => {
    if (id === undefined || !selected.has(id)) return;
    const group = ranges.get(id) ?? [];
    group.push({ start, end });
    ranges.set(id, group);
  };
  const pointers = new Map<number, AttachmentPointer>();
  const criteria = new Set<string>();
  const capture = ({ kind, id, sha16, line }: ReturnType<typeof archivedPointers>[number], appendix?: true) => {
    pointers.set(line, { kind, key: id, sha16, line, appendix });
  };
  for (const pointer of archivedPointers(ledger)) {
    if (pointer.kind === "criteria") criteria.add(pointer.id);
    capture(pointer, true);
    add(pointer.id, pointer.line);
  }
  for (const marker of inPlaceMarkers(ledger)) capture(marker);
  const foreignEvidence = new Map<string, number>();
  for (const marker of strayEvidenceMarkers(ledger)) {
    capture(marker);
    if (!selected.has(marker.id)) continue;
    if (marker.owner !== undefined) {
      foreignEvidence.set(marker.id, marker.line);
      continue;
    }
    const { line, id } = marker;
    const next = parseArchivedMarker(ledger.lines[line] ?? "");
    const sameBlock = next?.kind === "evidence" && next.id === id;
    const label = POINTER_LABEL_LINE.test(ledger.lines[line - 2] ?? "") &&
      (sameBlock || !(ledger.lines[line] ?? "").startsWith("<!-- issuemd:archived "));
    add(id, label ? line - 1 : line, line);
  }
  for (const { id, start, end } of inventoryCriteriaItemsRecords(ledger).records) add(id, start, end);
  for (const { id, start, end } of notes.notes) add(id, start, end);
  for (const { id, key, sha16, labelled, line } of notes.pointers) {
    pointers.set(line, { kind: "close-note", key, sha16, line, labelled });
    const label = labelled && POINTER_LABEL_LINE.test(ledger.lines[line - 2] ?? "");
    add(id, label ? line - 1 : line, line);
  }
  for (const record of lostRecordLines(ledger)) add(lostRecordOwner(record), record.line);
  const inventory = archiveInventory(ledger);
  const kept = new Set([...inventory.archives, ...inventory.hiddenArchives].map(({ id }) => id));
  return { ranges, kept, foreignEvidence, pointers, criteria };
}

/** One id's provably owned line ranges. */
function attachmentRanges(ledger: Ledger, facts: ReturnType<typeof indexAttachments>, id: string): { ranges: Range[] } | { refusal: string } {
  const at = (lines: number[]) => lines.map((line) => `L${line}`).join(", ");
  const body = bodyBlocksFor(ledger, id);
  if (body.length > 0) {
    return { refusal: `still has a body under ## 正文 (${at(body.map(({ line }) => line))}); a closed issue's body belongs in 附录 or the archive file — repair it by hand first` };
  }
  const foreign = facts.foreignEvidence.get(id);
  if (foreign !== undefined) return { refusal: `has an evidence pointer inside another issue's body (L${foreign}); move it by hand first` };
  const ranges = facts.ranges.get(id) ?? [];
  if (facts.kept.has(id)) {
    const kept = prunableArchive(ledger, id);
    if (kept.refusal) {
      const where = kept.refusal.lines.length ? ` (${at(kept.refusal.lines)})` : "";
      return { refusal: `has a kept body in 附录 whose bounds cannot be proven: ${kept.refusal.reason}${where}` };
    }
    ranges.push({ start: kept.target.start, end: kept.target.end });
  }
  return { ranges };
}

/** An exact move may remove only its own provably readable pointers. */
function verifyRemovedPointers<F extends FrameIdentity>(
  facts: ReturnType<typeof indexAttachments>, removed: readonly { id: string; range: Range }[],
  archive: ExpungeArchive<F>, frameProofs?: Map<string, FrameIdentity[]>,
): string | undefined {
  if (removed.length === 0 || facts.pointers.size === 0) return undefined;
  const claims = new Map<string, number>();
  const leaving: AttachmentPointer[] = [];
  const claimKey = ({ kind, key, sha16, appendix }: AttachmentPointer) =>
    appendix || kind === "close-note" ? `${kind}\0${key}` : `${kind}\0${key}\0${sha16}`;
  let rangeAt = 0;
  for (const pointer of [...facts.pointers.values()].sort((a, b) => a.line - b.line)) {
    const { kind, key, line } = pointer;
    while (removed[rangeAt] && removed[rangeAt]!.range.end < line) rangeAt++;
    const attachment = removed[rangeAt];
    if (attachment && attachment.range.start <= line) {
      const owner = frameIssueId(kind, key);
      if (!owner || exactKey(owner) !== attachment.id) {
        return `removing #${attachment.id}'s attachments would also remove another owner's archive pointer ${kind} ${key} at L${line}`;
      }
      leaving.push(pointer);
    }
    const claim = claimKey(pointer);
    claims.set(claim, (claims.get(claim) ?? 0) + 1);
  }
  if (leaving.length === 0) return undefined;
  const lookup = archive.problem ? undefined : indexFrameLookup(archive);
  const unique = (frame: F) => !frameProofs || (archive.physicalCount?.(frame) ?? 1) === 1;
  const known = new Set<string>();
  const keep = (owner: string, { kind, key, sha256 }: FrameIdentity) => {
    if (!frameProofs) return;
    const identity = `${kind}\0${key}\0${sha256}`;
    if (known.has(identity)) return;
    known.add(identity);
    const prior = frameProofs.get(owner);
    if (prior) prior.push({ kind, key, sha256 });
    else frameProofs.set(owner, [{ kind, key, sha256 }]);
  };
  for (const pointer of leaving) {
    const { kind, key, sha16, line, appendix, labelled } = pointer;
    const match = lookup?.(kind, key, sha16);
    if (claims.get(claimKey(pointer)) !== 1 || !match || !("frame" in match) || !unique(match.frame) ||
        (kind === "body" && appendix && facts.kept.has(key)) ||
        (kind === "close-note" && (!labelled || !parseMovedNotePayload(key, archive.load(match.frame))))) {
      return `archive pointer ${kind} ${key} at L${line} cannot be verified uniquely (W278); repair it before expunging`;
    }
    keep(exactKey(frameIssueId(kind, key)!), match.frame);
    // A backed-up body can contain the only remaining in-place pointers to
    // evidence. Its own hash proves the pointer bytes, not the target frames.
    if (kind !== "body") continue;
    const resolved = resolveBodyEvidence(key, archive.load(match.frame), (owner, sha) => {
      const target = lookup?.("evidence", owner, sha);
      return target && "frame" in target && unique(target.frame) ? target.frame : undefined;
    }, frameProofs !== undefined);
    if ("problem" in resolved) return resolved.problem;
    for (const frame of resolved.frames) keep(key, frame);
  }
  return undefined;
}

/** Allow-list lookup over the plan's sorted, disjoint attachment ranges. */
export function removedAttachmentLine(ranges: readonly Range[], line: number): boolean {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (ranges[mid]!.end < line) low = mid + 1;
    else high = mid;
  }
  return ranges[low] !== undefined && ranges[low]!.start <= line;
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
  const removedLine = (line: number) => removedAttachmentLine(plan.removed, line);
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
  if (archiveInventory(after).archives.some(({ id }) => ids.has(id))) return "an expunged id's kept body would remain";
  return undefined;
}

/** The fence for one chunk: backticks, one longer than any backtick run in it (at least three). */
function fenceFor(chunk: readonly string[]): string {
  let longest = 0;
  for (const line of chunk) for (const run of line.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** A contiguous run of ledger lines, wrapped to keep every internal fence literal. */
export function expungeAttachmentChunk(chunk: readonly string[], info = ""): string {
  const fence = fenceFor(chunk);
  return `${fence}${info}\n${chunk.join("\n")}\n${fence}`;
}

/** One id's section in the target, without the separating blank line before it; ends with `\n`. */
function attachmentSection({ id, chunks, frames = [] }: Attachment): string {
  const blocks = chunks.map((chunk) => expungeAttachmentChunk(chunk));
  for (const frame of frames) blocks.push(expungeAttachmentChunk(frame, EMBEDDED_FRAME_INFO));
  return `## Attachments of #${id}\n\n` + blocks.join("\n\n") + "\n";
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

/** Check the actual prepared bytes against the exact planned chunks and recipient routes. */
export function provePreparedExpungeTarget(prepared: PreparedTarget, owner: string, plan: ExpungeExport,
  existing: readonly ExportProofRoute[], legacy?: ReadonlySet<string>) {
  const attachments = new Map(plan.attachments.map((item) => [item.id, item]));
  const selection = plan.rowIds.map((id, index) => {
    const attachment = attachments.get(id);
    const chunks: ExportChunkProof[] = [
      ...(attachment?.chunks ?? []).map((lines) => ({ kind: "inline" as const, lines })),
      ...(attachment?.frames ?? []).map((lines) => ({ kind: "frame" as const, lines })),
    ];
    return { id, row: plan.rows[index]!, chunks };
  });
  return proveExpungeOutput(prepared.next, owner, prepared.recordedPath, plan.header, selection, existing, legacy);
}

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
  options?: { allowIssueCatalog: true },
): PreparedTarget | { refusal: string; code: 2 | 3 } {
  if (!options?.allowIssueCatalog && attachments.some(({ chunks }) => chunks[0]?.length === 1 && parseClosedIssueCatalogRoot(chunks[0][0]!))) {
    return { refusal: "closed catalog export publication is disabled", code: 3 };
  }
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
    const opened = withRegularFileNoFollow(path, (fd, stat) => stat.size > MAX_EXPORT_BYTES
      ? { tooLarge: true as const } : { raw: readFileSync(fd), stat });
    if (opened && "tooLarge" in opened) return { refusal: `--to '${target}' exceeds the export verification byte limit; name a new file`, code: 3 };
    read = opened;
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
  let estimate = 0;
  const charge = (lines: readonly string[]) => lines.every((line) => {
    const bytes = Buffer.byteLength(line);
    estimate += bytes + 1;
    return bytes <= 1024 * 1024 && estimate <= MAX_EXPORT_BYTES;
  });
  const withinBudget = charge(header) && charge(rows) && attachments.every(({ chunks, frames = [] }) => [...chunks, ...frames].every(charge));
  if (!withinBudget) return { refusal: `--to '${target}' exceeds the export verification budget; select fewer IDs`, code: 3 };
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
  const columns = splitCells(header[0] ?? "");
  const idColumn = mappingFor(columns, columns.length)?.id;
  if (idColumn === undefined) return { refusal: "the closed table has no verifiable ID column", code: 3 };
  const wanted = new Map(rows.map((row) => [exportedRowIds(splitCells(row)[idColumn]) as string, row]));
  const generatedOwner = /^# Expunged rows from (.+)$/.exec(lines[0] ?? "")?.[1];
  if (generatedOwner !== undefined && generatedOwner !== basename(ledgerReal)) {
    return { refusal: `--to '${target}' belongs to another ledger ('${generatedOwner}'); name a different file`, code: 3 };
  }
  const headerAt = generatedOwner === undefined ? lines.findIndex((line) => line.trimStart().startsWith("|")) : 2;
  const found = headerAt < 0 || headerAt + 1 >= lines.length ? undefined : [lines[headerAt]!, lines[headerAt + 1]!];
  if (!found || found[0] !== header[0] || found[1] !== header[1]) {
    return {
      refusal: `--to '${target}' exists but its first table header is not the closed table's (${header[0]}); ` +
        "append to a file earlier expunges of this ledger wrote, or name a new file",
      code: 3,
    };
  }
  if (generatedOwner === undefined || lines[1] !== "") {
    return { refusal: `--to '${target}' is not a verifiable generated export; name a new file`, code: 3 };
  }
  let tableEnd = headerAt + 1;
  while (tableEnd + 1 < lines.length && lines[tableEnd + 1]!.trimStart().startsWith("|")) tableEnd++;
  // An interrupted publication can only be resumed from the exact planned row.
  // A matching id in another row isn't a de-duplication key for different bytes.
  const present = new Set<string>();
  const selection = new IdSet([...wanted.keys()].map((id) => parseId(id)!));
  for (const line of lines.slice(headerAt + 2, tableEnd + 1)) {
    const identity = exportedRowIds(splitCells(line)[idColumn]);
    let conflict: string | undefined;
    if (Array.isArray(identity)) {
      for (const span of identity) {
        const base = selection.firstOverlap(span);
        if (base !== undefined) { conflict = exactKey({ base, suffix: span.suffix }); break; }
      }
    } else if (identity !== undefined && wanted.has(identity)) {
      if (wanted.get(identity) !== line || present.has(line)) conflict = identity;
      else present.add(line);
    }
    if (conflict !== undefined) {
      return { refusal: `--to '${target}' already has a conflicting or duplicate row for #${conflict}; name a different file`, code: 3 };
    }
  }
  const fresh = rows.filter((row) => !present.has(row));
  const { sections: existing, hiddenEnd } = attachmentSections(lines.slice(tableEnd + 1));
  const hasAttachment = new Set(attachments.map(({ id }) => id));
  for (const [id, row] of wanted) {
    if (existing.has(id) !== (present.has(row) && hasAttachment.has(id))) {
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
    if (hiddenEnd) return { refusal: `--to '${target}' ends in a block that would hide the attachment; name a different file`, code: 3 };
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
function attachmentSections(lines: readonly string[]): { sections: Map<string, string[]>; hiddenEnd: boolean } {
  const out = new Map<string, string[]>();
  let fence: ReturnType<typeof openTopLevelFence>;
  let current: { id: string; lines: string[] } | undefined;
  let htmlEnd: RegExp | "blank" | undefined;
  const flush = () => {
    if (!current) return;
    const body = [...current.lines];
    while (body.length > 0 && body.at(-1) === "") body.pop();
    const group = out.get(current.id) ?? [];
    group.push(body.join("\n") + "\n");
    out.set(current.id, group);
    current = undefined;
  };
  for (const line of lines) {
    if (htmlEnd !== undefined) {
      if (htmlEnd === "blank" ? /^[ \t]*$/.test(line) : htmlEnd.test(line)) htmlEnd = undefined;
    } else if (!fence) {
      const html = exportHtmlEnd(line);
      const heading = /^##? /.test(line);
      if (heading) {
        flush();
        const own = exportAttachmentOwner(line);
        if (own !== undefined) current = { id: own, lines: [] };
      }
      htmlEnd = html ?? undefined;
      if (html === undefined) fence = openTopLevelFence(line);
    } else if (closesTopLevelFence(line, fence)) {
      fence = undefined;
    }
    current?.lines.push(line);
  }
  flush();
  return { sections: out, hiddenEnd: fence !== undefined || (htmlEnd !== undefined && htmlEnd !== "blank") };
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

type TargetIdentity = { dev: number; ino: number };
type PublishedTarget = { created: boolean; durable: boolean; code?: string; verified?: TargetIdentity };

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
function createTarget(prepared: PreparedTarget, stillOwned: () => boolean, dependenciesCurrent?: () => boolean, onReplace?: () => void): PublishedTarget | { refusal: string; code: 2 | 4 } | { lockLost: true } {
  const temp = join(dirname(prepared.path), `.issuemd-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  let verified: TargetIdentity | undefined;
  try {
    try {
      let written = 0;
      while (written < prepared.next.length) written += writeSync(fd, prepared.next, written, prepared.next.length - written);
      fchmodSync(fd, prepared.mode);
      fsyncFile(fd);
      if (dependenciesCurrent) verified = fstatSync(fd);
    } finally {
      closeSync(fd);
    }
    if (dependenciesCurrent && !dependenciesCurrent()) return targetChanged(prepared);
    if (!stillOwned()) return { lockLost: true };
    if (!targetParentMatches(prepared)) return targetChanged(prepared);
    try {
      linkSync(temp, prepared.path);
      onReplace?.();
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
  return { created: true, ...fsyncDir(dirname(prepared.path)), ...(verified ? { verified } : {}) };
}

function verifiedTarget(prepared: PreparedTarget, read: ReturnType<typeof readBytesNoFollow>, expected: TargetIdentity): boolean {
  return !!read && read.stat.nlink === 1 && read.stat.dev === expected.dev && read.stat.ino === expected.ino && read.raw.equals(prepared.next);
}

/** Prove the exact target bytes before the source CAS, then cheaply recheck the installed entry. */
export function guardPublishedExpungeTarget(prepared: PreparedTarget, expected: TargetIdentity): (() => boolean) | undefined {
  try {
    if (!targetParentMatches(prepared)) return;
    const read = withRegularFileNoFollow(prepared.path, (fd, stat) => {
      const raw = readFileSync(fd);
      testStage("expunge-final-target-read");
      return { raw, stat };
    });
    if (!read || !verifiedTarget(prepared, read, expected)) return;
    return () => {
      try {
        if (!targetParentMatches(prepared)) return false;
        const entry = lstatSync(prepared.path);
        return entry.isFile() && entry.nlink === 1 && sameSnapshot(read.stat, entry);
      } catch { return false; }
    };
  } catch { return undefined; }
}

/** Verify the reviewed target, publish or sync it under the lock, and read it back through a new fd. */
export function publishExpungeTarget(
  prepared: PreparedTarget, stillOwned: () => boolean,
  /** Verified retirements and repairs bind the published inode and gate replacement on these reads. */
  dependenciesCurrent?: () => boolean,
  onReplace?: () => void,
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
  if (!same || (dependenciesCurrent && now && now.stat.nlink !== 1 && !prepared.recoverTmp)) return changed;
  if (prepared.recoverTmp) {
    const twin = lstatSync(prepared.recoverTmp, { throwIfNoEntry: false });
    if (!twin || twin.ino !== now!.stat.ino || twin.dev !== now!.stat.dev) return changed;
    unlinkSync(prepared.recoverTmp);
    fsyncDir(dirname(prepared.path));
  }
  let published: PublishedTarget;
  let installed: TargetIdentity | undefined = prepared.current;
  if (!prepared.current) {
    const created = createTarget(prepared, stillOwned, dependenciesCurrent, onReplace);
    if (!("created" in created)) return created;
    published = created;
    installed = created.verified;
  } else if (!prepared.next.equals(prepared.current.raw)) {
    const written = writeBufferAtomically(prepared.path, prepared.next, prepared.sha, prepared.mode, "expunge-target-renamed", stillOwned, prepared.current,
      () => targetParentMatches(prepared), dependenciesCurrent, dependenciesCurrent && ((identity) => { installed = identity; }), onReplace);
    if (!written.ok && "lockLost" in written) return written;
    if (!written.ok) return changed;
    published = { created: false, durable: written.durable, ...(written.code ? { code: written.code } : {}) };
  } else {
    // A crashed earlier run may have left the rows only in the page cache.
    // Windows cannot flush a read-only handle (EPERM), so it opens for
    // writing there; nothing is written through it (round 74).
    const access = process.platform === "win32" ? constants.O_RDWR : constants.O_RDONLY;
    if (dependenciesCurrent && !dependenciesCurrent()) return changed;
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
  if (dependenciesCurrent && (!installed || !targetParentMatches(prepared) || !verifiedTarget(prepared, back, installed))) {
    return { refusal: `--to '${prepared.shown}' changed during publication; the ledger was not changed. Re-run the preview`, code: 4 };
  }
  if (!back || !back.raw.equals(prepared.next)) {
    return { refusal: `--to '${prepared.shown}' did not read back as written; the ledger was not changed`, code: 3 };
  }
  testStage("expunge-target-verified");
  return dependenciesCurrent ? { ...published, verified: installed } : published;
}

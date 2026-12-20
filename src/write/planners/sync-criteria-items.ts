// Reviewed repair of closed criteria item records. The source cell is never rewritten.
import { appendixRefusal, err, type CliResult } from "../../cli-result.js";
import { ledgerVocabulary, sectionHeading } from "../../vocabulary.js";
import { findRow } from "../../ledger-read.js";
import { parseLedger, APPENDIX_AUTO, archiveFramingSnapshot, archivedPointers, writableAppendix } from "../../ledger.js";
import { endsInFence, insertBlock } from "../../ledger-edit.js";
import { clip, shortenNote } from "../../cli-text.js";
import { archivedCriteriaPointers, closedCriteriaSource, sameCriteriaItems } from "../../criteria-source.js";
import {
  criteriaCellFingerprint, criteriaItemsFromCell, criteriaItemsRecordProblem, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord,
  unprovenCriteriaItemsRecords, unprovenCutOffsets, unrecordedSplitableCells, criteriaPointerIds, type CriteriaItemsRecord,
} from "../../criteria-items-record.js";
import { hasRecords, recordCriteria, singleRecordRow } from "../../closed-record.js";
import { idText } from "../../issue-id.js";
import { planOnLegacyForm } from "../record-source.js";
import { appendixTopAnchor } from "../../stray-appendix.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import { joinDocument } from "../../io.js";
import { closedCriteriaEvidence, criteriaEvidenceReader, criteriaRecordLanded } from "../criteria-record.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";

type SyncCriteriaItemsInput = { confirm: boolean; dropRecord: string | undefined; acceptFlat: string | undefined };

/**
 * Heuristic splits describe what the cell *could* have been, not what it
 * was; a frame written from them would turn a guess into record truth
 * (independent review of #169). Preview lists the proposed items and the
 * snapshot; applying needs --confirm --if-unchanged, so the operator has
 * seen and accepted these exact boundaries. Without --confirm this is a
 * preview, exactly like --dry-run (#212/#233): the command runs it as one.
 */
export const planSyncCriteriaItems: Planner<SyncCriteriaItemsInput> = (snap, input) => {
  const { ledger } = snap.source;
  // #406: a closed record files its items in its criteria frame. A record
  // without one gets its items the way a close would: planned on the legacy
  // form and collapsed again, so 附录 never holds a recorded id's record.
  const holds = hasRecords(ledger) ? recordCriteria(ledger, snap.archive().archiveForCheck(false)) : undefined;
  if (input.dropRecord != null) {
    const own = ledger.rows.closed.find((row) => row.record && singleRecordRow(row) && row.record.id === input.dropRecord);
    if (own) return planOnLegacyForm(snap, "issuemd sync --criteria-items --drop-record", [own.record!.id], [own.record!.id], (legacy) => planLegacyCriteriaItems(legacy, input, undefined));
  } else {
    const recorded = input.acceptFlat != null
      ? ledger.rows.closed.filter((row) => row.record && singleRecordRow(row) && idText(row.ids[0]!) === input.acceptFlat).map((row) => row.record!.id)
      : unrecordedSplitableCells(ledger, holds).flatMap(({ id }) => findRow(ledger, id)?.row.record ? [id] : []);
    if (recorded.length > 0) {
      return planOnLegacyForm(snap, "issuemd sync --criteria-items", recorded, recorded, (legacy) => planLegacyCriteriaItems(legacy, input, undefined));
    }
  }
  return planLegacyCriteriaItems(snap, input, holds);
};

function planLegacyCriteriaItems(snap: WriteSnapshot, { confirm, dropRecord, acceptFlat }: SyncCriteriaItemsInput, holds: ((id: string) => boolean | undefined) | undefined): WritePlan | CliResult | { done: CliResult } {
  const { loaded, ledger } = snap.source;
  const inventory = inventoryCriteriaItemsRecords(ledger);
  if (dropRecord != null) return planDropRecord(snap, inventory, dropRecord, confirm);
  // A record the pre-#211 splitter wrote is fingerprint-valid, so nothing
  // here would replace it. Name it in the preview, and refuse --confirm while
  // it exists: applying other boundaries would look like "the ledger's items
  // are now verified" while a wrong split is still record truth (#211
  // criterion 3). The exit is --drop-record ID.
  const wrong = (acceptFlat == null ? unprovenCriteriaItemsRecords(ledger) : []).map(({ id, line, cell }) => {
    const offsets = unprovenCutOffsets(cell);
    return `wrong-split record #${id} (L${line}): cut at offset ${offsets.join(", ")} of '${clip(cell)}' is not a provable boundary; ` +
      `remove it with --drop-record ${id}`;
  });
  const recorded = new Map(inventory.records.map((record) => [record.id, record]));
  type Candidate = { id: string; row: typeof ledger.rows.closed[number]; cell: string; record?: CriteriaItemsRecord; items: string[] };
  const replace: Candidate[] = [];
  const create: Candidate[] = [];
  const skipped: string[] = [];
  // A moved cell is a summary, not its original criterion.
  const moved = archivedCriteriaPointers(ledger);
  const framed = criteriaPointerIds(ledger);
  if (acceptFlat != null) {
    const verb = "issuemd sync --criteria-items --accept-flat";
    const found = findRow(ledger, acceptFlat);
    if (!found || found.id !== acceptFlat || found.table !== "closed" || found.row.ids.length !== 1 ||
        found.span.start !== found.span.end || !found.row.criteria.trim()) {
      return err(`${verb}: expected a closed singleton with a nonempty inline cell; nothing written\n`, 2);
    }
    const record = recorded.get(acceptFlat);
    const cell = found.row.criteria;
    const source = closedCriteriaSource(ledger, undefined, acceptFlat, cell, { pointers: moved, records: inventory.records });
    if (source.unavailable || source.lost || inventory.problems.some(({ id }) => id == null || id === acceptFlat)) {
      return err(`${verb}: #${acceptFlat} does not have an unambiguous inline cell and record history; nothing written\n`, 3);
    }
    const exact = closedCriteriaEvidence(snap, found, cell, verb);
    if (exact && "code" in exact) return exact;
    if (exact && !sameCriteriaItems(exact, [cell])) {
      return err(`${verb}: #${acceptFlat}'s preserved body supplies different item boundaries; nothing written\n`, 3);
    }
    if (!(record?.cell === criteriaCellFingerprint(cell) && record.items.length === 1 && record.items[0] === cell)) {
      (record ? replace : create).push({ id: acceptFlat, row: found.row, cell, ...(record ? { record } : {}), items: [cell] });
    }
  } else for (const row of ledger.rows.closed) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = `${row.ids[0]!.start}${row.ids[0]!.suffix}`;
    // A cell whose frame holds its text or items is settled (#406).
    if (moved.has(id) || framed.has(id) || (row.record && holds?.(id) !== false)) continue;
    const cell = criteriaItemsFromCell(row.criteria);
    const record = recorded.get(id);
    if (record) {
      if (criteriaCellFingerprint(row.criteria) !== record.cell) {
        if (cell.items.length > 1) replace.push({ id, row, cell: row.criteria, record, items: cell.items });
        else skipped.push(`#${id} (L${row.line}): stale record, and the corrected cell has no provable split; remove it with --drop-record ${id}`);
      }
      continue;
    }
    if (cell.items.length > 1) create.push({ id, row, cell: row.criteria, items: cell.items });
    else if (cell.joined) skipped.push(`#${id} (L${row.line}): cannot prove item boundaries in '${shortenNote(row.criteria)}'`);
  }
  const proposed = [...replace, ...create];
  const bodyEvidence = acceptFlat == null && proposed.length > 0
    ? criteriaEvidenceReader(snap, new Set(proposed.map(({ id }) => id))) : undefined;
  const candidates = proposed.filter(({ id, row, cell, items }) => {
    const exact = bodyEvidence?.({ id, row }, cell, "issuemd sync --criteria-items");
    if (!exact) return true;
    if ("code" in exact) {
      skipped.push(exact.stderr.trim());
      return false;
    }
    if (sameCriteriaItems(exact, items)) return true;
    skipped.push(`#${id}: the preserved body supplies different item boundaries`);
    return false;
  });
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
    ...candidates.map(({ id, cell, record, items }) => [
      `${record ? "replace" : "record"} #${id} from cell '${shortenNote(cell, 80)}':`,
      ...items.map((item, index) => `  ${index + 1}. ${item}`),
    ].join("\n")),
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
  for (const { id, items } of candidates) {
    const problem = criteriaItemsRecordProblem(items);
    if (problem) return err(`issuemd sync --criteria-items: #${id} cannot record its items: ${problem}; nothing written\n`, 3);
  }
  const frames = candidates.flatMap(({ id, cell, items }, index) =>
    [...(index === 0 ? [] : [""]), ...serializeCriteriaItemsRecord(id, today, cell, items, false, ledgerVocabulary(loaded.lines))]);
  const priorRecords = candidates.flatMap(({ record }) => record ? [record] : []);
  // The records go into 附录: its one gate (round 13 §2.3), before and after
  // the stale records come out.
  const before = writableAppendix(ledger);
  if ("problem" in before) return appendixRefusal("sync --criteria-items", before.problem);
  let lines = loaded.lines;
  for (const record of [...priorRecords].sort((a, b) => b.start - a.start)) {
    lines = removeAppendixBlock(parseLedger(joinDocument(lines, loaded.doc)), record.start, record.end);
  }
  const fresh = parseLedger(lines.join("\n"));
  const after = writableAppendix(ledger, fresh);
  if ("problem" in after) return appendixRefusal("sync --criteria-items", after.problem);
  const target = after.appendix;
  const at = target ? appendixTopAnchor(fresh, target.line_start) : before.appendix?.line_start;
  if (at != null) {
    lines = insertBlock(lines, at + 1, frames);
  } else {
    if (endsInFence(lines, true)) return err("issuemd sync --criteria-items: ledger ends inside an unclosed fence\n", 3);
    lines = [...lines, "", sectionHeading(ledgerVocabulary(lines), "appendix"), "", ...frames, "", APPENDIX_AUTO];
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
        const chosen = acceptFlat == null ? undefined : candidates[0];
        if (chosen && !criteriaRecordLanded(candidate, chosen.id, chosen.cell, chosen.items, ledger)) {
          return err("issuemd sync --criteria-items --accept-flat: the record did not land without disturbing history; nothing written\n", 3);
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
  if (!record) {
    // #406: a kept cell whose items record sits in a criteria frame (a closed
    // record, expanded here): dropping the record drops that pointer; the
    // frame stays in the archive as history.
    const framed = criteriaPointerIds(ledger).has(idText) && !archivedCriteriaPointers(ledger).has(idText)
      ? archivedPointers(ledger).filter((pointer) => pointer.kind === "criteria" && pointer.id === idText) : [];
    if (framed.length === 1) return dropFramedRecord(snap, idText, framed[0]!.line, framed[0]!.sha16, finish);
  }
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

/** `--drop-record` for items filed in a criteria frame: the cell is read as written again. */
function dropFramedRecord(snap: WriteSnapshot, id: string, line: number, sha16: string, finish: (result: CliResult) => CliResult): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const row = findRow(ledger, id)?.row;
  const fallback = row ? criteriaItemsFromCell(row.criteria).items : [];
  if (!snap.dryRun && snap.context.gate?.ledger !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items --drop-record: --confirm needs --if-unchanged ${snap.applyToken()} (the previewed state's S-I token)\n`, 2);
  }
  const preview = `drop #${id}'s criteria items record (archive frame ${sha16}; the frame stays as history)\n` +
    (row ? `after: #${id} reads its cell '${clip(row.criteria)}' as ${fallback.length} item(s)\n` : "");
  const lines = [...loaded.lines];
  lines.splice(line - 1, 1);
  if (lines[line - 2]?.trim() === "" && (lines[line - 1] ?? "").trim() === "") lines.splice(line - 1, 1);
  return {
    change: { candidate: lines },
    gate: { report: preview, receipt: `#${id} criteria items record dropped`, previewReceipt: `drop criteria items record for #${id}` },
    finish,
  };
}

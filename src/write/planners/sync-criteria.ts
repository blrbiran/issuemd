/**
 * `sync --criteria-labels | --merge-nearby | --criteria-items [--drop-record]`
 * (round 73 Task 11): repair criteria labels and nearby criteria blocks in
 * open bodies, and record (or drop) closed rows' criteria item boundaries.
 *
 * @internal
 */
import { err, type CliResult } from "../../cli-result.js";
import { clip, shellQuote, shortenNote } from "../../cli-text.js";
import { archivedCriteriaPointers } from "../../criteria-source.js";
import {
  criteriaCellFingerprint, criteriaItemsFromCell, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord, unprovenCriteriaItemsRecords, unprovenCutOffsets,
  type CriteriaItemsRecord,
} from "../../criteria-items-record.js";
import { bodyBlocksFor, bodyIdsOf } from "../../document-index.js";
import { joinDocument } from "../../io.js";
import { idText as idTextOf } from "../../issue-id.js";
import { APPENDIX_AUTO, archiveFramingSnapshot, archiveInventory, bodyBlocks, parseLedger } from "../../ledger.js";
import { blockHasListItems, criteriaAliasRepair, endsInFence, insertBlock, labelBlock, mergeNearbyCriteria, relabelAdvice, type NearbyMerge } from "../../ledger-edit.js";
import { spanText } from "../../ledger-read.js";
import { appendixIntroEnd } from "../../stray-appendix.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";
import type { NoInput } from "./sync-structure.js";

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
    if (edit.canonical) body.splice(edit.canonical.line - 1, edit.canonical.count, ...edit.canonical.lines);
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

export type SyncCriteriaLabelsInput = { force: boolean };

export const planSyncCriteriaLabels: Planner<SyncCriteriaLabelsInput> = (snap, { force }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  // `new Map` from duplicate keys keeps the last one; the old code built this
  // map from the full block list, so keep that exact choice for repeated ids.
  const bodies = new Map([...bodyIdsOf(ledger)].map(([id, list]) => [id, list.at(-1)!] as const));
  const changes: { id: string; line: number; oldLabel: string; newLine: string }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const body = bodies.get(id);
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

export type SyncCriteriaItemsInput = { confirm: boolean; dropRecord: string | undefined };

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

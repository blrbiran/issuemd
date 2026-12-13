import { err, type CliResult } from "../cli-result.js";
import { criteriaItemsRecordFor, inventoryCriteriaItemsRecords } from "../criteria-items-record.js";
import { exactBodyCriteriaItems } from "../criteria-source.js";
import { type parseLedger } from "../ledger.js";
import { archiveBodyResolver } from "../archive-body.js";
import { criteriaOccurrences } from "../ledger-edit.js";
import { archiveBodies, findRow, type FoundRow } from "../ledger-read.js";
import type { WriteSnapshot } from "./types.js";

type Ledger = ReturnType<typeof parseLedger>;

/** Resolve kept and external evidence once per selected set, with no archive read for unbacked rows. */
export function criteriaEvidenceReader(snap: WriteSnapshot, ids: ReadonlySet<string>) {
  const { ledger } = snap.source;
  const kept = archiveBodies(ledger, ids);
  const external = archiveBodyResolver(ledger, () => snap.archive().readOrProblem());
  return ({ id, row }: Pick<FoundRow, "id" | "row">, cell: string, verb: string): string[] | CliResult | undefined => {
    const body = kept.get(id);
    if (body === null) return err(`${verb}: #${id} has an ambiguous kept body; nothing written\n`, 3);
    let payload = body ? ledger.lines.slice(body.line - 1, body.end) : undefined;
    if (!body) {
      const read = external.forRow(row.ids, id);
      if (read && "problem" in read) return err(`${verb}: #${id} cannot check the backed-up body's criteria: ${read.problem}; nothing written\n`, 3);
      payload = read?.payload;
    }
    return exactBodyCriteriaItems(cell, payload && criteriaOccurrences(payload));
  };
}

export function closedCriteriaEvidence(snap: WriteSnapshot, row: FoundRow, cell: string, verb: string): string[] | CliResult | undefined {
  return criteriaEvidenceReader(snap, new Set([row.id]))(row, cell, verb);
}

export function criteriaRecordLanded(candidate: Ledger, id: string, cell: string, items: readonly string[], source?: Ledger): boolean {
  const row = findRow(candidate, id);
  if (row?.table !== "closed" || row.row.criteria !== cell) return false;
  const inventory = inventoryCriteriaItemsRecords(candidate);
  const record = criteriaItemsRecordFor(inventory, id, cell);
  if (!record || record.items.length !== items.length || !items.every((item, index) => item === record.items[index])) return false;
  if (!source) return true;
  const others = (ledger: Ledger, records: typeof inventory.records) => JSON.stringify(records
    .filter((entry) => entry.id !== id).map(({ start, end }) => ledger.lines.slice(start - 1, end)));
  return others(candidate, inventory.records) === others(source, inventoryCriteriaItemsRecords(source).records);
}

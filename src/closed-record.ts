/**
 * Closed-issue records (#385, 2026-12-18): a closed issue's appendix pointer
 * block, collapsed into one archive frame of kind `record` whose payload is
 * those pointer lines; the closed row's criteria cell carries the one pointer
 * to it. Two inverse transformations keep every other rule in one place:
 *
 * - `collapseRecord` turns an id's legacy appendix form (inline close notes,
 *   a criteria items record, body/criteria/close-note pointers and their
 *   labels) into frames, a record frame and the row pointer, reusing the
 *   existing movers (`planCloseNoteArchive`, `planCriteriaMove`).
 * - `expandRecords` puts the member pointers (with the standard labels) back
 *   into 附录 and drops the row pointer, so readers, reopen, expunge and
 *   close-note numbering run their legacy logic unchanged. It only edits the
 *   ledger text; it never writes the archive.
 *
 * Legacy code never sees a record pointer: callers expand before handing a
 * ledger to it.
 */
import { closeNotePointerLabel, closeNotePointerLine, parseCloseNotePointer } from "./close-notes.js";
import { archivedPointerLine } from "./ledger-edit.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { archiveInventory, archivedPointers, type LedgerRow, type parseLedger } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;

export type RecordMember = { kind: "body" | "criteria" | "close-note"; key: string; sha16: string };

const RANK: Record<RecordMember["kind"], number> = { body: 0, criteria: 1, "close-note": 2 };
const sequence = (key: string) => Number(key.slice(key.lastIndexOf(".") + 1));

function memberOrder(left: RecordMember, right: RecordMember): number {
  return RANK[left.kind] - RANK[right.kind] || (left.kind === "close-note" ? sequence(left.key) - sequence(right.key) : 0);
}

/** The one canonical payload for a set of members. */
export function serializeRecordPayload(members: readonly RecordMember[]): string[] {
  return [...members].sort(memberOrder).map(({ kind, key, sha16 }) =>
    kind === "close-note" ? closeNotePointerLine(key, sha16) : archivedPointerLine(key, sha16, kind));
}

/** Members of `id`'s record, or why the payload is not the canonical one this build writes. */
export function parseRecordPayload(payload: readonly string[], id: string): RecordMember[] | { problem: string } {
  const members: RecordMember[] = [];
  for (const [index, line] of payload.entries()) {
    const note = parseCloseNotePointer(line);
    if (note) {
      if (note.id !== id) return { problem: `line ${index + 1} names close note ${note.key}, not #${id}'s` };
      members.push({ kind: "close-note", key: note.key, sha16: note.sha16 });
      continue;
    }
    const match = /^<!-- issuemd:archived kind=(body|criteria) key=([1-9]\d*[a-z]?) sha256=([0-9a-f]{16}) -->$/u.exec(line);
    if (!match) return { problem: `line ${index + 1} is not a member pointer` };
    if (match[2] !== id) return { problem: `line ${index + 1} names #${match[2]}, not #${id}` };
    members.push({ kind: match[1] as "body" | "criteria", key: id, sha16: match[3]! });
  }
  if (members.length === 0) return { problem: "the record names no member" };
  if (new Set(members.map(({ kind, key }) => `${kind}\0${key}`)).size !== members.length) return { problem: "a member is named twice" };
  const canonical = serializeRecordPayload(members);
  if (canonical.length !== payload.length || canonical.some((line, index) => line !== payload[index])) {
    return { problem: "the members are duplicated or out of order" };
  }
  return members;
}

/** The legacy appendix lines the members stand for: body/criteria pointers and one labelled close-note block. */
export function memberLines(id: string, members: readonly RecordMember[]): { pointers: RecordMember[]; noteBlock: string[] } {
  const notes = members.filter(({ kind }) => kind === "close-note").sort(memberOrder);
  return {
    pointers: members.filter(({ kind }) => kind !== "close-note"),
    noteBlock: notes.length === 0 ? [] : [closeNotePointerLabel(id, notes.length), ...notes.map(({ key, sha16 }) => closeNotePointerLine(key, sha16))],
  };
}

/** A record belongs to a closed row of exactly one id (ranges and shared rows keep the legacy form). */
export const singleRecordRow = (row: Pick<LedgerRow, "ids">) => row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;

const legacyOwners = new WeakMap<readonly string[], Set<string>>();

/** Whether `id` still has anything in 附录 in the legacy form: pointers, close notes, a kept body or a criteria items record. */
export function hasLegacyClosedAttachments(ledger: Ledger, id: string): boolean {
  let owners = legacyOwners.get(ledger.lines);
  if (!owners) {
    owners = new Set<string>();
    for (const pointer of archivedPointers(ledger)) owners.add(pointer.id);
    const notes = inventoryCloseNotes(ledger);
    for (const note of notes.notes) owners.add(note.id);
    for (const pointer of notes.pointers) owners.add(pointer.id);
    for (const kept of archiveInventory(ledger).archives) owners.add(kept.id);
    for (const record of inventoryCriteriaItemsRecords(ledger).records) owners.add(record.id);
    legacyOwners.set(ledger.lines, owners);
  }
  return owners.has(id);
}

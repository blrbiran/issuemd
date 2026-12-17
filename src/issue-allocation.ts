import type { IdSpan } from "./issue-id.js";
import type { ProseReference } from "./ledger-search.js";
import type { CloseNoteInventory } from "./close-notes.js";

export function unknownCloseNoteOwner(inventory: CloseNoteInventory) {
  return inventory.problems.find(({ id }) => !id);
}

export type AllocationCitation = { ids?: readonly IdSpan[]; archived?: { kind: string; key: string } };
export type SkippedAllocation = { id: string; line?: number; cited?: true; archived?: { kind: string; key: string } };

/** One auto-new transition; all lookups reflect this item's logical prefix. */
export function nextIssueAllocation(max: number, held: {
  skipped(id: number): boolean;
  cited(id: number): AllocationCitation | undefined;
  prose(id: string): ProseReference | undefined;
  note(id: string): boolean;
}): { next: number; skipped: SkippedAllocation[] } {
  const skipped: SkippedAllocation[] = [];
  let next = max + 1;
  while (Number.isSafeInteger(next)) {
    if (held.skipped(next)) { next++; continue; }
    const id = String(next);
    const cited = held.cited(next);
    const prose = held.prose(id);
    if (!cited && !prose && !held.note(id)) break;
    if (prose) skipped.push({ id, line: prose.line, ...(prose.archived ? { archived: prose.archived } : {}) });
    const span = cited?.ids?.find(({ suffix, start, end }) => suffix === "" && start <= next && next <= end);
    if (cited && !prose) skipped.push({ id: span && span.end > next ? `${next}–${span.end}` : id, cited: true,
      ...(cited.archived ? { archived: cited.archived } : {}) });
    // A dense cited interval can be skipped without expanding it.
    next = span ? span.end + 1 : next + 1;
  }
  return { next, skipped };
}

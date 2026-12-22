import { exactKey, frameIssueId, type IdSpan } from "./issue-id.js";
import { reservesProseAt, type ProseReference } from "./ledger-search.js";
import type { CloseNoteInventory } from "./close-notes.js";

export type ArchiveOwnerFrame = { kind: string; key: string };

/** First verified history witness for each exact issue ID, not its numeric family. */
export function archivedIssueOwners(frames: Iterable<ArchiveOwnerFrame>): Map<string, ArchiveOwnerFrame> {
  const owners = new Map<string, ArchiveOwnerFrame>();
  for (const { kind, key } of frames) {
    const owner = frameIssueId(kind, key);
    if (!owner) continue;
    const id = exactKey(owner);
    if (!owners.has(id)) owners.set(id, { kind, key });
  }
  return owners;
}

export function hiddenSkipRecovery(line: number): string {
  return `a hidden preamble marker at L${line}; verify its history and resolve the hidden records before retrying (a valid skipped ID must be recorded only in the standalone marker)`;
}

export function unknownCloseNoteOwner(inventory: CloseNoteInventory) {
  return inventory.problems.find(({ id }) => !id);
}

export type AllocationCitation = { ids?: readonly IdSpan[]; archived?: { kind: string; key: string } };
type AllocationReference = ProseReference & { item?: number };
type ReferenceHold = { reference: AllocationReference; ambiguous?: true };
export type SkippedAllocation = { id: string; line?: number; item?: number; cited?: true; ambiguous?: true; owner?: true; archived?: ArchiveOwnerFrame };

export function allocationReferences() {
  const first = new Map<string, AllocationReference>();
  const explicit = new Map<string, AllocationReference>();
  return {
    add(references: readonly AllocationReference[]) {
      for (const ref of references) {
        if (ref.external) continue;
        const prior = first.get(ref.id);
        if (!prior || (prior.historical && !ref.historical)) first.set(ref.id, ref);
        if (ref.local && !ref.historical && !explicit.has(ref.id)) explicit.set(ref.id, ref);
      }
    },
    at(id: string, ceiling: number): ReferenceHold | undefined {
      const ref = first.get(id);
      if (!ref) return;
      if (!ref.historical && reservesProseAt(ref, ceiling)) return { reference: ref };
      const local = explicit.get(id);
      return local ? { reference: local } : { reference: ref, ambiguous: true };
    },
  };
}

export function firstAllocationReference(...holds: (ReferenceHold | undefined)[]): ReferenceHold | undefined {
  return holds.find((hold) => hold && !hold.ambiguous) ?? holds.find((hold) => hold !== undefined);
}

export function recordableProseSkip(step: SkippedAllocation): step is SkippedAllocation & { line: number } {
  return step.line !== undefined && !step.archived && !step.ambiguous;
}

export function avoidedCitation(step: SkippedAllocation, beforeItem?: number) {
  const { id, line, item, archived } = step;
  return { id: Number(id), ...(archived ? { archived } : { line, ...(item === undefined ? {} : { item }) }), ...(beforeItem === undefined ? {} : { beforeItem }) };
}

export function avoidedCitationNotice(step: ReturnType<typeof avoidedCitation>): string {
  const source = "archived" in step ? `archived ${step.archived.kind} frame ${step.archived.key}`
    : step.item === undefined ? `source L${step.line}` : `item ${step.item} L${step.line}`;
  return `note: ${step.beforeItem === undefined ? "" : `before item ${step.beforeItem}, `}avoided #${step.id} (unqualified reference at ${source}); this does not establish that the id was unused`;
}

/** One auto-new transition; all lookups reflect this item's logical prefix. */
export function nextIssueAllocation(max: number, held: {
  skipped(id: number): boolean;
  cited(id: number): AllocationCitation | undefined;
  prose(id: string): ReferenceHold | undefined;
  note(id: string): boolean;
  owner(id: string): ArchiveOwnerFrame | undefined;
}): { next: number; skipped: SkippedAllocation[] } {
  const skipped: SkippedAllocation[] = [];
  let next = max + 1;
  while (Number.isSafeInteger(next)) {
    if (held.skipped(next)) { next++; continue; }
    const id = String(next);
    const cited = held.cited(next);
    if (cited) {
      const span = cited.ids?.find(({ suffix, start, end }) => suffix === "" && start <= next && next <= end);
      skipped.push({ id: span && span.end > next ? `${next}–${span.end}` : id, cited: true,
        ...(cited.archived ? { archived: cited.archived } : {}) });
      // A dense cited interval can be skipped without expanding it.
      next = span ? span.end + 1 : next + 1;
      continue;
    }
    if (held.note(id)) { next++; continue; }
    const owner = held.owner(id);
    if (owner) {
      if (owner.kind !== "close-note") skipped.push({ id, owner: true, archived: owner });
      next++;
      continue;
    }
    const hold = held.prose(id);
    if (!hold) break;
    const { line, item, archived } = hold.reference;
    skipped.push({ id, line, ...(item === undefined ? {} : { item }), ...(archived ? { archived } : {}), ...(hold.ambiguous ? { ambiguous: true } : {}) });
    next++;
  }
  return { next, skipped };
}

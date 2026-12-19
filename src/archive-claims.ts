import type { FrameIdentities } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { archivedPointers, inPlaceMarkers, type parseLedger } from "./ledger.js";
import { exactKey, frameIssueId, singletonSpan, type IdSpan } from "./issue-id.js";

/**
 * W271, W282 and both retirement sources project note ownership alike. The
 * owner keeps its suffix: a note for `22a` holds 22a, not the bare 22
 * (round 41 E4), and makes 22 a suffixed family (dogfood #320). W282 still
 * marks the base, as for any suffixed span.
 */
export function archiveCloseNoteSpans(frames: readonly { kind: string; key: string }[]): IdSpan[] {
  const ids = new Map<string, IdSpan>();
  for (const { kind, key } of frames) {
    if (kind !== "close-note") continue;
    const owner = frameIssueId(kind, key);
    if (owner) ids.set(exactKey(owner), singletonSpan(owner));
  }
  return [...ids.values()];
}

export type ArchiveClaim = { kind: string; id: string; sha16: string };

/** Every live ledger pointer relying on the companion, with notes keyed by ID.N. */
export function reliedPointers(ledger: ReturnType<typeof parseLedger>): ArchiveClaim[] {
  const notes = ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))
    ? inventoryCloseNotes(ledger).pointers.map(({ key, sha16 }) => ({ kind: "close-note", id: key, sha16 })) : [];
  // #385: a closed row's record pointer relies on its record frame like any pointer.
  const records = ledger.rows.closed.flatMap(({ record }) => record ? [{ kind: "record", id: record.id, sha16: record.sha16 }] : []);
  return [...archivedPointers(ledger), ...inPlaceMarkers(ledger), ...notes, ...records];
}

/** Resolve the actual live claim, not merely the name in a companion header. */
export function unmatchedArchiveClaim(claims: readonly ArchiveClaim[], identities: FrameIdentities): ArchiveClaim | undefined {
  return claims.find(({ kind, id, sha16 }) => {
    const frames = identities.prefix(kind, id, sha16);
    return frames.length !== 1 || (frames[0]!.count ?? 1) !== 1;
  });
}

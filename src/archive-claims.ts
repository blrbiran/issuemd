import type { FrameIdentities } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { archivedPointers, inPlaceMarkers, type parseLedger } from "./ledger.js";
import { exactKey, frameIssueId, rowHolding, singletonSpan, type IdSpan } from "./issue-id.js";
import { resolveRecordFrames } from "./closed-record.js";
import { parseRowPayload, type ArchiveClaim, type FrameLookup } from "./frame-dependencies.js";
import { movedRows } from "./archived-row.js";
import { archivedRows } from "./archived-rows-marker.js";
import { resolveBodyEvidence } from "./archived-body-claims.js";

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

/** Every live ledger pointer relying on the companion, with notes keyed by ID.N. */
export function reliedPointers(ledger: ReturnType<typeof parseLedger>): ArchiveClaim[] {
  const notes = ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))
    ? inventoryCloseNotes(ledger).pointers.map(({ id, key, sha16 }): ArchiveClaim =>
      ({ kind: "close-note", id: key, sha16, ...(rowHolding(ledger.rows.open, id) ? { history: true as const } : {}) })) : [];
  // #385: a closed row's record pointer relies on its record frame like any pointer.
  const records = ledger.rows.closed.flatMap(({ record }) => record ? [{ kind: "record", id: record.id, sha16: record.sha16 }] : []);
  const rows = archivedRows(ledger).rows.size === 0 ? [] : [...movedRows(ledger)].map(([id, sha16]) => ({ kind: "row", id, sha16 }));
  return [...archivedPointers(ledger), ...inPlaceMarkers(ledger), ...notes, ...records, ...rows];
}

/** Resolve the actual live claim, not merely the name in a companion header. */
export function unmatchedArchiveClaim(claims: readonly ArchiveClaim[], identities: FrameIdentities): ArchiveClaim | undefined {
  return claims.find(({ kind, id, sha16 }) => {
    const frames = identities.prefix(kind, id, sha16);
    return frames.length !== 1 || (frames[0]!.count ?? 1) !== 1;
  });
}

/** Live (or moved) row → record → member → archived body evidence. Orphan payloads need not be readable. */
export function issueArchiveHistoryProblem<F>(claims: readonly ArchiveClaim[], find: FrameLookup<F>, load: (frame: F) => string[]): string | undefined {
  const bodies = new Map<string, ArchiveClaim>();
  const addBody = (id: string, sha16: string) => bodies.set(`${id}:${sha16}`, { kind: "body", id, sha16 });
  const records: ArchiveClaim[] = [];
  for (const { kind, id, sha16 } of claims) {
    if (kind !== "row") continue;
    const found = find("row", id, sha16);
    const row = "frame" in found ? parseRowPayload(id, load(found.frame)) : undefined;
    if (!row || "problem" in row) return `cannot verify the archived row of #${id} (W278)`;
    if (row.record) records.push({ kind: "record", id, sha16: row.record.sha16 });
  }
  for (const { kind, id, sha16 } of [...claims, ...records]) {
    if (kind === "body") { addBody(id, sha16); continue; }
    if (kind !== "record") continue;
    const record = resolveRecordFrames(id, sha16, find, load);
    if (!("members" in record)) return `cannot verify closed record #${id} (W278)`;
    const unresolved = record.unresolved[0]?.member;
    if (unresolved) return `cannot verify ${unresolved.kind} member ${unresolved.key} of closed record #${id} (W278)`;
    for (const member of record.members) if (member.kind === "body") addBody(member.key, member.sha16);
  }
  for (const { id, sha16 } of bodies.values()) {
    const body = find("body", id, sha16);
    if (!("frame" in body)) return `no unique archive body for #${id} (W278)`;
    const checked = resolveBodyEvidence(id, load(body.frame), (key, sha) => {
      const evidence = find("evidence", key, sha);
      return "frame" in evidence ? evidence.frame : undefined;
    }, true);
    if ("problem" in checked) return checked.problem.replace(/; (?:restore the evidence before exporting|repair it before expunging)$/u, "");
  }
}

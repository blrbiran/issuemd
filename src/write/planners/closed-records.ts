/**
 * `compact --closed-records` (#385): migrate closed issues to record
 * pointers. Each closed id's legacy attachments collapse through the same
 * `collapseRecord` a close uses. Ids that cannot take a record are skipped and named; an
 * explicitly selected one refuses the run. One preview, one plan token.
 */
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import { err } from "../../cli-result.js";
import { collapseRecord, mergeRecord, recordsWithLegacyAttachments, resolveRecordFrames, singleRecordRow, type RecordFrameLookup, type RecordMember, type Renumbered } from "../../closed-record.js";
import { idText, rowHolding } from "../../issue-id.js";
import { parseLedger, requireWritableAppendix } from "../../ledger.js";
import { closeNoteProblemText, inventoryCloseNotes } from "../../close-notes.js";
import { damagedRegionChange } from "../../close-note-protection.js";
import { indexFrameLookup, materializedFrameIdentities, payloadSha, type Frame, type FrameInput } from "../../archive-file.js";
import { planBound } from "../text.js";
import { noChanges } from "../noop.js";
import type { Planner } from "../types.js";

export type ClosedRecordsInput = { given: string | undefined; ids: ReadonlySet<string> | undefined; json: boolean };

const verb = "issuemd compact --closed-records";

export const planClosedRecords: Planner<ClosedRecordsInput> = (snap, { given, ids }) => {
  const { context, dryRun: dry } = snap;
  const { loaded, ledger } = snap.source;
  const dates = snap.dates();
  const date = dates.given ?? dates.today;
  if (!snap.archive().writesSupported()) return err(`${verb}: archive file writes are not supported on this platform; nothing written\n`, 2);
  const { archive, identity, guard } = snap.archive().closedRecordsArchive();
  const options = { closedRecords: ids ? [...ids].sort() : "all", companion: identity };
  const token = compactPlanToken(loaded.snapshot, options, undefined, snap.openedIdentityKey(), date, given != null ? parsePlanToken(given) : undefined);
  const stale = `${verb}: the ledger, companion or selection changed since the preview ${planBound()}\n`;
  if (given != null && given !== token) return snap.retryPreview(stale, "plan-changed");

  const rows = ledger.rows.closed.filter((row) => singleRecordRow(row) && (!ids || ids.has(idText(row.ids[0]!))));
  const misplaced = ledger.rows.closed.filter((row) => row.record && !singleRecordRow(row));
  if (ids) {
    const present = new Set(rows.map((row) => idText(row.ids[0]!)));
    const misplacedSelection = [...ids].find((id) => rowHolding(misplaced, id));
    if (misplacedSelection) return err(`${verb}: #${misplacedSelection}: a shared row cannot own a closed record (W278); nothing written\n`, 3);
    const absent = [...ids].filter((id) => !present.has(id));
    if (absent.length > 0) return err(`${verb}: no single-id closed row for ${absent.map((id) => `#${id}`).join(", ")}; nothing written\n`, 2);
  }
  const parsed = archive.problem ? undefined : archive.parsed;
  const identities = parsed && materializedFrameIdentities(parsed);
  const indexed = parsed && indexFrameLookup(parsed);
  const find: RecordFrameLookup<Frame> = (kind, key, sha) => {
    const matches = identities?.prefix(kind, key, sha) ?? [];
    const count = matches.reduce((total, match) => total + (match.count ?? 1), 0);
    if (count > 1) return { ambiguous: count } as const;
    const found = indexed?.(kind, key, sha);
    return found && "frame" in found ? found : { missing: true } as const;
  };
  let lines = [...loaded.lines];
  const frames: FrameInput[] = [];
  const migrated: string[] = [];
  const skipped: { id: string; reason: string }[] = ids ? [] : misplaced.map((row) => ({ id: row.record!.id, reason: "a shared row cannot own a closed record (W278)" }));
  const renumbered: Renumbered[] = [];
  // A record an older writer added attachments next to is merged with them.
  const mixed = new Set(recordsWithLegacyAttachments(ledger));
  // A record replaces 附录 pointers: the first id that would touch them asks
  // the appendix gate, so an ambiguous appendix is its sentence, exit 3, and
  // not a per-id skip (round 14 §2.2).
  let gated = false;

  // Damaged close-note history is read-only (round 16 §2.3): an id whose
  // collapse would change it is skipped here, so the others still go; the
  // write gate judges the whole write the same way. Every id kept before it
  // kept the region, so the reason names the problem at its line in the file.
  const bounding = inventoryCloseNotes(ledger).problems[0];
  const view = (text: readonly string[]) => parseLedger(text.join("\n") + (loaded.doc.finalNewline ? "\n" : ""));
  let current = bounding && view(lines);
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    let members: RecordMember[] | undefined;
    if (row.record) {
      const resolved = resolveRecordFrames(id, row.record.sha16, find, (frame) => frame.payload);
      const reason = row.record.id !== id || row.record.count !== 1 ? "the closed row does not own a unique record pointer"
        : archive.problem ? archive.problem
        : "missing" in resolved ? `record ${id} is missing from the companion`
        : "ambiguous" in resolved ? `record ${id} matches ${resolved.ambiguous} frames in the companion`
        : "problem" in resolved ? resolved.problem
        : resolved.unresolved.length > 0 ? memberProblem(resolved.unresolved[0]!) : undefined;
      if (reason) { skipped.push({ id, reason: `${reason} (W278)` }); continue; }
      if (!mixed.has(id)) continue;
      if ("members" in resolved) members = resolved.members;
    }
    const collapsed: ReturnType<typeof mergeRecord> = members
      ? mergeRecord(lines, id, members, date, verb, () => archive)
      : (() => { const plain = collapseRecord(lines, id, date, verb, () => archive); return "skip" in plain ? plain : { ...plain, renumbered: [] }; })();
    if (!gated && ("skip" in collapsed || collapsed.members.length > 0)) { requireWritableAppendix(ledger); gated = true; }
    if ("skip" in collapsed) { skipped.push({ id, reason: collapsed.skip }); continue; }
    if (collapsed.members.length === 0) continue;
    const pending = collapsed.frames.map(({ kind, key, payload }) => ({ kind, key, sha256: payloadSha(payload) }));
    // Publication reuses byte-identical frames, including ones already duplicated.
    // Count the physical identities the resulting pointer would see, not just
    // the fact that the planner proposed to publish a frame with that key.
    const record = pending.find(({ kind }) => kind === "record")!;
    let missingMember: string | undefined;
    for (const member of [...collapsed.members, { kind: "record", key: id, sha16: record.sha256.slice(0, 16) }]) {
      const { kind, key, sha16 } = member;
      const existing = identities?.prefix(kind, key, sha16) ?? [];
      const fresh = pending.find((frame) => frame.kind === kind && frame.key === key && frame.sha256.startsWith(sha16));
      const count = existing.reduce((total, match) => total + (match.count ?? 1), 0) +
        Number(!!fresh && !existing.some(({ meta }) => meta.sha256 === fresh.sha256));
      if (count !== 1) { missingMember = memberProblem({ member, count }); break; }
    }
    if (missingMember) { skipped.push({ id, reason: `${missingMember} (W278)` }); continue; }
    if (current) {
      const next = view(collapsed.lines);
      if (damagedRegionChange(current, next)) { skipped.push({ id, reason: closeNoteProblemText(ledger, bounding!) }); continue; }
      current = next;
    }
    lines = collapsed.lines;
    frames.push(...collapsed.frames);
    migrated.push(id);
    renumbered.push(...collapsed.renumbered);
  }
  if (ids && skipped.length > 0) {
    return err(`${verb}: ${skipped.map(({ id, reason }) => `#${id}: ${reason}`).join("; ")}; nothing written\n`, 3);
  }
  const report = [
    ...(skipped.length > 0 ? [`skipped: ${skipped.map(({ id, reason }) => `#${id} (${reason})`).join("; ")}`] : []),
    ...(renumbered.length > 0 ? [`renumbered close notes an older issuemd added: ${renumbered.map(({ id, from, to }) => `#${id} ${from} → ${to}`).join(", ")}`] : []),
  ].map((line) => `${line}\n`).join("");
  const extra = { migrated, skipped, renumbered };
  if (migrated.length === 0) {
    const drift = identity.length === 4 ? guard?.recheck() : undefined;
    if (drift) return drift;
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: report, snapshotNote: true }, context, loaded, { kind: "if-plan", token });
    return { done: { ...none, meta: { ...none.meta!, plan: token, extra } } };
  }
  const receipt = `compact --closed-records: ${migrated.length} closed issue(s) recorded`;
  return {
    change: { candidate: lines },
    ...(frames.length > 0 ? { frames } : {}),
    gate: {
      report,
      receipt,
      previewReceipt: receipt.replace("recorded", "to record"),
      ...(frames.length > 0 ? { archiveRefusal: (reason: string) => ({ stderr: `${verb}: ${reason}; nothing written\n` }), archiveSummary: true } : {}),
      archivedMarkers: { allowDrop: false },
      beforeReplace: guard,
      archiveMoveReview: {},
      // The legacy pair is unchanged: every move proved itself in collapseRecord.
      judged: { source: loaded.lines, candidate: loaded.lines },
      extra,
    },
    token: { value: token, stale },
    ...(frames.length > 0 ? { archiveReceipt: { plan: token, extra } } : {}),
  } as ReturnType<Planner<ClosedRecordsInput>>;
};

function memberProblem({ member, count }: { member: { kind: string; key: string; sha16: string }; count: number }): string {
  return `${member.kind} frame ${member.key} sha256 ${member.sha16} ${count === 0 ? "is missing from the companion" : `matches ${count} companion frames`}`;
}

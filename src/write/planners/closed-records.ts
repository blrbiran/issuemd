/**
 * `compact --closed-records` (#385): migrate closed issues to record
 * pointers. Each closed id's legacy attachments collapse through the same
 * `collapseRecord` a close uses. Ids that cannot take a record are skipped and named; an
 * explicitly selected one refuses the run. One preview, one plan token.
 */
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import { err } from "../../cli-result.js";
import { LEDGER } from "../../cli-text.js";
import { collapseRecord, staleCriteriaNote, legacyRecordAttachmentIds, mergeRecord, resolveRecordFrames, singleRecordRow, type Renumbered } from "../../closed-record.js";
import type { FrameLookup, RecordMember } from "../../frame-dependencies.js";
import { idText, rowHolding } from "../../issue-id.js";
import { lostRecordLines, parseLedger, requireWritableAppendix } from "../../ledger.js";
import { closeNoteProblemText, inventoryCloseNotes } from "../../close-notes.js";
import { damagedRegionChange } from "../../close-note-protection.js";
import { frameIdentityKey, materializedFrameIdentities, payloadSha, type Frame, type FrameInput } from "../../archive-file.js";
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
  const token = compactPlanToken(loaded.snapshot, options, snap.openedIdentityKey(), date, given != null ? parsePlanToken(given) : undefined);
  const stale = `${verb}: the ledger, companion or selection changed since the preview ${planBound()}\n`;
  if (given != null && given !== token) return snap.retryPreview(stale, "plan-changed");

  const rows = ledger.rows.closed.filter((row) => singleRecordRow(row) && (!ids || ids.has(idText(row.ids[0]!))));
  const misplaced = ledger.rows.closed.filter((row) => row.record && !singleRecordRow(row));
  const shared = ledger.rows.closed.filter((row) => !row.record && !singleRecordRow(row));
  const splitFirst = (id: string) => `shares a closed row with other ids; give it its own row first: issuemd split ${LEDGER} ${id} --dry-run`;
  if (ids) {
    const present = new Set(rows.map((row) => idText(row.ids[0]!)));
    const misplacedSelection = [...ids].find((id) => rowHolding(misplaced, id));
    if (misplacedSelection) return err(`${verb}: #${misplacedSelection}: a shared row cannot own a closed record (W278); nothing written\n`, 3);
    const absent = [...ids].filter((id) => !present.has(id));
    const sharing = absent.find((id) => rowHolding(shared, id));
    if (sharing) return err(`${verb}: #${sharing} ${splitFirst(sharing)}; nothing written\n`, 2);
    if (absent.length > 0) return err(`${verb}: no single-id closed row for ${absent.map((id) => `#${id}`).join(", ")}; nothing written\n`, 2);
  }
  const parsed = archive.problem ? undefined : archive.parsed;
  const identities = parsed && materializedFrameIdentities(parsed);
  const payloads = parsed && new Map(parsed.frames.map((frame) => [frameIdentityKey(frame), frame]));
  const find: FrameLookup<Frame> = (kind, key, sha) => {
    const matches = identities?.prefix(kind, key, sha) ?? [];
    const count = matches.reduce((total, match) => total + (match.count ?? 1), 0);
    if (count > 1) return { ambiguous: count } as const;
    const frame = matches[0] && payloads?.get(frameIdentityKey(matches[0].meta));
    return frame ? { frame } : { missing: true };
  };
  let lines = [...loaded.lines];
  const frames: FrameInput[] = [];
  const migrated: string[] = [];
  const skipped: { id: string; reason: string }[] = ids ? [] : misplaced.map((row) => ({ id: row.record!.id, reason: "a shared row cannot own a closed record (W278)" }));
  const renumbered: Renumbered[] = [];
  const staleCriteriaRecords: string[] = [];
  const notes = inventoryCloseNotes(ledger);
  const attachments = legacyRecordAttachmentIds(ledger, notes);
  if (!ids && shared.length > 0) {
    for (const id of attachments) if (rowHolding(shared, id)) skipped.push({ id, reason: splitFirst(id) });
  }
  const lostOwners = new Set(lostRecordLines(ledger).map(({ key }) => key.split(".", 1)[0]!));
  const unownedDamage = notes.problems.findIndex(({ id }) => id === undefined);
  const firstDamage = new Map<string, number>();
  for (const [index, { id }] of notes.problems.entries()) if (id !== undefined && !firstDamage.has(id)) firstDamage.set(id, index);
  const seen = new Set<string>(), duplicate = new Set<string>();
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    if (seen.has(id)) duplicate.add(id);
    else seen.add(id);
  }
  // A record replaces 附录 pointers: the first id that would touch them asks
  // the appendix gate, so an ambiguous appendix is its sentence, exit 3, and
  // not a per-id skip (round 14 §2.2).
  let gated = false;

  // Damaged close-note history is read-only (round 16 §2.3): an id whose
  // collapse would change it is skipped here, so the others still go; the
  // write gate judges the whole write the same way. Every id kept before it
  // kept the region, so the reason names the problem at its line in the file.
  const bounding = notes.problems[0];
  const view = (text: readonly string[]) => parseLedger(text.join("\n") + (loaded.doc.finalNewline ? "\n" : ""));
  let current = bounding && ledger;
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
      if (!attachments.has(id)) continue;
      if ("members" in resolved) members = resolved.members;
    } else if (!duplicate.has(id)) {
      const owned = firstDamage.get(id) ?? Infinity;
      const problem = notes.problems[Math.min(owned, unownedDamage < 0 ? Infinity : unownedDamage)];
      if (problem && (unownedDamage >= 0 || current === ledger)) {
        // An unowned problem blocks every collapse. With owned damage,
        // preserve source coordinates until an earlier row actually moved.
        if (!gated) { requireWritableAppendix(ledger); gated = true; }
        skipped.push({ id, reason: closeNoteProblemText(ledger, problem) });
        continue;
      }
      if (!attachments.has(id) && !lostOwners.has(id)) continue;
    }
    const collapsed: ReturnType<typeof mergeRecord> = members
      ? mergeRecord(lines, id, members, date, verb, () => archive)
      : (() => { const plain = collapseRecord(lines, id, date, verb, () => archive); return "skip" in plain ? plain : { ...plain, renumbered: [] }; })();
    if (!gated && ("skip" in collapsed || collapsed.members.length > 0 || collapsed.staleCriteria)) { requireWritableAppendix(ledger); gated = true; }
    if ("skip" in collapsed) { skipped.push({ id, reason: collapsed.skip }); continue; }
    if (collapsed.members.length === 0 && !collapsed.staleCriteria) continue;
    const recorded = collapsed.members.length > 0;
    const pending = new Map(collapsed.frames.map(({ kind, key, payload }) => [`${kind}:${key}`, payloadSha(payload)]));
    // Publication reuses byte-identical frames, including ones already duplicated.
    // Count the physical identities the resulting pointer would see, not just
    // the fact that the planner proposed to publish a frame with that key.
    let missingMember: string | undefined;
    for (const member of recorded ? [...collapsed.members, { kind: "record", key: id, sha16: pending.get(`record:${id}`)!.slice(0, 16) }] : []) {
      const { kind, key, sha16 } = member;
      const existing = identities?.prefix(kind, key, sha16) ?? [];
      const fresh = pending.get(`${kind}:${key}`);
      const count = existing.reduce((total, match) => total + (match.count ?? 1), 0) +
        Number(fresh?.startsWith(sha16) && !existing.some(({ meta }) => meta.sha256 === fresh) || false);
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
    if (recorded) migrated.push(id);
    if (collapsed.staleCriteria) staleCriteriaRecords.push(id);
    renumbered.push(...collapsed.renumbered);
  }
  if (ids && skipped.length > 0) {
    return err(`${verb}: ${skipped.map(({ id, reason }) => `#${id}: ${reason}`).join("; ")}; nothing written\n`, 3);
  }
  const report = [
    ...(skipped.length > 0 ? [`skipped: ${skipped.map(({ id, reason }) => `#${id} (${reason})`).join("; ")}`] : []),
    ...(renumbered.length > 0 ? [`renumbered close notes an older issuemd added: ${renumbered.map(({ id, from, to }) => `#${id} ${from} → ${to}`).join(", ")}`] : []),
    ...(staleCriteriaRecords.length > 0 ? [staleCriteriaNote(staleCriteriaRecords.map((id) => `#${id}`))] : []),
  ].map((line) => `${line}\n`).join("");
  const extra = { migrated, skipped, renumbered, staleCriteriaRecords };
  if (migrated.length === 0 && staleCriteriaRecords.length === 0) {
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

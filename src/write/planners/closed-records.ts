/**
 * `compact --closed-records` (#385): migrate closed issues to record
 * pointers. Each closed id's legacy attachments collapse through the same
 * `collapseRecord` a close uses. Ids that cannot take a record are skipped and named; an
 * explicitly selected one refuses the run. One preview, one plan token.
 */
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import { err } from "../../cli-result.js";
import { collapseRecord, mergeRecord, recordMembers, recordsWithLegacyAttachments, singleRecordRow, type RecordMember, type Renumbered } from "../../closed-record.js";
import { idText } from "../../issue-id.js";
import { parseLedger, requireWritableAppendix } from "../../ledger.js";
import { closeNoteProblemText, inventoryCloseNotes } from "../../close-notes.js";
import { damagedRegionChange } from "../../close-note-protection.js";
import type { FrameInput } from "../../archive-file.js";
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
  const options = { closedRecords: ids ? [...ids].sort() : "all" };
  const token = compactPlanToken(loaded.snapshot, options, undefined, snap.openedIdentityKey(), date, given != null ? parsePlanToken(given) : undefined);
  const stale = `${verb}: the ledger or the selection changed since the preview ${planBound()}\n`;
  if (given != null && given !== token) return snap.retryPreview(stale, "plan-changed");
  if (!snap.archive().writesSupported()) return err(`${verb}: archive file writes are not supported on this platform; nothing written\n`, 2);

  const rows = ledger.rows.closed.filter((row) => singleRecordRow(row) && (!ids || ids.has(idText(row.ids[0]!))));
  if (ids) {
    const present = new Set(rows.map((row) => idText(row.ids[0]!)));
    const absent = [...ids].filter((id) => !present.has(id));
    if (absent.length > 0) return err(`${verb}: no single-id closed row for ${absent.map((id) => `#${id}`).join(", ")}; nothing written\n`, 2);
  }
  const archive = snap.archive().archiveForCheck(false);
  let lines = [...loaded.lines];
  const frames: FrameInput[] = [];
  const migrated: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const renumbered: Renumbered[] = [];
  // A record an older writer added attachments next to is merged with them.
  const mixed = new Set(recordsWithLegacyAttachments(ledger));
  // A record replaces 附录 pointers: the first id that would touch them asks
  // the appendix gate, so an ambiguous appendix is its sentence, exit 3, and
  // not a per-id skip (round 14 §2.2).
  let gated = false;
  const records = mixed.size > 0 ? recordMembers(ledger, archive, mixed) : new Map<string, RecordMember[]>();
  // Damaged close-note history is read-only (round 16 §2.3): an id whose
  // collapse would change it is skipped here, so the others still go; the
  // write gate judges the whole write the same way. Every id kept before it
  // kept the region, so the reason names the problem at its line in the file.
  const bounding = inventoryCloseNotes(ledger).problems[0];
  const view = (text: readonly string[]) => parseLedger(text.join("\n") + (loaded.doc.finalNewline ? "\n" : ""));
  let current = bounding && view(lines);
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    if (row.record && !mixed.has(id)) continue;
    const members = records.get(id);
    if (row.record && !members) { skipped.push({ id, reason: `its record cannot be read (see 'issuemd check')` }); continue; }
    const collapsed: ReturnType<typeof mergeRecord> = members
      ? mergeRecord(lines, id, members, date, verb, () => archive)
      : (() => { const plain = collapseRecord(lines, id, date, verb, () => archive); return "skip" in plain ? plain : { ...plain, renumbered: [] }; })();
    if (!gated && ("skip" in collapsed || collapsed.members.length > 0)) { requireWritableAppendix(ledger); gated = true; }
    if ("skip" in collapsed) { skipped.push({ id, reason: collapsed.skip }); continue; }
    if (collapsed.members.length === 0) continue;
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
      // The legacy pair is unchanged: every move proved itself in collapseRecord.
      judged: { source: loaded.lines, candidate: loaded.lines },
      extra,
    },
    token: { value: token, stale },
    ...(frames.length > 0 ? { archiveReceipt: { plan: token, extra } } : {}),
  } as ReturnType<Planner<ClosedRecordsInput>>;
};

/**
 * `compact --closed-records` (#385): migrate closed issues to record
 * pointers. Each closed id's legacy attachments collapse through the same
 * `collapseRecord` a close uses; a closed row that lost its pointer while
 * the archive still holds its record (and nothing in 附录 claims the id) gets
 * the pointer back. Ids that cannot take a record are skipped and named; an
 * explicitly selected one refuses the run. One preview, one plan token.
 */
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import { err } from "../../cli-result.js";
import { collapseRecord, hasLegacyClosedAttachments, parseRecordPayload, setRowRecord, singleRecordRow } from "../../closed-record.js";
import { idText } from "../../issue-id.js";
import { parseLedger } from "../../ledger.js";
import { recordPointerText } from "../../record-pointer.js";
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
  const newestRecord = new Map<string, { sha256: string; payload: string[] }>();
  for (const frame of archive?.parsed?.frames ?? []) if (frame.kind === "record") newestRecord.set(frame.key, frame);

  let lines = [...loaded.lines];
  const frames: FrameInput[] = [];
  const migrated: string[] = [];
  const restored: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    if (row.record) continue;
    const current = parseLedger(lines.join("\n"));
    if (!hasLegacyClosedAttachments(current, id)) {
      const newest = newestRecord.get(id);
      if (newest && !("problem" in parseRecordPayload(newest.payload, id))) {
        const at = current.rows.closed.find((candidate) => candidate.line === row.line)!.line;
        lines[at - 1] = setRowRecord(lines[at - 1]!, recordPointerText(id, newest.sha256.slice(0, 16)));
        restored.push(id);
      }
      continue;
    }
    const collapsed = collapseRecord(lines, id, date, verb, () => archive);
    if ("error" in collapsed) return err(`${collapsed.error}\n`, collapsed.code);
    if ("skip" in collapsed) { skipped.push({ id, reason: collapsed.skip }); continue; }
    if (collapsed.members.length === 0) continue;
    lines = collapsed.lines;
    frames.push(...collapsed.frames);
    migrated.push(id);
  }
  if (ids && skipped.length > 0) {
    return err(`${verb}: ${skipped.map(({ id, reason }) => `#${id}: ${reason}`).join("; ")}; nothing written\n`, 3);
  }
  const named = (list: string[]) => list.map((id) => `#${id}`).join(", ");
  const report = [
    ...(skipped.length > 0 ? [`skipped: ${skipped.map(({ id, reason }) => `#${id} (${reason})`).join("; ")}`] : []),
    ...(restored.length > 0 ? [`record pointer restored: ${named(restored)}`] : []),
  ].map((line) => `${line}\n`).join("");
  const extra = { migrated, restored, skipped };
  if (migrated.length === 0 && restored.length === 0) {
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: report, snapshotNote: true }, context, loaded, { kind: "if-plan", token });
    return { done: { ...none, meta: { ...none.meta!, plan: token, extra } } };
  }
  const receipt = `compact --closed-records: ${migrated.length} closed issue(s) recorded${restored.length ? `, ${restored.length} pointer(s) restored` : ""}`;
  return {
    change: { candidate: lines },
    ...(frames.length > 0 ? { frames } : {}),
    gate: {
      report,
      receipt,
      previewReceipt: receipt.replace("recorded", "to record").replace("restored", "to restore"),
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

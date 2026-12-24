/**
 * `compact --closed-records` (#385): migrate closed issues to record
 * pointers (src/write/collapse-closed.ts). Ids that cannot take a record are
 * skipped and named; an explicitly selected one refuses the run. A run over
 * every row also shortens old export records (src/legacy-exports.ts). One
 * preview, one plan token.
 */
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import { err } from "../../cli-result.js";
import { LEDGER } from "../../cli-text.js";
import { legacyRecordAttachmentIds, singleRecordRow, staleCriteriaNote } from "../../closed-record.js";
import { movedRowOf } from "../../archived-row.js";
import { idText, rowHolding } from "../../issue-id.js";
import { sectionName } from "../../ledger.js";
import { compactExportMarkers } from "../../legacy-exports.js";
import { collapseClosedRows, type SkippedRow } from "../collapse-closed.js";
import { missingRow } from "../refusals.js";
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
    const moved = absent.find((id) => movedRowOf(ledger, id));
    if (moved) return missingRow("compact --closed-records", ledger, moved);
    if (absent.length > 0) return err(`${verb}: no single-id closed row for ${absent.map((id) => `#${id}`).join(", ")}; nothing written\n`, 2);
  }
  const skipped: SkippedRow[] = ids ? [] : misplaced.map((row) => ({ id: row.record!.id, reason: "a shared row cannot own a closed record (W278)" }));
  if (!ids && shared.length > 0) {
    for (const id of legacyRecordAttachmentIds(ledger)) if (rowHolding(shared, id)) skipped.push({ id, reason: splitFirst(id) });
  }
  const collapsed = collapseClosedRows(snap.source, rows, archive, date, verb);
  // The records sit below the preamble, so the ledger's own line numbers still fit.
  const compacted = ids ? undefined : compactExportMarkers(ledger, collapsed.lines);
  const lines = compacted ?? collapsed.lines;
  const { frames, migrated, leftBodies, renumbered, staleCriteriaRecords } = collapsed;
  skipped.push(...collapsed.skipped);
  if (ids && skipped.length > 0) {
    return err(`${verb}: ${skipped.map(({ id, reason }) => `#${id}: ${reason}`).join("; ")}; nothing written\n`, 3);
  }
  const size = (all: readonly string[]) => Buffer.byteLength(all.join("\n"), "utf8") / 1024;
  const report = [
    ...(dry && (migrated.length > 0 || compacted) ? [`closed records: ${migrated.length} issue(s) to file; the ledger goes from ${size(loaded.lines).toFixed(1)} to ${size(lines).toFixed(1)} KiB`] : []),
    ...(skipped.length > 0 ? [`skipped: ${skipped.map(({ id, reason }) => `#${id} (${reason})`).join("; ")}`] : []),
    ...(leftBodies.length > 0 ? [`kept bodies left in ${sectionName(ledger, "appendix")}: ${leftBodies.map(({ id, reason }) => `#${id} (${reason})`).join("; ")}`] : []),
    ...(renumbered.length > 0 ? [`renumbered close notes an older issuemd added: ${renumbered.map(({ id, from, to }) => `#${id} ${from} → ${to}`).join(", ")}`] : []),
    ...(staleCriteriaRecords.length > 0 ? [staleCriteriaNote(staleCriteriaRecords.map((id) => `#${id}`))] : []),
    ...(compacted ? ["expunged-to:v2 records rewritten as one line per export file; the export files themselves were not read or changed"] : []),
  ].map((line) => `${line}\n`).join("");
  const extra = { migrated, skipped, leftBodies, renumbered, staleCriteriaRecords, ...(compacted ? { exportRecords: "compacted" as const } : {}) };
  if (migrated.length === 0 && staleCriteriaRecords.length === 0 && !compacted) {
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

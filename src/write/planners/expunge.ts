/** Plan verified export retirement and publication through the write executor. */
import type { ArchivePhysicalFacts, FrameMeta } from "../../archive-file.js";
import { captureArchiveWitness, inputsRefusal } from "../../cli-preview.js";
import { expungedRefusal } from "../../cli-shared.js";
import { err, type CliResult } from "../../cli-result.js";
import { freedIdListWithArchiveFacts } from "../../drop.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import type { ExpungeArchive } from "../../expunge-evidence.js";
import { joinDocument } from "../../io.js";
import { closedPhysicalRows, expungedIds, highWaterRecords, ID_MARKER_LIMIT, parseLedger } from "../../ledger.js";
import { unlinkedEvidence } from "../../ledger-check.js";
import type { ExpungeToTarget, Planner, WritePlan, WriteSnapshot } from "../types.js";
import { receiptIds } from "../../cli-format.js";
import { differentExpungeAliasPath, exposeNewRetirement, inventoryExpungeTo, setExportProofRoutes, verifiedRouteDeltaProblem } from "../../expunge-to.js";
import { proveExpungeOutput } from "../../expunge-output-proof.js";
import { MAX_EXPORT_BYTES, type ExportChunkProof } from "../../expunge-proof.js";
import { expungeConservationProblem, planExpunge, guardPublishedExpungeTarget, removedAttachmentLine, targetTailDiff, type Attachment, type PreparedTarget } from "../../expunge.js";
import { expungeOperationDestination, sameExpungePlace } from "../../expunge-destination.js";
import { planOnLegacyForm } from "../record-source.js";
import { singleRecordRow } from "../../closed-record.js";

type ExpungeInput = { ids: readonly string[]; to: string; json: boolean; records?: ReadonlyMap<string, string> };

const verb = "issuemd expunge";

/**
 * Expunge plans on the legacy form of closed records (#385): the export
 * carries the members and the record frame itself (#408); the archive keeps
 * the frames as history of an expunged owner.
 */
export const planExpungeRows: Planner<ExpungeInput> = (snap, input) => {
  const wanted = new Set(input.ids);
  const records = new Map(snap.source.ledger.rows.closed
    .filter((row) => row.record && singleRecordRow(row) && wanted.has(row.record.id))
    .map((row) => [row.record!.id, row.record!.sha16] as const));
  return planOnLegacyForm(snap, verb, input.ids, [], (legacy) => planExpungeLegacy(legacy, { ...input, records }));
};

const planExpungeLegacy: Planner<ExpungeInput> = (snap, input) => {
  const { loaded } = snap.source;
  const [dependency] = snap.context.readSet?.() ?? [];
  const plan = (archive: ExpungeArchive<FrameMeta>, facts?: ArchivePhysicalFacts) => {
    const witness = facts?.witness;
    if (!dependency || (witness && witness.path !== dependency.path)) {
      return snap.retryPreview(`${verb}: archive location changed while planning; re-run --dry-run\n`, "plan-changed");
    }
    captureArchiveWitness(snap.context, dependency.path, witness);
    const changedInputs = inputsRefusal(snap.context, snap.file, loaded.path);
    if (changedInputs) return changedInputs;
    if (archive.problem) return err(`${verb}: the archive cannot be verified (${archive.problem}); nothing written\n`, 3);
    return expungeRowsWithArchive(snap, input, archive, facts);
  };
  const scan = snap.archive().physicalFacts((facts) => {
    const { manifest, loadPayload, exact, witness } = facts;
    if (!witness) return err(`${verb}: could not bind the source archive; nothing written\n`, 3);
    const problem = manifest.encoding !== "ok" ? "archive is not LF UTF-8" :
      manifest.problems[0]?.message ?? (manifest.tornTail !== undefined ? "archive has an incomplete tail" : undefined);
    return plan({ frames: manifest.frames, load: loadPayload, physicalCount: ({ kind, key, sha256 }) => exact(kind, key, sha256)?.count ?? 0, problem }, facts);
  }, { witness: true });
  if ("value" in scan) return scan.value;
  if (scan.missing) return plan({ frames: [], load: () => [] });
  if (scan.problem?.includes("E130") || (!snap.dryRun && snap.context.gate?.inputs !== undefined)) {
    return snap.retryPreview(`${verb}: the reviewed archive is no longer usable (${scan.problem ?? "unavailable"}); re-run --dry-run\n`, "plan-changed");
  }
  return err(`${verb}: ${scan.problem ?? "cannot inspect the source archive"}; nothing written\n`, 3);
};

function expungeRowsWithArchive(snap: WriteSnapshot, { ids, to, json, records }: ExpungeInput, archive: ExpungeArchive<FrameMeta>, facts?: ArchivePhysicalFacts): WritePlan | CliResult {
  const { file, context } = snap;
  const dry = snap.dryRun;
  const { loaded, ledger } = snap.source;
  const plan = planExpunge(ledger, ids, archive, true, records);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  const attachments = new Map<string, Attachment>(plan.attachments.map((item) => [item.id, item]));
  const dependencies = [...(plan.frameProofs ?? [])];
  if (dependencies.length) {
    if (!facts) return err(`${verb}: source archive evidence is unavailable; nothing written\n`, 3);
    const selected = facts.selectedEnvelopes(dependencies.flatMap(([, frames]) => frames), MAX_EXPORT_BYTES);
    if ("problem" in selected) return err(`${verb}: ${selected.problem}; nothing written\n`, 3);
    let at = 0;
    for (const [id, frames] of dependencies) {
      const attachment = attachments.get(id) ?? { id, chunks: [] };
      attachments.set(id, { ...attachment, frames: selected.value.slice(at, at + frames.length) });
      at += frames.length;
    }
  }
  const peeked = snap.peek(to, { expungeTarget: { header: plan.header, rows: plan.rows, attachments: [...attachments.values()] } });
  if ("refusal" in peeked) return err(`${verb}: ${peeked.refusal}; nothing written\n`, peeked.code);
  if ("code" in peeked) return peeked;
  const { prepared, owner, existing, legacy } = peeked;
  const planned = expungeOperationDestination(prepared.path, prepared.parent, prepared.current ? [prepared.current.dev, prepared.current.ino, prepared.sha] : "absent");
  if ((dry || context.gate?.operation != null) && planned !== context.destination) {
    // The preview binds both the destination path and the state of its entry.
    return snap.retryPreview(sameExpungePlace(planned, context.destination)
      ? `${verb}: --to target changed while planning; re-run --dry-run\n`
      : `${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const selection = plan.rowIds.map((id, index) => {
    const attachment = attachments.get(id);
    const chunks: ExportChunkProof[] = [
      ...(attachment?.chunks ?? []).map((lines) => ({ kind: "inline" as const, lines })),
      ...(attachment?.frames ?? []).map((lines) => ({ kind: "frame" as const, lines })),
    ];
    return { id, row: plan.rows[index]!, chunks };
  });
  const verified = proveExpungeOutput(prepared.next, owner, prepared.recordedPath, plan.header, selection, existing, legacy);
  if ("problem" in verified) return err(`${verb}: cannot verify --to '${to}': ${verified.problem}; nothing written\n`, 3);
  const retired = parseLedger(joinDocument(plan.lines, loaded.doc));
  const visible = expungedIds(ledger).ownedIds.size ? retired.lines : exposeNewRetirement(retired, !highWaterRecords(ledger).some(({ owned }) => owned));
  const destinations = inventoryExpungeTo(visible === retired.lines ? retired : parseLedger(joinDocument(visible, loaded.doc)));
  const delta = { owner, path: prepared.recordedPath, proofs: verified.proofs };
  const lines = setExportProofRoutes(visible, destinations, delta, true);
  if (!lines) return err(`${verb}: cannot record unambiguous v2 proof routes within the ${ID_MARKER_LIMIT}-id limit; nothing written\n`, 3);
  const after = parseLedger(joinDocument(lines, loaded.doc));
  const expungedSet = new Set(plan.ids);
  // The expunged ids themselves stay reserved by the marker; anything else freed is refused.
  const touchesEvidence = (line: string) => line.includes("issuemd-evidence-") || line.includes("<!-- issuemd:archived kind=body ");
  if (plan.rows.some(touchesEvidence) || plan.attachments.some(({ chunks }) => chunks.some((lines) => lines.some(touchesEvidence)))) {
    // Both ledgers refer to the same read-only archive. The checker loads only
    // reachable bodies from this descriptor and discards each after inspection.
    const source = { frames: archive.frames, problem: archive.problem, load: archive.load };
    const old = new Set(unlinkedEvidence(ledger, loaded.path, undefined, source).map(({ anchor }) => anchor));
    const lost = unlinkedEvidence(after, loaded.path, undefined, source).find(({ anchor }) => !old.has(anchor));
    if (lost) return err(`${verb}: the removal would leave #${lost.anchor} without an evidence entry; keep its row or restore a link first; nothing written\n`, 3);
  }
  const reservations = archiveReservationFactsOf(archive.frames, archive.load, ledger.statuses.classOf);
  const freed = freedIdListWithArchiveFacts(ledger, after, reservations);
  if (freed.length > 0) return err(`${verb}: removing the row(s) and their attachments would free ids they reserve by reference (${freed.join(", ")}); nothing written\n`, 3);
  const conservation = expungeConservationProblem(ledger, after, plan);
  if (conservation) return err(`${verb}: refusing to write; ${conservation}; nothing written\n`, 3);
  const named = plan.ids.map((id) => `#${id}`);
  const movedRows = plan.rows.length;
  const closedRows = closedPhysicalRows(ledger);
  const bulk = movedRows >= 10 || (movedRows > 1 && movedRows > closedRows / 2)
    ? { closedRows, remaining: closedPhysicalRows(after), resolvedPath: prepared.path } : undefined;
  const scale = bulk ? `${movedRows} of ${bulk.closedRows} closed rows` : `${movedRows} row(s)`;
  const remaining = bulk ? `${bulk.remaining} remain in the ledger; ` : "";
  const targetReceipt = `${receiptIds(named, json)} → ${to} (${bulk ? `${scale}; ${remaining}` : ""}`;
  const how = !prepared.current ? "creates the file" : prepared.appendedRows === plan.rows.length ? "appends" : `appends ${prepared.appendedRows}; ${plan.rows.length - prepared.appendedRows} already there`;
  const attachmentInfo = [...attachments.values()].map(({ id, chunks, frames = [] }) => ({
    id, blocks: chunks.length + frames.length, lines: [...chunks, ...frames].reduce((total, chunk) => total + chunk.length, 0),
  }));
  const carried = attachmentInfo.map(({ id, lines, blocks }) => `  #${id} attachments: ${lines} line(s) in ${blocks} block(s) → '## Attachments of #${id}'\n`).join("");
  const alternate = dry ? differentExpungeAliasPath(file, prepared.path, prepared.recordedPath) : undefined;
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, json)}: ${scale} → ${to} (${remaining}+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the resolved ledger's directory (--to is resolved from the current working directory)\n` +
    (alternate === undefined ? "" : `  writes to ${JSON.stringify(prepared.path)}; interpreting the marker from the supplied directory would give ${JSON.stringify(alternate)}\n`);
  const removedLine = (line: number) => removedAttachmentLine(plan.removed, line);
  const extra = {
    expunged: plan.ids,
    attachments: attachmentInfo,
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current, format: "v2", ...bulk },
  };
  return {
    change: { candidate: lines },
    gate: {
      report,
      receipt: `expunged ${targetReceipt}verified destination recorded in issuemd:expunged-to:v2)`,
      previewReceipt: `expunge ${targetReceipt}record verified destination in issuemd:expunged-to:v2)`,
      expunged: expungedSet,
      validateCandidate(candidate) {
        const problem = verifiedRouteDeltaProblem(inventoryExpungeTo(ledger), candidate, delta);
        return problem ? err(`${verb}: ${problem}; nothing written\n`, 3) : undefined;
      },
      // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
      archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
      extra,
    },
    target: exportPublication(prepared, to),
    // `ids` sits between `warnings` and `extra` in a successful result's meta.
    finish: (result) => withIds(result, plan.ids),
  };
};

export function exportPublication(prepared: PreparedTarget, to: string): ExpungeToTarget {
  return {
    prepared,
    previewDiff: targetTailDiff(prepared),
    stage: "expunge-locked",
    durableDependency: { stage: "expunge-exact-before-ledger-rename", replacedReads: [], guardPublished: guardPublishedExpungeTarget },
    refused: (reason) => `${verb}: ${reason}\n`,
    kept: `inspect the export '${to}' and re-run --dry-run`,
    crashed: (detail) => err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${detail}\n`, 2),
    created: `note: created ${to} — commit it together with the ledger\n`,
    notDurable: (code) => `note: ${to} written; durability not confirmed (directory fsync: ${code})\n`,
  };
}

function withIds(result: CliResult, ids: string[]): CliResult {
  if (result.code !== 0 || !result.meta) return result;
  const { extra, ...rest } = result.meta;
  return { ...result, meta: { ...rest, ids, extra } };
}

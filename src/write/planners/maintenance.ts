/** Plan pruning and retirement; the executor owns publication and recovery. */
import { createdNote } from "../../cli-commit.js";
import { err, type CliResult } from "../../cli-result.js";
import { archiveNameOf, payloadSha, serializeArchiveFrame, type ArchiveWitness, type FrameInput, type FrameMeta } from "../../archive-file.js";
import { captureArchiveWitness, inputsRefusal } from "../../cli-preview.js";
import { freedIds, freedIdListWithArchiveFacts } from "../../drop.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import type { ExpungeArchive } from "../../expunge-evidence.js";
import { terminate } from "../../edit-plan.js";
import { joinDocument } from "../../io.js";
import {
  archivedPointers, archiveInventory, archiveFramingSnapshot, archivePayloadSnapshot, closedPhysicalRows, ID_MARKER_LIMIT, locateArchivePayload, parseLedger, retirementId, type ArchivePruneTarget, type Diagnostic,
} from "../../ledger.js";
import { checkParsedLedger, unlinkedEvidence } from "../../ledger-check.js";
import { setArchivedPointer } from "../../ledger-edit.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";
import { expungedRefusal } from "../../cli-shared.js";
import { receiptIds } from "../../cli-format.js";
import { differentExpungeAliasPath, inventoryExpungeTo, setExpungeTo } from "../../expunge-to.js";
import { expungeConservationProblem, planExpunge, guardPublishedExpungeTarget, removedAttachmentLine, targetTailDiff } from "../../expunge.js";
import { parseExactId } from "../../issue-id.js";
import { expungeOperationDestination, sameExpungePlace } from "../../expunge-destination.js";

type PruneInput = { idText: string; toArchive: boolean };

const errorIdentity = (diagnostics: Diagnostic[]) => diagnostics
  .map(({ code, id, message, expected, actual }) => `${code}|${id ?? ""}|${message}|${expected ?? ""}|${actual ?? ""}`)
  .sort()
  .join("\n");

export const planPrune: Planner<PruneInput> = (snap, { idText, toArchive }) => {
  const { file } = snap;
  const { loaded, ledger, errors } = snap.source;
  const found = snap.archive().prunableArchive(ledger, idText);
  if (found.refusal) {
    // A body already moved to the archive file has a pointer instead of a
    // kept-body archive (round 36 spec §8). Frames are never deleted in v1;
    // re-running --to-archive is a no-op once the frame is proven present.
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    if (found.refusal.code === 1 && own.length === 1) {
      const frame = snap.archive().readArchivedFrame("body", idText, own[0]!.sha16);
      if (!toArchive) {
        return err(`issuemd prune: #${idText}'s kept body is in ${frame.name ?? "the archive file"}; frames there are never pruned (v1)\n`, 2);
      }
      if ("problem" in frame) return err(`issuemd prune: #${idText}'s pointer leads nowhere: ${frame.problem} (W278); nothing written\n`, 3);
      return { change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true } }, gate: {} };
    }
    const locations = found.refusal.lines.map((line) => `L${line}`).join(", ");
    const where = locations ? ` (${locations})` : "";
    return err(`issuemd prune: #${idText}: ${found.refusal.reason}${where}; nothing written\n`, found.refusal.code);
  }
  const { start, end } = found.target;
  const candidate = removeAppendixBlock(ledger, start, end);
  const candidateLines = terminate(candidate, loaded.doc, loaded.lines);
  const candidateDoc = parseLedger(joinDocument(candidateLines, loaded.doc));
  const afterErrors = checkParsedLedger(candidateDoc, file).errors;
  if (errorIdentity(errors) !== errorIdentity(afterErrors)) {
    return err("issuemd prune: refusing to write; the deletion would change existing check errors\n", 3);
  }
  if (JSON.stringify(archivePayloadSnapshot(candidateDoc, idText)) !== JSON.stringify(archivePayloadSnapshot(ledger, idText)) ||
      JSON.stringify(archiveFramingSnapshot(candidateDoc, idText)) !== JSON.stringify(archiveFramingSnapshot(ledger, idText))) {
    return err("issuemd prune: refusing to write; another archive's payload or framing would change\n", 3);
  }
  if (!toArchive) {
    return {
      change: { candidate: candidateLines },
      gate: {
        report: `${snap.dryRun ? "would prune" : "pruned"} #${idText} archive at L${start}-L${end}\n`,
        receipt: `#${idText} archive pruned`,
        previewReceipt: `prune archive for #${idText}`,
        archivedMarkers: { hint: `Move the kept body into a frame instead, pointers included: issuemd prune ${file} ${idText} --to-archive\n` },
      },
    };
  }
  return planToArchive(snap, idText, found.target, candidateLines);
};

/**
 * --to-archive: the frame payload is exactly what reopen would restore from
 * this archive (spec §2): the v2/v3 payload, or for legacy the lines after
 * the heading, original H3 and provenance included.
 */
function planToArchive(snap: WriteSnapshot, idText: string, target: ArchivePruneTarget, candidateLines: string[]): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const { start, end } = target;
  const inventory = archiveInventory(ledger);
  const located = locateArchivePayload(ledger, target.section, inventory.masks).range!;
  const payload = located.version === "legacy"
    ? loaded.lines.slice(target.section.line_start, located.end)
    : loaded.lines.slice(located.start - 1, located.end);
  let frame: FrameInput;
  let moved: string[];
  try {
    frame = { kind: "body", key: idText, date: snap.dates().today, payload };
    serializeArchiveFrame(frame);
    moved = setArchivedPointer(candidateLines, parseLedger(candidateLines.join("\n")), idText, payloadSha(payload).slice(0, 16));
  } catch (error) {
    return err(`issuemd prune: #${idText}'s kept body cannot become an archive frame: ${(error as Error).message}; nothing written\n`, 3);
  }
  // Unlike close, moving a kept body is optional: refuse rather than let
  // `new` reuse ids that only its prose kept reserved (same rule as section --drop).
  const freed = freedIds(ledger, parseLedger(joinDocument(moved, loaded.doc)), snap.archive().reservations().archive);
  if (freed) {
    return err(`issuemd prune: moving #${idText}'s kept body out would free ids it reserves by reference (${freed}); nothing written\n`, 3);
  }
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  return {
    change: { candidate: moved },
    frames: [frame],
    gate: {
      report: `${snap.dryRun ? "would move" : "moved"} #${idText} kept body (L${start}-L${end}, ${payload.length} lines) to ${archiveName}\n`,
      receipt: `#${idText} kept body moved to ${archiveName}`,
      previewReceipt: `#${idText} move kept body to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd prune: ${reason}; nothing written\n` }),
    },
    finish(result, { archive: written }) {
      if (result.code !== 0 || !written || !result.meta) return result;
      // Same `archive` envelope as a backing-up close, so scripts read one shape.
      const described = written.frames[0]!;
      return {
        ...result,
        stderr: result.stderr + createdNote(written),
        meta: { ...result.meta, extra: { ...result.meta.extra, archive: {
          file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
          bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
        } } },
      };
    },
  };
}

type ExpungeInput = { ids: readonly string[]; to: string; json: boolean };

const verb = "issuemd expunge";

export const planExpungeRows: Planner<ExpungeInput> = (snap, input) => {
  const { ledger, loaded } = snap.source;
  if (inventoryExpungeTo(ledger).proofRoutes.size > 0) {
    return err("issuemd: legacy expunge cannot update a v2 proof ledger; use a build with v2 export publication\n", 3);
  }
  const [dependency] = snap.context.readSet?.() ?? [];
  const plan = (archive: ExpungeArchive<FrameMeta>, witness?: ArchiveWitness) => {
    if (!dependency || (witness && witness.path !== dependency.path)) {
      return snap.retryPreview(`${verb}: archive location changed while planning; re-run --dry-run\n`, "plan-changed");
    }
    captureArchiveWitness(snap.context, dependency.path, witness);
    const changedInputs = inputsRefusal(snap.context, snap.file, loaded.path);
    if (changedInputs) return changedInputs;
    if (archive.problem) return err(`${verb}: the archive cannot be verified (${archive.problem}); nothing written\n`, 3);
    return expungeRowsWithArchive(snap, input, archive);
  };
  const scan = snap.archive().physicalFacts(({ manifest, loadPayload, exact, witness }) => {
    const problem = manifest.problems[0]?.message ?? (manifest.tornTail !== undefined ? "archive has an incomplete tail" : undefined);
    return plan({ frames: manifest.frames, load: loadPayload, physicalCount: ({ kind, key, sha256 }) => exact(kind, key, sha256)?.count ?? 0, problem }, witness);
  }, { witness: true });
  if ("value" in scan) return scan.value;
  if (scan.missing) return plan({ frames: [], load: () => [] });
  if (scan.problem?.includes("E130") || (!snap.dryRun && snap.context.gate?.inputs !== undefined)) {
    return snap.retryPreview(`${verb}: the reviewed archive is no longer usable (${scan.problem ?? "unavailable"}); re-run --dry-run\n`, "plan-changed");
  }
  return err(`${verb}: ${scan.problem ?? "cannot inspect the source archive"}; nothing written\n`, 3);
};

function expungeRowsWithArchive(snap: WriteSnapshot, { ids, to, json }: ExpungeInput, archive: ExpungeArchive<FrameMeta>): WritePlan | CliResult {
  const { file, context } = snap;
  const dry = snap.dryRun;
  const { loaded, ledger } = snap.source;
  const plan = planExpunge(ledger, file, ids, archive);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  const peeked = snap.peek(to, { expungeTarget: { header: plan.header, rows: plan.rows, attachments: plan.attachments } });
  if ("refusal" in peeked) return err(`${verb}: ${peeked.refusal}; nothing written\n`, peeked.code);
  if ("code" in peeked) return peeked;
  const { prepared } = peeked;
  const planned = expungeOperationDestination(prepared.path, prepared.parent, prepared.current ? [prepared.current.dev, prepared.current.ino, prepared.sha] : "absent");
  if ((dry || context.gate?.operation != null) && planned !== context.destination) {
    // The preview binds both the destination path and the state of its entry.
    return snap.retryPreview(sameExpungePlace(planned, context.destination)
      ? `${verb}: --to target changed while planning; re-run --dry-run\n`
      : `${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const destination = { ids: plan.ids.map((id) => retirementId(parseExactId(id)!)), path: prepared.recordedPath };
  const destinations = inventoryExpungeTo(parseLedger(joinDocument(plan.lines, loaded.doc)));
  const lines = setExpungeTo(plan.lines, destinations, destination);
  if (!lines) return err(`${verb}: the expunge destination record would exceed the ${ID_MARKER_LIMIT}-id limit; nothing written\n`, 3);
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
  const carried = plan.attachments.map(({ id, chunks }) => `  #${id} attachments: ${chunks.reduce((total, chunk) => total + chunk.length, 0)} line(s) in ${chunks.length} block(s) → '## Attachments of #${id}'\n`).join("");
  const alternate = dry ? differentExpungeAliasPath(file, prepared.path, prepared.recordedPath) : undefined;
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, json)}: ${scale} → ${to} (${remaining}+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the resolved ledger's directory (--to is resolved from the current working directory)\n` +
    (alternate === undefined ? "" : `  writes to ${JSON.stringify(prepared.path)}; interpreting the marker from the supplied directory would give ${JSON.stringify(alternate)}\n`);
  const removedLine = (line: number) => removedAttachmentLine(plan.removed, line);
  const extra = {
    expunged: plan.ids,
    attachments: plan.attachments.map(({ id, chunks }) => ({ id, blocks: chunks.length, lines: chunks.reduce((total, chunk) => total + chunk.length, 0) })),
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current, ...bulk },
  };
  return {
    change: { candidate: lines },
    gate: {
      report,
      receipt: `expunged ${targetReceipt}destination recorded in issuemd:expunged-to)`,
      previewReceipt: `expunge ${targetReceipt}record destination in issuemd:expunged-to)`,
      expunged: expungedSet,
      // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
      archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
      extra,
    },
    target: {
      prepared,
      previewDiff: targetTailDiff(prepared),
      stage: "expunge-locked",
      durableDependency: { stage: "expunge-exact-before-ledger-rename", replacedReads: [], guardPublished: guardPublishedExpungeTarget },
      refused: (reason) => `${verb}: ${reason}\n`,
      kept: `inspect the export '${to}' and re-run --dry-run`,
      crashed: (detail) => err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${detail}\n`, 2),
      created: `note: created ${to} — commit it together with the ledger\n`,
      notDurable: (code) => `note: ${to} written; durability not confirmed (directory fsync: ${code})\n`,
    },
    // `ids` sits between `warnings` and `extra` in a successful result's meta.
    finish: (result) => withIds(result, plan.ids),
  };
};

function withIds(result: CliResult, ids: string[]): CliResult {
  if (result.code !== 0 || !result.meta) return result;
  const { extra, ...rest } = result.meta;
  return { ...result, meta: { ...rest, ids, extra } };
}

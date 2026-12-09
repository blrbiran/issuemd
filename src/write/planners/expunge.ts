/**
 * `expunge` (round 73 Task 12): remove closed rows (and their attachments)
 * from the ledger and move them to the plain Markdown file `--to` names. The
 * target is read through `snap.peek` and published by the executor under the
 * ledger lock before the ledger is written (phase "before-ledger"), with its
 * own words for a crash after it landed. The preview-required guard is the
 * executor's.
 *
 * @internal
 */
import { retryPreview } from "../../cli-token.js";
import { err, type CliResult } from "../../cli-result.js";
import { expungedRefusal } from "../../cli-shared.js";
import { receiptIds } from "../../cli-format.js";
import { joinDocument } from "../../io.js";
import { freedIdList } from "../../drop.js";
import { inventoryExpungeTo, setExpungeTo } from "../../expunge-to.js";
import { expungeConservationProblem, planExpunge, targetTailDiff } from "../../expunge.js";
import { expungeOperationDestination } from "../../expunge-destination.js";
import { parseLedger } from "../../ledger.js";
import type { Planner } from "../types.js";

export type ExpungeInput = { ids: readonly string[]; to: string; json: boolean };

const verb = "issuemd expunge";

export const planExpungeRows: Planner<ExpungeInput> = (snap, { ids, to, json }) => {
  const { file, context } = snap;
  const dry = snap.dryRun;
  const { loaded, ledger } = snap.source;
  const plan = planExpunge(ledger, file, ids);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  const peeked = snap.peek(to, { expungeTarget: { header: plan.header, rows: plan.rows, attachments: plan.attachments } });
  if ("refusal" in peeked) return err(`${verb}: ${peeked.refusal}; nothing written\n`, peeked.code);
  if ("code" in peeked) return peeked;
  const { prepared } = peeked;
  if ((dry || context.gate?.operation != null) && expungeOperationDestination(prepared.path, prepared.parent) !== context.destination) {
    return retryPreview(context, `${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const destination = { ids: plan.ids.map(Number), path: prepared.recordedPath };
  const destinations = inventoryExpungeTo(parseLedger(joinDocument(plan.lines, loaded.doc)));
  const lines = setExpungeTo(plan.lines, destinations, destination);
  const after = parseLedger(joinDocument(lines, loaded.doc));
  const expungedSet = new Set(plan.ids);
  // The expunged ids themselves stay reserved by the marker; anything else freed is refused.
  const freed = freedIdList(ledger, after, snap.archive().reservations().archive).filter((entry) => !expungedSet.has(entry.replace(/^#/, "")));
  if (freed.length > 0) return err(`${verb}: removing the row(s) and their attachments would free ids they reserve by reference (${freed.join(", ")}); nothing written\n`, 3);
  const conservation = expungeConservationProblem(ledger, after, plan);
  if (conservation) return err(`${verb}: refusing to write; ${conservation}; nothing written\n`, 3);
  const named = plan.ids.map((id) => `#${id}`);
  const receipt = `expunged ${receiptIds(named, json)} → ${to} (destination recorded in issuemd:expunged-to)`;
  const how = !prepared.current ? "creates the file" : prepared.appendedRows === plan.rows.length ? "appends" : `appends ${prepared.appendedRows}; ${plan.rows.length - prepared.appendedRows} already there`;
  const carried = plan.attachments.map(({ id, chunks }) => `  #${id} attachments: ${chunks.reduce((total, chunk) => total + chunk.length, 0)} line(s) in ${chunks.length} block(s) → '## Attachments of #${id}'\n`).join("");
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, json)}: ${plan.rows.length} row(s) → ${to} (+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the ledger's directory\n`;
  const removedLine = (line: number) => plan.removed.some(({ start, end }) => line >= start && line <= end);
  const extra = {
    expunged: plan.ids,
    attachments: plan.attachments.map(({ id, chunks }) => ({ id, blocks: chunks.length, lines: chunks.reduce((total, chunk) => total + chunk.length, 0) })),
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current },
  };
  return {
    change: { candidate: lines },
    gate: {
      report,
      receipt,
      expunged: expungedSet,
      // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
      archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
      extra,
    },
    extraTargets: [{
      phase: "before-ledger",
      target: peeked,
      previewDiff: targetTailDiff(prepared),
      stage: "expunge-locked",
      refused: (reason) => `${verb}: ${reason}\n`,
      kept: `the rows are in '${to}' (harmless; a rerun finds them and does not append them again)`,
      crashed: (detail) => err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${detail}\n`, 2),
      created: `note: created ${to} — commit it together with the ledger\n`,
      notDurable: (code) => `note: ${to} written; durability not confirmed (directory fsync: ${code})\n`,
    }],
    // `ids` sits between `warnings` and `extra` in a successful result's meta.
    finish: (result) => withIds(result, plan.ids),
  };
};

function withIds(result: CliResult, ids: string[]): CliResult {
  if (result.code !== 0 || !result.meta) return result;
  const { extra, ...rest } = result.meta;
  return { ...result, meta: { ...rest, ids, extra } };
}

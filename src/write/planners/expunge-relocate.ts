import { inputsRefusal } from "../../cli-preview.js";
import { err } from "../../cli-result.js";
import { receiptIds } from "../../cli-format.js";
import { expungeOperationDestination } from "../../expunge-destination.js";
import { proveExpungeOutput } from "../../expunge-output-proof.js";
import { inventoryExpungeTo, setExportProofRoutes, verifiedRouteDeltaProblem } from "../../expunge-to.js";
import { exportPublication } from "./expunge.js";
import type { Planner } from "../types.js";

export const planExpungeRelocation: Planner<{ ids: readonly string[]; to: string; json: boolean }> = (snap, { ids, to, json }) => {
  const verb = "issuemd expunge --relocate";
  const { ledger, loaded } = snap.source;
  const bundles = snap.readRelocationSources(ids, to);
  if ("code" in bundles) return bundles;
  const currentInputs = inputsRefusal(snap.context, snap.file, loaded.path);
  if (currentInputs) return currentInputs;
  const refuse = (reason: string) => err(`${verb}: ${reason}; nothing written\n`, 3);
  const header = bundles[0]?.header;
  if (!header || !bundles.every((bundle) => bundle.header.every((line, at) => line === header[at]))) {
    return refuse("the selected exports have different table headers; relocate them to separate targets");
  }
  const attachments = bundles.filter(({ chunks }) => chunks.length).map(({ id, chunks }) => ({
    id, chunks: chunks.filter(({ kind }) => kind === "inline").map(({ lines }) => lines),
    frames: chunks.filter(({ kind }) => kind === "frame").map(({ lines }) => lines),
  }));
  const peeked = snap.peek(to, { expungeTarget: { header, rows: bundles.map(({ row }) => row), attachments } });
  if ("refusal" in peeked) return refuse(peeked.refusal);
  if ("code" in peeked) return peeked;
  const { prepared, owner, existing, legacy } = peeked;
  const destination = expungeOperationDestination(prepared.path, prepared.parent, prepared.current ? [prepared.current.dev, prepared.current.ino, prepared.sha] : "absent");
  if (destination !== snap.context.destination) return snap.retryPreview(`${verb}: target changed while planning; re-run --dry-run\n`, "plan-changed");
  const verified = proveExpungeOutput(prepared.next, owner, prepared.recordedPath, header, bundles, existing, legacy);
  if ("problem" in verified) return refuse(verified.problem);
  const before = inventoryExpungeTo(ledger);
  const delta = { owner, path: prepared.recordedPath, proofs: verified.proofs };
  const lines = setExportProofRoutes(ledger.lines, before, delta);
  if (!lines) return refuse("cannot record the selected v2 routes");
  const moved = bundles.map(({ id }) => id);
  const description = `${receiptIds(moved.map((id) => `#${id}`), json)} → ${to}`;
  return {
    change: { candidate: lines },
    gate: {
      preserveTrailingBlanks: true,
      receipt: `relocated ${description}`,
      previewReceipt: `relocate ${description}`,
      report: `${snap.dryRun ? "preview: " : ""}relocate ${description}; previous export bytes remain in place\n`,
      extra: { relocated: moved, target: { file: to, format: "v2", appendedRows: prepared.appendedRows } },
      validateCandidate(candidate) {
        const problem = verifiedRouteDeltaProblem(before, candidate, delta);
        return problem ? refuse(problem) : undefined;
      },
    },
    target: exportPublication(prepared, to),
  };
};

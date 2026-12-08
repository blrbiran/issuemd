/**
 * `body --drop-block` (round 73 Task 9a): delete one labelled block from an
 * open issue's body. The policy requires a preview (`preview-required`).
 *
 * @internal
 */
import { err, missingIssue } from "../../../cli-result.js";
import { suggestLabel } from "../../../cli-shared.js";
import { shellQuote } from "../../../cli-text.js";
import { planBlockDrop } from "../../../drop.js";
import { labelName } from "../../../ledger-edit.js";
import { findRow } from "../../../ledger-read.js";
import { perIdRefusal } from "../../refusals.js";
import type { Planner } from "../../types.js";
import { labelMissChoices, pointerBlockRefusal } from "./blocks.js";

export type DropBlockInput = {
  idText: string;
  /** `--drop-block`, as given. */
  block: string;
  /** `--occurrence`, already validated. */
  occurrence: number | undefined;
};

export const planBodyDropBlock: Planner<DropBlockInput> = (snap, { idText, block, occurrence }) => {
  const { file } = snap;
  const { ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") return err(`issuemd body: #${idText} is closed; a closed issue has no body\n`, 2);
  const label = labelName(block.trim().replace(/^\*+|\*+$/g, "").trim());
  const pointer = pointerBlockRefusal(ledger, file, idText, label, "--drop-block", occurrence);
  if (pointer) return pointer;
  const plan = planBlockDrop(ledger, idText, block, occurrence, snap.archive().reservations().archive);
  if ("error" in plan) {
    const suggestion = plan.candidates?.length ? suggestLabel(label, plan.candidates) : "";
    const miss = plan.candidates?.length ? `${suggestion}\n${labelMissChoices(suggestion, plan.candidates, `issuemd show ${shellQuote(file)} ${idText} --json`)}` : "";
    return err(`issuemd body --drop-block: ${plan.error}; nothing written${miss}\n`, plan.code);
  }
  const kept = plan.removed.filter((line) => line.trim() !== "");
  const bytes = Buffer.byteLength(kept.join("\n"), "utf8");
  return {
    change: { candidate: plan.lines },
    gate: { receipt: `dropped **${label}** (${kept.length} lines, ${bytes} bytes) from #${idText}` },
    finish: (result) => result.meta ? { ...result, meta: {
      ...result.meta, id: idText,
      extra: { blocks: { removed: [{ label, lines: kept.length, bytes }] } },
    } } : result,
  };
};

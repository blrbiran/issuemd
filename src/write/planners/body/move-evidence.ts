/**
 * `body --move-evidence LABEL` (round 73 Task 9a): move one block of an open
 * issue's body to its evidence anchor, and say whether W201 cleared.
 *
 * @internal
 */
import { err } from "../../../cli-result.js";
import { suggestLabel, trimBlank } from "../../../cli-shared.js";
import { shellQuote } from "../../../cli-text.js";
import { bodyBlocksFor } from "../../../document-index.js";
import type { Diagnostic } from "../../../ledger.js";
import { buildMoveEvidence, validateMoveEvidence } from "../../../move-evidence.js";
import type { Planner } from "../../types.js";
import { labelMissChoices, pointerBlockRefusal, visibleBlocks, writableIssue } from "./blocks.js";

export type MoveEvidenceInput = {
  idText: string;
  /** `--move-evidence`, as a label name. */
  requested: string;
  occurrence: number | undefined;
};

export const planBodyMoveEvidence: Planner<MoveEvidenceInput> = (snap, { idText, requested, occurrence }) => {
  const { file } = snap;
  const { ledger, warnings } = snap.source;
  const found = writableIssue(ledger, file, idText);
  if ("code" in found) return found;
  const pointer = pointerBlockRefusal(ledger, file, idText, requested, "--move-evidence", occurrence);
  if (pointer) return pointer;
  const built = buildMoveEvidence(ledger, idText, requested, occurrence);
  if ("error" in built) {
    const owned = bodyBlocksFor(ledger, idText)[0];
    const available = owned ? [...new Set(visibleBlocks(trimBlank(ledger.lines.slice(owned.line, owned.end))).map((block) => block.label))] : [];
    const miss = built.error.startsWith("no visible ") && available.length > 0
      ? `${suggestLabel(requested, available)}\n${labelMissChoices(suggestLabel(requested, available), available, `issuemd show ${shellQuote(file)} ${idText} --json`)}`
      : "";
    return err(`issuemd body --move-evidence: ${built.error}${miss}\n`, built.code);
  }
  const hadW201 = warnings.some(({ code, id }) => code === "W201" && id === idText);
  let remaining: Diagnostic | undefined;
  return {
    change: { candidate: built.move.lines },
    gate: {
      receipt: `#${idText} evidence moved to ${built.move.anchor}`,
      observeCheck(report) { remaining = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
      validateCandidate(candidate) {
        const refusal = validateMoveEvidence(ledger, candidate, built.move);
        return refusal ? err(`issuemd body --move-evidence: ${refusal}; nothing written\n`, 3) : undefined;
      },
    },
    finish(result) {
      if (result.code !== 0) return result;
      // Only report W201 when the issue had it: "cleared" on a body that was
      // never over the limit reads as a fix that did not happen (dogfood #194).
      const state = remaining ? `W201 remains active for #${idText}: ${remaining.message}\n` : hadW201 ? `W201 cleared for #${idText}\n` : "";
      return { ...result, stderr: `${result.stderr}${state}` };
    },
  };
};

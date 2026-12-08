/**
 * `body --relabel OLD --to NEW` (round 73 Task 9a): rename one label line of
 * an open issue's body. The policy requires a preview (`preview-required`).
 *
 * @internal
 */
import { err, missingIssue } from "../../../cli-result.js";
import { suggestLabel } from "../../../cli-shared.js";
import { shellQuote } from "../../../cli-text.js";
import { bodyBlocksFor } from "../../../document-index.js";
import { bodyLabels, isCriteriaLabel, relabelLine } from "../../../ledger-edit.js";
import { findRow } from "../../../ledger-read.js";
import { perIdRefusal } from "../../refusals.js";
import type { Planner } from "../../types.js";
import { labelListingDetail, labelMissChoices, occurrenceHint, pointerBlockRefusal } from "./blocks.js";

export type RelabelInput = {
  idText: string;
  /** OLD, as a label name. */
  wanted: string;
  /** NEW, validated: one line, no `**`, no trailing colon. */
  next: string;
  occurrence: number | undefined;
};

export const planBodyRelabel: Planner<RelabelInput> = (snap, { idText, wanted, next, occurrence }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body --relabel: #${idText} is closed; a closed issue has no body. Reopen it first: issuemd reopen ${file} ${idText}\n`, 2);
  }
  const block = bodyBlocksFor(ledger, idText)[0];
  if (!block) return err(`issuemd body --relabel: #${idText} has no body block\n`, 2);
  const pointer = pointerBlockRefusal(ledger, file, idText, wanted, "--relabel", occurrence);
  if (pointer) return pointer;
  const lines = loaded.lines;
  const currentBody = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
  const matches = labels.filter(({ label }) => label === wanted);
  const at = (line: number) => `L${block.line + line - 1}`;
  if (matches.length === 0) {
    const available = [...new Set(labels.map(({ label }) => label))];
    const suggestion = suggestLabel(wanted, available);
    const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, labelListingDetail(labels, block.line, available));
    const hint = "--relabel OLD renames one existing label line";
    return err(`issuemd body --relabel: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
  }
  if (occurrence != null && occurrence > matches.length) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
  }
  if (matches.length > 1 && occurrence == null) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => at(line)).join(", ")}); ${occurrenceHint(matches.length).replace(/, or $/, "")}\n`, 2);
  }
  if (next === wanted) return err(`issuemd body --relabel: **${wanted}** is already named that; nothing to rename\n`, 2);
  const clash = labels.find(({ label }) => label === next);
  if (clash) {
    return err(`issuemd body --relabel: **${next}** is already a label of #${idText} (${at(clash.line)}); pick a name that is not in use\n`, 2);
  }
  if (isCriteriaLabel(wanted) !== isCriteriaLabel(next)) {
    return err(`issuemd body --relabel: **${wanted}** → **${next}** would ${isCriteriaLabel(wanted) ? "turn criteria into plain text" : "make plain text criteria"}; ` +
      `changing which block is the criteria goes through issuemd body ${shellQuote(file)} ${idText} --body-file PATH (review it there)\n`, 2);
  }
  const chosen = matches[(occurrence ?? 1) - 1]!;
  const index = block.line - 1 + chosen.line - 1;
  const changed = relabelLine(lines[index]!, wanted, next);
  if (changed === undefined) {
    return err(`issuemd body --relabel: ${at(chosen.line)} is not a line this verb can rename; use issuemd body ${shellQuote(file)} ${idText} --body-file PATH\n`, 3);
  }
  // The renamed line must read back as exactly this one label with the new name.
  const after = currentBody.slice();
  after[chosen.line - 1] = changed;
  const expected = labels.map(({ label, line }) => (line === chosen.line ? { label: next, line } : { label, line }));
  if (JSON.stringify([...bodyLabels(after, 1, after.length)]) !== JSON.stringify(expected)) {
    return err(`issuemd body --relabel: **${next}** would not read back as a label on ${at(chosen.line)}; nothing written\n`, 2);
  }
  return {
    change: { edits: [{ line: index + 1, text: changed }] },
    gate: { receipt: `#${idText} ${at(chosen.line)} relabeled **${wanted}** → **${next}**` },
  };
};

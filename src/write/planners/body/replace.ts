/**
 * `body --body-file` and `body --append` (round 73 Task 9a): replace an open
 * issue's body, or append a round to it (optionally `--before` a label);
 * a missing body is created.
 *
 * @internal
 */
import { err } from "../../../cli-result.js";
import { bodyContentEnd, renameCopyHint, suggestLabel, trimBlank } from "../../../cli-shared.js";
import { shellQuote } from "../../../cli-text.js";
import { criteriaCutNote } from "../../../cli-format.js";
import { bodyBlocksFor } from "../../../document-index.js";
import { bodyBlocks, parseLedger, type Diagnostic } from "../../../ledger.js";
import { bodyInsertAt, bodyLabels, criteriaBoundaryHints, criteriaCandidates, criteriaOccurrences, criteriaTextFromOccurrences, insertBlock, isCriteriaLabel, isSentenceLikeLabel, labelName, removeLines } from "../../../ledger-edit.js";
import { spanText } from "../../../ledger-read.js";
import { reconcileStamps, visibleStamp, type StampCounts } from "../../../round-stamps.js";
import { criteriaAliasWriteHint, criteriaChangedJson, criteriaChangedLine, criteriaLoss, criteriaLossDiagnostic, criteriaLossLine, introducedDuplicateNote, shownItems, stampWrittenRound, unusedReviewLabel, withBodyBudget, withStampCounts } from "../../../commands/write-shared.js";
import type { Planner } from "../../types.js";
import { appendedDuplicate, blockReport, bodyInsertLine, duplicateLabelNotice, labelListingDetail, labelMissChoices, occurrenceHint, removedTextNotice, REVIEW_FAMILY_LABEL, unclosedFenceBefore, writableIssue } from "./blocks.js";

export type ReplaceInput = {
  idText: string;
  append: boolean;
  /** `--before`, as given (append only). */
  before: string | undefined;
  occurrence: number | undefined;
  /** The body file's lines, normalised, before trimming blank lines. */
  lines: string[];
  dropCriteria: boolean;
  allowArchivedDrop: boolean;
};

export const planBodyReplace: Planner<ReplaceInput> = (snap, { idText, append, before, occurrence, lines: read, dropCriteria, allowArchivedDrop }) => {
  const { file } = snap;
  const { loaded, ledger, warnings } = snap.source;
  const today = () => snap.dates().today;
  let originalIncoming = read;
  let incoming = trimBlank(read);
  const found = writableIssue(ledger, file, idText);
  if ("code" in found) return found;
  const block = bodyBlocksFor(ledger, idText)[0];
  // A hand-written unclosed fence at or before the write hides every heading
  // after it: the body "ends" at EOF, so text lands after `## 附录`, and a
  // hidden `### Issue N:` gets a second one (dogfood #228). Refuse like close.
  const openFence = unclosedFenceBefore(warnings, block ? block.end : bodyInsertLine(ledger, found));
  if (openFence) {
    return err(`issuemd body: an unclosed code fence opens at ${openFence}; everything after it reads as code, so #${idText}'s body ` +
      "cannot be located safely; close the fence first; nothing written\n", 3);
  }
  let lines = loaded.lines;
  let dropReceipt = "";
  let duplicateNotice = "";
  let changedNotice = "";
  let criteriaChanged: { id: string; from: string; to: string }[] = [];
  const bodyWarnings: Diagnostic[] = [];
  let blockDelta = "";
  let blockChange: ReturnType<typeof blockReport>["changes"];
  let stampNote: string | undefined;
  let stampCounts: StampCounts | undefined;
  let relabeled: { from: string; to: string } | undefined;
  if (incoming.length === 0) return { change: { candidate: lines }, gate: {} };
  if (block) {
    if (append) {
      const currentBody = lines.slice(block.line - 1, block.end);
      const incomingLabels = [...bodyLabels(incoming, 1, incoming.length)];
      // A block that opens with its own bold heading needs no empty parent
      // label: fold that heading into the injected label instead, so the text
      // stays inside a block the reader can address (dogfood #172).
      const firstContent = incoming.findIndex((line) => line.trim() !== "");
      const boldOpen = firstContent >= 0 ? /^ {0,3}\*\*(.+?)\*\*(.*)$/u.exec(incoming[firstContent]!) : null;
      const incomingCriteria = incomingLabels.find(({ label }) => isCriteriaLabel(label));
      if (incomingCriteria) {
        return err(`issuemd body: append contains criteria label **${incomingCriteria.label}** at input L${incomingCriteria.line}; ` +
          "put quoted criteria inside a code fence or replace the body with reviewed criteria\n", 2);
      }
      const currentLabels = [...bodyLabels(currentBody, 1, currentBody.length)];
      const lastLabel = currentLabels.at(-1)?.label;
      const underCriteria = !!lastLabel && isCriteriaLabel(lastLabel);
      // Appended under a criteria block, a colon-less `**X**（…）` is content
      // there (round 39 §12 item 6), so it is folded into the injected label
      // like any other bold heading the reader does not split on.
      const placedLabels = underCriteria
        ? [...bodyLabels(["**验收判据**：", ...incoming], 1, incoming.length + 1)].filter(({ line }) => line > 1).map(({ label, line }) => ({ label, line: line - 1 }))
        : incomingLabels;
      const opensWithLabel = boldOpen != null && placedLabels[0]?.line === firstContent + 1;
      let addition = incoming;
      if (underCriteria && placedLabels[0]?.line !== 1 && !opensWithLabel) {
        const reserved = new Set([...currentLabels, ...incomingLabels].map(({ label }) => label));
        // Dated (round 38 §8 R8): without its stamp the label still reads as
        // a round head, so a lost stamp only weakens the order.
        const dated = `复测记录（${today()}）`;
        const reviewLabel = unusedReviewLabel(dated, reserved);
        if (boldOpen) {
          const heading = incoming[firstContent]!.trim();
          addition = [`**${reviewLabel}**：${heading}`, ...incoming.slice(firstContent + 1)];
        } else {
          addition = [`**${reviewLabel}**：`, "", ...incoming];
        }
      }
      // A repeated dated review label is renamed to the next free serial
      // before stamping and the duplicate check (round 41 A3); any other
      // repeated label still falls through to the refusal.
      const firstLabel = [...bodyLabels(addition, 1, addition.length)][0];
      const family = firstLabel ? REVIEW_FAMILY_LABEL.exec(firstLabel.label) : null;
      if (firstLabel && family && currentLabels.some(({ label }) => label === firstLabel.label)) {
        const used = new Set([...currentLabels, ...[...bodyLabels(addition, 1, addition.length)].slice(1)].map(({ label }) => label));
        const renamed = unusedReviewLabel(family[1]!, used);
        const rawLine = addition[firstLabel.line - 1]!;
        if (rawLine.includes(`**${firstLabel.label}**`)) {
          addition = addition.map((line, index) => index === firstLabel.line - 1 ? line.replace(`**${firstLabel.label}**`, `**${renamed}**`) : line);
          relabeled = { from: firstLabel.label, to: renamed };
        }
      }
      const end = bodyContentEnd(lines, block.line, block.end);
      if (before != null) {
        const wanted = labelName(before.trim().replace(/^\*+|\*+$/g, "").trim());
        const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
        const anchor = ({ label, line }: { label: string; line: number }) =>
          !isSentenceLikeLabel(label) || !!visibleStamp(currentBody[line - 1] ?? "");
        const matches = labels.filter(({ label }) => label === wanted);
        if (matches.length === 0) {
          const available = [...new Set(labels.filter(anchor).map(({ label }) => label))];
          const suggestion = suggestLabel(wanted, available);
          // One line per distinct label in body order: where it is, and which
          // copy to pick when it repeats (round 40 §9, #260).
          const detail = labelListingDetail(labels, block.line, available);
          for (const name of available.filter(isSentenceLikeLabel)) {
            const copies = labels.filter(({ label }) => label === name);
            const choices = copies.flatMap((entry, index) => anchor(entry)
              ? [`L${block.line + entry.line - 1}${copies.length > 1 ? `; --occurrence ${index + 1}` : ""}`] : []);
            detail.set(name, ` (${choices.join(", ")})`);
          }
          const near = available.find((name) => suggestion.includes(`**${name}**`));
          const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, detail);
          const hint = "--before LABEL inserts the new text just before that label" +
            (near && isSentenceLikeLabel(near) ? detail.get(near) : "");
          return err(`issuemd body: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
        }
        if (occurrence != null && occurrence > matches.length) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
        }
        if (matches.length > 1 && occurrence == null) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => `L${block.line + line - 1}`).join(", ")}); ${occurrenceHint(matches.length)}${renameCopyHint(file, idText, wanted)}\n`, 2);
        }
        const chosen = matches[(occurrence ?? 1) - 1]!;
        // Round 39 #155 (§12 item 1): an unstamped sentence bold is content,
        // not a label, in the read views; inserting before it would split a
        // block mid-prose. A stamped one is a review head and still anchors.
        if (!anchor(chosen)) {
          return err(`issuemd body: '${wanted}' is a sentence, not a label; --before needs a label\n` +
            `labels of #${idText} (the labels field): issuemd show ${shellQuote(file)} ${idText} --json\n`, 2);
        }
        const at = block.line - 1 + chosen.line;
        const candidate = insertBlock(lines, at, addition);
        const candidateLedger = parseLedger(candidate.join("\n"));
        const candidateBlock = bodyBlocksFor(candidateLedger, idText)[0];
        if (!candidateBlock) return err("issuemd body: could not locate the body after inserting\n", 3);
        const candidateBody = candidate.slice(candidateBlock.line - 1, candidateBlock.end);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the inserted text as its own round.
        const stamped = stampWrittenRound(candidate, { from: candidateBlock.line - 1, to: candidateBlock.end },
          { from: at - 1, to: at - 1 + candidate.length - lines.length }, () => snap.archive().nextStampSeq(ledger, idText), today);
        const stampedBody = stamped.lines.slice(candidateBlock.line - 1, candidateBlock.end);
        const beforeOccurrences = criteriaOccurrences(currentBody);
        const afterOccurrences = criteriaOccurrences(stampedBody);
        const normalized = (occurrences: typeof beforeOccurrences) => occurrences.map(({ label, kind, lines }) => ({ label, kind, lines }));
        const sameCriteria = criteriaTextFromOccurrences(beforeOccurrences) === criteriaTextFromOccurrences(afterOccurrences) &&
          JSON.stringify(normalized(beforeOccurrences)) === JSON.stringify(normalized(afterOccurrences));
        const hints = (body: string[]) => [
          criteriaBoundaryHints(body).map(({ detail }) => detail).sort(),
          criteriaCandidates(body).map(({ line, firstItemLine, reason }) => [reason, body[line - 1], body[firstItemLine - 1]]),
        ];
        if (!sameCriteria || JSON.stringify(hints(currentBody)) !== JSON.stringify(hints(stampedBody))) {
          return err(`issuemd body: --before **${wanted}** would change or obscure criteria for #${idText}; choose another label\n`, 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      } else {
        const candidate = insertBlock(lines, end + 1, addition);
        const candidateBody = candidate.slice(block.line - 1, block.end + candidate.length - lines.length);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the appended text as its own round.
        const stamped = stampWrittenRound(candidate, { from: block.line - 1, to: block.end + candidate.length - lines.length },
          { from: end, to: end + candidate.length - lines.length }, () => snap.archive().nextStampSeq(ledger, idText), today);
        const stampedBody = stamped.lines.slice(block.line - 1, block.end + candidate.length - lines.length);
        const before = criteriaOccurrences(currentBody);
        const after = criteriaOccurrences(stampedBody);
        const previousHints = new Set(criteriaBoundaryHints(currentBody).map(({ line, detail }) => `${line}:${detail}`));
        const newHint = criteriaBoundaryHints(stampedBody).find(({ line, detail }) => !previousHints.has(`${line}:${detail}`));
        if (JSON.stringify(before) !== JSON.stringify(after) || newHint) {
          const where = newHint ? ` at L${block.line + newHint.line - 1}` : "";
          // The first line decides the advice: a sentence-form bold is not a
          // label, so the list after it can continue the criteria (#262).
          const openLabel = boldOpen ? labelName(boldOpen[1]!.trim()) : "";
          const sentence = boldOpen && isSentenceLikeLabel(openLabel)
            ? `the first line '**${openLabel}**' reads as a sentence, not a label, so the list after it could continue the criteria; `
            : "";
          // Already opening with a plain label, "any label" is no way out
          // (round 41 B1 §2): only a review label or --before helps.
          const way = opensWithLabel && !sentence
            ? "start the text with a review label ('**复核记录（YYYY-MM-DD）**：…') "
            : "start the text with a label line ('**复核记录（YYYY-MM-DD）**：…' or any '**名称**：…'), ";
          return err(`issuemd body: append would change or obscure criteria for #${idText}${where}: ${sentence}` +
            way + "or insert it before the criteria with --before 验收判据\n", 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      }
    } else {
      const current = trimBlank(lines.slice(block.line, block.end));
      // Stamps first (round 38 §8 R7): criteriaLoss, the marker guard and the
      // W280 comparison must see the stamps the tool will write, so a
      // restored stamp is never reported as an edit.
      const reconciled = reconcileStamps(current, incoming);
      incoming = reconciled.lines;
      stampCounts = reconciled;
      // A body-only round trip should preserve the ledger's original spacing.
      if (current.length === incoming.length && current.every((line, index) => line === incoming[index])) {
        const counts = stampCounts;
        return { change: { candidate: lines }, gate: {}, finish: (result) => withStampCounts(result, counts) };
      }
      // A whole-body rewrite is the only way to edit prose, and it can drop
      // criteria without any structural error: W261 is advisory and does not
      // say whether the criteria were deleted or never written (dogfood #182).
      // Refuse a loss unless the caller opts in with --drop-criteria.
      const loss = criteriaLoss(lines.slice(block.line - 1, block.end), [`### Issue ${idText}: x`, "", ...incoming]);
      const { before, after, lost } = loss;
      // Deleting every criterion turns "closed by criteria" into "never had
      // any": W261 is advisory and cannot tell the two apart (dogfood #182),
      // so the full wipe is a hard refusal. A partial loss is named on stderr
      // and written, as the issue asks; --drop-criteria is the explicit opt-in
      // for the wipe.
      // Only a real loss is refused: a fixture body that never had a criteria
      // block is not "all criteria deleted". A body with an empty label line
      // (`**验收判据**：` with nothing) counts as having none.
      if (lost.length > 0 && before.length > 0 && after.length === 0 && !dropCriteria) {
        return err(
          `issuemd body: would remove all ${before.length} criteria items for #${idText}: ${shownItems(lost)}. ` +
            "To keep them, include the original **验收判据** block in the new body (issuemd show FILE ID --body-only prints it), " +
            "or edit only the criteria with 'issuemd criteria FILE ID --criteria TEXT'; to delete them on purpose, pass --drop-criteria\n",
          2,
        );
      }
      const heading = lines[block.line - 1]!;
      // Name the visible blocks this rewrite adds, drops or shrinks: a
      // whole-body replacement can delete or cut a `**根因**` block with no
      // structural error and `check` stays green (dogfood #196, #215). Report
      // only (W280); a deliberate trim keeps working, but it is visible.
      // A --drop-criteria wipe names the criteria block in its own receipt
      // (W276), not a second time as a removed block (#257).
      const wiped = lost.length > 0 && after.length === 0;
      const report = blockReport(idText, block.line, [heading, "", ...trimBlank(lines.slice(block.line, block.end))], [heading, "", ...incoming],
        { criteriaWiped: wiped });
      if (lost.length > 0) {
        const blocks = report.wipedCriteria.map((entry) => `**${entry.label}** (${entry.lines} lines, ${entry.bytes} bytes)`).join(", ");
        dropReceipt = wiped
          ? `removed ${lost.length} of ${before.length} criteria items${blocks ? ` with ${blocks}` : ""}`
          : criteriaLossLine(idText, loss).trimEnd();
        bodyWarnings.push(criteriaLossDiagnostic(idText, block.line, loss, wiped));
      }
      changedNotice = criteriaChangedLine(idText, loss);
      criteriaChanged = criteriaChangedJson(idText, loss);
      duplicateNotice = duplicateLabelNotice(idText, [lines[block.line - 1]!, "", ...incoming], block.line - 1);
      lines = removeLines(lines, block.line, block.end - block.line + 1);
      lines = insertBlock(lines, block.line, [heading, "", ...incoming]);
      blockDelta = report.delta + removedTextNotice(idText, report.lost) + report.shrinkNotice;
      blockChange = report.changes;
      bodyWarnings.push(...report.warnings);
    }
  } else {
    const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
    if (!section) return err("issuemd body: the 正文 section is missing\n", 3);
    const at = bodyInsertAt(ledger, found.span, section.line_end);
    // A new body has no stamps to keep: any stamp in it is foreign (§8 R7).
    if (!append) {
      const reconciled = reconcileStamps([], originalIncoming);
      originalIncoming = reconciled.lines;
      incoming = trimBlank(originalIncoming);
      stampCounts = reconciled;
    }
    lines = insertBlock(lines, at, [`### Issue ${idText}: ${found.row.summary}`, "", ...originalIncoming]);
    if (append) {
      // An append that creates the body writes a round like any append
      // (round 38 §8 R5/R6): copied stamps go, then the tool stamps it.
      const created = bodyBlocks(parseLedger(lines.join("\n"))).find((entry) => spanText(entry.id) === idText);
      if (!created) return err("issuemd body: could not locate the body after inserting\n", 3);
      const stamped = stampWrittenRound(lines, { from: created.line - 1, to: created.end },
        { from: created.line + 1, to: created.end }, () => snap.archive().nextStampSeq(ledger, idText), today);
      stampNote = stamped.note;
      if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
      lines = stamped.lines;
    }
  }
  const bytes = Buffer.byteLength(incoming.join("\n"));
  const receipt = append ? `#${idText} body appended, ${bytes} bytes` : `#${idText} body replaced, ${bytes} bytes`;
  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const written = lines;
  return {
    change: { candidate: written },
    gate: {
      receipt,
      writeWarnings: bodyWarnings,
      archivedMarkers: { allowDrop: allowArchivedDrop, warn: "--allow-archived-drop" },
      observeCheck(report, candidate) {
        if (report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
      },
    },
    finish(result) {
      if (result.code !== 0) return result;
      const aliasHint = criteriaAliasWriteHint(file, written, idText);
      const roundNote = stampNote ? `note: #${idText} round not stamped: ${stampNote}; its order falls back to the label\n` : "";
      // A preview says what the write would say (round 40 §8, #262).
      const continuation = criteriaCutNote((result.meta?.warnings ?? []).filter(({ code }) => code === "W281"), new Set([idText]));
      const relabelNote = relabeled ? `note: renamed **${relabeled.from}** to **${relabeled.to}** (already used in #${idText})\n` : "";
      const notes = `${relabelNote}${aliasHint}${continuation}${introducedDuplicateNote(result.meta?.warnings, idText)}${blockDelta}${changedNotice}${dropReceipt ? `${dropReceipt}\n` : ""}${duplicateNotice}${roundNote}`;
      const extra = {
        ...(blockChange ? { blocks: blockChange } : {}),
        ...(criteriaChanged.length > 0 ? { criteriaChanged } : {}),
        ...(relabeled ? { relabeled } : {}),
      };
      const tagged = result.meta
        ? { ...result, meta: { ...result.meta, id: idText, ...(Object.keys(extra).length > 0 ? { extra } : {}) } }
        : result;
      const withNotes = notes ? { ...tagged, stderr: tagged.stderr + notes } : tagged;
      return withStampCounts(withBodyBudget(withNotes, file, loaded, idText, budgetCandidate, (candidate, load) => snap.archive().bodyAdvice(idText, candidate, load)), stampCounts);
    },
  };
};

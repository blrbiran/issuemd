import { err } from "../cli-result.js";
import { criteriaLabelName, labelLine, ledgerVocabulary, LEXICON, qualified, REVIEW_FAMILY_LABEL, type Vocabulary, PARSE_FRAME } from "../vocabulary.js";
import { bodyContentEnd } from "../cli-shared.js";
import type { BodyBlock } from "../ledger.js";
import { bodyLabels, criteriaOccurrences, criteriaBoundaryHints, insertLines, isSentenceLikeLabel, labelName, padBlock, isCriteriaLabel, relabelLine } from "../ledger-edit.js";
import { bodyEndProblem, stampWrittenRound, unusedReviewLabel } from "./text.js";
import { bodyFences, bodyVisibility, containerFacts, structuralFences } from "../scan.js";
import { LEDGER, shellWord } from "../cli-text.js";


type AppendInsertion = { at: number; padded: readonly string[]; inputLine: (additionIndex: number) => number | undefined };

/** All ledger coordinates are 1-based; `at` is the first padded line in the candidate body. */
export function appendedDuplicate(before: string[], after: string[], idText: string, offset: number, insertion: AppendInsertion) {
  const count = (body: string[]) => {
    const map = new Map<string, number[]>();
    for (const { label, line } of bodyLabels(body, 1, body.length)) {
      if (label === "Q" || label === "A") continue;
      const lines = map.get(label) ?? [];
      lines.push(line);
      map.set(label, lines);
    }
    return map;
  };
  const old = count(before);
  const afterLabels = count(after);
  for (const [label, lines] of afterLabels) {
    const was = old.get(label)?.length ?? 0;
    if (lines.length > Math.max(1, was)) {
      const existingLedgerLines = old.get(label)?.map((line) => line + offset);
      const existing = existingLedgerLines?.map((line) => `L${line}`).join(", ");
      const added = lines.slice(was).map((line) => `L${line + offset}`).join(", ");
      const firstContent = insertion.at + (insertion.padded[0]?.trim() === "" ? 1 : 0);
      const incomingInputLines = lines.flatMap((line) => {
        if (line < firstContent || line >= insertion.at + insertion.padded.length) return [];
        const inputLine = insertion.inputLine(line - firstContent);
        return inputLine === undefined ? [] : [inputLine];
      });
      // A label new in both appended copies has no "existing" part (round 37).
      const where = [existing ? `existing at ${existing}` : "", added ? `new at ${added}` : ""].filter(Boolean).join(", ");
      const rename = (LEXICON.roundLabels as readonly string[]).includes(label)
        ? `rename it to **${unusedReviewLabel(LEXICON.roundQualified(label), new Set(afterLabels.keys()))}** or use a unique round-qualified name`
        : "rename it (e.g. a new label)";
      const message = `issuemd body: append would create duplicate label **${label}** in #${idText}` +
        `${where ? ` (${where})` : ""}; ` +
        `${rename}, insert before the existing block with --before **LABEL** (only when the appended text uses a different label), ` +
        "or replace the whole body with --body-file\n";
      return { ...err(message, 2), meta: { conflict: {
        kind: "duplicate-label" as const, label,
        ...(existingLedgerLines?.length ? { existingLedgerLines } : {}),
        ...(incomingInputLines.length ? { incomingInputLines } : {}),
      } } };
    }
  }
}

/** Fold or rename the incoming head exactly as for a single append. */
export function prepareAppend(currentBody: string[], incoming: string[], idText: string, today: () => string, firstInputLine: number | undefined, vocabulary: Vocabulary) {
  let relabeled: { from: string; to: string } | undefined;
  const incomingLabels = [...bodyLabels(incoming, 1, incoming.length)];
  // A block that opens with its own bold heading needs no empty parent
  // label: fold that heading into the injected label instead, so the text
  // stays inside a block the reader can address (dogfood #172).
  const firstContent = incoming.findIndex((line) => line.trim() !== "");
  const boldOpen = firstContent >= 0 ? /^ {0,3}\*\*(.+?)\*\*(.*)$/u.exec(incoming[firstContent]!) : null;
  const incomingCriteria = incomingLabels.find(({ label }) => isCriteriaLabel(label));
  if (incomingCriteria) {
    return err(`issuemd body: append contains criteria label **${incomingCriteria.label}** at input L${incomingCriteria.line}; ` +
      "put quoted criteria inside a code fence. To record a review and new criteria in one write, keep only the review in its file: " +
      `issuemd narrow ${LEDGER} ${idText} --note-file REVIEW --add-item 'TEXT' --dry-run; for criteria alone: ` +
      `issuemd criteria ${LEDGER} ${idText} --add-item 'TEXT' --dry-run (replace REVIEW and TEXT; repeat --add-item for more)\n`, 2);
  }
  const currentLabels = [...bodyLabels(currentBody, 1, currentBody.length)];
  const lastLabel = currentLabels.at(-1)?.label;
  const underCriteria = !!lastLabel && isCriteriaLabel(lastLabel);
  // Appended under a criteria block, a colon-less `**X**（…）` is content
  // there (round 39 §12 item 6), so it is folded into the injected label
  // like any other bold heading the reader does not split on.
  const placedLabels = underCriteria
    ? [...bodyLabels([PARSE_FRAME.criteriaHead, ...incoming], 1, incoming.length + 1)].filter(({ line }) => line > 1).map(({ label, line }) => ({ label, line: line - 1 }))
    : incomingLabels;
  const opensWithLabel = boldOpen != null && placedLabels[0]?.line === firstContent + 1;
  let addition = incoming;
  let syntheticLines = 0;
  let replacedInputLines = 0;
  if (underCriteria && placedLabels[0]?.line !== 1 && !opensWithLabel) {
    const reserved = new Set([...currentLabels, ...incomingLabels].map(({ label }) => label));
    // Dated (round 38 §8 R8): without its stamp the label still reads as
    // a round head, so a lost stamp only weakens the order.
    const dated = qualified(vocabulary, vocabulary.retest, today());
    const reviewLabel = unusedReviewLabel(dated, reserved);
    if (boldOpen) {
      const heading = incoming[firstContent]!.trim();
      addition = [labelLine(vocabulary, reviewLabel, heading), ...incoming.slice(firstContent + 1)];
      syntheticLines = 1;
      replacedInputLines = firstContent + 1;
    } else {
      addition = [labelLine(vocabulary, reviewLabel), "", ...incoming];
      syntheticLines = 2;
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
    const replacement = relabelLine(addition[firstLabel.line - 1]!, firstLabel.label, renamed);
    if (replacement !== undefined) {
      addition = addition.slice();
      addition[firstLabel.line - 1] = replacement;
      relabeled = { from: firstLabel.label, to: renamed };
    }
  }
  const inputLine = (index: number) => firstInputLine === undefined || index < syntheticLines ? undefined
    : firstInputLine + index - syntheticLines + replacedInputLines;
  return { addition, boldOpen, opensWithLabel, relabeled, inputLine };
}

/** Check a local splice, not a second assessment of the whole ledger. */
export function appendBoundaryRefusal(before: string[], after: string[], from: number, count: number, id: string) {
  if (!after.some((line) => line.includes("<") || line.includes("```") || line.includes("~~~"))) return;
  const regions = (lines: string[]) => {
    const fenced = bodyFences(lines);
    const structural = structuralFences(lines).fenced;
    const visibility = bodyVisibility(lines, fenced);
    return (at: number) => visibility.html[at] ? "raw HTML"
      : visibility.hidden[at] ? "an HTML comment"
      : fenced[at] || structural[at] ? "a code fence" : undefined;
  };
  const actual = regions(after);
  const addition = after.slice(from, from + count);
  const inserted = regions(addition);
  const old = regions(before);
  const origins = containerFacts(after).origins;
  const insertedOrigins = containerFacts(addition).origins;
  const oldOrigins = containerFacts(before).origins;
  for (let at = from; at < after.length; at++) {
    const inside = at < from + count;
    if (after[at]!.trim() === "") continue;
    const literal = actual(at);
    const previous = inside ? inserted(at - from) : old(at - count);
    const origin = origins.get(at);
    const prior = inside ? insertedOrigins.get(at - from) : oldOrigins.get(at - count);
    // Compare exact origins when both views know them. A block introduced in
    // the prefix cannot claim independent literal syntax in the new text.
    const expected = prior === undefined ? undefined : inside ? from + prior : prior < from ? prior : prior + count;
    const absorbed = origin !== undefined && (expected !== undefined ? origin !== expected : inside && origin < from);
    if (literal && (literal !== previous || absorbed)) {
      const detail = inside ? "the new text" : "existing text after the insertion";
      return err(`issuemd body: inserting in #${id} would place ${detail} inside ${literal}; close the block or choose a different insertion point\n`, 3);
    }
  }
  const problem = bodyEndProblem(after);
  if (problem && !bodyEndProblem(before)) {
    return err(`issuemd body: inserting in #${id} would leave ${problem === "fence" ? "a code fence" : "an HTML block or comment"} open at the next heading\n`, 3);
  }
}

/** Plan a tail insertion using one body slice; never copy the whole ledger. */
export function planTailAppend(
  lines: string[], block: BodyBlock, idText: string, prepared: Exclude<ReturnType<typeof prepareAppend>, { code: number }>,
  next: () => { seq: number } | { skip: string }, today: () => string,
) {
  const { addition, boldOpen, opensWithLabel } = prepared;
  const headingLine = block.line;
  const at = bodyContentEnd(lines, headingLine, block.end);
  const local = at - (headingLine - 1);
  const currentBody = lines.slice(headingLine - 1, block.end);
  const padded = padBlock(addition, lines[at - 1], lines[at]);
  const body = insertLines(currentBody, local + 1, padded);
  const duplicate = appendedDuplicate(currentBody, body, idText, headingLine - 1, { at: local + 1, padded, inputLine: prepared.inputLine });
  if (duplicate) return duplicate;
  const stamped = stampWrittenRound(body, { from: 0, to: body.length }, { from: local, to: local + padded.length }, next, today);
  const boundaryRefusal = appendBoundaryRefusal(currentBody, stamped.lines, local, padded.length, idText);
  if (boundaryRefusal) return boundaryRefusal;
  const before = criteriaOccurrences(currentBody);
  const after = criteriaOccurrences(stamped.lines);
  const previousHints = new Set(criteriaBoundaryHints(currentBody).map(({ line, detail }) => `${line}:${detail}`));
  const newHint = criteriaBoundaryHints(stamped.lines).find(({ line, detail }) => !previousHints.has(`${line}:${detail}`));
  if (JSON.stringify(before) !== JSON.stringify(after) || newHint) {
    const where = newHint ? ` at L${headingLine + newHint.line - 1}` : "";
    // The first line decides the advice: a sentence-form bold is not a
    // label, so the list after it can continue the criteria (#262).
    const openLabel = boldOpen ? labelName(boldOpen[1]!.trim()) : "";
    const sentence = boldOpen && isSentenceLikeLabel(openLabel)
      ? `the first line '**${openLabel}**' reads as a sentence, not a label, so the list after it could continue the criteria; `
      : "";
    // Already opening with a plain label, "any label" is no way out
    // (round 41 B1 §2): only a review label or --before helps.
    const words = ledgerVocabulary(lines);
    const review = labelLine(words, qualified(words, words.review, "YYYY-MM-DD"), "…");
    const way = opensWithLabel && !sentence
      ? `start the text with a review label ('${review}') `
      : `start the text with a label line ('${review}' or any '${labelLine(words, words.labelPlaceholder, "…")}'), `;
    return err(`issuemd body: append would change or obscure criteria for #${idText}${where}: ${sentence}` +
      way + `or insert it before the criteria with --before ${shellWord(criteriaLabelName([...bodyLabels(currentBody, 1, currentBody.length)]))}\n`, 2);
  }
  const { protectedHead, ...stamp } = stamped;
  return { at, added: stamp.lines.slice(local, local + padded.length),
    stamp: { ...stamp, ...(protectedHead ? { protectedHead: { ...protectedHead, line: protectedHead.line + headingLine - 1 } } : {}) } };
}

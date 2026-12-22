import { EXPLICIT_REVIEW_LABEL, isCanonicalCriteriaLabel, labelLine, ledgerVocabulary, qualified, VOCABULARIES } from "../vocabulary.js";
import { err } from "../cli-result.js";
import { LEDGER } from "../cli-text.js";
import { bodyContentEnd } from "../cli-shared.js";
import { classifyLabel } from "../compaction.js";
import { contentHidden, archiveMasks } from "../ledger.js";
import { inlineCodeRangesInDocument } from "../scan.js";
import { bodyLabels, criteriaOccurrencesFromLabelBlocks, insertBlock, isCriteriaLabel, labelBlocksIn, trimBlank } from "../ledger-edit.js";
import { stripSeqStamp, visibleStamp } from "../round-stamp-syntax.js";
import { stampWrittenRound, unusedReviewLabel } from "./text.js";

export type ReviewNoteDraft = { lines: string[]; authorLabel?: string; copiedStamp?: true };
const explicitReview = EXPLICIT_REVIEW_LABEL;
const isReview = (label: string) => {
  const kind = classifyLabel(label, false);
  return kind !== "stop" && kind !== "continue" && (explicitReview.test(label) ||
    kind === "round" && /^(?:第[\d零〇一二两三四五六七八九十百 ]+轮|\d{4}-\d{2}-\d{2})[ ：:·-]*(?:复核|复测|复跑)/u.test(label));
};
// Read before the ledger is: either spelling is a review label (round 12 §1).
const eitherSpelling = (pick: (words: (typeof VOCABULARIES)[keyof typeof VOCABULARIES]) => string) => Object.values(VOCABULARIES).map((words) => `**${pick(words)}**`).join(" or ");
const reviewExample = `use plain text or a review heading such as ${eitherSpelling((words) => qualified(words, words.review, "2026-12-15"))}`;

/** Validate the paragraph without guessing at authored label boundaries. */
export function reviewNoteInput(lines: string[], reviewOnly: boolean): ReviewNoteDraft | ReturnType<typeof err> {
  const firstRaw = lines[0];
  const strip = firstRaw === undefined ? undefined : visibleStamp(firstRaw) && stripSeqStamp(firstRaw);
  const stripLabel = strip ? labelBlocksIn([strip])[0]?.label : undefined;
  const copiedStamp = !!stripLabel && isReview(stripLabel);
  const draft = copiedStamp ? [strip as string, ...lines.slice(1)] : lines;
  for (let index = 0; index < draft.length; index++) {
    const line = draft[index]!;
    const label = index > 0 ? [...bodyLabels([line], 1, 1)][0]?.label : undefined;
    const heading = /^ {0,3}#{1,2}(?:\s|$)/.test(line) || ((reviewOnly || copiedStamp) && /^ {0,3}#{3,6}(?:\s|$)/.test(line));
    const kind = label ? `a **${label}** label` : heading ? "a heading" : /<!--|-->/.test(line) ? "an HTML comment delimiter" : undefined;
    if (kind) {
      const snippet = line.trim().slice(0, 40);
      const advice = label ? `; remove its bold markers to keep it inside this review, or use 'issuemd body ${LEDGER} ID --append --before LABEL --body-file PATH --dry-run' for separate blocks (omit --before if there are no criteria)` : "";
      return err(`issuemd narrow: --note has ${kind} at input L${index + 1}: '${snippet}'; only its first line may be a **label**${advice}\n`, 2);
    }
  }
  const first = draft.length > 0 ? labelBlocksIn([draft[0]!])[0] : undefined;
  if (first && isCriteriaLabel(first.label)) {
    return err(`issuemd narrow: --note may not open with the criteria label **${first.label}**; use a review label such as ${eitherSpelling((words) => words.review)}\n`, 2);
  }
  if (reviewOnly && first && !isReview(first.label)) {
    return err(`issuemd narrow: for a review without changing criteria, ${reviewExample}\n`, 2);
  }
  const payload = first ? [reviewOnly || copiedStamp ? first.inline : draft[0]!.replace(/^ {0,3}\*\*[^*]+\*\*[ \t]*[:：]?[ \t]*/u, ""), ...draft.slice(1)] : draft;
  if ((reviewOnly || copiedStamp) && !payload.some((line) => line.trim())) return err("issuemd narrow: a review without changing criteria needs a nonblank note\n", 2);
  return { lines: payload, ...(first ? { authorLabel: first.label } : {}), ...(copiedStamp ? { copiedStamp: true } : {}) };
}

/** The first column of a logical label is not necessarily visible Markdown. */
export function reviewBoundaryVisibility(lines: string[], from: number, to: number, at: number): "visible" | "inline-code" | "hidden" {
  const masks = archiveMasks(lines);
  const hidden = (index: number) => contentHidden(masks, index);
  if (hidden(at)) return "hidden";
  const body = lines.slice(from, to);
  if (!body.some((line) => line.includes("`"))) return "visible";
  const spans = inlineCodeRangesInDocument(body, body.map((_, index) => hidden(from + index)));
  return spans.get(at - from)?.[0]?.[0] === 0 ? "inline-code" : "visible";
}

export function insertNarrowReviewNote(
  lines: string[], block: { line: number; end: number }, draft: ReviewNoteDraft,
  reviewOnly: boolean, today: () => string, next: Parameters<typeof stampWrittenRound>[3],
) {
  const { lines: note, authorLabel, copiedStamp } = draft;
  const body = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(body, 1, body.length)];
  const canonical = labels.find(({ label }) => isCanonicalCriteriaLabel(label));
  if (reviewOnly && canonical && reviewBoundaryVisibility(lines, block.line - 1, block.end, block.line + canonical.line - 2) === "inline-code") {
    return err("issuemd narrow: the criteria label starts inside a multiline inline code span; no note inserted\n", 2);
  }
  if (!canonical && !reviewOnly) return err("issuemd narrow: the criteria edit produced no canonical criteria block\n", 3);
  const used = new Set(labels.map(({ label }) => label));
  const vocabulary = ledgerVocabulary(lines);
  const label = authorLabel && !used.has(authorLabel) ? authorLabel
    : authorLabel && (reviewOnly || copiedStamp) ? unusedReviewLabel(authorLabel.replace(/ [1-9]\d*$/u, ""), used)
      : unusedReviewLabel(qualified(vocabulary, vocabulary.review, today()), used);
  const at = canonical ? block.line - 1 + canonical.line : bodyContentEnd(lines, block.line, block.end) + 1;
  const inserted = insertBlock(lines, at, [labelLine(vocabulary, label, note[0] ?? ""), ...note.slice(1)]);
  const grown = inserted.length - lines.length;
  const stamped = stampWrittenRound(inserted, { from: block.line - 1, to: block.end + grown },
    { from: at - 1, to: at - 1 + grown }, next, today);
  if (copiedStamp && !stamped.lines.slice(at - 1, at - 1 + grown).some(visibleStamp)) {
    return err(`issuemd narrow: cannot assign a fresh review stamp: ${stamped.note ?? "no provable review head"}; nothing written\n`, 3);
  }
  // The exact proof can bind a generated or renamed label. Only an unchanged
  // author label may participate in the independently identifiable round proof.
  const reviewSplice = reviewOnly
    ? { at: at - 1, lines: stamped.lines.slice(at - 1, at - 1 + grown), site: "review-note" as const,
      ...(authorLabel !== label ? { exactOnly: true as const } : {}),
      ...(copiedStamp || stamped.note ? { wholeOnly: true as const } : {}) } : undefined;
  return { lines: stamped.lines, label, at, stampNote: stamped.note, reviewSplice };
}

export function reviewNoteLanded(original: string[], body: string[], label: string, note: string[]): boolean {
  const blocks = labelBlocksIn(body);
  const [review, duplicate] = blocks.filter((entry) => entry.label === label);
  const sources = (blocks: ReturnType<typeof labelBlocksIn>) => criteriaOccurrencesFromLabelBlocks(blocks)
    .map(({ label, lines }) => [label, trimBlank(lines)]);
  return !!review && !duplicate && review.inline.trim() === note[0]!.trim() &&
    JSON.stringify(trimBlank(review.lines.slice(1))) === JSON.stringify(trimBlank(note.slice(1))) &&
    JSON.stringify(sources(blocks)) === JSON.stringify(sources(labelBlocksIn(original)));
}

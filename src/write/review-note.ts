import { isCanonicalCriteriaLabel } from "../body-vocabulary.js";
import { err } from "../cli-result.js";
import { bodyContentEnd } from "../cli-shared.js";
import { bodyLabels, criteriaOccurrencesFromLabelBlocks, insertBlock, isCriteriaLabel, labelBlocksIn, trimBlank } from "../ledger-edit.js";
import { stampWrittenRound, unusedReviewLabel } from "./text.js";

/** Validate the paragraph without guessing at authored label boundaries. */
export function reviewNoteInput(lines: string[], reviewOnly: boolean) {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const label = index > 0 ? [...bodyLabels([line], 1, 1)][0]?.label : undefined;
    const heading = /^ {0,3}#{1,2}(?:\s|$)/.test(line) || (reviewOnly && /^ {0,3}#{3,6}(?:\s|$)/.test(line));
    const kind = label ? `a **${label}** label` : heading ? "a heading" : /<!--|-->/.test(line) ? "an HTML comment delimiter" : undefined;
    if (kind) {
      const snippet = line.trim().slice(0, 40);
      return err(`issuemd narrow: --note has ${kind} at input L${index + 1}: '${snippet}'; only its first line may be a **label**\n`, 2);
    }
  }
  const first = lines.length > 0 ? labelBlocksIn([lines[0]!])[0] : undefined;
  if (first && isCriteriaLabel(first.label)) {
    return err(`issuemd narrow: --note may not open with the criteria label **${first.label}**; use a review label such as **复核记录**\n`, 2);
  }
  if (!reviewOnly) return { lines, ...(first ? { authorLabel: first.label } : {}) };
  if (first && !/^(?:复核|复测|复跑)(?:记录)?(?:（\d{4}-\d{2}-\d{2}）(?: \d+)?)?$/u.test(first.label)) {
    return err("issuemd narrow: for a review without changing criteria, pass the note as plain text or use a review heading\n", 2);
  }
  const payload = first ? [first.inline, ...lines.slice(1)] : lines;
  if (!payload.some((line) => line.trim())) return err("issuemd narrow: a review without changing criteria needs a nonblank note\n", 2);
  return { lines: payload };
}

export function insertNarrowReviewNote(
  lines: string[], block: { line: number; end: number }, note: string[], authorLabel: string | undefined,
  reviewOnly: boolean, today: () => string, next: Parameters<typeof stampWrittenRound>[3],
) {
  const body = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(body, 1, body.length)];
  const canonical = labels.find(({ label }) => isCanonicalCriteriaLabel(label));
  if (!canonical && !reviewOnly) return err("issuemd narrow: the criteria edit produced no **验收判据** block\n", 3);
  const used = new Set(labels.map(({ label }) => label));
  const label = authorLabel && !used.has(authorLabel) ? authorLabel : unusedReviewLabel(`复核记录（${today()}）`, used);
  // The historical criteria-replacement mode keeps the author's own label.
  const text = authorLabel ? note[0]!.replace(/^ {0,3}\*\*[^*]+\*\*[ \t]*[:：]?[ \t]*/u, "") : note[0];
  const at = canonical ? block.line - 1 + canonical.line : bodyContentEnd(lines, block.line, block.end) + 1;
  const inserted = insertBlock(lines, at, [`**${label}**：${text}`, ...note.slice(1)]);
  const grown = inserted.length - lines.length;
  const stamped = stampWrittenRound(inserted, { from: block.line - 1, to: block.end + grown },
    { from: at - 1, to: at - 1 + grown }, next, today);
  return { lines: stamped.lines, label, at, stampNote: stamped.note };
}

export function reviewNoteLanded(original: string[], body: string[], label: string, note: string[]): boolean {
  const blocks = labelBlocksIn(body);
  const review = blocks.find((entry) => entry.label === label);
  const sources = (blocks: ReturnType<typeof labelBlocksIn>) => criteriaOccurrencesFromLabelBlocks(blocks)
    .map(({ label, lines }) => [label, trimBlank(lines)]);
  return !!review && review.inline.trim() === note[0]!.trim() &&
    JSON.stringify(trimBlank(review.lines.slice(1))) === JSON.stringify(trimBlank(note.slice(1))) &&
    JSON.stringify(sources(blocks)) === JSON.stringify(sources(labelBlocksIn(original)));
}

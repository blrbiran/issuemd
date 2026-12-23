/**
 * Picking one label of a body (round 29, dogfood #495/#497). A label is
 * addressed by its exact name; `--occurrence N` counts only labels of that
 * name. A second dated review is renamed `… 2` when it is appended, so a
 * caller who asks for the plain name's second copy is told the name it has:
 * unlike a position, that name survives archiving and insertions.
 */
import { REVIEW_FAMILY_LABEL } from "./vocabulary.js";

type LabelAt = { label: string; line?: number };

/** Labels that share `wanted`'s dated review base under another name; none for any other label (`方案 2` is not a copy of `方案`). */
function numberedCopies<T extends LabelAt>(wanted: string, labels: readonly T[]): T[] {
  const base = REVIEW_FAMILY_LABEL.exec(wanted)?.[1];
  if (base === undefined) return [];
  const seen = new Set<string>();
  return labels.filter(({ label }) => label !== wanted && REVIEW_FAMILY_LABEL.exec(label)?.[1] === base && !seen.has(label) && !!seen.add(label));
}

/** `; the same day's other reviews are named **X 2** (L63)`, or "" when there are none; "other" only when `wanted` is itself there. `at` prints a label's place. */
export function numberedCopiesHint(wanted: string, labels: readonly LabelAt[], at?: (line: number) => string): string {
  const copies = numberedCopies(wanted, labels);
  if (copies.length === 0) return "";
  const named = copies.slice(0, 5).map(({ label, line }) => `**${label}**${at && line !== undefined ? ` (${at(line)})` : ""}`).join(", ");
  return `; the same day's ${labels.some(({ label }) => label === wanted) ? "other " : ""}reviews are named ${named}${copies.length > 5 ? `, … ${copies.length - 5} more` : ""}`;
}

/** The one refusal for an `--occurrence` past the copies there are. */
export function occurrenceOutOfRange(wanted: string, idText: string, occurrence: number, matches: readonly LabelAt[], labels: readonly LabelAt[], at: (line: number) => string): string {
  const where = matches.flatMap(({ line }) => line === undefined ? [] : [at(line)]).join(", ");
  return `**${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}${where ? ` (${where})` : ""}; ` +
    `--occurrence ${occurrence} is out of range${numberedCopiesHint(wanted, labels, at)}`;
}

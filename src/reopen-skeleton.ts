import type { bodyVocabulary } from "./body-vocabulary.js";
import { bodySkeleton } from "./ledger-edit.js";
import { spliceLines } from "./splice-lines.js";

type Words = ReturnType<typeof bodyVocabulary>;

/** Render precisely what can be recovered from a closed row without a body frame. */
export function reopenSkeletonBody(id: string, title: string, words: Words, label: string, cell: string, items: readonly string[]): string[] {
  const lines = bodySkeleton(id, title, "", words);
  if (cell.trim() !== "") {
    const at = lines.indexOf(`**${words.criteria}**${words.colon}`);
    spliceLines(lines, at, 1, items.length > 1
      ? [`**${label}**${words.colon}`, ...items.map((item, index) => `${index + 1}. ${item}`)]
      : [`**${label}**${words.colon}${words.colon === ":" ? " " : ""}${cell}`]);
  }
  return lines;
}

/** Only the exact generated empty prefix and one outer separator per side
 * carry no author content. Do not normalize visible Markdown to compare it. */
export function sameReopenPayload(original: readonly string[], reopened: readonly string[], words: Words): boolean {
  const emptyPrefix = [words.symptom, words.rootCause, words.expected].flatMap((name) => [`**${name}**${words.colon}`, ""]);
  function content(lines: readonly string[]) {
    let from = lines[1] === "" ? 2 : 1;
    if (emptyPrefix.every((line, index) => lines[from + index] === line)) from += emptyPrefix.length;
    const to = lines.at(-1) === "" ? lines.length - 1 : lines.length;
    return lines.slice(from, to);
  }
  const before = content(original);
  const after = content(reopened);
  return before.length === after.length && before.every((line, index) => line === after[index]);
}

/**
 * Issue ids as a person or a script types them. The ledger's own text is read
 * leniently (`parseExactId`: a hand-written `| 01 |` is #1), but an argument
 * must spell an id the way the tables do. Otherwise one verb acts on #1 for
 * `01` while the others know no such issue (#524), or a stray comma passes in
 * one list and is refused in the next (#511).
 */
import { singletonSpan, idText, parseExactId, type IdSpan } from "./issue-id.js";
import { compareRetirementIds, ID_MARKER_LIMIT, retirementId, type RetirementId } from "./ledger.js";

const LEADING_ZERO = /(?<!\w)0+(?=[1-9]\d*[a-z]?(?!\w))/gu;

/** Why `word` spells an id with leading zeros, or undefined; every other fault is left to the reader of the word. */
export function leadingZeroProblem(word: string): string | undefined {
  const spelled = word.replace(LEADING_ZERO, "");
  return spelled === word ? undefined : `'${word}' is not an issue id: ids have no leading zeros (${spelled})`;
}

/** A typed id list: single ids, and `A-B` ranges of bare ids, in the order given. */
export type TypedIds = { singles: string[]; ranges: IdSpan[] };

/** Read arguments that may each hold a comma list. Every list on the command line is read here. */
export function readTypedIds(words: readonly string[]): TypedIds | { problem: string } {
  const singles: string[] = [];
  const ranges: IdSpan[] = [];
  for (const word of words) {
    for (const part of word.split(",")) {
      const token = part.trim();
      if (token === "") return { problem: word.trim() === "" ? "an id is empty" : `'${word}' has an empty item; write ids and ranges separated by single commas, e.g. 1-10,15` };
      const zero = leadingZeroProblem(token);
      if (zero) return { problem: zero };
      const range = /^(\d+)\s*[–~-]\s*(\d+)$/u.exec(token);
      const [start, end] = range ? [parseExactId(range[1]!), parseExactId(range[2]!)] : [];
      if (start && end && start.base <= end.base) {
        ranges.push({ start: start.base, end: end.base, suffix: "" });
        continue;
      }
      const id = parseExactId(token);
      if (!id) return { problem: `'${token}' is not an issue id or a range like 1-10` };
      singles.push(idText(singletonSpan(id)));
    }
  }
  return { singles, ranges };
}

/** Every id the list names, ascending. `bare` refuses suffixed ids, for lists that only hold numbers. */
export function listTypedIds(words: readonly string[], bare: true): { ids: number[] } | { problem: string };
export function listTypedIds(words: readonly string[], bare?: false): { ids: RetirementId[] } | { problem: string };
export function listTypedIds(words: readonly string[], bare = false): { ids: RetirementId[] } | { problem: string } {
  const typed = readTypedIds(words);
  if ("problem" in typed) return typed;
  const suffixed = bare && typed.singles.find((id) => !/^\d+$/u.test(id));
  if (suffixed) return { problem: `'${suffixed}' has a suffix; this list takes plain numbers and ranges` };
  const spans = [...typed.singles.map((id) => singletonSpan(parseExactId(id)!)), ...typed.ranges];
  // Bound the work before expanding a range.
  const ids = new Set<RetirementId>();
  for (const { start, end, suffix } of spans) {
    if (end - start + 1 > ID_MARKER_LIMIT) return { problem: `a list names at most ${ID_MARKER_LIMIT} ids` };
    for (let base = start; base <= end; base++) ids.add(retirementId({ base, suffix }));
    if (ids.size > ID_MARKER_LIMIT) return { problem: `a list names at most ${ID_MARKER_LIMIT} ids` };
  }
  return { ids: [...ids].sort(compareRetirementIds) };
}

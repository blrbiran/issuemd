/**
 * Round 12 §3 (#426): one role, one section. Every H2 of a role after the
 * first — in either spelling — is merged into the first: its text moves, in
 * document order, to the end of the first section of that role, and its
 * heading goes. adopt's planner merges before anything else and proves its
 * invariants on the result (spec §6 B1).
 *
 * The status section is not merged: two status tables are an ambiguous
 * vocabulary, not a layout slip (adopt refuses them, as before). A heading
 * that a comment or raw HTML block hides from rendering is not merged
 * either (W262/W292 are about it; code review I-1): only the sections a
 * reader sees are moved or receive text.
 */
import { isAutoMarker, archiveMasks, renderHiddenStructure, type parseLedger } from "./ledger.js";
import { endsInFence } from "./scan.js";
import type { Section } from "./sections.js";
import type { SectionRole } from "./vocabulary.js";

type Ledger = ReturnType<typeof parseLedger>;
export type MergedSection = { role: SectionRole; title: string; line: number; intoTitle: string; intoLine: number };
export type SectionMerge = {
  /** The merged text's lines. */
  lines: string[];
  /** `origin[i]`: the 1-indexed source line output line `i + 1` came from. */
  origin: number[];
  merged: MergedSection[];
  /** The H2 titles the merged text must have, in order (the caller re-parses and proves it, spec §6 B2). */
  kept: string[];
  /** The source lines the merge drops: moved headings and moved APPENDIX_AUTO lines (for the conservation proof). */
  dropped: number[];
};

const MERGED_ROLES: readonly SectionRole[] = ["guide", "index", "closed", "body", "appendix"];

const isBlank = (text: string) => text.trim() === "";

/** The number of structural headings rendering hides (W262/W292's subject). */
export const hiddenHeadingCount = (ledger: Ledger): number => {
  const hidden = renderHiddenStructure(ledger.lines, ledger.sections, archiveMasks(ledger.lines));
  return [...hidden.raw.values(), ...hidden.comment.values()].reduce((sum, heads) => sum + heads.length, 0);
};

/**
 * The merge, `undefined` when no role is there twice, or a refusal when a
 * moved section (or the section it joins) ends inside an open code fence:
 * moving it would let the fence swallow whatever follows (spec §6 B2).
 */
export function mergeDuplicateSections(ledger: Ledger): SectionMerge | { refusal: string } | undefined {
  const { lines } = ledger;
  const masks = archiveMasks(lines);
  // The headings W262/W292 and the duplicate-section step call hidden (round 13 §2.2).
  const hidden = renderHiddenStructure(lines, ledger.sections, masks).by;
  const rendered = (section: Section) => !hidden.has(section.line_start);
  const h2s = ledger.sections.filter((section) => section.level === 2);
  const groups = MERGED_ROLES.map((role) => h2s.filter((section) => section.role === role && rendered(section))).filter((group) => group.length > 1);
  if (groups.length === 0) return undefined;
  for (const group of groups) {
    const open = group.find((section) => endsInFence(lines.slice(0, section.line_end)));
    if (open) return { refusal: `## ${open.title} (L${open.line_start}) ends inside an unclosed code fence; close it before adopt merges the duplicate ${group[0]!.role} sections` };
  }

  // Per source line: 1 = inside a moved section (skipped where it stands).
  const skipped = new Uint8Array(lines.length + 1);
  const dropped: number[] = [];
  const appended = new Map<number, number[]>();
  const merged: MergedSection[] = [];
  for (const group of groups) {
    const [first, ...rest] = group as [Section, ...Section[]];
    const content: number[] = [];
    for (const section of rest) {
      for (let line = section.line_start; line <= section.line_end; line++) skipped[line] = 1;
      dropped.push(section.line_start);
      let start = section.line_start + 1;
      let end = section.line_end;
      while (start <= end && isBlank(lines[start - 1]!)) start++;
      while (end >= start && isBlank(lines[end - 1]!)) end--;
      let separated = content.length === 0;
      for (let line = start; line <= end; line++) {
        // An issuemd-made appendix may be removed once empty (APPENDIX_AUTO);
        // whether the merged one is that kind is the first appendix's to say (§6 I8).
        if (first.role === "appendix" && isAutoMarker(lines, masks, line)) {
          dropped.push(line);
          continue;
        }
        // 0 separates two moved sections: a blank line.
        if (!separated) { content.push(0); separated = true; }
        content.push(line);
      }
      merged.push({ role: first.role!, title: section.title, line: section.line_start, intoTitle: first.title, intoLine: first.line_start });
    }
    if (content.length === 0) continue;
    let last = first.line_end;
    while (last > first.line_start && isBlank(lines[last - 1]!)) last--;
    appended.set(last, content);
  }

  // Walk the source once: skip moved sections, and after the last text line
  // of each first section put the moved text with a blank line on each side
  // (a moved `<div>` or `<!--` line must not touch the next heading, review I-2).
  const out: string[] = [];
  const origin: number[] = [];
  let blankBefore = false;
  const push = (text: string, source: number) => {
    if (blankBefore && !isBlank(text)) { out.push(""); origin.push(source); }
    blankBefore = false;
    out.push(text);
    origin.push(source);
  };
  for (let line = 1; line <= lines.length; line++) {
    if (skipped[line]) continue;
    push(lines[line - 1]!, line);
    const content = appended.get(line);
    if (!content) continue;
    push("", line);
    for (const source of content) push(source === 0 ? "" : lines[source - 1]!, source === 0 ? line : source);
    blankBefore = true;
  }
  // A moved section at the end leaves the blank lines that separated it.
  if (skipped[lines.length]) while (out.length > 0 && isBlank(out.at(-1)!)) { out.pop(); origin.pop(); }
  const kept = h2s.filter((section) => !skipped[section.line_start]).map(({ title }) => title);
  return { lines: out, origin, merged, kept, dropped };
}

/**
 * The merge moves text and drops only what it says it drops: the non-blank
 * lines of the output, as a multiset, are the input's minus `dropped`
 * (O(n log n); review minor).
 */
export function mergeConserves(input: readonly string[], merge: SectionMerge): boolean {
  const drop = new Set(merge.dropped);
  const before = input.filter((text, at) => !drop.has(at + 1) && !isBlank(text)).sort();
  const after = merge.lines.filter((text) => !isBlank(text)).sort();
  return before.length === after.length && before.every((text, at) => text === after[at]);
}

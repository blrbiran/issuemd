/**
 * Round 12 §3 (#426): one role, one section. Every H2 of a role after the
 * first — in either spelling — is merged into the first: its text moves, in
 * document order, to the end of the first section of that role, and its
 * heading goes. adopt runs this before anything else, and its planner proves
 * its invariants on the result (spec §6 B1).
 *
 * The status section is not merged: two status tables are an ambiguous
 * vocabulary, not a layout slip (adopt refuses them, as before).
 */
import { APPENDIX_AUTO, type parseLedger } from "./ledger.js";
import { endsInFence, scanFences } from "./scan.js";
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
};

const MERGED_ROLES: readonly SectionRole[] = ["guide", "index", "closed", "body", "appendix"];

const isBlank = (text: string) => text.trim() === "";

/**
 * The merge, `undefined` when no role is there twice, or a refusal when a
 * moved section (or the section it joins) ends inside an open code fence:
 * moving it would let the fence swallow whatever follows (spec §6 B2).
 */
export function mergeDuplicateSections(ledger: Ledger): SectionMerge | { refusal: string } | undefined {
  const h2s = ledger.sections.filter((section) => section.level === 2);
  const groups = MERGED_ROLES.map((role) => h2s.filter((section) => section.role === role)).filter((group) => group.length > 1);
  if (groups.length === 0) return undefined;
  const { lines } = ledger;
  const fenced = scanFences(lines).fenced;
  const endsOpen = (section: Section) => endsInFence(lines.slice(0, section.line_end));
  for (const group of groups) {
    const open = group.find(endsOpen);
    if (open) return { refusal: `## ${open.title} (L${open.line_start}) ends inside an unclosed code fence; close it before adopt merges the duplicate ${group[0]!.role} sections` };
  }

  const moved = new Set<Section>(groups.flatMap((group) => group.slice(1)));
  const appended = new Map<Section, number[]>();
  const merged: MergedSection[] = [];
  for (const group of groups) {
    const [first, ...rest] = group as [Section, ...Section[]];
    const content: number[] = [];
    for (const section of rest) {
      let start = section.line_start + 1;
      let end = section.line_end;
      while (start <= end && isBlank(lines[start - 1]!)) start++;
      while (end >= start && isBlank(lines[end - 1]!)) end--;
      // An issuemd-made appendix may be removed once empty (APPENDIX_AUTO);
      // whether the merged one is that kind is the first appendix's to say (§6 I8).
      const keep = (line: number) => !(first.role === "appendix" && lines[line - 1] === APPENDIX_AUTO && !fenced[line - 1] && ledger.visible.has(line));
      const own: number[] = [];
      for (let line = start; line <= end; line++) if (keep(line)) own.push(line);
      if (own.length > 0) content.push(...(content.length > 0 ? [0] : []), ...own);
      merged.push({ role: first.role!, title: section.title, line: section.line_start, intoTitle: first.title, intoLine: first.line_start });
    }
    appended.set(first, content);
  }

  // Walk the source once: skip moved sections, and after the last text line
  // of each first section put the moved text, one blank line before it.
  const lastText = new Map<number, readonly number[]>();
  for (const [first, content] of appended) {
    if (content.length === 0) continue;
    let last = first.line_end;
    while (last > first.line_start && isBlank(lines[last - 1]!)) last--;
    lastText.set(last, content);
  }
  const ranges = [...moved].map((section) => [section.line_start, section.line_end] as const);
  const skip = (line: number) => ranges.some(([start, end]) => line >= start && line <= end);
  const out: string[] = [];
  const origin: number[] = [];
  const push = (text: string, source: number) => { out.push(text); origin.push(source); };
  for (let line = 1; line <= lines.length; line++) {
    if (skip(line)) continue;
    push(lines[line - 1]!, line);
    const content = lastText.get(line);
    if (!content) continue;
    push("", line);
    // 0 separates two moved sections: a blank line, numbered as the line before it.
    for (const source of content) push(source === 0 ? "" : lines[source - 1]!, source === 0 ? origin.at(-1)! : source);
  }
  // A moved section at the end leaves the blank lines that separated it.
  if (skip(lines.length)) while (out.length > 0 && isBlank(out.at(-1)!)) { out.pop(); origin.pop(); }
  const kept = h2s.filter((section) => !moved.has(section)).map(({ title }) => title);
  return { lines: out, origin, merged, kept };
}

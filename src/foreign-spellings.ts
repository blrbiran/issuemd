/**
 * Round 11 §9 (D6, review I3/I4/M1/M5): the ledger's format words spelled in
 * the other language — the one list W293 reports and adopt rewrites, so what
 * the warning names and what the conversion changes cannot drift apart.
 *
 * Only text no proof covers: role headings, the index/closed and status table
 * headers, the guide block and preamble lines that equal the other starter's,
 * the other starter's H1 placeholder, and the canonical labels at the start of
 * a line in an open issue's body. Archive frames, kept bodies, criteria
 * records, cell suffixes, pointer sentences and close-note frames stay as
 * written (they are read in both spellings). Every edit replaces one line.
 */
import { archiveMasks, bodyBlocks, ledgerTableSection, lineInSection, type parseLedger } from "./ledger.js";
import { formatRow } from "./ledger-edit.js";
import { isCanonicalCriteriaLabel, labelLine, ledgerVocabulary, sectionRoleOf, tableColumns, VOCABULARIES, type Vocabulary } from "./vocabulary.js";

type Ledger = ReturnType<typeof parseLedger>;
/** 1-based line → its text in the ledger's own spelling. */
export type Respelling = ReadonlyMap<number, string>;

const GUIDE_BEGIN = "<!-- issuemd:guide:begin -->";
const BODY_LABELS = ["symptom", "rootCause", "expected", "criteria", "closingReason", "criteriaAtClose", "reopenHistory"] as const;
const LABEL_LINE = /^\*\*([^*]+)\*\*[：:][ \t]?(.*)$/u;

const cache = new WeakMap<readonly string[], Respelling>();

export function foreignSpellings(ledger: Ledger): Respelling {
  const cached = cache.get(ledger.lines);
  if (cached) return cached;
  const words = ledgerVocabulary(ledger.lines);
  const other = VOCABULARIES[words.lang === "en" ? "zh" : "en"];
  const edits = new Map<number, string>();
  const { lines } = ledger;
  // A heading of a role that is there twice is E112/W266's to resolve: respelling it would fix the ambiguity in place (review I-2).
  const single = (role: string) => ledger.sections.filter((section) => section.level === 2 && section.role === role).length === 1;

  if (lines[0] === other.h1Placeholder) edits.set(1, words.h1Placeholder);
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  for (let line = 1; line < firstH2; line++) {
    const at = other.preamble.indexOf(lines[line - 1]!);
    if (at >= 0 && words.preamble[at] !== undefined) edits.set(line, words.preamble[at]!);
  }
  for (const section of ledger.sections) {
    if (section.level !== 2 || !section.role || section.title !== other.sectionTitles[section.role] || !single(section.role)) continue;
    edits.set(section.line_start, `## ${words.sectionTitles[section.role]}`);
  }
  for (const kind of ["open", "closed"] as const) {
    const section = ledgerTableSection(ledger.sections, kind);
    const block = section && ledger.blocks.find((candidate) => lineInSection(section, candidate.line));
    if (block && block.rows[0]?.join("\u0000") === tableColumns(other, kind).join("\u0000")) edits.set(block.line, formatRow([...tableColumns(words, kind)]));
  }
  const range = ledger.statuses.state === "declared" ? ledger.statuses.range : undefined;
  const otherHeader = `| ${other.statusHeader.join(" | ")} |`;
  if (range) {
    for (let at = range.begin; at < range.end - 1; at++) {
      if (lines[at]!.trim() === otherHeader) edits.set(at + 1, `| ${words.statusHeader.join(" | ")} |`);
    }
  }
  const guide = ledger.sections.find((section) => section.level === 2 && sectionRoleOf(section.title) === "guide");
  const begin = guide ? lines.indexOf(GUIDE_BEGIN, guide.line_start) : -1;
  if (begin >= 0 && other.guideRows.every((row, at) => lines[begin + 1 + at] === row) && other.guideRows.length === words.guideRows.length) {
    words.guideRows.forEach((row, at) => edits.set(begin + 2 + at, row));
  }
  respellBodies(ledger, words, other, edits);
  // A line already in the ledger's spelling is no edit (`|---|---|` is shared).
  for (const [line, text] of edits) if (lines[line - 1] === text) edits.delete(line);
  cache.set(ledger.lines, edits);
  return edits;
}

/**
 * Open bodies' canonical labels on rendered lines (not in a fence, an HTML
 * comment or a raw HTML block: review I-1); a body with both spellings of
 * its criteria label is left alone (review I3).
 */
function respellBodies(ledger: Ledger, words: Vocabulary, other: Vocabulary, edits: Map<number, string>): void {
  const ours = new Map(BODY_LABELS.map((key) => [other[key], words[key]] as const));
  const blocks = bodyBlocks(ledger);
  if (blocks.length === 0) return;
  const { fenced, comments, rawHtml } = archiveMasks(ledger.lines);
  for (const block of blocks) {
    const found: { line: number; label: string; rest: string }[] = [];
    const criteriaSpellings = new Set<string>();
    for (let line = block.line + 1; line <= block.end; line++) {
      if (fenced[line - 1] || comments[line - 1] || rawHtml[line - 1]) continue;
      const match = LABEL_LINE.exec(ledger.lines[line - 1]!);
      if (!match) continue;
      if (isCanonicalCriteriaLabel(match[1])) criteriaSpellings.add(match[1]!);
      if (ours.has(match[1]!)) found.push({ line, label: match[1]!, rest: match[2]! });
    }
    if (criteriaSpellings.size > 1) continue;
    for (const { line, label, rest } of found) edits.set(line, labelLine(words, ours.get(label)!, rest));
  }
}

/** The ledger's lines with every foreign spelling rewritten; undefined when there is none. */
export function respelled(ledger: Ledger): string[] | undefined {
  const edits = foreignSpellings(ledger);
  if (edits.size === 0) return undefined;
  return ledger.lines.map((text, at) => edits.get(at + 1) ?? text);
}

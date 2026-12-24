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
import { bodyBlocks, guideMarkerPair, ledgerTableSection, lineInSection, type parseLedger } from "./ledger.js";
import { bodyLabels, formatRow, relabelLine } from "./ledger-edit.js";
import { isCanonicalCriteriaLabel, labelLine, ledgerVocabulary, sectionRoleOf, tableColumns, VOCABULARIES, type Lang, type Vocabulary } from "./vocabulary.js";

type Ledger = ReturnType<typeof parseLedger>;
/** 1-based line → its text in the ledger's own spelling. */
export type Respelling = ReadonlyMap<number, string>;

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
  const pair = guide && guideMarkerPair(lines, guide);
  if (pair && pair.end - pair.begin === other.guideRows.length + 1 &&
      other.guideRows.every((row, at) => lines[pair.begin + 1 + at] === row) && other.guideRows.length === words.guideRows.length) {
    words.guideRows.forEach((row, at) => edits.set(pair.begin + 2 + at, row));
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
  for (const block of blocks) {
    const payload = ledger.lines.slice(block.line - 1, block.end);
    const labels = [...bodyLabels(payload, 2, payload.length)];
    const names = new Map<string, number>();
    for (const { label } of labels) names.set(label, (names.get(label) ?? 0) + 1);
    for (const { line, label } of labels) {
      const target = ours.get(label);
      if (!target || names.has(target) || names.get(label) !== 1) continue;
      if (isCanonicalCriteriaLabel(label) && [...names.keys()].some((name) => name !== label && isCanonicalCriteriaLabel(name))) continue;
      const raw = payload[line - 1]!;
      const canonical = LABEL_LINE.exec(raw);
      // Keep the established generated spelling; for its supported variants
      // rename just the name and preserve the original delimiter and text.
      const replacement = canonical?.[1] === label && !raw.includes("<!--") ? labelLine(words, target, canonical[2]!) : relabelLine(raw, label, target);
      if (replacement !== undefined) edits.set(block.line + line - 1, replacement);
    }
  }
}

/**
 * The language of a body's format labels (the ones adopt respells): undefined
 * when it has none, or has both. A label spelled alike in both says nothing.
 */
export function bodyLanguage(lines: readonly string[]): Lang | undefined {
  const { zh, en } = VOCABULARIES;
  const langs = new Set<Lang>();
  for (const { label } of bodyLabels([...lines], 1, lines.length)) {
    for (const key of BODY_LABELS) {
      if (zh[key] === en[key]) continue;
      if (label === zh[key]) langs.add("zh");
      if (label === en[key]) langs.add("en");
    }
  }
  return langs.size === 1 ? [...langs][0] : undefined;
}

/** The ledger's lines with every foreign spelling rewritten; undefined when there is none. */
export function respelled(ledger: Ledger): string[] | undefined {
  const edits = foreignSpellings(ledger);
  if (edits.size === 0) return undefined;
  return ledger.lines.map((text, at) => edits.get(at + 1) ?? text);
}

/**
 * `adopt`: one-time conversion of a non-canonical ledger into the canonical
 * layout.
 *
 * The promise is narrow and deliberate: only *mechanical* edits — the ones a
 * machine can justify without judgement. Everything else becomes a decision
 * for a human. It never picks a winner between conflicting titles, never
 * decides whether progress text matters, and never invents a status word.
 *
 * Three input shapes are recognized:
 *   - cafe: one index table mixing open and closed rows plus a second closed
 *     table that duplicates them; bodies for everything; `####` headings.
 *   - orca: `## 待处理` / `## 已关闭`, each split into status-named H3 groups
 *     whose pipe blocks are header-less 3-column rows.
 *   - canonical-ish: anything already close to the target.
 *
 * Tables are mapped by header name when there is one, by width otherwise;
 * column *order* differs between the real ledgers and a positional guess
 * silently swaps status for priority.
 */

import { matchHeading, scan } from "./scan.js";
import { buildSections, type Section } from "./sections.js";
import { archiveEnvelopeDiagnostics, archiveInventory, namedHeadings, renderHiddenStructure, countSuffix, COLUMN_NAMES, KEPT_BODY_VERSION_V3, limitsRecords, isStatusWord, locateArchivePayload, stripCountSuffixes, isTableSection, ID_COLUMN, mappingFor, parseLedger, splitCells, tableHeader, type Mapping } from "./ledger.js";
import { bothSpellings, hasCjk, labelLine, ledgerVocabulary, plainLabel, statusLabelPattern, sectionRoles, tableColumns, VOCABULARIES, ZH_VOCABULARY, type Lang, type Vocabulary } from "./vocabulary.js";
import { respellStructure } from "./respell.js";
import { endsInFence, fencedLines, formatRow, guideBlockLines, serializeKeptBodyV3, trimBlank, unescapeCell } from "./ledger-edit.js";
import { compareIds, parseId, parseIds, type IdSpan } from "./issue-id.js";
import { PRIORITIES, checkParsedLedger } from "./ledger-check.js";
import { hintWord, ledgerArgument } from "./cli-text.js";
import {
  DEFAULT_STATUSES, STATUS_END, commonWordClass, malformedStatusMessage, starterWord, statusBlockLines, statusRowLine, validStatusName, withAddedStatuses, withStarter,
  type StatusClass, type StatusDeclaration, type StatusEntry,
} from "./statuses.js";


type DecisionKind =
  | "open-title-conflict"
  | "summary-count-stripped"
  | "closed-title-conflict"
  | "progress-text"
  | "closed-with-body"
  | "unknown-status"
  | "added-status"
  | "multi-id-row"
  | "id-range"
  | "unknown-group"
  | "duplicate-row"
  | "missing-body"
  | "foreign-section"
  | "preamble"
  | "orphan-body"
  | "status-in-body"
  | "section-prose"
  | "kept-section-text"
  | "extra-columns"
  | "cited-table"
  | "kept-row"
  | "titleless-table";

export type Decision = {
  kind: DecisionKind;
  id?: string;
  line: number;
  /**
   * The line in the *input* file (1-indexed). `line` points at the output,
   * which is what a reader opens after the write; when nothing in the output
   * can be located (`line === 0`) this is the only usable coordinate.
   */
  sourceLine?: number;
  message: string;
  /** Exact text of the output line this decision belongs to, when it has no id. */
  anchor?: string;
  table?: string;
  body?: string;
  /** A guessed class (added-status): the way to the other class, rendered by mode (spec 2 §4). */
  reclass?: { name: string; to: StatusClass };
};

type AdoptResult = {
  lines: string[];
  decisions: Decision[];
  /** Payload records for v3 archives emitted by this conversion, for write-time validation. */
  archivePayloads?: { id: string; lines: string[] }[];
  /** Human-readable mechanical changes, for the report header. */
  changes: string[];
};


type Row = {
  line: number;
  idText: string;
  firstId: number;
  ids: number[];
  status?: string;
  priority: string;
  summary: string;
  criteria: string;
  /**
   * Text from columns that are not criteria (`负责人：alice`, overflow cells).
   * Kept apart so it is never mistaken for an open issue's 验收判据.
   */
  extras: string;
  /** The status cell as written (undefined when the status came from a group heading or a verdict column). */
  cell?: string;
  /** How the status reads (first-run spec 2 §1); set by resolveStatuses. */
  reading?: Reading;
  /** `原状态：…`: the cell as written, kept when it does not read neutrally as the issue's final status (spec 2 §1). */
  statusNote?: string;
  /** The status cell is from a header-named 状态 column, the only place a new word is coined from (spec §1). */
  namedStatus: boolean;
  /** Cells past the mapped columns (usually an unescaped `|`); joined into extras. */
  overflow: number;
  /** The H2 section the row was found in, used to infer its table. */
  section: string;
};

/** A `## 已关闭`-style section, whatever it is exactly called. */
const isClosedSection = (title: string) => /已关闭|closed/i.test(title);
/** Sections adopt regenerates itself; every other H2 is preserved verbatim. */
const KNOWN_SECTION = /^(怎么用|索引|已关闭|正文|附录)(?:\s*[（(][^）)]*[）)])?$/;
/** An English section title reads as its role's internal (zh) name (round 10). */
const ROLE_NAMES = new Map([...sectionRoles(VOCABULARIES.en)].map(([title, role]) => [title, ZH_VOCABULARY.sections[role]]));
/**
 * `## 正文（按编号）` is the canonical 正文 with a note attached. Matching the
 * bare name only made adopt copy the whole section to 附录 *and* use its
 * bodies, duplicating every open issue.
 */
const bareName = (title: string) => title.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
const canonicalName = (title: string) => ROLE_NAMES.get(bareName(title)) ?? bareName(title);
const isStatusHeadingExample = (title: string) => title !== "状态口径" &&
  (canonicalName(title) === "状态口径" || stripCountSuffixes(title) === "状态口径");
const isCanonical = (section: Section, name: string) => section.level === 2 && canonicalName(section.title) === name;
const fold = (text: string) => text.trim().replace(/\s+/g, " ");
const PROGRESS = /已落地|仍缺|仍无|仍逐|仍走/;
const isSeparator = (cells: string[]) => cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
const isHeader = (cells: string[]) => cells.length > 0 && cells.every((cell) => !/\d/.test(cell));

/** A status word on a group heading, with any `（N）` count stripped. */
function statusFromHeading(title: string, statuses: StatusDeclaration): string | undefined {
  if (statuses.classOf.has(title)) return title;
  const bare = title.replace(/[（(]\s*\d+\s*[）)]\s*$/, "").trim();
  if (statuses.classOf.has(bare)) return bare;
  if (statuses.defaults !== DEFAULT_STATUSES.defaults) return undefined;
  return DEFAULT_STATUSES.names.filter((word) => bare.startsWith(word)).sort((a, b) => b.length - a.length)[0];
}


type Block = {
  line: number;
  /** Number of source lines in the block. */
  length: number;
  cells: string[][];
  mapping: Mapping;
  /** Status declared by the enclosing H3 group, if any. */
  groupStatus?: string;
  /** Header-less width 3: a row whose 2nd cell is a status word is read as
   * `# | 状态 | 摘要`, the others as `# | 摘要 | 判据` (#56, probe 11). */
  rowStatus?: boolean;
  /** Which H2 section the block sits in. */
  section: string;
  /** The first row is the table header (layout, regenerated). */
  header: boolean;
};

/**
 * Group consecutive `|`-lines into blocks and attach the enclosing group
 * status. `summaryless.out` collects the tables with an id column, a 状态
 * column and issue ids but no column to take a title from, outside issue
 * bodies, under the headings where such a table with a title column would be
 * read (`summaryless.reads`): they cannot become issues, and adopt names them
 * (spec 3 §4; code review I1 — a citing table elsewhere stays quiet).
 */
function pipeBlocks(lines: string[], sections: Section[], statuses: StatusDeclaration, synthetic: Set<number>, reads: (title: string) => boolean,
  summaryless?: { out: Titleless[]; reads: (title: string) => boolean }): Block[] {
  const out: Block[] = [];
  let block: { line: number; cells: string[][] } | undefined;
  const finish = () => {
    if (!block) return;
    const start = block.line;
    // A row followed by a separator is a header even when a cell has a digit
    // (`负责人2`, `Q3`) — the same rule check's parser uses, so E124 and
    // adopt read the same columns (review 11).
    // fixSeparators also puts a separator under the first data row of a
    // header-less table, so a cell starting with a digit (an id) still
    // means data. `tableHeader` is the rule check's E124 uses too (#56).
    const header = tableHeader(block.cells, statuses.classOf, synthetic.has(start + 1));
    const width = (header ?? block.cells[0] ?? []).length;
    const mapping = mappingFor(header, width);
    const rowStatus = !header && width === 3;
    const idColumn = !mapping && summaryless && header?.some((cell) => COLUMN_NAMES.status.includes(cell)) ? header.findIndex((cell) => ID_COLUMN.includes(cell)) : -1;
    const titleless = idColumn >= 0 && block.cells.slice(1).some((cells) => !isSeparator(cells) && parseIds((cells[idColumn] ?? "").trim()) != null);
    if (mapping || titleless) {
      const h2 = sections.filter((s) => s.level === 2 && s.line_start < start).at(-1);
      // A table inside an `### Issue N:` body is that issue's content (steps,
      // measurements), never rows of the issue table (code review I1).
      if (sections.some((s) => s.level >= 3 && s.line_start < start && start <= s.line_end && ISSUE_BODY.test(s.title))) {
        block = undefined;
        return;
      }
      // Width-only mappings are a guess; only trust them inside a section that
      // is known to hold ledger tables. A 3-column table inside an issue body
      // or 附录 is content, and turning it into rows invents issues.
      // Named headers too (#54 review): a `| # | 摘要 |` table under
      // `## 复核记录` cites issues, and migrating it invents or overwrites rows.
      // check reports such tables as W225, so both agree.
      if (!mapping) {
        if (summaryless!.reads(h2?.title ?? "")) summaryless!.out.push({ line: start, section: h2 });
        block = undefined;
        return;
      }
      if (!reads(h2?.title ?? "")) {
        block = undefined;
        return;
      }
      const h3 = sections
        .filter((s) => s.level === 3 && s.line_start < start && s.line_start > (h2?.line_start ?? 0))
        .at(-1);
      out.push({
        line: start,
        length: block.cells.length,
        cells: block.cells,
        mapping,
        rowStatus,
        header: header != null,
        groupStatus: h3 ? statusFromHeading(h3.title, statuses) : undefined,
        section: h2?.title ?? "",
      });
    }
    block = undefined;
  };
  const fenced = fencedLines(lines, true);
  lines.forEach((text, index) => {
    // A table quoted inside a fence is an example, not data.
    if (!fenced[index] && /^ {0,3}\|/.test(text)) {
      if (!block) block = { line: index + 1, cells: [] };
      block.cells.push(splitCells(text));
    } else {
      finish();
    }
  });
  finish();
  return out;
}

/** A table that would be an issue table but has no column to take titles from. */
type Titleless = { line: number; section: Section | undefined };

/** An issue body heading's title (`### Issue 12: …`). */
const ISSUE_BODY = /^Issue\s+\S+?\s*[:：]/;
/** H2s whose tables are never issue tables, whatever their header says. */
const NEVER_TABLES = new Set(["正文", "附录", "状态口径", "怎么用"]);

/**
 * Which headings hold issue tables (first-run spec 2 §5). The keyword
 * headings (`isTableSection`) always do. A first conversion — no canonical
 * 索引 or 已关闭 yet — also reads every heading, or none (`""`: under the H1 or
 * at the top), over a table whose header names an id column and a 状态
 * column, outside 正文/附录/状态口径/怎么用 and issue bodies: a hand-made table
 * is found wherever it sits, while a citing `| # | 摘要 |` table (#54) is not.
 * Decided once on the source; titles compare without （N） counts, so the
 * count stripping that follows does not change the answer. `byHeader` names
 * the headings only the header made readable, for the report.
 */
/** How the report names where a table sits: its H2, under the H1, or at the top of the file. */
const headingLabel = (h2: Section | undefined, line: number, h1: Section | undefined) =>
  h2 ? `「## ${h2.title}」` : h1 && h1.line_start < line ? "H1 下" : "文件开头";

function issueTableHeadings(source: ReturnType<typeof parseLedger>, statuses: StatusDeclaration): { reads: (title: string) => boolean; byHeader: Map<string, string>; first: boolean } {
  const byHeader = new Map<string, string>();
  const h2s = source.sections.filter((section) => section.level === 2);
  const first = !h2s.some((section) => isCanonical(section, "索引") || isCanonical(section, "已关闭"));
  if (first) {
    const h1 = source.sections.find((section) => section.level === 1);
    for (const block of pipeBlocks(source.lines, source.sections, statuses, new Set(), () => true)) {
      if (!block.header || block.mapping.status == null || isTableSection(block.section)) continue;
      const h2 = h2s.filter((section) => section.line_start < block.line).at(-1);
      if (h2 && NEVER_TABLES.has(canonicalName(h2.title))) continue;
      byHeader.set(stripCountSuffixes(block.section), headingLabel(h2, block.line, h1));
    }
  }
  return { reads: (title) => isTableSection(title) || byHeader.has(stripCountSuffixes(title)), byHeader, first };
}

/** A table row whose first cell looks like an id but is not one (`9–7`). */
type BadIdRow = { line: number; idText: string; text: string };

function rowsOf(blocks: Block[], statuses: StatusDeclaration, badIds: BadIdRow[], plainRows: number[]): Row[] {
  const out: Row[] = [];
  for (const block of blocks) {
    block.cells.forEach((cells, index) => {
      // A header row (`# | 状态 | P | 摘要`) carries no number; it is layout,
      // not an issue, and must never become a data row.
      if (isSeparator(cells) || (index === 0 && block.header)) return;
      // A row with no id at all (`| 备注 | a | b |`) is not an issue; it is
      // kept as text and named, never dropped as if it were layout (review 13).
      if (isHeader(cells)) {
        plainRows.push(block.line + index);
        return;
      }
      const mapping: Mapping = block.rowStatus && isStatusWord(cells[1] ?? "", statuses.classOf)
        ? { id: 0, status: 1, summary: 2 }
        : block.mapping;
      const idText = (cells[mapping.id] ?? "").trim();
      // `7–20` is *one* span, not the ids 7 and 20; multi-id means several
      // comma-separated spans.
      const spans = parseIds(idText);
      if (!spans) {
        if (/^\d/.test(idText)) badIds.push({ line: block.line + index, idText, text: "" });
        return;
      }
      const ids = spans.map((span) => span.start);
      // A cell with no letter (`-`, `—`, `?`) declares nothing (first-run spec §1).
      const statusCell = mapping.status != null ? cells[mapping.status]?.trim() : undefined;
      const declared = statusCell && /\p{L}/u.test(statusCell) ? statusCell : undefined;
      let criteria = (mapping.criteria != null ? cells[mapping.criteria] : "")?.trim() ?? "";
      // `决定不改：没有逐条可执行清单` in a verdict column is the row's own
      // status plus its reason. It is more specific than a group heading.
      const verdict = !declared ? statusVerdict(criteria, statuses) : undefined;
      if (verdict) criteria = verdict.reason;
      const extras: string[] = [];
      for (const { index: at, name } of mapping.extra ?? []) {
        const value = (cells[at] ?? "").trim();
        if (value) extras.push(`${name}：${value}`);
      }
      // Cells past the mapped columns (a row wider than its header, usually
      // an unescaped pipe) are text too; they must not vanish with the row.
      const mapped = new Set([mapping.id, mapping.status, mapping.priority, mapping.summary, mapping.criteria,
        ...(mapping.extra ?? []).map(({ index: at }) => at)].filter((at) => at != null));
      let overflow = 0;
      cells.forEach((cell, at) => {
        const value = cell.trim();
        if (mapped.has(at) || value === "") return;
        extras.push(value);
        overflow++;
      });
      // Keep the declared string even when it is not in the vocabulary, so
      // the decision report can name what the ledger actually said. A group
      // heading wins only when the row itself declares nothing.
      // An unknown word is resolved later, against the whole conversion's rows
      // (extendVocabulary): it may become a word of this ledger.
      const status = declared || verdict?.word || block.groupStatus;
      out.push({
        line: block.line + index,
        idText,
        firstId: ids[0]!,
        ids,
        status,
        ...(declared ? { cell: declared } : {}),
        priority: (mapping.priority != null ? cells[mapping.priority] : "")?.trim() ?? "",
        summary: (cells[mapping.summary] ?? "").trim(),
        criteria,
        extras: extras.join("；"),
        overflow,
        section: block.section,
        namedStatus: block.header && mapping === block.mapping && mapping.status != null,
      });
    });
  }
  return out;
}

/** Verdict columns can prefix a reason with an exact status and a colon. */
function statusVerdict(criteria: string, statuses: StatusDeclaration): { word: string; reason: string } | undefined {
  let found: { word: string; colon: number } | undefined;
  for (const { index } of criteria.matchAll(/[:：]/g)) {
    const word = criteria.slice(0, index).trimEnd();
    if (word.length > statuses.maxNameLength) break;
    if (statuses.classOf.has(word)) found = { word, colon: index };
  }
  return found && { word: found.word, reason: criteria.slice(found.colon + 1).trim() };
}

/**
 * How a declared status cell reads (first-run spec 2 §1): a word, and whether
 * reading it lost anything. Markdown emphasis and letter case are costume and
 * lose nothing; a leading check mark, a trailing （note） or a reason after the
 * word (`延后：等 v2`) do. `❌ 已修`, `已修？`, `~~已修~~` negate or doubt the
 * word and are never read as it. A cell that is no word gives the reason.
 */
type Reading = { word: string; lossy: boolean } | { fallback: string };

function readCell(raw: string, named: boolean, statuses: StatusDeclaration): Reading {
  if (statuses.classOf.has(raw)) return { word: raw, lossy: false };
  const verdict = statusVerdict(raw, statuses);
  if (verdict) return { word: verdict.word, lossy: true };
  const known = (text: string) => (statuses.classOf.has(text) ? text
    : statuses.names.find((name) => name.toLowerCase() === text.toLowerCase())) ?? starterWord(text)?.name;
  const emphasisFree = raw.replace(/\*\*|__|`/g, "").trim();
  const unchecked = emphasisFree.replace(/^(?:✅|✔️|✔|☑️|☑)\s*/u, "").trim();
  const base = /^([\s\S]*?)\s*[（(][^（）()]*[）)]$/.exec(unchecked)?.[1]!.trim();
  const neutral = known(emphasisFree);
  const word = neutral ?? known(unchecked) ?? (base ? known(base) ?? base : unchecked);
  // Only a header-named 状态 column adds a word to the vocabulary (spec §1).
  if (!statuses.classOf.has(word) && !(named && coinable(word))) {
    return { fallback: named ? "不能当作状态名" : "不在具名的「状态」列里（列是按位置猜的），不造新词" };
  }
  return { word, lossy: neutral == null && word !== emphasisFree };
}

/**
 * Whether a cell can be coined as a status word of this ledger: a valid name
 * that reads like a word, not a sentence, a pair, a placeholder or a priority
 * in any case (first-run spec §1, rule 3; spec 2 §1).
 */
function coinable(word: string): boolean {
  return validStatusName(word) && [...word].length <= 12 && /\p{L}/u.test(word) &&
    !/[：:，,；;。/]/u.test(word) && !PRIORITIES.includes(word.toUpperCase());
}

/** `--status-class NAME=open|closed` pairs in command-line order; names match words in any letter case (first-run spec §1, spec 3 §3). */
export type StatusClasses = ReadonlyArray<readonly [string, StatusClass]>;


/**
 * The way to the other class of a guessed word (first-run spec 2 §4, spec 3
 * §1): before the write, --status-class; after it, the 状态口径 row, then
 * `check`, whose E112 for each misplaced row names the command that moves it.
 */
export function reclassHint(file: string, { name, to }: NonNullable<Decision["reclass"]>, dryRun: boolean): string {
  const meaning = to === "closed" ? "关闭" : "开放";
  if (dryRun) return `；若它表示${meaning}，预览时加 --status-class ${hintWord(`${name}=${to}`)}`;
  return `；若它表示${meaning}：把「## 状态口径」里「${name}」的分类改成 ${to}，再运行 issuemd check ${ledgerArgument(file)}，每条 E112 给出移动它的命令`;
}

/** Add `value` to the list kept under `key`. */
function append<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** An issue's status after the conversion: its word (undefined = the default), its table, and what the report must say. */
type ResolvedStatus = { status?: string; closed: boolean; deciding?: Row; message?: string };

/**
 * Every issue's status, from one row each (first-run spec 2 §2–3). The
 * deciding row of an issue with a copy in 已关闭 is its first closed copy that
 * reads as a word, else its first other copy that does (cafe: the index has
 * the status, 已关闭 the criteria); of any other issue, its first row that
 * does. Only deciding rows add words, and only words some issue ends up with.
 * A new word's class: --status-class, a starter vocabulary, the common-word
 * list, else closed iff every issue it decides has a closed copy. An issue
 * with a closed copy stays closed unless that copy itself declares a word
 * known to be open. Every row whose cell does not read neutrally as its
 * issue's final status keeps the cell as `原状态：…`. Returns the extended
 * vocabulary and each issue's status.
 */
function resolveStatuses<S extends StatusDeclaration>(groups: ReadonlyMap<string, Row[]>, statuses: S, classes: StatusClasses,
  decisions: Decision[], changes: string[], words: Vocabulary): { statuses: S; issues: Map<string, ResolvedStatus> } {
  // 1. Read every cell; new words fold to their first spelling (`Doing`/`doing`).
  const spelling = new Map<string, string>();
  for (const group of groups.values()) {
    for (const row of group) {
      if (row.status == null) continue;
      if (row.cell == null) {
        row.reading = { word: row.status, lossy: false }; // a group heading or a verdict column: a vocabulary word
        continue;
      }
      const reading = readCell(row.cell, row.namedStatus, statuses);
      if ("word" in reading && !statuses.classOf.has(reading.word)) {
        const folded = reading.word.toLowerCase();
        if (!spelling.has(folded)) spelling.set(folded, reading.word);
        reading.word = spelling.get(folded)!;
      }
      row.reading = reading;
      row.status = "word" in reading ? reading.word : undefined;
    }
  }
  // --status-class names a candidate in any letter case and applies to the
  // word's first spelling; names that fold together must agree (spec 3 §3).
  const named = new Map<string, readonly [string, StatusClass]>();
  for (const [name, kind] of classes) {
    const folded = name.toLowerCase();
    const earlier = named.get(folded);
    if (earlier && earlier[1] !== kind) {
      throw Object.assign(new Error(`--status-class gives ${[...new Set([earlier[0], name])].map((text) => `「${text}」`).join(" and ")} two classes`), { code: "usage" });
    }
    named.set(folded, [name, kind]);
  }
  const unknown = [...named.values()].filter(([name]) => !spelling.has(name.toLowerCase())).map(([name]) => name);
  const given = new Map([...named].filter(([folded]) => spelling.has(folded)).map(([folded, [, kind]]) => [spelling.get(folded)!, kind]));

  // 2. Deciding rows.
  const word = (row: Row) => row.reading && "word" in row.reading ? row.reading.word : undefined;
  const closedCopy = new Set<string>();
  const deciding = new Map<string, Row | undefined>();
  for (const [id, group] of groups) {
    const closed = group.filter((row) => isClosedSection(row.section));
    if (closed.length > 0) closedCopy.add(id);
    deciding.set(id, closed.find((row) => word(row) != null) ?? group.find((row) => word(row) != null) ?? group.find((row) => row.reading != null));
  }

  // 3. Classes of the new words that decide something.
  const decides = new Map<string, string[]>();
  for (const [id, row] of deciding) {
    const name = row && word(row);
    if (name != null && !statuses.classOf.has(name)) append(decides, name, id);
  }
  type Coined = { kind: StatusClass; source: "given" | "starter" | "common" | "tables" };
  const coined = new Map<string, Coined>();
  for (const [name, ids] of decides) {
    const option = given.get(name);
    const starter = starterWord(name)?.kind;
    const common = commonWordClass(name);
    coined.set(name, option ? { kind: option, source: "given" } : starter ? { kind: starter, source: "starter" }
      : common ? { kind: common, source: "common" } : { kind: ids.every((id) => closedCopy.has(id)) ? "closed" : "open", source: "tables" });
  }
  const classOf = (name: string) => statuses.classOf.get(name) ?? coined.get(name)!.kind;
  const knownClass = (name: string) => statuses.classOf.has(name) || coined.get(name)!.source !== "tables";

  // 4. Final status and table of every issue.
  const issues = new Map<string, ResolvedStatus>();
  const used = new Map<string, string[]>();
  const held = new Map<string, string[]>();
  for (const [id, group] of groups) {
    const row = deciding.get(id);
    const hasClosed = closedCopy.has(id);
    const cell = row && (row.cell ?? row.status);
    const name = row && word(row);
    let resolved: ResolvedStatus;
    if (!row) {
      resolved = { closed: hasClosed };
    } else if (name == null) {
      const reason = (row.reading as { fallback: string }).fallback;
      resolved = { closed: hasClosed, deciding: row, message: `状态格「${cell}」${reason}；按 ${hasClosed ? statuses.defaults.unclassified : statuses.defaults.open} 处理，` +
        `原格以「原状态：」写进${hasClosed ? "判据" : "正文的 **原表格列**"}，需人工确认` };
    } else if (!hasClosed || classOf(name) === "closed") {
      resolved = { status: name, closed: classOf(name) === "closed", deciding: row,
        ...(row.reading as { lossy: boolean }).lossy ? { message: `状态格「${cell}」去掉格式后按「${name}」处理，需人工确认` } : {} };
    } else if (isClosedSection(row.section) && knownClass(name)) {
      resolved = { status: name, closed: false, deciding: row, message: `状态格「${cell}」在已关闭表里，而「${name}」是开放状态：已移回索引，需人工确认` };
    } else {
      append(held, name, id);
      resolved = { closed: true, deciding: row, message: `状态格「${cell}」所在 issue 在已关闭表里有一份，而「${name}」是开放状态；` +
        `按 ${statuses.defaults.unclassified} 处理，原格以「原状态：」写进判据，需人工确认` };
    }
    if (resolved.status != null && coined.has(resolved.status)) append(used, resolved.status, id);
    // 5. The cell of every row that does not read neutrally as the final status is kept.
    for (const copy of group) {
      if (copy.reading == null) continue;
      const neutral = "word" in copy.reading && !copy.reading.lossy && copy.reading.word === resolved.status;
      if (!neutral) copy.statusNote = plainLabel(words, words.originalStatus, `${copy.cell ?? copy.status}`);
    }
    issues.set(id, resolved);
  }

  // An unknown name is a usage error, told against the words this conversion
  // adds and the other new words it reads (any of which a class may name).
  if (unknown.length > 0) throw unaddedClasses(unknown, [...used.keys()], [...spelling.values()].filter((name) => !used.has(name)));
  for (const name of given.keys()) {
    if (!used.has(name)) changes.push(`「${name}」没有成为任何 issue 的状态，--status-class 未生效`);
  }
  const entries: StatusEntry[] = [];
  for (const name of used.keys()) {
    const { kind, source } = coined.get(name)!;
    const kept = held.get(name) ?? [];
    const reason = source === "given" ? "按 --status-class"
      : source === "starter" ? "它是起始词表里的词"
      : source === "common" ? `常见的${kind === "closed" ? "关闭" : "开放"}词`
      : kind === "closed" ? "用到它的 issue 都在已关闭表里"
      : kept.length > 0 ? `用到它的 issue 不全在已关闭表里；在已关闭表里有一份的 ${kept.map((id) => `#${id}`).join("、")} 保持关闭`
      : "用到它的 issue 都不在已关闭表里";
    entries.push({ name, kind });
    decisions.push({
      kind: "added-status",
      line: 0,
      anchor: statusRowLine({ name, kind }),
      message: `状态「${name}」不在词表里：已加入「状态口径」，分类 ${kind}（${reason}）`,
      ...(source === "common" || source === "tables" ? { reclass: { name, to: kind === "open" ? "closed" as const : "open" as const } } : {}),
    });
  }
  return { statuses: withAddedStatuses(statuses, entries), issues };
}

/** `--status-class` named a word this conversion does not add: a usage error (exit 2), so a typo never passes. */
function unaddedClasses(unknown: readonly string[], adds: readonly string[], others: readonly string[]): Error {
  const list = (words: readonly string[]) => words.map((name) => `「${name}」`).join("、");
  return Object.assign(new Error(
    `--status-class names ${list(unknown)}, which this conversion does not add; ` +
      (adds.length > 0 ? `the words it adds: ${list(adds)}` : "it adds no status words") +
      (others.length > 0 ? ` (other new words it reads: ${list(others)})` : ""),
  ), { code: "usage" });
}

type Body = { idText: string; id: number; title: string; line: number; end: number };

/** The identity of an issue: `2` and `2a` are different issues. */
const fullId = (row: { idText: string }) => row.idText.replace(/\s+/g, "");

function bodyHeadings(sections: Section[]): Body[] {
  const out: Body[] = [];
  for (const section of sections) {
    if (section.level !== 3) continue;
    const match = /^Issue\s+(\d+[a-z]?)\s*:\s*([\s\S]*)$/.exec(section.title);
    if (!match) continue;
    out.push({
      idText: match[1]!,
      id: Number.parseInt(match[1]!, 10),
      title: match[2]!,
      line: section.line_start,
      end: section.line_end,
    });
  }
  return out;
}

/** The starters' generated preamble lines, either language: regenerated, never content. */
const PREAMBLE_LINES = new Set(Object.values(VOCABULARIES).flatMap((v) => v.preamble));

/** Either canonical criteria label opening a line (round 10). */
const CRITERIA_LABEL = new RegExp(`^\\*\\*(?:${bothSpellings((v) => v.criteria)})\\*\\*\\s*[:：]?\\s*`, "u");

/** The `**验收判据**` / `**Acceptance criteria**` paragraph of a body slice, whitespace-folded. */
function criteriaOf(bodyLines: string[]): string | undefined {
  const start = bodyLines.findIndex((line) => CRITERIA_LABEL.test(line));
  if (start < 0) return undefined;
  const parts = [bodyLines[start]!.replace(CRITERIA_LABEL, "")];
  for (const line of bodyLines.slice(start + 1)) {
    if (line.trim() === "" || /^\*\*/.test(line)) break;
    parts.push(line.trim());
  }
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  return text || undefined;
}

/** A `**状态**：…` line belongs in the table, never in a body (E107). */
function dropStatusLabels(
  content: string[],
  decisions: Decision[],
  id: string,
  line: number,
  words: Vocabulary,
): string[] {
  const fenced = fencedLines(content);
  let dropped = 0;
  const kept = content.filter((text, index) => {
    if (!fenced[index] && statusLabelPattern(words).test(text.trimStart()) && /^\s*\*\*[^*]+\*\*\s*[:：]/.test(text)) {
      dropped++;
      return false;
    }
    return true;
  });
  if (dropped > 0) {
    decisions.push({
      kind: "status-in-body",
      id,
      line,
      message: `正文里的 **状态** 标签已删除（状态只存在于表格）`,
    });
  }
  return kept;
}

/**
 * Preserved text lands in 附录. `### Issue N:` there would be E123, and an
 * extra H1 breaks the single-H1 rule (E112); escape the former and demote the
 * latter so the text renders literally without losing its wording.
 */
function neutralizePreserved(content: string[]): string[] {
  const fenced = fencedLines(content);
  return content.map((line, index) => {
    if (fenced[index]) return line;
    return line
      .replace(/^(#{1,6})([ \t]+Issue\b)/, "\\$1$2")
      .replace(/^#([ \t])/, "##$1");
  });
}

/** `#### 现象` inside a body becomes `**现象**`; H3 is the issue heading. */
function demoteHeadings(lines: string[], protectedArchiveLines: ReadonlySet<number> = new Set()): { lines: string[]; count: number } {
  let count = 0;
  const fenced = fencedLines(lines, true);
  // Only body blocks have their H4s demoted: from an `Issue` heading (H1–H3;
  // old cafe ledgers use `## Issue N:` with `### 期望` subsections) to the next
  // heading at its level or above. A foreign section's H4 stays verbatim.
  let issueLevel = 0;
  const out = lines.map((line, index) => {
    if (protectedArchiveLines.has(index)) {
      issueLevel = 0;
      return line;
    }
    if (fenced[index]) return line;
    const outer = /^ {0,3}(#{1,3})[ \t]+([\s\S]*)$/.exec(line);
    if (outer) {
      const level = outer[1]!.length;
      if (/^Issue\s/.test(outer[2]!)) issueLevel = level;
      else if (level <= issueLevel) issueLevel = 0;
    }
    if (issueLevel === 0) return line;
    // Closing `#`s are stripped only when whitespace separates them from the
    // text, as in CommonMark — `#### Use C#` keeps its `#`.
    const match = /^ {0,3}(#{4,6})[ \t]+([\s\S]+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (!match) return line;
    count++;
    return `**${match[2]}**`;
  });
  return { lines: out, count };
}

/**
 * Add the missing separator row to each header-less block, once per block.
 * `origin[i]` is the 1-indexed input line output line `i` came from; an
 * inserted separator borrows the line of the row above it.
 */
function fixSeparators(lines: string[], protectedArchiveLines: ReadonlySet<number> = new Set()): { lines: string[]; count: number; origin: number[]; synthetic: Set<number> } {
  const out: string[] = [];
  const origin: number[] = [];
  const synthetic = new Set<number>();
  const fenced = fencedLines(lines, true);
  let count = 0;
  let index = 0;
  while (index < lines.length) {
    if (fenced[index] || protectedArchiveLines.has(index) || !/^ {0,3}\|/.test(lines[index]!)) {
      out.push(lines[index]!);
      origin.push(index + 1);
      index++;
      continue;
    }
    const start = index;
    while (index < lines.length && !fenced[index] && !protectedArchiveLines.has(index) && /^ {0,3}\|/.test(lines[index]!)) index++;
    const blockLines = lines.slice(start, index);
    const cells = blockLines.map((text) => splitCells(text));
    // A block whose second row is a separator is already well-formed.
    if (cells[1] && isSeparator(cells[1])) {
      for (const line of blockLines) out.push(line);
      blockLines.forEach((_, at) => origin.push(start + at + 1));
      continue;
    }
    out.push(blockLines[0]!);
    out.push(`|${"---|".repeat(cells[0]!.length)}`);
    synthetic.add(out.length); // 1-based line of the separator just added
    for (const line of blockLines.slice(1)) out.push(line);
    origin.push(start + 1, start + 1);
    blockLines.slice(1).forEach((_, at) => origin.push(start + at + 2));
    count++;
  }
  return { lines: out, count, origin, synthetic };
}

/** Any heading with a trailing `（N）` count (`countSuffix`; years stay) loses it. */
function stripCounts(lines: string[], protectedArchiveLines: ReadonlySet<number>, legacyGroups: ReadonlySet<number>): {
  lines: string[];
  count: number;
  /** 1-based lines (of the returned array) whose heading text changed. */
  renames: { line: number; before: string; after: string }[];
} {
  let count = 0;
  const renames: { line: number; before: string; after: string }[] = [];
  const fenced = fencedLines(lines, true);
  const out = lines.map((line, index) => {
    if (protectedArchiveLines.has(index) || fenced[index] || !/^ {0,3}#{1,6}[ \t]/.test(line)) return line;
    // check reads the title without ATX closing hashes (`## 旧（3） ##`) and
    // an issue heading's title without its `Issue N:` prefix.
    const [, prefix, title, closing] = /^( {0,3}#{1,6}[ \t]+(?:Issue\s+[^:\s]+\s*:\s*)?)([\s\S]*?)((?:[ \t]+#+)?[ \t]*)$/.exec(line)!;
    // Exact status groups and unowned declaration examples keep their text.
    const heading = matchHeading(line, index + 1);
    if (legacyGroups.has(index + 1) || (heading?.level === 2 && isStatusHeadingExample(heading.title))) return line;
    const stripped = stripCountSuffixes(title!);
    const next = stripped !== title ? prefix + stripped + closing : line;
    if (next !== line) {
      count++;
      renames.push({ line: index + 1, before: line, after: next });
    }
    return next;
  });
  return { lines: out, count, renames };
}


/**
 * Round 10 §3: the language adopt writes. A declaration decides; otherwise
 * English, unless the input reads as Chinese — CJK in an H1/H2 title, a
 * pipe-table header cell or a status cell.
 */
function outputLanguage(source: ReturnType<typeof parseLedger>): Lang {
  if (source.statuses.state === "declared") return ledgerVocabulary(source.lines).lang;
  if (source.sections.some(({ level, title }) => level <= 2 && hasCjk(title))) return "zh";
  const fenced = fencedLines(source.lines);
  const row = (at: number) => (!fenced[at] && source.lines[at]?.trimStart().startsWith("|") ? splitCells(source.lines[at]!) : undefined);
  for (let at = 0; at < source.lines.length; at++) {
    const header = row(at);
    const separator = row(at + 1);
    if (!header || !separator || !isSeparator(separator)) continue;
    if (header.some((cell) => hasCjk(cell))) return "zh";
    const status = mappingFor(header, header.length)?.status;
    for (let next = at + 2; status !== undefined && row(next); next++) if (hasCjk(row(next)![status] ?? "")) return "zh";
  }
  return "en";
}

export function adopt(src: string, sourceLedger = parseLedger(src), options: { statusClasses?: StatusClasses } = {}): AdoptResult {
  const decisions: Decision[] = [];
  const changes: string[] = [];
  const { lines: original, statuses: declared } = sourceLedger;
  if (declared.state === "malformed") {
    throw Object.assign(new Error(malformedStatusMessage(declared)), { code: "lost-content" });
  }
  // Round 10: the output's format words — the declared language, else English
  // unless the input reads as Chinese.
  const words = VOCABULARIES[outputLanguage(sourceLedger)];
  // Extended with the ledger's own words once the rows are read (extendVocabulary).
  let statuses = withStarter(declared, words.lang);

  // A ledger that already passes `check` has nothing mechanical left to do.
  // Re-running the conversion on it used to delete an empty `## 附录` and
  // reject the empty TEMPLATE.md as "not a ledger".
  const precheck = checkParsedLedger(sourceLedger, "");
  // W220 (a status outside the vocabulary) is the one warning adopt itself
  // reports on, so such a ledger still goes through the conversion.
  if (precheck.errors.length === 0 && !precheck.warnings.some(({ code }) => code === "W220")) {
    if (options.statusClasses?.length) throw unaddedClasses(options.statusClasses.map(([name]) => name), [], []);
    // W293: the structure takes the declared language's spelling (round 10).
    const respelled = respellStructure(sourceLedger);
    if (respelled) return { lines: respelled.lines, decisions: [], changes: [respelled.change] };
    // A W225 table is not converted, but it is still there: saying only
    // "nothing to convert" hid the retained table from the reader (#56/#57).
    const cited = precheck.warnings.filter(({ code }) => code === "W225").length;
    return {
      lines: original,
      decisions: [],
      changes: [cited > 0
        ? `结构合法（check 0 error）；另有 ${cited} 张表按 W225 原样保留、不迁移，无需转换`
        : "已是规范台账（check 0 error），无需转换"],
    };
  }

  const malformedSourceArchives = archiveEnvelopeDiagnostics(sourceLedger);
  if (malformedSourceArchives.length > 0) {
    const first = malformedSourceArchives[0]!;
    throw Object.assign(
      new Error(`refusing to convert: existing archive #${first.id ?? "?"} is malformed at source L${first.line}: ${first.message}`),
      { code: "lost-content" },
    );
  }
  const sourceArchiveIndex = archiveInventory(sourceLedger);
  // Only a code fence quotes a heading (heading model, 2026-12-19). A heading
  // that a comment or raw HTML block hides from rendering is structure to
  // issuemd and text to the reader; converting would pick one reading.
  const renderHidden = renderHiddenStructure(original, sourceLedger.sections, sourceArchiveIndex.masks);
  const [hiddenAt, hiddenHeads] = [...renderHidden.raw, ...renderHidden.comment].sort((a, b) => a[0] - b[0])[0] ?? [];
  if (hiddenHeads) {
    const block = renderHidden.raw.has(hiddenAt!) ? "a raw HTML block" : "an HTML comment";
    throw Object.assign(new Error(`refusing to convert: ${block} at source L${hiddenAt! + 1} hides ${namedHeadings(original, hiddenHeads)} from rendering; ` +
      "quote examples in a code fence or close the block before them, then retry"), { code: "lost-content" });
  }
  const tables = issueTableHeadings(sourceLedger, statuses);
  const legacyGroups = new Set(sourceLedger.sections.filter(({ level, parent, title }) =>
    level === 3 && parent?.level === 2 && tables.reads(parent.title) && statuses.classOf.has(title))
    .map(({ line_start }) => line_start));
  const protectedArchiveLines = new Set<number>();
  const statusScope = statuses.section;
  if (statusScope) {
    for (let line = statusScope.line_start; line <= statusScope.line_end; line++) protectedArchiveLines.add(line - 1);
  }
  const archivePayloads: { id: string; lines: string[] }[] = [];
  for (const { section, id } of sourceArchiveIndex.archives) {
    for (let line = section.line_start; line <= section.line_end; line++) protectedArchiveLines.add(line - 1);
    if (sourceLedger.lines[section.line_start] !== KEPT_BODY_VERSION_V3) continue;
    const located = locateArchivePayload(sourceLedger, section, sourceArchiveIndex.masks);
    if (!located.range) continue;
    archivePayloads.push({ id, lines: sourceLedger.lines.slice(located.range.start - 1, located.range.end) });
  }

  // Mechanical rewrites first, so every later coordinate refers to the text
  // that will actually be written.
  const demoted = demoteHeadings(original, protectedArchiveLines);
  if (demoted.count > 0) changes.push(`正文 H4 → **加粗标签**：${demoted.count} 处`);
  const stripped = stripCounts(demoted.lines, protectedArchiveLines, legacyGroups);
  const separated = fixSeparators(stripped.lines, protectedArchiveLines);
  if (separated.count > 0) changes.push(`补表格分隔行：${separated.count} 处`);
  const lines = separated.lines;
  /** 1-based line in `lines` → the line it came from in the source file. */
  const sourceLineOf = (finalLine: number) => separated.origin[finalLine - 1] ?? finalLine;
  const originalTextAt = (finalLine: number) => original[sourceLineOf(finalLine) - 1] ?? lines[finalLine - 1] ?? "";
  // Renamed headings, in output coordinates: `fixSeparators` may have shifted
  // them, so map through `origin` before the report uses them (#72/#73).
  const renamedBySource = new Map(stripped.renames.map((rename) => [rename.line, rename]));
  const renames = new Map<number, { before: string; after: string }>();
  separated.origin.forEach((source, index) => {
    const rename = renamedBySource.get(source);
    if (rename) renames.set(index + 1, rename);
  });
  const headingText = (line: string) =>
    line.replace(/^ {0,3}#{1,6}[ \t]+/, "").replace(/[ \t]+#+[ \t]*$/, "");
  if (stripped.count > 0) {
    // Name the changed headings: a bare count left the reader unable to tell
    // which section the report's "原样移入附录" was talking about (#72).
    // These are source coordinates: the output order (bodies sorted, sections
    // rebuilt) is not known yet, and the decisions carry the output L.
    const named = [...renames].slice(0, 5)
      .map(([line, rename]) => {
        // A body heading names the issue whose count was stripped, so the
        // reader does not have to map a line number back to an id (round 14).
        const issue = /^Issue\s+([^:\s]+)\s*:/.exec(headingText(rename.before));
        return `源 L${sourceLineOf(line)}${issue ? ` #${issue[1]}` : ""}` +
          `「${headingText(rename.before)}」→「${headingText(rename.after)}」`;
      })
      .join("、");
    changes.push(`去掉标题里的（N）计数：${stripped.count} 处` + (named ? `（${named}${renames.size > 5 ? "…" : ""}）` : ""));
  }

  const headings = scan(lines.join("\n"));
  const sections = buildSections(headings, lines.length);
  const ownsStatus = (section: Section) => section.level === 2 && sourceLineOf(section.line_start) === statuses.section?.line_start;
  const knownSection = (section: Section) =>
    KNOWN_SECTION.test(section.title) || KNOWN_SECTION.test(ROLE_NAMES.get(bareName(section.title)) ?? "") || ownsStatus(section);
  const h1 = sections.find((section) => section.level === 1);
  const title = h1?.title ?? (words.lang === "en" ? "Issue Ledger" : "Issue 台账");
  const appendix = sections.find((section) => isCanonical(section, "附录"));
  const bodySection = sections.find((section) => isCanonical(section, "正文"));
  const annotated = sections.filter((section) =>
    section.level === 2 && knownSection(section) && bareName(section.title) !== section.title);
  if (annotated.length > 0) {
    changes.push(`规范小节标题去掉括注：${annotated.map((section) => `${section.title} → ${bareName(section.title)}`).join("，")}`);
  }

  // ---- rows ----------------------------------------------------------
  // A table without a title column is named where one with it would be read:
  // under the keyword headings, and in a first conversion under any heading
  // the header rule reads (issueTableHeadings).
  const titleless: Titleless[] = [];
  const blocks = pipeBlocks(lines, sections, statuses, separated.synthetic, tables.reads,
    { out: titleless, reads: tables.first ? (title) => !NEVER_TABLES.has(canonicalName(title)) : tables.reads });
  /** Where a table sits, for a message: its heading and source line. */
  const tableAt = (line: number, h2 = sections.filter((s) => s.level === 2 && s.line_start < line).at(-1)) =>
    `${headingLabel(h2, line, h1)}（L${sourceLineOf(line)}）`;
  const badIds: BadIdRow[] = [];
  const plainRows: number[] = [];
  const rows = rowsOf(blocks, statuses, badIds, plainRows);
  // Lines that became table rows (plus their block's header/separator) are
  // the only input lines adopt is allowed to rewrite rather than copy.
  const rowLines = new Set(rows.map((row) => row.line));
  const consumedBlocks = blocks.filter((block) =>
    rows.some((row) => row.line >= block.line && row.line < block.line + block.length));
  const consumedBlockLines = new Set<number>();
  const layoutLines = new Set<number>();
  for (const block of consumedBlocks) {
    for (let at = 0; at < block.length; at++) {
      consumedBlockLines.add(block.line + at);
      const cells = block.cells[at]!;
      if (isSeparator(cells) || (at === 0 && block.header)) layoutLines.add(block.line + at);
    }
  }
  // An empty canonical table (header + separator, no rows) is regenerated
  // too; a mixed file — canonical skeleton plus a legacy `## 待处理` table
  // (dogfood #52) — otherwise had both empty headers copied into 附录.
  for (const block of blocks) {
    if (consumedBlocks.includes(block) || !tables.reads(block.section)) continue;
    if (block.cells.every((cells) => isSeparator(cells) || isHeader(cells))) {
      for (let at = 0; at < block.length; at++) layoutLines.add(block.line + at);
    }
  }
  if (rows.length === 0) {
    // Name the tables that have an id column but were not read, and why.
    const seen = pipeBlocks(lines, sections, statuses, separated.synthetic, (title) => !tables.reads(title) && !NEVER_TABLES.has(canonicalName(title)))
      .filter((block) => rowsOf([block], statuses, [], []).length > 0)
      .map((block) => tableAt(block.line));
    const reasons = [
      ...titleless.length > 0 ? [`the issue tables under ${titleless.map(({ line, section }) => tableAt(line, section)).join("、")} have no 摘要 column; add a 摘要 column with each issue's title`] : [],
      ...seen.length > 0 ? [`the tables with issue ids under ${seen.join("、")} are not read as issue tables; ` +
        `${tables.first ? "give the issue table a 状态 column, or " : ""}move the issue rows under ## 索引`] : [],
    ];
    throw Object.assign(
      new Error(
        (reasons.length > 0
          ? `no issue rows to migrate: ${reasons.join("; ")}; file left unchanged. `
          : "no issue rows to migrate (no table with a '#' column and issue ids); file left unchanged. ") +
          "For a notes-only file, start a ledger beside it with issuemd new NEWFILE --title \"…\" --create and keep the notes as prose",
      ),
      { code: "no-rows" },
    );
  }
  // A table that could not be read for want of a title column is named, so its issues are not lost from sight (spec 3 §4, review I1).
  for (const table of titleless) {
    decisions.push({ kind: "titleless-table", line: table.line,
      message: `${headingLabel(table.section, table.line, h1)}的表有编号和状态列、没有摘要列，没有迁移成 issue 行；给它加一列「摘要」写标题后重跑 adopt` });
  }
  const viaHeader = [...new Set(rows.map((row) => tables.byHeader.get(stripCountSuffixes(row.section))).filter((name) => name != null))];
  if (viaHeader.length > 0) changes.push(`按表头识别为 issue 表：${viaHeader.join("、")}`);
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.idText) ?? [];
    group.push(row);
    groups.set(row.idText, group);
  }
  // From here on the vocabulary includes the ledger's own words (first-run spec §1).
  const resolution = resolveStatuses(groups, statuses, options.statusClasses ?? [], decisions, changes, words);
  statuses = resolution.statuses;

  const open: Row[] = [];
  const closed: Row[] = [];
  for (const [idText, group] of groups) {
    // Rows are merged field by field, not row by row: cafe's index keeps the
    // status, its closed table keeps the criteria, and neither copy alone has
    // both. The status comes from one deciding row (resolveStatuses).
    const closedSection = group.find((row) => isClosedSection(row.section));
    const indexCopy = group.find((row) => !isClosedSection(row.section));
    const resolved = resolution.issues.get(idText)!;
    const status = resolved.status;
    const category = resolved.closed ? "closed" : "open";
    const merged: Row = {
      ...group[0]!,
      idText,
      status,
      // The summary follows the table the issue ends up in: a closed issue
      // keeps the closed table's wording, one that stays open the index's.
      summary: ((category === "closed" ? closedSection : indexCopy) ?? group[0]!).summary || group[0]!.summary,
      // Every distinct criterion survives: closed-table copy first (that is
      // where criteria live), then the others.
      criteria: [...new Set([closedSection, ...group].filter((row): row is Row => row != null)
        .map((row) => row.criteria).filter((value) => value !== ""))].join("；"),
      extras: [...new Set(group.map((row) => row.extras).filter((value) => value !== ""))].join("；"),
      statusNote: [...new Set(group.flatMap((row) => row.statusNote ?? []))].join("；") || undefined,
      priority: indexCopy?.priority || (group.find((row) => row.priority !== "")?.priority ?? ""),
    };
    const priorities = [...new Set(group.map((row) => row.priority).filter((value) => value !== ""))];

    if (resolved.message) {
      decisions.push({ kind: "unknown-status", id: idText, line: group[0]!.line, message: resolved.message });
    } else if (status == null) {
      // A row with no status column and no status-named group is the other way
      // to invent a status by accident: say so instead of writing 已修/未决
      // silently.
      // 未分类 is the vocabulary's word for "unknown". 已修 claims a fix
      // nobody made: a ruling like 不是缺陷 must never read as fixed.
      const assumed = category === "closed" ? statuses.defaults.unclassified : statuses.defaults.open;
      decisions.push({
        kind: "unknown-status",
        id: idText,
        line: group[0]!.line,
        message: `这一行没有声明状态；暂按「${assumed}」处理，需人工确认`,
      });
    }
    if (group.length > 1) {
      const declaredStatuses = [...new Set(group.map((row) => row.status).filter((value) => value != null))];
      const where = new Set(group.map((row) => row.section)).size > 1
        ? "在多张表里各有一行"
        : `在同一张表里有 ${group.length} 行`;
      // Only one summary survives; every other wording is named here so the
      // merge never loses text silently. The closed-vs-index pair of a closed
      // issue is reported (with both texts) as closed-title-conflict below.
      const coveredByConflict = (row: Row) =>
        category === "closed" && closedSection != null && !isClosedSection(row.section);
      const dropped = [...new Set(
        group.filter((row) => !coveredByConflict(row) && row.summary !== "" && fold(row.summary) !== fold(merged.summary))
          .map((row) => row.summary),
      )];
      decisions.push({
        kind: "duplicate-row",
        id: idText,
        line: group[1]!.line,
        message:
          `#${idText} ${where}；已按字段合并（${resolved.deciding && isClosedSection(resolved.deciding.section) ? "状态取已关闭表那一行，优先级取索引"
            : resolved.closed && closedSection && status == null ? "在已关闭表里有一份、保持关闭，优先级取索引" : "状态与优先级取索引"}，各处不同的判据都保留，以「；」连接）` +
          (dropped.length > 0
            ? `；摘要取「${merged.summary}」，未采用：${dropped.map((text) => `「${text}」`).join("、")}`
            : "") +
          (declaredStatuses.length > 1
            ? `；两处状态矛盾（${declaredStatuses.join(" / ")}），需人工确认`
            : "") +
          (priorities.length > 1 ? `；优先级不一致（${priorities.join(" / ")}），采用 ${merged.priority}` : ""),
      });
    }
    const overflowing = group.find((row) => row.overflow > 0);
    if (overflowing && category === "closed") {
      decisions.push({
        kind: "extra-columns",
        id: idText,
        line: overflowing.line,
        message: `这一行比表头多 ${overflowing.overflow} 格（多半是没转义的 |）；多出的格已以「；」接在判据后，请人工核对`,
      });
    }
    if (merged.ids.length > 1) {
      decisions.push({
        kind: "multi-id-row",
        id: idText,
        line: merged.line,
        message: `一格多号（${idText}）；已原样保留，需要逐条操作时用 issuemd split FILE ${idText.split(/[,，、\s]+/)[0]} 拆行`,
      });
    }
    if (/[–~-]/.test(idText)) {
      decisions.push({ kind: "id-range", id: idText, line: merged.line, message: `编号区间（${idText}）；已原样保留` });
      // An older ledger may also carry an explicit row for an id inside the
      // range. That is E103 in the canonical format, so name it here rather
      // than letting the final check refuse the whole conversion blind.
      // Only a single numeric range counts, and only bare ids overlap it:
      // `8a` is a different issue from `8`, and `3, 7–20` is not low = 3.
      const idSpans = parseIds(idText);
      const range = idSpans?.length === 1 && idSpans[0]!.start !== idSpans[0]!.end ? idSpans[0]! : undefined;
      for (const [otherId, otherGroup] of range ? groups : []) {
        if (otherId === idText) continue;
        const other = parseId(otherId);
        if (!other || other.suffix !== "") continue;
        if (other.start < range!.start || other.start > range!.end) continue;
        decisions.push({
          kind: "id-range",
          id: otherId,
          line: otherGroup[0]!.line,
          message: `#${otherId} 已被区间 ${idText} 覆盖；规范化后是 E103，需要人工删掉其中一行`,
        });
      }
    }

    if (category === "closed") closed.push({ ...merged, status: status ?? statuses.defaults.unclassified });
    else open.push({ ...merged, status: status ?? statuses.defaults.open });

    // A closed-table summary that differs from the index summary is the
    // "third copy" drift the spec measured at 60/61.
    if (category === "closed" && closedSection) {
      const indexCopy = group.find((row) => !isClosedSection(row.section));
      if (indexCopy && fold(indexCopy.summary) !== fold(closedSection.summary)) {
        decisions.push({
          kind: "closed-title-conflict",
          id: idText,
          line: closedSection.line,
          message: "已关闭表摘要与索引摘要不一致；默认采用已关闭表的摘要",
          table: indexCopy.summary,
          body: closedSection.summary,
        });
      }
    }
  }
  if (rows.length !== groups.size) changes.push(`合并重复表行：${rows.length - groups.size} 行`);

  // ---- bodies --------------------------------------------------------
  // A row that looks like an issue but whose id does not parse stays text
  // (escaped into 附录 with its section). Name it: its ids are not reserved.
  for (const bad of badIds) {
    const raw = lines[bad.line - 1]!;
    decisions.push({
      kind: "id-range",
      line: bad.line,
      anchor: consumedBlockLines.has(bad.line) ? `\\${raw.trimStart()}` : raw,
      message: `首格「${bad.idText}」不是合法的编号或区间；整行按原文移入附录，其中的编号不会被保留，需人工改正后重新 adopt 或手工补行`,
    });
  }
  for (const line of plainRows) {
    if (!consumedBlockLines.has(line)) continue;
    decisions.push({
      kind: "kept-row",
      line,
      anchor: `\\${lines[line - 1]!.trimStart()}`,
      message: `表里「${lines[line - 1]!.trim()}」这一行没有编号，不是 issue 行；按原文移入附录，需人工确认`,
    });
  }
  // An `### Issue N:` already inside 附录 is history (an old archive, a
  // pasted copy), not the issue's body: attaching it would pull it into 正文
  // and, with a 正文 body of the same id, keep whichever came last. It stays
  // in 附录 under a heading that is no longer an issue heading.
  const inAppendix = (line: number) =>
    appendix != null && line > appendix.line_start && line <= appendix.line_end;
  const allBodies = bodyHeadings(sections);
  const bodies = allBodies.filter((body) => !inAppendix(body.line));
  const appendixBodies = allBodies.filter((body) => inAppendix(body.line));
  // Keyed by the full id text (`2` vs `2a`), not the numeric part.
  const bodyById = new Map(bodies.map((body) => [body.idText, body]));
  // Bodies above the first H2 (under the H1, or with no H1 at all) are never
  // header prose: they move to 正文/附录 like any other body, and the header
  // and preamble copies skip them (review of round nine, gaps 1 and 4).
  const firstH2 = sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const topBodyLines = new Set<number>();
  for (const body of bodies) {
    // Only the copy adopt uses moves; another copy of the same id (one in
    // 正文 wins) stays where it was, escaped like the rest of the header.
    if (body.line >= firstH2 || bodyById.get(body.idText) !== body) continue;
    for (let line = body.line; line <= Math.min(body.end, firstH2 - 1); line++) topBodyLines.add(line);
  }
  // Open summaries become body headings, so they lose trailing counts the
  // same way headings do (stripCounts). That must not erase a real drift
  // (#73): strip when both sides carried the same count; make a one-sided
  // strip a visible decision; keep different counts as a title conflict.
  let summaryCounts = 0;
  const isMultiId = (row: Row) => row.ids.length > 1 || /[–~-]/.test(row.idText);
  const headingTitleOf = (line: string) =>
    /^ {0,3}#{1,3}[ \t]+Issue\s+[^:\s]+\s*:\s*([\s\S]*?)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1] ?? "";
  for (const row of open) {
    const body = bodyById.get(fullId(row));
    if (!body || isMultiId(row)) {
      const stripped = stripCountSuffixes(row.summary);
      if (stripped !== row.summary) [row.summary, summaryCounts] = [stripped, summaryCounts + 1];
      continue;
    }
    const rawTitle = unescapeCell(headingTitleOf(originalTextAt(body.line)) || body.title);
    const rawSummary = row.summary;
    if (fold(rawSummary) === fold(rawTitle)) {
      // Identical including the count: both headings lose it, silently.
      const stripped = stripCountSuffixes(rawSummary);
      if (stripped !== rawSummary) [row.summary, summaryCounts] = [stripped, summaryCounts + 1];
      continue;
    }
    const strippedSummary = stripCountSuffixes(rawSummary);
    const strippedTitle = stripCountSuffixes(rawTitle);
    const summaryCount = countSuffix(rawSummary)?.[0];
    const titleCount = countSuffix(rawTitle)?.[0];
    // `（3）` / `(3)` / `（３）` / `（ 3 ）` are the same count; compare values,
    // not just presence (review 13).
    const countKey = (count: string | undefined) => (count ?? "").normalize("NFKC").replace(/\s+/gu, "");
    if (fold(strippedSummary) === fold(strippedTitle) && (summaryCount || titleCount)) {
      if (summaryCount && titleCount) {
        if (countKey(summaryCount) !== countKey(titleCount)) {
          // `甲（3）` vs `甲（4）`: stripping both would hide a real difference.
          decisions.push({
            kind: "open-title-conflict",
            id: row.idText,
            line: body.line,
            message: "表格摘要与正文标题的（N）计数不同；默认按 --prefer=body 采用正文标题",
            table: rawSummary,
            body: rawTitle,
          });
          row.summary = unescapeCell(body.title);
        } else if (strippedSummary !== rawSummary) {
          // Same count written differently (`甲（3）` / `甲(3)`): the heading
          // already lost it in stripCounts; drop it from the summary silently.
          [row.summary, summaryCounts] = [strippedSummary, summaryCounts + 1];
        }
        // A count only on the body heading was already handled by stripCounts
        // and reported there; the summary did not change (review 13).
      } else if (summaryCount) {
        // Only the table summary carried a count: dropping it is mechanical,
        // but the reader must see which summary moved (#73).
        summaryCounts++;
        decisions.push({
          kind: "summary-count-stripped",
          id: row.idText,
          line: row.line,
          message: `表格摘要末尾的（N）计数已去掉，与正文标题一致（${rawSummary} → ${strippedSummary}）；请复核`,
          table: rawSummary,
          body: strippedSummary,
        });
        row.summary = strippedSummary;
      }
    }
    // Otherwise leave the summary untouched; the conflict loop below reports
    // the drift exactly as it does for any other mismatch.
  }
  if (summaryCounts > 0) changes.push(`去掉开放项摘要里的（N）计数：${summaryCounts} 处`);
  for (const row of open) {
    const body = bodyById.get(fullId(row));
    if (!body) {
      // A multi-id row never gets a generated body (there is no single id to
      // hang it on), so claiming a skeleton was added would be a lie.
      if (!isMultiId(row)) {
        decisions.push({
          kind: "missing-body",
          id: row.idText,
          line: row.line,
          message: "索引有行、没有正文块；已补一个只有标签的骨架",
        });
      }
      continue;
    }
    if (isMultiId(row)) continue;
    if (fold(row.summary) !== fold(unescapeCell(body.title))) {
      decisions.push({
        kind: "open-title-conflict",
        id: row.idText,
        line: body.line,
        message: "表格摘要与正文标题不一致；默认按 --prefer=body 采用正文标题",
        table: row.summary,
        body: body.title,
      });
      row.summary = unescapeCell(body.title);
    }
  }
  for (const row of closed) {
    const body = bodyById.get(fullId(row));
    if (!body) continue;
    decisions.push({
      kind: "closed-with-body",
      id: row.idText,
      line: body.line,
      message: "已关闭但仍有正文；判据提升进表，正文移入附录",
    });
    if (!row.criteria) row.criteria = criteriaOf(lines.slice(body.line, body.end)) ?? "";
  }
  // Progress detection reads the *table* summary. By the time this runs the
  // open rows may already carry the body title, which is the clean string and
  // by definition free of progress wording.
  const tableSummary = new Map([...groups].map(([id, group]) => [id, group[0]!.summary]));
  for (const row of [...open, ...closed]) {
    const summary = tableSummary.get(row.idText) ?? row.summary;
    if (PROGRESS.test(summary)) {
      decisions.push({
        kind: "progress-text",
        id: row.idText,
        line: row.line,
        message: "摘要含进展词；建议移进正文（--move-progress）或明确丢弃（--drop-progress）",
      });
    }
  }
  const tableSectionLines = new Set(blocks.map((block) => block.line));
  for (const section of sections) {
    if (section.level !== 3 || /^Issue\s/.test(section.title)) continue;
    if (statusFromHeading(section.title, statuses)) continue;
    // Only group headings that actually introduce table rows are table
    // structure; an H3 in 附录 is free prose.
    const introducesRows = [...tableSectionLines].some(
      (line) => line > section.line_start && line < section.line_end,
    );
    if (!introducesRows) continue;
    const ids = rows
      .filter((row) => row.line > section.line_start && row.line <= section.line_end)
      .map((row) => row.idText);
    decisions.push({
      kind: "unknown-group",
      line: section.line_start,
      message:
        `分组标题「${section.title}」不对应任何状态词；其下 ${ids.length} 行（${ids.join("、")}）` +
        `按行内状态处理；行内也没有的，在开放表里记为「${statuses.defaults.open}」、在已关闭表里记为「${statuses.defaults.unclassified}」，需人工确认`,
    });
  }

  // ---- assemble ------------------------------------------------------
  const sortKey = (row: Row) => parseId(row.idText) ?? { start: row.firstId, end: row.firstId, suffix: "" };
  // Full ids, not the numeric part: `2` must precede `2a` (E105).
  const sortedOpen = [...open].sort((a, b) => compareIds(sortKey(a), sortKey(b)));
  const usedBodyIds = new Set<string>();
  // One body per id, sorted by full id across all rows (E105): an open row
  // `2, 30` needs bodies #2 and #30 (E102), on either side of #10's.
  const bodyEntries: { span: IdSpan; lines: string[] }[] = [];
  const MAX_EXPANDED = 1000;
  for (const row of open) {
    const spans = parseIds(row.idText) ?? [];
    const ids: IdSpan[] = [];
    for (const span of spans) {
      for (let n = span.start; n <= span.end && ids.length <= MAX_EXPANDED; n++) {
        ids.push({ start: n, end: n, suffix: span.start === span.end ? span.suffix : "" });
      }
    }
    if (ids.length === 0 || ids.length > MAX_EXPANDED) {
      decisions.push({
        kind: "id-range",
        id: row.idText,
        line: row.line,
        message: `开放的区间/多号行 ${row.idText} 超过 ${MAX_EXPANDED} 个编号，没有逐号生成正文；请先人工拆分或关闭`,
      });
      continue;
    }
    const multi = isMultiId(row);
    const skeletonIds: string[] = [];
    let leftoverReported = false;
    for (const span of ids) {
      const id = `${span.start}${span.suffix}`;
      const body = bodyById.get(id);
      if (body) usedBodyIds.add(body.idText);
      else if (multi) skeletonIds.push(id);
      if (multi && body && fold(unescapeCell(body.title)) !== fold(row.summary)) {
        decisions.push({
          kind: "open-title-conflict",
          id,
          line: body.line,
          message: `多号行 ${row.idText} 的每条正文标题必须等于行摘要；#${id} 的正文标题已改为行摘要，原标题留在正文开头的 **原正文标题**`,
          table: row.summary,
          body: body.title,
        });
      }
      const out = [`### Issue ${id}: ${row.summary}`, ""];
      // The heading must carry the row summary; the old title stays as text.
      const retitled = multi && body != null && fold(body.title) !== fold(row.summary);
      if (retitled) out.push(labelLine(words, words.originalTitle, body!.title), "");
      // `body.line` is the heading itself; the slice starts one line later.
      const content = body
        ? trimBlank(dropStatusLabels(lines.slice(body.line, body.end), decisions, id, body.line, words))
        : [labelLine(words, words.symptom, ""), "", labelLine(words, words.rootCause, ""), "", labelLine(words, words.expected, ""), "", labelLine(words, words.criteria, row.criteria)];
      // The index has no criteria column. Criteria (or extra columns) an open
      // row carried in the old table go into its body instead of vanishing.
      // Extra columns and the status cell are never 验收判据: a later `close`
      // would promote them, so they sit under their own label (first-run spec §1).
      const criteriaLeft = body && row.criteria !== "" && !content.some((line) => line.includes(row.criteria)) ? row.criteria : "";
      const columnsLeft = [row.extras, row.statusNote ?? ""].filter((value) => value !== "").join("；");
      if (criteriaLeft !== "") content.push("", labelLine(words, words.tableCriteria, criteriaLeft));
      if (columnsLeft !== "") content.push("", labelLine(words, words.leftoverColumns, columnsLeft));
      // The status note is reported by the status decision; this one names table columns.
      if ((criteriaLeft !== "" || row.extras !== "") && !leftoverReported) {
        const labels = [criteriaLeft !== "" ? "**原表格判据**" : "", row.extras !== "" ? "**原表格列**" : ""].filter(Boolean).join("、");
        decisions.push({
          kind: "extra-columns",
          id: row.idText,
          line: row.line,
          message: `开放项的表格里带有判据/附加列；已追加到正文末尾的 ${labels}，请人工合并`,
        });
        leftoverReported = true;
      }
      bodyEntries.push({ span, lines: [...out, ...content, ""] });
    }
    if (skeletonIds.length > 0) {
      decisions.push({
        kind: "missing-body",
        id: row.idText,
        line: row.line,
        message: `多号行里 ${skeletonIds.map((id) => `#${id}`).join("、")} 没有正文块；已各补一个只有标签的骨架`,
      });
    }
  }
  const bodyOut = bodyEntries.sort((a, b) => compareIds(a.span, b.span)).flatMap((entry) => entry.lines);

  const archived = closed.filter((row) => bodyById.has(fullId(row)));
  // A body found outside 正文 and the table sections (under the H1, in a
  // foreign H2) is moved, not copied: the verbatim copies of those places
  // skip its lines, or the issue would exist twice.
  const movedIds = new Set([...bodyEntries.map((entry) => `${entry.span.start}${entry.span.suffix}`), ...archived.map(fullId)]);
  const movedBodyLines = new Set<number>();
  for (const body of bodies) {
    if (bodyById.get(body.idText) !== body || !movedIds.has(body.idText)) continue;
    for (let line = body.line; line <= body.end; line++) movedBodyLines.add(line);
  }
  // Anything adopt does not recognize is kept verbatim in 附录 rather than
  // dropped: the tool may decline to decide, but it must not lose text.
  // A section only counts as "converted" when it actually supplied rows — an
  // H2 called `Open questions` is prose, not a table, despite the word.
  const rowSections = new Set(rows.map((row) => row.section));
  const preservedLines = new Set<number>();
  const foreignOut: string[] = [];
  const keep = (heading: string | undefined, content: string[], line: number, message: string) => {
    const body = neutralizePreserved(content);
    if (heading) foreignOut.push(...neutralizePreserved([heading]), "");
    for (const line of body) foreignOut.push(line);
    foreignOut.push("");
    decisions.push(
      heading
        ? { kind: "foreign-section", line, anchor: heading, message }
        : { kind: "foreign-section", line, anchor: body[0], message },
    );
  };
  // A foreign H1's subtree contains the canonical H2s; copying them would
  // duplicate 正文 or a converted table. Carve those out of the copy.
  const excludedSections = sections.filter(
    (section) => section.level === 2 &&
      (knownSection(section) ||
        (tables.reads(section.title) && rowSections.has(section.title))),
  );
  const excluded = (line: number) =>
    excludedSections.some((section) => line >= section.line_start && line <= section.line_end);
  let preservedSections = 0;
  for (const section of sections) {
    if (section.level !== 1 && section.level !== 2) continue;
    if (section.line_start === h1?.line_start) continue; // the H1 is regenerated
    if (section.level === 2 && knownSection(section)) continue;
    if (section.level === 2 && tables.reads(section.title) && rowSections.has(section.title)) continue;
    const heading = lines[section.line_start - 1]!;
    // An H2 copied under `## 附录` keeps its level (so a table inside it is
    // still seen by W225 and its ids stay reserved); say so rather than
    // silently promoting appendix content to a sibling section.
    const levelNote = section.level === 2 ? "；以原级别 H2 并入附录" : "";
    const renamed: string[] = [];
    for (let line = section.line_start; line <= section.line_end; line++) {
      const rename = renames.get(line);
      if (rename) {
        renamed.push(`源 L${sourceLineOf(line)}「${headingText(rename.before)}」→「${headingText(rename.after)}」`);
      }
    }
    const content: string[] = [];
    for (let line = section.line_start + 1; line <= section.line_end; line++) {
      if (excluded(line) || movedBodyLines.has(line)) continue;
      content.push(lines[line - 1]!);
      preservedLines.add(line);
    }
    const opaqueStatusHeading = section.level === 2 && (section.title === "状态口径" || isStatusHeadingExample(section.title));
    keep(opaqueStatusHeading ? `\\${heading.trimStart()}` : heading, trimBlank(content), section.line_start,
      `未识别的小节「${section.title}」；` +
        (renamed.length ? `标题去掉（N）计数后移入附录（${renamed.join("、")}）` : "原样移入附录") + levelNote);
    preservedSections++;
  }
  // Inside a converted table section only the rows are data. Group notes
  // (`> owner 裁决：…`), narrative H3s (`### 第二十轮 diff 复核`) and tables
  // adopt could not map used to vanish with the rebuilt section; they are
  // copied to 附录 under their own heading instead.
  const sectionProseOut: string[] = [];
  let sectionProseCount = 0;
  const tableSections = sections.filter(
    (section) => section.level === 2 &&
      (isCanonical(section, "索引") || isCanonical(section, "已关闭") ||
        (tables.reads(section.title) && rowSections.has(section.title))),
  );
  // An `### Issue N:` block inside a table section is an issue body, not
  // prose: the body logic already puts it in 正文, an archive or the orphan
  // list. Copying it here as well would keep it twice (dogfood #50).
  const bodyStarts = new Set(bodies.map((body) => body.line));
  for (const section of tableSections) {
    const groups = sections.filter((candidate) =>
      candidate.level === 3 && candidate.line_start > section.line_start && candidate.line_start <= section.line_end);
    const starts = [section.line_start, ...groups.map((group) => group.line_start)];
    starts.forEach((start, at) => {
      const end = at + 1 < starts.length ? starts[at + 1]! - 1 : section.line_end;
      if (at > 0 && bodyStarts.has(start)) return;
      const content: string[] = [];
      for (let line = start + 1; line <= end; line++) {
        if (layoutLines.has(line) || rowLines.has(line)) continue;
        const text = lines[line - 1]!;
        // A non-row line left inside a converted block (a `| — | 无 |`
        // placeholder) can no longer form a table; escape it so it stays text.
        content.push(consumedBlockLines.has(line) ? `\\${text.trimStart()}` : text);
        preservedLines.add(line);
      }
      const kept = trimBlank(content);
      if (kept.length === 0) return;
      const own = at === 0 ? undefined : groups[at - 1]!;
      const heading = own ? lines[own.line_start - 1]! : `### 「${section.title}」小节的说明`;
      sectionProseOut.push(...neutralizePreserved([heading]), "");
      for (const line of neutralizePreserved(kept)) sectionProseOut.push(line);
      sectionProseOut.push("");
      sectionProseCount++;
      decisions.push({
        kind: "section-prose",
        line: start,
        anchor: neutralizePreserved([heading])[0],
        message: `「${section.title}${own ? ` › ${own.title}` : ""}」里表格行以外的内容（${kept.length} 行）；原样移入附录`,
      });
    });
  }
  // Front matter and prose that sits directly under the H1 are not part of
  // any section, so the loop above never sees them.
  const firstTop = sections.find((section) => section.level <= 2);
  const preambleEnd = firstTop ? firstTop.line_start - 1 : lines.length;
  const leadingLimits = new Set(limitsRecords({ lines, sections }).filter(({ line }) => line <= preambleEnd).map(({ line }) => line));
  const preamble = trimBlank(lines.slice(0, preambleEnd).filter((_, at) => !topBodyLines.has(at + 1) && !leadingLimits.has(at + 1) && !consumedBlockLines.has(at + 1)))
    .filter((line) => !PREAMBLE_LINES.has(line.trim()) && !/^>\s*(?:唯一台账|读法：)/.test(line));
  if (preamble.length > 0) {
    // Escaped like every other kept text: a heading left here (a range
    // `### Issue 3–5:`, a second copy of a body) would be E123 in 附录.
    for (const line of neutralizePreserved(preamble)) foreignOut.push(line);
    foreignOut.push("");
    decisions.push({
      kind: "preamble",
      line: 1,
      anchor: neutralizePreserved(preamble)[0],
      message: "标题之前或与标题并列的说明文字；原样移入附录",
    });
  }
  // Prose directly inside 正文 (before/between issue bodies) and H3s that are
  // not `Issue N:` would otherwise vanish with the rebuilt 正文 section.
  if (bodySection) {
    const h3 = sections.filter(
      (section) => section.level === 3 && section.line_start > bodySection.line_start &&
        section.line_start <= bodySection.line_end,
    );
    const claimed = new Set<number>();
    for (const section of h3) {
      for (let line = section.line_start; line <= section.line_end; line++) claimed.add(line);
    }
    const bodyLines = new Set(bodies.map((body) => body.line));
    for (const section of h3) {
      if (bodyLines.has(section.line_start)) continue;
      const heading = lines[section.line_start - 1]!;
      // `### Issue 3–5:` names no single id, so no body can carry it.
      keep(heading, trimBlank(lines.slice(section.line_start, section.line_end)), section.line_start,
        /^Issue\s/.test(section.title)
          ? `正文标题「${section.title}」不是单个编号，无法挂到某条 issue；原样移入附录，需要时用 issuemd body 逐号写入`
          : `正文里的非 Issue 小节「${section.title}」；原样移入附录`);
      for (let line = section.line_start + 1; line <= section.line_end; line++) preservedLines.add(line);
    }
    const prose: string[] = [];
    for (let line = bodySection.line_start + 1; line <= bodySection.line_end; line++) {
      if (!claimed.has(line)) prose.push(lines[line - 1]!);
    }
    const proseContent = trimBlank(prose);
    if (proseContent.some((line) => line.trim() !== "")) {
      keep(undefined, proseContent, bodySection.line_start, "正文里不属于任何 Issue 的段落；原样移入附录");
    }
  }
  const appendixOut: string[] = [];
  if (appendix) {
    const retitled = new Map(appendixBodies.map((body) =>
      [body.line, `### #${body.idText} ${body.title}（附录里原有的正文）`]));
    const existing = trimBlank(lines.slice(appendix.line_start, appendix.line_end)
      .map((text, at) => retitled.get(appendix.line_start + 1 + at) ?? text));
    if (existing.length > 0) {
      for (const line of existing) appendixOut.push(line);
      appendixOut.push("");
    }
    for (const body of appendixBodies) {
      const open = bodyEntries.some((entry) => `${entry.span.start}${entry.span.suffix}` === body.idText);
      decisions.push({
        kind: "orphan-body",
        id: body.idText,
        line: body.line,
        message: `附录里原有的正文块 #${body.idText} 留在附录，标题改为非 Issue 形式` +
          (open ? `；#${body.idText} 是开放项，正文里用的是另一份正文或新补的骨架，需要时用 issuemd body 换成这段` : ""),
      });
    }
  }
  if (archived.length > 0 && endsInFence(appendixOut)) {
    throw Object.assign(
      new Error("refusing to convert: existing 附录 ends inside an unclosed code fence; close the fence before archiving issue bodies"),
      { code: "lost-content" },
    );
  }
  for (const row of archived) {
    const body = bodyById.get(fullId(row))!;
    usedBodyIds.add(body.idText);
    const content = trimBlank(dropStatusLabels(lines.slice(body.line, body.end), decisions, row.idText, body.line, words));
    if (endsInFence(content, true)) {
      throw Object.assign(
        new Error(`refusing to archive issue body #${row.idText}: it ends inside an unclosed code fence at source L${sourceLineOf(body.line)}`),
        { code: "lost-content" },
      );
    }
    const payload = content.length ? content : [words.emptyBody];
    archivePayloads.push({ id: row.idText, lines: payload });
    for (const line of serializeKeptBodyV3(row.idText, row.summary, payload, words)) appendixOut.push(line);
  }
  // A body that lives inside preserved text is already copied with it; do not
  // archive a second copy.
  for (const body of bodies) {
    if (preservedLines.has(body.line)) usedBodyIds.add(body.idText);
  }
  const orphans = bodies.filter((body) => !usedBodyIds.has(body.idText));
  for (const body of orphans) {
    appendixOut.push(`### #${body.idText} ${body.title}（adopt 保留的孤立正文）`, "");
    const content = trimBlank(dropStatusLabels(lines.slice(body.line, body.end), decisions, body.idText, body.line, words));
    for (const line of content.length ? content : [words.emptyBody]) appendixOut.push(line);
    appendixOut.push("");
    decisions.push({
      kind: "orphan-body",
      id: body.idText,
      line: body.line,
      message: `正文块 #${body.idText} 在表格里没有对应行（或多号行无法挂载）；已原样移入附录`,
    });
  }
  // Section prose comes before foreign sections, whose H2 would otherwise
  // adopt these H3s as children. Foreign sections go last: an H2 would end
  // 附录 and swallow the archived bodies, preamble and orphan text after it.
  // Loops, not `push(...x)`: these hold whole regions of the source file, and
  // a spread past ~120k arguments overflows the call stack.
  for (const line of sectionProseOut) appendixOut.push(line);
  for (const line of foreignOut) appendixOut.push(line);
  if (archived.length > 0) changes.push(`已关闭项的正文移入附录：${archived.length} 条`);
  if (preservedSections > 0) changes.push(`未识别的小节原样移入附录：${preservedSections} 处`);
  if (sectionProseCount > 0) changes.push(`表格小节里的说明文字/叙述小节移入附录：${sectionProseCount} 处`);

  // The H1's own prose (scope notes, criteria conventions) stays where it
  // was; the template blurb is only a default for a ledger without one.
  // Up to the first H2: an H3 directly under the H1 is header prose too.
  const afterH1 = h1 ? sections.find((section) => section.line_start > h1.line_start && section.level <= 2) : undefined;
  const headerOwn = h1
    ? trimBlank(lines.slice(h1.line_start, (afterH1?.line_start ?? lines.length + 1) - 1)
      // An issue table read under the H1 (first-run spec 2 §5) became rows.
      .filter((_, at) => !movedBodyLines.has(h1.line_start + 1 + at) && !topBodyLines.has(h1.line_start + 1 + at) && !consumedBlockLines.has(h1.line_start + 1 + at)))
    : [];
  const header = headerOwn.length > 0
    ? neutralizePreserved(headerOwn)
    : [...words.preamble];
  if (headerOwn.length > 0) changes.push(`保留 H1 下的原有说明：${headerOwn.length} 行`);

  // Only the marker block is regenerated; the rest of 怎么用/状态口径
  // (writing conventions, command notes) is kept around it.
  const controlled = (name: string, begin: string, end: string, range?: { begin: number; end: number }) => {
    const statusBlock = name === "状态口径";
    const section = sections.find((candidate) => statusBlock ? ownsStatus(candidate) : isCanonical(candidate, name));
    if (!section) return { before: [] as string[], after: [] as string[], block: undefined };
    const fenced = fencedLines(lines, true);
    const inside = (target: string) => {
      for (let line = section.line_start + 1; line <= section.line_end; line++) {
        if (!fenced[line - 1] && lines[line - 1]!.trim() === target) return line;
      }
      return undefined;
    };
    const from = statusBlock ? range && separated.origin.indexOf(range.begin) + 1 : inside(begin);
    const to = statusBlock ? range && separated.origin.indexOf(range.end) + 1 : inside(end);
    const own = (a: number, b: number) =>
      trimBlank(lines.slice(a - 1, b).filter((text) => text.trim() !== begin && text.trim() !== end));
    const ordered = from != null && to != null && from < to;
    const before = ordered ? own(section.line_start + 1, from - 1) : [];
    const sectionEnd = statusBlock && statuses.section ? separated.origin.lastIndexOf(statuses.section.line_end) + 1 : section.line_end;
    const after = ordered ? own(to + 1, sectionEnd) : own(section.line_start + 1, sectionEnd);
    const kept = before.length + after.length;
    if (before.concat(after).some((text) => text.trim() !== "")) {
      decisions.push({
        kind: "kept-section-text",
        line: section.line_start,
        anchor: `## ${name}`,
        message: `「${name}」里受控块以外的文字（${kept} 行）已原样保留；如已过时请手动删改`,
      });
    }
    return { before, after, block: ordered ? { from: from!, to: to! } : undefined };
  };
  const guide = controlled("怎么用", "<!-- issuemd:guide:begin -->", "<!-- issuemd:guide:end -->");
  const statusText = controlled("状态口径", statuses.defaults.marker, STATUS_END, statuses.state === "declared" ? statuses.range : undefined);
  const around = (part: string[]) => (part.length > 0 ? [...neutralizePreserved(part), ""] : []);
  changes.push("重写「怎么用」与「状态口径」受控块（块外文字保留）");
  if (bodySection) changes.push("正文块改为按编号升序");

  const out = [
    `# ${title}`,
    "",
    ...header,
    "",
    ...around([...leadingLimits].map((line) => lines[line - 1]!)),
    `## ${words.sections.guide}`,
    "",
    ...around(guide.before),
    "<!-- issuemd:guide:begin -->",
    ...guideBlockLines(words),
    "<!-- issuemd:guide:end -->",
    "",
    ...around(guide.after),
    `## ${words.sections.statuses}`,
    "",
    ...around(statusText.before),
    statuses.defaults.marker,
    ...statusBlockLines(statuses.entries, words),
    STATUS_END,
    "",
    ...around(statusText.after),
    `## ${words.sections.index}`,
    "",
    formatRow([...tableColumns(words, "open")]),
    "|---|---|---|---|",
    ...sortedOpen.map((row) => formatRow([row.idText, row.status ?? statuses.defaults.open, row.priority, row.summary])),
    "",
    `## ${words.sections.closed}`,
    "",
    formatRow([...tableColumns(words, "closed")]),
    "|---|---|---|---|---|",
    ...closed.map((row) => formatRow([row.idText, row.status ?? statuses.defaults.unclassified, row.priority, row.summary,
      [row.criteria, row.extras, row.statusNote ?? ""].filter((value) => value !== "").join("；")])),
    "",
    `## ${words.sections.body}`,
    "",
    ...bodyOut,
    // An existing (even empty) 附录 is kept: deleting it is not a mechanical fix.
    ...(appendixOut.length > 0 || appendix ? [`## ${words.sections.appendix}`, "", ...appendixOut] : []),
  ];
  while (out.at(-1) === "") out.pop();

  // ---- conservation guard ---------------------------------------------
  // Every input line adopt did not deliberately consume must still be in the
  // output. This is the check that would have caught each silent loss found
  // in dogfooding (#41, #42, #49): refuse rather than write a smaller file.
  const regenerated = new Set<number>([...rowLines, ...layoutLines]);
  if (h1) regenerated.add(h1.line_start);
  for (const section of sections) {
    const inTable = tableSections.some((table) =>
      section.line_start > table.line_start && section.line_start <= table.line_end);
    if (section.level === 2 && (knownSection(section) || tableSections.includes(section))) {
      regenerated.add(section.line_start);
    }
    if (section.level === 3 && (inTable || /^Issue\s/.test(section.title))) regenerated.add(section.line_start);
  }
  for (const block of [guide.block, statusText.block]) {
    if (!block) continue;
    for (let line = block.from; line <= block.to; line++) regenerated.add(line);
  }
  const outSet = new Set(out);
  const lost: number[] = [];
  lines.forEach((text, index) => {
    if (text.trim() === "" || regenerated.has(index + 1)) return;
    if ((statusLabelPattern(words).test(text.trimStart()) && /^\s*\*\*[^*]+\*\*\s*[:：]/.test(text)) || PREAMBLE_LINES.has(text.trim()) || /^>\s*(?:唯一台账|读法：)/.test(text)) return;
    if (/^ {0,3}<!-- issuemd:guide:(?:begin|end) -->\s*$/.test(text)) return;
    if (outSet.has(text) || outSet.has(neutralizePreserved([text])[0]!) || outSet.has(`\\${text.trimStart()}`)) return;
    lost.push(index + 1);
  });
  if (lost.length > 0) {
    const sample = lost.slice(0, 10)
      .map((line) => {
        // Quote the input as written, not after H4 demotion / count stripping.
        const source = separated.origin[line - 1] ?? line;
        return `  source L${source}: ${(original[source - 1] ?? lines[line - 1]!).trim().slice(0, 80)}`;
      })
      .join("\n");
    throw Object.assign(
      new Error(
        `refusing to convert: ${lost.length} input line(s) would not survive the conversion\n${sample}` +
          (lost.length > 10 ? `\n  … (${lost.length - 10} more)` : ""),
      ),
      { code: "lost-content" },
    );
  }

  // Every issue id the input tables held must be in the output tables too, and
  // the count goes into the report so a reviewer can see the check ran (#46).
  const idKeys = (cells: string[]) => {
    const keys = new Set<string>();
    for (const cell of cells) {
      for (const span of parseIds(cell) ?? []) {
        if (span.end - span.start > 100_000) return undefined;
        for (let n = span.start; n <= span.end; n++) keys.add(`${n}${span.suffix}`);
      }
    }
    return keys;
  };
  const before = idKeys(rows.map((row) => row.idText));
  const outLedger = parseLedger(out.join("\n"));
  const outCells = [...outLedger.rows.open, ...outLedger.rows.closed]
    .map((row) => row.ids.map((span) => span.start === span.end ? `${span.start}${span.suffix}` : `${span.start}–${span.end}`).join(", "));
  const after = idKeys(outCells);
  if (before && after) {
    const missing = [...before].filter((key) => !after.has(key));
    if (missing.length > 0) {
      throw Object.assign(
        new Error(`refusing to convert: ${missing.length} issue id(s) would disappear: ${missing.slice(0, 10).join(", ")}`),
        { code: "lost-content" },
      );
    }
    const keptLines = lines.filter((text, index) => text.trim() !== "" && !regenerated.has(index + 1)).length;
    changes.push(`守恒自检：issue ${before.size} → ${after.size}；表格行以外的 ${keptLines} 行原文都在输出里`);
  }

  // Decision line numbers were collected while scanning the *input*; report
  // them against the output instead, so `adopt --report` points at the file
  // the reader will actually open. Anything no longer locatable keeps 0.
  const located = decisions.map((decision) => {
    const hint = decision.body ?? decision.table ?? "";
    const id = decision.id ?? "";
    const pattern = id === "" ? undefined : new RegExp(`^\\|?\\s*${escapeRegExp(id)}\\s*\\|`);
    // Prefer the id row: a summary hint can match an unrelated row with a
    // similar title. The hint is only a fallback for decisions without an id.
    const byRow = pattern ? out.findIndex((line) => pattern.test(line)) : -1;
    const byAnchor = decision.anchor != null ? out.findIndex((line) => line === decision.anchor) : -1;
    const index = byRow >= 0
      ? byRow
      : byAnchor >= 0
        ? byAnchor
        : hint !== ""
          ? out.findIndex((line) => line.includes(hint))
          : -1;
    // A conflict is best reported where the *body* heading now sits, not on
    // the table row that happens to hold the chosen string.
    // `pattern` was built for `| id |` table rows; a body heading is matched
    // by its own `### Issue <id>:` prefix instead.
    const bodyIndex = decision.kind.startsWith("open-title") && id !== ""
      ? out.findIndex((line) => line.startsWith(`### Issue ${id}:`))
      : decision.kind === "orphan-body" && id !== ""
        ? out.findIndex((line) => line.startsWith(`### #${id} `))
        : -1;
    const line = bodyIndex >= 0 ? bodyIndex : index;
    const sourceLine = decision.line > 0 ? separated.origin[decision.line - 1] ?? decision.line : undefined;
    return line >= 0 ? { ...decision, line: line + 1, sourceLine } : { ...decision, line: 0, sourceLine };
  });
  return { lines: out, decisions: located, changes, archivePayloads };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
import { bodyVisibility, historicalFences, legacyStructuralFences, plainBodyFences, scanFences, htmlTagSpans, inlineCodeRanges, inlineCodeRangesInDocument, inlineCodeSpanEnds, isEscapedMarkdownChar, matchHeading, multilineInlineCodeRanges, scan, scanHeadings, isIndentedCode, paragraphText, rawHtmlBlockEnd, commentCloseAt, commentEnd, scanComments, openerSkip, startsCommentBlock, structuralFences, type Heading } from "./scan.js";
import { noteParseLedger } from "./io.js";
import { buildSections, ledgerLines, lowerBound, type LineSpan, type Section } from "./sections.js";
import { exactKey, frameIssueId, idText, parseExactId, parseId, parseIds, spanCovers, SPLIT_ID_LIMIT, type ExactId, type IdSpan } from "./issue-id.js";
import { DEFAULT_STATUSES, readStatusDeclaration, type StatusClass } from "./statuses.js";
import { noteProjection } from "./ledger-facts.js";
import { LEDGER } from "./cli-text.js";
import { bothSpellings, declareLanguage, LEXICON, sectionRoleOf, type Lang, ledgerVocabulary, spellingsOf, tableColumns, VOCABULARIES, type SectionRole, type Vocabulary } from "./vocabulary.js";
import { splitRecordCell, type RecordPointer } from "./record-pointer.js";
import { archiveMasks, managedMarkerPair, markdownBlockMasks, ownsMetadataLine, visiblePipeLine, type ArchiveMasks, type RawHtmlOpener } from "./markdown-blocks.js";
export { archiveMasks, type RawHtmlOpener } from "./markdown-blocks.js";

export const ARCHIVE_HEADING = new RegExp(String.raw`^ {0,3}###[ \t]+#([1-9]\d*[a-z]?)[ \t]+([\s\S]*?)(?:${bothSpellings((v) => v.keptBodySuffix)})(?:[ \t]+#+)?[ \t]*$`);

const KEPT_BODY_VERSION_V2 = "<!-- issuemd:kept-body:v2 -->";
export const KEPT_BODY_VERSION_V3 = "<!-- issuemd:kept-body:v3 -->";
export const KEPT_BODY_START = "<!-- issuemd:kept-body:start -->";
const KEPT_BODY_LINES_PREFIX = "<!-- issuemd:kept-body:lines:";
export const keptBodyLinesMarker = (count: number) => `${KEPT_BODY_LINES_PREFIX}${count} -->`;
const KEPT_BODY_SEPARATOR = "<!-- issuemd:kept-body:separator -->";
export const KEPT_BODY_END = "<!-- issuemd:kept-body:end -->";
export const HIGH_WATER_MARKER = "<!-- issuemd:high-water:";
/** Marks a 附录 that issuemd created, so the last archive leaving can take it along. */
export const APPENDIX_AUTO = "<!-- issuemd:appendix:auto -->";
/**
 * One archive marker line (round 36 spec §3, round 37 spec §4.0): kind, key
 * and the first 16 hex of the frame's payload sha256. No date: a retry on
 * another day must produce the same ledger bytes (B1). A section key is
 * `s-` + 12 hex; every other kind is keyed by an issue id. Use
 * `parseArchivedMarker`, which also rejects a key that does not fit its kind.
 */
export const ARCHIVED_POINTER = /^<!-- issuemd:archived kind=(body|evidence|section|criteria) key=([1-9]\d*[a-z]?|s-[0-9a-f]{12}) sha256=([0-9a-f]{16}) -->$/;

/**
 * Round 41 B3/E3: the visible line `sync --archive-lost` writes in place of a
 * pointer into a missing archive file. It is not a marker (nothing reads a
 * frame through it); it keeps a close-note key taken, counts as a managed
 * 附录 line (not W284 stray text), lets reopen rebuild a skeleton body, and
 * its hex is tool data, not a pinned commit (W202).
 */
export const LOST_RECORD = new RegExp(String.raw`^> (?:${bothSpellings((v) => v.lostRecordPrefix)})kind=(\S+) key=(\S+) sha256=([0-9a-f]{16})(?:${bothSpellings((v) => v.lostRecordOpen)})`, "u");

/** Parse one lost-record line (round 41 E3). */
function parseLostRecord(line: string): { kind: string; key: string; sha256: string } | undefined {
  const match = LOST_RECORD.exec(line);
  return match ? { kind: match[1]!, key: match[2]!, sha256: match[3]! } : undefined;
}

/** The id a lost record belongs to (body/criteria/evidence: the key; close-note: the id of `ID.N`; section: none). */
export function lostRecordOwner(record: { kind: string; key: string }): string | undefined {
  const owner = frameIssueId(record.kind, record.key);
  return owner && exactKey(owner);
}

/** The lost-record line for one pointer (round 41 E3), exactly as `sync --archive-lost` writes it. */
export function lostRecordLine(kind: string, key: string, sha16: string, archiveName: string, date: string, vocabulary: Vocabulary): string {
  return `> ${vocabulary.lostRecordPrefix}kind=${kind} key=${key} sha256=${sha16}${vocabulary.lostRecordTail(archiveName, date)}`;
}

const CORE = ["index", "closed", "body"] as const satisfies readonly SectionRole[];

export type TableKind = "open" | "closed";
/**
 * Internal flag on a W278 whose pointer/marker leads into a missing archive
 * file; the value is the shared advice. A symbol key, so JSON output never
 * carries it; text `check` folds every flagged W278 into one line (#258).
 */
export const MISSING_ARCHIVE_ADVICE: unique symbol = Symbol("missingArchiveAdvice");

export type GapScope = "ledger-only" | "archive-absent" | "archive-checked" | "archive-incomplete";

export type Diagnostic = {
  [MISSING_ARCHIVE_ADVICE]?: string;
  code: string;
  line: number;
  column?: number;
  cue?: string;
  message: string;
  id?: string;
  /**
   * The command that repairs it (E112: how a misplaced row moves). Printed
   * after the message, carried as `next` in --json, and not part of the
   * diagnostic's identity: the write gate compares messages, and the move
   * may change with the issue's body (first-run spec 3 §1, review B1).
   */
  next?: string;
  /** W290: possible criteria outside the canonical block. */
  candidates?: { line: number; firstItemLine: number; reason: "prose" | "short-label" }[];
  /** W282: every gap in the sources actually inspected. */
  missingIds?: number[];
  gapScope?: GapScope;
  expected?: string;
  actual?: string;
  /** W276 (write receipts only): the criteria items a write removed, and the counts. */
  removed?: string[];
  from?: number;
  to?: number;
  /** W280 (write receipts only): a block a whole-body rewrite removed, emptied or shrank. */
  label?: string;
  occurrence?: number;
  change?: "removed" | "emptied" | "shrunk";
  /** W280: non-empty line counts before/after; W286: the blank-run line count. */
  lines?: number | { before: number; after: number };
  bytes?: { before: number; after: number };
};
export type LedgerRow = {
  line: number;
  ids: IdSpan[];
  status: string;
  priority: string;
  summary: string;
  /** A closed row's criteria cell without its record pointer (#385). */
  criteria: string;
  /** A closed row's record pointer: the frame holding its archived pointer block. */
  record?: RecordPointer;
};

/**
 * The id a closed `并入` row merges into (W210): the FIRST `#N` in its
 * criteria cell, suffix kept. Only the status decides: other rows' cells are
 * criteria, whatever they cite. Missing or unreadable → undefined, which W210
 * reports and `expunge` treats as no relationship to protect.
 */
export function mergeTargetOf(row: Pick<LedgerRow, "status" | "criteria">, mergedStatus: string): IdSpan | undefined {
  if (row.status !== mergedStatus) return undefined;
  return parseId(/#(\d+[a-z]?)\b/.exec(row.criteria)?.[1] ?? "");
}

/**
 * A table row in 索引/已关闭 that could not be read (wrong cell count, bad id).
 * It is not in `rows`, but its ids — when the first cell still parses — are
 * real and must not be reused or reported as missing (dogfood #36).
 */
type UnreadableRow = { line: number; table: TableKind | "stray" | "cited"; reason: string; ids?: IdSpan[] };

/**
 * H2 titles whose tables are ledger data in the pre-canonical layouts (cafe
 * `## 状态总览`, orca `## 待处理`). adopt migrates them; check reports them.
 */
export const isTableSection = (title: string) => {
  const role = sectionRoleOf(title);
  return role === "index" || role === "closed" || /索引|总览|待处理|待办|已关闭|closed|open|issues?/i.test(title);
};
/** How adopt reads an issue table's columns; also the one definition of
 * "issue table" that E124 uses, so check flags exactly what adopt migrates. */
export type Mapping = {
  id: number;
  status?: number;
  priority?: number;
  summary: number;
  criteria?: number;
  /** Header cells not mapped to a field; their text is appended to criteria. */
  extra?: { index: number; name: string }[];
  /** True when the mapping is a guess (no 摘要/标题 header): table sections only. */
  guess?: boolean;
};

/** Columns that explain why an issue is closed; criteria when there is no 判据. */
const VERDICT_COLUMNS: readonly string[] = LEXICON.verdictColumns;

/** Header names of the ledger columns, in either vocabulary (round 10). */
export const COLUMN_NAMES = {
  status: [...spellingsOf((v) => v.columns.status)],
  priority: [...spellingsOf((v) => v.columns.priority), ...LEXICON.priorityColumns],
  summary: [...spellingsOf((v) => v.columns.summary), ...LEXICON.summaryColumns],
  criteria: [...spellingsOf((v) => v.columns.criteria)],
} as const;

export function mappingFor(header: string[] | undefined, width: number): Mapping | undefined {
  if (header) {
    const index = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
    const id = index(...ID_COLUMN);
    if (id < 0) return undefined; // a header that names no id column is not an issue table
    const status = index(...COLUMN_NAMES.status);
    const priority = index(...COLUMN_NAMES.priority);
    const named = index(...COLUMN_NAMES.summary);
    let criteria = index(...COLUMN_NAMES.criteria);
    const taken = new Set([id, status, priority, named, criteria].filter((at) => at >= 0));
    if (criteria < 0) criteria = header.findIndex((cell, at) => !taken.has(at) && VERDICT_COLUMNS.includes(cell));
    if (criteria >= 0) taken.add(criteria);
    // Without 摘要/标题 the summary is the first column the header does not
    // name otherwise — but only when the header names something else we know
    // (`| # | 状态 | 说明 |`) or is just `| # | X |`. Reading an unknown wide
    // header by position turned 状态 into the summary; such tables are kept
    // verbatim instead.
    let summary = named;
    if (summary < 0) {
      const knows = status >= 0 || priority >= 0 || criteria >= 0;
      if (!knows && width !== 2) return undefined;
      summary = header.findIndex((_, at) => !taken.has(at));
      if (summary < 0 && criteria >= 0) {
        // `| # | 判据 |`: the only text there is is the summary.
        summary = criteria;
        criteria = -1;
      }
      if (summary < 0) return undefined;
    }
    const used = new Set([id, status, priority, summary, criteria].filter((at) => at >= 0));
    const extra = header.flatMap((name, at) => (used.has(at) ? [] : [{ index: at, name }]));
    return {
      id,
      status: status >= 0 ? status : undefined,
      priority: priority >= 0 ? priority : undefined,
      summary,
      criteria: criteria >= 0 ? criteria : undefined,
      extra: extra.length ? extra : undefined,
      guess: named < 0,
    };
  }
  // Header-less blocks: width decides (`# | 摘要 | 判据` is the orca shape).
  // A guess, trusted only inside a ledger table section; wider blocks are
  // kept verbatim.
  if (width === 2) return { id: 0, summary: 1 };
  if (width === 3) return { id: 0, summary: 1, criteria: 2 };
  if (width === 5) return { id: 0, status: 1, priority: 2, summary: 3, criteria: 4 };
  if (width === 4) return { id: 0, status: 1, priority: 2, summary: 3 };
  return undefined;
}

/** The header names of an id column. */
export const ID_COLUMN = ["#", ...LEXICON.idColumns];

const isSeparatorRow = (cells: string[]) => cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));

/**
 * The trailing `（N）` count of a heading (E121), or null. A four-digit year
 * (19xx/20xx) is not a count: `## 发布（2025）` is a stable title. check
 * (E121), new/rename/reopen (`titleProblem`) and adopt (`stripCounts`) all use
 * this one rule, so adopt never strips what check accepts and vice versa.
 * Full-width digits (`（２）`) count too. `title` is the heading text without
 * its `#` markers (adopt strips ATX closing hashes before asking).
 */
export function countSuffix(title: string): RegExpExecArray | null {
  const match = /[ \t]*[（(]\s*([0-9０-９]+)\s*[）)]\s*$/.exec(title);
  if (!match || /^(?:19|20)\d\d$/.test(match[1]!.normalize("NFKC"))) return null;
  // A title that is nothing but a bracketed number is the title itself.
  return title.slice(0, match.index).trim() ? match : null;
}

/** `title` without any trailing counts (`甲（2）（3）` → `甲`; years stay). */
export function stripCountSuffixes(title: string): string {
  for (let suffix = countSuffix(title); suffix; suffix = countSuffix(title)) title = title.slice(0, suffix.index);
  return title;
}

/** A cell holding a ledger status word, optionally wrapped in emphasis. */
export function isStatusWord(cell: string, statuses: ReadonlyMap<string, StatusClass>): boolean {
  return statuses.has(cell) || statuses.has(cell.replace(/\*\*|__/g, "").trim());
}

/**
 * The header of a pipe block, read the way adopt reads it — the one rule both
 * use (#56/#57):
 * - a first row with no digit at all is a header;
 * - a first row above a real separator is a header (`| 2026 | 开放 | 关闭 |`,
 *   `负责人2`) unless it is plainly an issue row written where the header goes:
 *   its first cell is an id next to text, and its second cell is a status
 *   word, or nothing follows the separator, or some row below is such an id
 *   row too (`| 7 | 甲 | 乙 |` + `|---|` + `| 8 | 丙 | 丁 |`; a stats table
 *   `| 2026 | 开放 | 关闭 |` over `| 12 | 3 | 4 |` stays a header);
 * - no separator, or `synthetic` (adopt inserted it under the first row of a
 *   header-less block): a row with a digit-leading cell is data.
 */
export function tableHeader(rows: string[][], statuses: ReadonlyMap<string, StatusClass>, synthetic = false): string[] | undefined {
  const first = rows[0];
  if (!first || first.length === 0) return undefined;
  if (first.every((cell) => !/\d/.test(cell))) return first;
  // No separator: adopt puts one under the first row (fixSeparators), so read
  // it exactly as adopt will (review 13: `| 负责人2 | … |` over `| 7 | … |`).
  if (!rows[1] || !isSeparatorRow(rows[1]) || synthetic) {
    return first.every((cell) => !/^\d/.test(cell)) ? first : undefined;
  }
  // An id plus some text (not just numbers): `| 7 | 甲 |` yes, `| 12 | 3 | 4 |` no.
  const issueLike = (cells: string[]) =>
    parseIds(cells[0] ?? "") != null && cells.slice(1).some((cell) => cell !== "" && !/^[\d.,%\s-]+$/.test(cell));
  const below = rows.slice(2);
  const second = first[1] ?? "";
  // A newly declared word cannot reinterpret an explicit ID header and drop
  // reservations in the column it names. Retain the built-in row heuristic.
  const statusCell = isStatusWord(second, DEFAULT_STATUSES.classOf) ||
    (!first.some((cell) => ID_COLUMN.includes(cell)) && isStatusWord(second, statuses));
  const issueRow = issueLike(first) && (below.length === 0 || statusCell || below.some(issueLike));
  return issueRow ? undefined : first;
}

/** Data rows of a pipe block: everything but its header and separators. */
function dataRows(rows: string[][], header: string[] | undefined): { cells: string[]; index: number }[] {
  return rows.flatMap((cells, index) =>
    (header && index === 0) || isSeparatorRow(cells) ? [] : [{ cells, index }]);
}


type CommentScan = { hidden: Set<number>; unclosed: Map<number, number>; unclosedOpeners: number[] };

/** Comments may hide example tables within one structural scope. */
function commentSpans(lines: string[], unfenced: Set<number>, boundaries: Map<number, boolean>, fenced: boolean[], inlineCode: ReadonlyMap<number, [number, number][]> | undefined): CommentScan {
  const hidden = new Set<number>();
  const unclosed = new Map<number, number>();
  const unclosedOpeners: number[] = [];
  let opener: number | undefined;
  let inArchive = false;
  let paragraph = false;
  const endScope = (line: number) => {
    paragraph = false;
    if (opener === undefined) return;
    unclosedOpeners.push(opener);
    for (let covered = opener + 1; covered < line; covered++) unclosed.set(covered, opener);
    opener = undefined;
  };

  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    const text = lines[index]!;
    const archiveStart = boundaries.get(line);
    if (archiveStart !== undefined) {
      endScope(line);
      inArchive = archiveStart;
      continue;
    }
    if (fenced[index] || !unfenced.has(line)) { paragraph = false; continue; }
    if (opener === undefined && isIndentedCode(text, paragraph)) continue;
    paragraph = paragraphText(text, paragraph) && !startsCommentBlock(text);
    if (/^ {0,3}\|/.test(text)) continue;
    if (inArchive && text.trim() === KEPT_BODY_END) {
      endScope(line);
      inArchive = false;
      continue;
    }

    let cursor = 0;
    if (opener !== undefined) {
      // A standalone closer can end a multiline comment. Incidental mentions
      // elsewhere on a line cannot change the visibility of earlier tables
      // (a deliberate exception to scanComments' continued close, round 18).
      const close = /^[ \t]*--!?>/.exec(text);
      if (!close) continue;
      for (let covered = opener + 1; covered <= line; covered++) hidden.add(covered);
      opener = undefined;
      cursor = close[0].length;
    }
    if (!text.includes("<!--", cursor)) continue;
    const codeOffset = cursor;
    const code = [
      ...inlineCodeRanges(text.slice(cursor)).map(([from, to]) => [from + codeOffset, to + codeOffset] as [number, number]),
      ...(inlineCode?.get(index) ?? []),
    ].sort((left, right) => left[0] - right[0] || right[1] - left[1]);
    let range = 0;
    const tags = htmlTagSpans(text, true);
    let tag = 0;
    const tagContains = (at: number) => {
      while (tags[tag] && tags[tag]!.end <= at) tag++;
      return tags[tag] !== undefined && tags[tag]!.start < at;
    };
    for (let open = text.indexOf("<!--", cursor); open >= 0; open = text.indexOf("<!--", cursor)) {
      while (range < code.length && code[range]![1] <= open) range++;
      if (range < code.length && code[range]![0] <= open) {
        cursor = code[range]![1];
        continue;
      }
      if (isEscapedMarkdownChar(text, open) || tagContains(open)) {
        cursor = open + 4;
        continue;
      }
      const end = commentEnd(text, open);
      if (end < 0) {
        opener = line;
        break;
      }
      cursor = end;
    }
  }
  endScope(lines.length + 1);
  return { hidden, unclosed, unclosedOpeners };
}

/**
 * Issue rows sitting under an H2 the ledger does not read (dogfood #52). They
 * are invisible to every view, so they become E124 + unreadable rows: their
 * ids are reserved and `show` points at them instead of "no such issue".
 *
 * Only under a ledger-table heading (`isTableSection`) — exactly where adopt
 * migrates rows (`tableHeader` + `mappingFor`, the shared definition). An
 * issue-shaped table under any other heading (`## 复核记录`) is usually
 * narrative citing ids; adopt keeps it as text, so it gets W225 (once per
 * table) instead of an error adopt could never clear (#54). Its ids are still
 * reserved (`cited`): `new` will not hand one out again (#56).
 *
 * Outside ledger headings a table counts when its header names an id column
 * and either a 摘要/标题 column or nothing else (`| # | 说明 |`), or when an id
 * row sits where the header goes. In other tables with an ID and a 状态
 * column, only rows using ledger status words reserve IDs, without W225.
 */
function strayRows(
  blocks: PipeBlock[],
  h2s: Section[],
  errors: Diagnostic[],
  warnings: Diagnostic[],
  unreadable: UnreadableRow[],
  cited: UnreadableRow[],
  lines: string[],
  unfenced: Set<number>,
  boundaries: Map<number, boolean>,
  fenced: boolean[],
  statuses: ReadonlyMap<string, StatusClass>,
  commentHides: ReadonlyMap<number, number[]>,
  visibleStarts?: ReadonlySet<number>,
) {
  const masks = archiveMasks(lines);
  const comments = commentSpans(lines, unfenced, boundaries, fenced, masks.inlineCode);
  let hiddenStrayMax = 0;
  const { sectionTitles: names } = ledgerVocabulary(lines);
  const tablesText = `${names.index}/${names.closed}`;
  const { nestedComments, rawText } = masks;
  for (const line of comments.unclosedOpeners) {
    // Keep L1 reservations from the original scan; only the false unclosed warning goes away.
    if (nestedComments.has(line - 1) || rawText.has(line - 1)) continue;
    const hides = commentHides.get(line - 1);
    const them = hides?.length === 1 ? "it" : "them";
    warnings.push({ code: "W262", line, message: hides
      ? `Unclosed HTML comment hides ${namedHeadings(lines, hides)} from rendering, but ${them === "it" ? "it is" : "they are"} still structure to issuemd. ${sentence(unhideStep(archiveMasks(lines), { kind: "comment", at: line - 1 }, them, false))}`
      : "Unclosed HTML comment; following free-form issue tables remain reserved" });
  }
  for (const block of blocks) {
    const h2 = h2s.filter((section) => section.line_start < block.line).at(-1);
    if (!h2) continue;
    const visible = visibleStarts?.has(block.line) ?? true;
    const freeform = h2.role === "body" || h2.role === "appendix";
    // Canonical issue tables are read elsewhere; guide/status sections are
    // controlled text. 正文/附录 stay free-form, but visible issue-shaped rows
    // still reserve IDs so archiving a body cannot make an ID reusable.
    if (h2.role && !freeform && h2s.find((section) => section.role === h2.role) === h2) continue;
    const header = tableHeader(block.rows, statuses);
    const width = (header ?? block.rows[0]).length;
    if (freeform || !isTableSection(h2.title)) {
      // Pipe lines without a separator render as a paragraph, not a table.
      if (!block.header || (freeform && !block.separator)) continue;
      const statusAt = header ? header.findIndex((cell) => COLUMN_NAMES.status.includes(cell)) : -1;
      const idAt = header ? header.findIndex((cell) => ID_COLUMN.includes(cell)) : 0;
      if (idAt < 0) continue;
      const warn = header
        ? header.length === 2 || header.some((cell) => COLUMN_NAMES.summary.includes(cell))
        : !!mappingFor(undefined, width);
      if (!warn && (!block.separator || statusAt < 0)) continue;
      const commentOpener = comments.unclosed.get(block.line);
      if (!(warn && !freeform) && comments.hidden.has(block.line)) continue;
      const reason = freeform
        ? `cited in a free-form table under '## ${h2.title}'${commentOpener !== undefined ? ` inside an unclosed HTML comment from L${commentOpener}` : ""}`
        : `table under '## ${h2.title}' looks like an issue table but is not tracked (adopt keeps it as text); ` +
          `its ids are reserved, so new will not reuse them; if its rows are issues, move them into ${tablesText} by hand; ` +
          "if not, rename its '#' column";
      let warned = false;
      for (const { cells, index } of dataRows(block.rows, header)) {
        if (!warn && !isStatusWord(cells[statusAt] ?? "", statuses)) continue;
        const ids = parseIds(cells[idAt] ?? "");
        if (!ids) continue;
        const line = block.line + index;
        if (visible && warn && !freeform && !warned) {
          warnings.push({ code: "W225", line, message: reason });
          warned = true;
        }
        const source = `${warn ? (freeform ? "free-form issue table" : "W225") : "ledger status"}` +
          `${freeform && commentOpener !== undefined ? `; unclosed HTML comment from L${commentOpener}` : ""}`;
        cited.push({ line, table: "cited", reason: `cited in a table under '## ${h2.title}' (${source})`, ids });
      }
      continue;
    }
    // Under a ledger-table heading: exactly the tables adopt migrates.
    const mapping = mappingFor(header, width);
    if (!mapping) continue;
    for (const { cells, index } of dataRows(block.rows, header)) {
      const ids = parseIds(cells[mapping.id] ?? "");
      if (!ids) continue;
      const line = block.line + index;
      if (!visible) {
        cited.push({ line, table: "cited", reason: "historically reserved by a hidden issue-shaped table", ids });
        for (const span of ids) hiddenStrayMax = Math.max(hiddenStrayMax, span.end);
        continue;
      }
      // Name the row: E124 is about one issue row, so a JSON consumer can
      // point at `#500` instead of only a line number (round 14).
      const first = ids[0]!;
      const id = first.start === first.end ? idText(first) : `${first.start}–${first.end}`;
      // A second section of a table role is E112's duplicate; its rows are not read either (#426).
      const reason = h2.role
        ? `issue row under the duplicate '## ${h2.title}' (E112) is not read; run 'issuemd adopt ${LEDGER}' to move it`
        : `issue row under '## ${h2.title}' (outside ${tablesText}) is not read; run 'issuemd adopt ${LEDGER}' to move it`;
      errors.push({ code: "E124", line, id, message: reason });
      unreadable.push({ line, table: "stray", reason, ids });
    }
  }
  return hiddenStrayMax;
}

type PipeBlock = { line: number; rows: string[][]; header: boolean; separator: boolean };
export type BodyBlock = { id: IdSpan; title: string; line: number; end: number };
export const ISSUE_HEADING = /^Issue\s+([^:\s]+)\s*:\s*([\s\S]*)$/;

export function closedPhysicalRows(ledger: Pick<ReturnType<typeof parseLedger>, "rows" | "unreadable">): number {
  if (ledger.unreadable.length === 0) return ledger.rows.closed.length;
  const lines = new Set(ledger.rows.closed.map((row) => row.line));
  for (const row of ledger.unreadable) if (row.table === "closed") lines.add(row.line);
  return lines.size;
}

/** The vocabulary whose core sections `src` has, when it is a ledger in either language. */
export function ledgerSpelling(src: string): Vocabulary | undefined {
  const titles = new Set(scan(src).filter((heading) => heading.level === 2).map((heading) => heading.title));
  return Object.values(VOCABULARIES).find(({ sectionTitles }) => CORE.every((role) => titles.has(sectionTitles[role])));
}

/** Decode a pipe row while retaining each decoded UTF-16 unit's source offset. */
function scanPipeCells(line: string, trackOffsets: boolean): { text: string; offsets: number[] }[] {
  const cells: { text: string; offsets: number[] }[] = [];
  let cell = "";
  let offsets: number[] = [];
  let slashes = 0;
  let trailingPipe = false;
  const trimmed = line.trim();
  let source = line.length - line.trimStart().length + 1;
  const flush = () => {
    const leading = cell.length - cell.trimStart().length;
    const text = cell.trim();
    cells.push({ text, offsets: offsets.slice(leading, leading + text.length) });
    cell = "";
    offsets = [];
  };
  for (const char of trimmed.slice(1)) {
    if (char === "|" && slashes % 2 === 0) {
      flush();
      trailingPipe = true;
    } else {
      if (char === "|") { cell = cell.slice(0, -1); offsets.pop(); }
      cell += char;
      for (let unit = 0; trackOffsets && unit < char.length; unit++) offsets.push(source + unit);
      trailingPipe = false;
    }
    slashes = char === "\\" ? slashes + 1 : 0;
    source += char.length;
  }
  if (!trailingPipe) flush();
  return cells;
}

/** Decode cells with source offsets for search. */
export function splitCellsWithOffsets(line: string): { text: string; offsets: number[] }[] {
  return scanPipeCells(line, true);
}

/** Split a pipe row, decoding GFM's escape for literal pipes. */
export function splitCells(line: string): string[] {
  return scanPipeCells(line, false).map(({ text }) => text);
}

function pipeBlocks(lines: string[], accepts: (text: string, index: number) => boolean): PipeBlock[] {
  const blocks: PipeBlock[] = [];
  let rows: string[][] = [];
  let start = 0;
  function finish() {
    if (rows.length === 0) return;
    const second = rows[1];
    const header = second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    blocks.push({ line: start, rows, header, separator: header && second.length === rows[0].length });
    rows = [];
  }
  lines.forEach((text, index) => {
    const line = index + 1;
    if (accepts(text, index)) {
      if (rows.length === 0) start = line;
      rows.push(splitCells(text));
    } else {
      finish();
    }
  });
  finish();
  return blocks;
}

/** E108 text; extra cells are almost always an unescaped `|` inside a cell. */
function cellCountMessage(expected: number, found: number): string {
  const hint = found > expected ? " — likely an unescaped '|' inside a cell; write it as '\\|'" : "";
  return `Expected ${expected} cells, found ${found}${hint}`;
}

function readRows(
  block: PipeBlock,
  kind: TableKind,
  errors: Diagnostic[],
  warnings: Diagnostic[],
  unreadable: UnreadableRow[],
  vocabulary: Vocabulary,
): LedgerRow[] {
  const columns = tableColumns(vocabulary, kind);
  const header = block.rows[0];
  // Either language's header reads (generated structure, review B1); the
  // ledger's own is the one the error names.
  const spelled = (names: readonly string[]) => header.length === names.length && names.every((name, i) => header[i] === name);
  if (block.header && !spelled(columns) && !Object.values(VOCABULARIES).some((other) => spelled(tableColumns(other, kind)))) {
    errors.push({ code: "E112", line: block.line, message: `Expected table columns ${columns.join(" | ")}` });
    return [];
  }
  // With a missing separator, retain every data row. A literal canonical
  // column-name row is recognizable even without a separator.
  const start = block.header ? 2 : columns.length === header.length && columns.every((name, i) => header[i] === name) ? 1 : 0;
  const rows: LedgerRow[] = [];
  for (let i = start; i < block.rows.length; i++) {
    const cells = block.rows[i];
    const line = block.line + i;
    if (cells.length !== columns.length) {
      if (!block.header) errors.push({ code: "E108", line, message: cellCountMessage(columns.length, cells.length) });
      if (cells.length > columns.length) warnings.push({ code: "W205", line, message: "Check for an unescaped pipe in a cell" });
      unreadable.push({
        line, table: kind, reason: cellCountMessage(columns.length, cells.length), ids: parseIds(cells[0] ?? "") ?? undefined,
      });
      continue;
    }
    const ids = parseIds(cells[0]);
    if (!ids) {
      errors.push({ code: "E109", line, message: `Invalid issue IDs: ${cells[0]}` });
      unreadable.push({ line, table: kind, reason: `Invalid issue IDs: ${cells[0]}` });
      continue;
    }
    const [, status, priority, summary, cell = ""] = cells;
    const { visible: criteria, record } = kind === "closed" ? splitRecordCell(cell) : { visible: cell, record: undefined };
    rows.push({ line, ids, status, priority, summary, criteria, ...(record ? { record } : {}) });
  }
  return rows;
}

export function ledgerTableSection(sections: readonly Section[], kind: TableKind): Section | undefined {
  const role = kind === "open" ? "index" : "closed";
  return sections.find((section) => section.role === role);
}

export function lineInSection(section: Section, line: number): boolean {
  return line > section.line_start && line <= section.line_end;
}

export const GUIDE_BEGIN = "<!-- issuemd:guide:begin -->";
export const GUIDE_END = "<!-- issuemd:guide:end -->";

export function guideMarkerPair(lines: string[], guide: Section) {
  return managedMarkerPair(lines, GUIDE_BEGIN, GUIDE_END, guide.line_start, guide.line_end);
}

/** Generated guide rows do not own a literal example enclosed between their markers. */
export function firstProtectedGuideLine(lines: string[], pair: { begin: number; end: number }): number | undefined {
  const masks = archiveMasks(lines);
  for (let index = pair.begin + 1; index < pair.end; index++) {
    const text = lines[index]!;
    if (!text.trim()) continue;
    if (!visiblePipeLine(text, masks, index) || text.includes("<!--")) return index + 1;
  }
  return undefined;
}

function readLedgerTables(
  sections: readonly Section[], blocks: readonly PipeBlock[], errors: Diagnostic[], warnings: Diagnostic[],
  unreadable: UnreadableRow[], validateBlockCount: boolean, vocabulary: Vocabulary,
): Record<TableKind, LedgerRow[]> {
  const rows: Record<TableKind, LedgerRow[]> = { open: [], closed: [] };
  for (const kind of ["open", "closed"] as const) {
    const section = ledgerTableSection(sections, kind);
    if (!section) continue;
    const tables = blocks.filter((block) => lineInSection(section, block.line));
    if (validateBlockCount && tables.length !== 1) {
      errors.push({ code: "E112", line: section.line_start, message: `${section.title} must contain one table` });
    }
    rows[kind] = tables.flatMap((table) => readRows(table, kind, errors, warnings, unreadable, vocabulary));
  }
  return rows;
}

/** A ledger file with nothing but whitespace: `new` starts a ledger in it (first-run spec §3). */
export function isBlankLedger(lines: readonly string[]): boolean {
  return lines.every((line) => line.trim() === "");
}

function legacyCommentBoundaries(lines: string[], sections: readonly Section[]): Map<number, boolean> {
  const boundaries = new Map<number, boolean>();
  for (const section of sections) {
    if (section.level <= 2 || (section.level === 3 && section.parent?.role === "body" && ISSUE_HEADING.test(section.title))) {
      boundaries.set(section.line_start, false);
    } else if (section.level === 3 && section.parent?.role === "appendix" && ARCHIVE_HEADING.test(lines[section.line_start - 1]!)) {
      boundaries.set(section.line_start, true);
    }
  }
  return boundaries;
}

/** Corrected fence ownership may hide an old table, but cannot release its IDs. */
function legacyFenceReservations(
  lines: string[], masks: ArchiveMasks, rows: Record<TableKind, LedgerRow[]>, unreadable: UnreadableRow[],
  cited: UnreadableRow[], statuses: ReadonlyMap<string, StatusClass>, vocabulary: Vocabulary,
): number {
  const plain = plainBodyFences(lines);
  const differs = (view: typeof plain) => masks.fenced !== view.fenced && lines.some((text, at) =>
    masks.fenced[at] !== view.fenced[at] && /^ {0,3}(?:\||##(?:[ \t]|$))/.test(text));
  const stable = historicalFences(lines);
  const round22 = legacyStructuralFences(lines);
  const affected = [...new Set([plain, stable, round22])].filter(differs);
  if (affected.length === 0) return 0;
  const key = ({ line, ids }: { line: number; ids?: IdSpan[] }) => `${line}:${JSON.stringify(ids)}`;
  const seen = new Set([...rows.open, ...rows.closed, ...unreadable, ...cited].map(key));
  let maximum = 0;
  for (const view of affected) {
    const unfenced = new Set<number>();
    const { headings } = scanHeadings(lines, (line) => unfenced.add(line), view);
    const sections = withRoles(buildSections(headings, lines.length));
    const h2s = sections.filter(({ level }) => level === 2);
    const blocks = pipeBlocks(lines, (text, at) => unfenced.has(at + 1) && /^ {0,3}\|/.test(text));
    const oldUnreadable: UnreadableRow[] = [];
    const oldCited: UnreadableRow[] = [];
    const oldRows = readLedgerTables(h2s, blocks, [], [], oldUnreadable, false, vocabulary);
    const strayMax = strayRows(blocks, h2s, [], [], oldUnreadable, oldCited, lines, unfenced,
      legacyCommentBoundaries(lines, sections), view.fenced, statuses, new Map());
    maximum = Math.max(maximum, strayMax, maxIssueId(oldRows, oldUnreadable));
    for (const row of [...oldRows.open, ...oldRows.closed, ...oldUnreadable, ...oldCited]) {
      if (!row.ids?.length || seen.has(key(row))) continue;
      seen.add(key(row));
      cited.push({ line: row.line, ids: row.ids, table: "cited", reason: "historically reserved by a table in the legacy fence view" });
    }
  }
  cited.sort((a, b) => a.line - b.line);
  return maximum;
}

/** Parse the canonical layout into source-referenced sections and table rows. */
export function parseLedger(src: string, citedStatuses?: ReadonlyMap<string, StatusClass>, language?: Lang) {
  noteParseLedger();
  const finalNewline = src.endsWith("\n");
  const lines = ledgerLines(src);
  if (language) declareLanguage(lines, language);
  const unfenced = new Set<number>();
  const sections = ledgerSections(lines, finalNewline, unfenced);
  const h2s = sections.filter((section) => section.level === 2);
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const unreadable: UnreadableRow[] = [];
  /** IDs cited by external tables and reserved for allocation. */
  const cited: UnreadableRow[] = [];
  const vocabulary = ledgerVocabulary(lines);
  const missing = CORE.filter((role) => !h2s.some((section) => section.role === role)).map((role) => vocabulary.sectionTitles[role]);
  const hasStatusSection = h2s.some(({ role }) => role === "statuses");
  const masks = missing.length === 0 || hasStatusSection ? archiveMasks(lines) : undefined;
  // Split once for ordinary ledgers. Hidden table-shaped rows have a separate
  // legacy reservation read, never normal table or repair authority.
  const legacyBlocks = masks ? pipeBlocks(lines, (text, index) => unfenced.has(index + 1) && /^ {0,3}\|/.test(text)) : [];
  const hasMaskedRows = masks && legacyBlocks.some(({ line, rows }) => rows.some((_, offset) => !visiblePipeLine(lines[line - 1 + offset]!, masks, line - 1 + offset)));
  const blocks = hasMaskedRows ? pipeBlocks(lines, (text, index) => visiblePipeLine(text, masks!, index)) : legacyBlocks;
  const hidden = (line: number) => masks !== undefined && contentHidden(masks, line - 1);
  // Headings are structure unless fenced (heading model D1); `hidden` is for the declaration's content lines.
  const visibleTop = hasStatusSection ? sections.filter(({ level }) => level <= 2) : [];
  const structuralStatuses = visibleTop.flatMap((section, index) => section.role === "statuses"
    ? [{ ...section, line_end: (visibleTop[index + 1]?.line_start ?? lines.length + 1) - 1 }]
    : []);
  const visibleStatuses = structuralStatuses.filter(({ line_start }) => !hidden(line_start));
  const statusSections = visibleStatuses.length ? visibleStatuses : structuralStatuses;
  const statuses = readStatusDeclaration(lines, statusSections, blocks, (line) => !!masks && ownsMetadataLine(masks, line - 1), hidden);
  if (missing.length > 0) {
    // The next step (first-run spec §2): `new` starts an empty file, adopt converts anything else.
    errors.push({ code: "E120", line: 1, message: isBlankLedger(lines)
      ? `the file is empty; issuemd new ${LEDGER} --title "…" lays out a new ledger in it`
      : `Canonical ledger sections missing: ${missing.join(", ")}; to convert an existing Markdown ledger, preview issuemd adopt ${LEDGER} --dry-run` });
    return { lines, finalNewline, unfenced, sections, rows: { open: [] as LedgerRow[], closed: [] as LedgerRow[] }, statuses, unreadable, cited, blocks: [] as PipeBlock[], errors, warnings };
  }

  const roots = sections.filter((section) => section.level === 1);
  if (roots.length !== 1 || roots[0].title === "" || h2s.some((section) => section.parent !== roots[0])) {
    errors.push({ code: "E112", line: roots[1]?.line_start ?? 1, message: "Expected a single H1 above the ledger sections" });
  }
  const guide = h2s.find((section) => section.role === "guide");
  if (guide && !guideMarkerPair(lines, guide)) {
    errors.push({ code: "E112", line: guide.line_start, message: `${guide.title} must contain one ordered guide marker pair` });
  }

  const required: SectionRole[] = ["guide", "statuses", ...CORE];
  let previous: Section | undefined;
  for (const role of required) {
    const title = vocabulary.sectionTitles[role];
    const matches = role === "statuses" ? statusSections : h2s.filter((section) => section.role === role);
    if (matches.length === 0) errors.push({ code: "E112", line: 1, message: `Missing section: ${title}` });
    const first = matches[0];
    // Round 11 (review I2): name the heading as written; a differently
    // spelled duplicate also names the first heading of its role.
    // One step for the group (round 13 §2.2); masks are cached per lines, so
    // computing them here costs nothing once a duplicate exists.
    const groupMasks = role !== "statuses" && matches.length > 1 ? archiveMasks(lines) : undefined;
    const next = groupMasks && duplicateSectionsNext(groupMasks, renderHiddenStructure(lines, sections, groupMasks), matches);
    for (const other of matches.slice(1)) {
      const same = other.title === first!.title ? "" : ` (same role as ${first!.title} at L${first!.line_start})`;
      errors.push({ code: "E112", line: other.line_start, message: `Duplicate section: ${other.title}${same}`, ...(next ? { next } : {}) });
    }
    if (first) {
      if (previous && previous.line_start > first.line_start) {
        errors.push({ code: "E112", line: first.line_start, message: `${first.title} must follow ${previous.title}` });
      }
      previous = first;
    }
  }

  const tableSections = h2s.filter((section) => section.role === "index" || section.role === "closed");
  const inTableSection = (line: number) => tableSections.some((section) => lineInSection(section, line));
  for (const block of blocks) {
    // A lone `|`-line outside the two tables is a prose paragraph in GFM, not
    // a table: `| 符号表示绝对值` starts a sentence. Inside 索引/已关闭 the
    // separator is mandatory even for a single row, so keep the error there.
    const loneProse = block.rows.length === 1 && !inTableSection(block.line);
    if (!block.separator && !loneProse) {
      errors.push({ code: "E122", line: block.line, message: "Pipe block lacks a matching separator row" });
    }
    if (block.header) {
      const width = block.rows[0].length;
      block.rows.slice(1).forEach((cells, index) => {
        const line = block.line + index + 1;
        if (cells.length !== width) {
          errors.push({ code: "E108", line, message: cellCountMessage(width, cells.length) });
        }
      });
    }
  }
  const rows = readLedgerTables(h2s, blocks, errors, warnings, unreadable, true, vocabulary);
  let legacyTableMax = 0;
  if (hasMaskedRows) {
    // Keep prior canonical IDs as reservations, never as rows or edit targets.
    // Approval of a syntax change is not approval to reuse a historical ID.
    const retiredUnreadable: UnreadableRow[] = [];
    const oldRows = readLedgerTables(h2s, legacyBlocks, [], [], retiredUnreadable, false, vocabulary);
    const realLines = new Set([...rows.open, ...rows.closed, ...unreadable].map(({ line }) => line));
    for (const row of [...oldRows.open, ...oldRows.closed, ...retiredUnreadable]) {
      if (realLines.has(row.line) || !row.ids?.length) continue;
      for (const span of row.ids) legacyTableMax = Math.max(legacyTableMax, span.end);
      cited.push({ line: row.line, table: "cited", reason: "historically reserved by a hidden canonical table", ids: row.ids });
    }
  }
  const commentBoundaries = legacyCommentBoundaries(lines, sections);
  const commentHides = renderHiddenStructure(lines, sections, masks!).comment;
  const citedClasses = citedStatuses ?? statuses.classOf;
  const hiddenStrayMax = strayRows(legacyBlocks, h2s, errors, warnings, unreadable, cited, lines, unfenced, commentBoundaries, masks!.fenced, citedClasses, commentHides, hasMaskedRows ? new Set(blocks.map(({ line }) => line)) : undefined);
  const legacyFenceMax = legacyFenceReservations(lines, masks!, rows, unreadable, cited, citedClasses, vocabulary);
  return { lines, finalNewline, unfenced, sections, rows, statuses, unreadable, cited, blocks, errors, warnings, legacyTableMax: Math.max(legacyTableMax, hiddenStrayMax, legacyFenceMax) };
}

type HighWaterRecord = { line: number; owned: boolean; value?: number };

function preambleLines({ lines, sections }: { lines: string[]; sections: Section[] }): string[] {
  const firstH2 = sections.find((section) => section.level === 2);
  return firstH2 ? lines.slice(0, firstH2.line_start - 1) : lines;
}

const legacyPreambleEnds = new WeakMap<boolean[], number>();

/** A position can reserve old numbers without belonging to the current preamble. */
function* numberedPreambleLines(ledger: Preamble, prefix: RegExp) {
  const { lines, sections } = ledger;
  const end = (sections.find(({ level }) => level === 2)?.line_start ?? lines.length + 1) - 1;
  const currentFences = structuralFences(lines).fenced;
  const prior = [...new Set([plainBodyFences(lines).fenced, legacyStructuralFences(lines).fenced])]
    .filter((fenced) => fenced !== currentFences).map((fenced) => {
      let oldEnd = legacyPreambleEnds.get(fenced);
      if (oldEnd === undefined) {
        const first = lines.findIndex((line, at) => !fenced[at] && matchHeading(line, at + 1)?.level === 2);
        oldEnd = first === -1 ? lines.length : first;
        legacyPreambleEnds.set(fenced, oldEnd);
      }
      return { fenced, end: oldEnd };
    });
  const bound = Math.max(end, ...prior.map(({ end }) => end));
  for (let index = 0; index < bound; index++) {
    const line = lines[index]!;
    if (!prefix.test(line)) continue;
    const current = index < end && !currentFences[index];
    if (!current && !prior.some(({ end, fenced }) => index < end && !fenced[index])) continue;
    yield { line, at: index + 1, owned: current && ownsMetadataLine(archiveMasks(lines), index) };
  }
}

/** Read the optional allocation high-water mark from the document preamble. */
export function highWaterRecords(ledger: Preamble): HighWaterRecord[] {
  const records: HighWaterRecord[] = [];
  for (const { line, at, owned } of numberedPreambleLines(ledger, /^ {0,3}<!-- issuemd:high-water:/)) {
    const match = /^ {0,3}<!-- issuemd:high-water: ([1-9]\d*) -->[ \t]*$/.exec(line);
    const value = match ? Number(match[1]) : undefined;
    records.push({ line: at, owned, ...(value != null && Number.isSafeInteger(value) ? { value } : {}) });
  }
  return records;
}

/** Most ids one expunged/skipped marker may name; a larger list is treated as malformed. */
export const ID_MARKER_LIMIT = 100_000;

/** Stored bare IDs retain their numeric JSON representation. Suffix IDs use canonical text. */
export type RetirementId = number | string;
export const retirementId = (id: ExactId): RetirementId => id.suffix === "" ? id.base : exactKey(id);
export const retirementBase = (id: RetirementId): number => typeof id === "number" ? id : Number.parseInt(id, 10);

/**
 * Parse an id-marker list such as `3,5-9`: comma-separated positive ids and
 * `a-b` runs (a ≤ b), no spaces. Returns the ids ascending and deduplicated,
 * or undefined when the text is not such a list.
 */
export function parseIdRanges(text: string): number[] | undefined {
  return parseMarkerIds(text, false);
}

export function parseRetirementIds(text: string): RetirementId[] | undefined {
  return parseMarkerIds(text, true);
}

function parseMarkerIds(text: string, allowSuffix: false): number[] | undefined;
function parseMarkerIds(text: string, allowSuffix: boolean): RetirementId[] | undefined;
function parseMarkerIds(text: string, allowSuffix: boolean): RetirementId[] | undefined {
  if (text === "") return undefined;
  const ids = new Set<RetirementId>();
  for (const token of text.split(",")) {
    const match = /^([1-9]\d*)(?:-([1-9]\d*))?$/.exec(token);
    if (!match) {
      const id = allowSuffix && parseExactId(token);
      if (!id || id.suffix === "" || exactKey(id) !== token || ids.size === ID_MARKER_LIMIT) return undefined;
      ids.add(token);
      continue;
    }
    const start = Number(match[1]);
    const end = match[2] == null ? start : Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return undefined;
    if (end - start + 1 + ids.size > ID_MARKER_LIMIT) return undefined;
    for (let id = start; id <= end; id++) ids.add(id);
  }
  return [...ids].sort(allowSuffix ? compareRetirementIds : (a, b) => Number(a) - Number(b));
}

function compareRetirementIds(a: RetirementId, b: RetirementId): number {
  const base = retirementBase(a) - retirementBase(b);
  if (base !== 0 || a === b) return base;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return a < b ? -1 : 1;
}

/** Format ids ascending and deduplicated, consecutive runs as `a-b`: `[9,3,5,6,7,8]` → `3,5-9`. */
export function formatIdRanges(ids: number[]): string {
  return compactSortedIdRanges([...new Set(ids)].sort((a, b) => a - b), Infinity)!;
}

/** A sorted unique sequence needs no sort or copy. Stop after the text budget. */
export function compactSortedIdRanges(sorted: readonly number[], limit: number): string | undefined {
  const parts: string[] = [];
  let size = 0;
  for (let index = 0; index < sorted.length;) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end++;
    const part = end === index ? String(sorted[index]) : `${sorted[index]}-${sorted[end]}`;
    size += part.length + (parts.length ? 1 : 0);
    if (size > limit) return undefined;
    parts.push(part);
    index = end + 1;
  }
  return parts.join(",");
}

/** Serialize a mixed list, coalescing consecutive bare IDs independently of suffixes. */
export function formatRetirementIds(ids: readonly RetirementId[]): string {
  const bare: number[] = [];
  const suffixed = new Set<string>();
  for (const id of ids) {
    if (typeof id === "number") bare.push(id);
    else suffixed.add(id);
  }
  const runs = formatIdRanges(bare);
  if (suffixed.size === 0) return runs;
  const parts = runs === "" ? [] : runs.split(",");
  return parts.concat([...suffixed]).sort(compareRetirementIds).join(",");
}

/** Validate the bounded serialization before a retirement write can publish. */
export function boundedRetirementList(ids: readonly RetirementId[]): string | undefined {
  if (ids.length > ID_MARKER_LIMIT && new Set(ids).size > ID_MARKER_LIMIT) return undefined;
  const text = formatRetirementIds(ids);
  return text === "" || parseRetirementIds(text) !== undefined ? text : undefined;
}

type IdMarkerKind = "expunged" | "skipped";

function hiddenNumberProblem(kind: IdMarkerKind | "high-water") {
  return `A hidden ${kind} marker is malformed and may record historical numbering; verify its source, then fence a confirmed example or restore a verified standalone record`;
}

/** A malformed value, as distinct from a repeated valid high-water mark. */
export function malformedHighWater(records: readonly HighWaterRecord[]): Diagnostic | undefined {
  const bad = records.find(({ value }) => value === undefined);
  if (!bad) return undefined;
  return { code: "W265", line: bad.line, message: bad.owned
    ? "Allocation high-water metadata is malformed or duplicated; repair the preamble marker"
    : hiddenNumberProblem("high-water") };
}

type IdMarkerRecord<T> = { line: number; owned: boolean; ids?: T[] };
type IdMarkerSet<T> = {
  ids: ReadonlySet<T>;
  ownedIds: ReadonlySet<T>;
  hiddenIds: ReadonlySet<T>;
  problems: { line: number; message: string }[];
};
type Preamble = { lines: string[]; sections: Section[] };
type RetirementFacts = IdMarkerSet<RetirementId> & { max: number; suffixedBases: ReadonlySet<number> };
const retirementCache = new WeakMap<readonly string[], RetirementFacts>();
const retirementRecordCache = new WeakMap<readonly string[], IdMarkerRecord<RetirementId>[]>();

/**
 * Read the `<!-- issuemd:expunged: … -->` / `<!-- issuemd:skipped: … -->`
 * markers from the document preamble, by the high-water rule: only before the
 * first H2, never inside a fence.
 */
export function idMarkerRecords(ledger: Preamble, kind: "skipped"): IdMarkerRecord<number>[];
export function idMarkerRecords(ledger: Preamble, kind: IdMarkerKind): IdMarkerRecord<RetirementId>[];
export function idMarkerRecords(ledger: Preamble, kind: IdMarkerKind): IdMarkerRecord<RetirementId>[] {
  const cached = kind === "expunged" ? retirementRecordCache.get(ledger.lines) : undefined;
  if (cached) return cached;
  const prefix = new RegExp(`^ {0,3}<!-- issuemd:${kind}:`);
  const full = new RegExp(`^ {0,3}<!-- issuemd:${kind}: (\\S+) -->[ \\t]*$`);
  const records: IdMarkerRecord<RetirementId>[] = [];
  for (const { line, at, owned } of numberedPreambleLines(ledger, prefix)) {
    const match = full.exec(line);
    const ids = match ? parseMarkerIds(match[1]!, kind === "expunged") : undefined;
    records.push({ line: at, owned, ...(ids ? { ids } : {}) });
  }
  if (kind === "expunged") retirementRecordCache.set(ledger.lines, records);
  return records;
}

function idMarkerSet<T>(records: IdMarkerRecord<T>[], kind: IdMarkerKind): IdMarkerSet<T> {
  const ids = new Set<T>();
  const ownedIds = new Set<T>();
  const hiddenIds = new Set<T>();
  const problems: IdMarkerSet<T>["problems"] = [];
  let firstOwned: number | undefined;
  for (const record of records) {
    for (const id of record.ids ?? []) {
      ids.add(id);
      (record.owned ? ownedIds : hiddenIds).add(id);
    }
    if (!record.ids) {
      problems.push({ line: record.line, message: record.owned
        ? `The ${kind} id marker is malformed; write ascending ids and runs such as '<!-- issuemd:${kind}: 3,5-9 -->'`
        : hiddenNumberProblem(kind) });
    } else if (record.owned && firstOwned !== undefined) {
      problems.push({ line: record.line, message: `The ${kind} id marker is duplicated (first at L${firstOwned}); merge them into one preamble marker` });
    }
    if (record.owned) firstOwned ??= record.line;
  }
  return { ids, ownedIds, hiddenIds, problems };
}

/** Ids removed from the tables by `expunge`: never allocated again (spec §11 B2). */
export function expungedIds(ledger: Preamble): RetirementFacts {
  const existing = retirementCache.get(ledger.lines);
  if (existing) return existing;
  const marker = idMarkerSet(idMarkerRecords(ledger, "expunged"), "expunged");
  let max = 0;
  const suffixedBases = new Set<number>();
  for (const id of marker.ids) {
    const base = retirementBase(id);
    max = Math.max(max, base);
    if (typeof id === "string") suffixedBases.add(base);
  }
  const facts = { ...marker, max, suffixedBases };
  retirementCache.set(ledger.lines, facts);
  return facts;
}

type SkippedFacts = IdMarkerSet<number> & { hiddenLines: ReadonlyMap<number, number> };
const skippedCache = new WeakMap<readonly string[], SkippedFacts>();

/** Ids `new` stepped over; only the standalone marker grants reclaim eligibility. */
export function skippedIds(ledger: Preamble): SkippedFacts {
  const cached = skippedCache.get(ledger.lines);
  if (cached) return cached;
  const records = idMarkerRecords(ledger, "skipped");
  const hiddenLines = new Map<number, number>();
  for (const { owned, ids, line } of records) {
    if (!owned) for (const id of ids ?? []) if (!hiddenLines.has(id)) hiddenLines.set(id, line);
  }
  const facts = { ...idMarkerSet(records, "skipped"), hiddenLines };
  skippedCache.set(ledger.lines, facts);
  return facts;
}

/** The highest id allocation must stay above: table rows, high-water mark and expunged ids. */
export function allocatedMax(ledger: ReturnType<typeof parseLedger>): number {
  const highWater = highWaterRecords(ledger).reduce((top, record) => Math.max(top, record.value ?? 0), 0);
  return Math.max(maxIssueId(ledger.rows, ledger.unreadable), highWater, expungedIds(ledger).max, ledger.legacyTableMax ?? 0);
}

/**
 * Write (or rewrite) the `kind` marker so it names exactly `ids`; an empty
 * list removes it. An existing marker is rewritten in place (duplicates
 * removed); a new one goes on the line after the high-water marker (a skipped
 * marker after an expunged marker that sits there). Without a high-water
 * marker, one is written first at the current maximum id, expunged ids and
 * `ids` included (spec §11 B2). `lines` may differ from `ledger.lines` only
 * after the first H2: preamble line numbers come from `ledger`.
 */
export function setIdMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, kind: "skipped", ids: number[]): string[];
export function setIdMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, kind: "expunged", ids: RetirementId[]): string[];
export function setIdMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, kind: IdMarkerKind, ids: RetirementId[]): string[] {
  const records = idMarkerRecords(ledger, kind).filter(({ owned }) => owned);
  const marker = ids.length ? `<!-- issuemd:${kind}: ${formatRetirementIds(ids)} -->` : undefined;
  const out = [...lines];
  if (records.length > 0) {
    for (const record of records.slice(1).reverse()) out.splice(record.line - 1, 1);
    if (marker) out[records[0]!.line - 1] = marker;
    else out.splice(records[0]!.line - 1, 1);
    return out;
  }
  if (!marker) return out;
  const highWater = highWaterRecords(ledger).find(({ owned }) => owned);
  if (highWater) {
    let after = highWater.line;
    if (kind === "skipped" && idMarkerRecords(ledger, "expunged").find(({ owned }) => owned)?.line === after + 1) after++;
    out.splice(after, 0, marker);
    return out;
  }
  const value = ids.reduce<number>((top, id) => Math.max(top, retirementBase(id)), allocatedMax(ledger));
  out.splice(preambleInsertionLine(lines, ledger) - 1, 0, `${HIGH_WATER_MARKER} ${value} -->`, marker);
  return out;
}

/**
 * Where a preamble marker (high-water, expunged, skipped, limits) goes when
 * the ledger has none: the 1-based line it is inserted before. Before the
 * blank line that precedes the first H2, as always, unless that blank is what
 * closes a raw HTML block (CommonMark types 6/7 end at a blank line): then
 * after it, right before the H2, so the marker never lands inside the block
 * where its reader would not see it (dogfood #399). One rule for every writer.
 */
export function preambleInsertionLine(lines: readonly string[], ledger: ReturnType<typeof parseLedger>): number {
  const firstH2 = preambleEnd(lines, ledger.sections) + 1;
  if (!(firstH2 > 1 && lines[firstH2 - 2]?.trim() === "")) return firstH2;
  const masks = archiveMasks(lines as string[]);
  const beforeBlank = firstH2 - 3;
  return firstH2 > 2 && ((masks.rawHtml[beforeBlank] && !masks.comments[beforeBlank]) || masks.nestedFences.has(beforeBlank))
    ? firstH2 : firstH2 - 1;
}

/**
 * The last line of the preamble: the line before the first H2, or, when a
 * comment or raw HTML block hides that H2 from rendering (it is still the
 * first section: heading model, W262/W292), the line before the block's
 * opener, so nothing written to the preamble lands inside the block.
 */
export function preambleEnd(lines: readonly string[], sections: readonly Section[]): number {
  const firstH2 = sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  if (firstH2 > lines.length) return firstH2 - 1;
  const { rawHtml, rawOpeners, comments, commentOpeners } = archiveMasks(lines as string[]);
  let at = firstH2 - 1;
  if (comments[at] && !commentOpeners.has(at)) {
    while (at > 0 && !commentOpeners.has(at)) at--;
  } else if (rawHtml[at]) {
    while (at > 0 && rawHtml[at - 1] && !rawOpeners.has(at)) at--;
    // A type-2 block whose comment a `--!>` ended opens at that comment.
    while (at > 0 && comments[at] && !commentOpeners.has(at)) at--;
  } else {
    return at;
  }
  return at;
}

/** The block that hides a structural heading: a comment or raw HTML block, by its 0-based opening line. */
export type HidingBlock = { kind: "comment" | "raw"; at: number };
export type RenderHidden = {
  /** Raw HTML opener (0-based) → the 1-indexed headings it hides. */
  raw: Map<number, number[]>;
  /** Comment opener (0-based) → the 1-indexed headings it hides. */
  comment: Map<number, number[]>;
  /** 1-indexed heading → the block that hides it. */
  by: Map<number, HidingBlock>;
};
const renderHiddenCache = new WeakMap<readonly Section[], WeakMap<ArchiveMasks, RenderHidden>>();

/**
 * Structural headings that rendering hides (heading model D3, 2026-12-19),
 * grouped by the 0-based line of the raw HTML block or comment that hides
 * them. Structural: H1/H2, `### Issue N:` under 正文, any H3 under 附录.
 * The one answer to "which headings does rendering hide, and by what":
 * W262/W292, the duplicate-section step, adopt's merge and its refusal all
 * read it (round 13 §2.2). One pass over the masks, cached per sections and
 * masks, so a check computes it once.
 */
export function renderHiddenStructure(lines: readonly string[], sections: readonly Section[], masks: ArchiveMasks): RenderHidden {
  let byMasks = renderHiddenCache.get(sections);
  const cached = byMasks?.get(masks);
  if (cached) return cached;
  const result = computeRenderHidden(lines, sections, masks);
  if (!byMasks) renderHiddenCache.set(sections, byMasks = new WeakMap());
  byMasks.set(masks, result);
  return result;
}

function computeRenderHidden(lines: readonly string[], sections: readonly Section[], masks: ArchiveMasks): RenderHidden {
  const structural = new Set<number>();
  for (const section of sections) {
    const parent = section.parent?.level === 2 ? section.parent.role : undefined;
    if (section.level <= 2 || (section.level === 3 && (parent === "appendix" || (parent === "body" && ISSUE_HEADING.test(section.title))))) {
      structural.add(section.line_start - 1);
    }
  }
  const raw = new Map<number, number[]>();
  const comment = new Map<number, number[]>();
  const by = new Map<number, HidingBlock>();
  if (structural.size === 0 || masks.rawOpeners.size + masks.commentOpeners.size === 0) return { raw, comment, by };
  let rawOpener: number | undefined;
  let commentOpener: number | undefined;
  for (let index = 0; index < lines.length; index++) {
    if (masks.rawOpeners.has(index)) rawOpener = index;
    else if (!masks.rawHtml[index]) rawOpener = undefined;
    if (masks.commentOpeners.has(index)) commentOpener = index;
    else if (!masks.comments[index]) commentOpener = undefined;
    if (!structural.has(index)) continue;
    const add = (kind: HidingBlock["kind"], at: number) => {
      const map = kind === "comment" ? comment : raw;
      (map.get(at) ?? map.set(at, []).get(at)!).push(index + 1);
      by.set(index + 1, { kind, at });
    };
    // A heading under both (a block tag line that also left a comment open):
    // the comment is what keeps it hidden past the blank line.
    if (masks.comments[index] && !masks.commentOpeners.has(index) && commentOpener !== undefined) add("comment", commentOpener);
    else if (masks.rawHtml[index] && rawOpener !== undefined) add("raw", rawOpener);
  }
  return { raw, comment, by };
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A raw HTML block's opening tag as written: `<pre>`, `<!--`-free types as is (`<?`, `<![CDATA[`). */
export const rawHtmlTag = (opener: RawHtmlOpener) => /^<\/?[A-Za-z]/.test(opener.tag) ? `${opener.tag}>` : opener.tag;

/**
 * How to let `target` render (round 13 §2.4), the one wording W262, W292,
 * the duplicate-section step, the appendix write gate and adopt's refusal
 * share: a comment closes before it; a raw HTML block that a blank line ends
 * (`<div>`, a lone tag) needs that blank line, a closing tag does nothing;
 * one with an end tag (`<pre>`) closes before it. `named` says which block;
 * W262/W292 stand on the block's own line and leave it out.
 */
export function unhideStep(masks: ArchiveMasks, block: HidingBlock, target: string, named = true): string {
  const at = `L${block.at + 1}`;
  if (block.kind === "comment") {
    return named ? `close the HTML comment at ${at} with a line starting with --> before ${target}` : `close the comment with a line starting with --> before ${target}`;
  }
  const opener = masks.rawOpeners.get(block.at)!;
  if (opener.endsAtBlank) return named ? `put a blank line before ${target} to end the raw HTML block ${rawHtmlTag(opener)} at ${at}` : `put a blank line before ${target}`;
  return named ? `close the raw HTML block ${rawHtmlTag(opener)} at ${at} before ${target}` : `close the block before ${target}`;
}

/**
 * The next step for a role that is there more than once (round 13 §2.2):
 * adopt merges the headings rendering shows; one a comment or raw HTML block
 * hides is unhidden first (adopt cannot tell what hiding it meant), after
 * which the whole group shows and one adopt merges it. `group` holds the
 * role's structural H2s.
 */
export function duplicateSectionsNext(masks: ArchiveMasks, hidden: RenderHidden, group: readonly { line_start: number }[]): string {
  const blocks = new Map<number, { block: HidingBlock; heads: number[] }>();
  for (const { line_start } of group) {
    const block = hidden.by.get(line_start);
    if (block) (blocks.get(block.at) ?? blocks.set(block.at, { block, heads: [] }).get(block.at)!).heads.push(line_start);
  }
  if (blocks.size === 0) return MERGE_SECTIONS_NEXT;
  // A blank line ends a <div>-style block at the first heading; the rest then show too.
  const steps = [...blocks.values()].map(({ block, heads }) => unhideStep(masks, block,
    block.kind === "raw" && masks.rawOpeners.get(block.at)!.endsAtBlank ? `L${heads[0]}` : heads.map((line) => `L${line}`).join(", ")));
  return `${steps.slice(0, 3).join("; ")}${steps.length > 3 ? `; and ${steps.length - 3} more` : ""}, then ${MERGE_SECTIONS_NEXT}`;
}

const namedHiddenCache = new WeakMap<readonly string[], Set<number>>();
/**
 * The structural headings W262 or W292 name, with how to unhide them (round
 * 14 §2.3): every heading a raw HTML block hides, and those an unclosed
 * comment hides (the comment's W262 is a parse warning, so writers and
 * `check` read the same set). A diagnosis about such a line is theirs.
 */
export function namedHiddenHeadings(ledger: ReturnType<typeof parseLedger>): Set<number> {
  const cached = namedHiddenCache.get(ledger.lines);
  if (cached) return cached;
  // Under E120 neither W262 (parse stops early) nor W292 (check skips the
  // appendix) is reported, so nothing is theirs.
  if (ledger.errors.some(({ code }) => code === "E120")) {
    const none = new Set<number>();
    namedHiddenCache.set(ledger.lines, none);
    return none;
  }
  const { masks } = archiveInventory(ledger);
  const hidden = renderHiddenStructure(ledger.lines, ledger.sections, masks);
  const warned = new Set(ledger.warnings.filter(({ code }) => code === "W262").map(({ line }) => line));
  const named = new Set([...hidden.raw.values()].flat());
  for (const [at, heads] of hidden.comment) if (warned.has(at + 1)) for (const head of heads) named.add(head);
  namedHiddenCache.set(ledger.lines, named);
  return named;
}

/** `L70 "### Issue 3: …", L77 "## 附录"` (at most three, then `and N more`). */
export function namedHeadings(lines: readonly string[], heads: readonly number[]): string {
  const shown = heads.slice(0, 3).map((line) => {
    const text = lines[line - 1]!.trim();
    return `L${line} "${text.length > 60 ? `${text.slice(0, 59)}…` : text}"`;
  });
  return shown.join(", ") + (heads.length > 3 ? ` and ${heads.length - 3} more` : "");
}

// A candidate's grammar is deliberately wider than the exact slot spelling.
// An exposed reserved opener is still a boundary when its own comment is broken.
const retirementComment = String.raw`<!--[ \t]*issuemd:section-retired(?=[: \t]|-->|$)`;
const sectionRetirementOpener = new RegExp(String.raw`^[ \t]*###[ \t]+.*?(${retirementComment})`, "u");
const retirementCommentAtStart = new RegExp(`^${retirementComment}`, "u");
/** A line shaped like a managed retirement slot (`### … <!-- issuemd:section-retired…`), managed or not. */
export const retirementShape = (text: string) => sectionRetirementOpener.test(text);
function hasVisibleRetirementOpener(text: string, code: readonly [number, number][]): boolean {
  let comment = false;
  let range = 0;
  for (const token of text.matchAll(/<!--|-->/gu)) {
    const at = token.index!;
    while (code[range] && code[range]![1] <= at) range++;
    if (code[range] && code[range]![0] <= at || isEscapedMarkdownChar(text, at)) continue;
    if (token[0] === "<!--" && !comment && retirementCommentAtStart.test(text.slice(at))) return true;
    comment = token[0] === "<!--";
  }
  return false;
}
/**
 * Content (markers, payload lines) that a fence, comment or raw HTML block
 * hides. Never used for headings: a heading is structure unless fenced
 * (heading model B), which `ledger.unfenced` holds.
 */
export const contentHidden = (masks: ArchiveMasks, index: number): boolean =>
  !!(masks.fenced[index] || masks.rawHtml[index] || masks.comments[index]);

/**
 * The real APPENDIX_AUTO at 1-indexed `line`: the marker's exact text where
 * rendering shows it. A literal copy that a fence, comment or raw HTML block
 * hides is someone's text (round 13, #432).
 */
export const isAutoMarker = (lines: readonly string[], masks: ArchiveMasks, line: number): boolean =>
  lines[line - 1] === APPENDIX_AUTO && !contentHidden(masks, line - 1);

type LedgerText = { lines: string[]; finalNewline: boolean };
type PhysicalSectionLayout = {
  sections: Section[];
  managedSlots: ReadonlySet<number>;
  envelopes: ReadonlyMap<number, ArchivePayloadRange>;
  uncertain: readonly (LineSpan & { reason: string })[];
  masks: ArchiveMasks;
  inlineCode: ReadonlyMap<number, [number, number][]>;
};
const physicalLayouts = new WeakMap<readonly string[], PhysicalSectionLayout>();
const legacyPhysicalLayouts = new WeakMap<readonly string[], PhysicalSectionLayout>();

function ledgerSections(lines: string[], finalNewline: boolean, unfenced: Set<number>): Section[] {
  // Preserve the legacy parser and its diagnostics for ledgers without managed retirement syntax.
  const { headings } = scanHeadings(lines, (line) => unfenced.add(line));
  if (lines.some(retirementShape)) return physicalSectionLayout({ lines, finalNewline }).sections;
  return withRoles(buildSections(headings, lines.length));
}

/**
 * Name each H2 by the ledger section it is (round 11 §3): the one place a
 * heading's text becomes a role, either spelling in any ledger.
 */
export function withRoles(sections: Section[]): Section[] {
  for (const section of sections) {
    if (section.level !== 2) continue;
    const role = sectionRoleOf(section.title);
    if (role) section.role = role;
  }
  return sections;
}

/** Shared physical walk for appendix discovery, selectors and claim inventory. */
export function physicalSectionLayout(ledger: LedgerText, round22 = false): PhysicalSectionLayout {
  const { lines } = ledger;
  const cache = round22 ? legacyPhysicalLayouts : physicalLayouts;
  const cached = cache.get(lines);
  if (cached) return cached;
  const fenceView = round22 ? legacyStructuralFences(lines) : undefined;
  const legacyMasks = fenceView
    ? { fenced: fenceView.fenced, ...markdownBlockMasks(lines, fenceView.fenced, undefined, false, true) }
    : archiveMasks(lines);
  const { fenced } = legacyMasks;
  const inlineCode = new Map<number, [number, number][]>();
  const candidates = lines.some((text) => text.includes("`")) ? inlineCodeSpanEnds(lines, fenced, true, retirementShape) : undefined;
  const masks = candidates?.size ? { fenced, ...markdownBlockMasks(lines, fenced, { candidates, ranges: inlineCode }, false, round22) } : legacyMasks;
  const provisional: Heading[] = [];
  const topLines: number[] = [];
  const cutLines: number[] = [];
  const endMarkers: number[] = [];
  const slotLines = new Set<number>();
  const openSlotComments = new Set<number>();
  // Headings are the main parse's (spec 2026-12-19 heading model D1): an ATX
  // heading outside a code fence. This walk only finds what rendering decides:
  // managed slots (authority, so they must be visible) and kept-body end markers.
  const scanned = [...scanHeadings(lines, undefined, fenceView).headings];
  const scannedLines = new Set(scanned.map(({ line }) => line));
  for (const [index, text] of lines.entries()) {
    const line = index + 1;
    if (masks.fenced[index] || masks.rawHtml[index] || (masks.comments[index] && !masks.commentOpeners.has(index))) continue;
    const code = inlineCode.get(index) ?? [];
    if (code[0]?.[0] === 0) continue;
    const opener = retirementShape(text);
    // The first reserved example may already be closed; use the lexer's actual
    // unclosed opener to attribute the comment that reaches the frame tail.
    const open = masks.commentOpeners.get(index);
    const openSlotComment = opener && open !== undefined && retirementCommentAtStart.test(text.slice(open));
    const prospective = openSlotComment || (opener && hasVisibleRetirementOpener(text, code));
    if (prospective) {
      slotLines.add(line);
      if (openSlotComment) openSlotComments.add(line);
    }
    if (masks.comments[index] && !prospective) continue;
    if (text.trim() === KEPT_BODY_END) endMarkers.push(line);
    // An indented slot is still the slot (its own refusal names the indent).
    if (prospective && !scannedLines.has(line)) {
      const heading = matchHeading(text.trimStart(), line);
      if (heading) scanned.push(heading);
    }
  }
  scanned.sort((a, b) => a.line - b.line);
  for (const heading of scanned) {
    provisional.push(heading);
    if (heading.level <= 2) topLines.push(heading.line);
    if (heading.level <= 3) cutLines.push(heading.line);
  }

  const headings: Heading[] = [];
  const managedSlots = new Set<number>();
  const envelopes = new Map<number, ArchivePayloadRange>();
  const uncertain: (LineSpan & { reason: string })[] = [];
  let appendix = false;
  let frozenThrough = 0;
  for (const heading of provisional) {
    const { line, level, title } = heading;
    if (line <= frozenThrough) continue;
    headings.push(heading);
    if (slotLines.has(line)) managedSlots.add(line);
    if (level <= 2) appendix = level === 2 && sectionRoleOf(title) === "appendix";
    if (!appendix || level !== 3 || !ARCHIVE_HEADING.test(lines[line - 1]!)) continue;
    const version = lines[line]?.trim();
    const v2 = version === KEPT_BODY_VERSION_V2;
    const metadata = lines.slice(line, line + 3);
    if (!v2 && !metadata.some((text) => text.trim() === KEPT_BODY_VERSION_V3 || text.trimStart().startsWith(KEPT_BODY_LINES_PREFIX))) continue;
    // Verify counted v3 framing before trusting possible boundaries inside it.
    // Legacy v2 still clips at the next visible H1–H3. A displaced header only
    // needs its compact metadata region inspected.
    const nextCut = cutLines[lowerBound(cutLines, line + 1, Number)] ?? lines.length + 1;
    let limit = Math.min(lines.length, line + 3);
    if (version === KEPT_BODY_VERSION_V3) limit = lines.length;
    else if (v2) limit = nextCut - 1;
    const extent = locateArchivePayload(ledger, {
      level, title, line_start: line, line_end: limit, parent: null,
    }, masks);
    const { range, refusal } = extent;
    // Keep the close-note rule for a hidden tail crossing a provisional heading.
    // An unterminated retirement example on the last counted payload line is
    // itself inside the proven frame; its own comment cannot dispute the extent.
    const disputedTail = range?.version === "v3" && range.framingEnd >= nextCut &&
      !openSlotComments.has(range.end) &&
      (masks.comments[range.framingEnd - 2] || masks.comments[range.framingEnd - 1]);
    if (range && range.version !== "legacy" && !disputedTail) {
      envelopes.set(line, range);
      if (range.version === "v3") frozenThrough = range.framingEnd;
    } else if (refusal?.recognized || disputedTail) {
      const nextTop = topLines[lowerBound(topLines, line + 1, Number)] ?? lines.length + 1;
      const nextEnd = v2 ? endMarkers[lowerBound(endMarkers, line + 1, Number)] : undefined;
      const declared = !v2 && /^<!-- issuemd:kept-body:lines:(0|[1-9]\d*) -->$/.exec(lines[line + 2] ?? "")?.[1];
      // A stray end marker cannot bound a v3 envelope whose counted frame failed.
      // If only the verified frame's visibility is disputed, its physical end is known.
      const possibleEnd = range?.framingEnd ?? Math.min(nextEnd ?? nextTop - 1, nextTop - 1);
      const declaredEnd = declared ? line + 5 + Number(declared) : possibleEnd;
      const disputedEnd = Math.min(lines.length, Math.max(declaredEnd, possibleEnd));
      const previous = uncertain.at(-1);
      if (previous && line + 1 < previous.end) previous.end = Math.max(previous.end, disputedEnd + 1);
      else uncertain.push({ start: line + 1, end: disputedEnd + 1,
        reason: refusal?.reason ?? "v3 archive has a hidden tail beyond a visible heading" });
    }
  }
  const layout = { sections: withRoles(buildSections(headings, lines.length)), managedSlots, envelopes, uncertain, masks, inlineCode };
  cache.set(lines, layout);
  return layout;
}

type ArchiveSection = { appendix: Section; section: Section; id: string };
type HiddenArchive = { id: string; line: number; mask: "code fence" | "HTML comment" | "raw HTML" };
type KeptPayload = { id: string; start: number; end: number; version: ArchivePayloadVersion; disputed: boolean };
type ArchiveInventory = {
  appendices: Section[];
  archives: ArchiveSection[];
  hiddenArchives: HiddenArchive[];
  payloads: readonly KeptPayload[];
  masks: ArchiveMasks;
};

export function hiddenArchiveReason({ mask }: HiddenArchive): string {
  return `kept-body archive heading is hidden by ${mask}`;
}

function hiddenArchiveRefusal(inventory: ArchiveInventory, id: string): ArchivePruneRefusal | undefined {
  const candidates = inventory.hiddenArchives.filter((candidate) => candidate.id === id);
  if (candidates.length === 0) return undefined;
  const reasons = [...new Set(candidates.map(hiddenArchiveReason))];
  return {
    code: 2,
    reason: `${reasons.join(", ")}; review the masked archive before retrying`,
    lines: candidates.map(({ line }) => line),
  };
}

type ArchivedKind = "body" | "evidence" | "section" | "criteria";
/** An archive marker. For `kind: "section"`, `id` holds the `s-…` key. */
export type ArchivedPointer = { kind: ArchivedKind; id: string; sha16: string; line: number };

/** Parse one marker line; a key that does not fit its kind is not a marker. */
export function parseArchivedMarker(text: string): { kind: ArchivedKind; id: string; sha16: string } | undefined {
  const match = ARCHIVED_POINTER.exec(text);
  if (!match) return undefined;
  const kind = match[1] as ArchivedKind;
  const id = match[2]!;
  if ((kind === "section") !== id.startsWith("s-")) return undefined;
  return { kind, id, sha16: match[3]! };
}

/** Visibility and kept-body payload ranges shared by the two marker scans. */
export function archiveMarkerScope(ledger: ReturnType<typeof parseLedger>) {
  const inventory = archiveInventory(ledger);
  const { masks, payloads } = inventory;
  const hidden = (line: number) => contentHidden(masks, line - 1);
  const payloadAt = (line: number) => {
    const at = payloads[lowerBound(payloads, line + 1, ({ start }) => start) - 1];
    return at && line <= at.end ? at : undefined;
  };
  const inPayload = (line: number) => payloadAt(line) !== undefined;
  const keptOwner = (line: number) => payloadAt(line)?.id;
  return { inventory, hidden, inPayload, keptOwner };
}

/**
 * The 附录 pointer block's markers: `body` and `criteria` only (round 37 spec
 * §4.0). A pointer quoted in a code fence, inside a multi-line comment or raw
 * HTML, or inside a kept body's frozen payload is text, not a pointer:
 * counting it would let an example restore or shadow a real backup. Section
 * markers under a 附录 H3 are in-place markers (`inPlaceMarkers`), never part
 * of this block.
 */
export function archivedPointers(ledger: ReturnType<typeof parseLedger>): ArchivedPointer[] {
  const { lines } = ledger;
  const { inventory, hidden, inPayload } = archiveMarkerScope(ledger);
  const out: ArchivedPointer[] = [];
  for (const appendix of inventory.appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) {
      const marker = parseArchivedMarker(lines[line - 1] ?? "");
      if (!marker || (marker.kind !== "body" && marker.kind !== "criteria") || hidden(line) || inPayload(line)) continue;
      out.push({ ...marker, line });
    }
  }
  return out;
}

/**
 * Every lost-record line (round 41 E3) that is live text: not hidden (fence,
 * comment, raw HTML) and not inside a kept body's frozen payload. One
 * scanner for every reader (close-note keys, W284, reopen, show, expunge).
 */
export function lostRecordLines(ledger: ReturnType<typeof parseLedger>): { line: number; kind: string; key: string; sha256: string; text: string }[] {
  const { lines } = ledger;
  if (!lines.some((text) => LOST_RECORD.test(text))) return [];
  const { hidden, inPayload } = archiveMarkerScope(ledger);
  const out: { line: number; kind: string; key: string; sha256: string; text: string }[] = [];
  lines.forEach((text, index) => {
    const record = parseLostRecord(text);
    if (record && !hidden(index + 1) && !inPayload(index + 1)) out.push({ line: index + 1, ...record, text });
  });
  return out;
}

/** An evidence or section pointer block's label line: `**外移记录**` or `**外移记录 k**` (round 37 §4.1). */
export const POINTER_LABEL_LINE = new RegExp(String.raw`^\*\*(?:${bothSpellings((v) => v.pointer)})(?: ([1-9]\d*))?\*\*`, "u");

/** True when the line above 1-based marker line `line` is a pointer block's label. */
export function hasPointerLabel(lines: readonly string[], line: number): boolean {
  return POINTER_LABEL_LINE.test(lines[line - 2] ?? "");
}

/**
 * Markers that stay where they were written (round 37 spec §4.0, §15.8):
 * `evidence` in an open issue body under ## 正文, `section` below a heading,
 * and every marker of any kind inside a kept body's frozen payload
 * (`inKeptBody`), which still relies on the archive file. Hidden lines are
 * text, as for `archivedPointers`.
 */
export function inPlaceMarkers(ledger: ReturnType<typeof parseLedger>): (ArchivedPointer & { inKeptBody: boolean; keptId?: string })[] {
  const cached = inPlaceCache.get(ledger.lines);
  if (cached) return cached;
  noteProjection("inPlace");
  const markers = computeInPlaceMarkers(ledger);
  inPlaceCache.set(ledger.lines, markers);
  return markers;
}

/**
 * One `inPlaceMarkers` result per parse (round 38 §8 R10), keyed like the
 * archive inventory on the shared `lines` array; callers only read it.
 */
const inPlaceCache = new WeakMap<readonly string[], (ArchivedPointer & { inKeptBody: boolean; keptId?: string })[]>();

/** Label line for each live in-place marker, including compatible continuations. */
export function inPlacePointerLabels(ledger: ReturnType<typeof parseLedger>): ReadonlyMap<number, number> {
  const cached = pointerLabelCache.get(ledger.lines);
  if (cached !== undefined) return cached;
  const labels = new Map<number, number>();
  let previous: ReturnType<typeof inPlaceMarkers>[number] | undefined;
  for (const marker of inPlaceMarkers(ledger)) {
    if (marker.inKeptBody) continue;
    const { line, kind, id } = marker;
    if (hasPointerLabel(ledger.lines, line)) labels.set(line, line - 1);
    else if (previous?.line === line - 1 && previous.kind === kind && previous.id === id) {
      const label = labels.get(previous.line);
      if (label !== undefined) labels.set(line, label);
    }
    previous = marker;
  }
  pointerLabelCache.set(ledger.lines, labels);
  return labels;
}

const pointerLabelCache = new WeakMap<readonly string[], ReadonlyMap<number, number>>();

function computeInPlaceMarkers(ledger: ReturnType<typeof parseLedger>): (ArchivedPointer & { inKeptBody: boolean; keptId?: string })[] {
  const { lines } = ledger;
  const { hidden, inPayload, keptOwner } = archiveMarkerScope(ledger);
  const bodies = bodyBlocks(ledger);
  const inBody = (line: number) => {
    const body = bodies[lowerBound(bodies, line, (block) => block.line) - 1];
    return body !== undefined && line <= body.end;
  };
  const firstHeading = ledger.sections[0]?.line_start ?? Infinity;
  const out: (ArchivedPointer & { inKeptBody: boolean; keptId?: string })[] = [];
  for (let line = 1; line <= lines.length; line++) {
    const text = lines[line - 1]!;
    if (!text.startsWith("<!-- issuemd:archived ")) continue;
    const marker = parseArchivedMarker(text);
    if (!marker || hidden(line)) continue;
    if (inPayload(line)) out.push({ ...marker, line, inKeptBody: true, ...(keptOwner(line) !== undefined ? { keptId: keptOwner(line) } : {}) });
    else if (marker.kind === "evidence" ? inBody(line) : marker.kind === "section" && line > firstHeading) {
      out.push({ ...marker, line, inKeptBody: false });
    }
  }
  return out;
}

/**
 * Evidence markers outside their own open body (round 37 spec §7): under
 * another issue, in a closed issue's body, or outside ## 正文 altogether.
 * A kept body's frozen payload is exempt (first-draft S5), and so is any
 * hidden line. `owner` names the body the marker sits in, if any.
 */
export function strayEvidenceMarkers(ledger: ReturnType<typeof parseLedger>): (ArchivedPointer & { owner?: string })[] {
  const { lines } = ledger;
  if (!lines.some((text) => text.startsWith("<!-- issuemd:archived kind=evidence "))) return [];
  const { hidden, inPayload } = archiveMarkerScope(ledger);
  const bodies = bodyBlocks(ledger);
  const open = (id: IdSpan) => ledger.rows.open.some((row) => row.ids.some((span) => spanCovers(span, id)));
  const out: (ArchivedPointer & { owner?: string })[] = [];
  for (let line = 1; line <= lines.length; line++) {
    const text = lines[line - 1]!;
    if (!text.startsWith("<!-- issuemd:archived kind=evidence ")) continue;
    const marker = parseArchivedMarker(text);
    if (!marker || hidden(line) || inPayload(line)) continue;
    const body = bodies.find(({ line: start, end }) => line > start && line <= end);
    const owner = body ? idText(body.id) : undefined;
    if (body && owner === marker.id && open(body.id)) continue;
    out.push({ ...marker, line, ...(owner !== undefined ? { owner } : {}) });
  }
  return out;
}

/**
 * Round 11 §4 (#425): how a message names a ledger section — the heading of
 * that role as written in this ledger, else the ledger's own spelling.
 */
export function sectionName(ledger: { readonly sections: readonly Section[]; readonly lines: readonly string[] }, role: SectionRole): string {
  return ledger.sections.find((section) => section.level === 2 && section.role === role)?.title ?? ledgerVocabulary(ledger.lines).sectionTitles[role];
}

/** Ledger H2 sections no verb drops or moves as a whole (round 35 B §2): a role's title in either spelling (round 11 §3). */
export const isCoreSectionTitle = (title: string) => sectionRoleOf(title) !== undefined;

type OwnerHeading = { line: number; level: number; title: string };

/**
 * Round 37 §4.2: the section a line belongs to, as `section --to-archive`
 * sees it — the nearest visible H2 above it, or, inside a structural
 * `## 附录`, the nearest H3 under it. undefined before the first H2 or below
 * an H1. A section marker belongs to the section that owns its line.
 */
export function sectionOwners(ledger: ReturnType<typeof parseLedger>, liveOnly = false): (line: number) => OwnerHeading | undefined {
  const scope = liveOnly ? archiveMarkerScope(ledger) : undefined;
  const inventory = scope?.inventory ?? archiveInventory(ledger);
  const backupHeadings = scope && new Set(inventory.archives.map(({ section }) => section.line_start));
  const physical = liveOnly || ledger.lines.some(retirementShape) ? physicalSectionLayout(ledger) : undefined;
  const headings = physical?.sections ?? ledger.sections;
  // Any structural 附录: how many there are is the write gate's question (round 14 §2.1).
  const appendixLines = new Set(inventory.appendices.map(({ line_start }) => line_start));
  const boundaries: { line: number; owner?: OwnerHeading }[] = [];
  let inAppendix = false;
  for (const { level, line_start: line, title } of headings) {
    if (level > 3 || scope?.inPayload(line)) continue;
    if (level <= 2) inAppendix = appendixLines.has(line);
    if (level <= 2 || inAppendix) {
      boundaries.push(level === 1 || physical?.managedSlots.has(line) || backupHeadings?.has(line) ? { line } : { line, owner: { line, level, title } });
    }
  }
  return (line) => {
    // The heading itself still belongs to the previous section. Find the
    // last boundary strictly before it, not the first boundary at it.
    const at = lowerBound(boundaries, line, (boundary) => boundary.line);
    const owner = boundaries[at - 1]?.owner;
    return owner && { ...owner };
  };
}

/**
 * One inventory per parsed ledger (parked item 10): `check` and the marker
 * scans ask for it many times over the same parse. Keyed by the ledger's
 * `lines` array, which no caller mutates and every derived view (such as
 * `checkParsedLedger`'s `{ ...parsed }`) shares; a ledger whose lines were
 * replaced is inventoried again.
 */
const inventories = new WeakMap<readonly string[], ArchiveInventory>();

/** Discover genuine appendix/archive headings after applying shared visibility masks. */
export function archiveInventory(ledger: ReturnType<typeof parseLedger>): ArchiveInventory {
  const cached = inventories.get(ledger.lines);
  if (cached) return cached;
  noteProjection("archiveInventory");
  const inventory = computeArchiveInventory(ledger);
  inventories.set(ledger.lines, inventory);
  return inventory;
}

function computeArchiveInventory(ledger: ReturnType<typeof parseLedger>, round22 = false): ArchiveInventory {
  const { lines } = ledger;
  const strict = lines.some(retirementShape) ? physicalSectionLayout(ledger, round22) : undefined;
  const prior = round22 ? legacyStructuralFences(lines) : undefined;
  const masks = strict?.masks ?? (prior
    ? { fenced: prior.fenced, ...markdownBlockMasks(lines, prior.fenced, undefined, false, true) }
    : archiveMasks(lines));
  const sections = strict?.sections ?? ledger.sections;
  const appendices: Section[] = [];
  const archives: ArchiveSection[] = [];
  const payloads: KeptPayload[] = [];
  for (const section of sections) {
    if (section.role === "appendix") appendices.push(section);
    const appendix = section.parent;
    if (section.level !== 3 || appendix?.role !== "appendix") continue;
    const match = ARCHIVE_HEADING.exec(lines[section.line_start - 1]!);
    // A frame is authority, so rendering must show its heading: one under a
    // comment or raw HTML is a section boundary (structure) but no frame; it
    // is listed in hiddenArchives below (heading model D2, like managed slots).
    if (!match || contentHidden(masks, section.line_start - 1)) continue;
    const id = match[1]!;
    archives.push({ appendix, section, id });
    // The legacy marker fold protects references even when a hidden v3 tail
    // cannot establish ownership across a provisional heading.
    const counted = lines[section.line_start]?.trim() === KEPT_BODY_VERSION_V3;
    const limit = counted ? { ...section, line_end: appendix.line_end } : section;
    const range = strict?.envelopes.get(section.line_start) ?? locateArchivePayload(ledger, limit, masks).range;
    if (!range) continue;
    const start = Math.max(range.start, (payloads.at(-1)?.end ?? 0) + 1);
    if (start <= range.end) payloads.push({ id, start, end: range.end, version: range.version, disputed: range.framingEnd > section.line_end });
  }
  const hiddenArchives: HiddenArchive[] = [];
  let payloadIndex = 0;
  for (const appendix of appendices) {
    for (let line = appendix.line_start + 1; line + 2 <= appendix.line_end; line++) {
      if (!contentHidden(masks, line - 1) || lines[line + 1]!.trim() !== KEPT_BODY_START) continue;
      const version = lines[line]!.trim();
      if (version !== KEPT_BODY_VERSION_V2 && version !== KEPT_BODY_VERSION_V3) continue;
      const match = ARCHIVE_HEADING.exec(lines[line - 1]!);
      if (!match) continue;
      while (payloads[payloadIndex] && payloads[payloadIndex]!.end < line) payloadIndex++;
      const range = payloads[payloadIndex];
      if (range && !range.disputed && range.version !== "legacy" && line >= range.start && line + 2 <= range.end) continue;
      const mask = masks.fenced[line - 1] ? "code fence" : masks.rawHtml[line - 1] ? "raw HTML" : "HTML comment";
      hiddenArchives.push({ id: match[1]!, line, mask });
    }
  }
  return { appendices, archives, hiddenArchives, payloads, masks };
}

/** Earlier heading/range ownership can preserve, but never authorize changing, a reference. */
export function round22ReferenceScope(ledger: ReturnType<typeof parseLedger>) {
  const { lines } = ledger;
  const before = legacyStructuralFences(lines), after = structuralFences(lines);
  if (before === after || !lines.some((text, at) => before.fenced[at] !== after.fenced[at] && matchHeading(text, at + 1))) return;
  const sections = withRoles(buildSections(scanHeadings(lines, undefined, before).headings, lines.length));
  const legacy = { ...ledger, sections };
  const inventory = computeArchiveInventory(legacy, true);
  return { bodies: bodyBlocks(legacy), inventory };
}

/** A line shaped like the appendix heading, in either spelling (review B1: archive writers refuse a hidden one). */
const APPENDIX_HEADING_LINE = new RegExp(String.raw`^ {0,3}##[ \t]+(?:${bothSpellings((v) => v.sectionTitles.appendix)})(?:[ \t]+#+)?[ \t]*$`);

/**
 * 1-based lines shaped like `## 附录` that archive writers refuse on (round 41
 * E1; heading model D2, 2026-12-19).
 *
 * - A fenced one is a quoted example. It counts when the ledger has no
 *   structural `## 附录` at all (nothing tells the example from a real heading
 *   wrapped in a fence, and a write would create a second appendix next to
 *   it), or when an unclosed fence runs over it to the end of the file.
 * - Any other one is the structural appendix (only a fence quotes a heading).
 *   It counts while rendering hides it in a comment or raw HTML block: frames
 *   written there would carry markers every marker scan ignores.
 */
const hiddenAppendixCache = new WeakMap<string[], number[]>();
export function hiddenAppendixHeadings(ledger: ReturnType<typeof parseLedger>): number[] {
  // Every appendix writer asks through writableAppendix, a batch prune once per id.
  const cached = hiddenAppendixCache.get(ledger.lines);
  if (cached) return cached;
  const hidden = computeHiddenAppendixHeadings(ledger);
  hiddenAppendixCache.set(ledger.lines, hidden);
  return hidden;
}

function computeHiddenAppendixHeadings(ledger: ReturnType<typeof parseLedger>): number[] {
  const { lines } = ledger;
  const inventory = archiveInventory(ledger);
  const { masks } = inventory;
  const lone = inventory.appendices.length === 0;
  let unclosedFence: number | null | undefined;
  const hidden: number[] = [];
  lines.forEach((line, at) => {
    if (!APPENDIX_HEADING_LINE.test(line)) return;
    if (masks.fenced[at]) {
      unclosedFence ??= scanFences(lines, true).unclosed?.line ?? null;
      if (lone || (unclosedFence != null && unclosedFence <= at + 1)) hidden.push(at + 1);
    } else if (masks.rawHtml[at] || (masks.comments[at] && !masks.commentOpeners.has(at))) {
      hidden.push(at + 1);
    }
  });
  return hidden;
}

/** Why `line` (from `hiddenAppendixHeadings`) blocks archive writes. */
export function hiddenAppendixReason(ledger: ReturnType<typeof parseLedger>, line: number, located = true): string {
  const inventory = archiveInventory(ledger);
  const at = located ? ` at L${line}` : "";
  const appendix = ledger.lines[line - 1]!.trim();
  if (!inventory.masks.fenced[line - 1]) {
    // The structural appendix, hidden by a comment or raw HTML (W262/W292 name the block).
    return `${appendix}${at} is hidden from rendering by an open comment or raw HTML block above it`;
  }
  const lone = inventory.appendices.length === 0;
  return `${appendix}${at} is hidden inside a fence/comment/HTML block${lone ? ` and the ledger has no visible ${appendix}` : ""}`;
}

type ArchivePayloadVersion = "v2" | "v3" | "legacy";
type ArchivePayloadRange = {
  version: ArchivePayloadVersion;
  start: number;
  end: number;
  finalNewline: boolean;
  payloadLineCount: number;
  framingEnd: number;
};
type ArchivePayloadRefusal = { line: number; reason: string; recognized: boolean; masked?: boolean };
type ArchivePayloadResult = { range?: ArchivePayloadRange; refusal?: ArchivePayloadRefusal };

export function locateArchivePayload(
  ledger: { lines: string[]; finalNewline: boolean },
  section: Section,
  masks = archiveMasks(ledger.lines),
): ArchivePayloadResult {
  const lines = ledger.lines;
  const { fenced, rawHtml } = masks;
  const hidden = (line: number) => contentHidden(masks, line - 1);
  const refusal = (line: number, reason: string, recognized = true): ArchivePayloadResult => ({
    refusal: { line, reason, recognized },
  });
  const visibleLine = (line: number) => line >= 1 && line <= lines.length && !hidden(line);
  if (hidden(section.line_start)) {
    const at = section.line_start - 1;
    const mask = fenced[at] ? "a code fence" : rawHtml[at] ? "raw HTML" : "an HTML comment";
    return { refusal: { line: section.line_start, reason: `archive heading is hidden by ${mask}`, recognized: false, masked: true } };
  }

  const headingLine = section.line_start;
  const versionLine = headingLine + 1;
  const versionText = lines[versionLine - 1] ?? "";
  const version = versionText.trim() === KEPT_BODY_VERSION_V2 ? "v2"
    : versionText.trim() === KEPT_BODY_VERSION_V3 ? "v3"
      : undefined;
  const versionish = /^\s*<!-- issuemd:kept-body:v\d+ -->\s*$/.test(versionText);
  // A visible archive heading may have its envelope lines wrapped in a fence,
  // comment, or raw HTML block. Detect only the compact header position; legacy
  // payload is unrestricted text and may contain marker-looking examples.
  const hiddenHeaderMarker = (() => {
    const candidates = [headingLine + 1, headingLine + 2, headingLine + 3]
      .filter((line) => line <= section.line_end);
    for (const line of candidates) {
      const text = lines[line - 1]!.trim();
      const versionMarker = /^<!-- issuemd:kept-body:v\d+ -->$/.test(text);
      const startMarker = text === KEPT_BODY_START;
      const countMarker = /^<!-- issuemd:kept-body:lines:(0|[1-9]\d*) -->$/.test(text);
      if (versionMarker && hidden(line)) return line;
      if ((startMarker || countMarker) && hidden(line) && candidates.some((prior) => prior < line && /^<!-- issuemd:kept-body:v\d+ -->$/.test(lines[prior - 1]!.trim()))) return line;
    }
    return undefined;
  })();
  if (hiddenHeaderMarker != null) return refusal(hiddenHeaderMarker, "kept-body envelope marker is hidden inside a literal block");
  const displacedVersion = (() => {
    for (let line = headingLine + 1; line <= Math.min(section.line_end, headingLine + 3); line++) {
      if (!visibleLine(line)) continue;
      if (/^\s*<!-- issuemd:kept-body:v\d+ -->\s*$/.test(lines[line - 1]!)) return line;
    }
    return undefined;
  })();
  if (!version) {
    if (versionish) return refusal(versionLine, "unsupported or malformed kept-body version marker");
    if (displacedVersion != null) return refusal(displacedVersion, "kept-body version marker is displaced from the archive header");
    const envelopePrefix = [lines[headingLine]?.trim(), lines[headingLine + 1]?.trim()];
    if (envelopePrefix.some((text) => text === KEPT_BODY_START || /^<!-- issuemd:kept-body:lines:(0|[1-9]\d*) -->$/.test(text ?? ""))) {
      return refusal(headingLine + 1, "counted archive is missing its version marker");
    }

    let endMarker: number | undefined;
    for (let line = headingLine + 1; line <= section.line_end; line++) {
      if (visibleLine(line) && lines[line - 1]?.trim() === KEPT_BODY_END) endMarker = line;
    }
    const end = endMarker ?? section.line_end; // inclusive removal bound
    const payloadEnd = endMarker == null ? section.line_end : endMarker - 1;
    const start = headingLine + 1;
    return { range: {
      version: "legacy",
      start,
      end: payloadEnd,
      finalNewline: endMarker != null || section.line_end < lines.length || ledger.finalNewline,
      payloadLineCount: Math.max(0, payloadEnd - start + 1),
      framingEnd: end,
    } };
  }
  if (!visibleLine(versionLine)) return refusal(versionLine, "kept-body version marker is hidden inside a literal block");
  const startLine = versionLine + 1;
  if (lines[startLine - 1]?.trim() !== KEPT_BODY_START || !visibleLine(startLine)) {
    return refusal(startLine, "archive payload start marker is missing or misplaced");
  }

  if (version === "v2") {
    const endMarkers: number[] = [];
    const separatorLines: number[] = [];
    for (let line = startLine + 1; line <= section.line_end; line++) {
      if (!visibleLine(line)) continue;
      if (lines[line - 1]?.trim() === KEPT_BODY_END) endMarkers.push(line);
      if (lines[line - 1]?.trim() === KEPT_BODY_SEPARATOR) separatorLines.push(line);
    }
    if (endMarkers.length !== 1) {
      return refusal(endMarkers[0] ?? startLine, endMarkers.length === 0
        ? "v2 archive has no unique visible end marker"
        : "v2 archive has duplicate visible end markers");
    }
    const end = endMarkers[0]!;
    if (end <= startLine) return refusal(end, "v2 archive end marker precedes its payload start");
    const positionalSeparator = separatorLines.find((line) => line + 1 === end && lines[line - 2]?.trim() === "");
    const payloadEnd = positionalSeparator == null ? end - 1 : positionalSeparator - 2;
    return { range: {
      version: "v2", start: startLine + 1, end: payloadEnd, finalNewline: true,
      payloadLineCount: Math.max(0, payloadEnd - startLine), framingEnd: end,
    } };
  }

  const linesMetaLine = startLine + 1;
  const metaMatch = /^<!-- issuemd:kept-body:lines:(0|[1-9]\d*) -->$/.exec(lines[linesMetaLine - 1] ?? "");
  const count = metaMatch ? Number(metaMatch[1]) : undefined;
  if (!visibleLine(linesMetaLine) || count == null || !Number.isSafeInteger(count)) {
    return refusal(linesMetaLine, "v3 archive has invalid payload line-count metadata");
  }
  const payloadStart = linesMetaLine + 1;
  const frameLine = payloadStart + count;
  const endLine = frameLine + 1;
  if (endLine > section.line_end) return refusal(linesMetaLine, "v3 archive payload line count exceeds its H3 boundary");
  if (lines[frameLine - 1] !== "" || fenced[frameLine - 1] || rawHtml[frameLine - 1]) {
    return refusal(frameLine, "v3 archive frame must be one empty line outside fences and raw HTML blocks");
  }
  if (lines[endLine - 1] !== KEPT_BODY_END || fenced[endLine - 1] || rawHtml[endLine - 1]) {
    return refusal(endLine, "v3 archive end marker is missing, hidden by a fence/raw HTML block, or misplaced");
  }
  return { range: {
    version: "v3", start: payloadStart, end: payloadStart + count - 1,
    finalNewline: false, payloadLineCount: count, framingEnd: endLine,
  } };
}

/** Compatibility wrapper for callers that only need a usable payload range. */
export function archivePayloadRange(
  ledger: { lines: string[]; finalNewline: boolean }, section: Section, fenced: boolean[],
): ArchivePayloadRange | undefined {
  return locateArchivePayload(ledger, section, archiveMasks(ledger.lines, fenced)).range;
}

export function validateSerializedArchive(
  ledger: ReturnType<typeof parseLedger>,
  id: string,
  expectedPayload: string[],
): string | undefined {
  const archives = archiveInventory(ledger).archives.filter((archive) => archive.id === id);
  if (archives.length !== 1) return `expected one visible archive for #${id}; found ${archives.length}`;
  const result = locateArchivePayload(ledger, archives[0]!.section);
  if (!result.range) return result.refusal?.reason ?? `archive for #${id} has no usable payload range`;
  if (result.range.version !== "v3") return `archive for #${id} was not serialized as v3`;
  const actual = ledger.lines.slice(result.range.start - 1, result.range.end);
  if (actual.length !== expectedPayload.length || actual.some((line, index) => line !== expectedPayload[index])) {
    return `archive payload for #${id} differs from the requested source records`;
  }
  return undefined;
}

/** An id to leave out of an archive snapshot: one (prune) or several (expunge). */
const excludedId = (excludeId: string | ReadonlySet<string> | undefined, id: string) =>
  typeof excludeId === "string" ? id === excludeId : excludeId?.has(id) ?? false;

export function archivePayloadSnapshot(ledger: ReturnType<typeof parseLedger>, excludeId?: string | ReadonlySet<string>): string {
  const inventory = archiveInventory(ledger);
  const entries: string[] = [];
  for (const { id, section } of inventory.archives) {
    if (excludedId(excludeId, id)) continue;
    const located = locateArchivePayload(ledger, section, inventory.masks);
    if (!located.range) {
      entries.push(`${id}:!${located.refusal?.reason ?? "missing payload"}`);
      continue;
    }
    entries.push(`${id}:${located.range.version}:${ledger.lines.slice(located.range.start - 1, located.range.end).join("\n")}`);
  }
  return entries.sort().join("\n---\n");
}

export function archiveFramingSnapshot(ledger: ReturnType<typeof parseLedger>, excludeId?: string | ReadonlySet<string>): string {
  const inventory = archiveInventory(ledger);
  const entries = inventory.archives.flatMap(({ id, section }) => {
    if (excludedId(excludeId, id)) return [];
    const located = locateArchivePayload(ledger, section, inventory.masks);
    if (!located.range) return [`${id}:!${located.refusal?.reason ?? "missing framing"}`];
    return [`${id}:${ledger.lines.slice(section.line_start - 1, located.range.framingEnd).join("\n")}`];
  });
  return entries.sort().join("\n---\n");
}

export function archiveEnvelopeDiagnostics(ledger: ReturnType<typeof parseLedger>): Diagnostic[] {
  const inventory = archiveInventory(ledger);
  const diagnostics: Diagnostic[] = [];
  for (const { section, id } of inventory.archives) {
    const result = locateArchivePayload(ledger, section, inventory.masks);
    if (!result.refusal?.recognized) continue;
    diagnostics.push({
      code: "W269", line: result.refusal.line, id,
      message: `Malformed kept-body archive: ${result.refusal.reason}`,
    });
  }
  return diagnostics;
}


type ArchivePruneRefusal = { code: 1 | 2 | 3; reason: string; lines: number[] };
export type ArchivePruneTarget = {
  section: Section;
  /** The archive heading and envelope, reported back to the caller. */
  start: number;
  end: number;
  closedRowLine: number;
  needsSplit: boolean;
};

type PruneOwner = { table: TableKind | "unreadable"; line: number; exact: boolean };
type PruneSpan = PruneOwner & { span: IdSpan };

function* pruneOwnerSpans(ledger: ReturnType<typeof parseLedger>): Generator<PruneSpan> {
  for (const table of ["open", "closed"] as const) for (const row of ledger.rows[table]) {
    for (const span of row.ids) yield { table, line: row.line, exact: span.start === span.end && row.ids.length === 1, span };
  }
  for (const row of ledger.unreadable) for (const span of row.ids ?? []) {
    yield { table: "unreadable", line: row.line, exact: false, span };
  }
}

type PruneOwnerFacts = { count: number; sole?: PruneOwner; conflictLines: number[] };

/** Batch the same ownership query as prune, without expanding number ranges. */
export function archivePruneFacts(ledger: ReturnType<typeof parseLedger>, inventory: ArchiveInventory) {
  const archived = new Map<string, ArchiveInventory["archives"]>();
  const points = new Map<string, Set<number>>();
  for (const item of inventory.archives) {
    const span = parseId(item.id);
    if (!span) continue;
    if (item.appendix.line_start === inventory.appendices[0]?.line_start) {
      const group = archived.get(item.id) ?? [];
      group.push(item);
      archived.set(item.id, group);
    }
    const group = points.get(span.suffix) ?? new Set<number>();
    group.add(span.start);
    points.set(span.suffix, group);
  }
  const bySuffix = new Map<string, PruneSpan[]>();
  const singleOpen = new Map<string, LedgerRow>(), singleClosed = new Map<string, LedgerRow>();
  for (const [table, singles] of [["open", singleOpen], ["closed", singleClosed]] as const) {
    for (const row of ledger.rows[table]) if (row.ids.length === 1) {
      const id = idText(row.ids[0]!);
      if (!singles.has(id)) singles.set(id, row);
    }
  }
  const closedByLine = new Map(ledger.rows.closed.map((row) => [row.line, row]));
  // A merged owner can overlap a member of another suffix from the queried ID.
  const merged = ledger.rows.closed.some(({ ids }) => ids.length > 1);
  for (const entry of pruneOwnerSpans(ledger)) {
    const suffix = entry.span.suffix;
    if (!merged && !points.has(suffix)) continue;
    const group = bySuffix.get(suffix) ?? [];
    group.push(entry);
    bySuffix.set(suffix, group);
  }
  const owners = new Map<string, PruneOwnerFacts>();
  const overlaps = new Set<number>();
  for (const [suffix, group] of bySuffix) {
    group.sort((a, b) => a.span.start - b.span.start);
    const ends = [...group].sort((a, b) => a.span.end - b.span.end);
    const active = new Set<PruneSpan>();
    let lo = 0, hi = 0;
    for (const point of [...points.get(suffix) ?? []].sort((a, b) => a - b)) {
      while (hi < group.length && group[hi]!.span.start <= point) active.add(group[hi++]!);
      while (lo < ends.length && ends[lo]!.span.end < point) active.delete(ends[lo++]!);
      const key = `${point}${suffix}`;
      const count = active.size;
      const facts: PruneOwnerFacts = { count, conflictLines: [] };
      if (count === 1) facts.sole = active.values().next().value;
      else if (count > 1) {
        for (const owner of active) {
          facts.conflictLines.push(owner.line);
          if (facts.conflictLines.length === 3) break;
        }
      }
      owners.set(key, facts);
    }
    for (let start = 0; start < group.length;) {
      let end = start + 1, max = group[start]!.span.end;
      while (end < group.length && group[end]!.span.start <= max) max = Math.max(max, group[end++]!.span.end);
      if (end > start + 1) for (let i = start; i < end; i++) overlaps.add(group[i]!.line);
      start = end;
    }
  }
  const hidden = [...inventory.hiddenArchives].sort((a, b) => a.line - b.line);
  const payloads = new Map<Section, ArchivePayloadResult>();
  const locate = (section: Section) => {
    const cached = payloads.get(section);
    if (cached) return cached;
    const result = locateArchivePayload(ledger, section, inventory.masks);
    payloads.set(section, result);
    return result;
  };
  return { inventory, owners, archived, singleOpen, singleClosed, closedByLine, overlaps, hidden, locate };
}

/** Locate one uniquely-owned, visible archive; diagnostics may inspect a splittable owner. */
export function prunableArchive(
  ledger: ReturnType<typeof parseLedger>,
  id: string,
  afterSplit = false,
  facts?: ReturnType<typeof archivePruneFacts>,
): { target: ArchivePruneTarget; refusal?: undefined } | { refusal: ArchivePruneRefusal; target?: undefined } {
  const span = parseId(id);
  if (!span) return { refusal: { code: 2, reason: `${id} is not an issue id`, lines: [] } };
  const owners = facts ? facts.owners.get(idText(span)) : undefined;
  const scannedOwners = facts ? undefined : [...pruneOwnerSpans(ledger)].filter(({ span: candidate }) =>
    candidate.suffix === span.suffix && candidate.start <= span.start && span.start <= candidate.end);
  const ownerCount = facts ? owners?.count ?? 0 : scannedOwners!.length;
  if (ownerCount === 0) return { refusal: { code: 1, reason: `no issue with id ${id}`, lines: [] } };
  if (ownerCount !== 1) {
    const lines = facts ? owners!.conflictLines : scannedOwners!.map(({ line }) => line);
    return { refusal: { code: 2, reason: `id ${id} has conflicting owners`, lines } };
  }
  const owner = facts ? owners!.sole! : scannedOwners![0]!;
  if (owner.table === "unreadable") {
    return { refusal: { code: 2, reason: `id ${id} also appears in an unreadable row`, lines: [owner.line] } };
  }
  // Name what to do about this owner, not just why the prune refused: W250
  // points here on every kept-body archive, and "not a closed singleton row"
  // left the user to guess whether to split, re-open, or give up (dogfood #193).
  if (owner.table === "open") {
    return { refusal: { code: 2, reason: `#${id} is open, not a closed row; only a closed issue can have a kept-body archive`, lines: [owner.line] } };
  }
  if (!owner.exact) {
    const row = (facts?.closedByLine.get(owner.line) ?? ledger.rows.closed.find((candidate) => candidate.line === owner.line))!;
    const total = row.ids.reduce((sum, entry) => sum + (entry.end - entry.start + 1), 0);
    if (total > SPLIT_ID_LIMIT) return { refusal: { code: 2, reason: `closed row L${owner.line} exceeds the ${SPLIT_ID_LIMIT}-id split limit; review and split it by hand`, lines: [owner.line] } };
    if (!afterSplit) {
      const shown = row.ids.map((candidate) =>
        candidate.start === candidate.end ? `${candidate.start}${candidate.suffix}` : `${candidate.start}–${candidate.end}`).join(", ");
      const how = row.ids.length > 1
        ? `row at L${owner.line} holds several ids (${shown}); split it first with \`issuemd split ${LEDGER} ${id}\``
        : `id ${id} is inside the range ${shown}; prune needs a row of its own; split it first with \`issuemd split ${LEDGER} ${id}\``;
      return { refusal: { code: 2, reason: how, lines: [owner.line] } };
    }
  }

  const inventory = facts?.inventory ?? archiveInventory(ledger);
  const appendices = inventory.appendices;
  // The reason names every heading's line already.
  const gate = writableAppendix(ledger);
  if ("problem" in gate) return { refusal: { code: 3, reason: gate.problem, lines: [] } };
  if (appendices.length === 0) return { refusal: { code: 1, reason: `no kept-body archive for #${id}`, lines: [] } };

  const candidates = facts ? facts.archived.get(id) ?? [] : inventory.archives.filter((archive) => archive.appendix.line_start === appendices[0]!.line_start && archive.id === id);
  if (candidates.length === 0) return { refusal: hiddenArchiveRefusal(inventory, id) ?? {
    code: 1, reason: `no kept-body archive for #${id}`, lines: [],
  } };
  if (candidates.length > 1) {
    return { refusal: { code: 2, reason: `multiple archives for #${id}`, lines: candidates.map(({ section }) => section.line_start) } };
  }

  const { section } = candidates[0]!;
  const located = facts?.locate(section) ?? locateArchivePayload(ledger, section, inventory.masks);
  if (!located.range) {
    return { refusal: {
      code: 2,
      reason: located.refusal?.reason ?? "legacy archive has no verified envelope boundary and cannot be pruned safely",
      lines: located.refusal ? [located.refusal.line] : [section.line_start],
    } };
  }
  const range = located.range;
  if (range.version === "legacy") {
    // A legacy block has no verified envelope, so deleting it can swallow a
    // later archive's header (root cause C). Check hidden overlap first (a
    // fenced/comment-hidden successor is the worst case, and reads best as
    // "hidden"), then refuse on any kept-body marker text inside the payload.
    // `range.end` is endMarker-1 when a visible end marker exists, so the
    // archive's own end marker never trips the marker gate.
    const overlap = facts ? facts.hidden.slice(lowerBound(facts.hidden, range.start, ({ line }) => line),
      lowerBound(facts.hidden, range.framingEnd + 1, ({ line }) => line)) :
      inventory.hiddenArchives.filter(({ line }) => line >= range.start && line <= range.framingEnd);
    if (overlap.length > 0) {
      const locations = overlap.map(({ id, line }) => `#${id} at L${line}`).join(", ");
      return { refusal: { code: 2, reason: `legacy archive boundary would swallow a hidden kept-body archive (${locations})`, lines: overlap.map(({ line }) => line) } };
    }
    const { masks } = inventory;
    for (let line = range.start; line <= range.framingEnd; line++) {
      const hidden = contentHidden(masks, line - 1);
      if (hidden && ARCHIVE_HEADING.test(ledger.lines[line - 1] ?? "")) {
        return { refusal: { code: 2, reason: `legacy archive boundary would swallow a hidden archive heading`, lines: [line] } };
      }
    }
    for (let line = range.start; line <= range.end; line++) {
      if (ledger.lines[line - 1]!.includes("<!-- issuemd:kept-body:")) {
        return { refusal: { code: 2, reason: "legacy archive payload contains another archive's kept-body marker; pruning would swallow it", lines: [line] } };
      }
    }
  }
  const end = range.framingEnd;
  for (let line = end + 1; line <= section.line_end; line++) {
    if (ledger.lines[line - 1]!.trim() !== "") {
      return { refusal: { code: 2, reason: "archive has user text after its end marker", lines: [line] } };
    }
  }
  return {
    target: { section, start: section.line_start, end, closedRowLine: owner.line, needsSplit: !owner.exact },
  };
}

export const LIMITS_MARKER = "<!-- issuemd:limits:";
/** W201 defaults. Kept here so `check`, the write verbs and the docs agree. */
const DEFAULT_LIMITS = { bodyBytes: 20 * 1024, bodyLines: 300 } as const;

/** Lines inside raw HTML blocks; fences are supplied by the caller. */
export function htmlBlockLines(
  lines: string[],
  fenced: boolean[],
  comments = multilineCommentLines(lines, fenced),
  includeInlineTags = true,
): boolean[] {
  // The block rules are rawHtmlBlockEnd's (round 19: this kept its own copy).
  const hidden = Array(lines.length).fill(false) as boolean[];
  let end: RegExp | "blank" | undefined;
  for (let index = 0; index < lines.length; index++) {
    if (fenced[index] || comments[index]) continue;
    const line = lines[index]!;
    if (end !== undefined) {
      if (end === "blank" && /^[ \t]*$/.test(line)) {
        end = undefined;
        continue;
      }
      hidden[index] = true;
      if (end !== "blank" && end.test(line)) end = undefined;
      continue;
    }
    const start = rawHtmlBlockEnd(line);
    if (start === undefined) {
      // An inline tag at a line start is masked too, unless asked not to.
      if (includeInlineTags && /^ {0,3}<\/?[a-z][a-z0-9-]*(?=[ \t/>]|$)/i.test(line)) hidden[index] = true;
      continue;
    }
    hidden[index] = true;
    if (start !== null) end = start;
  }
  return hidden;
}

/** Lines inside a multiline HTML comment; standalone markers are not hidden. */
function multilineCommentLines(lines: string[], fenced: boolean[]): boolean[] {
  const hidden = Array(lines.length).fill(false) as boolean[];
  const multilineCode = multilineInlineCodeRanges(lines, fenced);
  let inComment = false;
  let paragraph = false;
  for (let index = 0; index < lines.length; index++) {
    if (fenced[index]) { paragraph = false; continue; }
    const line = lines[index]!;
    if (!inComment && isIndentedCode(line, paragraph)) continue;
    paragraph = paragraphText(line, paragraph) && !startsCommentBlock(line);
    if (!inComment && !line.includes("<!--")) continue;
    if (inComment) hidden[index] = true;
    if (inComment && commentCloseAt(line) < 0) continue;
    inComment = scanComments(line, inComment, openerSkip(line, multilineCode.get(index))) !== -1;
    if (inComment) hidden[index] = true;
  }
  return hidden;
}

type LimitsRecord = { line: number; bodyBytes?: number; bodyLines?: number; problem?: string; unsafeToRewrite?: true };
export type EffectiveLimits = { bodyBytes: number; bodyLines: number; source: "ledger" | "default" };

/**
 * Read the optional W201 limits from the document preamble. A marker outside
 * the preamble (after the first H2) is user prose and is ignored, the same
 * rule the high-water mark follows.
 */
export function limitsRecords(ledger: { lines: string[]; sections: Section[] }): LimitsRecord[] {
  const lines = preambleLines(ledger);
  const masks = archiveMasks(ledger.lines);
  const records: LimitsRecord[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (!/^ {0,3}<!-- issuemd:limits:/.test(line) || !ownsMetadataLine(masks, index)) continue;
    const match = /^ {0,3}<!-- issuemd:limits:((?:(?!<!--|-->).)*)-->[ \t]*$/.exec(line);
    if (!match) {
      records.push({ line: index + 1, problem: "limits marker must be a standalone comment", unsafeToRewrite: true });
      continue;
    }
    const record: LimitsRecord = { line: index + 1 };
    for (const part of match[1]!.trim().split(/\s+/).filter(Boolean)) {
      const [key, value, ...rest] = part.split("=");
      const parsed = value != null && rest.length === 0 && /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
      if (parsed == null || !Number.isSafeInteger(parsed)) {
        record.problem = `bad limits entry '${part}'`;
        break;
      }
      if (key === "body-bytes" && record.bodyBytes == null) record.bodyBytes = parsed;
      else if (key === "body-lines" && record.bodyLines == null) record.bodyLines = parsed;
      else {
        record.problem = `unknown or duplicate limits key '${key ?? ""}'`;
        break;
      }
    }
    if (record.bodyBytes == null && record.bodyLines == null) record.problem ??= "missing limits entries";
    records.push(record);
  }
  return records;
}

/** The limits W201 actually uses: exactly one well-formed marker, or defaults. */
export function effectiveLimits(ledger: { lines: string[]; sections: Section[] }): EffectiveLimits {
  const records = limitsRecords(ledger);
  if (records.length === 1 && !records[0]!.problem) {
    return {
      bodyBytes: records[0]!.bodyBytes ?? DEFAULT_LIMITS.bodyBytes,
      bodyLines: records[0]!.bodyLines ?? DEFAULT_LIMITS.bodyLines,
      source: "ledger",
    };
  }
  return { ...DEFAULT_LIMITS, source: "default" };
}

/** Identifies the managed appendix heading shared by move-evidence readers and guards. */
export const evidenceHeadingId = (text: string): string | undefined =>
  /^ {0,3}### Evidence from Issue #([1-9]\d*[a-z]?)(?:[ \t]+#+)?[ \t]*$/.exec(text)?.[1];

const EVIDENCE_ANCHOR_START = "issuemd-evidence-[A-Za-z0-9_.:-]";
const EVIDENCE_ANCHOR = `${EVIDENCE_ANCHOR_START}+`;
const EVIDENCE_DEFINITION = new RegExp(
  String.raw`\{#(${EVIDENCE_ANCHOR})\}|(?:^|[\s<])id\s*=\s*(?:"(${EVIDENCE_ANCHOR_START}[^"\r\n]*)"|'(${EVIDENCE_ANCHOR_START}[^'\r\n]*)'|(${EVIDENCE_ANCHOR})(?=[\s>]|$))`, "g",
);

// Same-line references to their own definitions must be explicit links, not
// just a bare fragment beside the definition. Capture only the destination.
const EVIDENCE_LINK_TARGET = /\([ \t]*(?:<([^<>\r\n]+)>|([^\s<>()]+))(?:[ \t]+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?[ \t]*\)/y;

function evidenceLinkTargets(text: string): Set<string> {
  const targets = new Set<string>();
  const opens: number[] = [];
  let consumed = 0;
  for (const token of text.matchAll(/[\[\]]/g)) {
    const at = token.index!;
    if (at < consumed || isEscapedMarkdownChar(text, at)) continue;
    if (token[0] === "[") { opens.push(at); continue; }
    const open = opens.pop();
    if (open === undefined || text[at + 1] !== "(") continue;
    EVIDENCE_LINK_TARGET.lastIndex = at + 1;
    const target = EVIDENCE_LINK_TARGET.exec(text);
    if (!target) continue;
    consumed = EVIDENCE_LINK_TARGET.lastIndex;
    if (text[open - 1] !== "!" || isEscapedMarkdownChar(text, open - 1)) targets.add((target[1] ?? target[2])!);
  }
  return targets;
}

/** W289 definitions use Markdown visibility. Mentions remain literal, including in examples. */
export function evidenceAnchorsWithoutMentions(
  ledger: ReturnType<typeof parseLedger>,
  reachable: () => Iterable<{ lines: string[]; pointerLine: number }> = () => [],
  fileName?: string,
): { anchor: string; line: number; archived?: true }[] {
  type Range = [start: number, end: number];
  const definitions = new Map<string, { line: number; archived?: true }>();
  const anchorOf = (match: RegExpMatchArray) => (match[1] ?? match[2] ?? match[3] ?? match[4])!;
  const covers = (ranges: readonly Range[], start: number) => ranges.some(([from, to]) => start >= from && start < to);
  const ownMarkdown = fileName && /\.md$/i.test(fileName) ? fileName : undefined;
  const encodedName = ownMarkdown && encodeURIComponent(ownMarkdown);
  function* sources() {
    yield { lines: ledger.lines, pointerLine: undefined };
    yield* reachable();
  }
  for (const { lines, pointerLine } of sources()) {
    if (!lines.some((line) => line.includes("issuemd-evidence-"))) continue;
    const { fenced, comments } = archiveMasks(lines);
    const visible = bodyVisibility(lines, fenced);
    // Parse all code spans together, so a closer from the previous line
    // cannot start another span. Backticks in raw HTML blocks are literal.
    const raw = htmlBlockLines(visible.text, fenced, comments, false);
    const code = inlineCodeRangesInDocument(visible.text, raw.map((html, index) => html || fenced[index]! || comments[index]!));
    for (const [index, text] of lines.entries()) {
      if (!text.includes("issuemd-evidence-")) continue;
      if (fenced[index] || comments[index] || (visible.hidden[index] && !visible.html[index])) continue;
      for (const match of visible.text[index]!.matchAll(EVIDENCE_DEFINITION)) {
        if (covers(code.get(index) ?? [], match.index!)) continue;
        const anchor = anchorOf(match);
        if (!definitions.has(anchor)) definitions.set(anchor, pointerLine === undefined
          ? { line: index + 1 }
          : { line: pointerLine, archived: true });
      }
    }
  }
  const missing = new Map(definitions);
  if (missing.size === 0) return [];
  for (const { lines } of sources()) for (const text of lines) {
    if (!text.includes("#issuemd-evidence-")) continue;
    const declarations = new Set(Array.from(text.matchAll(EVIDENCE_DEFINITION), anchorOf));
    const links = declarations.size > 0 && text.includes("](") ? evidenceLinkTargets(text) : undefined;
    for (const anchor of missing.keys()) {
      const needle = `#${anchor}`;
      if (declarations.has(anchor)) {
        if (links?.has(needle) || ownMarkdown !== undefined && links?.has(`${ownMarkdown}${needle}`) ||
            encodedName !== undefined && links?.has(`${encodedName}${needle}`)) missing.delete(anchor);
        continue;
      }
      for (let start = text.indexOf(needle); start >= 0; start = text.indexOf(needle, start + needle.length)) {
        if (/[A-Za-z0-9_-]/.test(text[start - 1] ?? "")) {
          // Only a bare same-file Markdown filename may run into the `#`.
          const name = /(?:^|[\s("'<>])([^/\s()"'<>#]+)$/.exec(text.slice(0, start))?.[1];
          if (!name || (name !== ownMarkdown && name !== encodedName)) continue;
        }
        const tail = text.slice(start + needle.length);
        if (/^[\w-]|^[.:][\w.:-]/.test(tail)) continue;
        // A period or colon can end prose, or be the last byte of a custom id.
        if (/^[.:]/.test(tail) && definitions.has(anchor + tail[0])) continue;
        missing.delete(anchor);
        break;
      }
    }
    if (missing.size === 0) return [];
  }
  return [...missing].map(([anchor, at]) => ({ anchor, ...at })).sort((a, b) => a.line - b.line);
}

/** Count a body on W201's UTF-8 basis. `line` is the one-based heading line. */
export function bodyBytesOf(lines: string[], line: number, end: number, finalNewline = false): number {
  return Buffer.byteLength(lines.slice(line, end).join("\n")) + (end > line && finalNewline ? 1 : 0);
}

/** Well-formed `### Issue N: title` bodies strictly inside `## 正文`. */
const bodyBlockCache = new WeakMap<readonly Section[], BodyBlock[]>();

export function bodyBlocks(ledger: ReturnType<typeof parseLedger>): BodyBlock[] {
  let blocks = bodyBlockCache.get(ledger.sections);
  if (!blocks) {
    noteProjection("bodyBlockList");
    blocks = computeBodyBlocks(ledger);
    bodyBlockCache.set(ledger.sections, blocks);
  }
  return blocks.slice();
}

function computeBodyBlocks(ledger: ReturnType<typeof parseLedger>): BodyBlock[] {
  // Without the skeleton there is no ledger to speak of; `show` reports E120
  // separately, so returning nothing here keeps the view honest.
  if (ledger.errors.some((error) => error.code === "E120")) return [];
  const body = ledger.sections.find((section) => section.role === "body");
  if (!body) return [];
  const out: BodyBlock[] = [];
  for (const section of ledger.sections) {
    if (section.level !== 3) continue;
    if (section.line_start <= body.line_start || section.line_start > body.line_end) continue;
    const match = ISSUE_HEADING.exec(section.title);
    if (!match) continue;
    const id = parseId(match[1]!);
    if (!id) continue;
    out.push({ id, title: match[2]!, line: section.line_start, end: section.line_end });
  }
  return out;
}

/** Highest numbered issue anywhere in the tables, retired range ends included. */
export function maxIssueId(rows: { open: LedgerRow[]; closed: LedgerRow[] }, unreadable: UnreadableRow[] = []): number {
  let max = 0;
  for (const row of [...rows.open, ...rows.closed]) {
    for (const span of row.ids) max = Math.max(max, span.end);
  }
  for (const row of unreadable) {
    for (const span of row.ids ?? []) max = Math.max(max, span.end);
  }
  return max;
}

/**
 * A structural-only view of candidate lines, with sections, visibility and
 * table rows but without the full parser's validation or cited rows. The write
 * planner uses it to locate pointers and rows after a local edit; the final
 * candidate still passes the full parser and write gate.
 */
export function structuralView(lines: string[], finalNewline: boolean) {
  const unfenced = new Set<number>();
  // parseLedger splits the joined text and drops a trailing empty line, so a
  // document without a final newline has one fewer line than the array when
  // the array ends with a blank. Match that extent exactly.
  const text = lines.join("\n") + (finalNewline ? "\n" : "");
  lines = ledgerLines(text);
  const sections = ledgerSections(lines, finalNewline, unfenced);
  const masks = archiveMasks(lines);
  const blocks = pipeBlocks(lines, (text, index) => visiblePipeLine(text, masks, index));
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const unreadable: UnreadableRow[] = [];
  const rows = readLedgerTables(sections, blocks, errors, warnings, unreadable, false, ledgerVocabulary(lines));
  return {
    lines, finalNewline, unfenced, sections, rows, unreadable,
    cited: [] as UnreadableRow[], statuses: { ...DEFAULT_STATUSES, state: "default" as const }, blocks, errors, warnings,
  };
}

export function hiddenArchiveNote(inventory: ArchiveInventory, id: string, ledger: ReturnType<typeof parseLedger>): string | undefined {
  const visible = inventory.archives.filter((archive) => archive.id === id);
  const malformed = visible
    .map(({ section }) => locateArchivePayload(ledger, section, inventory.masks).refusal)
    // A frame whose heading rendering hides is structure with an unusable frame (heading model D2).
    .find((refusal) => refusal?.recognized || refusal?.masked);
  if (malformed) return `#${id}: ${malformed.reason} (L${malformed.line})`;
  if (visible.length > 0) return undefined;
  const refusal = hiddenArchiveRefusal(inventory, id);
  if (refusal) return `#${id}: ${refusal.reason}${refusal.lines.length ? ` (${refusal.lines.map((line) => `L${line}`).join(", ")})` : ""}`;
}

/** The next step for a role that is there twice: adopt merges it (round 12 §3.4). */
export const MERGE_SECTIONS_NEXT = `preview the merge with issuemd adopt ${LEDGER} --dry-run`;

const fileLedgers = new WeakMap<object, ReturnType<typeof parseLedger>>();
/**
 * `view` is an in-memory ledger made from `file` (closed records expanded,
 * #385): a sentence about the file names the file's lines, not the view's.
 */
export function registerLedgerView(view: ReturnType<typeof parseLedger>, file: ReturnType<typeof parseLedger>): void {
  fileLedgers.set(view, file);
}

/** A write that needs 附录 while `writableAppendix` refuses it; its message is the whole refusal. */
export class AppendixRefusal extends Error {}

/**
 * Where an archive write goes in 附录, or why it cannot (round 13 §2.3):
 * the one gate every writer and every reader of the appendix's archives
 * takes its target from, so none can skip it. `planned` is the in-memory
 * ledger the write extends (moving a body out can remove the block that hid
 * the heading); line numbers come from `source`, the ledger as the user has
 * it, whenever it shows the same problem (the file's, when `source` is a view
 * `registerLedgerView` names). `appendix` is undefined when there
 * is none (the writer creates one as before).
 *
 * Several structural appendices (W266): the headings as written and the
 * duplicate-section step (unhide, then merge). One hidden appendix: how to
 * unhide it, by its heading as written.
 */
export function writableAppendix(view: ReturnType<typeof parseLedger>, planned: ReturnType<typeof parseLedger> = view): { appendix: Section | undefined } | { problem: string } {
  // Planning on a view (closed records expanded) still names the file's lines.
  const source = fileLedgers.get(view) ?? view;
  const inventory = archiveInventory(planned);
  if (inventory.appendices.length > 1) {
    const sourceInventory = planned === source ? inventory : archiveInventory(source);
    const [ledger, { appendices, masks }] = sourceInventory.appendices.length > 1 ? [source, sourceInventory] : [planned, inventory];
    const same = appendices.every(({ title }) => title === appendices[0]!.title);
    const locations = appendices.map(({ line_start, title }) => same ? `L${line_start}` : `## ${title} at L${line_start}`).join(", ");
    const next = duplicateSectionsNext(masks, renderHiddenStructure(ledger.lines, ledger.sections, masks), appendices);
    return { problem: `W266 multiple ${same ? `## ${appendices[0]!.title} ` : "appendix "}sections (${locations}); ${next}, then retry` };
  }
  const hidden = hiddenAppendixHeadings(planned);
  if (hidden.length > 0) {
    const fromSource = planned === source ? undefined : hiddenAppendixHeadings(source)[0];
    const [ledger, line] = fromSource != null ? [source, fromSource] : [planned, hidden[0]!];
    const { masks } = archiveInventory(ledger);
    const block = masks.fenced[line - 1] ? undefined : renderHiddenStructure(ledger.lines, ledger.sections, masks).by.get(line);
    if (block) return { problem: `${ledger.lines[line - 1]!.trim()} at L${line} is hidden from rendering: ${unhideStep(masks, block, `L${line}`)} (or remove that heading), then retry` };
    return { problem: `${hiddenAppendixReason(ledger, line)}; move it out or remove it, then retry` };
  }
  return { appendix: inventory.appendices[0] };
}

/** Where an ambiguous appendix is a short reason (a skipped line, advice), the diagnosis it points to. */
export const AMBIGUOUS_APPENDIX_SEE = "ambiguous appendix (see W266/W262/W292 in 'issuemd check')";

/**
 * Structure before content (round 15 §2.1): a write refused for something it
 * read in the appendix (damaged close-note history, moved evidence that does
 * not prove itself) says the appendix gate's sentence instead while the
 * appendix is ambiguous. Both are true, but the gate's step comes first: it
 * is often automatic (adopt merges), and a merge moves the lines the content
 * refusal would name.
 */
export function appendixContentRefusal(ledger: ReturnType<typeof parseLedger>, refusal: string): string {
  const gate = writableAppendix(ledger);
  return "problem" in gate ? gate.problem : refusal;
}

/** `writableAppendix`'s target, or an `AppendixRefusal` for a writer that has no refusal of its own to return. */
export function requireWritableAppendix(source: ReturnType<typeof parseLedger>, planned: ReturnType<typeof parseLedger> = source): Section | undefined {
  const gate = writableAppendix(source, planned);
  if ("problem" in gate) throw new AppendixRefusal(gate.problem);
  return gate.appendix;
}

/**
 * Round 14 §2.2: while the appendix is ambiguous (two structural appendices,
 * or the one rendering hides), no write changes its bytes; the one sentence
 * of `writableAppendix` says how to resolve it. Checked once, at commit, for
 * every gated write, so a writer that never asks the gate cannot change a
 * structural appendix behind it. (Creating a first appendix inside an
 * unclosed fence is not seen here: writers that create one ask the gate.)
 * A clear appendix costs two cached lookups. A write that resolves the
 * ambiguity itself (it removes the block that hid the heading) passes, as in
 * round 13; so does one that leaves every appendix line, its headings and
 * blank lines included, as it was (a blank line can end a raw HTML block or
 * split a frame, so it is content here).
 */
export function appendixWriteRefusal(source: ReturnType<typeof parseLedger>, candidate: readonly string[]): string | undefined {
  if (archiveInventory(source).appendices.length <= 1 && hiddenAppendixHeadings(source).length === 0) return undefined;
  // The candidate keeps the source's final newline (the writer terminates it
  // so), else a trailing blank line of the last appendix would read as a change.
  const planned = parseLedger(candidate.join("\n") + (source.finalNewline ? "\n" : ""));
  const gate = writableAppendix(source, planned);
  if (!("problem" in gate)) return undefined;
  const said = (ledger: ReturnType<typeof parseLedger>) => archiveInventory(ledger).appendices
    .flatMap(({ line_start, line_end }) => ledger.lines.slice(line_start - 1, line_end));
  const before = said(source);
  const after = said(planned);
  // Retitling an archive in place (rename keeps every copy in step, dogfood
  // #23) is not a write to the appendix: each changed line is the heading of
  // the same id's archive on both sides, and nothing else moves.
  const archiveHeadings = new Set(archiveInventory(source).archives.map(({ section }) => source.lines[section.line_start - 1]));
  const retitled = (was: string, now: string) => {
    const id = archiveHeadings.has(was) ? ARCHIVE_HEADING.exec(was)?.[1] : undefined;
    return id !== undefined && ARCHIVE_HEADING.exec(now)?.[1] === id;
  };
  return before.length === after.length && before.every((line, at) => line === after[at] || retitled(line, after[at]!)) ? undefined : gate.problem;
}

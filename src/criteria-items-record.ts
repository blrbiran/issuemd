import { createHash } from "node:crypto";
import { anySpelling, escapeRegExp, qualified, VOCABULARIES, type Vocabulary } from "./vocabulary.js";
import { contentHidden, sectionName, archiveInventory, archivedPointers, type ArchivedPointer, type parseLedger } from "./ledger.js";
import { idText, parseId } from "./issue-id.js";
import { fenceFor, readFencedPayload } from "./frame-grammar.js";
import { inlineCodeRanges, isEscapedMarkdownChar } from "./scan.js";

/**
 * Closed tables store criteria as one `；`-joined cell. That text cannot prove
 * where the item boundaries were (`1. 甲；2. 乙` is also one criterion), so a
 * naive split would silently invent items (dogfood #169). A close that starts
 * from body criteria therefore also records the exact item list in 附录, keyed
 * by the id and a fingerprint of the cell text it describes:
 *
 *     ### 关闭判据记录 #12（2026-11-30）
 *     <!-- issuemd:criteria-items:v1 id=12 cell=<sha256-16> lines=3 -->
 *     ~~~
 *     甲
 *     乙；乙里含分号
 *     丙
 *     ~~~
 *     <!-- issuemd:criteria-items:end -->
 *
 * A record only applies while its fingerprint equals the current cell, so a
 * later `close --criteria` correction invalidates it instead of lying.
 *
 * Legacy cells without a record fall back to a marker heuristic
 * (`criteriaItemsFromCell`), which says `joined` when it cannot prove a
 * boundary.
 */

export type CriteriaItemsRecord = {
  id: string;
  cell: string;
  lines: number;
  items: string[];
  /** A reviewed `close --criteria` explicitly overrode restored body criteria. */
  explicit?: true;
  /** 1-based line of the record heading. */
  start: number;
  /** 1-based line of the end marker. */
  end: number;
  /** 1-based first line the record owns, including one leading blank separator. */
  removeStart: number;
  /**
   * 1-based last line the record owns, including exactly one generated blank
   * separator after the end marker when present. Only this range is ever
   * removed; user lines beyond it are out of bounds.
   */
  removeEnd: number;
};

type CriteriaItemsProblem = { line: number; id?: string; message: string };

const heading = anySpelling((v) => new RegExp(String.raw`^### ${escapeRegExp(v.criteriaRecord)} #([1-9]\d*[a-z]?)${escapeRegExp(v.open)}\d{4}-\d{2}-\d{2}${escapeRegExp(v.close)}$`));
const marker = /^<!-- issuemd:criteria-items:v[12] id=([1-9]\d*[a-z]?) cell=([0-9a-f]{16}) lines=([1-9]\d*) -->$/;
const markerSignature = /^[ \t]*(?:>[ \t]*)*<!--[ \t]*issuemd:criteria-items(?=[:\s]|$)/;
const endMarker = "<!-- issuemd:criteria-items:end -->";
const MAX_ITEMS = 500;
const MAX_BYTES = 64 * 1024;

// ---- cells without a record ----
// A legacy cell closed before records existed, or corrected through
// `close --criteria`, has no record. Its `；`-separated parts can be split
// only when a list marker follows the semicolon; otherwise the parts are
// treated as one item and `joined` says the boundary cannot be proven.

const CELL_ITEM_MARKER = /^[ \t]*(?:\d{1,9}[.)]|[-*+])[ \t]+/u;
const CELL_ITEM_SPLIT = /；[ \t]*(?=\d{1,9}[.)][ \t]|[-*+][ \t])/gu;
const MARKER_SHAPE = /^[ \t]*(?:(\d{1,9})([.)])|([-*+]))[ \t]+/u;

const groups: Readonly<Record<string, string>> = { "(": ")", "（": "）", "[": "]", "【": "】", "{": "}", "《": "》" };
const quotes: Readonly<Record<string, string>> = { "「": "」", "『": "』", "“": "”", "‘": "’", '"': '"', "'": "'" };
const endGroups = new Set(Object.values(groups));
const endQuotes = new Set(Object.values(quotes));

/** Classify each potential cut in one scan; a broken context defeats the whole split. */
function listCuts(cell: string): { all: number[]; visible: number[]; uncertain: boolean } {
  const all = Array.from(cell.matchAll(CELL_ITEM_SPLIT), (match) => match.index!);
  if (all.length === 0) return { all, visible: [], uncertain: false };
  const code = inlineCodeRanges(cell);
  const stack: string[] = [];
  let quote: string | undefined;
  let span = 0;
  let next = 0;
  let uncertain = false;
  const visible: number[] = [];
  const firstMarker = MARKER_SHAPE.exec(cell);
  for (let at = firstMarker?.[0].length ?? 0; at < cell.length; at++) {
    const range = code[span];
    if (range?.[0] === at) {
      at = range[1] - 1;
      while (all[next] !== undefined && all[next]! <= at) next++;
      span++;
      continue;
    }
    if (all[next] === at) {
      next++;
      if (!quote && !stack.length) {
        visible.push(at);
        // The `)` in an ordered continuation is punctuation, not a group closer.
        at += MARKER_SHAPE.exec(cell.slice(at + 1))?.[0].length ?? 0;
        continue;
      }
    }
    const ch = cell[at]!;
    if (ch === "'" && /[\p{L}\p{N}]/u.test(cell[at - 1] ?? "") && /[\p{L}\p{N}]/u.test(cell[at + 1] ?? "")) continue;
    if ((groups[ch] || quotes[ch] || endGroups.has(ch) || endQuotes.has(ch) || ch === "`") && isEscapedMarkdownChar(cell, at)) continue;
    if (quote) {
      if (ch === quote) quote = undefined;
    } else if (quotes[ch]) quote = quotes[ch];
    else if (groups[ch]) stack.push(groups[ch]);
    else if (endGroups.has(ch)) {
      if (stack.pop() !== ch) uncertain = true;
    } else if (endQuotes.has(ch) || ch === "`") uncertain = true;
  }
  return { all, visible, uncertain: uncertain || quote !== undefined || stack.length > 0 };
}

export function criteriaItemsFromCell(criteria: string): { items: string[]; joined?: true } {
  const cell = criteria.trim();
  if (cell === "") return { items: [] };
  const first = MARKER_SHAPE.exec(cell);
  const strip = (part: string) => part.replace(CELL_ITEM_MARKER, "").trim();
  if (!first) return { items: [cell], ...(cell.includes("；") ? { joined: true as const } : {}) };
  const { visible, uncertain } = listCuts(cell);
  const parts = uncertain ? undefined : splitList(cell, first, visible);
  if (parts) return { items: parts.map(strip) };
  return { items: [strip(cell)], ...(visible.length > 0 || uncertain ? { joined: true as const } : {}) };
}

/** A single, contiguous list grammar shared by inference, display and repair. */
export function provenCellParts(criteria: string): string[] | undefined {
  const cell = criteria.trim();
  const first = MARKER_SHAPE.exec(cell);
  if (!first) return undefined;
  const { visible, uncertain } = listCuts(cell);
  return uncertain ? undefined : splitList(cell, first, visible);
}

function splitList(cell: string, first: RegExpExecArray, cuts: number[]): string[] | undefined {
  if (!cuts.length) return undefined;
  const parts: string[] = [];
  let from = 0;
  for (const end of [...cuts, cell.length]) {
    const part = cell.slice(from, end).trim();
    const shape = MARKER_SHAPE.exec(part);
    if (!shape || (first[3] !== undefined ? shape[3] === undefined
      : shape[1] === undefined || shape[2] !== first[2] || Number(shape[1]) !== Number(first[1]) + parts.length)) return undefined;
    parts.push(part);
    from = end + 1;
  }
  return parts;
}

// Round 41 E3: `sync --archive-lost` gives a moved cell whose frame went with
// a lost archive file the vocabulary's lostSuffix tail. The cell is then a
// summary of criteria that no longer exist anywhere: reads give no items and
// reopen needs new criteria.

/** A decoded cell is trimmed, so a cell that is only the English tail has lost the tail's leading space. */
const endsWithTail = (cell: string, tail: string) => cell.trimEnd().endsWith(tail) || cell.trim() === tail.trim();

/** The vocabulary whose moved-cell tail `cell` ends with (round 10: either spelling). */
export const movedSuffixOf = (cell: string): Vocabulary | undefined =>
  Object.values(VOCABULARIES).find(({ movedSuffix }) => endsWithTail(cell, movedSuffix));
export const hasMovedSuffix = (cell: string) => movedSuffixOf(cell) !== undefined;
/** The vocabulary whose lost-cell tail `cell` ends with. */
export const lostSuffixOf = (cell: string): Vocabulary | undefined =>
  Object.values(VOCABULARIES).find(({ lostSuffix }) => endsWithTail(cell, lostSuffix));
export const hasLostSuffix = (cell: string) => lostSuffixOf(cell) !== undefined;

/**
 * Closed ids whose criteria cell moved to the archive file (round 37 §4.3):
 * a `kind=criteria` pointer in the 附录 pointer block AND a single-id closed
 * row whose cell still ends with `（全文已外移）`. A cell rewritten since
 * (by hand; `close --criteria` also drops the pointer) is read as written,
 * the same reading W279 uses. Several pointers for one id stay listed so the
 * reader can say "ambiguous" instead of guessing.
 */
export function archivedCriteriaPointers(ledger: ReturnType<typeof parseLedger>): Map<string, ArchivedPointer[]> {
  const out = new Map<string, ArchivedPointer[]>();
  // Most ledgers have no criteria marker; skip the 附录 scan (it builds masks).
  if (!ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=criteria "))) return out;
  const pointers = archivedPointers(ledger).filter((pointer) => pointer.kind === "criteria");
  if (pointers.length === 0) return out;
  for (const pointer of pointers) {
    const row = ledger.rows.closed.find((candidate) => candidate.ids.length === 1 &&
      candidate.ids[0]!.start === candidate.ids[0]!.end && `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === pointer.id);
    if (!row || !hasMovedSuffix(row.criteria)) continue;
    out.set(pointer.id, [...(out.get(pointer.id) ?? []), pointer]);
  }
  return out;
}

/** Fingerprint of the exact cell text a record describes. */
export function criteriaCellFingerprint(cell: string): string {
  return createHash("sha256").update(cell, "utf8").digest("hex").slice(0, 16);
}

function payloadValid(items: string[]): boolean {
  return items.length > 0 && items.length <= MAX_ITEMS &&
    items.every((item) => item.trim() !== "" && !/[\r\n]/.test(item)) &&
    Buffer.byteLength(items.join("\n"), "utf8") <= MAX_BYTES;
}

/** Why these items cannot be recorded, or undefined when they fit. */
export function criteriaItemsRecordProblem(items: string[]): string | undefined {
  if (items.length === 0) return "no items to record";
  if (items.length > MAX_ITEMS) return `${items.length} items exceed the record limit of ${MAX_ITEMS}`;
  if (Buffer.byteLength(items.join("\n"), "utf8") > MAX_BYTES) return `items exceed the record limit of ${MAX_BYTES} bytes`;
  if (items.some((item) => item.trim() === "" || /[\r\n]/.test(item))) return "an item is empty or spans lines";
  return undefined;
}

export function serializeCriteriaItemsRecord(id: string, date: string, cell: string, items: string[], explicit = false, vocabulary: Vocabulary): string[] {
  const parsed = parseId(id);
  if (!parsed || idText(parsed) !== id) throw new Error("Invalid criteria items id");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid criteria items date");
  if (!payloadValid(items)) throw new Error("Invalid criteria items payload");
  const fence = fenceFor(items);
  return [
    `### ${qualified(vocabulary, `${vocabulary.criteriaRecord} #${id}`, date)}`,
    `<!-- issuemd:criteria-items:v${explicit ? 2 : 1} id=${id} cell=${criteriaCellFingerprint(cell)} lines=${items.length} -->`,
    fence, ...items, fence, endMarker,
  ];
}

const readFrame = (lines: string[], line: number, count: number) => readFencedPayload(lines, line, count, endMarker, payloadValid);

/**
 * Every well-formed record in the visible appendix. Malformed or hidden
 * records are reported, never repaired: a write verb must not guess.
 */
export function inventoryCriteriaItemsRecords(ledger: ReturnType<typeof parseLedger>): {
  records: CriteriaItemsRecord[];
  problems: CriteriaItemsProblem[];
} {
  const { lines } = ledger;
  const { appendices, masks } = archiveInventory(ledger);
  const hidden = (line: number) => contentHidden(masks, line - 1);
  const inAppendix = (line: number) => appendices.some(({ line_start, line_end }) =>
    line > line_start && line <= line_end);
  const records: CriteriaItemsRecord[] = [];
  const problems: CriteriaItemsProblem[] = [];
  const seen = new Map<string, number>();

  for (let index = 0; index < lines.length; index++) {
    const lineNo = index + 1;
    const text = lines[index]!;
    if (hidden(lineNo)) {
      if (markerSignature.test(text) && inAppendix(lineNo)) {
        problems.push({ line: lineNo, message: "criteria items marker is hidden inside a literal block" });
      }
      continue;
    }
    const head = heading.exec(text);
    if (head) {
      const id = head[1]!;
      const next = lines[index + 1] ?? "";
      const match = marker.exec(next);
      if (!match || idText(parseId(match[1]!)!) !== id) {
        // A record heading with no usable marker line is damage, not prose:
        // silently skipping it would let reopen edit around a broken record.
        if (inAppendix(lineNo)) problems.push({ line: lineNo, id, message: "criteria items heading has no valid marker line" });
        continue;
      }
      const frame = readFrame(lines, index + 1, Number(match[3]));
      if (!frame) {
        problems.push({ line: lineNo, id, message: "criteria items record frame is malformed" });
        continue;
      }
      if (!inAppendix(lineNo)) {
        problems.push({ line: lineNo, id, message: `criteria items record is outside ${sectionName(ledger, "appendix")}` });
        continue;
      }
      if (seen.has(id)) {
        problems.push({ line: lineNo, id, message: `duplicate criteria items record (first at L${seen.get(id)})` });
        continue;
      }
      seen.set(id, lineNo);
      // A frame owns the blank separators the writer puts around it: the one
      // before its heading and the one after its end marker, and only while
      // they are blank. Claiming both makes close -> reopen -> close byte
      // stable; claiming only the trailing one leaked a blank per cycle
      // (second independent review of #169).
      const trailing = lines[frame.end] === "" ? frame.end + 1 : frame.end;
      const removeStart = lineNo > 1 && lines[lineNo - 2] === "" ? lineNo - 1 : lineNo;
      records.push({
        id, cell: match[2]!, lines: frame.payload.length, items: frame.payload, ...(next.startsWith("<!-- issuemd:criteria-items:v2 ") ? { explicit: true } : {}),
        start: lineNo, end: frame.end, removeStart, removeEnd: trailing,
      });
      index = frame.end - 1;
      continue;
    }
    if (markerSignature.test(text) && inAppendix(lineNo)) {
      problems.push({ line: lineNo, message: "criteria items marker without its heading" });
    }
  }
  return { records, problems };
}

/**
 * A record frame carried verbatim in a criteria archive frame's payload
 * (round 37 §3: heading through end marker, nothing else), or undefined when
 * the lines are not exactly one well-formed record.
 */
export function criteriaItemsRecordFromLines(lines: string[]): Pick<CriteriaItemsRecord, "id" | "cell" | "items" | "explicit"> | undefined {
  const head = heading.exec(lines[0] ?? "");
  const match = marker.exec(lines[1] ?? "");
  if (!head || !match || match[1] !== head[1]) return undefined;
  const frame = readFrame(lines, 1, Number(match[3]));
  if (!frame || frame.end !== lines.length) return undefined;
  return { id: head[1]!, cell: match[2]!, items: frame.payload, ...(lines[1]!.startsWith("<!-- issuemd:criteria-items:v2 ") ? { explicit: true } : {}) };
}

/** The record that describes this exact closed cell, if any. */
export function criteriaItemsRecordFor(
  inventory: ReturnType<typeof inventoryCriteriaItemsRecords>,
  id: string,
  cell: string,
): CriteriaItemsRecord | undefined {
  const fingerprint = criteriaCellFingerprint(cell);
  return inventory.records.find((record) => record.id === id && record.cell === fingerprint);
}
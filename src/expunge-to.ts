import { isAbsolute } from "node:path";
import { formatIdRanges, idMarkerRecords, parseIdRanges, type parseLedger } from "./ledger.js";
import { fencedLines, inlineCodeRanges, inlineCodeSpanEnds, isEscapedMarkdownChar, rawHtmlBlockEnd } from "./scan.js";

type Ledger = Pick<ReturnType<typeof parseLedger>, "lines" | "sections">;

/**
 * Which preamble lines may hold a record, by the one visibility rule read and
 * write share: fenced and raw-HTML lines are examples; a line inside an HTML
 * comment a previous line opened is hidden, but a line that itself opens an
 * unterminated comment stays visible (a record is malformed metadata, not an
 * example). Inline and cross-line code spans hide their delimiters.
 */
function preambleVisibility(ledger: Ledger, end: number): { visible: boolean[]; insertable: boolean[] } {
  const lines = ledger.lines.slice(0, end);
  const fences = fencedLines(lines, true);
  const candidates = inlineCodeSpanEnds(lines, fences);
  let code: { line: number; end: number } | undefined;
  let inComment = false;
  let rawEnd: RegExp | "blank" | undefined;
  const visible: boolean[] = [];
  const insertable: boolean[] = [];
  for (const [index, text] of lines.entries()) {
    if (code && index > code.line) code = undefined;
    // Before a blank that ends a raw block is still inside that block.
    insertable[index] = !inComment && rawEnd === undefined && !code && !fences[index];
    if (rawEnd === "blank" && /^[ \t]*$/.test(text)) rawEnd = undefined;
    if (rawEnd !== undefined) {
      if (rawEnd !== "blank" && rawEnd.test(text)) rawEnd = undefined;
      visible[index] = false;
      continue;
    }
    if (!inComment && fences[index]) {
      visible[index] = false;
      continue;
    }
    if (!inComment && !code) {
      const html = rawHtmlBlockEnd(text);
      if (html !== undefined) {
        rawEnd = html ?? undefined;
        visible[index] = false;
        continue;
      }
    }
    const first = text.search(/\S/);
    const cursor = code ? (code.line === index ? code.end : text.length) : 0;
    visible[index] = !inComment && !(code && first >= 0 && first < cursor);
    // Preserve the local metadata scan's treatment of a same-line backticked
    // comment delimiter. A span that crosses lines can only start in prose.
    let quoted: [number, number][] | undefined;
    for (const token of text.matchAll(/`+|<!--|-->/g)) {
      const at = token.index!;
      if (at < cursor || (code?.line === index && at < code.end) || (code && code.line > index)) continue;
      const delimiter = token[0];
      if (delimiter.startsWith("`")) {
        if (!inComment) code = candidates.get(index)?.get(at);
      } else if (!isEscapedMarkdownChar(text, at)) {
        if (inComment && (quoted ??= inlineCodeRanges(text)).some(([start, stop]) => start <= at && at < stop)) continue;
        inComment = delimiter === "<!--";
      }
    }
  }
  insertable[end] = !inComment && rawEnd === undefined;
  return { visible, insertable };
}
export type ExpungeRecord = { ids: number[]; path: string };
const PREFIX = /^ {0,3}<!-- issuemd:expunged-to:/;
const RECORD = /^ {0,3}<!-- issuemd:expunged-to: (\S+) path="([^"<>\p{Cc}\u2028\u2029]+)" -->[ \t]*$/u;

export function encodeExpungeTo({ ids, path }: ExpungeRecord): string {
  const encoded = path.replace(/[%"<>\p{Cc}\u2028\u2029]/gu, (character) => encodeURIComponent(character));
  return `<!-- issuemd:expunged-to: ${formatIdRanges(ids)} path="${encoded}" -->`;
}

export function decodeExpungeTo(line: string): ExpungeRecord | undefined {
  const match = RECORD.exec(line);
  if (!match) return undefined;
  const ids = parseIdRanges(match[1]!);
  if (!ids) return undefined;
  try {
    const path = decodeURIComponent(match[2]!);
    if (!isAbsolute(path) && !path.includes("\0")) return { ids, path };
  } catch {
    // A stray percent sign or an invalid UTF-8 escape makes the record unreadable.
  }
  return undefined;
}

const preambleEnd = (ledger: Ledger) => (ledger.sections.find((section) => section.level === 2)?.line_start ?? ledger.lines.length + 1) - 1;

/** Scan the whole preamble. A skipped marker can sit between the id marker and these records. */
export function inventoryExpungeTo(ledger: Ledger): { records: (ExpungeRecord & { line: number })[]; notes: string[] } {
  return readPreamble(ledger, preambleEnd(ledger));
}

function readPreamble(ledger: Ledger, end: number, scanned?: ReturnType<typeof preambleVisibility>) {
  const records: (ExpungeRecord & { line: number })[] = [];
  const notes: string[] = [];
  const preamble = ledger.lines.slice(0, end);
  if (!preamble.some((text) => PREFIX.test(text))) return { records, notes };
  const { visible } = scanned ?? preambleVisibility(ledger, end);
  for (const [index, text] of preamble.entries()) {
    const line = index + 1;
    if (!PREFIX.test(text) || !visible[index]) continue;
    const record = decodeExpungeTo(text);
    if (record) records.push({ ...record, line });
    else notes.push(`L${line}: expunged-to record is malformed (destination not recorded)`);
  }
  return { records, notes };
}

export function expungeRecords(ledger: Ledger): ExpungeRecord[] {
  return inventoryExpungeTo(ledger).records.map(({ ids, path }) => ({ ids, path }));
}

export function expungedDestination(ledger: Ledger, id: number): { path?: string; suffix: string; notes: string[] } {
  const { records, notes } = inventoryExpungeTo(ledger);
  const path = records.find(({ ids }) => ids.includes(id))?.path;
  return { path, notes, suffix: path === undefined ? " (destination not recorded)" : ` (moved to ${path})` };
}

/** `ledger` describes the preamble of `lines`, including the updated expunged marker. */
export function setExpungeTo(lines: string[], ledger: Ledger, record: ExpungeRecord): string[] {
  const end = preambleEnd(ledger);
  const scanned = preambleVisibility(ledger, end);
  const { records } = readPreamble(ledger, end, scanned);
  const moved = new Set(record.ids);
  const destination = records.find(({ path }) => path === record.path);
  const ids = records.filter(({ path }) => path === record.path).flatMap(({ ids }) => ids);
  const updated = encodeExpungeTo({ path: record.path, ids: [...record.ids, ...ids] });
  const out = [...lines];
  let markerLine = idMarkerRecords(ledger, "expunged")[0]?.line ?? end;
  if (!destination) {
    const { insertable } = scanned;
    // Legacy id markers can sit inside a raw HTML block. Put a new record
    // at the end of the preamble, or before anything that still masks it.
    if (!insertable[markerLine]) {
      markerLine = end;
      while (markerLine > 0 && !insertable[markerLine]) markerLine--;
    }
  }
  let insertion = markerLine;
  for (const previous of records.reverse()) {
    if (previous.path === record.path) {
      if (previous === destination) out[previous.line - 1] = updated;
      else out.splice(previous.line - 1, 1);
      continue;
    }
    const remaining = previous.ids.filter((id) => !moved.has(id));
    if (remaining.length === previous.ids.length) continue;
    if (remaining.length > 0) out[previous.line - 1] = encodeExpungeTo({ path: previous.path, ids: remaining });
    else {
      out.splice(previous.line - 1, 1);
      if (previous.line <= markerLine) insertion--;
    }
  }
  if (!destination) out.splice(insertion, 0, updated);
  return out;
}

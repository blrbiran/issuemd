import { isAbsolute } from "node:path";
import { archiveMasks, formatIdRanges, idMarkerRecords, parseIdRanges, type parseLedger } from "./ledger.js";
import { inlineCodeRanges, isEscapedMarkdownChar } from "./scan.js";

type Ledger = Pick<ReturnType<typeof parseLedger>, "lines" | "sections" | "visible">;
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

/** Scan the whole preamble. A skipped marker can sit between the id marker and these records. */
export function inventoryExpungeTo(ledger: Ledger): { records: (ExpungeRecord & { line: number })[]; notes: string[] } {
  const records: (ExpungeRecord & { line: number })[] = [];
  const notes: string[] = [];
  const end = ledger.sections.find((section) => section.level === 2)?.line_start ?? ledger.lines.length + 1;
  const preamble = ledger.lines.slice(0, end - 1);
  if (!preamble.some((text) => PREFIX.test(text))) return { records, notes };
  const { fenced, rawHtml } = archiveMasks(ledger.lines);
  let inComment = false;
  const hiddenByComment = preamble.map((text, index) => {
    // Only a line that continues a comment already open at its start is
    // hidden. A line whose own trailing text opens an unterminated comment
    // stays visible: a record is malformed metadata, not an example.
    const continuation = inComment;
    if (!continuation && (fenced[index] || rawHtml[index])) return false;
    if (!/<!--|-->/.test(text)) return continuation;
    const code = inlineCodeRanges(text);
    for (const delimiter of text.matchAll(/<!--|-->/g)) {
      const at = delimiter.index!;
      if (code.some(([start, end]) => at >= start && at < end)) continue;
      if (isEscapedMarkdownChar(text, at)) continue;
      inComment = delimiter[0] === "<!--";
    }
    return continuation;
  });
  for (const [index, text] of preamble.entries()) {
    const line = index + 1;
    if (!ledger.visible.has(line) || !PREFIX.test(text)) continue;
    if (fenced[index] || rawHtml[index] || hiddenByComment[index]) continue;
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
  const { records } = inventoryExpungeTo(ledger);
  const moved = new Set(record.ids);
  const destination = records.find(({ path }) => path === record.path);
  const ids = records.filter(({ path }) => path === record.path).flatMap(({ ids }) => ids);
  const updated = encodeExpungeTo({ path: record.path, ids: [...record.ids, ...ids] });
  const out = [...lines];
  const preambleEnd = (ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1) - 1;
  let markerLine = idMarkerRecords(ledger, "expunged")[0]?.line ?? preambleEnd;
  if (!destination) {
    const { fenced, rawHtml, comments } = archiveMasks(ledger.lines);
    const hidden = (index: number) => fenced[index] || rawHtml[index] || comments[index];
    // Legacy id markers can sit inside a raw HTML block. Put a new record
    // at the end of the preamble, or before anything that still masks it.
    if (hidden(markerLine - 1)) {
      markerLine = preambleEnd;
      while (markerLine > 0 && hidden(markerLine - 1) && hidden(markerLine)) markerLine--;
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

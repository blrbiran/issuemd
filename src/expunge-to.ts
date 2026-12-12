import { readSync, realpathSync } from "node:fs";
import { ArchiveFileLines } from "./archive-file-lines.js";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { withRegularFileNoFollow } from "./io.js";
import { IdSet, parseId, parseIds, type IdSpan } from "./issue-id.js";
import { COLUMNS, formatIdRanges, idMarkerRecords, mappingFor, parseIdRanges, splitCells, type parseLedger } from "./ledger.js";
import { closesTopLevelFence, fencedLines, inlineCodeRanges, inlineCodeSpanEnds, isEscapedMarkdownChar, openTopLevelFence, rawHtmlBlockEnd } from "./scan.js";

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
type ExpungeRecord = { ids: number[]; path: string };
const PREFIX = /^ {0,3}<!-- issuemd:expunged-to:/;
const RECORD = /^ {0,3}<!-- issuemd:expunged-to: (\S+) path="([^"<>\p{Cc}\u2028\u2029]+)" -->[ \t]*$/u;

function encodeExpungeTo({ ids, path }: ExpungeRecord): string {
  const encoded = path.replace(/[%"<>\p{Cc}\u2028\u2029]/gu, (character) => encodeURIComponent(character));
  return `<!-- issuemd:expunged-to: ${formatIdRanges(ids)} path="${encoded}" -->`;
}

function decodeExpungeTo(line: string): ExpungeRecord | undefined {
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

type ExpungeToInventory = {
  records: (ExpungeRecord & { line: number })[];
  notes: string[];
  /** Zero-based insertion position in the same snapshot as `records`. */
  insertion: number;
};

/** Inventory the real destinations and the safe insertion point in one scan. */
export function inventoryExpungeTo(ledger: Ledger): ExpungeToInventory {
  const end = preambleEnd(ledger);
  const preamble = ledger.lines.slice(0, end);
  const { visible, insertable } = preambleVisibility(ledger, end);
  const records: ExpungeToInventory["records"] = [];
  const notes: string[] = [];
  for (const [index, text] of preamble.entries()) {
    if (!PREFIX.test(text) || !visible[index]) continue;
    const line = index + 1;
    const record = decodeExpungeTo(text);
    if (record) records.push({ ...record, line });
    else notes.push(`L${line}: expunged-to record is malformed (destination not recorded)`);
  }
  let insertion = idMarkerRecords({ lines: preamble, sections: [] }, "expunged")[0]?.line ?? end;
  if (!insertable[insertion]) {
    // If the marker sits inside a literal block, move to a visible boundary.
    insertion = end;
    while (insertion > 0 && !insertable[insertion]) insertion--;
  }
  return { records, notes, insertion };
}


const EXPORT_HEADING = "# Expunged rows from ";

type ExportInspection = { exists: boolean; problem?: string; rows?: number };

/** Canonical singleton or spans that cannot be attributed to one exported id. */
function exportedRowIds(cell: string | undefined): string | IdSpan[] | undefined {
  if (cell == null) return undefined;
  if (/^[1-9]\d*$/.test(cell) && Number.isSafeInteger(Number(cell))) return cell;
  const spans = parseIds(cell);
  const id = spans?.[0];
  return spans?.length === 1 && id && !id.suffix && id.start === id.end ? String(id.start) : spans;
}

/** Only prove a count for the generated table, never for a look-alike farther down. */
function generatedRows(lines: string[]): number | undefined {
  const header = lines[2]?.startsWith("|") ? splitCells(lines[2]) : [];
  const separator = lines[3]?.startsWith("|") ? splitCells(lines[3]) : [];
  if (lines[1] !== "" || header.length !== COLUMNS.closed.length || header.some((cell, at) => cell !== COLUMNS.closed[at]) ||
      separator.length !== header.length || !separator.every((cell) => /^:?-+:?$/.test(cell))) return undefined;
  const rows = new Set<string>();
  for (let at = 4; at < lines.length; at++) {
    const line = lines[at]!;
    if (line === "") return rows.size;
    const cells = line.startsWith("|") ? splitCells(line) : [];
    const id = exportedRowIds(cells[0]);
    if (cells.length !== header.length || typeof id !== "string" || rows.has(id)) return undefined;
    rows.add(id);
  }
  // A prefix without a complete separator line is not a complete table.
  return undefined;
}

/** Validate type and owner, with an optional bounded generated-table inventory. */
export function inspectExpungeTarget(path: string, ledgerName: string, countRows = false): ExportInspection {
  try {
    const result = withRegularFileNoFollow(path, (fd): ExportInspection => {
      const buf = Buffer.allocUnsafe(countRows ? 256 * 1024 : 4096);
      let used = 0;
      while (used < buf.length) {
        const read = readSync(fd, buf, used, buf.length - used, used);
        if (read === 0) break;
        used += read;
      }
      const lines = buf.subarray(0, used).toString("utf8").split(/\r?\n/);
      const first = lines[0]!;
      if (!first.startsWith(EXPORT_HEADING)) return { exists: true };
      const owner = first.slice(EXPORT_HEADING.length);
      if (owner !== ledgerName) return /[\r\n]/.test(ledgerName) ? { exists: true } :
        { exists: true, problem: `names ledger '${owner}', not '${ledgerName}'` };
      if (!countRows) return { exists: true };
      // Drop the possibly incomplete final line, even if it happens to look
      // like a row. At verified EOF an LF also terminates the generated table.
      if (used === buf.length) lines.pop();
      const rows = generatedRows(lines);
      return { exists: true, ...(rows != null ? { rows } : {}) };
    });
    return result ?? { exists: false };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { exists: false };
    return { exists: true, problem: code === "ENOTREG" ? "is not a regular file" : "could not be verified as a readable regular file" };
  }
}

type ExportSearchResult = { status: "searched" | "missing" } | { status: "skipped"; reason: string };

/** Search only rows and generated attachments owned by the recorded ids. */
export function visitExpungeExport(
  path: string,
  ledgerName: string,
  ids: ReadonlySet<string>,
  visit: (text: string, line: number, id: string) => void,
): ExportSearchResult {
  try {
    return withRegularFileNoFollow(path, (fd, stat): ExportSearchResult => {
      const cursor = new ArchiveFileLines(fd, stat.size);
      let line = 0;
      const next = () => {
        line++;
        return cursor.next()?.text;
      };
      if (next() !== `${EXPORT_HEADING}${ledgerName}`) return { status: "skipped", reason: "export owner could not be verified" };
      const blank = next();
      const header = splitCells(next() ?? "");
      const separator = splitCells(next() ?? "");
      const columns = mappingFor(header, header.length);
      if (blank !== "" || columns === undefined || columns.status === undefined ||
          separator.length !== header.length || !separator.every((cell) => /^:?-+:?$/.test(cell))) {
        return { status: "skipped", reason: "invalid generated export table" };
      }
      const found = new Set<string>();
      let wanted: IdSet | undefined;
      let text = next();
      while (text?.trimStart().startsWith("|")) {
        const cells = splitCells(text);
        const id = exportedRowIds(cells[columns.id]);
        if (Array.isArray(id)) {
          wanted ??= new IdSet([...ids].map((key) => parseId(key)!));
          if (id.some((span) => wanted!.has(span))) return { status: "skipped", reason: "a recorded id is also held by a range or shared export row" };
        } else if (id !== undefined && ids.has(id)) {
          if (cells.length !== header.length || found.has(id)) return { status: "skipped", reason: "invalid or duplicate recorded row" };
          found.add(id);
          visit(text, line, id);
        }
        text = next();
      }
      if (found.size !== ids.size) return { status: "skipped", reason: "recorded rows are missing from the export" };
      let owner: string | undefined;
      let fence: ReturnType<typeof openTopLevelFence>;
      let payloadOwner: string | undefined;
      let htmlEnd: RegExp | "blank" | undefined;
      for (; text !== undefined; text = next()) {
        if (fence !== undefined) {
          if (closesTopLevelFence(text, fence)) fence = undefined;
          else if (payloadOwner !== undefined) visit(text, line, payloadOwner);
          continue;
        }
        if (htmlEnd !== undefined) {
          if (htmlEnd === "blank" ? /^[ \t]*$/.test(text) : htmlEnd.test(text)) htmlEnd = undefined;
          continue;
        }
        const html = /^ {0,3}<!--/.test(text) ? (text.includes("-->") ? null : /-->/) : rawHtmlBlockEnd(text);
        if (html !== undefined) {
          owner = undefined;
          htmlEnd = html ?? undefined;
          continue;
        }
        if (text === "") continue;
        const heading = /^## Attachments of #([1-9]\d*)$/.exec(text);
        if (heading) {
          owner = found.has(heading[1]!) ? heading[1] : undefined;
          continue;
        }
        fence = openTopLevelFence(text);
        payloadOwner = fence && /^`{3,}$/.test(text) ? owner : undefined;
        if (payloadOwner === undefined) owner = undefined;
      }
      if (fence !== undefined && payloadOwner !== undefined) return { status: "skipped", reason: "unterminated export attachment" };
      if (cursor.encodingFacts().encoding !== "ok") return { status: "skipped", reason: "unsupported export encoding" };
      return { status: "searched" };
    }) ?? { status: "missing" };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { status: "missing" };
    return { status: "skipped", reason: code === "ENOTREG" ? "is not a regular file" : "could not be read" };
  }
}

/** The alternate location users get by interpreting a marker from the path they typed. */
export function differentExpungeAliasPath(file: string, target: string, recorded: string): string | undefined {
  const alternate = resolve(dirname(resolve(file)), recorded);
  if (alternate === target) return undefined;
  try {
    if (join(realpathSync(dirname(alternate)), basename(alternate)) === target) return undefined;
  } catch {
    // The alternate location may not exist. The recorded destination still
    // resolves from the real ledger directory.
  }
  return alternate;
}

export function expungedDestination(ledger: Ledger, id: number): { path?: string; suffix: string; notes: string[] } {
  const { records, notes } = inventoryExpungeTo(ledger);
  const path = records.find(({ ids }) => ids.includes(id))?.path;
  return { path, notes, suffix: path === undefined ? " (destination not recorded)" : ` (moved to ${path})` };
}

/** Rewrite only record lines identified by the inventory of these exact lines. */
export function setExpungeTo(lines: string[], { records, insertion: markerLine }: ExpungeToInventory, record: ExpungeRecord): string[] {
  const moved = new Set(record.ids);
  const destination = records.find(({ path }) => path === record.path);
  const ids = records.filter(({ path }) => path === record.path).flatMap(({ ids }) => ids);
  const updated = encodeExpungeTo({ path: record.path, ids: [...record.ids, ...ids] });
  const out = [...lines];
  let insertion = markerLine;
  for (const previous of [...records].reverse()) {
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

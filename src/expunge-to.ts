import { readSync, realpathSync } from "node:fs";
import { ArchiveFileLines } from "./archive-file-lines.js";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { withRegularFileNoFollow } from "./io.js";
import { exactKey, IdSet, idText, parseExactId, parseId, parseIds, type IdSpan } from "./issue-id.js";
import { boundedRetirementList, COLUMNS, idMarkerRecords, mappingFor, parseRetirementIds, retirementId, splitCells, type RetirementId, type parseLedger } from "./ledger.js";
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
type ExpungeRecord = { ids: RetirementId[]; path: string };
const PREFIX = /^ {0,3}<!-- issuemd:expunged-to:/;
const RECORD = /^ {0,3}<!-- issuemd:expunged-to: (\S+) path="([^"<>\p{Cc}\u2028\u2029]+)" -->[ \t]*$/u;

function encodeExpungeTo({ ids, path }: ExpungeRecord): string | undefined {
  const formatted = boundedRetirementList(ids);
  if (!formatted) return undefined;
  const encoded = path.replace(/[%"<>\p{Cc}\u2028\u2029]/gu, (character) => encodeURIComponent(character));
  return `<!-- issuemd:expunged-to: ${formatted} path="${encoded}" -->`;
}

function decodeExpungeTo(line: string): ExpungeRecord | undefined {
  const match = RECORD.exec(line);
  if (!match) return undefined;
  const ids = parseRetirementIds(match[1]!);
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
const destinationCache = new WeakMap<readonly string[], ExpungeToInventory>();

export function inventoryExpungeTo(ledger: Ledger): ExpungeToInventory {
  const cached = destinationCache.get(ledger.lines);
  if (cached) return cached;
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
  let insertion = idMarkerRecords(ledger, "expunged")[0]?.line ?? end;
  if (!insertable[insertion]) {
    // If the marker sits inside a literal block, move to a visible boundary.
    insertion = end;
    while (insertion > 0 && !insertable[insertion]) insertion--;
  }
  const inventory = { records, notes, insertion };
  destinationCache.set(ledger.lines, inventory);
  return inventory;
}


const EXPORT_HEADING = "# Expunged rows from ";

type ExportInspection = { exists: boolean; problem?: string; rows?: number };

/** Canonical singleton or spans that cannot be attributed to one exported id. */
export function exportedRowIds(cell: string | undefined): string | IdSpan[] | undefined {
  if (cell == null) return undefined;
  const spans = parseIds(cell);
  const id = spans?.[0];
  return spans?.length === 1 && id && id.start === id.end ? idText(id) : spans;
}

/** Probe only the generated table, with no claims about bytes beyond the read bound. */
function generatedTable(lines: string[], countRows: boolean, suffixIds: ReadonlySet<string> | undefined): Pick<ExportInspection, "rows" | "problem"> {
  const header = lines[2]?.startsWith("|") ? splitCells(lines[2]) : [];
  const separator = lines[3]?.startsWith("|") ? splitCells(lines[3]) : [];
  if (lines[1] !== "" || header.length !== COLUMNS.closed.length || header.some((cell, at) => cell !== COLUMNS.closed[at]) ||
      separator.length !== header.length || !separator.every((cell) => /^:?-+:?$/.test(cell))) return {};
  const rows = new Set<string>();
  const found = new Set<string>();
  const expected = suffixIds && new IdSet([...suffixIds].map((id) => parseId(id)!));
  let countable = countRows;
  for (let at = 4; at < lines.length; at++) {
    const line = lines[at]!;
    if (line === "") {
      if (suffixIds && found.size !== suffixIds.size) return { problem: "is missing a recorded suffix row" };
      return countable ? { rows: rows.size } : {};
    }
    const cells = line.trimStart().startsWith("|") ? splitCells(line) : [];
    const id = exportedRowIds(cells[0]);
    if (Array.isArray(id) && expected && id.some((span) => expected.has(span))) return { problem: "holds a recorded suffix id in a shared export row" };
    if (typeof id === "string" && suffixIds?.has(id)) {
      if (cells.length !== header.length || found.has(id)) return { problem: "has an invalid or duplicate recorded suffix row" };
      found.add(id);
    }
    if (cells.length !== header.length || typeof id !== "string" || rows.has(id) || !line.startsWith("|")) countable = false;
    else if (countable) rows.add(id);
  }
  return {};
}

/** Validate type and owner, with an optional bounded generated-table inventory. */
export function inspectExpungeTarget(path: string, ledgerName: string, countRows = false, suffixIds?: ReadonlySet<string>): ExportInspection {
  try {
    const result = withRegularFileNoFollow(path, (fd): ExportInspection => {
      const probeTable = countRows || suffixIds !== undefined;
      const buf = Buffer.allocUnsafe(probeTable ? 256 * 1024 : 4096);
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
      if (!probeTable) return { exists: true };
      // Drop the possibly incomplete final line, even if it happens to look
      // like a row. At verified EOF an LF also terminates the generated table.
      if (used === buf.length) lines.pop();
      return { exists: true, ...generatedTable(lines, countRows, suffixIds) };
    });
    return result ?? { exists: false };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { exists: false };
    return { exists: true, problem: code === "ENOTREG" ? "is not a regular file" : "could not be verified as a readable regular file" };
  }
}

/** Recognize the generated attachment heading for one canonical exact ID. */
export function exportAttachmentOwner(line: string): string | undefined {
  const text = /^## Attachments of #(\S+)$/.exec(line)?.[1];
  const parsed = text === undefined ? undefined : parseExactId(text);
  return parsed && exactKey(parsed) === text ? text : undefined;
}

export const exportHtmlEnd = (line: string): RegExp | "blank" | null | undefined =>
  /^ {0,3}<!--/.test(line) ? (line.includes("-->") ? null : /-->/) : rawHtmlBlockEnd(line);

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
      const attached = new Set<string>();
      const mixedExport = [...ids].some((id) => /[a-z]$/.test(id));
      let owner: string | undefined;
      let exactAttachment = false;
      let hasChunk = false;
      let fence: ReturnType<typeof openTopLevelFence>;
      let payloadOwner: string | undefined;
      let htmlEnd: RegExp | "blank" | undefined;
      for (; text !== undefined; text = next()) {
        if (fence !== undefined) {
          if (closesTopLevelFence(text, fence)) {
            fence = undefined;
            if (payloadOwner !== undefined) hasChunk = true;
          }
          else if (payloadOwner !== undefined) visit(text, line, payloadOwner);
          continue;
        }
        if (htmlEnd !== undefined) {
          if (htmlEnd === "blank" ? /^[ \t]*$/.test(text) : htmlEnd.test(text)) htmlEnd = undefined;
          continue;
        }
        if (text === "") continue;
        const heading = exportAttachmentOwner(text);
        if (heading !== undefined) {
          if (exactAttachment && !hasChunk) return { status: "skipped", reason: "invalid recorded attachment" };
          owner = found.has(heading) ? heading : undefined;
          exactAttachment = owner !== undefined && mixedExport;
          hasChunk = false;
          if (owner !== undefined && exactAttachment) {
            if (attached.has(owner)) return { status: "skipped", reason: "duplicate recorded attachment" };
            attached.add(owner);
          }
          continue;
        }
        const html = exportHtmlEnd(text);
        fence = openTopLevelFence(text);
        payloadOwner = fence && /^`{3,}$/.test(text) ? owner : undefined;
        if (payloadOwner !== undefined) continue;
        if (exactAttachment && (!hasChunk || !/^##? /.test(text))) {
          return { status: "skipped", reason: "invalid recorded attachment" };
        }
        owner = undefined;
        exactAttachment = false;
        htmlEnd = html ?? undefined;
      }
      if (fence !== undefined && payloadOwner !== undefined) return { status: "skipped", reason: "unterminated export attachment" };
      if (exactAttachment && !hasChunk) return { status: "skipped", reason: "invalid recorded attachment" };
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

export function expungedDestination(ledger: Ledger, id: string): { path?: string; suffix: string; notes: string[] } {
  const { records, notes } = inventoryExpungeTo(ledger);
  const exact = parseExactId(id);
  const path = exact && records.find(({ ids }) => ids.includes(retirementId(exact)))?.path;
  return { path, notes, suffix: path === undefined ? " (destination not recorded)" : ` (moved to ${path})` };
}

/** Rewrite only record lines identified by the inventory of these exact lines. */
export function setExpungeTo(lines: string[], { records, insertion: markerLine }: ExpungeToInventory, record: ExpungeRecord): string[] | undefined {
  const moved = new Set(record.ids);
  let destination: ExpungeToInventory["records"][number] | undefined;
  const ids = new Set(record.ids);
  for (const previous of records) {
    if (previous.path !== record.path) continue;
    destination ??= previous;
    for (const id of previous.ids) ids.add(id);
  }
  const updated = encodeExpungeTo({ path: record.path, ids: [...ids] });
  if (updated === undefined) return undefined;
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
    if (remaining.length > 0) {
      const updated = encodeExpungeTo({ path: previous.path, ids: remaining });
      if (updated === undefined) return undefined;
      out[previous.line - 1] = updated;
    } else {
      out.splice(previous.line - 1, 1);
      if (previous.line <= markerLine) insertion--;
    }
  }
  if (!destination) out.splice(insertion, 0, updated);
  return out;
}

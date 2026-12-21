import { lstatSync, readSync, realpathSync } from "node:fs";
import { ArchiveFileLines } from "./archive-file-lines.js";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { withRegularFileNoFollow } from "./io.js";
import { encodeExportProofGroup, inventoryExportProofs, isExportProofLine, type ExportProofGroup, type ExportProofInventory } from "./expunge-routes.js";
import { exactKey, IdSet, idText, parseExactId, parseId, parseIds, type IdSpan } from "./issue-id.js";
import { boundedRetirementList, highWaterRecords, idMarkerRecords, mappingFor, parseRetirementIds, retirementId, splitCells, type RetirementId, type parseLedger } from "./ledger.js";
import type { StatusClass } from "./statuses.js";
import { closesTopLevelFence, commentBlockEnd, commentEnd, startsCommentBlock, fencedLines, inlineCodeRanges, inlineCodeSpanEnds, isEscapedMarkdownChar, openTopLevelFence, rawHtmlBlockEnd } from "./scan.js";

type Ledger = ReturnType<typeof parseLedger>;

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
    for (const token of text.matchAll(/`+|<!--|--!?>/g)) {
      const at = token.index!;
      if (at < cursor || (code?.line === index && at < code.end) || (code && code.line > index)) continue;
      const delimiter = token[0];
      if (delimiter.startsWith("`")) {
        if (!inComment) code = candidates.get(index)?.get(at);
      } else if (!isEscapedMarkdownChar(text, at)) {
        if (inComment && (quoted ??= inlineCodeRanges(text)).some(([start, stop]) => start <= at && at < stop)) continue;
        // `<!-->` / `<!--->` close inside their own opener (commentEnd): the
        // token scan never sees that `-->`, so they change nothing.
        const empty = delimiter === "<!--" && !inComment ? commentEnd(text, at) : -1;
        if (empty > 0 && empty <= at + 6) continue;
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

/** Put newly emitted retirement metadata outside prose, code, and raw HTML examples. */
export function exposeNewRetirement(ledger: Ledger, includesHighWater: boolean): string[] {
  const marker = idMarkerRecords(ledger, "expunged").find(({ owned }) => owned);
  const end = preambleEnd(ledger);
  const { visible, insertable } = preambleVisibility(ledger, end);
  if (!marker || visible[marker.line - 1]) return ledger.lines;
  const water = includesHighWater ? highWaterRecords(ledger).find(({ owned }) => owned) : undefined;
  const start = water?.line === marker.line - 1 ? water.line - 1 : marker.line - 1;
  let insertion = end;
  while (insertion > 0 && !insertable[insertion]) insertion--;
  const lines = ledger.lines.slice();
  const metadata = lines.splice(start, marker.line - start);
  lines.splice(insertion >= marker.line ? insertion - metadata.length : insertion, 0, ...metadata);
  return lines;
}

type ExpungeToInventory = ExportProofInventory & {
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
  const proofLines: { text: string; line: number }[] = [];
  for (const [index, text] of preamble.entries()) {
    if (!visible[index]) continue;
    const line = index + 1;
    if (isExportProofLine(text)) {
      proofLines.push({ text, line });
      continue;
    }
    if (!PREFIX.test(text)) continue;
    const record = decodeExpungeTo(text);
    if (record) records.push({ ...record, line });
    else notes.push(`L${line}: expunged-to record is malformed (destination not recorded)`);
  }
  const marker = idMarkerRecords(ledger, "expunged").find(({ owned }) => owned);
  let insertion = marker?.line ?? end;
  if (!insertable[insertion]) {
    // If the marker sits inside a literal block, move to a visible boundary.
    insertion = end;
    while (insertion > 0 && !insertable[insertion]) insertion--;
  }
  const legacy = new Set<RetirementId>();
  const legacyConflicts: ExportProofInventory["proofErrors"] = [];
  if (proofLines.length) {
    const duplicates = new Set<RetirementId>();
    for (const record of records) for (const id of record.ids) {
      if (legacy.has(id) && !duplicates.has(id)) {
        duplicates.add(id);
        legacyConflicts.push({ line: record.line, id: String(id), message: `#${id}: more than one active legacy export route in a v2 ledger` });
      }
      legacy.add(id);
    }
  }
  const ownedRetirements = new Set(marker && visible[marker.line - 1] ? marker.ids : undefined);
  const proof = inventoryExportProofs(ledger, proofLines, legacy, ownedRetirements);
  const proofErrors = proof.proofErrors.concat(legacyConflicts);
  const inventory = { records, notes, insertion, ...proof, proofErrors };
  destinationCache.set(ledger.lines, inventory);
  return inventory;
}

/** Only v1 destinations not superseded or shadowed by a required proof can be used. */
export function legacyExportRecords({ records, proofGroups, proofErrors, proofRequired }: ExpungeToInventory): ExpungeToInventory["records"] {
  if (proofErrors.some(({ id }) => id === undefined)) return [];
  if (proofRequired.size === 0 && proofGroups.length === 0) return records;
  const blocked = new Set(proofRequired);
  for (const { id } of proofErrors) if (id !== undefined) blocked.add(retirementId(parseExactId(id)!));
  for (const group of proofGroups) for (const { id } of group.proofs) blocked.add(retirementId(parseExactId(id)!));
  return records.flatMap((record) => {
    const ids = record.ids.filter((id) => !blocked.has(id));
    return ids.length ? [{ ...record, ids }] : [];
  });
}

export function historicExportRecords(ledger: Ledger, id: number): { target: string; paths: string[]; targetIds: Set<string> } | { problem: string } {
  const markers = idMarkerRecords(ledger, "expunged").filter(({ owned }) => owned);
  if (markers.length !== 1 || !markers[0]?.ids?.includes(id) ||
      !preambleVisibility(ledger, preambleEnd(ledger)).visible[markers[0].line - 1]) {
    return { problem: "no unique visible retirement record" };
  }
  const { records, notes, proofRequired, proofErrors, proofRoutes } = inventoryExpungeTo(ledger);
  if (proofRequired.has(id)) return { problem: "legacy export repair applies only to an exact retired v1 ID" };
  if (proofErrors.length) return { problem: "no unique valid legacy expunged-to record" };
  const owners = records.filter(({ ids }) => ids.includes(id));
  if (notes.length > 0 || owners.length !== 1) return { problem: "no unique valid expunged-to record" };
  const target = owners[0]!.path;
  const targetIds = new Set(records.filter(({ path }) => path === target).flatMap(({ ids }) => ids.map(String)));
  const paths = new Set([...records.map(({ path }) => path), ...[...proofRoutes.values()].map(({ path }) => path)]);
  return { target, targetIds, paths: [...paths] };
}

const EXPORT_HEADING = "# Expunged rows from ";

type ExportInspection = { exists: boolean; problem?: string; rows?: number; missingIds?: RetirementId[]; rowScan?: "bounded" | "unrecognized"; owner?: string; expectedOwner?: string };

/** Canonical singleton or spans that cannot be attributed to one exported id. */
export function exportedRowIds(cell: string | undefined): string | IdSpan[] | undefined {
  if (cell == null) return undefined;
  const spans = parseIds(cell);
  const id = spans?.[0];
  return spans?.length === 1 && id && id.start === id.end ? idText(id) : spans;
}

/** Probe only the generated table, with no claims about bytes beyond the read bound. */
function generatedTable(lines: string[], countRows: boolean, ids: ReadonlySet<RetirementId> | undefined, bounded: boolean): Pick<ExportInspection, "rows" | "problem" | "missingIds" | "rowScan"> {
  const header = lines[2]?.startsWith("|") ? splitCells(lines[2]) : [];
  const columns = mappingFor(header, header.length);
  const separator = lines[3]?.startsWith("|") ? splitCells(lines[3]) : [];
  if (lines[1] !== "" || !columns || columns.guess || columns.status === undefined ||
      separator.length !== header.length || !separator.every((cell) => /^:?-+:?$/.test(cell))) return { rowScan: "unrecognized" };
  const rows = new Set<string>();
  const keys = ids && new Map([...ids].map((id) => [String(id), id]));
  let expected: IdSet | undefined;
  let countable = countRows;
  let problem: string | undefined;
  const findings = () => problem === undefined ? {} : { problem };
  let at = 4;
  for (; at < lines.length && lines[at]!.trimStart().startsWith("|"); at++) {
    const line = lines[at]!;
    const cells = splitCells(line);
    const id = exportedRowIds(cells[columns.id]);
    if (Array.isArray(id) && keys) {
      expected ??= new IdSet([...keys.keys()].map((id) => parseId(id)!));
      if (id.some((span) => expected!.has(span))) problem ??= "holds a recorded id in a shared export row";
    }
    if (cells.length !== header.length || typeof id !== "string" || rows.has(id) || !line.startsWith("|")) {
      if (typeof id === "string" && keys?.has(id)) problem ??= "has an invalid or duplicate recorded export row";
      countable = false;
    } else rows.add(id);
  }
  if (at >= lines.length && bounded) return { ...findings(), rowScan: "bounded" };
  const count = countable ? { rows: rows.size } : {};
  const missingIds = keys && [...keys].filter(([key]) => !rows.has(key)).map(([, id]) => id);
  return { ...count, ...findings(), ...(missingIds?.length ? { missingIds } : {}) };
}

/** Validate type and owner, with an optional bounded generated-table inventory. */
export function inspectExpungeTarget(path: string, ledgerName: string, countRows = false, ids?: ReadonlySet<RetirementId>): ExportInspection {
  try {
    const result = withRegularFileNoFollow(path, (fd): ExportInspection => {
      const probeTable = countRows || ids !== undefined;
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
        { exists: true, owner, expectedOwner: ledgerName, problem: `names ledger '${owner}', not '${ledgerName}'` };
      if (!probeTable) return { exists: true };
      // Drop the possibly incomplete final line, even if it happens to look
      // like a row. At verified EOF an LF also terminates the generated table.
      if (used === buf.length) lines.pop();
      return { exists: true, ...generatedTable(lines, countRows, ids, used === buf.length) };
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
  startsCommentBlock(line) ? commentBlockEnd(line) : rawHtmlBlockEnd(line);

type ExportChunk = { start: number; end: number; lines: string[] };
type ExportAttachments = { chunks: ExportChunk[]; end: number };

export type VerifiedExpungeExport = {
  lines: string[];
  rows: ReadonlyMap<string, string>;
  attachments: ReadonlyMap<string, ExportAttachments>;
};

/** The literal LF format old builds generated. Search keeps its tolerant reader. */
export function verifyExpungeExport(raw: Buffer, ledgerName: string, statuses: ReadonlyMap<string, StatusClass>,
  verified = new Set<string>()): VerifiedExpungeExport | { problem: string } {
  const text = raw.toString("utf8");
  if (text.includes("\r") || text.includes("\0") || !text.endsWith("\n") || !Buffer.from(text).equals(raw)) {
    return { problem: "the export is not complete LF UTF-8" };
  }
  const lines = text.slice(0, -1).split("\n");
  if (lines[0] !== `${EXPORT_HEADING}${ledgerName}`) return { problem: "the generated export owner does not match the ledger" };
  const rawCells = (line: string | undefined) => line != null && /^ {0,3}\|/.test(line) ? splitCells(line) : [];
  const header = rawCells(lines[2]);
  const columns = mappingFor(header, header.length);
  const separator = rawCells(lines[3]);
  if (lines[1] !== "" || !columns || columns.guess || columns.status === undefined || new Set(header).size !== header.length || separator.length !== header.length ||
      !separator.every((cell) => /^:?-+:?$/.test(cell))) return { problem: "invalid generated export table" };
  const rows = new Map<string, string>();
  let at = 4;
  for (; at < lines.length && lines[at] !== ""; at++) {
    const line = lines[at]!;
    const cells = rawCells(line);
    const id = exportedRowIds(cells[columns.id]);
    if (cells.length !== header.length || typeof id !== "string" || rows.has(id) || (!verified.has(id) && statuses.get(cells[columns.status] ?? "") !== "closed")) {
      return { problem: `invalid, overlapping or duplicate export row at L${at + 1}` };
    }
    rows.set(id, line);
  }
  const attachments = new Map<string, ExportAttachments>();
  while (at < lines.length) {
    while (lines[at] === "") at++;
    if (at === lines.length) break;
    const id = exportAttachmentOwner(lines[at]!);
    if (!id || !rows.has(id) || attachments.has(id) || lines[at + 1] !== "") {
      return { problem: `invalid, unowned or duplicate export attachment at L${at + 1}` };
    }
    at += 2;
    const chunks: ExportChunk[] = [];
    while (at < lines.length) {
      const opening = /^(`{3,})(issuemd-archive-frame-v2)?$/u.exec(lines[at]!);
      if (!opening || (opening[2] && !verified.has(id))) break;
      const start = at++;
      const fence = opening[1]!;
      const payloadAt = at;
      while (at < lines.length && !lines[at]!.includes(fence)) at++;
      if (at === payloadAt || lines[at] !== fence) return { problem: `invalid or incomplete export attachment fence at L${start + 1}` };
      chunks.push({ start, end: at + 1, lines: lines.slice(payloadAt, at) });
      at++;
      if (at < lines.length && lines[at] !== "") return { problem: `missing separator after export attachment at L${at + 1}` };
      while (lines[at] === "") at++;
    }
    const last = chunks.at(-1);
    if (!last) return { problem: `missing generated export attachment for #${id}` };
    attachments.set(id, { chunks, end: last.end });
  }
  return { lines, rows, attachments };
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

/** Group aliases of the same regular target, without following the final entry. */
export function exportReadPaths(ledgerDir: string): (path: string) => string {
  const cache = new Map<string, string>();
  const firstPath = new Map<string, string>();
  return (path) => {
    const absolute = resolve(ledgerDir, path);
    const cached = cache.get(absolute);
    if (cached !== undefined) return cached;
    let result = absolute;
    try {
      result = join(realpathSync(dirname(absolute)), basename(absolute));
      const stat = lstatSync(result, { bigint: true });
      if (stat.isFile() && stat.ino > 0n) {
        const identity = `${stat.dev}:${stat.ino}`;
        const earlier = firstPath.get(identity);
        if (earlier !== undefined) result = earlier;
        else firstPath.set(identity, result);
      }
    } catch { /* The no-follow reader will report a missing or unreadable path. */ }
    cache.set(absolute, result);
    return result;
  };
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
  const inventory = inventoryExpungeTo(ledger);
  const { notes, proofErrors, proofRoutes } = inventory;
  const exact = parseExactId(id);
  const proof = exact && proofRoutes.get(exactKey(exact));
  const path = exact && !proofErrors.some(({ id }) => id === undefined || id === exactKey(exact))
    ? proof?.path ?? legacyExportRecords(inventory).find(({ ids }) => ids.includes(retirementId(exact)))?.path
    : undefined;
  return { path, notes, suffix: path === undefined ? " (destination not recorded)" : ` (moved to ${path})` };
}

export function setExportProofRoutes(lines: readonly string[], inventory: ReturnType<typeof inventoryExpungeTo>, delta: ExportProofGroup,
  replaceSelectedLegacy = false): string[] | undefined {
  if (inventory.proofErrors.length || delta.proofs.length === 0) return undefined;
  const selected = new Set(delta.proofs.map(({ id }) => id));
  if (selected.size !== delta.proofs.length || delta.proofs.some((proof) => !encodeExportProofGroup(delta.owner, delta.path, [proof]))) return undefined;
  const retired = delta.proofs.map(({ id }) => retirementId(parseExactId(id)!));
  const selectedRetirements = new Set(retired);
  const legacy = inventory.records.filter(({ ids }) => ids.some((id) => selectedRetirements.has(id)));
  if (legacy.length && !replaceSelectedLegacy) return undefined;
  const membership = boundedRetirementList([...inventory.proofRequired, ...retired]);
  if (membership === undefined) return undefined;
  const required = `<!-- issuemd:expunged-proof-required:v2 ${membership} -->`;
  const replacements = new Map<number, string | undefined>();
  for (const { ids, path, line } of legacy) {
    const kept = ids.filter((id) => !selectedRetirements.has(id));
    const record = kept.length ? encodeExpungeTo({ ids: kept, path }) : undefined;
    if (kept.length && !record) return undefined;
    replacements.set(line - 1, record);
  }
  const inserted: string[] = [];
  if (inventory.proofRequiredLine !== undefined) {
    if (retired.some((id) => !inventory.proofRequired.has(id))) replacements.set(inventory.proofRequiredLine - 1, required);
  } else inserted.push(required);

  let cursor = 0;
  const fill = (prefix: readonly ExportProofGroup["proofs"][number][]) => {
    const group = [...prefix];
    while (cursor < delta.proofs.length) {
      const out = [...group, delta.proofs[cursor]!];
      if (!encodeExportProofGroup(delta.owner, delta.path, out)) break;
      group.push(delta.proofs[cursor++]!);
    }
    return group;
  };
  for (const { line, owner, path, proofs } of inventory.proofGroups) {
    const remaining = proofs.filter(({ id }) => !selected.has(id));
    if (path === delta.path && owner === delta.owner) {
      const next = fill(remaining);
      if (next.length === remaining.length && remaining.length === proofs.length) continue;
      replacements.set(line - 1, next.length ? encodeExportProofGroup(owner, path, next) : undefined);
    } else if (remaining.length !== proofs.length) {
      replacements.set(line - 1, remaining.length ? encodeExportProofGroup(owner, path, remaining) : undefined);
    }
  }
  while (cursor < delta.proofs.length) inserted.push(encodeExportProofGroup(delta.owner, delta.path, fill([]))!);
  const out: string[] = [];
  for (let at = 0; at <= lines.length; at++) {
    if (at === inventory.insertion) out.push(...inserted);
    const line = replacements.has(at) ? replacements.get(at) : lines[at];
    if (line !== undefined) out.push(line);
  }
  return out;
}

export function verifiedRouteDeltaProblem(before: ExpungeToInventory, candidate: Ledger, delta: ExportProofGroup): string | undefined {
  const after = inventoryExpungeTo(candidate);
  const problem = after.proofErrors[0];
  if (problem) return problem.message;
  const expected = new Map(before.proofRoutes);
  for (const proof of delta.proofs) expected.set(proof.id, { ...proof, owner: delta.owner, path: delta.path, line: 0 });
  if (expected.size !== after.proofRoutes.size || [...expected].some(([id, { sha256, owner, path }]) => {
    const route = after.proofRoutes.get(id);
    return route?.sha256 !== sha256 || route.owner !== owner || route.path !== path;
  })) return "the finalized ledger did not retain every reviewed proof route";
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

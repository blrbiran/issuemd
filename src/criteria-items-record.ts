import { createHash } from "node:crypto";
import { archiveInventory, type parseLedger } from "./ledger.js";
import { idText, parseId } from "./issue-id.js";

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
 * (`criteriaItemsFromCell`). That fallback is compatibility only: `sync
 * --criteria-items` upgrades a ledger explicitly, and the fallback is removed
 * two releases after this record ships.
 */

export type CriteriaItemsRecord = {
  id: string;
  cell: string;
  lines: number;
  items: string[];
  start: number;
  end: number;
};

export type CriteriaItemsProblem = { line: number; id?: string; message: string };

const heading = /^### 关闭判据记录 #([1-9]\d*[a-z]?)（\d{4}-\d{2}-\d{2}）$/;
const marker = /^<!-- issuemd:criteria-items:v1 id=([1-9]\d*[a-z]?) cell=([0-9a-f]{16}) lines=([1-9]\d*) -->$/;
const markerSignature = /^[ \t]*(?:>[ \t]*)*<!--[ \t]*issuemd:criteria-items(?=[:\s]|$)/;
const endMarker = "<!-- issuemd:criteria-items:end -->";
const MAX_ITEMS = 500;
const MAX_BYTES = 64 * 1024;

/** Fingerprint of the exact cell text a record describes. */
export function criteriaCellFingerprint(cell: string): string {
  return createHash("sha256").update(cell, "utf8").digest("hex").slice(0, 16);
}

function tildeRun(line: string): number {
  return /^ {0,3}(~{3,})/.exec(line)?.[1]?.length ?? 0;
}

function payloadValid(items: string[]): boolean {
  return items.length > 0 && items.length <= MAX_ITEMS &&
    items.every((item) => item.trim() !== "" && !/[\r\n]/.test(item)) &&
    Buffer.byteLength(items.join("\n"), "utf8") <= MAX_BYTES;
}

export function serializeCriteriaItemsRecord(id: string, date: string, cell: string, items: string[]): string[] {
  const parsed = parseId(id);
  if (!parsed || idText(parsed) !== id) throw new Error("Invalid criteria items id");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid criteria items date");
  if (!payloadValid(items)) throw new Error("Invalid criteria items payload");
  const fence = "~".repeat(items.reduce((length, item) => Math.max(length, tildeRun(item) + 1), 3));
  return [
    `### 关闭判据记录 #${id}（${date}）`,
    `<!-- issuemd:criteria-items:v1 id=${id} cell=${criteriaCellFingerprint(cell)} lines=${items.length} -->`,
    fence, ...items, fence, endMarker,
  ];
}

function readFrame(lines: string[], line: number, count: number): { end: number; items: string[] } | undefined {
  const fence = lines[line + 1] ?? "";
  if (!/^~{3,}$/.test(fence) || !Number.isSafeInteger(count) || count > lines.length - line - 4) return undefined;
  const close = line + 2 + count;
  if (lines[close] !== fence || lines[close + 1] !== endMarker) return undefined;
  const items = lines.slice(line + 2, close);
  if (!payloadValid(items) || items.some((item) => tildeRun(item) >= fence.length)) return undefined;
  return { end: close + 2, items };
}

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
  const hidden = (line: number) => masks.fenced[line - 1] || masks.rawHtml[line - 1] || masks.comments[line - 1];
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
      if (!match || idText(parseId(match[1]!)!) !== id) continue;
      const frame = readFrame(lines, index + 1, Number(match[3]));
      if (!frame) {
        problems.push({ line: lineNo, id, message: "criteria items record frame is malformed" });
        continue;
      }
      if (!inAppendix(lineNo)) {
        problems.push({ line: lineNo, id, message: "criteria items record is outside 附录" });
        continue;
      }
      if (seen.has(id)) {
        problems.push({ line: lineNo, id, message: `duplicate criteria items record (first at L${seen.get(id)})` });
        continue;
      }
      seen.set(id, lineNo);
      records.push({ id, cell: match[2]!, lines: frame.items.length, items: frame.items, start: lineNo, end: frame.end });
      index = frame.end - 1;
      continue;
    }
    if (markerSignature.test(text) && inAppendix(lineNo)) {
      problems.push({ line: lineNo, message: "criteria items marker without its heading" });
    }
  }
  return { records, problems };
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
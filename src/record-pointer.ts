/**
 * The closed row's record pointer (#385, 2026-12-18): one hidden comment in
 * the criteria cell names the archive frame that holds the issue's pointer
 * block (src/closed-record.ts). A leaf module so the table parser can split
 * the cell without importing the archive code.
 */
const RECORD_COMMENT = /<!-- issuemd:archived kind=record key=([1-9]\d*[a-z]?) sha256=([0-9a-f]{16}) -->/gu;

export type RecordPointer = { id: string; sha16: string; count: number };

export const recordPointerText = (id: string, sha16: string) => `<!-- issuemd:archived kind=record key=${id} sha256=${sha16} -->`;

/** A criteria cell's visible text and its last record pointer (anywhere in the cell). */
export function splitRecordCell(cell: string): { visible: string; record?: RecordPointer } {
  if (!cell.includes("issuemd:archived kind=record")) return { visible: cell };
  const found = [...cell.matchAll(RECORD_COMMENT)];
  if (found.length === 0) return { visible: cell };
  const last = found.at(-1)!;
  const visible = cell.replace(RECORD_COMMENT, "").replace(/[ \t]{2,}/gu, " ").trim();
  return { visible, record: { id: last[1]!, sha16: last[2]!, count: found.length } };
}

/** The source text of a criteria cell with its record pointers replaced by `pointer` (or removed). Raw cell bytes; no pipes are added. */
export function withRecordPointer(rawCell: string, pointer: string | undefined): string {
  const lead = /^\s*/u.exec(rawCell)![0];
  const trail = /\s*$/u.exec(rawCell)![0];
  const visible = rawCell.replace(RECORD_COMMENT, "").replace(/[ \t]{2,}/gu, " ").trim();
  const text = pointer === undefined ? visible : visible === "" ? pointer : `${visible} ${pointer}`;
  return `${lead || " "}${text}${trail || " "}`;
}

/** Blank a record pointer's characters in a source line (same length), for scanners that must not read its digest as content. */
export const maskRecordPointers = (line: string) => line.replace(RECORD_COMMENT, (match) => " ".repeat(match.length));

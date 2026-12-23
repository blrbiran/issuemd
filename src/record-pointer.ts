/**
 * The pointer lines a ledger and a record payload spell alike, and the closed
 * row's record pointer (#385, 2026-12-18): one hidden comment in
 * the criteria cell names the archive frame that holds the issue's pointer
 * block (src/closed-record.ts). A leaf module so the table parser can split
 * the cell, and the archive scanner read a record, without importing the
 * archive code.
 */
import { idText, parseId } from "./issue-id.js";

/** Any marker kind; only `body`/`criteria` belong in the appendix pointer block, `evidence`/`section` stay in place. */
export const archivedPointerLine = (id: string, sha16: string, kind: "body" | "criteria" | "evidence" | "section" = "body") => `<!-- issuemd:archived kind=${kind} key=${id} sha256=${sha16} -->`;

const notePointer = /^<!-- issuemd:archived kind=close-note key=([1-9]\d*[a-z]?)\.([1-9]\d*) sha256=([0-9a-f]{16}) -->$/;

/** Parse one close-note pointer marker line (round 40 §4). */
export function parseCloseNotePointer(text: string): { id: string; key: string; sha16: string } | undefined {
  const match = notePointer.exec(text);
  const span = match && parseId(match[1]!);
  if (!span || idText(span) !== match[1] || !Number.isSafeInteger(Number(match[2]))) return undefined;
  return { id: match[1]!, key: `${match[1]}.${match[2]}`, sha16: match[3]! };
}

/** One close-note pointer marker line. */
export const closeNotePointerLine = (key: string, sha16: string) => `<!-- issuemd:archived kind=close-note key=${key} sha256=${sha16} -->`;

const RECORD_COMMENT = /<!-- issuemd:archived kind=record key=([1-9]\d*[a-z]?) sha256=([0-9a-f]{16}) -->/gu;

export type RecordPointer = { id: string; sha16: string; count: number };

export const recordPointerText = (id: string, sha16: string) => `<!-- issuemd:archived kind=record key=${id} sha256=${sha16} -->`;

/**
 * Remove every record pointer from raw cell text, each with the one space
 * `withRecordPointer` put beside it: the space before it when visible text
 * precedes it, else the space after it. The exact inverse of adding one.
 */
function withoutPointers(raw: string): string {
  let out = raw;
  for (let match = RECORD_COMMENT.exec(out); match; match = RECORD_COMMENT.exec(out)) {
    const start = match.index;
    const end = start + match[0].length;
    const before = out.slice(0, start);
    const cut = before.trim() !== "" && before.endsWith(" ") ? [start - 1, end] : out[end] === " " ? [start, end + 1] : [start, end];
    out = out.slice(0, cut[0]) + out.slice(cut[1]);
    RECORD_COMMENT.lastIndex = 0;
  }
  RECORD_COMMENT.lastIndex = 0;
  return out;
}

/** A criteria cell's visible text (the cell without its pointers, trimmed) and its last record pointer. */
export function splitRecordCell(cell: string): { visible: string; record?: RecordPointer } {
  if (!cell.includes("issuemd:archived kind=record")) return { visible: cell };
  const found = [...cell.matchAll(RECORD_COMMENT)];
  if (found.length === 0) return { visible: cell };
  const last = found.at(-1)!;
  return { visible: withoutPointers(cell).trim(), record: { id: last[1]!, sha16: last[2]!, count: found.length } };
}

/**
 * The source text of a criteria cell with its record pointers replaced by
 * `pointer` (or removed); raw cell bytes, no pipes. Adding then removing
 * gives back the cell byte for byte: the pointer goes right after the
 * visible text with one space before it, or, in an empty cell, right after
 * the leading whitespace with one space after it.
 */
export function withRecordPointer(rawCell: string, pointer: string | undefined): string {
  const bare = withoutPointers(rawCell);
  if (pointer === undefined) return bare;
  const trail = /\s*$/u.exec(bare)![0];
  const body = bare.slice(0, bare.length - trail.length);
  return body.trim() === "" ? `${bare}${pointer} ` : `${body} ${pointer}${trail}`;
}

/** Blank a record pointer's characters in a source line (same length), for scanners that must not read its digest as content. */
export const maskRecordPointers = (line: string) => line.replace(RECORD_COMMENT, (match) => " ".repeat(match.length));

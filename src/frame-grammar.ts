/**
 * The fence grammar every fenced frame shares (round 73 fix wave, Task 17
 * low-risk subset): archive frames (archive-file.ts, archive-index.ts),
 * close-note records (close-notes.ts) and criteria-items records
 * (criteria-items-record.ts). A leaf that imports no module of its own, so
 * archive-index.ts can use it without the archive-file → archive-index-bridge
 * → archive-index → archive-file cycle.
 * @internal
 */
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";

/** @internal An archive frame's marker line: kind, key, sha256, lines, date. */
export const FRAME_MARKER = /^<!-- issuemd:archive:v1 kind=([a-z][a-z0-9-]*) key=(\S+) sha256=([0-9a-f]{64}) lines=([1-9]\d*) date=(\d{4}-\d{2}-\d{2}) -->$/;

/** @internal A real calendar date spelled YYYY-MM-DD. */
export function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

/** @internal The length of a line's tilde fence run (0-3 spaces first), or 0. */
export function tildeRun(line: string): number {
  return /^ {0,3}(~{3,})/.exec(line)?.[1]?.length ?? 0;
}

/** @internal The shortest tilde fence (at least 3) no payload line can close. */
export function fenceFor(payload: readonly string[]): string {
  return "~".repeat(payload.reduce((length, line) => Math.max(length, tildeRun(line) + 1), 3));
}

/**
 * An in-ledger record's fenced payload. The fence and the end marker must be
 * at the exact offsets the count claims: never search forward for a
 * replacement closing fence or end marker.
 * @internal
 */
export function readFencedPayload(lines: readonly string[], line: number, count: number, endMarker: string, valid: (payload: string[]) => boolean):
  { end: number; payload: string[] } | undefined {
  const fence = lines[line + 1] ?? "";
  if (!/^~{3,}$/.test(fence) || !Number.isSafeInteger(count) || count > lines.length - line - 4) return undefined;
  const close = line + 2 + count;
  if (lines[close] !== fence || lines[close + 1] !== endMarker) return undefined;
  const payload = lines.slice(line + 2, close);
  if (!valid(payload) || payload.some((item) => tildeRun(item) >= fence.length)) return undefined;
  return { end: close + 2, payload };
}

/**
 * Payload bytes as lines when they hash to `sha256` the way payloadSha does
 * (valid UTF-8 as is, anything else re-encoded from its decoded text), else
 * undefined; each caller keeps its own failure (E130 or a stale index).
 * @internal
 */
export function verifiedPayload(bytes: Buffer, sha256: string): string[] | undefined {
  const digest = createHash("sha256").update(isUtf8(bytes) ? bytes : Buffer.from(bytes.toString("utf8"), "utf8")).digest("hex");
  return digest === sha256 ? bytes.toString("utf8").split("\n") : undefined;
}

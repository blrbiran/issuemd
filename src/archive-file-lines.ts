import { readSync } from "node:fs";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";

const LF = 10;
const CR = 13;
const NL = Buffer.from([LF]);
const CHUNK_BYTES = 256 * 1024;

type ArchiveEncoding = "ok" | "bom" | "crlf" | "invalid-utf8";
export type ArchiveLine = { text: string; start: number; end: number };
export type ArchiveCursor = {
  offset: number;
  next(): ArchiveLine | undefined;
  /** Optional cheap rejection before walking a candidate's payload. */
  countedEnd?(count: number, fence: string, endMarker: string): "truncated" | "misplaced" | undefined;
  /** Only for a byte cursor over known valid UTF-8. */
  digestPayload?(start: number, end: number): string;
  /** Raw bytes of the next line, when the cursor can supply them without decoding. */
  nextBytes?(): { bytes: Buffer; start: number; end: number } | undefined;
  /** An fd cursor hashes payload lines as it walks their byte ranges. */
  beginPayloadDigest?(): void;
  endPayloadDigest?(): string;
};

export const unstableArchiveRead = () => new Error("E130 file changed while being read");

/** Positional access on the same descriptor for scanning and selected payloads. */
export function readArchiveBytes(fd: number, start: number, length: number): Buffer {
  const bytes = Buffer.allocUnsafe(length);
  for (let filled = 0; filled < length;) {
    const read = readSync(fd, bytes, filled, length - filled, start + filled);
    if (read === 0) throw unstableArchiveRead();
    filled += read;
  }
  return bytes;
}

export class ArchiveLineLimit extends Error {}

/** A fixed read window; a line crossing windows retains only its own fragments. */
export class ArchiveFileLines implements ArchiveCursor {
  offset = 0;
  private base = 0;
  private chunk: Buffer = Buffer.alloc(0);
  private furthest = 0;
  private last = -1;
  private crlf = false;
  private invalid = false;
  /** Bytes held back at a chunk boundary that may end an incomplete code point. */
  private carry = 0;
  /** Bytes of a code point split across the last boundary. */
  private previousTail: Buffer | undefined;
  private readonly bom: boolean;
  /** Active payload digest: raw line bytes joined by LF, matching `payloadSha`. */
  private digest: ReturnType<typeof createHash> | undefined;
  private digestFirst = true;

  /**
   * Start hashing the next `next()` results as one frame's payload. Any
   * abandoned window is discarded, so a frame recovered after a mid-payload
   * failure never leaks bytes into the following digest.
   */
  beginPayloadDigest(): void {
    this.digest = createHash("sha256");
    this.digestFirst = true;
  }

  /** End the payload window and return its hex sha256. */
  endPayloadDigest(): string {
    const digest = this.digest;
    this.digest = undefined;
    return digest === undefined ? "" : digest.digest("hex");
  }

  constructor(private readonly source: number | ((start: number, length: number) => Buffer), private readonly size: number,
    private readonly maxLineBytes = Infinity, private readonly observeBytes?: (bytes: Buffer) => void) {
    if (size) this.fill();
    this.bom = this.chunk[0] === 0xef && this.chunk[1] === 0xbb && this.chunk[2] === 0xbf;
    if (this.bom) this.offset = 3;
  }

  private fill(): void {
    // Align the read so rewinding within one clean or damaged block does not
    // repeatedly fetch the same prefix (and no refill skips physical bytes).
    this.base = Math.floor(this.offset / CHUNK_BYTES) * CHUNK_BYTES;
    const length = Math.min(CHUNK_BYTES, this.size - this.base);
    this.chunk = typeof this.source === "number"
      ? readArchiveBytes(this.source, this.base, length) : this.source(this.base, length);
    if (this.base + this.chunk.length <= this.furthest) return;
    // Observe raw bytes only on the first traversal of each chunk.
    this.observeBytes?.(this.chunk);
    this.crlf ||= (this.last === CR && this.chunk[0] === LF) || this.chunk.includes("\r\n");
    this.last = this.chunk[this.chunk.length - 1]!;
    this.furthest = this.base + this.chunk.length;
    if (!this.invalid) this.observeUtf8();
  }

  countedEnd(count: number): "truncated" | undefined {
    // Even empty physical lines consume LF bytes before the nonempty end marker.
    if (count >= this.size - this.offset) return "truncated";
  }

  next(): ArchiveLine | undefined {
    const raw = this.nextBytes();
    return raw === undefined ? undefined : { start: raw.start, end: raw.end, text: raw.bytes.toString("utf8") };
  }

  /**
   * The next line's raw bytes. A caller that only needs byte facts (a fence
   * run, a blank line, a marker prefix) never pays for UTF-8 decoding.
   */
  nextBytes(): { bytes: Buffer; start: number; end: number } | undefined {
    const start = this.offset;
    if (start >= this.size) return undefined;
    let parts: Buffer[] | undefined;
    while (this.offset < this.size) {
      if (this.offset < this.base || this.offset >= this.base + this.chunk.length) this.fill();
      const from = this.offset - this.base;
      const lf = this.chunk.indexOf(LF, from);
      const part = this.chunk.subarray(from, lf === -1 ? this.chunk.length : lf);
      this.offset += part.length;
      if (this.offset - start > this.maxLineBytes) throw new ArchiveLineLimit("archive line exceeds the read budget");
      if (lf !== -1 || this.offset === this.size) {
        const end = this.offset;
        if (lf !== -1) this.offset++;
        if (parts) parts.push(part);
        const bytes = parts ? Buffer.concat(parts, end - start) : part;
        if (this.digest) {
          if (!this.digestFirst) this.digest.update(NL);
          // Whole-line bytes through UTF-8 validation encode back to themselves;
          // invalid bytes re-encode from the decoded text exactly like payloadSha.
          this.digest.update(isUtf8(bytes) ? bytes : Buffer.from(bytes.toString("utf8"), "utf8"));
          this.digestFirst = false;
        }
        return { bytes, start, end };
      }
      (parts ??= []).push(part);
    }
    return undefined;
  }

  encodingFacts(): { encoding: ArchiveEncoding; finalNewline: boolean } {
    if (!this.invalid && this.carry > 0) this.invalid = true;
    const encoding = this.invalid ? "invalid-utf8" : this.bom ? "bom" : this.crlf ? "crlf" : "ok";
    return { encoding, finalNewline: this.last === LF };
  }

  /**
   * Validate this chunk's UTF-8 the way a streaming fatal decoder would, but
   * without turning it into strings: only an incomplete trailing sequence is
   * carried, and it is validated with its continuation next time.
   */
  private observeUtf8(): void {
    const chunk = this.chunk;
    if (chunk.length === 0) return;
    const merged = this.previousTail ? Buffer.concat([this.previousTail, chunk]) : chunk;
    // Count trailing continuation bytes; the byte before them may be the lead
    // of a sequence the boundary cut in half.
    let continuations = 0;
    while (continuations < 3 && continuations < merged.length) {
      const byte = merged[merged.length - 1 - continuations]!;
      if (byte < 0x80 || byte > 0xbf) break;
      continuations++;
    }
    const leadAt = merged.length - continuations - 1;
    const lead = leadAt >= 0 ? merged[leadAt]! : 0;
    const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc2 ? 2 : 0;
    const hold = needed > continuations + 1 ? continuations + 1 : 0;
    const end = merged.length - hold;
    if (!isUtf8(merged.subarray(0, end))) { this.invalid = true; return; }
    this.previousTail = hold > 0 ? merged.subarray(end) : undefined;
    this.carry = hold;
  }
}

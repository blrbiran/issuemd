import { readSync } from "node:fs";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { TextDecoder } from "node:util";

const LF = 10;
const CR = 13;
const NL = Buffer.from([LF]);
const CHUNK_BYTES = 256 * 1024;

export type ArchiveEncoding = "ok" | "bom" | "crlf" | "invalid-utf8";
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

/** A fixed read window; a line crossing windows retains only its own fragments. */
export class ArchiveFileLines implements ArchiveCursor {
  offset = 0;
  private base = 0;
  private chunk: Buffer = Buffer.alloc(0);
  private furthest = 0;
  private last = -1;
  private crlf = false;
  private invalid = false;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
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

  constructor(private readonly source: number | ((start: number, length: number) => Buffer), private readonly size: number) {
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
    // Observe raw encoding only on the first traversal of each chunk. The
    // decoder carries an incomplete code point across chunk boundaries.
    this.crlf ||= (this.last === CR && this.chunk[0] === LF) || this.chunk.includes("\r\n");
    this.last = this.chunk[this.chunk.length - 1]!;
    this.furthest = this.base + this.chunk.length;
    if (!this.invalid) {
      try { this.decoder.decode(this.chunk, { stream: true }); }
      catch { this.invalid = true; }
    }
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
    if (!this.invalid) {
      try { this.decoder.decode(); }
      catch { this.invalid = true; }
    }
    const encoding = this.invalid ? "invalid-utf8" : this.bom ? "bom" : this.crlf ? "crlf" : "ok";
    return { encoding, finalNewline: this.last === LF };
  }
}

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { normalizeDocument } from "./io.js";
import { parseLedger } from "./ledger.js";
import { createParseIndex, type ParseIndex } from "./parse-index.js";

/** Short content hash. Callers choose bytes or decoded text by contract. */
export function snapshotOf(source: string | Buffer): string {
  return createHash("sha256").update(source).digest("hex").slice(0, 16);
}

/** One captured read. Consumers treat the bytes and parse as read-only. */
export function ledgerDocument(raw: Buffer) {
  const src = raw.toString("utf8");
  let parsed: ReturnType<typeof parseLedger> | undefined;
  let index: ParseIndex | undefined;
  const parse = () => parsed ??= parseLedger(src);
  return {
    raw,
    src,
    parsed: parse,
    index: () => index ??= createParseIndex(parse),
    writeDocument: () => normalizeDocument(src),
    textSnapshot: () => snapshotOf(src),
    byteSnapshot: () => snapshotOf(raw),
  };
}

export function readLedgerDocument(file: string): LedgerDocument {
  return ledgerDocument(file === "-" ? readFileSync(0) : readFileSync(file));
}

export type LedgerDocument = ReturnType<typeof ledgerDocument>;

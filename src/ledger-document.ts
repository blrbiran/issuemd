import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { normalizeDocument } from "./io.js";
import { parseLedger } from "./ledger.js";
import { createParseIndex, type ParseIndex } from "./parse-index.js";
import { ledgerLines, scanSections, type Section } from "./sections.js";

/** Short content hash. Callers choose bytes or decoded text by contract. */
export function snapshotOf(source: string | Buffer): string {
  return createHash("sha256").update(source).digest("hex").slice(0, 16);
}

/** One captured read. Consumers treat the bytes and parse as read-only. */
export function ledgerDocument(raw: Buffer, src = raw.toString("utf8")) {
  let parsed: ReturnType<typeof parseLedger> | undefined;
  let index: ParseIndex | undefined;
  let sections: Section[] | undefined;
  let byteSnapshot: string | undefined;
  const parse = () => parsed ??= parseLedger(src);
  return {
    raw,
    src,
    parsed: parse,
    index: () => index ??= createParseIndex(parse),
    sections: (): readonly Section[] => sections ??= scanSections(src),
    sectionText: ({ line_start, line_end }: Section) => (parsed?.lines ?? ledgerLines(src)).slice(line_start - 1, line_end).join("\n"),
    writeDocument: () => normalizeDocument(src),
    textSnapshot: () => snapshotOf(src),
    byteSnapshot: () => byteSnapshot ??= snapshotOf(raw),
  };
}

export function readLedgerDocument(file: string): LedgerDocument {
  return ledgerDocument(file === "-" ? readFileSync(0) : readFileSync(file));
}

export type LedgerDocument = ReturnType<typeof ledgerDocument>;

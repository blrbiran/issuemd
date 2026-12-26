/**
 * Where a close puts the text it moves out of the way (round 36): the one
 * place that decides it. A companion that cannot take new text for a reason
 * that is no fault keeps nobody from closing: the text stays in the appendix,
 * and `compact --closed-records` files it later. A companion that is there but
 * damaged, foreign or unreadable is not such a reason; writing it refuses.
 */
import { lstatSync } from "node:fs";
import { basename } from "node:path";
import { archiveFileFor, archiveWritesSupported } from "./archive-file.js";
import { reliedPointers } from "./archive-claims.js";
import type { parseLedger } from "./ledger.js";

/** Why new text stays in the ledger, or undefined when the companion takes it. */
export function staysInLedger(ledgerPath: string, ledger: ReturnType<typeof parseLedger>): string | undefined {
  if (!archiveWritesSupported()) return "this platform cannot write the companion archive";
  // A new companion would be overwritten when the real one is copied back.
  const companion = archiveFileFor(ledgerPath);
  if ("problem" in companion || !nothingAt(companion.path) || reliedPointers(ledger).length === 0) return undefined;
  return `${basename(companion.path)} is not here`;
}

function nothingAt(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

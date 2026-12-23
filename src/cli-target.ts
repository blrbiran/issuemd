/**
 * The target comes before its inputs (dogfood #393). A write that names
 * issue ids and fails on one of its input files (exit 2) is answered with the
 * missing target instead, when one of its ids is not in the ledger: that is
 * the more basic error, and the same exit 1 as every other "no such issue".
 * Checked only on that failure path, so a command that succeeds reads the
 * ledger once.
 */
import { INPUT_FLAGS } from "./cli-preview.js";
import type { CliResult } from "./cli-result.js";
import { isExpunged, loadFile, unusableLedger } from "./cli-shared.js";
import { movedRowOf } from "./archived-row.js";
import { parseId } from "./issue-id.js";
import { findRow } from "./ledger-read.js";
import { missingRow } from "./write/refusals.js";

/** The write verbs whose positionals after FILE are issue ids and that read input files. */
const TARGETED = new Set(["close", "body", "criteria", "narrow"]);

export function targetBeforeInput(head: string, positionals: readonly string[], values: Record<string, unknown>, result: CliResult): CliResult {
  if (result.code !== 2 || result.usage || !TARGETED.has(head) || !INPUT_FLAGS.some((flag) => values[flag] != null)) return result;
  const file = positionals[1];
  if (file == null || file === "-") return result;
  const ids = positionals.slice(2).flatMap((word) => word.split(",")).map((word) => word.trim()).filter(Boolean);
  if (ids.length === 0 || ids.some((id) => !parseId(id))) return result;
  const loaded = loadFile(file);
  if ("code" in loaded) return result;
  const ledger = loaded.parsed();
  if (unusableLedger(ledger)) return result;
  const missing = ids.find((id) => !findRow(ledger, id) && (movedRowOf(ledger, id) !== undefined || !isExpunged(ledger, id)));
  return missing === undefined ? result : missingRow(head, ledger, missing);
}

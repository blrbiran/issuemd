import { createHash } from "node:crypto";

// The apply-only gates and presentation flags never describe the write.
// `create` permits creating a missing ledger; the plan is the same without it.
const PRESENTATION = new Set(["dry-run", "json", "confirm", "if-unchanged", "if-plan", "report", "archive-patch", "create"]);
const FILE_INPUTS = new Set(["body-file", "criteria-file", "note-file"]);

type ParsedOptions = Readonly<Record<string, string | boolean | readonly string[] | undefined>>;

/** A delimiter-safe digest of the parsed operation, separate from captured input bytes. */
export function operationDigest(command: string, args: readonly string[], options: ParsedOptions): string {
  const entries = Object.entries(options).filter(([flag, value]) => value !== undefined && !PRESENTATION.has(flag))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([flag, value]) => [flag, FILE_INPUTS.has(flag) ? true : value]);
  return createHash("sha256").update(JSON.stringify([command, args, entries])).digest("hex").slice(0, 16);
}

/**
 * Whether `<archive>.idx` may be read or written for a given ledger.
 *
 * Owner decision 2026-12-07: the index is **on by default** and can be turned
 * off in the ledger itself or in the environment, so an operator who does not
 * want cache files beside a ledger can say so without a code change.
 *
 *   <!-- issuemd:config archive-index=off -->
 *
 * The marker is ordinary issuemd metadata (it matches the same comment shape
 * `check` already treats as tool data), so it adds no diagnostic. An env var
 * `ISSUEMD_ARCHIVE_INDEX=off|0|false|no` wins over the ledger, which is what
 * CI and the differential tests use.
 */

import { archiveMasks, ownsMetadataLine } from "./markdown-blocks.js";

const OFF = /^ {0,3}<!-- issuemd:config archive-index=(off|false|0) -->[ \t]*$/;

/** Only a standalone marker that owns its physical line can disable the index. */
function ledgerAllowsArchiveIndex(lines: readonly string[]): boolean {
  let masks: ReturnType<typeof archiveMasks> | undefined;
  for (const [index, line] of lines.entries()) {
    // archiveMasks only reads the input and memoizes by the source snapshot.
    if (OFF.test(line) && ownsMetadataLine(masks ??= archiveMasks(lines as string[]), index)) return false;
  }
  return true;
}

export function envAllowsArchiveIndex(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.ISSUEMD_ARCHIVE_INDEX;
  return !(value !== undefined && /^(off|false|0|no)$/i.test(value));
}

/** Both switches, for one command. */
export function archiveIndexEnabled(lines: readonly string[], env: NodeJS.ProcessEnv = process.env): boolean {
  return envAllowsArchiveIndex(env) && ledgerAllowsArchiveIndex(lines);
}
/**
 * Round 10 §2.3: below this size a full archive scan (about 10 ms/MB, round
 * 88 measurement) costs less than starting the process, so an index is only
 * clutter. `ISSUEMD_ARCHIVE_INDEX_MIN_BYTES` overrides it (tests use 0).
 */
export const ARCHIVE_INDEX_MIN_BYTES = 1024 * 1024;
export function archiveIndexMinBytes(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES;
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : ARCHIVE_INDEX_MIN_BYTES;
}

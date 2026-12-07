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
 *
 * @internal
 */

const OFF = /^ {0,3}<!-- issuemd:config archive-index=(off|false|0) -->[ \t]*$/;

/** The ledger's own marker. `checked` is passed to avoid rescanning a big file. */
export function ledgerAllowsArchiveIndex(lines: readonly string[]): boolean {
  for (const line of lines) {
    if (OFF.test(line)) return false;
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
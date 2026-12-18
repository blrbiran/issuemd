/**
 * `<archive>.idx` is a deletable, rebuildable cache (archive-index.ts). Kept
 * beside the ledger by owner decision (2026-12-07; confirmed 2026-12-18), so
 * `check` only points out when it has been committed: a tracked cache
 * conflicts whenever two branches close issues. Git runs only when the index
 * file exists, and any git failure means "not known to be tracked".
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { archiveNameOf } from "./archive-file.js";
import { indexPath } from "./archive-index.js";
import { shellQuote } from "./cli-text.js";

/** The advice line when the ledger's archive index is tracked by git, else undefined. */
export function trackedArchiveIndexNote(ledgerPath: string): string | undefined {
  const name = archiveNameOf(ledgerPath);
  if (!name) return undefined;
  const index = indexPath(join(dirname(ledgerPath), name));
  if (!existsSync(index)) return undefined;
  // Literal pathspecs (#413): `*`, `?` and `[` in a file name are not globs.
  const result = spawnSync("git", ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", basename(index)], {
    cwd: dirname(index), encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.error || result.status !== 0) return undefined;
  return `${basename(index)} is tracked by git; it is a rebuildable cache, and committing it makes parallel closes conflict. ` +
    `Untrack it with: git --literal-pathspecs rm --cached -- ${shellQuote(index)} (and add *.archive.md.idx to .gitignore)`;
}

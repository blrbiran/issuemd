/**
 * What git should know about the files beside a ledger, asked once per
 * `check`. The ledger and `<stem>.archive.md` are one record in two files, so
 * a companion git does not know while the ledger is tracked is one deletion
 * away from being lost (round 34). `<archive>.idx` is the opposite: a
 * deletable, rebuildable cache (archive-index.ts; kept beside the ledger by
 * owner decision, 2026-12-07 and 2026-12-18) that conflicts whenever two
 * branches close issues, so it must not be tracked. Git runs only when one of
 * the two exists, and any git failure means "nothing known".
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { archiveNameOf } from "./archive-file.js";
import { indexPath } from "./archive-index.js";
import { shellQuote } from "./cli-text.js";

/** The advice lines for the files beside the ledger at `ledgerPath`; none is a warning. */
export function companionTrackingNotes(ledgerPath: string): string[] {
  const name = archiveNameOf(ledgerPath);
  if (!name) return [];
  const dir = dirname(ledgerPath);
  const archive = join(dir, name), index = indexPath(archive);
  if (!existsSync(archive) && !existsSync(index)) return [];
  // Literal pathspecs (#413): `*`, `?` and `[` in a file name are not globs.
  // -t marks an untracked, not ignored file `?`; every other mark is a tracked one.
  const result = spawnSync("git", ["--literal-pathspecs", "ls-files", "-t", "-z", "--cached", "--others", "--exclude-standard", "--",
    basename(ledgerPath), name, basename(index)], {
    cwd: dir, encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.error || result.status !== 0) return [];
  const marks = new Map(result.stdout.split("\0").filter(Boolean).map((entry) => [entry.slice(2), entry[0]!]));
  const tracked = (file: string) => marks.has(file) && marks.get(file) !== "?";
  const notes: string[] = [];
  if (tracked(basename(ledgerPath)) && marks.get(name) === "?") {
    notes.push(`${name} is not in git but the ledger is; it holds text the ledger only points to, so losing it loses that text. ` +
      `Commit both together: git --literal-pathspecs add -- ${shellQuote(archive)}`);
  }
  if (tracked(basename(index))) {
    notes.push(`${basename(index)} is tracked by git; it is a rebuildable cache, and committing it makes parallel closes conflict. ` +
      `Untrack it with: git --literal-pathspecs rm --cached -- ${shellQuote(index)} (and add *.archive.md.idx to .gitignore)`);
  }
  return notes;
}

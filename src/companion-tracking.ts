/**
 * What git should know about the companion beside a ledger, asked once per
 * `check`. The ledger and `<stem>.archive.md` are one record in two files, so
 * a companion git does not know while the ledger is tracked is one deletion
 * away from being lost (round 34), and one git tracks is one command away from
 * being back (round 36). Git runs at most once per check, and any git failure
 * means "nothing known".
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { archiveNameOf } from "./archive-file.js";
import { shellQuote } from "./cli-text.js";

/** The advice lines for the files beside the ledger at `ledgerPath`; none is a warning. */
export function companionTrackingNotes(ledgerPath: string): string[] {
  const name = archiveNameOf(ledgerPath);
  if (!name) return [];
  const dir = dirname(ledgerPath);
  const archive = join(dir, name);
  if (!existsSync(archive)) return [];
  // Literal pathspecs (#413): `*`, `?` and `[` in a file name are not globs.
  // -t marks an untracked, not ignored file `?`; every other mark is a tracked one.
  const marks = gitMarks(dir, ["--cached", "--others", "--exclude-standard"], [basename(ledgerPath), name]);
  const tracked = (file: string) => marks.has(file) && marks.get(file) !== "?";
  const notes: string[] = [];
  if (tracked(basename(ledgerPath)) && marks.get(name) === "?") {
    notes.push(`${name} is not in git but the ledger is; it holds text the ledger only points to, so losing it loses that text. ` +
      `Commit both together: git --literal-pathspecs add -- ${shellQuote(archive)}`);
  }
  return notes;
}

/**
 * The command that brings back a companion that is not here although git
 * tracks it: deleted from the work tree, not from the index. A path a sparse
 * checkout leaves out (`S`) is away on purpose; one in conflict (`M`) has no
 * single version to bring back.
 */
export function companionRestoreCommand(ledgerPath: string): string | undefined {
  const name = archiveNameOf(ledgerPath);
  if (!name) return undefined;
  const dir = dirname(ledgerPath);
  // `H`: in the index, whole, and wanted here.
  if (gitMarks(dir, ["--cached"], [name]).get(name) !== "H") return undefined;
  return `git -C ${shellQuote(dir)} --literal-pathspecs checkout -- ${shellQuote(name)}`;
}

/** `git ls-files -t`: each file's one-letter mark; none when git cannot say. */
function gitMarks(dir: string, which: string[], names: string[]): Map<string, string> {
  const result = spawnSync("git", ["--literal-pathspecs", "ls-files", "-t", "-z", ...which, "--", ...names], {
    cwd: dir, encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.error || result.status !== 0) return new Map();
  return new Map(result.stdout.split("\0").filter(Boolean).map((entry) => [entry.slice(2), entry[0]!]));
}

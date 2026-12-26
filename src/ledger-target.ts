/**
 * The file a command names: where the ledger really is, and whether a file of
 * that name can be one. The lock, the companion and the git directory are all
 * derived from this one path (round 35 #513, #522).
 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import { reclaimSentinelPath } from "./lock.js";
import { commentCloseAt } from "./scan.js";

/** The ledger itself: a link in the last place is followed. ENOENT: nothing there, or a link to nothing. */
export function ledgerFilePath(file: string): string {
  return lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
}

/** The directory the ledger is really in. */
export const ledgerDirectory = (file: string): string => dirname(realpathSync(file));

/** Names issuemd uses for its own files beside a ledger, in any case. */
export const isWorkingName = (name: string) => /^\.(?:issuemd-|.*\.issuemd-lock$)/isu.test(name);

/** Why nothing of the user's may be written at `path`: issuemd keeps that name for a file of its own (#398). */
export function reservedCompanionName(path: string): string | undefined {
  const base = basename(path);
  if (isWorkingName(base)) return "the path is reserved for issuemd's own lock and temporary files";
  if (base.toLowerCase().endsWith(".archive.md")) return "it is an archive file (*.archive.md), which holds issuemd frames";
  return undefined;
}

/**
 * Whether the archive header can hold a ledger's name. It sits inside an HTML
 * comment: `-->` would end that early, and a line break or control character
 * would split or hide the header.
 */
export const fitsArchiveHeader = (name: string) => name !== "" && commentCloseAt(name) < 0 && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(name);

/** Whether the file system takes a name this long. Each counts its own way, so it is asked; Windows calls a long name missing. */
function nameFits(path: string): boolean {
  if (process.platform === "win32") return basename(path).length <= 255;
  try {
    lstatSync(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENAMETOOLONG";
  }
  return true;
}

/**
 * Why no ledger at `path` (its real path) can be written, or undefined. Asked
 * before anything is planned, so a preview never promises what the write
 * cannot do (#510, #516, #521). Reading such a file stays possible.
 */
export function ledgerNameProblem(path: string): string | undefined {
  return reservedCompanionName(path) ??
    (!fitsArchiveHeader(basename(path)) ? "its name has '-->' or a control character, which the archive file's header cannot hold" : undefined) ??
    // The longest name derived from it.
    (!nameFits(reclaimSentinelPath(path)) ? `its name is too long for the lock file beside it (${basename(reclaimSentinelPath("x")).length - 1} characters more than the ledger's); shorten it` : undefined);
}

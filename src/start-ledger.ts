/**
 * Starting a ledger (first-run spec §3), in one place: `new` lays the packaged
 * TEMPLATE.md out in an empty ledger file, and with `--create` in a missing
 * one; the write engine (`loadWritable`) calls in here, and `new` adds its
 * notes. The commit itself is the ordinary locked write (`writeAtomically`
 * creates an absent file).
 */
import { statSync, type Stats } from "node:fs";
import { dirname } from "node:path";
import { archiveCompanionPresent, reservedCompanionName } from "./archive-file.js";
import { inputsRefusal, replayCommand, type RunContext } from "./cli-preview.js";
import { err, type CliResult } from "./cli-result.js";
import { isLocalReview, retryPreview } from "./cli-token.js";
import type { Loaded } from "./edit-plan.js";
import { ABSENT_STAT, currentFile, joinDocument, type Document } from "./io.js";
import { snapshotOf } from "./ledger-document.js";
import { packagedTemplate } from "./package-root.js";

/**
 * An empty ledger file, laid out from the packaged template (first-run spec
 * §3): the template's lines and text, the file's own format and stat. Refused
 * when the ledger's archive exists (an empty ledger with an archive was most
 * likely truncated) or the template cannot be read.
 */
export function freshLedger(context: RunContext, file: string, path: string, doc: Document): { doc: Document; lines: string[] } | CliResult {
  // An archive file or a lock name belongs to another ledger: never lay a ledger out there.
  const reserved = reservedCompanionName(path);
  if (reserved) return err(`issuemd: refusing to lay out a new ledger in '${file}': ${reserved}\n`, 2);
  const archive = archiveCompanionPresent(path);
  if (archive) {
    return err(`issuemd: refusing to lay out a new ledger in '${file}': the ledger is ${doc.stat === ABSENT_STAT ? "missing" : "empty"} but its archive '${archive}' exists; ` +
      "it was probably truncated, moved or deleted — restore it (for example from git)\n", 3);
  }
  const template = packagedTemplate();
  if ("problem" in template) return err(`issuemd: cannot lay out a new ledger in '${file}': ${template.problem}\n`, 2);
  context.freshLedger = true;
  const text = template.text.endsWith("\n") ? template.text.slice(0, -1) : template.text;
  return { doc: { ...doc, text: `${text}\n`, finalNewline: true }, lines: text.split("\n") };
}

/** Whether anything (a file, a link, a directory) is at `path`. */
export const existsEntry = (path: string): boolean => currentFile(path) !== undefined;

/** A path that names a directory (`dir/`, or `dir\` on Windows): never a ledger file to create. */
export const directoryShaped = (file: string): boolean => file.endsWith("/") || (process.platform === "win32" && file.endsWith("\\"));

/**
 * `new --create` on a missing file: a virtual empty source, planned like an
 * empty file in preview and apply alike, so a preview token applies. The
 * commit creates the file (`writeAtomically` with an absent source).
 */
export function absentLedger(context: RunContext, file: string, expected: string | undefined, beforeToken?: (content: string) => void): Loaded | CliResult {
  if (directoryShaped(file)) return err(`issuemd: cannot create '${file}': the path names a directory; --create makes a ledger file\n`, 2);
  const directory = dirname(file);
  let parent: Stats;
  try {
    parent = statSync(directory);
  } catch (error) {
    return err(`issuemd: cannot create '${file}': its directory '${directory}' ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "does not exist" : "cannot be read"}; --create never creates directories\n`, 2);
  }
  if (!parent.isDirectory()) return err(`issuemd: cannot create '${file}': '${directory}' is not a directory\n`, 2);
  context.target = { file, path: file };
  const empty: Document = { text: "", bom: false, eol: "\n", finalNewline: true, stat: ABSENT_STAT };
  const snapshot = snapshotOf("");
  const laid = freshLedger(context, file, file, empty);
  if ("code" in laid) return laid;
  beforeToken?.(joinDocument(laid.lines, laid.doc));
  const refusal = expected == null ? undefined : inputsRefusal(context, file, file, false);
  if (refusal) return refusal;
  if (expected != null && !isLocalReview(context.gate) && expected !== snapshot) {
    return retryPreview(context, `issuemd: E130 '${file}' changed since snapshot ${expected} (now absent); re-read or re-run the dry-run, review again, then retry\n`, "ledger-changed");
  }
  return { ...laid, path: file, links: 1, snapshot, diffBase: [], absent: true };
}

/** The first-run notes of `new`: the template note, or how to create a missing file. */
export function startedLedger(context: RunContext, result: CliResult): CliResult {
  if (result.code === 0 && context.freshLedger) {
    return { ...result, stderr: `${result.stderr}note: laid out a new ledger from TEMPLATE.md; rename its '<项目名>' title\n` };
  }
  // A directory-shaped path (`dir/`) is never offered as a file to create.
  if (result.code === 0 || !context.ledgerMissing || context.startsLedger?.create || context.file == null || directoryShaped(context.file)) return result;
  const nextCommand = replayCommand(context.argv, new Set(), "--create");
  return {
    ...result,
    stderr: `${result.stderr}To start a new ledger here, rerun with --create (an existing empty file is laid out too).\nnext: ${nextCommand}\n`,
    meta: { ...result.meta, nextCommand },
  };
}


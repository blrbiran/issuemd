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
 * Why no ledger can start at `path` (first-run spec 2, §6), or nothing: the
 * one rule `new` refuses by and offers `--create` by. An archive or lock name
 * belongs to another ledger; a live archive companion means the ledger was
 * most likely truncated, moved or deleted; `--create` makes a file in an
 * existing directory and never a directory.
 */
export function startBlocker(file: string, path: string, absent: boolean): { reason: string; code: 2 | 3 } | undefined {
  if (absent) {
    if (directoryShaped(file)) return { reason: "the path names a directory; --create makes a ledger file", code: 2 };
    const directory = dirname(file);
    let parent: Stats;
    try {
      parent = statSync(directory);
    } catch (error) {
      return { reason: `its directory '${directory}' ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "does not exist" : "cannot be read"} (issuemd never creates directories)`, code: 2 };
    }
    if (!parent.isDirectory()) return { reason: `'${directory}' is not a directory`, code: 2 };
  }
  const reserved = reservedCompanionName(path);
  if (reserved) return { reason: reserved, code: 2 };
  const archive = archiveCompanionPresent(path);
  if (archive) {
    return { reason: `the ledger is ${absent ? "missing" : "empty"} but its archive '${archive}' exists; ` +
      "it was probably truncated, moved or deleted — restore it (for example from git)", code: 3 };
  }
  return undefined;
}

/**
 * An empty ledger file, laid out from the packaged template (first-run spec
 * §3): the template's lines and text, the file's own format and stat. Refused
 * where no ledger can start (`startBlocker`) or the template cannot be read.
 */
export function freshLedger(context: RunContext, file: string, path: string, doc: Document): { doc: Document; lines: string[] } | CliResult {
  const blocked = startBlocker(file, path, doc.stat === ABSENT_STAT);
  if (blocked) return err(`issuemd: cannot start a ledger at '${file}': ${blocked.reason}\n`, blocked.code);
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
  if (result.code === 0 || !context.ledgerMissing || context.startsLedger?.create || context.file == null) return result;
  // `--create` is offered only where it can succeed (#417): otherwise the
  // obstacle is named and there is no next command.
  const blocked = startBlocker(context.file, context.file, true);
  if (blocked) return { ...result, stderr: `${result.stderr}This path cannot start a ledger: ${blocked.reason}\n` };
  const nextCommand = replayCommand(context.argv, new Set(), "--create");
  return {
    ...result,
    stderr: `${result.stderr}To start a new ledger here, rerun with --create (an existing empty file is laid out too).\nnext: ${nextCommand}\n`,
    meta: { ...result.meta, nextCommand },
  };
}

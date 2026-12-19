/**
 * Starting a ledger (first-run spec §3, spec 3 §2), in one place: `new` lays
 * the packaged TEMPLATE.md out in an empty or a missing ledger file, and only
 * `--create` lets it commit a missing one; the write engine (`loadWritable`,
 * `readOnlyRefusal`) calls in here, and `new` adds its notes. The commit itself is the ordinary locked write (`writeAtomically`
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
import { ledgerLanguage, VOCABULARIES } from "./vocabulary.js";

/**
 * Why no ledger can start at `path` (first-run spec 2, §6), or nothing: the
 * one rule `new` refuses by, before it plans anything. An archive or lock
 * name belongs to another ledger; a live archive companion means the ledger
 * was most likely truncated, moved or deleted; a ledger is a file in an
 * existing directory, never a directory.
 */
export function startBlocker(file: string, path: string, absent: boolean): { reason: string; code: 2 | 3 } | undefined {
  if (absent) {
    if (directoryShaped(file)) return { reason: "the path names a directory; a ledger is a file", code: 2 };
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
 * `new` on a missing file: a virtual empty source, planned like an empty file
 * in preview and apply alike, so a preview token applies (first-run spec 3
 * §2). Only `--create` lets the commit create the file (`writeAtomically`
 * with an absent source; `readOnlyRefusal` refuses it otherwise).
 */
export function absentLedger(context: RunContext, file: string, expected: string | undefined, beforeToken?: (content: string) => void): Loaded | CliResult {
  context.target = { file, path: file };
  context.startsLedger = { ...context.startsLedger!, absent: true };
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

/**
 * The first-run notes of a successful `new`: the template note, and for a
 * missing file previewed without --create, first, that the path is new
 * (`creates` in --json), so a mistyped path is seen before its next command.
 */
/** The title placeholder of the packaged template (`<Project>` / `<项目名>`), from its own H1. */
function templatePlaceholder(): string {
  const template = packagedTemplate();
  const h1 = "text" in template ? template.text.split("\n", 1)[0] ?? "" : "";
  const lang = "text" in template ? ledgerLanguage(template.text.split("\n")) : "zh";
  return /<[^>]+>/.exec(h1)?.[0] ?? VOCABULARIES[lang].templateProject;
}

export function startedLedger(context: RunContext, result: CliResult): CliResult {
  if (result.code !== 0 || !context.freshLedger) return result;
  const absent = context.startsLedger?.absent === true;
  const missing = absent && !context.startsLedger!.create ? `note: '${context.file}' does not exist; applying creates it (the next command carries --create)\n` : "";
  return {
    ...result,
    stderr: `${missing}${result.stderr}note: laid out a new ledger from TEMPLATE.md; rename its '${templatePlaceholder()}' title\n`,
    ...absent ? { meta: { ...result.meta, extra: { ...result.meta?.extra, creates: true } } } : {},
  };
}

/**
 * An apply on a missing file without --create (first-run spec 3 §2): the
 * whole command planned there, so the same command with --create succeeds.
 */
export function uncreatedRefusal(context: RunContext, file: string): CliResult {
  const nextCommand = replayCommand(context.argv, new Set(), "--create");
  return {
    ...err(`issuemd: cannot open '${file}': not found; to start a new ledger here, rerun with --create\nnext: ${nextCommand}\n`, 2),
    meta: { nextCommand },
  };
}

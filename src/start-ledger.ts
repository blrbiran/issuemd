/**
 * Starting a ledger (first-run spec §3, spec 3 §2), in one place: `new` lays
 * the packaged TEMPLATE.md out in an empty or a missing ledger file, and only
 * `--create` lets it commit a missing one; the write engine (`loadWritable`,
 * `readOnlyRefusal`) calls in here, and `new` adds its notes. The commit itself is the ordinary locked write (`writeAtomically`
 * creates an absent file).
 */
import { statSync, type Stats } from "node:fs";
import { dirname } from "node:path";
import { archiveCompanionPresent } from "./archive-file.js";
import { ledgerNameProblem } from "./ledger-target.js";
import { inputsRefusal, replayCommand, type RunContext } from "./cli-preview.js";
import { err, type CliResult } from "./cli-result.js";
import { isLocalReview, retryPreview } from "./cli-token.js";
import type { Loaded } from "./edit-plan.js";
import { bodyLanguage } from "./foreign-spellings.js";
import { ABSENT_STAT, currentFile, joinDocument, type Document } from "./io.js";
import { snapshotOf } from "./ledger-document.js";
import { formatRow } from "./ledger-edit.js";
import { STATUS_END, starterStatuses, statusBlockLines } from "./statuses.js";
import { hasCjk, tableColumns, VOCABULARIES, type Lang, sectionHeading } from "./vocabulary.js";


/** What a new issue brings: the starter's language is read from these. `body` is its text as given. */
export type StarterInput = { readonly title?: string; readonly status?: string; readonly criteria?: string | readonly string[]; readonly body?: Buffer };

/**
 * The starter's language for `new` on an empty or missing file (round 11 §7,
 * #428, D4; round 32), once every input is read. A ledger's language is the
 * language of its format words, so those decide first: a status that is a
 * starter word (review I7), then the bodies' labels when they are all of one
 * language. Only without them does the prose count: a title, status or
 * criteria with a Han character starts a Chinese ledger, anything else English.
 */
export function inputLanguage(items: readonly StarterInput[]): Lang {
  for (const { status } of items) {
    const lang = status === undefined ? undefined : (["zh", "en"] as const).find((candidate) => starterStatuses(candidate).names.includes(status));
    if (lang) return lang;
  }
  const labels = new Set(items.flatMap(({ body }) => (body && bodyLanguage(body.toString("utf8").replace(/^\uFEFF/u, "").split(/\r?\n/u))) ?? []));
  if (labels.size === 1) return [...labels][0]!;
  const texts = items.flatMap(({ title, status, criteria }) => [title, status, ...(typeof criteria === "string" ? [criteria] : criteria ?? [])]);
  return texts.some((text) => text !== undefined && hasCjk(text)) ? "zh" : "en";
}

/**
 * The starter ledger of a language, from the vocabulary — the only copy of
 * the layout (round 10); TEMPLATE.md is the English one, kept equal by a test.
 */
export function starterLines(lang: Lang): string[] {
  const words = VOCABULARIES[lang];
  const statuses = starterStatuses(lang);
  const table = (kind: "open" | "closed") => {
    const columns = tableColumns(words, kind);
    return [formatRow([...columns]), `|${columns.map(() => "---").join("|")}|`];
  };
  return [
    words.h1Placeholder, "", ...words.preamble, "",
    sectionHeading(words, "guide"), "", "<!-- issuemd:guide:begin -->", ...words.guideRows, "<!-- issuemd:guide:end -->", "",
    sectionHeading(words, "statuses"), "", statuses.defaults.marker, ...statusBlockLines(statuses.entries, words), STATUS_END, "",
    sectionHeading(words, "index"), "", ...table("open"), "",
    sectionHeading(words, "closed"), "", ...table("closed"), "",
    sectionHeading(words, "body"), "",
    sectionHeading(words, "appendix"),
  ];
}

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
  const unusable = ledgerNameProblem(path);
  if (unusable) return { reason: unusable, code: 2 };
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
  context.freshLedger = true;
  const lines = starterLines(context.startsLedger?.lang?.() ?? "en");
  return { doc: { ...doc, text: `${lines.join("\n")}\n`, finalNewline: true }, lines };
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
/** What `new` says after laying a starter out, and how to get the other language. */
const starterNote = (lang: Lang) => lang === "en"
  ? `note: laid out a new ledger (TEMPLATE.md); rename its '${VOCABULARIES[lang].templateProject}' title (a Chinese status word, body label, title or criterion starts a Chinese ledger)\n`
  : `note: laid out a new ledger (the Chinese starter, from the Chinese status word, body label, title or criterion); rename its '${VOCABULARIES[lang].templateProject}' title\n`;

export function startedLedger(context: RunContext, result: CliResult): CliResult {
  if (result.code !== 0 || !context.freshLedger) return result;
  const absent = context.startsLedger?.absent === true;
  const missing = absent && !context.startsLedger!.create ? `note: '${context.file}' does not exist; applying creates it (the next command carries --create)\n` : "";
  return {
    ...result,
    stderr: `${missing}${result.stderr}${starterNote(context.startsLedger?.lang?.() ?? "en")}`,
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

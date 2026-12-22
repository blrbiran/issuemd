import { exactKey, parseExactId } from "./issue-id.js";
/**
 * Small, CLI-wide helpers that depend only on the standard library or on
 * modules outside `cli.ts`: argument merging, archive-name hints and the two "this ledger cannot be used"
 * refusals.
 *
 * They live here so `cli.ts` keeps only dispatch, command flow and the write
 * transaction (round 60, #288). Round 62 added the option table and the
 * helpers the read commands and the write verbs share: opening a ledger, the
 * archive path it implies, label near-matches, and the expunged-issue refusal.
 */

import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { archiveFileFor, archiveHeaderLedger, archiveNameOf, readArchiveFor, type ArchiveRead } from "./archive-file.js";
import { readSetIdentity, type ReadSetEntry } from "./cli-preview.js";
import { cannotOpen, err, type CliResult } from "./cli-result.js";
import { inventoryExpungeTo } from "./expunge-to.js";
import { LEDGER } from "./cli-text.js";
import { expungedIds, retirementId, type parseLedger } from "./ledger.js";
import { labelName } from "./ledger-edit.js";
import { readLedgerDocument, type LedgerDocument } from "./ledger-document.js";
import type { StatusDeclaration } from "./statuses.js";

/**
 * `list` accepts the same filter more than once; parseArgs keeps only the
 * last. Merge repeats into one comma list before parsing so `--status a
 * --status b` means the union (dogfood #200), as `--status a,b` already did.
 */
export function mergeListFilters(argv: string[]): string[] {
  if (argv[0] !== "list") return argv;
  const out: string[] = [];
  const seen = new Map<string, { index: number; values: string[] }>();
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    if (token === "--") { out.push(...argv.slice(index)); break; }
    let consumed = false;
    for (const name of ["--priority", "--status"] as const) {
      if (token === name && index + 1 < argv.length && !/^-.+/u.test(argv[index + 1]!)) {
        const entry = seen.get(name);
        if (entry) {
          entry.values.push(argv[index + 1]!);
          out[entry.index] = `${name}=${entry.values.join(",")}`;
        } else {
          seen.set(name, { index: out.push(`${name}=${argv[index + 1]}`) - 1, values: [argv[index + 1]!] });
        }
        index++;
        consumed = true;
        break;
      }
      if (token.startsWith(`${name}=`)) {
        const value = token.slice(name.length + 1);
        const entry = seen.get(name);
        if (entry) {
          entry.values.push(value);
          out[entry.index] = `${name}=${entry.values.join(",")}`;
        } else {
          seen.set(name, { index: out.push(token) - 1, values: [value] });
        }
        consumed = true;
        break;
      }
    }
    // A lone `--priority` (no value) falls through so parseArgs still reports
    // the missing argument; everything not merged passes through untouched.
    if (!consumed) out.push(token);
  }
  return out;
}

/** The archive file a default close would write for `file`, for hints. */
export function archiveNameHint(file: string): string {
  try {
    return archiveNameOf(lstatSync(file).isSymbolicLink() ? realpathSync(file) : file) ?? "<stem>.archive.md";
  } catch {
    return "<stem>.archive.md";
  }
}

export const isFindPattern = (word: string | undefined): word is string => !!word && !/[\r\n]/.test(word);

/** A ledger path that is really an archive file is a refusal, not a parse. */
export function archiveFileRefusal(file: string, text: string): CliResult | undefined {
  const ledger = archiveHeaderLedger(text);
  if (ledger === undefined) return undefined;
  return err(`issuemd: '${file}' is the archive file of '${join(dirname(file), ledger)}'; pass the ledger\n`, 2);
}

/** `parseLedger` returns diagnostics instead of throwing; views need them up front. */
export function unusableLedger(ledger: ReturnType<typeof parseLedger>): CliResult | null {
  const missing = ledger.errors.filter(({ code }) => code === "E120");
  if (missing.length === 0) return null;
  return err(missing.map(({ code, message }) => `${code}: ${message}`).join("\n") + "\n", 3);
}

/** Every writer opens through this check; it requires no export file I/O. */
export function requireIntactExportRoutes<S extends { ledger: ReturnType<typeof parseLedger> }>(source: S | CliResult): S | CliResult {
  if ("code" in source) return source;
  const damaged = inventoryExpungeTo(source.ledger).proofErrors[0];
  return damaged ? err(`issuemd: E134 at L${damaged.line}: ${damaged.message}; restore the export route record before writing\n`, 3) : source;
}

export const OPTIONS = {
  json: { type: "boolean" },
  positions: { type: "boolean" },
  "include-expunged": { type: "boolean" },
  "help": { type: "boolean", short: "h" },
  version: { type: "boolean" },
  strict: { type: "boolean" },
  "verify-commits": { type: "boolean" },
  markdown: { type: "boolean" },
  // limits
  "body-bytes": { type: "string" },
  "body-lines": { type: "string" },
  clear: { type: "boolean" },
  confirm: { type: "boolean" },
  legacy: { type: "boolean" },
  // list
  status: { type: "string" },
  priority: { type: "string" },
  open: { type: "boolean" },
  closed: { type: "boolean" },
  all: { type: "boolean" },
  // show
  label: { type: "string" },
  occurrence: { type: "string" },
  archived: { type: "boolean" },
  "orphan-section": { type: "boolean" },
  relocate: { type: "boolean" },
  retire: { type: "boolean" },
  "restore-retired": { type: "boolean" },
  "retired-section": { type: "boolean" },
  "body-only": { type: "boolean" },
  // shared write options
  "dry-run": { type: "boolean" },
  "if-unchanged": { type: "string" },
  "if-plan": { type: "string" },
  adopt: { type: "string", multiple: true },
  // new
  title: { type: "string" },
  id: { type: "string" },
  "allow-duplicate-title": { type: "boolean" },
  "allow-empty-body": { type: "boolean" },
  "body-file": { type: "string" },
  "from-manifest": { type: "string" },
  "drop-criteria": { type: "boolean" },
  "allow-archived-drop": { type: "boolean" },
  append: { type: "boolean" },
  before: { type: "string" },
  "move-evidence": { type: "string" },
  "drop-block": { type: "string" },
  relabel: { type: "string" },
  drop: { type: "boolean" },
  // close
  criteria: { type: "string" },
  "criteria-file": { type: "string" },
  "add-item": { type: "string", multiple: true },
  "set-item": { type: "string", multiple: true },
  "item-text": { type: "string", multiple: true },
  "remove-item": { type: "string", multiple: true },
  note: { type: "string" },
  "note-file": { type: "string" },
  "notes-manifest": { type: "string", multiple: true },
  "notes-dir": { type: "string", multiple: true },
  supersedes: { type: "string", multiple: true },
  "archive-patch": { type: "boolean" },
  "criteria-from-body": { type: "boolean" },
  "no-criteria": { type: "boolean" },
  "keep-body": { type: "boolean" },
  "drop-body": { type: "boolean" },
  skeleton: { type: "boolean" },
  "to-archive": { type: "boolean" },
  to: { type: "string" },
  "criteria-to-archive": { type: "boolean" },
  "replace-archived-criteria": { type: "boolean" },
  summary: { type: "string" },
  "criteria-manifest": { type: "string" },
  "from-archive": { type: "boolean" },
  "all-open": { type: "boolean" },
  "keep-latest": { type: "string" },
  "notes-to-archive": { type: "boolean" },
  "close-notes": { type: "string" },
  "closed-records": { type: "boolean" },
  bodies: { type: "string" },
  section: { type: "string", multiple: true },
  keep: { type: "string", multiple: true },
  block: { type: "string", multiple: true },
  // sync
  statuses: { type: "boolean" },
  add: { type: "string" },
  class: { type: "string" },
  guide: { type: "boolean" },
  "fix-tables": { type: "boolean" },
  titles: { type: "boolean" },
  "criteria-labels": { type: "boolean" },
  "merge-nearby": { type: "boolean" },
  "criteria-items": { type: "boolean" },
  // #326: retire only the named gaps (`--ids '1-10,15'`, repeatable).
  ids: { type: "string", multiple: true },
  "drop-record": { type: "string" },
  "accept-flat": { type: "string" },
  force: { type: "boolean" },
  "fix-hashes": { type: "boolean" },
  expunged: { type: "boolean" },
  skipped: { type: "boolean" },
  "depends-on": { type: "string" },
  relations: { type: "boolean" },
  remove: { type: "boolean" },
  "archive-lost": { type: "boolean" },
  "repair-export": { type: "string", multiple: true },
  "blank-lines": { type: "boolean" },
  "appendix-strays": { type: "boolean" },
  "require-complete": { type: "boolean" },
  prefer: { type: "string" },
  "move-progress": { type: "boolean" },
  "drop-progress": { type: "boolean" },
  // adopt
  report: { type: "string" },
  "status-class": { type: "string", multiple: true },
  create: { type: "boolean" },
  // list
  expand: { type: "boolean" },
  "ids-only": { type: "boolean" },
  "with-body": { type: "boolean" },
  fields: { type: "string" },
} satisfies NonNullable<ParseArgsConfig["options"]>;

export type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

// ---- shared helpers ----------------------------------------------------

/**
 * Read `file` from disk or stdin. Returns a CliResult on failure so callers
 * can just forward it — no raw ENOENT stack traces reach the user.
 */
export function loadFile(file: string): LedgerDocument | CliResult {
  try {
    // A FIFO or device would block `readFileSync` forever (round 60: the
    // preview-token path is reached before the regular-file check a write
    // already had). A named input must be a regular file.
    if (file !== "-" && !statSync(file).isFile()) return err(`issuemd: cannot open '${file}': expected a regular file\n`, 2);
    const document = readLedgerDocument(file);
    // Stdin has no directory and no archive file (spec §1); only a named file is checked.
    const archived = file === "-" ? undefined : archiveFileRefusal(file, document.src);
    return archived ?? document;
  } catch (e) {
    return cannotOpen(file, e);
  }
}

// ---- read commands -----------------------------------------------------

/**
 * The archive file for `check`, resolved like a write resolves the ledger (a
 * symlinked ledger's archive sits beside its target). Absent and pointer-free
 * is the common case and reports nothing.
 */
/** `archiveForCheck`, read at most once (a batch plans many ids on one archive). */
export function onceArchive(file: string): () => ArchiveRead | undefined {
  let read: { value: ArchiveRead | undefined } | undefined;
  return () => (read ??= { value: archiveForCheck(file) }).value;
}

export function ledgerFilePath(file: string): string {
  const symlink = lstatSync(file).isSymbolicLink();
  // ENOENT here means the link exists but its target is missing.
  return symlink ? realpathSync(file) : file;
}

/** Where a missing `file` would be created (its real parent joined with its name), or undefined when something is there. */
function absentEntry(file: string): string | undefined {
  try {
    lstatSync(file);
    return undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(realpathSync(dirname(file)), basename(file));
  }
}

export function archiveReadSet(file: string, canonicalPath = false): ReadSetEntry[] {
  try {
    // A missing ledger (`new --create`) is looked up where it will be created.
    const ledger = canonicalPath ? absentEntry(file) ?? realpathSync(file) : ledgerFilePath(file);
    const archive = archiveFileFor(ledger);
    return [{ name: "archive", ...("path" in archive ? archive : { path: ledger, state: `lookup:${archive.problem}` }) }];
  } catch (error) {
    // Leave ledger-open diagnostics, including ENOENT, to the real open.
    return [{ name: "archive", path: file, state: `unavailable:${(error as NodeJS.ErrnoException).code ?? "unknown"}` }];
  }
}

/** A derived companion lookup that can add inputs to a single-new preview. */
export function hasArchiveDependency(file: string): boolean {
  const archive = archiveReadSet(file, true)[0];
  return archive !== undefined && (archive.state !== undefined || readSetIdentity(archive.path) !== "absent");
}

export function archiveForCheck(file: string, siblings = true): ArchiveRead | undefined {
  try {
    const path = ledgerFilePath(file);
    // Siblings are read only when the archive is missing (#258 hint).
    return readArchiveFor(path, { siblings });
  } catch (error) {
    return archiveReadThrew(error);
  }
}

/** `readArchiveFor` that reports a throw (an unlistable directory, say) as a problem instead (parked item 5). */
export function readArchiveOrProblem(path: string): ArchiveRead {
  try {
    return readArchiveFor(path);
  } catch (error) {
    return archiveReadThrew(error);
  }
}

export const archiveReadThrew = (error: unknown): ArchiveRead => ({ problem: `cannot read the archive file: ${(error as Error).message}` });

/** Rows in `status`'s category, used by close/reopen/status decisions. */
export function statusCategory(statuses: StatusDeclaration, status: string): "open" | "closed" | undefined {
  return statuses.classOf.get(status);
}

/** An exact canonical ID reserved by the expunged marker. */
export function isExpunged(ledger: ReturnType<typeof parseLedger>, id: string): boolean {
  const exact = parseExactId(id);
  return exact !== undefined && exactKey(exact) === id && expungedIds(ledger).ids.has(retirementId(exact));
}

/** A failure can carry the decoded destination alongside its human-readable message. */
export function expungedRefusal(message: string, code: number, expungedTo?: string, notes: string[] = []): CliResult {
  return { ...err(`${message}\n${notes.map((note) => `note: ${note}\n`).join("")}`, code), ...(expungedTo === undefined ? {} : { expungedTo }) };
}

/** Last nonblank body line, or the heading line for an empty body. */
export function bodyContentEnd(lines: string[], heading: number, end: number): number {
  while (end > heading && lines[end - 1]!.trim() === "") end--;
  return end;
}

/** Replace or append text under an open issue's heading (dogfood #16/#24/#97). */
/** Normalise a label for near-match comparison: NFKC, no spaces, lower case. */
export const labelKey = (value: string) => labelName(value).normalize("NFKC").replace(/\s+/gu, "").toLowerCase();

/** Levenshtein distance, bounded: callers only care about 0/1/2. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = next;
  }
  return prev[b.length]!;
}

export function nearestMatch(wanted: string, choices: readonly string[]): string | undefined {
  let best = 3;
  let match: string | undefined;
  for (const choice of choices) {
    const score = editDistance(wanted, choice);
    if (score < best) {
      best = score;
      match = choice;
    } else if (score === best) match = undefined;
  }
  return match;
}

/**
 * The closest existing label to a misspelled one, or "" when nothing is close
 * (dogfood #199: `**验收标准**` got "no visible label" with no hint).
 */
export function suggestLabel(wanted: string, available: string[]): string {
  const key = labelKey(wanted);
  // A suggestion hides the candidate list (round 38 #199), so it must be a
  // real near miss: two edits on a two-character name (缘由 → 现象) is not.
  const limit = Math.min(2, Math.max(1, Math.floor([...key].length / 2)));
  let best: { label: string; score: number } | undefined;
  for (const label of available) {
    const other = labelKey(label);
    if (other === key) continue;
    const score = other.includes(key) || key.includes(other) ? 1 : editDistance(key, other);
    if (score <= limit && (!best || score < best.score)) best = { label, score };
  }
  return best && best.score <= 2 ? `; did you mean **${best.label}**?` : "";
}

/**
 * The one executable way to make a repeated label unique (dogfood #216): no
 * verb renames a label, so name the round trip instead of "rename one".
 */
export function renameCopyHint(id: string, name = "NAME"): string {
  return `rename one with issuemd body ${LEDGER} ${id} --relabel "${name}" --to "NEW" --occurrence N`;
}

/**
 * `--occurrence N` (round 37, #201/#216): a separate flag rather than a
 * `LABEL#2` suffix, because label text may itself end in `#12` (an issue
 * reference), and a flag never changes how an existing label string parses.
 */
export function parseOccurrence(v: Values, verb: string): number | undefined | CliResult {
  if (v.occurrence == null) return undefined;
  if (!/^[1-9]\d{0,5}$/.test(v.occurrence)) return err(`issuemd ${verb}: --occurrence expects a positive integer, got '${v.occurrence}'\n`, 2);
  return Number(v.occurrence);
}

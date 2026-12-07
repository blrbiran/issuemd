/**
 * Small, CLI-wide helpers that depend only on the standard library or on
 * modules outside `cli.ts`: argument merging, the JSON envelope for read
 * failures, archive-name hints and the two "this ledger cannot be used"
 * refusals.
 *
 * They live here so `cli.ts` keeps only dispatch, command flow and the write
 * transaction (round 60, #288).
 *
 * @internal
 */

import { lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ParseArgsConfig } from "node:util";
import { archiveHeaderLedger, archiveNameOf } from "./archive-file.js";
import { err, type CliResult } from "./cli-result.js";
import { shellQuote } from "./cli-text.js";
import type { parseLedger } from "./ledger.js";

/** Write commands whose second positional (after FILE) is one issue id. */
export const PER_ID_WRITES = new Set<string>(["close", "reopen", "status", "rename", "body", "criteria", "narrow", "priority", "split", "prune"]);

/** The `--json` failure envelope for a read command. */
export function jsonReadFailure(command: string, result: CliResult): CliResult {
  const { code, stderr, meta } = result;
  if (code === 0 || result.stdout !== "") return result;
  // `show` id misses already include the requested id and ledger snapshot.
  const body = { ok: false, code, command, id: meta?.id, error: stderr.trimEnd(), snapshot: meta?.snapshot };
  return { code, stdout: JSON.stringify(body) + "\n", stderr };
}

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
    let consumed = false;
    for (const name of ["--priority", "--status"] as const) {
      if (token === name && index + 1 < argv.length) {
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

/**
 * When `find FILE PATTERN` gets a `-`-prefixed pattern, parseArgs reports it as
 * an unknown option and its suggested snippet cannot be run (dogfood #197).
 * Recover the pattern and the FILE from argv and print the working command.
 */
export function findDashPatternHint(argv: string[], error: Error, known: (arg: string) => boolean): string | undefined {
  if (argv[0] !== "find") return undefined;
  if ((error as NodeJS.ErrnoException).code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION") return undefined;
  // Node reports `-f`; Bun's parseArgs reports `f`. Either way the raw argv
  // word below is the authority.
  const reported = /Unknown option '(.+?)'/.exec(error.message)?.[1];
  if (!reported) return undefined;
  const positionals = argv.slice(1).filter((arg) => !arg.startsWith("-"));
  const file = positionals[0];
  if (!file) return undefined;
  // Node splits `-file` into short options and reports only `-f` (dogfood
  // #208); the pattern is the raw argv word that no known option explains.
  const raw = argv.slice(1).filter((arg) => arg.startsWith("-") && arg !== "--" && arg !== "-" && !known(arg));
  if (raw.length !== 1) return undefined;
  return `issuemd: Unknown option '${reported}'.\n` +
    "To search for a pattern starting with '-', put it after FILE and '--':\n" +
    `  issuemd find ${shellQuote(file)} -- ${shellQuote(raw[0]!)}\n` +
    `If '${raw[0]}' was meant as an option, run 'issuemd find --help'.\n` +
    "Try 'issuemd --help'.\n";
}

/** Options a token spells, for `findDashPatternHint`. */
export function knownOptionFor(OPTIONS: NonNullable<ParseArgsConfig["options"]>): (arg: string) => boolean {
  return (arg: string) => arg.startsWith("--")
    ? Object.hasOwn(OPTIONS, arg.slice(2).split("=")[0]!)
    : arg.length === 2 && Object.values(OPTIONS).some((option) => "short" in option && option.short === arg[1]);
}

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

/** Drop leading and trailing blank lines; internal ones are content. */
export function trimBlank(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  return lines.slice(start, end);
}
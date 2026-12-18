/**
 * issuemd CLI — a single-file issue ledger tool.
 *
 * One entry point, one spelling per action:
 *   issuemd check   FILE [--json] [--strict] [--verify-commits]
 *   issuemd list    FILE [--status S] [--priority P] [--closed | --all] [--json]
 *   issuemd show    FILE ID [--json] [--label NAME]
 *   issuemd counts  FILE [--json]
 *   issuemd read    FILE <H2 标题>
 *
 * The write verbs (new/close/reopen/status/rename/sync) live below the read
 * verbs and all end in the same gate: build lines → re-check in memory →
 * print a diff or replace the file atomically.
 *
 * Exit codes:
 *   0  success
 *   1  no such issue / empty result
 *   2  usage or I/O error
 *   3  ledger validation failed
 */
import { isLocalReview, parseIfUnchanged, retryResult } from "./cli-token.js";
import { INPUT_FLAGS, type RunContext, withInputSnapshot, withNextCommand } from "./cli-preview.js";
import { parseErrorAdvice, unsupportedOptionAdvice } from "./cli-arg-advice.js";
import { nearestMatch, mergeListFilters, OPTIONS } from "./cli-shared.js";
import { jsonPayload, renderEnvelope } from "./cli-envelope.js";
import { targetBeforeInput } from "./cli-target.js";
import { shownAfterWrite } from "./diagnostic-classes.js";
import { ledgerArgument, renderLedgerArgument, renderLedgerArgumentChunks, renderLedgerArgumentDeep, shellQuote } from "./cli-text.js";
import { parseId } from "./issue-id.js";
import { parseArgs } from "node:util";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expungeOperationDestination, expungeTargetState, resolveExpungeDestination } from "./expunge-destination.js";
import { operationDigest } from "./preview-operation.js";
import { acceptsJson, COMMANDS, commandHelp, commandMode, envelopeId, HELP } from "./cli-help.js";
import { err, ok, type CliResult } from "./cli-result.js";

/**
 * Write verbs load only when a write runs (round 67), and only their own
 * family (round 68): `status` never compiles `adopt`, `expunge` or `sync`.
 */
const family = <T>(load: () => Promise<T>) => {
  let module: Promise<T> | undefined;
  return () => (module ??= load());
};
const bodyVerbs = family(() => import("./commands/body.js"));
const criteriaVerbs = family(() => import("./commands/criteria.js"));
const issueVerbs = family(() => import("./commands/issue-edit.js"));
const closeVerbs = family(() => import("./commands/close.js"));
const maintenanceVerbs = family(() => import("./commands/maintenance.js"));
const adoptVerb = family(() => import("./commands/adopt.js"));

type Command = keyof typeof COMMANDS;

function withRetrySnapshot(result: CliResult): CliResult {
  const detail = result.meta?.retry;
  if (!detail || detail.reason === "lock-held" || detail.reason === "lock-lost") return result;
  const separator = result.stderr.endsWith("\n") ? "" : "\n";
  return { ...result, stderr: `${result.stderr}${separator}snapshot: ${detail.snapshot} (current; re-run the preview)\n` };
}

const BUILD_DIR = dirname(fileURLToPath(import.meta.url));
const installedPackage = (() => {
  for (const root of [resolve(BUILD_DIR, ".."), resolve(BUILD_DIR, "../..")]) {
    try {
      const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { name?: string; version?: string };
      if (pkg.name === "@blrbiran/issuemd" && pkg.version) return { root, version: pkg.version };
    } catch {
      // Try the package root relative to the other supported runtime layout.
    }
  }
})();
/** The package version `--version` prints (the public API re-exports it). */
export const VERSION: string = installedPackage?.version ?? "unknown";

function buildSource(): string {
  const distribution = resolve(BUILD_DIR, "..");
  if (!installedPackage || distribution === installedPackage.root) return "unknown";
  try {
    const witness = JSON.parse(readFileSync(resolve(distribution, "build-info.json"), "utf8"));
    if (typeof witness?.commit === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(witness.commit) && typeof witness.dirty === "boolean") {
      return `${witness.commit} ${witness.dirty ? "dirty" : "clean"}`;
    }
  } catch { /* Raw source and older builds may have no witness. */ }
  return "unknown";
}

function withTemplateHint(file: string, result: CliResult): CliResult {
  if (!installedPackage) return result;
  const windows = process.platform === "win32";
  if (file.endsWith("/") || (windows && file.endsWith("\\"))) return result;
  const template = resolve(installedPackage.root, "TEMPLATE.md");
  // Anchor the destination without collapsing POSIX symlink/.. components.
  const target = windows ? resolve(file) : isAbsolute(file) ? file : `${process.cwd()}/${file}`;
  // POSIX shell quotes are not safe in cmd.exe. On Windows pass shell-neutral
  // ASCII operands and decode them in Node, leaving the template path visible above the command.
  const arg = windows ? (path: string) => Buffer.from(path, "utf8").toString("base64") : shellQuote;
  const paths = windows
    ? "...process.argv.slice(1).map(p => Buffer.from(p, 'base64').toString('utf8'))"
    : "process.argv[1], process.argv[2]";
  const copy = `const fs = require('node:fs'); fs.copyFileSync(${paths}, fs.constants.COPYFILE_EXCL)`;
  const nextCommand = `node -e "${copy}" -- ${arg(template)} ${arg(target)}`;
  return {
    ...result,
    stderr: result.stderr + `To start a new ledger, make sure its parent directory exists, copy the packaged template (${template}), then retry 'issuemd new'.\nnext: ${nextCommand}\n`,
    meta: { ...result.meta, nextCommand },
  };
}

function unknownCommand(word: string, json: boolean): CliResult {
  const suggestion = nearestMatch(word, Object.keys(COMMANDS));
  const hint = suggestion ? `did you mean '${suggestion}'? Try 'issuemd ${suggestion} --help'.` : "Try 'issuemd list FILE' or 'issuemd --help'";
  const result = err(`issuemd: unknown command '${word}'. ${hint}\n`, 2);
  return json
    ? { ...result, stdout: jsonPayload({ ok: false, code: result.code, command: word, error: result.stderr.trimEnd(), ...(suggestion ? { suggestion } : {}) }) }
    : result;
}

function reversedFileAndId(command: string, file: string | undefined, id: string | undefined): boolean {
  if (file == null || !parseId(file) || id == null || !/[/\\]|\.md$/i.test(id)) return false;
  if (!Object.hasOwn(COMMANDS, command) || !/^issuemd \S+\s+FILE ID\b/.test(COMMANDS[command as Command].usage)) return false;
  // A numeric filename is valid. Preserve the command when that path exists.
  try {
    lstatSync(file);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

type BinResult = CliResult & { stdoutChunks?: Iterable<string> };

/** The read verbs load only when a read command runs, so `--version` never pays for them. */
let readCommandsModule: Promise<typeof import("./commands/read.js")> | undefined;
function readModule(): Promise<typeof import("./commands/read.js")> {
  return readCommandsModule ??= import("./commands/read.js");
}

/** The hook's finisher gets the result, or nothing when the call threw. */
type HarvestHook = (argv: readonly string[], stack: string | undefined) => (result?: CliResult) => void;

export async function run(argv: string[]): Promise<CliResult> {
  // Round 73: the golden-corpus harvest (scripts/golden.mjs) installs this
  // hook from a bun test preload; nothing in the package knows how it works.
  const hook = (globalThis as Record<symbol, unknown>)[Symbol.for("issuemd.harvest")] as HarvestHook | undefined;
  if (!hook) return runCommand(argv, false);
  let finish: (result?: CliResult) => void = () => undefined;
  try {
    finish = hook(argv, new Error().stack);
  } catch {
    // Best effort: the harvest never changes a call.
  }
  const end = (result?: CliResult) => {
    try {
      finish(result);
    } catch {
      // Same.
    }
  };
  let result: CliResult;
  try {
    result = await runCommand(argv, false);
  } catch (error) {
    // A call that throws still ends: the hook puts back what it set.
    end();
    throw error;
  }
  end(result);
  return result;
}

/** The bin can stream results without changing the materialized run() API. */
export async function runForBin(argv: string[]): Promise<BinResult> {
  return runCommand(argv, true);
}

/** Run one command. Async so the read module loads only when a read verb runs. */
async function runCommand(argv: string[], streamOutput: boolean): Promise<BinResult> {
  const rawArgv = argv;
  argv = mergeListFilters(argv);
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
      tokens: true,
    });
  } catch (e) {
    const error = e as Error;
    // Stop before `--` so permissive parsing cannot consume it as a value.
    const delimiter = rawArgv.indexOf("--");
    const optionEnd = delimiter < 0 ? rawArgv.length : delimiter;
    const { values: flags, positionals } = parseArgs({
      args: rawArgv.slice(0, optionEnd),
      options: OPTIONS,
      allowPositionals: true,
      strict: false,
    });
    const word = positionals[0] ?? rawArgv[optionEnd + 1];
    // Keep the copyable `find` hint and the `body`/`new` input hint when
    // formatting the same parse failure for JSON callers (#197, #226).
    const advice = parseErrorAdvice(argv, rawArgv, error);
    const inline = /Unknown option '(--(?:body|body-text|text|content))'/.exec(error.message)?.[1];
    const hint = /ambiguous/.test(error.message)
      ? "A value that starts with '-' must be attached with '=', e.g. --title=\"--body-file is confusing\".\n"
      : "";
    let message = advice ?? `issuemd: ${error.message}\n${hint}Try 'issuemd --help'.\n`;
    if (inline && (word === "body" || word === "new")) {
      message = `issuemd ${word}: there is no ${inline} option; body text comes from a file or stdin with --body-file PATH|-, e.g.\n` +
        `  printf '%s\\n' 'text' | issuemd ${word} ${ledgerArgument(positionals[1] ?? "-")} ${word === "body" ? `${positionals[2] ?? "ID"} --append` : "--title T"} --body-file -\n`;
    }
    const refusal = err(message, 2);
    if (word == null || !acceptsJson(word) || flags.json !== true) return refusal;
    // `--help` / `--version` suppress the envelope only for read commands; a
    // write command that produced one before round 42 still does (#282 fix wave).
    const write = commandMode(word, flags.id !== undefined) === "write";
    if ((flags.help !== undefined || flags.version !== undefined) && !write) return refusal;
    return renderEnvelope(word, refusal, "read");
  }

  const { values, positionals } = parsed;
  const head = positionals[0];
  // #403: a single-value option given twice must not silently keep the last
  // value. The same value twice is harmless; two different values are refused.
  const repeated = repeatedOption(parsed.tokens);
  if (repeated && head != null) {
    const refusal = err(`issuemd ${head}: --${repeated.name} is given more than once with different values (${repeated.values.map((value) => `'${value}'`).join(", ")}); pass it once\n`, 2);
    return values.json && Object.hasOwn(COMMANDS, head) && acceptsJson(head)
      ? renderEnvelope(head, refusal, commandMode(head, values.id != null) === "write" ? "write" : "read") : refusal;
  }
  if (head == null) {
    if (values.version) return ok(`${VERSION} (build: ${BUILD_DIR}) (source: ${buildSource()})\n`);
    return values.help ? ok(HELP) : err("issuemd: missing command. Try 'issuemd list FILE' or 'issuemd --help'\n", 2);
  }
  if (Object.hasOwn(COMMANDS, head)) {
    const command = head as Command;
    if (values.help) return ok(commandHelp(command));
    const allowed: readonly string[] = COMMANDS[command].options;
    const stray = Object.keys(values).filter((name) => !allowed.includes(name));
    if (stray.length > 0) {
      const refusal = err(unsupportedOptionAdvice(argv, command, stray), 2);
      return values.json && allowed.includes("json") ? renderEnvelope(command, refusal, "read") : refusal;
    }
    const stdin = INPUT_FLAGS.filter((flag) => values[flag] === "-");
    if (stdin.length > 1) {
      const refusal = err(`issuemd ${command}: ${stdin.map((flag) => `--${flag}`).join(" and ")} both read stdin; use '-' for only one input and a regular file for the other\n`, 2);
      return values.json && allowed.includes("json") ? renderEnvelope(command, refusal, "write", envelopeId(command, positionals[2])) : refusal;
    }
  }
  const mode = commandMode(head, values.id != null);
  const isWrite = mode === "write";
  // Hex is case-insensitive; snapshots are printed (and compared) in lower case.
  if (typeof values["if-unchanged"] === "string") values["if-unchanged"] = values["if-unchanged"].toLowerCase();
  // The read mode rejects the flag itself, regardless of its value.
  const expected = head === "limits" && mode === "read" ? undefined : values["if-unchanged"];
  const gate = expected == null ? undefined : parseIfUnchanged(expected);
  const gates = "tokens" in parsed ? parsed.tokens.filter((token) => token.kind === "option" && token.name === "if-unchanged") : [];
  const hasReviewed = gate?.reviewedEffect != null || gates.length > 1 && gates.some((token) =>
    token.kind === "option" && token.value != null && parseIfUnchanged(token.value.toLowerCase())?.reviewedEffect != null);
  const narrowReview = head === "narrow" && (values.note != null || values["note-file"] != null) &&
    (gate?.reviewedEffect?.version === "r1" || (isLocalReview(gate) &&
      values.criteria == null && values["criteria-file"] == null));
  if (hasReviewed && (gates.length !== 1 || (!narrowReview && !(head === "close" && gate?.reviewedEffect?.version === "r1") && (head !== "body" || values["body-file"] == null)) ||
      values["if-plan"] != null || values["dry-run"] || values.confirm)) {
    const refusal = retryResult("issuemd: a reviewed body token applies only to its ordinary body write; re-run --dry-run\n", { reason: "plan-changed", snapshot: null });
    return isWrite && values.json ? renderEnvelope(head, refusal, "write") : withRetrySnapshot(refusal);
  }
  if (expected != null && !gate) {
    const refusal = err(
      `issuemd: --if-unchanged expects a 16-hex-digit content snapshot or the S-I token printed by the preview, got '${expected}'\n`,
      2,
    );
    return isWrite && values.json ? renderEnvelope(head, refusal, "write") : refusal;
  }
  // Keep the snapshot available for verbs that require a gate. The full
  // token is checked when the target ledger is opened (round 42 B3, #213).
  if (gate) values["if-unchanged"] = gate.ledger;
  if (reversedFileAndId(head, positionals[1], positionals[2])) {
    const refusal = err(`issuemd ${head}: the ledger is the first argument, followed by the issue ID. Use 'issuemd ${head} ${ledgerArgument(positionals[2]!)} ${positionals[1]} ...'.\n`, 2);
    return values.json && acceptsJson(head) ? renderEnvelope(head, refusal, isWrite ? "write" : "read") : refusal;
  }
  const expungeDestination = head === "expunge" && typeof values.to === "string" ? resolveExpungeDestination(values.to) : undefined;
  const destination = expungeDestination && !("refusal" in expungeDestination) ? expungeDestination : undefined;
  const canonicalTo = destination && expungeOperationDestination(destination.path, destination.dirStat, expungeTargetState(destination.path));
  const context: RunContext = {
    argv, reads: [], gate, dryRun: values["dry-run"] === true, file: positionals[1], destination: canonicalTo,
    operation: isWrite ? operationDigest(head, positionals.slice(2), canonicalTo === undefined ? values : { ...values, to: canonicalTo }) : undefined,
    rejectOperation: gate?.operation && (values["if-plan"] != null || (head === "adopt" && !values["dry-run"] && values.report != null))
      ? "use a single preview gate and do not add a report to an apply command" : undefined,
  };

  const dispatch = async (): Promise<BinResult> => {
  switch (head) {
    case "check":
      return (await readModule()).readCommands.check(positionals.slice(1), values, (await import("./body-advice.js")).checkBodyAdvice);
    case "find":
      return (await readModule()).readCommands.find(positionals.slice(1), values, streamOutput);
    case "list":
      return (await readModule()).readCommands.list(positionals.slice(1), values);
    case "show":
      return (await readModule()).readCommands.show(positionals.slice(1), values);
    case "counts":
      return (await readModule()).readCommands.counts(positionals.slice(1), values);
    case "limits":
      return (await issueVerbs()).cmdLimits(context, positionals.slice(1), values);
    case "read":
      return (await readModule()).readCommands.read(positionals.slice(1), values);
    case "new": {
      const result = (await issueVerbs()).cmdNew(context, positionals.slice(1), values);
      return context.ledgerMissing && context.file != null ? withTemplateHint(context.file, result) : result;
    }
    case "close":
      return (await closeVerbs()).cmdClose(context, positionals.slice(1), values);
    case "reopen":
      return (await issueVerbs()).cmdReopen(context, positionals.slice(1), values);
    case "status":
    case "priority":
      return (await issueVerbs()).cmdCell(context, head, positionals.slice(1), values);
    case "rename":
      return (await issueVerbs()).cmdRename(context, positionals.slice(1), values);
    case "body":
      return (await bodyVerbs()).cmdBody(context, positionals.slice(1), values);
    case "criteria":
      return (await criteriaVerbs()).cmdCriteria(context, positionals.slice(1), values);
    case "narrow":
      return (await criteriaVerbs()).cmdNarrow(context, positionals.slice(1), values);
    case "split":
      return (await issueVerbs()).cmdSplit(context, positionals.slice(1), values);
    case "prune":
      return (await maintenanceVerbs()).cmdPrune(context, positionals.slice(1), values);
    case "expunge":
      return (await maintenanceVerbs()).cmdExpunge(context, positionals.slice(1), values);
    case "section":
      return (await closeVerbs()).cmdSection(context, positionals.slice(1), values);
    case "sync":
      return (await import("./commands/sync.js")).cmdSync(context, positionals.slice(1), values);
    case "relate":
      return (await import("./commands/relations.js")).cmdRelate(context, positionals.slice(1), values);
    case "compact":
      return (await closeVerbs()).cmdCompact(context, positionals.slice(1), values);
    case "archive":
      return (await import("./commands/archive.js")).cmdArchive(context, positionals.slice(1), values);
    case "adopt":
      return (await adoptVerb()).cmdAdopt(context, positionals.slice(1), values);
    case "unlock":
      return (await maintenanceVerbs()).cmdUnlock(context, positionals.slice(1), values);
    default:
      return unknownCommand(head, values.json === true);
  }
  };
  const dispatched = withInputSnapshot(context, targetBeforeInput(head, positionals, values, await dispatch()));
  const batchLine = dispatched.meta?.batchLine;
  const reported = batchLine ? { ...dispatched, stderr: dispatched.stderr + batchLine } : dispatched;
  const result = isWrite ? withNextCommand(context, reported) : reported;
  // The one place a message's LEDGER placeholder becomes the caller's path.
  const rendered = (out: BinResult, json = false): BinResult => {
    const stdout = renderLedgerArgument(out.stdout, context.file, json);
    const stderr = renderLedgerArgument(out.stderr, context.file, false);
    const meta = out.meta && renderLedgerArgumentDeep(out.meta, context.file);
    const chunks = out.stdoutChunks && renderLedgerArgumentChunks(out.stdoutChunks, context.file, json);
    return stdout === out.stdout && stderr === out.stderr && meta === out.meta && !chunks ? out
      : { ...out, stdout, stderr, ...(meta ? { meta } : {}), ...(chunks ? { stdoutChunks: chunks } : {}) };
  };
  if (!values.json) return rendered(withRetrySnapshot(isWrite ? withContentWarnings(result) : result));
  if (!isWrite && !acceptsJson(head)) return rendered(result);
  return rendered(renderEnvelope(head, result, isWrite ? "write" : "read", envelopeId(head, positionals[2])), true);
}

// ---- write commands ---------------------------------------------------

/** The first single-value option the command line gives two different values. */
function repeatedOption(tokens: readonly { kind: string; name?: string; value?: string }[] | undefined): { name: string; values: string[] } | undefined {
  const seen = new Map<string, string[]>();
  for (const token of tokens ?? []) {
    if (token.kind !== "option" || token.value === undefined || !token.name) continue;
    const spec = (OPTIONS as Record<string, { type: string; multiple?: boolean }>)[token.name];
    if (!spec || spec.type !== "string" || spec.multiple) continue;
    const values = seen.get(token.name) ?? [];
    if (!values.includes(token.value)) values.push(token.value);
    seen.set(token.name, values);
    if (values.length > 1) return { name: token.name, values };
  }
  return undefined;
}

/**
 * A text-mode write says which content warnings it leaves (Q2′): the JSON
 * receipt carries every introduced warning; text shows the ones that fail
 * `--strict` but do not stop the write (at most five, then a count).
 */
function withContentWarnings(result: BinResult): BinResult {
  const shown = result.code === 0 ? (result.meta?.warnings ?? []).filter(shownAfterWrite) : [];
  if (shown.length === 0) return result;
  const lines = shown.slice(0, 5).map((warning) => `warning: ${warning.code} L${warning.line}: ${warning.message}\n`);
  if (shown.length > 5) lines.push(`warning: … ${shown.length - 5} more (see --json)\n`);
  return { ...result, stderr: result.stderr + lines.join("") };
}

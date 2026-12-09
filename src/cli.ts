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

import { parseIfUnchanged } from "./cli-token.js";
export { type ApplyMode, nextCommandFor } from "./cli-preview.js";
export { __commitWithArchiveForTest } from "./cli-test-seam.js";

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

export { renameCopyHint } from "./cli-shared.js";
export { nextStampSeq } from "./stamp-advice.js";
export { REOPEN_HISTORY_LABEL } from "./labels.js";
export { parseIfUnchanged, inputDigest, openFailure } from "./cli-token.js";
import { type RunContext, withInputSnapshot, withNextCommand } from "./cli-preview.js";
import { findDashPatternHint } from "./cli-preview.js";

import { jsonReadFailure, knownOptionFor, mergeListFilters, OPTIONS, PER_ID_WRITES } from "./cli-shared.js";

import { resetArchiveIndexWrite, setArchiveIndexWrite } from "./archive-file.js";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { fileURLToPath } from "node:url";


import { parseId } from "./issue-id.js";

import { expungeOperationDestination, resolveExpungeDestination } from "./expunge-destination.js";
import { operationDigest } from "./preview-operation.js";




import { acceptsJson, COMMANDS, commandHelp, HELP, WRITE_COMMANDS } from "./cli-help.js";

// The command table stays reachable from the CLI entry: `cli.d.ts` is not in
// the package-root declaration closure, but tools and tests import it here.
export { COMMANDS } from "./cli-help.js";

import { err, ok, type CliResult } from "./cli-result.js";

export { lostArchiveMarkers, markerLossProblem } from "./marker-guard.js";
export type { LostMarker, MarkerAllowance } from "./marker-guard.js";

export type { CliResult, WriteMeta } from "./cli-result.js";

export { snapshotOf } from "./ledger-document.js";

/** Exit codes, shared by the global and per-command help. */

/**
 * Every command, its usage line and the options it accepts. `run` refuses any
 * other option (exit 2) instead of silently ignoring it (dogfood #13/#14):
 * `list --title x` or `new --json` used to "work" and do nothing.
 */
type Command = keyof typeof COMMANDS;

/** Option help, one entry per flag; continuation lines start with spaces. */

/** Option lines that read differently in one command's own --help. */

/** Hash the bytes on disk at refusal time; the helper lives in cli-token.ts. */

function withRetrySnapshot(result: CliResult): CliResult {
  const detail = result.meta?.retry;
  if (!detail || detail.reason === "lock-held" || detail.reason === "lock-lost") return result;
  const separator = result.stderr.endsWith("\n") ? "" : "\n";
  return { ...result, stderr: `${result.stderr}${separator}snapshot: ${detail.snapshot} (current; re-run the preview)\n` };
}

const BUILD_DIR = dirname(fileURLToPath(import.meta.url));
const VERSION = (() => {
  for (const path of [resolve(BUILD_DIR, "../package.json"), resolve(BUILD_DIR, "../../package.json")]) {
    try {
      const pkg = JSON.parse(readFileSync(path, "utf8")) as { name?: string; version?: string };
      if (pkg.name === "@blrbiran/issuemd" && pkg.version) return pkg.version;
    } catch {
      // Try the package root relative to the other supported runtime layout.
    }
  }
  return "unknown";
})();

/** Commands that change the ledger; the only ones that accept `--json` receipts. */
/** Write commands whose second positional (after FILE) is one issue id. */
/**
 * One JSON object per write, so a script can read `snapshot`, `warnings` and
 * the failure code without scraping stderr (dogfood #164). Text mode never
 * reaches this function. On failure stdout still carries the envelope and
 * stderr keeps the human text; the exit code is unchanged.
 */
function jsonWriteResult(command: string, result: CliResult): CliResult {
  if (result.code !== 0) {
    const body: Record<string, unknown> = { ok: false, code: result.code, command, error: result.stderr.trimEnd() };
    if (result.meta?.id) body.id = result.meta.id;
    if (result.meta?.ids) body.ids = result.meta.ids;
    if (result.meta?.prose) body.prose = result.meta.prose;
    if (result.meta?.existing) {
      const { ids, summary } = result.meta.existing;
      if (ids.length === 1 && parseId(ids[0]!)) body.existingId = ids[0];
      else body.existingIds = ids;
      body.existingSummary = summary;
    }
    if (result.meta?.snapshot) body.snapshot = result.meta.snapshot;
    if (result.meta?.dryRun != null) body.dryRun = result.meta.dryRun;
    if (result.meta?.report) body.report = result.meta.report;
    if (result.meta?.nextCommand) body.nextCommand = result.meta.nextCommand;
    if (result.meta?.order) body.order = result.meta.order;
    if (result.meta?.orderReason) body.orderReason = result.meta.orderReason;
    if (result.expungedTo !== undefined) body.expungedTo = result.expungedTo;
    if (result.code === 4) Object.assign(body, result.meta?.retry);
    return { code: result.code, stdout: JSON.stringify(body) + "\n", stderr: result.stderr };
  }
  const meta = result.meta;
  const body: Record<string, unknown> = { ok: true, code: 0, command };
  if (meta?.id) body.id = meta.id;
  if (meta?.ids) body.ids = meta.ids;
  body.dryRun = meta?.dryRun ?? false;
  if (meta?.snapshot) body.snapshot = meta.snapshot;
  if (meta?.snapshotBefore) body.snapshotBefore = meta.snapshotBefore;
  if (meta?.inputs) body.inputs = meta.inputs;
  if (meta?.ifUnchanged) body.ifUnchanged = meta.ifUnchanged;
  if (meta?.receipt) body.receipt = meta.receipt;
  // Text mode carries notices on stderr (W250, skip notes, drop receipts,
  // W201 hints). A --json caller must still see them; fold every non-receipt
  // line into `report` so nothing a text user learns is lost (review finding 2).
  // `commit` prints meta.report on stderr too; subtract it line by line (as a
  // multiset) so each notice appears once in `report` (dogfood #204).
  const reported = new Map<string, number>();
  for (const line of (meta?.report ?? "").split("\n")) if (line) reported.set(line, (reported.get(line) ?? 0) + 1);
  const stray = result.stderr.split("\n")
    .filter((line) => {
      if (line === "" || line.startsWith("wrote ") || line.startsWith("snapshot: ") || line.startsWith("next: ")) return false;
      const left = reported.get(line) ?? 0;
      if (left === 0) return true;
      reported.set(line, left - 1);
      return false;
    })
    .join("\n");
  const report = [meta?.report?.trimEnd(), stray].filter(Boolean).join("\n");
  if (report) body.report = report + "\n";
  if (meta?.plan) body.plan = meta.plan;
  if (meta?.nextCommand) body.nextCommand = meta.nextCommand;
  if (meta?.diff) body.diff = meta.diff;
  if (meta?.extra) Object.assign(body, meta.extra);
  body.warnings = meta?.warnings ?? [];
  // `new` prints only the id on stdout; keep it reachable for scripts.
  const printed = result.stdout.trim();
  // A dry run prints the diff on stdout; `diff` already carries it (dogfood #212).
  if (printed && printed !== "(no changes)" && printed !== meta?.diff?.trim()) body.stdout = printed;
  if (printed === "(no changes)") body.noChanges = true;
  return { code: 0, stdout: JSON.stringify(body) + "\n", stderr: "" };
}

type BinResult = CliResult & { stdoutChunks?: Iterable<string> };

/** The read verbs load only when a read command runs, so `--version` never pays for them. */
let readCommandsModule: Promise<typeof import("./commands/read.js")> | undefined;
function readModule(): Promise<typeof import("./commands/read.js")> {
  return readCommandsModule ??= import("./commands/read.js");
}

type HarvestHook = (argv: readonly string[], stack: string | undefined) => (result: CliResult) => void;

export async function run(argv: string[]): Promise<CliResult> {
  // Round 73: the golden-corpus harvest (scripts/golden.mjs) installs this
  // hook from a bun test preload; nothing in the package knows how it works.
  const hook = (globalThis as Record<symbol, unknown>)[Symbol.for("issuemd.harvest")] as HarvestHook | undefined;
  if (!hook) return runCommand(argv, false);
  let finish: (result: CliResult) => void = () => undefined;
  try {
    finish = hook(argv, new Error().stack);
  } catch {
    // Best effort: the harvest never changes a call.
  }
  const result = await runCommand(argv, false);
  try {
    finish(result);
  } catch {
    // Same.
  }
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
    const dash = findDashPatternHint(argv, error, knownOptionFor(OPTIONS));
    const inline = /Unknown option '(--(?:body|body-text|text|content))'/.exec(error.message)?.[1];
    const hint = /ambiguous/.test(error.message)
      ? "A value that starts with '-' must be attached with '=', e.g. --title=\"--body-file is confusing\".\n"
      : "";
    let message = dash ?? `issuemd: ${error.message}\n${hint}Try 'issuemd --help'.\n`;
    if (inline && (word === "body" || word === "new")) {
      message = `issuemd ${word}: there is no ${inline} option; body text comes from a file or stdin with --body-file PATH|-, e.g.\n` +
        `  printf '%s\\n' 'text' | issuemd ${word === "body" ? "body FILE ID --append" : "new FILE --title T"} --body-file -\n`;
    }
    const refusal = err(message, 2);
    if (word == null || !acceptsJson(word) || flags.json !== true) return refusal;
    // `--help` / `--version` suppress the envelope only for read commands; a
    // write command that produced one before round 42 still does (#282 fix wave).
    const write = WRITE_COMMANDS.has(word) && !(word === "limits" && flags.id !== undefined);
    if ((flags.help !== undefined || flags.version !== undefined) && !write) return refusal;
    return jsonReadFailure(word, refusal);
  }

  const { values, positionals } = parsed;
  const head = positionals[0];
  if (head == null) {
    if (values.version) return ok(`${VERSION} (build: ${BUILD_DIR})\n`);
    return values.help ? ok(HELP) : err("issuemd: missing command. Try 'issuemd list FILE' or 'issuemd --help'\n", 2);
  }
  if (Object.hasOwn(COMMANDS, head)) {
    const command = head as Command;
    if (values.help) return ok(commandHelp(command));
    const allowed: readonly string[] = COMMANDS[command].options;
    const stray = Object.keys(values).filter((name) => !allowed.includes(name));
    if (stray.length > 0) {
      const refusal = err(
        `issuemd ${command}: ${stray.map((name) => `--${name}`).join(", ")} ${stray.length > 1 ? "are" : "is"} ` +
          `not supported by '${command}'\nusage: ${COMMANDS[command].usage}\n`,
        2,
      );
      return values.json && allowed.includes("json") ? jsonReadFailure(command, refusal) : refusal;
    }
  }
  const limitsRead = head === "limits" && values.id != null;
  const isWrite = WRITE_COMMANDS.has(head) && !limitsRead;
  // Hex is case-insensitive; snapshots are printed (and compared) in lower case.
  if (typeof values["if-unchanged"] === "string") values["if-unchanged"] = values["if-unchanged"].toLowerCase();
  // The read mode rejects the flag itself, regardless of its value.
  const expected = limitsRead ? undefined : values["if-unchanged"];
  const gate = expected == null ? undefined : parseIfUnchanged(expected);
  if (expected != null && !gate) {
    const refusal = err(
      `issuemd: --if-unchanged expects a 16-hex-digit content snapshot or the S-I token printed by the preview, got '${expected}'\n`,
      2,
    );
    return isWrite && values.json ? jsonWriteResult(head, refusal) : refusal;
  }
  // Keep the snapshot available for verbs that require a gate. The full
  // token is checked when the target ledger is opened (round 42 B3, #213).
  if (gate) values["if-unchanged"] = gate.ledger;
  const expungeDestination = head === "expunge" && typeof values.to === "string" ? resolveExpungeDestination(values.to) : undefined;
  const destination = expungeDestination && !("refusal" in expungeDestination) ? expungeDestination : undefined;
  const canonicalTo = destination && expungeOperationDestination(destination.path, destination.dirStat);
  const context: RunContext = {
    argv, reads: [], gate, file: positionals[1], destination: canonicalTo,
    operation: isWrite ? operationDigest(head, positionals.slice(2), canonicalTo === undefined ? values : { ...values, to: canonicalTo }) : undefined,
    rejectOperation: gate?.operation && (values["if-plan"] != null || (head === "adopt" && !values["dry-run"] && values.report != null))
      ? "use a single preview gate and do not add a report to an apply command" : undefined,
  };

  const dispatch = async (): Promise<BinResult> => {
  switch (head) {
    case "check":
      return (await readModule()).readCommands.check(positionals.slice(1), values, (await import("./commands/body-advice.js")).checkBodyAdvice);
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
    case "new":
      return (await issueVerbs()).cmdNew(context, positionals.slice(1), values);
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
      return (await maintenanceVerbs()).cmdSync(context, positionals.slice(1), values);
    case "compact":
      return (await closeVerbs()).cmdCompact(context, positionals.slice(1), values);
    case "adopt":
      return (await adoptVerb()).cmdAdopt(context, positionals.slice(1), values);
    case "unlock":
      return (await maintenanceVerbs()).cmdUnlock(context, positionals.slice(1), values);
    default:
      return err(
        `issuemd: unknown command '${head}'. Try 'issuemd list FILE' or 'issuemd --help'\n`,
        2,
      );
  }
  };
  // Round 60: the archive index is on unless the ledger or the environment
  // turns it off. Only a publishing write can create it, so this flag is read
  // once per command here and consulted under the publish path.
  // The publish path re-decides from the ledger's parsed lines (the executor's frame branch);
  // this default only covers work that runs before the ledger is read.
  setArchiveIndexWrite(true);
  let dispatched: BinResult;
  try {
    dispatched = withInputSnapshot(context, await dispatch());
  } finally {
    resetArchiveIndexWrite();
  }
  const batchLine = dispatched.meta?.batchLine;
  const reported = batchLine ? { ...dispatched, stderr: dispatched.stderr + batchLine } : dispatched;
  const result = isWrite ? withNextCommand(context, reported) : reported;
  if (!values.json) return withRetrySnapshot(result);
  if (!isWrite) return acceptsJson(head) ? jsonReadFailure(head, result) : result;
  // Every per-id write names its id in the envelope, even when the verb did
  // not set meta.id itself (reopen did not, dogfood #204).
  const id = PER_ID_WRITES.has(head) ? positionals[2] : undefined;
  const tagged = id != null && /^[0-9]+[a-z]?$/i.test(id) && !result.meta?.id && !result.meta?.ids
    ? { ...result, meta: { ...(result.meta ?? {}), id } } as CliResult
    : result;
  return jsonWriteResult(head, tagged);
}

// ---- write commands ---------------------------------------------------
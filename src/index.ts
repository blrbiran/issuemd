/**
 * The package's public API (round 74, 0.2.0): a small façade over the CLI.
 *
 * `run` is the CLI itself, in process: the same arguments, exit codes, stdout
 * and stderr as the `issuemd` binary. `query` runs one read command with
 * `--json` and parses its document, so the library and the CLI share one
 * contract (the `--json` shapes, typed in api-types.ts). Nothing else is
 * exported: the parser, checker and writers are internal.
 *
 * Paths are resolved against the host's working directory. The façade never
 * reads the host's stdin: any `-` input argument (FILE, or an input file
 * option) is refused with exit 2 before the CLI runs, even where the CLI
 * itself would have refused it differently or not read stdin at all. So are
 * the paths that name stdin (`/dev/stdin`, `/dev/fd/0`, `/proc/self/fd/0`,
 * and on Windows `CON` and `CONIN$`); a link of the host's own to one of
 * them is not detected.
 *
 * `run` and `query` are async but can block the host's event loop: a write
 * waits for another process's ledger lock synchronously, for up to about 2 s.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { run as runCli, VERSION as CLI_VERSION } from "./cli.js";
import { INPUT_FLAGS } from "./cli-preview.js";
import { OPTIONS } from "./cli-shared.js";
import type { FailureJson, QueryData } from "./api-types.js";

export type {
  CheckJson, CitedRowJson, CloseNoteJson, CountsData, CountsJson, DiagnosticJson, DiagnosticsJson, FailureJson, WarningJson,
  FindJson, FindMatchJson, ListedIssueJson, ListJson, QueryData, ShowJson,
} from "./api-types.js";

/** The package version (what `issuemd --version` prints first). */
export const VERSION: string = CLI_VERSION;

/** What one CLI run printed and its exit code (0 ok, 1 nothing found, 2 usage or I/O, 3 invalid ledger, 4 retry). */
export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const stdinRefusal = (path: string) => `issuemd: the library API does not read stdin; pass a file path instead of '${path}'\n`;
const STDIN_FLAGS: ReadonlySet<string> = new Set(INPUT_FLAGS);
const STDIN_DEVICES: ReadonlySet<string> = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
const WIN32_STDIN_DEVICES: ReadonlySet<string> = new Set(["con", "conin$", "\\\\.\\con", "\\\\.\\conin$"]);

/** Whether `path` names stdin: `-`, or a stdin device path. */
function isStdin(path: string): boolean {
  if (path === "-") return true;
  if (process.platform === "win32") return WIN32_STDIN_DEVICES.has(path.toLowerCase());
  return STDIN_DEVICES.has(resolve(path));
}

/** The input argument the CLI would read stdin for (FILE, or an input file option's value), if any. */
function stdinInput(argv: readonly string[]): string | undefined {
  const { positionals, tokens } = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: false, tokens: true });
  const file = positionals[1];
  if (file !== undefined && isStdin(file)) return file;
  for (const token of tokens) {
    if (token.kind === "option" && STDIN_FLAGS.has(token.name) && token.value !== undefined && isStdin(token.value)) return token.value;
  }
  return undefined;
}

/**
 * Run one CLI command in process (`run(["list", "ledger.md"])`), with the same
 * contract as the binary: previews, apply tokens, exit codes and messages.
 * stdout ends with a newline whenever the binary would print one.
 */
export async function run(argv: readonly string[]): Promise<RunResult> {
  const stdin = stdinInput(argv);
  if (stdin !== undefined) return { code: 2, stdout: "", stderr: stdinRefusal(stdin) };
  const result = await runCli([...argv]);
  const stdout = result.stdout === "" || result.rawStdout || result.stdout.endsWith("\n") ? result.stdout : result.stdout + "\n";
  return { code: result.code, stdout, stderr: result.stderr };
}

/** The read commands `query` runs. */
export type QueryCommand = "list" | "show" | "counts" | "check" | "find";

/**
 * Each command's options. Only options that keep the `--json` document's
 * shape are here; the others (`--ids-only`, `--with-body`, `--label`, …) are
 * available through `run`.
 */
export interface QueryOptions {
  /** `status` / `priority` filter rows (several values: any of them); `closed` / `all` pick the table. */
  list: { closed?: boolean; all?: boolean; status?: string | readonly string[]; priority?: string | readonly string[] };
  show: { id: string };
  counts: Record<string, never>;
  /** `strict`: strict warnings also fail the check (`ok: false`, exit 3). */
  check: { strict?: boolean };
  /** A literal, single-line pattern. */
  find: { pattern: string };
}

/** A failed query: no document. `error` is the envelope the CLI printed, when it printed one. */
export interface QueryFailure {
  ok: false;
  code: number;
  stderr: string;
  error?: FailureJson;
}

/**
 * A query's outcome. `ok` says whether a document came back, not whether the
 * ledger is clean: `check` exits 3 with a full report, and an empty `list`
 * exits 1 with an empty one. `stderr` keeps the CLI's hints that are not in
 * the document (e.g. list's "only occurs in the closed table; add --closed").
 */
export type QueryResult<C extends QueryCommand> = { ok: true; code: number; data: QueryData[C]; stderr: string } | QueryFailure;

/** The options argument: required when the command has a required option. */
export type QueryArgs<C extends QueryCommand> = Record<string, never> extends QueryOptions[C]
  ? [options?: QueryOptions[C]]
  : [options: QueryOptions[C]];

function queryArgv(command: QueryCommand, file: string, options: Record<string, unknown>): string[] {
  const flags: string[] = [];
  const operands: string[] = [];
  const list = (value: unknown) => Array.isArray(value) ? value.join(",") : String(value);
  if (command === "list") {
    if (options.closed === true) flags.push("--closed");
    if (options.all === true) flags.push("--all");
    if (options.status !== undefined) flags.push(`--status=${list(options.status)}`);
    if (options.priority !== undefined) flags.push(`--priority=${list(options.priority)}`);
  }
  if (command === "check" && options.strict === true) flags.push("--strict");
  if (command === "show" && typeof options.id === "string") operands.push(options.id);
  if (command === "find" && typeof options.pattern === "string") operands.push(options.pattern);
  return [command, "--json", ...flags, "--", file, ...operands];
}

function isFailure(value: unknown): value is FailureJson {
  if (typeof value !== "object" || value === null) return false;
  const envelope = value as Record<string, unknown>;
  return envelope.ok === false && typeof envelope.command === "string" && typeof envelope.error === "string";
}

/**
 * Run a read command with `--json` and parse its document:
 * `query("list", "ledger.md", { closed: true })`, `query("show", "ledger.md", { id: "7" })`.
 */
export async function query<C extends QueryCommand>(command: C, file: string, ...args: QueryArgs<C>): Promise<QueryResult<C>> {
  const { code, stdout, stderr } = await run(queryArgv(command, file, (args[0] ?? {}) as Record<string, unknown>));
  let parsed: unknown;
  try {
    parsed = stdout === "" ? undefined : JSON.parse(stdout);
  } catch {
    parsed = undefined;
  }
  if (isFailure(parsed)) return { ok: false, code, stderr, error: parsed };
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false, code, stderr };
  return { ok: true, code, data: parsed as QueryData[C], stderr };
}

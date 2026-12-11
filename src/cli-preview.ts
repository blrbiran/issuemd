import { shellQuote } from "./cli-text.js";
import { readFileSync } from "node:fs";
import { type Loaded } from "./edit-plan.js";
import { type ParsedIfUnchanged } from "./cli-token.js";
import { type CliResult } from "./cli-result.js";
import { ledgerIdentityDigest } from "./body-manifest.js";
import { operationDigest } from "./preview-operation.js";
import { inputDigest, retryPreview } from "./cli-token.js";
import { err } from "./cli-result.js";
import { type Values } from "./cli-shared.js";

export type ApplyMode = { kind: "if-unchanged" } | { kind: "confirm" } | { kind: "if-plan"; token: string };

/** The flags that gate an apply: they are replaced, never carried over from the preview's argv. */
const APPLY_GATE_VALUES = new Set(["--if-unchanged", "--if-plan", "--report"]);
const APPLY_GATE_SWITCHES = new Set(["--dry-run", "--json", "--confirm", "--archive-patch"]);

/**
 * A word that pastes back unchanged in sh, bash and zsh stays bare; anything
 * else is single-quoted. A leading `=` is quoted too: zsh expands `=cmd` to a path.
 */
export const shellWord = (value: string) => /^[A-Za-z0-9_@%+:,./-][A-Za-z0-9_@%+=:,./-]*$/.test(value) ? value : shellQuote(value);

/**
 * The command that applies exactly this preview (#242): the preview's argv
 * without `--dry-run`/`--json` (and without any gate it already carried),
 * plus the apply flags. `token` is the `--if-unchanged` value, `S` or `S-I`.
 * `adopt --report` is dropped too: the preview already wrote that new file.
 */
function nextCommandFor(argv: string[], apply: ApplyMode, token: string): string {
  const kept: string[] = [];
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index]!;
    if (!positional) {
      if (word === "--") positional = true;
      else if (APPLY_GATE_SWITCHES.has(word)) continue;
      else if (APPLY_GATE_VALUES.has(word)) { index++; continue; }
      else if ([...APPLY_GATE_VALUES].some((flag) => word.startsWith(`${flag}=`))) continue;
    }
    kept.push(word);
  }
  const gate = apply.kind === "if-plan" ? ["--if-plan", apply.token]
    : apply.kind === "confirm" ? ["--confirm", "--if-unchanged", token]
    : ["--if-unchanged", token];
  // After `--` every word is positional, so the gate goes before it.
  const end = kept.indexOf("--");
  const words = end < 0 ? [...kept, ...gate] : [...kept.slice(0, end), ...gate, ...kept.slice(end)];
  return ["issuemd", ...words].map(shellWord).join(" ");
}

/**
 * The user's own command with some flags dropped and `extra` added (before
 * `--`, after which every word is positional), quoted to paste back as is.
 * `extra` is our own shell-safe text and is not quoted (`--status 已修`).
 * Refusals use it to print the command that would have worked (#265).
 */
export function replayCommand(argv: string[], drop: ReadonlySet<string>, extra: string): string {
  const kept: string[] = [];
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index]!;
    if (!positional) {
      if (word === "--") positional = true;
      else if (drop.has(word)) { index++; continue; }
      else if ([...drop].some((flag) => word.startsWith(`${flag}=`))) continue;
    }
    kept.push(word);
  }
  const end = kept.indexOf("--");
  const quoted = (words: string[]) => words.map(shellWord);
  const words = end < 0 ? [...quoted(kept), extra] : [...quoted(kept.slice(0, end)), extra, ...quoted(kept.slice(end))];
  return ["issuemd", ...words].join(" ");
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
  if (raw.length !== 1) {
    return `issuemd: Unknown option '${reported}'.\n` +
      `To search for a pattern starting with '-', put it after FILE and '--': issuemd find ${shellQuote(file)} -- 'PATTERN'\n` +
      "Try 'issuemd --help'.\n";
  }
  const token = raw[0]!;
  return `issuemd: Unknown option '${token}'.\n` +
    "To search for a pattern starting with '-', put it after FILE and '--':\n" +
    `  issuemd find ${shellQuote(file)} -- ${shellQuote(token)}\n` +
    `If '${token}' was meant as an option, run 'issuemd find --help'.\n` +
    "Try 'issuemd --help'.\n";
}

/**
 * Per-invocation preview state and the token/refusal plumbing built on it
 * (round 67). cli.ts needs `RunContext`, `withInputSnapshot` and
 * `withNextCommand` on every dispatch, so they cannot sit behind the write
 * engine: loading the engine to render a preview would put the whole commit
 * path on `check`.
 */

// ---- shared write plumbing --------------------------------------------

/** The options that read an input file, or stdin when the value is `-` (the public API refuses those). */
export const INPUT_FLAGS = ["body-file", "criteria-file", "note-file"] as const;
export type InputFlag = typeof INPUT_FLAGS[number];
type InputRead = { flag: string; spec: string; bytes: Buffer };

/** State owned by one CLI invocation, including any of its write attempts. */
export type RunContext = {
  readonly argv: string[];
  readonly reads: InputRead[];
  readonly gate?: ParsedIfUnchanged;
  readonly file?: string;
  readonly operation?: string;
  readonly destination?: string;
  readonly rejectOperation?: string;
  ledgerMissing?: true;
  target?: { file: string; path: string };
  preview?: ApplyMode;
  previewToken?: string;
};

/** Reuse the byte stream captured for the gate, including when the input was stdin. */
export function readInputBytes(context: RunContext, flag: InputFlag, spec: string, verb: string): Buffer | CliResult {
  const option = `--${flag}`;
  const captured = context.reads.find((entry) => entry.flag === option && entry.spec === spec);
  if (captured) return captured.bytes;
  try {
    const bytes = readFileSync(spec === "-" ? 0 : spec);
    context.reads.push({ flag: option, spec, bytes });
    return bytes;
  } catch (error) {
    if (flag === "note-file" && verb === "close") return err("issuemd close: cannot read --note-file as UTF-8\n", 2);
    const prefix = flag === "criteria-file" ? `issuemd ${verb}:` : "issuemd:";
    return err(`${prefix} cannot read ${option}: ${(error as Error).message}\n`, 2);
  }
}

/**
 * The inputs sorted by flag name (stable for a repeated flag), so the same
 * bytes give the same I however the flags are ordered on the command line.
 */
function orderedInputs(context: RunContext): InputRead[] {
  return [...context.reads].sort((a, b) => (a.flag < b.flag ? -1 : a.flag > b.flag ? 1 : 0));
}

/** The input digest for this run, or undefined when it read no inputs. */
function currentInputs(context: RunContext): string | undefined {
  return context.reads.length === 0 ? undefined : inputDigest(orderedInputs(context));
}

/** S-I binds the file, its inputs, and the operation in separate segments. */
function ifUnchangedToken(context: RunContext, snapshot: string, file: string, inputs: string | undefined): string {
  const operation = context.operation ?? operationDigest("internal", [], {});
  return `${snapshot}-${ledgerIdentityDigest(file)}${inputs ?? inputDigest([])}${operation}`;
}

/** Reconstruct the S-I token a preview of this ledger and these inputs would print. */
export function applyToken(context: RunContext, loaded: Loaded): string {
  return ifUnchangedToken(context, loaded.snapshot, loaded.path, currentInputs(context));
}

function previewIdentityRefusal(context: RunContext, file: string, path: string): CliResult | undefined {
  const gate = context.gate;
  if (gate?.legacy) {
    return retryPreview(context, "issuemd: E132 this preview came from an older build; re-run --dry-run\n", "plan-changed");
  }
  if (gate?.identity != null && ledgerIdentityDigest(path) !== gate.identity) {
    return retryPreview(context, `issuemd: E132 this preview was made for another file (${file}); re-run with --dry-run\n`, "wrong-file");
  }
  return undefined;
}

function operationRefusal(context: RunContext): CliResult | undefined {
  const gate = context.gate;
  if (gate?.operation == null) return;
  if (context.rejectOperation) return retryPreview(context, `issuemd: E132 ${context.rejectOperation}; re-run --dry-run\n`, "plan-changed");
  if (gate.operation !== context.operation) {
    return retryPreview(context, "issuemd: E132 operation or target changed since the preview; re-run --dry-run\n", "plan-changed");
  }
}

function inputDigestRefusal(context: RunContext): CliResult | undefined {
  const gate = context.gate;
  if (gate?.inputs == null) return undefined;
  const actual = currentInputs(context) ?? inputDigest([]);
  if (actual === gate.inputs) return undefined;
  const read = orderedInputs(context).map(({ flag, spec }) => ({ flag, path: spec }));
  const named = read.map(({ flag, path }) => `${flag} ${path}`).join(", ") || "no input files were read";
  return retryPreview(
    context,
    `issuemd: E132 inputs changed since the preview (${named}) (expected ${gate.inputs}, now ${actual}); re-run with --dry-run\n`,
    "inputs-changed",
    { inputs: { expected: gate.inputs, actual, read } },
  );
}

/** Check the non-content parts of a preview token before comparing the snapshot. */
export function inputsRefusal(context: RunContext, file: string, path: string): CliResult | undefined {
  return previewIdentityRefusal(context, file, path) ?? operationRefusal(context) ?? inputDigestRefusal(context);
}

/** Capture every input in reader order before validating any of their contents. */
export function checkPreviewInputs(context: RunContext, file: string, verb: string, v: Values, ...flags: InputFlag[]): CliResult | undefined {
  const gate = context.gate;
  if (file === "-" || (gate?.identity == null && !gate?.legacy)) return undefined;
  const mismatch = previewIdentityRefusal(context, file, file) ?? operationRefusal(context);
  if (mismatch) return mismatch;
  for (const flag of flags) {
    const spec = v[flag];
    if (spec == null) continue;
    const read = readInputBytes(context, flag, spec, verb);
    if (!Buffer.isBuffer(read)) return read;
  }
  return inputDigestRefusal(context);
}

export function withInputSnapshot(context: RunContext, result: CliResult): CliResult {
  if (result.code !== 0) return result;
  const inputs = currentInputs(context);
  const target = context.target;
  if (result.meta?.dryRun) {
    // Close with --note-file also accepts --if-unchanged, while its text and
    // nextCommand recommend --if-plan. Other plan modes have no input digest.
    const snapshot = result.meta.snapshot;
    const token = context.previewToken ?? (target && inputs != null && snapshot != null ? ifUnchangedToken(context, snapshot, target.path, inputs) : undefined);
    return token == null ? result : { ...result, meta: { ...result.meta, inputs, ifUnchanged: token } };
  }
  if (target && result.stdout.startsWith("(no changes)")) {
    const refusal = inputsRefusal(context, target.file, target.path);
    if (refusal) return refusal;
  }
  const gate = context.gate;
  if (inputs == null || gate == null || gate.identity != null || gate.legacy) return result;
  const note = `note: --if-unchanged ${gate.ledger} checks the ledger only; inputs were not compared (use S-I from the preview)\n`;
  return { ...result, stderr: result.stderr + note };
}

/**
 * How this run's preview is applied, as the last `snapshotNote` named it.
 * Each run renders `nextCommand` from its own context (#242).
 */

export function snapshotNote(context: RunContext, loaded: Loaded, apply: ApplyMode = { kind: "if-unchanged" }): string {
  context.preview = apply;
  // A plan-gated verb (compact, close --note, close --criteria-manifest) applies with --if-plan, not --if-unchanged.
  if (apply.kind === "if-plan") return `snapshot: ${loaded.snapshot} (apply exactly this preview: add --if-plan ${apply.token})\n`;
  const token = ifUnchangedToken(context, loaded.snapshot, loaded.path, currentInputs(context));
  context.previewToken = token;
  const gate = apply.kind === "confirm" ? `--confirm --if-unchanged ${token}` : `--if-unchanged ${token}`;
  return `snapshot: ${loaded.snapshot} (apply this reviewed operation: add ${gate})\n`;
}

/**
 * Every successful preview of a write ends with the one command that applies
 * it (#242): `--json` carries it as `nextCommand` and text prints
 * `next: <command>` after the batch summary, if any. A command that reads stdin needs the
 * same bytes piped again; the input digest in `S-I` checks them.
 */
export function withNextCommand(context: RunContext, result: CliResult): CliResult {
  const meta = result.meta;
  // A preview whose apply would print "(no changes)" has nothing to apply:
  // the snapshot line says so instead of asking to apply it (round 41 A13).
  if (result.code === 0 && result.stdout.startsWith("(no changes)\n")) {
    if (!meta?.dryRun) return result;
    const token = meta.ifUnchanged ?? meta.snapshot;
    const line = `snapshot: ${token} (no changes to apply)`;
    const applyHint = /^snapshot: [0-9a-f]{16}(?:-[0-9a-f]{48})? \(apply (?:exactly this preview|this reviewed operation): [^)\n]*\)$/m;
    if (applyHint.test(result.stderr)) return { ...result, stderr: result.stderr.replace(applyHint, line) };
    return meta.ifUnchanged == null ? result : { ...result, stderr: result.stderr + line + "\n" };
  }
  if (result.code !== 0 || !meta?.dryRun || meta.snapshot == null) return result;
  const argv = context.argv;
  const apply: ApplyMode = context.preview ?? (meta.plan ? { kind: "if-plan", token: meta.plan } : { kind: "if-unchanged" });
  const nextCommand = nextCommandFor(argv, apply, meta.ifUnchanged ?? meta.snapshot);
  const end = argv.indexOf("--");
  const options = end < 0 ? argv : argv.slice(0, end);
  const stdin = options.some((word, index) => INPUT_FLAGS.some((flag) => word === `--${flag}=-` || (word === "-" && options[index - 1] === `--${flag}`)));
  const pipeNote = stdin ? "note: the command reads stdin again; pipe the same bytes\n" : "";
  return { ...result, stderr: result.stderr + pipeNote + `next: ${nextCommand}\n`, meta: { ...meta, nextCommand } };
}


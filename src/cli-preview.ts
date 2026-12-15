import { shellQuote } from "./cli-text.js";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync, type BigIntStats } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { type Loaded } from "./edit-plan.js";
import { type ParsedIfUnchanged } from "./cli-token.js";
import { type CliResult } from "./cli-result.js";
import { ledgerIdentityDigest } from "./body-manifest.js";
import { operationDigest } from "./preview-operation.js";
import { inputDigest, retryPreview } from "./cli-token.js";
import { err } from "./cli-result.js";
import { type Values } from "./cli-shared.js";
import { withRegularFileNoFollow } from "./io.js";
import { digestFile } from "./sidecar-write.js";
import type { parseLedger } from "./ledger.js";

export type ApplyMode = { kind: "if-unchanged" } | { kind: "confirm" } | { kind: "if-plan"; token: string } | { kind: "preview-only" };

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
type InputRead = { flag: string; spec: string; bytes: Buffer; stamp?: string; oneShot?: boolean; observed?: true };

/** The pseudo-input flag a read-set witness uses (see CaptureReadSet). */
export const READ_SET_PREFIX = "read:";

/**
 * Record the reads `context.readSet` names as pseudo-inputs, so the token's
 * inputs digest covers their byte digests. The local stat stamp separately
 * checks that planning read the same directory entry as this capture.
 */
export function captureReadSet(context: RunContext): void {
  if (!context.readSet) return;
  for (const { name, path: target, state } of context.readSet()) {
    const flag = `${READ_SET_PREFIX}${name}`;
    const stamp = state ?? readSetIdentity(target);
    const bytes = Buffer.from(state ?? readSetContent(target));
    context.reads.push({ flag, spec: target, bytes, stamp });
  }
}

const readStamp = (stat: BigIntStats) => JSON.stringify([String(stat.dev), String(stat.ino), String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs)]);

/** Bind an archive read already performed by the planner, without opening it a second time. */
export function captureArchiveWitness(context: RunContext, path: string, witness?: { stat: BigIntStats; sha256: string }): void {
  captureVerifiedRead(context, "archive", path, witness);
  if (witness && context.operation) context.operation = operationDigest("observed-archive", [context.operation, path, `${witness.stat.dev}:${witness.stat.ino}`], {});
}

/** Use the actual file the domain verifier read, rather than hashing a later open. */
export function captureVerifiedRead(context: RunContext, name: string, path: string, witness?: { stat: BigIntStats; sha256: string }): void {
  context.reads.push({ flag: `${READ_SET_PREFIX}${name}`, spec: path,
    bytes: Buffer.from(witness ? `sha256:${witness.sha256}` : "absent"),
    stamp: witness ? readStamp(witness.stat) : "absent",
    ...(witness ? { observed: true } : {}) });
}

/** The identity of the file a read-set entry names: absent and unreadable are identities too. */
export function readSetIdentity(path: string): string {
  try {
    return readStamp(lstatSync(path, { bigint: true }));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? "absent" : `unreadable:${code ?? "unknown"}`;
  }
}

export function readSetContent(path: string): string {
  try {
    const read = withRegularFileNoFollow(path, digestFile);
    return read ? `sha256:${read.sha}` : "absent";
  } catch (error) {
    return `unavailable:${(error as NodeJS.ErrnoException).code ?? "changed"}`;
  }
}

function verifiedReadEntry(path: string, read: InputRead): boolean {
  try {
    return withRegularFileNoFollow(path, (fd, stat) =>
      readStamp(fstatSync(fd, { bigint: true })) === read.stamp &&
      `sha256:${digestFile(fd, stat).sha}` === read.bytes.toString("utf8") &&
      readSetIdentity(path) === read.stamp) === true;
  } catch {
    return false;
  }
}

/** Compare local identity after planning, and actual bytes at publication. */
export function readSetRefusal(context: RunContext, verifyContents = false, replaced: readonly string[] = [],
  resolved = context.readSet?.()): CliResult | undefined {
  if (!resolved) return undefined;
  const present = resolved.filter(({ name }) => !replaced.includes(name));
  const expected = new Map(context.reads.filter(({ flag }) => flag.startsWith(READ_SET_PREFIX) &&
    !replaced.includes(flag.slice(READ_SET_PREFIX.length))).map((entry) => [entry.flag, entry]));
  const changed = present.find(({ name, path, state }) => {
    const read = expected.get(`${READ_SET_PREFIX}${name}`);
    return read?.spec !== path || read.stamp !== (state ?? readSetIdentity(path)) ||
      (verifyContents && (read.observed ? !verifiedReadEntry(path, read) : read.bytes.toString("utf8") !== (state ?? readSetContent(path))));
  });
  return changed || expected.size !== present.length
    ? retryPreview(context, `issuemd: an operation dependency changed (${changed?.name ?? "read set"}); re-run --dry-run and review again\n`, "plan-changed", { snapshot: null })
    : undefined;
}


/** State owned by one CLI invocation, including any of its write attempts. */
export type RunContext = {
  readonly argv: string[];
  readonly reads: InputRead[];
  readonly gate?: ParsedIfUnchanged;
  readonly dryRun?: boolean;
  readonly file?: string;
  operation?: string;
  /** Derive a versioned operation from the exact document opened by the write gate. */
  operationForLedger?: (ledger: ReturnType<typeof parseLedger>) => string | undefined;
  readonly destination?: string;
  readonly rejectOperation?: string;
  /**
   * The reads a plan's *selection* depends on besides the ledger and the CLI
   * inputs: archive facts, a manifest's bytes, item files. A preview token
   * binds their identity (as a `read:<name>` pseudo-input) and the apply
   * re-checks it under the lock, so a plan reviewed against one archive
   * state cannot retire against another. A command sets it from its
   * `ApplyPolicy`; `executeWrite` installs that value on every attempt.
   */
  readSet?: () => readonly ReadSetEntry[];
  ledgerMissing?: true;
  target?: { file: string; path: string };
  preview?: ApplyMode;
  previewToken?: string;
};

/** One read a plan depends on: a name for the token and the path to watch (a path to a missing file is expected). */
export type ReadSetEntry = { name: string; path: string; state?: string };

export function readSetDigest(context: RunContext): string {
  return inputDigest(orderedInputs(context).filter(({ flag }) => flag.startsWith(READ_SET_PREFIX)));
}

const processInputPath = /^(?:\/dev\/(?:std(?:in|out|err)|fd\/\d+)|\/proc\/(?:self|thread-self|\d+)\/(?:task\/\d+\/)?fd\/\d+)$/u;

function descriptorParent(path: string): string {
  // Bun realpath can collapse '..' before following a directory symlink.
  // Resolve only the prefix leading to each '..', then take its actual parent.
  for (const part of path.matchAll(/(?:^|\/)\.\.(?=\/|$)/gu)) {
    const before = part.index!;
    const prefix = before === 0 ? (path.startsWith("/") ? "/" : ".") : path.slice(0, before);
    const parent = dirname(realpathSync.native(prefix));
    return descriptorParent(`${parent}${path.slice(before + part[0].length)}`);
  }
  return realpathSync.native(path);
}

/** A named descriptor can report regular-file mode through fstat. */
function isProcessInput(spec: string): boolean {
  if (process.platform === "win32") return false;
  let path = spec;
  for (let links = 0; links < 40; links++) {
    if (processInputPath.test(path)) return true;
    try {
      // A lexical resolve() first would collapse dot-dot before following a
      // directory symlink, which can turn a descriptor alias into a false file.
      const parent = descriptorParent(dirname(path));
      path = resolve(parent, basename(path));
      if (processInputPath.test(path)) return true;
      const target = readlinkSync(path);
      path = isAbsolute(target) ? target : `${parent}/${target}`;
    } catch {
      return false; // Not a link, or its name cannot be inspected. fstat still classifies the opened object.
    }
  }
  return false;
}

/** Reuse the byte stream captured for the gate, including when the input was stdin. */
export function readInputBytes(context: RunContext, flag: InputFlag, spec: string, verb: string): Buffer | CliResult {
  const option = `--${flag}`;
  const captured = context.reads.find((entry) => entry.flag === option && entry.spec === spec);
  if (captured) return captured.bytes;
  try {
    if (!context.dryRun || spec === "-") {
      const bytes = readFileSync(spec === "-" ? 0 : spec);
      context.reads.push({ flag: option, spec, bytes });
      return bytes;
    }
    const fd = openSync(spec, "r");
    try {
      const oneShot = !fstatSync(fd).isFile() || isProcessInput(spec);
      const bytes = readFileSync(fd);
      context.reads.push({ flag: option, spec, bytes, oneShot });
      return bytes;
    } finally {
      closeSync(fd);
    }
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

/** Keep legacy operations byte-compatible unless exact retirement changes their effects. */
export function bindExactRetirementOperation(context: RunContext, usesExactRetirement: (ledger: ReturnType<typeof parseLedger>) => boolean): void {
  const operation = context.operation;
  context.operationForLedger = (ledger) => operation && usesExactRetirement(ledger)
    ? operationDigest("exact-retirement-v1", [operation], {}) : operation;
}

/** Reconstruct the S-I token a preview of this ledger and these inputs would print. */
export function applyToken(context: RunContext, loaded: Loaded, snapshot = loaded.snapshot): string {
  return ifUnchangedToken(context, snapshot, loaded.path, currentInputs(context));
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
  if (gate?.inputs == null) {
    // A verb that declares a read set binds it in the S-I it prints. A bare
    // content snapshot (or an old token with no identity/inputs segments)
    // cannot carry that binding, so it is never enough to apply one. A dry
    // run has no gate and is unaffected.
    if (context.readSet && gate != null && gate.identity == null && !gate.legacy) {
      return retryPreview(context, "issuemd: this operation's preview binds the files it read; apply the S-I token the preview printed (re-run --dry-run)\n", "plan-changed");
    }
    return undefined;
  }
  const actual = currentInputs(context) ?? inputDigest([]);
  if (actual === gate.inputs) return undefined;
  const read = orderedInputs(context).map(({ flag, spec }) => ({ flag, path: spec }));
  const named = read.map(({ flag, path }) => `${flag.startsWith(READ_SET_PREFIX) ? `${flag.slice(READ_SET_PREFIX.length)}: ` : `${flag} `}${path}`).join(", ") || "no input files were read";
  return retryPreview(
    context,
    `issuemd: E132 inputs changed since the preview (${named}) (expected ${gate.inputs}, now ${actual}); re-run with --dry-run\n`,
    "inputs-changed",
    { inputs: { expected: gate.inputs, actual, read } },
  );
}

/** Check the non-content parts of a preview token before comparing the snapshot. */
export function inputsRefusal(context: RunContext, file: string, path: string, deferDigest = false): CliResult | undefined {
  return previewIdentityRefusal(context, file, path) ?? (deferDigest ? undefined : operationRefusal(context) ?? inputDigestRefusal(context));
}

/** A content-only snapshot cannot authorise an apply that consumes external inputs. */
export function reviewedInputsRefusal(context: RunContext, dryRun: boolean): CliResult | undefined {
  const gate = context.gate;
  if (dryRun || gate == null || gate.legacy || gate.identity != null) return undefined;
  return retryPreview(context,
    "issuemd: this write reads external inputs; a bare content snapshot cannot bind them. Re-run --dry-run and apply its S-I token\n",
    "plan-changed");
}

/** Capture every input in reader order before validating any of their contents. */
export function checkPreviewInputs(context: RunContext, file: string, verb: string, v: Values, ...flags: InputFlag[]): CliResult | undefined {
  if (file === "-") return undefined;
  const gate = context.gate;
  if (gate?.identity == null && !gate?.legacy) {
    if (!gate || v["dry-run"] || !flags.some((flag) => v[flag] != null)) return undefined;
    // The new early refusal must not turn a conflicting argv into a retry.
    for (const flag of flags) {
      const inline = flag === "criteria-file" ? "criteria" : flag === "note-file" ? "note" : undefined;
      if (inline && v[flag] != null && v[inline] != null) return err(`issuemd ${verb}: choose --${inline} or --${flag}\n`, 2);
    }
    return reviewedInputsRefusal(context, false);
  }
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
    if (context.preview?.kind === "preview-only") return result;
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

export function snapshotNote(context: RunContext, loaded: Loaded, apply: ApplyMode = { kind: "if-unchanged" }, reviewed?: string): string {
  context.preview = apply;
  if (apply.kind === "preview-only") return `snapshot: ${loaded.snapshot} (read-only preview)\n`;
  // A plan-gated verb (compact, close --note, close --criteria-manifest) applies with --if-plan, not --if-unchanged.
  if (apply.kind === "if-plan") return `snapshot: ${loaded.snapshot} (apply exactly this preview: add --if-plan ${apply.token})\n`;
  const token = reviewed ?? ifUnchangedToken(context, loaded.snapshot, loaded.path, currentInputs(context));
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
  if (apply.kind === "preview-only") return result;
  const oneShot = context.reads.filter((input) => input.oneShot);
  if (oneShot.length > 0) {
    const sources = oneShot.map(({ flag, spec }) => `${flag} ${shellWord(spec)}`).join(", ");
    const token = meta.ifUnchanged;
    const guidance = token
      ? `To apply on the same ledger, replace these inputs with regular files containing the same bytes and use --if-unchanged ${token}.`
      : "Save the same bytes in regular files and preview again.";
    return {
      ...result,
      stderr: result.stderr + `note: one-shot input (${sources}) cannot be replayed by a later command. ${guidance}\n`,
      meta: { ...meta, unreplayable: {
        sources: oneShot.map(({ flag, spec }) => ({ flag, path: spec })),
        recovery: token ? "replace-with-regular-files" : "re-preview",
      } },
    };
  }
  const nextCommand = nextCommandFor(argv, apply, meta.ifUnchanged ?? meta.snapshot);
  const end = argv.indexOf("--");
  const options = end < 0 ? argv : argv.slice(0, end);
  const stdin = options.some((word, index) => INPUT_FLAGS.some((flag) => word === `--${flag}=-` || (word === "-" && options[index - 1] === `--${flag}`)));
  const pipeNote = stdin ? "note: the command reads stdin again; pipe the same bytes\n" : "";
  return { ...result, stderr: result.stderr + pipeNote + `next: ${nextCommand}\n`, meta: { ...meta, nextCommand } };
}


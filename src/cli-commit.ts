import { currentSnapshot, inputDigest, openFailure, parseIfUnchanged, retryPreview, retryResult, type ParsedIfUnchanged } from "./cli-token.js";
import { createHash } from "node:crypto";
import { archiveFileRefusal, ledgerFilePath, unusableLedger, Values } from "./cli-shared.js";
import { archiveIndexEnabled } from "./archive-index-config.js";
import { setArchiveIndexWrite } from "./archive-file.js";
import { parseArgs } from "node:util";
import { accessSync, closeSync, constants as fsConstants, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TextDecoder } from "node:util";
import { decodeDocument, fsyncDir, joinDocument, readRaw, testStage, writeAtomically, Document } from "./io.js";
import { archiveFrameHeading, planArchiveAppend, PreparedArchive, PublishedFrame, payloadSha, PreparedPublication, SiblingScan, archiveTailDiff, archiveWritesSupported, faultPoint, prepareArchiveForPublish, publishFrames, FrameInput, PublishedArchive } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { ledgerIdentityDigest, ManifestError } from "./body-manifest.js";
import { closeNotesPreserved, hasCloseNoteSignatures } from "./close-note-protection.js";
import { shellQuote } from "./cli-text.js";
import { operationDigest } from "./preview-operation.js";
import { structuralView, parseLedger, Diagnostic } from "./ledger.js";
import { checkLedger, checkParsedLedger } from "./ledger-check.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { insertBlock } from "./ledger-edit.js";
import { unifiedDiff } from "./write.js";
import { snapshotOf } from "./ledger-document.js";
import { bindWriteSource, materializeEdits, terminate, EditPlan, EditSource, Loaded } from "./edit-plan.js";
import { formatDiagnostics } from "./cli-format.js";
import { err, ok, CliResult, RetryDetail, RetryReason } from "./cli-result.js";
import { lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, MarkerAllowance } from "./marker-guard.js";
import { reliedPointers, reuseSnapshot } from "./archive-edit-plans.js";
import { adopt } from "./adopt.js";
import { describeLock, describeSentinel, lockContent, lockPath, readLock, reclaimStaleLock } from "./lock.js";

/**
 * The write engine (round 67): the candidate gate, the atomic commit with its
 * lock and archive-publish ordering, and the preview/refusal plumbing they
 * share. cli.ts keeps only argument parsing, dispatch and rendering; this
 * module is what a write verb loads. Nothing here imports cli.ts.
 */


/** How a reviewed preview is applied (#242). */
export type ApplyMode = { kind: "if-unchanged" } | { kind: "confirm" } | { kind: "if-plan"; token: string };

/** The flags that gate an apply: they are replaced, never carried over from the preview's argv. */
export const APPLY_GATE_VALUES = new Set(["--if-unchanged", "--if-plan", "--report"]);
export const APPLY_GATE_SWITCHES = new Set(["--dry-run", "--json", "--confirm", "--archive-patch"]);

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
export function nextCommandFor(argv: string[], apply: ApplyMode, token: string): string {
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

// ---- shared write plumbing --------------------------------------------


export type InputFlag = "body-file" | "criteria-file" | "note-file";
export type InputRead = { flag: string; spec: string; bytes: Buffer };

/** State owned by one CLI invocation, including any of its write attempts. */
export type RunContext = {
  readonly argv: string[];
  readonly reads: InputRead[];
  readonly gate?: ParsedIfUnchanged;
  readonly file?: string;
  readonly operation?: string;
  readonly destination?: string;
  readonly rejectOperation?: string;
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
export function orderedInputs(context: RunContext): InputRead[] {
  return [...context.reads].sort((a, b) => (a.flag < b.flag ? -1 : a.flag > b.flag ? 1 : 0));
}

/** The input digest for this run, or undefined when it read no inputs. */
export function currentInputs(context: RunContext): string | undefined {
  return context.reads.length === 0 ? undefined : inputDigest(orderedInputs(context));
}

/** S-I binds the file, its inputs, and the operation in separate segments. */
export function ifUnchangedToken(context: RunContext, snapshot: string, file: string, inputs: string | undefined): string {
  const operation = context.operation ?? operationDigest("internal", [], {});
  return `${snapshot}-${ledgerIdentityDigest(file)}${inputs ?? inputDigest([])}${operation}`;
}

/** Reconstruct the S-I token a preview of this ledger and these inputs would print. */
export function applyToken(context: RunContext, loaded: Loaded): string {
  return ifUnchangedToken(context, loaded.snapshot, loaded.path, currentInputs(context));
}

export function previewIdentityRefusal(context: RunContext, file: string, path: string): CliResult | undefined {
  const gate = context.gate;
  if (gate?.legacy) {
    return retryPreview(context, "issuemd: E132 this preview came from an older build; re-run --dry-run\n", "plan-changed");
  }
  if (gate?.identity != null && ledgerIdentityDigest(path) !== gate.identity) {
    return retryPreview(context, `issuemd: E132 this preview was made for another file (${file}); re-run with --dry-run\n`, "wrong-file");
  }
  return undefined;
}

export function operationRefusal(context: RunContext): CliResult | undefined {
  const gate = context.gate;
  if (gate?.operation == null) return;
  if (context.rejectOperation) return retryPreview(context, `issuemd: E132 ${context.rejectOperation}; re-run --dry-run\n`, "plan-changed");
  if (gate.operation !== context.operation) {
    return retryPreview(context, "issuemd: E132 operation or target changed since the preview; re-run --dry-run\n", "plan-changed");
  }
}

export function inputDigestRefusal(context: RunContext): CliResult | undefined {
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
  const stdin = options.some((word, index) => /^--(?:body|criteria|note)-file=-$/.test(word) ||
    (word === "-" && /^--(?:body|criteria|note)-file$/.test(options[index - 1] ?? "")));
  const pipeNote = stdin ? "note: the command reads stdin again; pipe the same bytes\n" : "";
  return { ...result, stderr: result.stderr + pipeNote + `next: ${nextCommand}\n`, meta: { ...meta, nextCommand } };
}

/** Load a file for writing. Stdin is refused: there is nothing to write back. */
/**
 * The read path decodes UTF-8 with replacement, which is harmless for `check`
 * but destructive on write: every invalid byte would be replaced by U+FFFD in
 * the file. `readDocument` also normalises to a single EOL, so a file with one
 * CRLF line would come back with every line converted to CRLF. Refuse both
 * rather than silently rewriting bytes the user did not ask to touch.
 */
export function writeBlockReason(raw: Buffer): "utf8" | "eol" | undefined {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_ENCODING_INVALID_ENCODED_DATA") return "utf8";
    throw error;
  }
  const text = raw.toString("latin1");
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length;
  if ((crlf > 0 && lf > crlf) || (/\r(?!\n)/.test(text) && hasCloseNoteSignatures([raw.toString("utf8")]))) return "eol";
  return undefined;
}

export function loadWritable(context: RunContext, file: string, expected?: string): Loaded | CliResult {
  if (file === "-") return err("issuemd: write commands do not support stdin ('-')\n", 2);
  try {
    const path = ledgerFilePath(file);
    context.target = { file, path };
    if (!statSync(path).isFile()) return err(`issuemd: cannot open '${file}': expected a regular file\n`, 2);
    const links = statSync(path).nlink;
    // Validation, parsing and the snapshot come from one stable byte read.
    const { raw, stat } = readRaw(path);
    const blocked = writeBlockReason(raw);
    if (blocked === "utf8") {
      return err(
        `issuemd: refusing to write '${file}': it is not valid UTF-8, and rewriting it would corrupt the bytes. ` +
          "Convert it to UTF-8 first.\n",
        2,
      );
    }
    if (blocked === "eol") {
      return err(
        `issuemd: refusing to write '${file}': it has mixed line endings or a bare CR, and this write would convert every line ` +
          "to one style. Normalise the line endings first.\n",
        2,
      );
    }
    const doc: Document = { ...decodeDocument(raw), stat };
    const archived = archiveFileRefusal(file, doc.text);
    if (archived) return archived;
    // Split without the trailing sentinel: `joinDocument` adds the final
    // newline back, so keeping the "" would double it on every rewrite.
    const lines = doc.text === ""
      ? []
      : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
    const snapshot = snapshotOf(joinDocument(lines, doc));
    const refusal = expected == null ? undefined : inputsRefusal(context, file, path);
    if (refusal) return refusal;
    if (expected != null && expected !== snapshot) {
      return retryPreview(
        context,
        `issuemd: E130 '${file}' changed since snapshot ${expected} (now ${snapshot}); ` +
          "re-read or re-run the dry-run, review again, then retry\n",
        "ledger-changed",
      );
    }
    return { doc, lines, path, links, snapshot };
  } catch (e) {
    return openFailure(file, e);
  }
}

/** `code|id|message` — the identity used to decide whether a diagnostic is new. */
export const diagnosticKey = (d: Diagnostic) => `${d.code}|${d.id ?? ""}|${d.message}`;

/**
 * The single write gate shared by every ledger verb.
 *
 * 1. Join the candidate lines with the document's BOM/EOL/trailing-newline.
 * 2. Validate in memory and refuse if any error is *new* (exit 3).
 * 3. `--dry-run` prints a diff; otherwise replace atomically (E130 on a race).
 */
/**
 * Name the close-note problems a refused candidate would introduce. The old
 * message said only "history would change"; a user quoting a frame example or
 * editing the wrong line had no line to look at (dogfood #187).
 */
export function closeNoteRefusal(source: string[], candidate: string[]): CliResult {
  // Name damage that already exists at its source line (stable across verbs,
  // dogfood #202); only a problem this write would introduce is located in
  // the candidate.
  const existing = inventoryCloseNotes(parseLedger(source.join("\n"))).problems;
  const problems = existing.length > 0 ? existing : inventoryCloseNotes(parseLedger(candidate.join("\n"))).problems;
  const detail = problems.slice(0, 8).map(({ line, id, message }) => `  L${line}${id ? ` #${id}` : ""} ${message}`).join("\n");
  const more = problems.length > 8 ? `\n  … ${problems.length - 8} more` : "";
  const hint = existing.length > 0
    ? "\nThe history above is already damaged (W273). A write may add a block before it, or append one at the end of 附录, " +
      "but not change, move or delete bytes at or after it. Repair it by hand first: a hand-written `### 关闭复核记录 #N` " +
      "heading without its `<!-- issuemd:close-note:v1 … -->` frame is the usual cause — rename it (for example `### 复核记录 #N`) " +
      "or remove it, then re-run 'issuemd check FILE'.\n"
    : "\n";
  return err(
    "issuemd: refusing to write; close note history would change or its boundaries are ambiguous" +
      (detail ? `:\n${detail}${more}` : "") + hint,
    3,
  );
}

export type CommitOptions = {
    /** Split may name missing bodies individually instead of once per range. */
    tolerate?: (diagnostic: Diagnostic) => boolean;
    /** Existing errors a verb is allowed to resolve intentionally. */
    allowLost?: (diagnostic: Diagnostic) => boolean;
    /** Optional observer for warnings computed with the candidate snapshot. */
    observeCheck?: (report: ReturnType<typeof checkLedger>, candidate: ReturnType<typeof parseLedger>) => void;
    validateCandidate?: (ledger: ReturnType<typeof parseLedger>) => CliResult | undefined;
    /** Full baseline warnings from the same parsed and normalized source. */
    baselineWarnings?: { parsed: ReturnType<typeof parseLedger>; warnings: readonly Diagnostic[] };
    /** Optional analysis of a candidate; reusable only for identical gated text. */
    candidateParse?: ParsedText;
    /** Reopen may restore source body lines that were archived before EOF. */
    preserveTrailingBlanks?: boolean;
    /** A previewable change summary; printed on --dry-run and on the real write. */
    report?: string;
    /** One line describing what changed; printed with the post-write snapshot. */
    receipt?: string;
    /** How the preview is applied (#242); default `--if-unchanged S[-I]`. */
    apply?: ApplyMode;
    /**
     * The close-note frame(s) this write appends. One frame gets the full
     * proof (padding stripped, history preserved); an array (a `close` batch,
     * round 40 §12 R5, each frame already proved per id on its own step)
     * proves that every existing frame is byte-identical and that the new
     * keys are exactly the planned ones.
     */
    appendedNote?: { key: string; lines: string[] } | { key: string; lines: string[] }[];
    /** A criteria items frame (or, for a batch, frames) this write appends; proved like a close note. */
    appendedItems?: { id: string; lines: string[] } | { id: string; lines: string[] }[];
    /** Write-time findings check cannot recompute (W276, W280); added to the --json warnings. */
    writeWarnings?: Diagnostic[];
    /** Extra top-level --json fields (e.g. `criteriaChanged`). */
    extra?: Record<string, unknown>;
    /**
     * The marker guard (spec §15.6): what this write may do with evidence and
     * section markers. `warn` names the opt-in in the orphan warning an
     * allowed drop prints; `hint` replaces the refusal's list of exits.
     * commitWithArchive adds its frame payloads to `intoFrames` itself.
     */
    archivedMarkers?: MarkerAllowance & { warn?: string; hint?: string };
    /** `expunge` (round 40 Task 2): the ids whose close notes and note pointers this write may remove, and no others. */
    expunged?: ReadonlySet<string>;
    /** `sync --archive-lost` (round 41 E3): the close-note pointer keys this write turns into lost-record lines. */
    lostNotes?: ReadonlySet<string>;
};

export const toArray = <T,>(value: T | T[] | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];

/**
 * The final proof for a `close` batch (round 40 §12 R5): each id's note
 * and criteria items frames were proved on that id's own step; here every
 * frame the source already had must be byte-identical, in order, and the
 * frames this write adds must be exactly the planned ones, each once. No
 * combined blank-line stripping is attempted.
 */
export function batchFramesRefusal(
  loaded: Pick<Loaded, "lines">,
  newLines: string[],
  source: ReturnType<typeof parseLedger>,
  candidate: ReturnType<typeof parseLedger>,
  notes: { key: string; lines: string[] }[],
  items: { id: string; lines: string[] }[],
): CliResult | undefined {
  const text = (ledger: ReturnType<typeof parseLedger>, ranges: { start: number; end: number }[]) =>
    JSON.stringify(ranges.map(({ start, end }) => ledger.lines.slice(start - 1, end)));
  const exact = <T extends { start: number; end: number }>(found: T[], lines: string[]) =>
    found.length === 1 && JSON.stringify(newLines.slice(found[0]!.start - 1, found[0]!.end)) === JSON.stringify(lines);

  const itemIds = new Set(items.map(({ id }) => id));
  const records = inventoryCriteriaItemsRecords(candidate).records;
  if (!items.every(({ id, lines }) => exact(records.filter((record) => record.id === id), lines)) ||
      text(source, inventoryCriteriaItemsRecords(source).records) !== text(candidate, records.filter((record) => !itemIds.has(record.id)))) {
    return err("issuemd: refusing to write; criteria items history would change or its boundaries are ambiguous\n", 3);
  }
  const keys = new Set(notes.map(({ key }) => key));
  const old = inventoryCloseNotes(source);
  const next = inventoryCloseNotes(candidate);
  if (next.problems.length !== old.problems.length ||
      !notes.every(({ key, lines }) => exact(next.notes.filter((note) => note.key === key), lines)) ||
      text(source, old.notes) !== text(candidate, next.notes.filter((note) => !keys.has(note.key)))) {
    return closeNoteRefusal(loaded.lines, newLines);
  }
  return undefined;
}

/** Validated output consumed by both the preview and application paths. */
export type GatedCandidate = {
  unchanged: boolean;
  newLines: string[];
  content: string;
  parsed: ReturnType<typeof parseLedger>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
  /** The report, plus any note the gate added (existing W273 left unchanged). */
  report?: string;
  introducedWarnings: Diagnostic[];
};

export type ParsedText = { content: string; parsed: ReturnType<typeof parseLedger> };

/**
 * Every check `commit` runs before it touches the disk, split out so a write
 * that also publishes archive frames (round 36) passes the exact same gate.
 * Returns the bytes to write, or the refusal.
 */
export function gateCandidate(
  file: string,
  loaded: Pick<Loaded, "doc" | "lines" | "normalized">,
  before: Diagnostic[],
  candidate: string[],
  { tolerate, allowLost, observeCheck, validateCandidate, candidateParse, baselineWarnings, preserveTrailingBlanks, report, appendedNote, appendedItems, archivedMarkers, expunged, lostNotes }: CommitOptions = {},
): GatedCandidate | CliResult {
  const newLines = terminate(candidate, loaded.doc, loaded.lines, preserveTrailingBlanks);
  if (newLines.some((line) => line.includes("\r"))) return err("issuemd: refusing a candidate containing a bare CR\n", 2);
  const content = joinDocument(newLines, loaded.doc);
  if (/\r(?!\n)/.test(content)) return err("issuemd: refusing to write a candidate containing a bare CR\n", 2);
  const parsed = candidateParse?.content === content ? candidateParse.parsed : parseLedger(content);
  const source = loaded.normalized?.content === loaded.doc.text ? loaded.normalized.parsed : parseLedger(loaded.doc.text);
  // The marker guard (spec §15.6): a write that loses an evidence or section
  // marker leaves its frames unreachable while check stays green. Every verb
  // passes here; only an explicit allowance lets one through.
  if (loaded.doc.text.includes("<!-- issuemd:archived ")) {
    const lost = lostArchiveMarkers(source, parsed, archivedMarkers?.intoFrames);
    const refused = unexcusedMarkers(lost, archivedMarkers?.allowDrop);
    if (refused.length > 0) return markerLossRefusal(file, refused, archivedMarkers?.hint, source);
    const warning = archivedMarkers?.warn ? orphanWarning(lost, archivedMarkers.warn) : "";
    if (warning) report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${warning}` : warning;
  }
  const unchangedCandidate = newLines.length === loaded.lines.length && newLines.every((line, index) => line === loaded.lines[index]);
  // An appended criteria-items frame is proved first, on its own: remove that
  // exact frame from the candidate and require every other record to be
  // byte-identical. The note proof then runs on the remainder, so a close that
  // writes both frames is validated for both, not skipped (independent review
  // of #169).
  let candidateLines = newLines;
  let candidateParsed = parsed;
  const batch = Array.isArray(appendedNote) || Array.isArray(appendedItems);
  if (!unchangedCandidate && batch) {
    const refusal = batchFramesRefusal(loaded, newLines, source, parsed, toArray(appendedNote), toArray(appendedItems));
    if (refusal) return refusal;
  } else if (!unchangedCandidate && appendedItems && !Array.isArray(appendedItems)) {
    const added = inventoryCriteriaItemsRecords(parsed).records.filter((record) => record.id === appendedItems.id);
    const withoutAdded = [...newLines];
    if (added.length === 1) withoutAdded.splice(added[0]!.start - 1, added[0]!.end - added[0]!.start + 1);
    // Structural scan proves the remainder; the inventory reads lines only (round 63).
    const stripped = structuralView(withoutAdded, loaded.doc.finalNewline);
    const frames = (ledger: ReturnType<typeof parseLedger>) => inventoryCriteriaItemsRecords(ledger).records
      .map((record) => ledger.lines.slice(record.start - 1, record.end).join("\n"));
    if (added.length !== 1 ||
        JSON.stringify(newLines.slice(added[0]!.start - 1, added[0]!.end)) !== JSON.stringify(appendedItems.lines) ||
        JSON.stringify(frames(source)) !== JSON.stringify(frames(stripped))) {
      return err("issuemd: refusing to write; criteria items history would change or its boundaries are ambiguous\n", 3);
    }
    candidateLines = withoutAdded;
    candidateParsed = stripped;
  }
  if (!unchangedCandidate && (hasCloseNoteSignatures(loaded.lines) || hasCloseNoteSignatures(candidateLines))) {
    if (batch) {
      // Proved above, frame by frame.
    } else if (appendedNote && !Array.isArray(appendedNote)) {
      const old = inventoryCloseNotes(source);
      const next = inventoryCloseNotes(candidateParsed);
      const added = next.notes.filter((note) => note.key === appendedNote.key);
      const frames = (ledger: ReturnType<typeof parseLedger>, notes: typeof old.notes) => notes.map((note) => ledger.lines.slice(note.start - 1, note.end));
      // The frame was inserted with one blank line before it and, at the top
      // of 附录, one after; after an earlier note of the same id insertBlock
      // pads only where a neighbour is non-blank (D3). Strip whichever padding
      // restores a preserved history.
      const strip = (after: number) => {
        const out = [...candidateLines];
        if (added.length === 1) out.splice(added[0]!.start - 2, appendedNote.lines.length + 1 + after);
        return structuralView(out, loaded.doc.finalNewline);
      };
      if (added.length !== 1 || next.problems.length !== old.problems.length ||
          JSON.stringify(candidateLines.slice(added[0]!.start - 1, added[0]!.end)) !== JSON.stringify(appendedNote.lines) ||
          JSON.stringify(frames(source, old.notes)) !== JSON.stringify(frames(candidateParsed, next.notes.filter((note) => note.key !== appendedNote.key))) ||
          !(closeNotesPreserved(source, strip(1)) || closeNotesPreserved(source, strip(0)))) {
        return closeNoteRefusal(loaded.lines, candidateLines);
      }
    } else if (!closeNotesPreserved(source, candidateParsed, expunged, lostNotes)) {
      return closeNoteRefusal(loaded.lines, candidateLines);
    }
    // Damaged history the write proved untouched is named, not passed silently
    // (dogfood #202 criterion 6).
    const kept = inventoryCloseNotes(parsed).problems;
    if (kept.length > 0) {
      const at = kept.slice(0, 3).map((problem) => `L${problem.line}`).join(", ") + (kept.length > 3 ? `, … ${kept.length - 3} more` : "");
      const line = `note: existing W273 left unchanged (${at}); fix it by hand or see 'issuemd check FILE'\n`;
      report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${line}` : line;
    }
  }
  const checked = checkParsedLedger(parsed, file);
  if (checked.notes) {
    const prior = report && !report.endsWith("\n") ? `${report}\n` : report ?? "";
    report = prior + checked.notes.map((note) => `note: ${note}\n`).join("");
  }
  const after = checked.errors;
  observeCheck?.(checked, parsed);
  // Count, don't set: several codes (E110, E108, E122, …) carry no id, so a
  // second copy of an error that already exists must still be refused. One
  // baseline error buys exactly one identical candidate error, no more.
  const budget = new Map<string, number>();
  for (const diagnostic of before) {
    const key = diagnosticKey(diagnostic);
    budget.set(key, (budget.get(key) ?? 0) + 1);
  }
  const introduced = after.filter((diagnostic) => {
    const key = diagnosticKey(diagnostic);
    const remaining = budget.get(key) ?? 0;
    if (remaining === 0) return true;
    budget.set(key, remaining - 1);
    return false;
  });
  const refused = tolerate ? introduced.filter((diagnostic) => !tolerate(diagnostic)) : introduced;
  // Warnings the candidate adds, for the --json receipt: existing noise (W274
  // on every write, W202 on old text) must not be re-reported each time. The
  // baseline is the same ledger re-checked before the change, counted like
  // errors so one pre-existing copy buys exactly one identical candidate copy.
  const warnBudget = new Map<string, number>();
  const sourceWarnings = baselineWarnings?.parsed === source ? baselineWarnings.warnings : checkParsedLedger(source, file).warnings;
  for (const diagnostic of sourceWarnings) {
    const key = diagnosticKey(diagnostic);
    warnBudget.set(key, (warnBudget.get(key) ?? 0) + 1);
  }
  const introducedWarnings = checked.warnings.filter((diagnostic) => {
    // W289 is reported by the next check, even when this edit drops the last link.
    if (diagnostic.code === "W289") return false;
    const key = diagnosticKey(diagnostic);
    const remaining = warnBudget.get(key) ?? 0;
    if (remaining === 0) return true;
    warnBudget.set(key, remaining - 1);
    return false;
  });
  if (refused.length > 0) {
    return err(
      `issuemd: refusing to write; the change would introduce ${refused.length} error(s):\n` +
        formatDiagnostics(refused) + "\n",
      3,
    );
  }
  if (allowLost) {
    const remaining = new Map<string, number>();
    for (const diagnostic of after) {
      const key = diagnosticKey(diagnostic);
      remaining.set(key, (remaining.get(key) ?? 0) + 1);
    }
    const lost = before.filter((diagnostic) => {
      const key = diagnosticKey(diagnostic);
      const count = remaining.get(key) ?? 0;
      if (count > 0) {
        remaining.set(key, count - 1);
        return false;
      }
      return !allowLost(diagnostic);
    });
    if (lost.length > 0) {
      const detail = lost.map((diagnostic) => {
        const fix = diagnostic.code === "E106" && diagnostic.id
          ? `; align its title with 'issuemd rename ${file} ${diagnostic.id} \"…\"' or 'issuemd sync ${file} --titles'`
          : "; repair the existing error before closing (run 'issuemd check')";
        return `  L${diagnostic.line}${diagnostic.id ? ` #${diagnostic.id}` : ""} ${diagnostic.code}: ${diagnostic.message}${fix}`;
      }).join("\n");
      return err(`issuemd close: refusing to make ${lost.length} existing error(s) disappear:\n${detail}\n`, 3);
    }
  }
  const candidateRefusal = validateCandidate?.(parsed);
  if (candidateRefusal) return candidateRefusal;
  return { unchanged: unchangedCandidate, newLines, content, parsed, errors: after, warnings: checked.warnings, report, introducedWarnings };
}

/** A preview's receipt is marked as one (#253); the real write keeps the plain receipt. */
export function previewReceipt(receipt: string | undefined): string | undefined {
  return receipt ? `preview: ${receipt}` : receipt;
}

export function editBaseline(source: EditSource) {
  return { parsed: source.ledger, warnings: source.warnings };
}

/** `commit` with the caller's already-computed baseline warnings. */
export function commitWithBaseline(context: RunContext, file: string, loaded: Loaded, errors: Diagnostic[], baseline: NonNullable<CommitOptions["baselineWarnings"]>, candidate: string[], dryRun: boolean, options: CommitOptions = {}): CliResult {
  return commit(context, file, loaded, errors, candidate, dryRun, { ...options, baselineWarnings: baseline });
}

/** `commit` for a command that already holds its opened source: reuse its baseline warnings. */
export function commitFrom(context: RunContext, file: string, opened: EditSource, candidate: string[], dryRun: boolean, options: CommitOptions = {}): CliResult {
  return commit(context, file, opened.loaded, opened.errors, candidate, dryRun, { ...options, baselineWarnings: editBaseline(opened) });
}

export function commitEditPlan(context: RunContext, file: string, plan: EditPlan, dryRun: boolean, options: CommitOptions = {}): CliResult {
  const { loaded, errors } = plan.source;
  return commit(context, file, loaded, errors, materializeEdits(plan), dryRun, {
    ...options, baselineWarnings: editBaseline(plan.source),
  });
}

export function commitArchiveEditPlan(context: RunContext, file: string, plan: EditPlan & { frames: FrameInput[] }, dryRun: boolean, options: CommitWithArchiveOptions) {
  const { loaded, errors } = plan.source;
  return commitWithArchive(context, file, loaded, errors, materializeEdits(plan), dryRun, plan.frames, {
    ...options, baselineWarnings: editBaseline(plan.source),
  });
}

export function commit(
  context: RunContext,
  file: string,
  loaded: Loaded,
  before: Diagnostic[],
  candidate: string[],
  dryRun: boolean,
  options: CommitOptions = {},
): CliResult {
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const gated = gateCandidate(file, loaded, before, candidate, options);
  if ("code" in gated) return gated;
  const { newLines, content, report, introducedWarnings, unchanged } = gated;
  const { receipt, writeWarnings = [] } = options;
  const extra = options.extra ? { extra: options.extra } : {};
  if (dryRun) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    return {
      code: 0, stdout: diff || "(no changes)\n", stderr: (report ?? "") + snapshotNote(context, loaded, options.apply),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", receipt: previewReceipt(receipt), report, warnings: [...introducedWarnings, ...writeWarnings], ...extra },
    };
  }
  // A verb that asked for the state the ledger is already in changed nothing;
  // say that on stdout (the same words `--dry-run` uses) instead of exiting 0
  // with empty output, which a retrying caller could not tell from a write
  // (dogfood #66).
  if (unchanged) {
    return {
      ...ok("(no changes)\n"),
      meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, receipt, report, warnings: [] },
    };
  }
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  let releaseWarning = "";
  try {
    const written = lockedWrite(context, loaded.path, content, loaded.doc.stat);
    if ("locked" in written) return written.locked;
    releaseWarning = written.durabilityNote + written.releaseWarning;
    if (!written.result.ok) {
      return retryPreview(context, `issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    }
  } catch (error) {
    return writeFailure(file, error);
  }
  // The caller learns what landed and which bytes to feed the next
  // --if-unchanged, without a second `show` (dogfood #122).
  const receiptLine = receipt ? writeReceipt(file, receipt, content) : "";
  return {
    code: 0, stdout: "", stderr: (report ?? "") + receiptLine + hardLinkNote(file, loaded) + releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report, warnings: [...introducedWarnings, ...writeWarnings], ...extra },
  };
}

export type ArchiveRefusalText = Pick<CliResult, "stderr" | "meta">;

/** Render the refusal after lock cleanup so a retry snapshot never extends the write lock. */
export type LockedRefusal = { refusal: () => CliResult };

export function lockedLedgerChange(context: RunContext, file: string, path: string, sourceSha: string, expected?: Document["stat"]): LockedRefusal | undefined {
  let raw: Buffer, stat: Document["stat"];
  try {
    ({ raw, stat } = readRaw(path));
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "E130 file changed while being read") throw error;
    return { refusal: () => retryPreview(context, `issuemd: cannot write '${file}': ${error.message}\nRe-read and retry\n`, "ledger-changed") };
  }
  if ((!expected || (stat.ino === expected.ino && stat.dev === expected.dev && stat.mtimeMs === expected.mtimeMs && stat.ctimeMs === expected.ctimeMs)) &&
      createHash("sha256").update(raw).digest("hex") === sourceSha) return undefined;
  return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; nothing written. Re-read and retry\n`, "ledger-changed") };
}

export type CommitWithArchiveOptions = CommitOptions & {
  /** Format the verb's own message for an archive-file refusal. */
  archiveRefusal?: (reason: string, code: number) => ArchiveRefusalText;
  /**
   * Last check before anything is published (round 37 spec §9): runs under the
   * lock once the ledger bytes are proven unchanged, with those ledger lines
   * and the final candidate lines. A returned string is the reason to refuse: exit 3, nothing written;
   * `{ stale }` says an input changed since the preview: exit 4.
   * `--dry-run` runs it too, so a preview never promises a write it refuses.
   */
  beforePublish?: (lockedLines: string[], finalLines: string[]) => string | StalePlan | undefined;
  /** Prove the final gated bytes without extending the duration of the lock. */
  beforeLock?: (finalLines: string[]) => string | undefined;
  /** For a compact v3 attempt, detect an inode-only change before publishing. */
  allowPrePublishReplan?: true;
  /**
   * `--dry-run` shows each new frame's heading and size instead of the
   * archive payload diff (round 37 spec §5.5): the payload is already the
   * ledger diff's removed lines.
   */
  archiveSummary?: boolean;
  /** The archive bytes used to select and verify the frames being reused. */
  reuseSnapshot?: PreparedArchive;
};

export function gateArchiveCandidate(file: string, loaded: Pick<Loaded, "doc" | "lines" | "normalized">, before: Diagnostic[], candidate: string[], frames: FrameInput[], options: CommitOptions = {}) {
  return gateCandidate(file, loaded, before, candidate, {
    ...options,
    archivedMarkers: { ...options.archivedMarkers, intoFrames: [...(options.archivedMarkers?.intoFrames ?? []), ...frames.map((frame) => frame.payload)] },
  });
}

export function archivePointersAfterPublishing(ledger: ReturnType<typeof parseLedger>, frames: FrameInput[]) {
  // A body or criteria pointer can be replaced in the same write. For
  // evidence, sections and close notes, only the exact publishing hash can
  // be excused: an older archive copy may lack earlier frames of that key.
  const publishes = (pointer: { kind: string; id: string; sha16: string }) => frames.some((frame) =>
    frame.kind === pointer.kind && frame.key === pointer.id &&
    (pointer.kind !== "evidence" && pointer.kind !== "section" && pointer.kind !== "close-note" || payloadSha(frame.payload).startsWith(pointer.sha16)));
  return reliedPointers(ledger).filter((pointer) => !publishes(pointer));
}

export function prepareArchiveForFrames(path: string, ledger: ReturnType<typeof parseLedger>, frames: FrameInput[], siblings?: SiblingScan, selected?: PreparedArchive) {
  return prepareArchiveForPublish(path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings, selected });
}

/**
 * `commit` for a write that also publishes frames to the archive file
 * (round 36 spec §4). The ledger passes the same gate; then, under one lock:
 * re-read the ledger bytes (B4), publish and verify the frames, and only then
 * replace the ledger. A crash anywhere leaves either nothing, or frames the
 * next run of the same command finds and reuses.
 */
export function commitWithArchive(
  context: RunContext,
  file: string,
  loaded: Loaded,
  before: Diagnostic[],
  candidate: string[],
  dryRun: boolean,
  frames: FrameInput[],
  options: CommitWithArchiveOptions = {},
): { result: CliResult; archive?: PublishedArchive; preview?: { name: string; created: boolean; frames: PublishedFrame[] } } {
  const refuse = (reason: string, code: number) => publicationRefusal(file, loaded.snapshot, code,
    options.archiveRefusal?.(reason, code) ?? { stderr: `issuemd: ${reason}\n` });
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return { result: changedInputs };
  if (!archiveWritesSupported()) {
    return { result: refuse("archive file writes are not supported on this platform; use --keep-body or --drop-body", 2) };
  }
  const gated = gateArchiveCandidate(file, loaded, before, candidate, frames, options);
  if ("code" in gated) return { result: gated };
  const { newLines, content, report, introducedWarnings } = gated;
  const problem = options.beforeLock?.(newLines);
  if (problem) return { result: publishRefusal(file, loaded.snapshot, problem) };
  const { receipt, writeWarnings = [] } = options;
  const source = joinDocument(loaded.lines, loaded.doc);
  let prepared: ReturnType<typeof prepareArchiveForPublish>;
  try {
    if (options.reuseSnapshot) testStage("archive-reuse-selected");
    const parsed = loaded.serialized?.content === source ? loaded.serialized.parsed : parseLedger(source);
    prepared = prepareArchiveForFrames(loaded.path, parsed, frames, undefined, options.reuseSnapshot);
  } catch (error) {
    return { result: writeFailure(file, error) };
  }
  if ("refusal" in prepared) return { result: refuse(prepared.refusal, prepared.code) };
  const notes = prepared.notes.join("");
  const archiveSnapshot = `archive: ${prepared.name} ${prepared.sha === "absent" ? "absent" : `sha256 ${prepared.sha.slice(0, 16)}`}\n`;
  const unchangedLedger = gated.unchanged;
  const append = planArchiveAppend(prepared, frames);

  if (dryRun) {
    const refusal = options.beforePublish?.(loaded.lines, newLines);
    if (refusal) return { result: publishRefusal(file, loaded.snapshot, refusal) };
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    const tail = options.archiveSummary ? archiveFrameSummary(prepared, frames, append.described) : archiveTailDiff(prepared, append);
    const shown = (diff + tail) || "(no changes)\n";
    return {
      result: {
        code: 0, stdout: shown, stderr: (report ?? "") + notes + archiveSnapshot + snapshotNote(context, loaded, options.apply),
        meta: { dryRun: true, snapshot: loaded.snapshot, diff: shown, receipt: previewReceipt(receipt), report, warnings: [...introducedWarnings, ...writeWarnings] },
      },
      preview: { name: prepared.name, created: !prepared.current, frames: append.described },
    };
  }
  if (unchangedLedger && append.text === "") {
    return { result: { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, receipt, report, warnings: [] } } };
  }
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return { result: readOnly };

  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  // The ledger's own marker is authoritative, wherever it sits in the file.
  setArchiveIndexWrite(archiveIndexEnabled(loaded.lines));
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { archive: PublishedArchive; ledgerNote: string }>>;
  // Set once the frames are on disk: a ledger write that throws after that
  // point must not claim "nothing written" (review #7).
  let landed: PublishedArchive | undefined;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage("ledger-locked");
      // Bytes, not stat (B4): equal bytes prove the gate above judged exactly
      // what is on disk now, so it need not run again under the lock.
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha, options.allowPrePublishReplan ? loaded.doc.stat : undefined);
      if (changed) return options.allowPrePublishReplan ? { refusal: () => ({ ...changed.refusal(), prePublishLedgerRace: true as const }) } : changed;
      // Equal bytes: `loaded.lines` is exactly the ledger under the lock.
      const refusal = options.beforePublish?.(loaded.lines, newLines);
      if (refusal) return { refusal: () => publishRefusal(file, loaded.snapshot, refusal) };
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = publishFrames(prepared, frames, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => refuse(published.refusal, published.code) };
      landed = published;
      if (unchangedLedger) return { archive: published, ledgerNote: "" };
      testStage("ledger-write");
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        return { refusal: () => lockLost(context, file, `the ledger was not changed; ${frameState}`) };
      }
      if (!written.ok) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; ${frameState}. Re-read and retry\n`, "ledger-changed") };
      }
      faultPoint("ledger-renamed");
      return { archive: published, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return {
        result: err(`issuemd: backup frame written to ${landed.name} (a retry reuses an identical frame); the ledger was not changed: ${code ? `${code}: ` : ""}${message}\n`, 2),
      };
    }
    return { result: writeFailure(file, error) };
  }
  if ("locked" in locked) return { result: locked.locked };
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { result: { ...refusal, stderr: refusal.stderr + locked.releaseWarning } };
  }
  const archive = value.archive;
  const archiveNote = archive.durable ? "" : `note: written; durability not confirmed (directory fsync: ${archive.code ?? "unknown"})\n`;
  const finalContent = unchangedLedger ? source : content;
  const receiptLine = receipt && !unchangedLedger ? writeReceipt(file, receipt, finalContent) : "";
  return {
    result: {
      code: 0, stdout: "",
      stderr: (report ?? "") + notes + receiptLine + archiveNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
      meta: { dryRun: false, snapshot: snapshotOf(finalContent), snapshotBefore: loaded.snapshot, receipt, report, warnings: [...introducedWarnings, ...writeWarnings] },
    },
    archive,
  };
}

/**
 * Say to commit the archive file. Created now: say so. Holding only frames
 * this run reused: it may be new (a crashed run of the same command created
 * it) or long committed (close → commit → reopen → close), so the note is
 * conditional (Task 11 review).
 */
export function createdNote(written: PublishedArchive | undefined): string {
  if (!written) return "";
  if (written.created) return `note: created ${written.name} — commit it together with the ledger\n`;
  return written.newFile ? `note: ${written.name} holds only frames this command wrote; if it is not committed yet, commit it together with the ledger\n` : "";
}

/** Report a ledger change when the snapshot confirms it, or retain the known cause. */
export function publicationRetry(file: string, before: string, message: string, reason: RetryReason = "plan-changed"): CliResult {
  const snapshot = currentSnapshot(file);
  return retryResult(message, { snapshot, reason: snapshot !== null && snapshot !== before ? "ledger-changed" : reason });
}

export function publicationRefusal(file: string, before: string, code: number, { stderr, meta }: ArchiveRefusalText): CliResult {
  if (code !== 4) return { ...err(stderr, code), ...(meta ? { meta } : {}) };
  const result = publicationRetry(file, before, stderr);
  return { ...result, meta: { ...meta, ...result.meta } };
}

export type StalePlan = { stale: string; reason?: "ledger-changed" | "input-unstable" };

export function manifestRetryReason(error: unknown): StalePlan["reason"] {
  if (!(error instanceof ManifestError) || error.code !== 4) return undefined;
  return error.source === "ledger" ? "ledger-changed" : "input-unstable";
}

/** A failed proof is exit 3; staleness since the preview is exit 4. */
export function publishRefusal(file: string, before: string, refusal: string | StalePlan): CliResult {
  return typeof refusal === "string"
    ? err(`issuemd: refusing to write; ${refusal}; nothing written\n`, 3)
    : publicationRetry(file, before, `issuemd: ${refusal.stale}; nothing written\n`, refusal.reason);
}

/** Test-only entry to commitWithArchive (round 36 T5; options since round 37 T4). */
export async function __commitWithArchiveForTest(
  file: string,
  build: (ledger: ReturnType<typeof parseLedger>, lines: string[]) => { candidate: string[]; frames: FrameInput[] },
  dryRun: boolean,
  options: CommitWithArchiveOptions = {},
): Promise<{ result: CliResult; archive?: PublishedArchive }> {
  const context: RunContext = { argv: [], reads: [], file };
  const opened = openLedger(context, file);
  if ("code" in opened) return { result: opened };
  const { candidate, frames } = build(opened.ledger, opened.loaded.lines);
  return commitWithArchive(context, file, opened.loaded, opened.errors, candidate, dryRun, frames, options);
}

/** §5.5: the archive part of a preview — each new frame's heading and size, no payload. */
export function archiveFrameSummary(prepared: PreparedPublication, frames: FrameInput[], planned: PublishedFrame[]): string {
  const shownFrames = planned.flatMap((shown, at) => shown.appended ? [{ frame: frames[at]!, shown }] : []);
  if (shownFrames.length === 0) return "";
  const lines = [`archive ${prepared.name}${prepared.current ? "" : " (new file)"}: append ${shownFrames.length} frame(s); review the source text and frame hashes`];
  for (const { frame, shown } of shownFrames) {
    lines.push(`  ${archiveFrameHeading(frame.kind, frame.key, frame)} — ${shown.lines} lines, ${shown.bytes.toLocaleString("en-US")} bytes, sha256 ${shown.sha256.slice(0, 16)}`);
  }
  return lines.join("\n") + "\n";
}

export function writeReceipt(file: string, description: string, content: string): string {
  const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]/g, (character) => JSON.stringify(character).slice(1, -1).replace(/[\u2028\u2029]/g, " "));
  return `wrote ${oneLine(file)} ${oneLine(description)} (snapshot ${snapshotOf(content)})\n`;
}

export const LOCK_WAIT_MS = 2000;

/** Exit 4 when a writer finds its own lock gone or replaced right before committing. */
export function lockLost(context: RunContext, file: string, what: string): CliResult {
  return retryPreview(context, `issuemd: the write lost its lock on '${file}' (removed or replaced by another process); ${what}. Re-read and retry\n`, "lock-lost");
}

/**
 * writeAtomically re-checks the snapshot right before its rename, but two
 * writers can both pass that check and then both rename: the first write is
 * lost while its command exited 0 (round-ten probe: 7 of 29 parallel writes).
 * A lock file beside the ledger makes check + rename one critical section
 * among issuemd writers; the loser then sees the new snapshot and exits 4.
 * Held for milliseconds, so a waiter polls briefly. A waiter removes an
 * existing lock only when it is provably stale by unlock's own checks
 * (round 38 #222, `reclaimStaleLock`), and then still has to win the
 * exclusive create like any other writer.
 *
 * `fn` runs while the lock is held. Taking and releasing the lock are kept
 * apart from what runs inside it so a write that touches two files (the
 * ledger and its archive file, round 36) runs both under one lock.
 */
export function withLedgerLock<T>(context: RunContext, path: string, fn: (ownsLock: () => boolean) => T): { value: T; releaseWarning: string } | { locked: CliResult } {
  const lock = lockPath(path);
  const mine = lockContent();
  const deadline = performance.now() + LOCK_WAIT_MS;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let reclaimed: string | undefined;
  const timeout = () => {
    // Report who holds it (dogfood #222). readLock never follows a link or
    // blocks on a FIFO; a lock it cannot read is reported as such.
    let holder = "";
    const detail: NonNullable<RetryDetail["lock"]> = { path: lock };
    try {
      const info = readLock(path);
      if (info.pid != null) detail.pid = info.pid;
      if (info.host != null) detail.host = info.host;
      if (info.ageMs != null) detail.ageSeconds = Math.round(info.ageMs / 1000);
      holder = describeLock(info, path);
    } catch { /* keep the plain message */ }
    // A stale lock nobody can reclaim because a sentinel is in the way: name it.
    try { if (holder) holder += describeSentinel(path); } catch { /* keep the lock line */ }
    return {
      locked: retryPreview(
        context,
        (reclaimed ?? "") +
        `issuemd: another issuemd write is in progress (lock '${lock}'); nothing written. Retry` +
          (holder ? `.\n${holder}` : "; before manually clearing a leftover lock, stop all writers and confirm its owner exited\n"),
        "lock-held",
        { lock: detail },
      ),
    };
  };
  for (;;) {
    if (performance.now() >= deadline) return timeout();
    let fd: number | undefined;
    try {
      fd = openSync(lock, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (fd != null) {
      try {
        writeSync(fd, mine);
        closeSync(fd);
      } catch (error) {
        try { closeSync(fd); } catch { /* preserve the original error */ }
        try { unlinkSync(lock); } catch (cleanupError) {
          if (error instanceof Error) error.message += `; lock cleanup failed for '${lock}': ${(cleanupError as Error).message}`;
        }
        throw error;
      }
      break;
    }
    // Never open an existing lock: it might be a FIFO whose read blocks
    // (readLock does not). A provably stale one is reclaimed, and the next
    // turn competes for a fresh lock through the exclusive create (#222).
    if (!reclaimed) {
      reclaimed = reclaimStaleLock(path);
      if (reclaimed) continue;
    }
    if (performance.now() >= deadline) return timeout();
    Atomics.wait(pause, 0, 0, 10);
  }
  // Round 38 (#222 review): a writer re-reads its own lock bytes right before
  // each commit rename; if another process removed or replaced the lock
  // (a racing remover, an older build, a hand `rm`), it writes nothing.
  const ownsLock = (): boolean => {
    testStage("commit-check");
    try {
      return readFileSync(lock, "utf8") === mine;
    } catch {
      return false;
    }
  };
  let value: T | undefined;
  let failure: unknown;
  let failed = false;
  try {
    value = fn(ownsLock);
  } catch (error) {
    failed = true;
    failure = error;
  }
  let releaseWarning = "";
  try {
    if (readFileSync(lock, "utf8") !== mine) throw new Error("lock ownership changed");
    unlinkSync(lock);
  } catch (error) {
    releaseWarning = `issuemd: could not release lock '${lock}': ${(error as Error).message}; re-read the ledger and stop all writers before resolving the lock\n`;
  }
  if (failed) {
    if (failure instanceof Error && releaseWarning) failure.message += `; ${releaseWarning.trim()}`;
    throw failure;
  }
  // The reclaim note rides with the release warning so every caller that
  // reports one reports the other (#222).
  return { value: value as T, releaseWarning: (reclaimed ?? "") + releaseWarning };
}

/**
 * fsync the directory after a rename or link already landed. The write is
 * done at that point, so no failure here may turn into "nothing written":
 * it only means durability is not confirmed (round 36 spec §4).
 */
export function syncDirectoryAfterWrite(path: string): { durable: boolean; code?: string } {
  try {
    return fsyncDir(dirname(path));
  } catch (error) {
    return { durable: false, code: (error as NodeJS.ErrnoException).code ?? "unknown" };
  }
}

export function durabilityNote(sync: { durable: boolean; code?: string }): string {
  return sync.durable ? "" : `note: written; durability not confirmed (directory fsync: ${sync.code ?? "unknown"})\n`;
}

/** The single-file write: atomic replace plus directory fsync, under the ledger lock. */
export function lockedWrite(
  context: RunContext,
  path: string,
  content: string,
  expected: Document["stat"],
): { result: ReturnType<typeof writeAtomically>; releaseWarning: string; durabilityNote: string } | { locked: CliResult } {
  const locked = withLedgerLock(context, path, (ownsLock) => {
    const result = writeAtomically(path, content, expected, ownsLock);
    return { result, note: result.ok ? durabilityNote(syncDirectoryAfterWrite(path)) : "" };
  });
  if ("locked" in locked) return locked;
  if (!locked.value.result.ok && "lockLost" in locked.value.result) {
    const refusal = lockLost(context, path, "nothing written");
    return { locked: { ...refusal, stderr: refusal.stderr + locked.releaseWarning } };
  }
  return { result: locked.value.result, releaseWarning: locked.releaseWarning, durabilityNote: locked.value.note };
}

/** Honor read-only files even when the parent directory permits replacement. */
export function readOnlyRefusal(file: string, loaded: Loaded): CliResult | undefined {
  try {
    accessSync(loaded.path, fsConstants.W_OK);
    return undefined;
  } catch (error) {
    return writeFailure(file, error, "file");
  }
}

export function writeFailure(file: string, error: unknown, target: "file" | "directory" = "directory"): CliResult {
  const { code, message } = error as NodeJS.ErrnoException;
  let reason: string;
  switch (code) {
    case "EACCES":
      reason = target === "file"
        ? "the file is read-only or write permission was denied (if you own it, check whether chmod u+w is appropriate)"
        : "permission denied while writing in the ledger directory";
      break;
    case "EPERM": reason = "write denied by permissions or policy (for example a sandbox or immutable file)"; break;
    case "EROFS": reason = "the filesystem is mounted read-only"; break;
    case "ENOENT": reason = "the file or its directory is no longer there; re-read it with 'issuemd list' or 'issuemd show' before retrying"; break;
    default: return err(`issuemd: cannot write '${file}': ${message}\n`, 2);
  }
  return err(`issuemd: cannot write '${file}': ${code}: ${reason} (${message}); nothing written\n`, 2);
}

/** The atomic rename gives the ledger a new inode; other hard links keep the old one. */
export function hardLinkNote(file: string, loaded: Loaded): string {
  if (loaded.links <= 1) return "";
  return `warning: '${file}' had ${loaded.links - 1} other hard link(s); they still show the old content ` +
    "(an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\n";
}

/**
 * The sibling archive's frames, for id reservation (round 37 §15.2). An absent
 * archive is normal; one that exists but cannot be used warns and allocates
 * anyway (conservative, like W271), counting whatever frames did parse.
 */
/** Ledger view plus the exact bytes it came from, for write verbs. */
export function openLedger(
  context: RunContext,
  file: string,
  expected?: string,
): EditSource | CliResult {
  const loaded = loadWritable(context, file, expected);
  if ("code" in loaded) return loaded;
  const content = joinDocument(loaded.lines, loaded.doc);
  const ledger = parseLedger(content);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  // Baseline diagnostics must be the checker's full set, not just the parser's:
  // the write gate only refuses *new* errors, so a pre-existing E112 in the
  // input must not look new after the edit.
  const { errors, warnings } = checkParsedLedger(ledger, file);
  return { loaded: bindWriteSource(loaded, { content, parsed: ledger }), ledger, errors, warnings };
}

/**
 * The CLI's result envelope and the small constructors every verb uses.
 *
 * One shape for "what a command returns": exit code, the two streams, and the
 * structured `meta` a write verb fills in. `run()` keeps its string-only
 * return; `runForBin` adds streaming chunks on top of the same envelope.
 *
 * This module imports only `issue-id.ts` and `ledger-read.ts`; the entry
 * point imports these constructors and re-exports the types.
 */
import type { Diagnostic } from "./ledger.js";
import { parseId, parseIds } from "./issue-id.js";
import { spanText } from "./ledger-read.js";
import { LEDGER } from "./cli-text.js";

type WriteMeta = {
  id?: string;
  /** Several ids changed by one write (priority/status batches, dogfood #198). */
  ids?: string[];
  /** An open row that prevented a second new with an equivalent title. */
  existing?: { ids: string[]; summary: string };
  /** Extra envelope fields a verb adds (section summary, dropped blocks). */
  extra?: Record<string, unknown>;
  /** What a refused close would have deleted (round 35 D1). */
  prose?: { lines: number; bytes: number; labels: string[] } | { id: string; lines: number; bytes: number; labels: string[] }[];
  dryRun: boolean;
  /** The ledger's content hash as the command leaves it. */
  snapshot: string;
  /**
   * The content this write read (#268). Set on an applied write only, never on
   * --dry-run; equal to `snapshot` when the write changed nothing.
   */
  snapshotBefore?: string;
  diff?: string;
  /** A planned action under dryRun, otherwise the applied operation. */
  receipt?: string;
  report?: string;
  plan?: string;
  /** The trailing batch summary, printed after the preview's apply command. */
  batchLine?: string;
  /** The one command that applies a reviewed preview (dogfood #212). */
  nextCommand?: string;
  /** This input can be read here but cannot be reopened by the next process. */
  unreplayable?: { sources: { flag: string; path: string }[]; recovery: "replace-with-regular-files" | "re-preview" };
  conflict?: { kind: "duplicate-label"; label: string; existingLedgerLines?: number[]; incomingInputLines?: number[] };
  /** The 16-hex input digest for a dry run that read input files (#251). */
  inputs?: string;
  /** The full `S-I` (identity + inputs) that applies this preview (round 42, #213). */
  ifUnchanged?: string;
  /** Why `--keep-latest` refused an id (round 38): the order source and its reason. */
  order?: string;
  orderReason?: string;
  warnings: Diagnostic[];
};

export type RetryReason = "ledger-changed" | "plan-changed" | "wrong-file" | "inputs-changed" | "lock-held" | "lock-lost" | "input-unstable";

export type RetryDetail = {
  snapshot?: string | null;
  inputs?: { expected: string; actual: string; read: { flag: string; path: string }[] };
  lock?: { path: string; pid?: number; host?: string; ageSeconds?: number };
  changed?: { id: string; label: string; why: "changed" | "gone" | "added" }[];
};

export type RetryMeta = RetryDetail & { reason: RetryReason; snapshot: string | null };

type ResultMeta = Partial<WriteMeta> & { retry?: RetryMeta };

export type CliResult = { code: number; stdout: string; stderr: string; rawStdout?: true; usage?: true; meta?: ResultMeta; expungedTo?: string; prePublishLedgerRace?: true };

export function ok(s: string): CliResult {
  return { code: 0, stdout: s, stderr: "" };
}

export function noMatch(s: string): CliResult {
  return { code: 1, stdout: s, stderr: "" };
}
/** The one wording of a ledger that cannot be opened, for reads and writes alike (#405): no raw ENOENT. */
export function cannotOpen(file: string, e: unknown): CliResult {
  const code = (e as NodeJS.ErrnoException).code;
  return err(`issuemd: cannot open '${file}': ${code === "ENOENT" ? "not found" : (e as Error).message}\n`, 2);
}
/** A write verb's "no such issue": stderr, so it never mixes into a --dry-run diff on stdout. */
export function missingIssue(verb: string, id: string): CliResult {
  const bad = badIdText(verb, id);
  if (bad) return bad;
  return { code: 1, stdout: "", stderr: `issuemd ${verb}: no such issue: ${id}\n` };
}
/** `4-x` is not "absent", it is not an id at all: a usage error (exit 2). */
export function badIdText(verb: string, id: string): CliResult | undefined {
  if (parseId(id)) return undefined;
  // A cell like `30, 31` is what `list` prints for one row; passing it back is
  // the natural script mistake. Name the ids and the way forward instead of
  // only "not an issue id" (dogfood #71).
  const spans = parseIds(id);
  // `show` reads a whole range row by the range it is named by (#404).
  if (verb === "show" && spans?.length === 1 && spans[0]!.start !== spans[0]!.end) return undefined;
  if (spans && spans.length > 1) {
    const spelled = spans.map(spanText).join(", ");
    const hint = verb === "show"
      ? `pass one id, or use 'issuemd list ${LEDGER} --expand'`
      : verb === "priority" || verb === "status"
        ? `pass ids as separate arguments (issuemd ${verb} ${LEDGER} ${spans.map(spanText).join(" ")} VALUE), or split the row first if one row holds them`
        : `pass one id, or split that row first with 'issuemd split ${LEDGER} ${spanText(spans[0]!)}'`;
    return err(
      `issuemd ${verb}: '${id}' looks like one row holding ${spans.length} ids (${spelled}), not a single issue; ${hint}\n`,
      2,
    );
  }
  return err(`issuemd ${verb}: '${id}' is not an issue id (expected something like 42 or 393b)\n`, 2);
}

/** The option combination is invalid regardless of which ledger or issue is named. */
export const usageError = (message: string): CliResult => ({ ...err(message, 2), usage: true });

export function err(s: string, code = 1): CliResult {
  return { code, stdout: "", stderr: s };
}

/**
 * The refusal of a write the appendix gate turns down (round 13 §2.3): its
 * sentence as is, exit 3. The one place that code is written (round 14).
 */
export const appendixRefusal = (verb: string, problem: string): CliResult => err(`issuemd ${verb}: ${problem}\n`, 3);

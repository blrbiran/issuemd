/**
 * The write executor (round 73, spec §6.2 and §13 I8): every write verb is
 * "planner (reads only through a WriteSnapshot) → WritePlan → executeWrite".
 *
 * Order: the policy's guard (before the ledger is opened) → an input that is
 * already a refusal → openWriteSnapshot
 * (with the `--if-unchanged` source gate unless `sourceGate: false`) → the
 * planner → its early result or refusal as is → the commit branch → `finish`.
 *
 * Two commit branches stay distinct (I8): the no-frame branch below (the old
 * `commit` body, moved verbatim: `lockedWrite` and its wording), and the
 * frame branch, moved from `commitWithArchive` when its first planner
 * migrates (Task 9). The adopt branch (`gate.none`) arrives with Task 12.
 *
 * @internal
 */
import { editBaseline, gateCandidate, hardLinkNote, lockedWrite, previewReceipt, readOnlyRefusal, writeFailure, writeReceipt, type CommitOptions } from "../cli-commit.js";
import { inputsRefusal, snapshotNote, type RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { err, ok, type CliResult } from "../cli-result.js";
import { materializeEdits, type EditPlan, type EditSource, type Loaded } from "../edit-plan.js";
import type { Diagnostic } from "../ledger.js";
import { snapshotOf } from "../ledger-document.js";
import { unifiedDiff } from "../write.js";
import { openWriteSnapshot } from "./snapshot.js";
import type { ApplyPolicy, Planner, PreviewGuard } from "./types.js";

/**
 * `input` may itself be a refusal: an argv problem the command found that
 * ranks after the guard (today's order), returned before the ledger opens.
 */
export function executeWrite<I>(context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, planner: Planner<I>, input: I | CliResult): CliResult {
  const guarded = guardRefusal(policy.guard, context, file, dryRun);
  if (guarded) return guarded;
  if (isRefusal(input)) return input;
  if (policy.planToken || policy.wrapIfPlanFailure) throw new Error("plan tokens are not implemented until Task 9");
  // `--if-unchanged` comes from context.gate, which cli.ts sets after
  // validating the token (it keeps the ledger part, and the full token is
  // checked on open); commands must not pass or rely on v["if-unchanged"].
  const snap = openWriteSnapshot(context, file, policy.sourceGate === false ? undefined : context.gate?.ledger, dryRun);
  if ("code" in snap) return snap;
  const plan = planner(snap, input as I);
  if ("done" in plan) return plan.done;
  if ("code" in plan) return plan;
  if (plan.frames) throw new Error("the frame branch is not implemented until Task 9");
  if (plan.extraTargets || plan.replan) throw new Error("extra targets and replanning are not implemented until Task 9");
  if ("none" in plan.gate) throw new Error("the ungated branch is not implemented until Task 12");
  const result = commitPlanLedgerOnly(context, file, { source: snap.source, ...plan.change }, dryRun, {
    ...plan.gate, ...(policy.apply ? { apply: policy.apply } : {}),
  });
  return plan.finish ? plan.finish(result, {}) : result;
}

/** The policy's guard, checked before the ledger is opened; the wording is the verb's own. */
function guardRefusal(guard: PreviewGuard, context: RunContext, file: string, dryRun: boolean): CliResult | undefined {
  switch (guard.kind) {
    case "none": return undefined;
    // `--if-unchanged` is present exactly when cli.ts set context.gate.
    case "preview-required": return dryRun || context.gate != null ? undefined : err(guard.message(file), 2);
    default: throw new Error(`the ${guard.kind} guard is not implemented until the first planner that needs it migrates`);
  }
}

/** Planner inputs are plain records without a `code` field, so a CliResult is told apart by shape. */
function isRefusal(input: unknown): input is CliResult {
  return typeof input === "object" && input !== null && "code" in input && "stdout" in input && "stderr" in input;
}

/** The no-frame branch for a plan over an opened source, with that source's baseline warnings. */
function commitPlanLedgerOnly(context: RunContext, file: string, plan: EditPlan, dryRun: boolean, options: CommitOptions): CliResult {
  const { loaded, errors } = plan.source;
  return commitLedgerOnly(context, file, loaded, errors, materializeEdits(plan), dryRun, {
    ...options, baselineWarnings: editBaseline(plan.source),
  });
}

/**
 * The no-frame commit branch: gate the candidate, then preview, report an
 * unchanged ledger, or replace it atomically under the lock (E130 on a race).
 */
export function commitLedgerOnly(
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
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "﻿" : "");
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

// ---- transitional entry points (removed when the last caller migrates, Task 13) ----
// They moved here from cli-commit.ts so the one no-frame implementation has
// no copy and cli-commit.ts does not import the executor back (the emitted
// graph must stay acyclic: tests/runtime-dependencies.test.ts).

/** The old `commit`: the no-frame branch itself. */
export const commit = commitLedgerOnly;

/** `commit` with the caller's already-computed baseline warnings. */
export function commitWithBaseline(context: RunContext, file: string, loaded: Loaded, errors: Diagnostic[], baseline: NonNullable<CommitOptions["baselineWarnings"]>, candidate: string[], dryRun: boolean, options: CommitOptions = {}): CliResult {
  return commitLedgerOnly(context, file, loaded, errors, candidate, dryRun, { ...options, baselineWarnings: baseline });
}

/** `commit` for a command that already holds its opened source: reuse its baseline warnings. */
export function commitFrom(context: RunContext, file: string, opened: EditSource, candidate: string[], dryRun: boolean, options: CommitOptions = {}): CliResult {
  return commitLedgerOnly(context, file, opened.loaded, opened.errors, candidate, dryRun, { ...options, baselineWarnings: editBaseline(opened) });
}

export function commitEditPlan(context: RunContext, file: string, plan: EditPlan, dryRun: boolean, options: CommitOptions = {}): CliResult {
  return commitPlanLedgerOnly(context, file, plan, dryRun, options);
}

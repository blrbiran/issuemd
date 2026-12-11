/**
 * The write executor (round 73, spec §6.2 and §13 I8): every write verb is
 * "planner (reads only through a WriteSnapshot) → WritePlan → executeWrite".
 *
 * Order: the policy's guard (before the ledger is opened) → an input that is
 * already a refusal (or a thunk that builds the input, run now and before
 * every replanned attempt) →
 * openWriteSnapshot (with the `--if-unchanged` source
 * gate unless `sourceGate: false`; with the manifest when `open` says so) →
 * the planner → its early result as is, or its refusal → the plan token
 * (the planner's own, or computed over the final candidate; an apply with
 * another token is refused, and a given token with nothing to compare is a
 * thrown misconfiguration) → the plan's `afterToken` refusal (through
 * `finish`) → an
 * unchanged plan's no-op, or an ungated
 * preview → the commit branch → `finish` → `meta.plan` on a preview that
 * printed a planner-made token. A token that `gatesApply` is printed, named
 * by the snapshot line and put on every successful result before `finish`.
 * With `wrapIfPlanFailure`, every result from the planner on (its `done`
 * result excepted) goes through that wrapper. A plan with `replan` whose
 * commit meets a ledger race before publishing is planned again from a fresh
 * snapshot, up to its attempts (compact v3; the old `runCompactAttempts`).
 *
 * Two commit branches stay distinct (I8): the no-frame branch (the old
 * `commit` body, moved verbatim: `lockedWrite` and its wording), and the
 * frame branch (the old `commitWithArchive` body, moved verbatim: the
 * platform refusal before the gate, `beforeLock`/`beforePublish` on a
 * preview too, the SHA-based `lockedLedgerChange`, its own stderr order and
 * crash wording). Two more carry a verb's extra target (spec §13 B3/I10):
 * the before-ledger target branch (`expunge --to`, the old cmdExpunge engine:
 * the target published under the lock before the ledger, its crash wording)
 * and the ungated branch (`gate.none`, the old cmdAdopt engine: no gate,
 * the report on stdout, its file written after the ledger and on a preview).
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  archivePointersAfterPublishing, gateCandidate, hardLinkNote, lockedLedgerChange, lockedWrite, lockLost,
  publicationRefusal, publishRefusal, readOnlyRefusal, withLedgerLock, writeFailure, writeReceipt, renderArchiveReceipt, durabilityNote, syncDirectoryAfterWrite,
  type CommitOptions, type CommitWithArchiveOptions, type LockedRefusal,
} from "../cli-commit.js";
import { captureReadSet, inputsRefusal, READ_SET_PREFIX, readSetRefusal, snapshotNote, type RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { err, ok, type CliResult } from "../cli-result.js";
import { materializeEdits, type Loaded } from "../edit-plan.js";
import { parseLedger, type Diagnostic } from "../ledger.js";
import { snapshotOf } from "../ledger-document.js";
import { unifiedDiff } from "../write.js";
import { joinDocument, testStage, writeAtomically } from "../io.js";
import { archiveIndexEnabled } from "../archive-index-config.js";
import {
  archiveFrameHeading, archiveTailDiff, archiveWritesSupported, faultPoint, planArchiveAppend, prepareArchiveForPublish, publishFrames,
  type FrameInput, type PreparedArchive, type PreparedPublication, type PublishedArchive, type PublishedFrame, type SiblingScan,
} from "../archive-file.js";
import { parsePlanToken } from "../body-manifest.js";
import { noChanges } from "./noop.js";
import { openWriteSnapshot, type OpenHow, type WriteSnapshot } from "./snapshot.js";
import type { ApplyPolicy, ArchivePreview, CellReceiptFacts, ExpungeToTarget, FileTarget, InputThunk, NoGate, Planner, PlannerInput, PreviewGuard, WritePlan } from "./types.js";

/** No guard: the verb applies directly, or through `--if-unchanged`. */
export const UNGUARDED: ApplyPolicy = { guard: { kind: "none" } };
/** The apply needs a reviewed preview (`--dry-run`, then `--if-unchanged`); `message` is the verb's refusal (write/text.ts `needsPreview`). */
export const previewRequired = (message: string, requiresFullToken?: string): ApplyPolicy => ({ guard: { kind: "preview-required", message: () => message, requiresFullToken } });
/** Exactly one of `--dry-run` and `--if-plan TOKEN` (the plan-token verbs). */
export const dryRunOrIfPlan = (verb: string): PreviewGuard => ({ kind: "dry-run-xor-if-plan", message: `${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n` });

/**
 * `input` may itself be a refusal: an argv problem the command found that
 * ranks after the guard (today's order), returned before the ledger opens.
 * The type keeps the two apart: a planner input never has a `code` field.
 */
export function executeWrite<I extends PlannerInput>(
  context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, planner: Planner<I>,
  input: NoInfer<I> | CliResult | InputThunk<NoInfer<I>>,
): CliResult {
  const guarded = guardRefusal(policy, context, file, dryRun);
  if (guarded) return guarded;
  if (policy.readSet) context.readSet = policy.readSet;
  // `--if-unchanged` comes from context.gate, which cli.ts sets after
  // validating the token (it keeps the ledger part, and the full token is
  // checked on open); commands must not pass or rely on v["if-unchanged"].
  const given = policy.planToken?.given != null ? parsePlanToken(policy.planToken.given) : undefined;
  const how: OpenHow = {
    ...(policy.sourceGate === false ? {} : { ifUnchanged: context.gate?.ledger }),
    ...(policy.open ? { manifest: { path: policy.open.manifest, verb: policy.open.verb, kind: policy.open.kind } } : {}),
    ...(given?.version === 2 ? { givenDate: given.date } : {}),
    ...(policy.loadOnly ? { loadOnly: true as const } : {}),
    ...(policy.peek ? { peek: policy.peek } : {}),
  };
  // A plan with `replan` that meets a ledger race before publishing is
  // planned again from a fresh snapshot (spec §6.2 step 7): at most
  // `attempts` runs in all, the last race's refusal returned as it is.
  for (let attempt = 1; ; attempt++) {
    // A thunk builds the input after the guard, and again for every attempt
    // (InputThunk), as compact's old attempt loop did.
    const value = "thunk" in input ? (input as InputThunk<I>).thunk() : input;
    if (isRefusal(value)) return value;
    // Capture the read set BEFORE the ledger opens: `loadWritable` compares
    // the token's inputs segment during the open, so a witness recorded after
    // it would make a correct S-I read as changed. A replan re-captures; the
    // real inputs captured by the command layer are kept.
    for (let at = context.reads.length - 1; at >= 0; at--) if (context.reads[at]!.flag.startsWith(READ_SET_PREFIX)) context.reads.splice(at, 1);
    captureReadSet(context);
    const { result, replan } = writeOnce(context, file, dryRun, policy, planner, value, how);
    if (!result.prePublishLedgerRace || !replan || attempt >= replan.attempts) return result;
  }
}

/** One open → plan → commit run of executeWrite, with the plan's `replan` for the caller's loop. */
function writeOnce<I extends PlannerInput>(
  context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, planner: Planner<I>, input: I, how: OpenHow,
): { result: CliResult; replan?: WritePlan["replan"] } {
  const snap = openWriteSnapshot(context, file, dryRun, how);
  if ("code" in snap) return { result: snap };
  const plan = planner(snap, input);
  if ("done" in plan) return { result: plan.done };
  const wrap = (result: CliResult) => wrapIfPlanFailure(context, policy, result);
  if ("code" in plan) return { result: wrap(plan) };
  // A read the plan declared must not have moved between capture and planning:
  // otherwise the token about to be printed would bind a state the planner
  // never saw.
  const readSetDrift = readSetRefusal(context);
  if (readSetDrift) return { result: wrap(readSetDrift) };
  return { result: commitPlan(context, file, dryRun, policy, snap, plan, wrap), ...(plan.replan ? { replan: plan.replan } : {}) };
}

/**
 * A policy and a plan that do not fit together: a bug in a verb's wiring,
 * never a user error. The types rule out a plan's impossible branch parts
 * (WritePlan); these remain because the token may come from the policy or
 * the plan, so the executor stops before any write with a message that says so.
 */
function misconfigured(what: string): never {
  throw new Error(`issuemd internal error: the write policy does not fit the plan: ${what}`);
}

const ungated = (plan: WritePlan): plan is Extract<WritePlan, { gate: NoGate }> => "none" in plan.gate;

/** A gate that compares only the ledger's bytes (a bare S): no identity/operation segments, not a legacy token. */
const lenientGate = (gate: RunContext["gate"]): boolean =>
  gate != null && gate.identity == null && gate.operation == null && !gate.legacy;

function renderCellReceipt({ verb, next, changes, skipped }: CellReceiptFacts): Pick<CommitOptions, "report" | "receipt"> {
  const describe = (value: string) => verb === "priority" ? value || "(none)" : value;
  const wanted = describe(next);
  return {
    ...(skipped.length ? { report: `${skipped.map((id) => `#${id} already ${wanted}`).join("; ")}\n` } : {}),
    receipt: changes.map(({ id, from }) => `#${id} ${verb} ${describe(from)} → ${wanted}`).join(", "),
  };
}

/** The token check, the no-op, the ungated preview and the commit branch for one plan. */
function commitPlan(context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, snap: WriteSnapshot, plan: WritePlan, wrap: (result: CliResult) => CliResult): CliResult {
  const finish = (result: CliResult, published: { archive?: PublishedArchive; preview?: ArchivePreview } = {}) =>
    wrap(plan.finish ? plan.finish(result, published) : result);
  // adopt (spec §13 B3/I10): no commit gate, no token, no frames; its
  // report files are written after the ledger and on a preview.
  if (ungated(plan)) {
    if (policy.planToken) misconfigured("an ungated plan takes no plan token");
    // Before reading `errors`: a loadOnly source checks the ledger only when they are read.
    const { loaded } = snap.source;
    return finish(commitUngated(context, file, loaded, materializeEdits({ source: snap.source, ...plan.change }), dryRun, plan.gate, plan.files ?? []));
  }
  const { loaded, errors } = snap.source;
  // #308: a destructive plan applied from a bare snapshot cannot prove that
  // the destructive option and its input were the reviewed ones (a bare S
  // compares the ledger's bytes only). Refuse with a re-preview hint; a plan
  // token, a direct apply with no gate, and an unchanged plan are unaffected.
  if (!dryRun && plan.requiresFullToken && !("unchanged" in plan.change) && lenientGate(context.gate)) {
    return finish(retryPreview(context, plan.requiresFullToken, "plan-changed"));
  }
  const candidate = "unchanged" in plan.change ? loaded.lines : materializeEdits({ source: snap.source, ...plan.change });
  const tokens = policy.planToken;
  if (tokens?.gatesApply && plan.ungatedPreview) misconfigured("a plan token that gates the apply cannot come with an ungated preview");
  const token = plan.token ? plan.token.value : tokens?.compute?.(snap, candidate);
  const stale = plan.token ? plan.token.stale : tokens?.stale;
  // The plan binds the exact inputs; a mismatch means something changed
  // after review: exit 4 (retryable), never a partial write.
  if (!dryRun && tokens?.given != null) {
    if (token == null) misconfigured("a given plan token needs a token to compare (WritePlan.token or planToken.compute)");
    if (token !== tokens.given) return finish(retryPreview(context, stale!, "plan-changed"));
  }
  const late = plan.afterToken?.();
  if (late) return finish(late);
  const gatesApply = tokens?.gatesApply ? token : undefined;
  if (tokens?.gatesApply && gatesApply == null) misconfigured("a plan token that gates the apply needs a token");
  const apply = gatesApply != null ? { kind: "if-plan" as const, token: gatesApply } : policy.apply;
  if ("unchanged" in plan.change) {
    const shownPlan = gatesApply ?? (dryRun ? token : undefined);
    return finish(noChanges({ ...plan.change.unchanged, ...(shownPlan != null ? { plan: shownPlan } : {}) }, context, loaded, apply));
  }
  if (dryRun && plan.ungatedPreview) {
    if (token == null) misconfigured("an ungated preview needs a plan token");
    return finish(ungatedPreview(file, loaded, candidate, token, plan.ungatedPreview));
  }
  const gate = plan.receiptFacts ? { ...plan.gate, ...renderCellReceipt(plan.receiptFacts) } : plan.gate;
  const report = gatesApply != null && dryRun ? { report: `${gate.report ?? ""}plan: ${gatesApply}\n` } : {};
  const options = { ...gate, ...report, baselineWarnings: { parsed: snap.source.ledger, warnings: snap.source.warnings }, ...(apply ? { apply } : {}) };
  // A token that gates the apply rides on every successful result, before
  // `finish` adds its `extra`.
  const planned = (result: CliResult): CliResult => gatesApply != null && result.code === 0 && result.meta
    ? { ...result, meta: { ...result.meta, plan: gatesApply } }
    : result;
  // A planner-made token is printed in the planner's report, so a successful
  // gated preview carries it; `meta.plan` goes last, after `finish` (spec §6.5).
  const shown = (result: CliResult): CliResult => dryRun && plan.token && result.code === 0 && result.meta
    ? { ...result, meta: { ...result.meta, plan: plan.token.value } }
    : result;
  if (plan.frames) {
    const { result, archive, preview } = commitWithFrames(context, file, loaded, errors, candidate, dryRun, plan.frames, options);
    const withPlan = planned(result);
    const completed = plan.archiveReceipt ? renderArchiveReceipt(withPlan, plan.archiveReceipt, archive, preview) : withPlan;
    return shown(finish(completed, { ...(archive ? { archive } : {}), ...(preview ? { preview } : {}) }));
  }
  if (plan.target) {
    const publish = policy.peek?.expungeTarget?.publish;
    if (!publish) misconfigured("a before-ledger target needs the publisher the command lent (ApplyPolicy.peek.expungeTarget)");
    return shown(finish(planned(commitWithTarget(context, file, loaded, errors, candidate, dryRun, plan.target, publish, options))));
  }
  return shown(finish(planned(commitLedgerOnly(context, file, loaded, errors, candidate, dryRun, options))));
}

/**
 * `close --if-plan` (spec §13 I8): an apply whose plan no longer fits is
 * retryable, so its 2/3 refusals become exit 4, led by the policy's line
 * unless the message already says the plan no longer matches.
 */
function wrapIfPlanFailure(context: RunContext, { planToken, wrapIfPlanFailure: wrapping }: ApplyPolicy, result: CliResult): CliResult {
  if (!wrapping || planToken?.given == null || result.code === 0 || result.code === 1) return result;
  const message = result.stderr.startsWith(wrapping.lead) || wrapping.already.test(result.stderr) ? result.stderr : wrapping.lead + result.stderr;
  const detail = result.meta?.retry;
  return retryPreview(context, message, detail?.reason ?? "plan-changed", detail);
}

/** The policy's guard, checked before the ledger is opened; the wording is the verb's own. */
function guardRefusal({ guard, planToken }: ApplyPolicy, context: RunContext, file: string, dryRun: boolean): CliResult | undefined {
  const wholeTokenRefusal = (message: string | undefined) => {
    if (message === undefined || dryRun) return undefined;
    const gate = context.gate;
    // Preserve the old-build E132 path, which returns before identity lookup.
    if (gate?.legacy) return inputsRefusal(context, file, file);
    if (gate?.identity != null && gate.inputs != null && gate.operation != null) return undefined;
    return retryPreview(context, message, "plan-changed");
  };
  switch (guard.kind) {
    case "none": return undefined;
    case "preview-required": return !dryRun && context.gate == null ? err(guard.message(file), 2) : wholeTokenRefusal(guard.requiresFullToken);
    case "dry-run-xor-if-plan": return dryRun === (planToken?.given != null) ? err(guard.message, 2) : undefined;
    case "confirm":
      if (dryRun === guard.confirm) return err(guard.choose, 2);
      if (guard.confirm && context.gate == null) return err(guard.needsToken, 2);
      return !guard.confirm && context.gate != null ? err(guard.tokenWithoutConfirm, 2) : wholeTokenRefusal(guard.requiresFullToken);
  }
}

/** The preview of a plan that never reached the gate: the plain diff, its report, the plan token and the snapshot. */
function ungatedPreview(file: string, loaded: Loaded, candidate: readonly string[], token: string, { report, warnings }: NonNullable<WritePlan["ungatedPreview"]>): CliResult {
  const diff = ledgerDiff(file, loaded, candidate);
  return {
    code: 0,
    stdout: diff || "(no changes)\n",
    stderr: `${report}\nplan: ${token}\nsnapshot: ${loaded.snapshot}\n`,
    meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", plan: token, report, warnings },
  };
}

/** Planner inputs are plain records without a `code` field, so a CliResult is told apart by shape. */
function isRefusal(input: unknown): input is CliResult {
  return typeof input === "object" && input !== null && "code" in input && "stdout" in input && "stderr" in input;
}

/** The plain diff of a candidate against the opened ledger, in the ledger's own line endings and BOM. */
function ledgerDiff(file: string, loaded: Loaded, lines: readonly string[]): string {
  return unifiedDiff(loaded.lines, [...lines], file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
}

type ResultMeta = { receipt: string | undefined; report: string | undefined; warnings: Diagnostic[]; extra?: Record<string, unknown> };
/** A successful preview (its receipt marked as one, #253); every branch prints its own stdout, diff and stderr parts, in its own order. */
function previewed(loaded: Loaded, stdout: string, diff: string, stderr: string, { receipt, report, warnings, extra }: ResultMeta): CliResult {
  return { code: 0, stdout, stderr, meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: receipt ? `preview: ${receipt}` : receipt, report, warnings, ...(extra ? { extra } : {}) } };
}
/** A successful apply that wrote `content`. */
function applied(loaded: Loaded, content: string, stderr: string, { receipt, report, warnings, extra }: ResultMeta, stdout = ""): CliResult {
  return { code: 0, stdout, stderr, meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report, warnings, ...(extra ? { extra } : {}) } };
}

/** An apply that found the ledger already as asked: "(no changes)" on stdout, so a retrying caller can tell it from a write. */
function appliedNoChanges(loaded: Loaded, receipt: string | undefined, report: string | undefined): CliResult {
  return { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, receipt, report, warnings: [] } };
}

/**
 * The no-frame ledger write (the no-frame and ungated branches): the
 * read-only check, then the atomic replace under the lock (E130 on a race).
 * Returns the notes to print after the receipt, or the refusal.
 */
function writeLedger(context: RunContext, file: string, loaded: Loaded, content: string): string | CliResult {
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  try {
    const written = lockedWrite(context, loaded.path, content, loaded.doc.stat, () => readSetRefusal(context));
    if ("locked" in written) return written.locked;
    if (!written.result.ok) {
      return retryPreview(context, `issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    }
    return written.durabilityNote + written.releaseWarning;
  } catch (error) {
    return writeFailure(file, error);
  }
}

/** What a locked publication returned, or its refusal (the lock's release warning appended); the target and frame branches. */
function lockedValue<T extends object>(locked: { locked: CliResult } | { value: T | LockedRefusal; releaseWarning: string }): { value: T; releaseWarning: string } | CliResult {
  if ("locked" in locked) return locked.locked;
  const value = locked.value;
  if (!("refusal" in value)) return { value, releaseWarning: locked.releaseWarning };
  const refusal = value.refusal();
  return { ...refusal, stderr: refusal.stderr + locked.releaseWarning };
}

/**
 * The no-frame commit branch: gate the candidate, then preview, report an
 * unchanged ledger, or replace it atomically under the lock (E130 on a race).
 */
function commitLedgerOnly(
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
  const meta = { receipt, report, warnings: [...introducedWarnings, ...writeWarnings], extra: options.extra };
  if (dryRun) {
    const diff = ledgerDiff(file, loaded, newLines);
    return previewed(loaded, diff || "(no changes)\n", diff || "(no changes)", (report ?? "") + snapshotNote(context, loaded, options.apply), meta);
  }
  // A verb that asked for the state the ledger is already in changed nothing;
  // say that on stdout (the same words `--dry-run` uses) instead of exiting 0
  // with empty output, which a retrying caller could not tell from a write
  // (dogfood #66).
  if (unchanged) {
    return appliedNoChanges(loaded, receipt, report);
  }
  const written = writeLedger(context, file, loaded, content);
  if (typeof written !== "string") return written;
  const releaseWarning = written;
  // The caller learns what landed and which bytes to feed the next
  // --if-unchanged, without a second `show` (dogfood #122).
  const receiptLine = receipt ? writeReceipt(file, receipt, content) : "";
  return applied(loaded, content, (report ?? "") + receiptLine + hardLinkNote(file, loaded) + releaseWarning, meta);
}

/**
 * The before-ledger target branch (moved verbatim from commands/maintenance.ts
 * `cmdExpunge`, round 73): the ledger passes the gate; then, under one lock,
 * its bytes are proved unchanged, the target is published (a crash leaves
 * rows a rerun finds and does not append again), and only then the ledger is
 * replaced. A preview shows the target's diff after the ledger's.
 */
function commitWithTarget(
  context: RunContext, file: string, loaded: Loaded, before: Diagnostic[], candidate: string[], dryRun: boolean,
  target: ExpungeToTarget, publish: NonNullable<NonNullable<ApplyPolicy["peek"]>["expungeTarget"]>["publish"], options: CommitOptions,
): CliResult {
  const gated = gateCandidate(file, loaded, before, candidate, options);
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const { receipt } = options;
  const meta = { receipt, report: gated.report, warnings: introducedWarnings, extra: options.extra };
  if (dryRun) {
    const diff = ledgerDiff(file, loaded, newLines) + target.previewDiff;
    return previewed(loaded, diff, diff, (gated.report ?? "") + snapshotNote(context, loaded, options.apply), meta);
  }
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  const source = joinDocument(loaded.lines, loaded.doc);
  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  let landed = false;
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { targetNote: string; ledgerNote: string }>>;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage(target.stage);
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha);
      if (changed) return changed;
      // Same read-set re-check as the frames branch, before the target publishes.
      const drift = readSetRefusal(context);
      if (drift) return { refusal: () => drift };
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = publish(target.prepared, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => publicationRefusal(file, loaded.snapshot, published.code, { stderr: target.refused(published.refusal) }) };
      landed = true;
      const targetNote = published.durable ? "" : target.notDurable(published.code ?? "unknown");
      testStage("ledger-write");
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${target.kept}`) };
      if (!written.ok) return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; the ledger was not changed; ${target.kept}. Re-read and retry\n`, "ledger-changed") };
      return { targetNote, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return target.crashed(`${code ? `${code}: ` : ""}${message}`);
    }
    return writeFailure(file, error);
  }
  const unlocked = lockedValue(locked);
  if ("code" in unlocked) return unlocked;
  const { value, releaseWarning } = unlocked;
  const created = target.prepared.current ? "" : target.created;
  return applied(loaded, content,
    (gated.report ?? "") + (receipt ? writeReceipt(file, receipt, content) : "") + created + value.targetNote + value.ledgerNote + hardLinkNote(file, loaded) + releaseWarning, meta);
}

/**
 * The ungated branch (moved verbatim from commands/adopt.ts `cmdAdopt`,
 * round 73): the planner's own refusal, then a preview that writes its
 * preview-too files and prints the report on stdout after the diff, or an
 * apply that writes the ledger unless it is unchanged (then without the input
 * and read-only checks) and its files after it, so a failed write never
 * leaves a report describing a write that did not happen.
 */
function commitUngated(context: RunContext, file: string, loaded: Loaded, candidate: string[], dryRun: boolean, gate: NoGate, files: FileTarget[]): CliResult {
  const refused = gate.refuse(candidate);
  if (refused) return refused;
  const { report, receipt } = gate;
  const writeFiles = (phases: readonly FileTarget["phase"][]): CliResult | undefined => {
    for (const target of files) {
      if (!phases.includes(target.phase)) continue;
      try {
        writeFileSync(target.path, target.content, { flag: "wx" });
      } catch (error) {
        return target.failure(error);
      }
    }
    return undefined;
  };
  if (dryRun) {
    const failed = writeFiles(["preview-too"]);
    if (failed) return failed;
    const diff = ledgerDiff(file, loaded, candidate);
    return previewed(loaded, (diff || "(no changes)\n") + "\n" + report, diff || "(no changes)", snapshotNote(context, loaded), { receipt, report, warnings: [] });
  }
  const content = joinDocument(candidate, loaded.doc);
  const unchanged = candidate.length === loaded.lines.length && candidate.every((line, index) => line === loaded.lines[index]);
  let releaseWarning = "";
  if (!unchanged) {
    const changedInputs = inputsRefusal(context, file, loaded.path);
    if (changedInputs) return changedInputs;
    const written = writeLedger(context, file, loaded, content);
    if (typeof written !== "string") return written;
    releaseWarning = written;
  }
  const receiptLine = unchanged ? "" : writeReceipt(file, receipt, content) + hardLinkNote(file, loaded) + releaseWarning;
  const failed = writeFiles(["after-ledger", "preview-too"]);
  if (failed) return { ...failed, stderr: receiptLine + failed.stderr };
  // Same words as every other no-op write, and as the preview: a retrying
  // caller can tell "already done" from "just done".
  return applied(loaded, content, receiptLine, { receipt, report, warnings: [] }, (unchanged ? "(no changes)\n\n" : "") + report);
}

function gateArchiveCandidate(file: string, loaded: Pick<Loaded, "doc" | "lines" | "normalized">, before: Diagnostic[], candidate: string[], frames: FrameInput[], options: CommitOptions = {}) {
  return gateCandidate(file, loaded, before, candidate, {
    ...options,
    archivedMarkers: { ...options.archivedMarkers, intoFrames: [...(options.archivedMarkers?.intoFrames ?? []), ...frames.map((frame) => frame.payload)] },
  });
}

function prepareArchiveForFrames(path: string, ledger: ReturnType<typeof parseLedger>, frames: FrameInput[], siblings?: SiblingScan, selected?: PreparedArchive) {
  return prepareArchiveForPublish(path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings, selected });
}

/**
 * The frame commit branch (moved verbatim from cli-commit.ts
 * `commitWithArchive`, round 73): a write that also publishes frames to the
 * archive file (round 36 spec §4). The ledger passes the same gate; then,
 * under one lock: re-read the ledger bytes (B4), publish and verify the
 * frames, and only then replace the ledger. A crash anywhere leaves either
 * nothing, or frames the next run of the same command finds and reuses.
 */
function commitWithFrames(
  context: RunContext,
  file: string,
  loaded: Loaded,
  before: Diagnostic[],
  candidate: string[],
  dryRun: boolean,
  frames: FrameInput[],
  options: CommitWithArchiveOptions = {},
): { result: CliResult; archive?: PublishedArchive; preview?: ArchivePreview } {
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
  // No `extra` on this branch's results.
  const meta = { receipt, report, warnings: [...introducedWarnings, ...writeWarnings] };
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
    const diff = ledgerDiff(file, loaded, newLines);
    const tail = options.archiveSummary ? archiveFrameSummary(prepared, frames, append.described) : archiveTailDiff(prepared, append);
    const shown = (diff + tail) || "(no changes)\n";
    return {
      result: previewed(loaded, shown, shown, (report ?? "") + notes + archiveSnapshot + snapshotNote(context, loaded, options.apply), meta),
      preview: { name: prepared.name, created: !prepared.current, frames: append.described },
    };
  }
  if (unchangedLedger && append.text === "") {
    return { result: appliedNoChanges(loaded, receipt, report) };
  }
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return { result: readOnly };

  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  // The ledger's own marker is authoritative, wherever it sits in the file.
  const indexWrite = archiveIndexEnabled(loaded.lines);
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
      // A file the plan declared it reads (the archive, a manifest) must still
      // be the one planning saw, before anything is published (#326).
      const drift = readSetRefusal(context);
      if (drift) return { refusal: () => drift };
      // Equal bytes: `loaded.lines` is exactly the ledger under the lock.
      const refusal = options.beforePublish?.(loaded.lines, newLines);
      if (refusal) return { refusal: () => publishRefusal(file, loaded.snapshot, refusal) };
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = publishFrames(prepared, frames, ownsLock, indexWrite);
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => refuse(published.refusal, published.code) };
      landed = published;
      if (unchangedLedger) return { archive: published, ledgerNote: "" };
      testStage("ledger-write");
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        if ("lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${frameState}`) };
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
  const unlocked = lockedValue(locked);
  if ("code" in unlocked) return { result: unlocked };
  const { value, releaseWarning } = unlocked;
  const archive = value.archive;
  const archiveNote = archive.durable ? "" : `note: written; durability not confirmed (directory fsync: ${archive.code ?? "unknown"})\n`;
  const finalContent = unchangedLedger ? source : content;
  const receiptLine = receipt && !unchangedLedger ? writeReceipt(file, receipt, finalContent) : "";
  return { result: applied(loaded, finalContent, (report ?? "") + notes + receiptLine + archiveNote + value.ledgerNote + hardLinkNote(file, loaded) + releaseWarning, meta), archive };
}

/** §5.5: the archive part of a preview — each new frame's heading and size, no payload. */
function archiveFrameSummary(prepared: PreparedPublication, frames: FrameInput[], planned: PublishedFrame[]): string {
  const shownFrames = planned.flatMap((shown, at) => shown.appended ? [{ frame: frames[at]!, shown }] : []);
  if (shownFrames.length === 0) return "";
  const lines = [`archive ${prepared.name}${prepared.current ? "" : " (new file)"}: append ${shownFrames.length} frame(s); review the source text and frame hashes`];
  for (const { frame, shown } of shownFrames) {
    lines.push(`  ${archiveFrameHeading(frame.kind, frame.key, frame)} — ${shown.lines} lines, ${shown.bytes.toLocaleString("en-US")} bytes, sha256 ${shown.sha256.slice(0, 16)}`);
  }
  return lines.join("\n") + "\n";
}

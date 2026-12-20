/**
 * Shared write orchestration. Planners read through a WriteSnapshot and return
 * a WritePlan. The executor checks the source and preview, then commits through
 * the branch for a ledger-only write, archive frames, or a separate target.
 * Adopt's ungated branch also handles report files. Each branch preserves its
 * publication order and receipts. Only policies that declare a bounded replan
 * may restart after a race before publication.
 */
import { appendixWriteGuard, unprovenMarkers } from "./marker-provenance.js";
import { writeFileSync } from "node:fs";
import {
  gateCandidate, hardLinkNote, lockedLedgerChange, lockedWrite, lockLost,
  publicationRefusal, publishRefusal, readOnlyRefusal, withLedgerLock, writeFailure, writeReceipt, renderArchiveReceipt, durabilityNote, syncDirectoryAfterWrite,
  type CommitOptions, type CommitWithArchiveOptions, type LockedRefusal,
} from "../cli-commit.js";
import { guardRefusal, lenientGate, plannedReviewRefusal, planRefusingAppendix, stalePlanning, wrapIfPlanFailure } from "./policy.js";
import { captureReadSet, inputsRefusal, READ_SET_PREFIX, readSetRefusal, snapshotNote, type RunContext } from "../cli-preview.js";
import { isLocalReview, retryPreview } from "../cli-token.js";
import { proveReviewedInsertion, reviewDatedClose, reviewLedgerEffect, reviewedEffectChanged, reviewedRoundExtra } from "./reviewed-ledger.js";
import { gateArchiveCandidate, prepareArchiveForFrames } from "./archive-plan.js";
import type { TailAppendScope } from "./local-append-effect.js";
import { err, ok, type CliResult } from "../cli-result.js";
import { materializeEdits, terminate, type EditSource, type Loaded } from "../edit-plan.js";
import { parseLedger, type Diagnostic } from "../ledger.js";
import { previewEvidencePointers } from "../evidence-workflow.js";
import { snapshotOf } from "../ledger-document.js";
import { unifiedDiff } from "../write.js";
import { joinDocument, testStage, writeAtomically } from "../io.js";
import { archiveIndexEnabled } from "../archive-index-config.js";
import {
  archiveFrameHeading, archiveTailDiff, archiveWritesSupported, faultPoint, planArchiveAppend, publishFrames,
  type FrameInput, type PreparedPublication, type ArchiveRefusal, type PublishedArchive, type PublishedFrame,
} from "../archive-file.js";
import { parsePlanToken } from "../body-manifest.js";
import { targetPublicationGuards } from "./target-dependency.js";
import { archivePublicationGuard } from "./archive-publication-guard.js";
import { guardedRetirementOptions, replaceAfterArchiveFrames, ungatedRetirementOptions } from "./retirement-dependency.js";
import { noChanges } from "./noop.js";
import { openWriteSnapshot, type OpenHow, type WriteSnapshot } from "./snapshot.js";
import type { ApplyPolicy, ArchivePreview, CellReceiptFacts, ExpungeToTarget, FileTarget, InputThunk, NoGate, Planner, PlannerInput, PreviewGuard, WritePlan } from "./types.js";
import { LEDGER } from "../cli-text.js";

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
  const reviewed = context.gate?.reviewedEffect;
  if (reviewed && !policy.reviewedLedger && !(policy.reviewedDate && reviewed.version === "r1")) return reviewedEffectChanged(context);
  if (policy.readSet) context.readSet = policy.readSet;
  // `--if-unchanged` comes from context.gate, which cli.ts sets after
  // validating the token (it keeps the ledger part, and the full token is
  // checked on open); commands must not pass or rely on v["if-unchanged"].
  const given = policy.planToken?.given != null ? parsePlanToken(policy.planToken.given) : undefined;
  const how: OpenHow = {
    ...(policy.sourceGate === false ? {} : { ifUnchanged: context.gate?.ledger }),
    ...(policy.open ? { manifest: { path: policy.open.manifest, verb: policy.open.verb, kind: policy.open.kind } } : {}),
    ...(reviewed ? { givenDate: reviewed.date } : given?.version === 2 ? { givenDate: given.date } : {}),
    reviewedLedger: policy.reviewedLedger,
    ...(policy.loadOnly ? { loadOnly: true as const } : {}),
    ...(policy.peek ? { peek: policy.peek } : {}),
    ...(policy.plannedArchiveRead ? { deferDigest: true as const } : {}),
  };
  // A plan with `replan` that meets a ledger race before publishing is
  // planned again from a fresh snapshot (spec §6.2 step 7): at most
  // `attempts` runs in all, the last race's refusal returned as it is.
  for (let attempt = 1; ; attempt++) {
    // A thunk builds the input after the guard, and again for every attempt
    // (InputThunk), as compact's old attempt loop did.
    const value = "thunk" in input ? (input as InputThunk<I>).thunk() : input;
    if (isRefusal(value)) return value;
    // The default load validates the token's input digest as it opens the ledger.
    // An archive planner supplies its own witness after opening the source.
    for (let at = context.reads.length - 1; at >= 0; at--) if (context.reads[at]!.flag.startsWith(READ_SET_PREFIX)) context.reads.splice(at, 1);
    if (!policy.plannedArchiveRead) captureReadSet(context);
    const { result, replan } = writeOnce(context, file, dryRun, policy, planner, value, how);
    const limit = isLocalReview(context.gate) ? 3 : replan?.attempts;
    if (!result.prePublishLedgerRace || limit === undefined || attempt >= limit) return result;
  }
}

/** One open → plan → commit run of executeWrite, with the plan's `replan` for the caller's loop. */
function writeOnce<I extends PlannerInput>(
  context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, planner: Planner<I>, input: I, how: OpenHow,
): { result: CliResult; replan?: WritePlan["replan"] } {
  const local = isLocalReview(context.gate);
  const snap = openWriteSnapshot(context, file, dryRun, how);
  if ("code" in snap) return { result: local && snap.code === 3 ? reviewedEffectChanged(context) : stalePlanning(context, policy, snap) };
  const plan = planRefusingAppendix(context.argv[0]!, () => planner(snap, input));
  if ("done" in plan) return { result: context.gate?.reviewedEffect && plan.done.code === 0 ? reviewedEffectChanged(context) : plan.done };
  const wrap = (result: CliResult) => wrapIfPlanFailure(context, policy, result);
  if ("code" in plan) return { result: local && plan.code !== 4 ? reviewedEffectChanged(context) : stalePlanning(context, policy, wrap(plan)) };
  // LEDGER is rendered on the way out of run(), never on the way to disk:
  // persisted text stays path-free (cli-text.ts). A leak is a wiring bug.
  if (persistsLedgerPlaceholder(plan)) misconfigured("a message placeholder (LEDGER) would be written to a file");
  // Check the declared destructive effect and the read set before publishing.
  const refusal = plannedReviewRefusal(plan, context, file, dryRun) ?? readSetRefusal(context, dryRun && !policy.plannedArchiveRead);
  if (refusal) return { result: wrap(refusal) };
  if (policy.reviewedDate) {
    const gate = context.gate;
    const dated = !ungated(plan) && plan.gate.datedClose;
    if (gate?.reviewedEffect ? !dated : !dryRun && gate?.identity != null && dated) return { result: reviewedEffectChanged(context) };
  }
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

function persistsLedgerPlaceholder(plan: WritePlan): boolean {
  const has = (text: string) => text.includes(LEDGER);
  const { change } = plan;
  if ("edits" in change ? change.edits.some(({ text }) => has(text)) : "candidate" in change && change.candidate.some(has)) return true;
  if (plan.frames?.some(({ payload, label, title }) => payload.some(has) || has(label ?? "") || has(title ?? ""))) return true;
  return plan.files?.some(({ content }) => has(content)) ?? false;
}

const ungated = (plan: WritePlan): plan is Extract<WritePlan, { gate: NoGate }> => "none" in plan.gate;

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
  if (policy.reviewedLedger && (ungated(plan) || plan.frames || plan.target || plan.files || plan.ungatedPreview || policy.planToken || policy.sourceGate === false)) {
    misconfigured("a reviewed ledger effect requires a gated ledger-only plan");
  }
  if (ungated(plan)) {
    if (policy.planToken) misconfigured("an ungated plan takes no plan token");
    return finish(commitUngated(context, file, snap.source, materializeEdits({ source: snap.source, ...plan.change }), dryRun, plan.gate, plan.files ?? []));
  }
  const { loaded, errors } = snap.source;
  // #308: a destructive plan applied from a bare snapshot cannot prove that
  // the destructive option and its input were the reviewed ones (a bare S
  // compares the ledger's bytes only). Refuse with a re-preview hint; a plan
  // token, a direct apply with no gate, and an unchanged plan are unaffected.
  const candidate = "unchanged" in plan.change ? loaded.lines : materializeEdits({ source: snap.source, ...plan.change });
  if (!dryRun && plan.requiresFullToken && !("unchanged" in plan.change) && !policy.planToken?.given && lenientGate(context.gate)) {
    const next = terminate(candidate, loaded.doc, loaded.lines, plan.gate.preserveTrailingBlanks);
    if (next.length !== loaded.lines.length || next.some((line, at) => line !== loaded.lines[at]) || plan.frames?.length) {
      return finish(retryPreview(context, plan.requiresFullToken, "plan-changed"));
    }
  }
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
    if (context.gate?.reviewedEffect) return finish(reviewedEffectChanged(context));
    const shownPlan = gatesApply ?? (dryRun ? token : undefined);
    return finish(noChanges({ ...plan.change.unchanged, ...(shownPlan != null ? { plan: shownPlan } : {}) }, context, loaded, apply));
  }
  if (dryRun && plan.ungatedPreview) {
    if (token == null) misconfigured("an ungated preview needs a plan token");
    return finish(ungatedPreview(file, loaded, candidate, token, plan.ungatedPreview));
  }
  const forged = unprovenMarkers(snap, candidate, plan.frames) ?? appendixWriteGuard(context.argv[0]!, snap, candidate);
  if (forged) return finish(forged);
  const gate = plan.receiptFacts ? { ...plan.gate, ...renderCellReceipt(plan.receiptFacts), ...(plan.receiptFacts.verb === "priority" ? { neutralSectionClaims: true as const } : {}) } : plan.gate;
  const report = gatesApply != null && dryRun ? { report: `${gate.report ?? ""}plan: ${gatesApply}\n` } : {};
  const options = guardedRetirementOptions(context, snap.source, { ...gate, ...report, baselineWarnings: { parsed: snap.source.ledger, warnings: snap.source.warnings }, ...(apply ? { apply } : {}),
    ...(policy.reviewedLedger ? { beforeReplace: snap.reviewedReadGuard() } : {}) }, plan.frames);
  if ("code" in options) return finish(options);
  const planned = (result: CliResult): CliResult => gatesApply != null && result.code === 0 && result.meta
    ? { ...result, meta: { ...result.meta, plan: gatesApply } }
    : result;
  // A planner-made token is printed in the planner's report, so a successful
  // gated preview carries it; `meta.plan` goes last, after `finish` (spec §6.5).
  const shown = (result: CliResult): CliResult => dryRun && plan.token && result.code === 0 && result.meta &&
    !(plan.gate.datedClose && plan.frames && context.preview?.kind === "if-unchanged")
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
  const dates = policy.reviewedLedger && (dryRun || context.gate) ? snap.dates() : undefined;
  return shown(finish(planned(commitLedgerOnly(context, file, snap.source, candidate, dryRun, options, dates?.given ?? dates?.today, plan.localAppend))));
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
function ledgerDiff(file: string, loaded: Loaded, lines: readonly string[], insertions?: CommitOptions["previewInsertions"]): string {
  return unifiedDiff(loaded.diffBase ?? loaded.lines, [...lines], file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "", insertions);
}

type ResultMeta = { emptyPreviewReceipt?: string; previewReceipt?: string; receipt: string | undefined; report: string | undefined; warnings: Diagnostic[]; extra?: Record<string, unknown> };
/** A successful preview (its receipt marked as one, #253); every branch prints its own stdout, diff and stderr parts, in its own order. */
function previewed(loaded: Loaded, stdout: string, diff: string, stderr: string, { receipt, previewReceipt, emptyPreviewReceipt, report, warnings, extra }: ResultMeta): CliResult {
  return { code: 0, stdout, stderr, meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: receipt ? `preview: ${diff === "(no changes)" ? (emptyPreviewReceipt ?? "no changes") : previewReceipt ?? receipt}` : receipt, report, warnings, ...(extra ? { extra } : {}) } };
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
function writeLedger(context: RunContext, file: string, loaded: Loaded, content: string, { beforeWrite, beforeReplace }: CommitOptions = {}, localRetry = false): string | CliResult {
  const readOnly = readOnlyRefusal(context, file, loaded);
  if (readOnly) return readOnly;
  try {
    const check = context.readSet ? () => readSetRefusal(context, true) ?? beforeWrite?.() : beforeWrite;
    if (localRetry) testStage("reviewed-local-before-write");
    const written = lockedWrite(context, loaded.path, content, loaded.doc.stat, check, beforeReplace);
    if ("locked" in written) return written.locked;
    if (!written.result.ok) {
      const refusal = retryPreview(context, `issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
      return localRetry && !written.releaseWarning && "stale" in written.result ? { ...refusal, prePublishLedgerRace: true } : refusal;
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
  source: EditSource,
  candidate: string[],
  dryRun: boolean,
  options: CommitOptions,
  reviewedDate: string | undefined,
  localAppend: TailAppendScope | undefined,
): CliResult {
  const { loaded, errors } = source;
  const local = isLocalReview(context.gate);
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const gated = gateCandidate(file, loaded, errors, candidate, options);
  if ("code" in gated) return local ? reviewedEffectChanged(context) : gated;
  const { newLines, content, report, introducedWarnings, unchanged } = gated;
  const effect = proveReviewedInsertion(context, source, gated, localAppend, !!options.writeWarnings?.length);
  if (effect && "code" in effect) return effect;
  const dated = reviewDatedClose(context, loaded, content, dryRun, options.datedClose);
  if ("code" in dated) return dated;
  const reviewed = dated.token ?? reviewLedgerEffect(context, loaded, content, dryRun, unchanged, reviewedDate, effect);
  if (reviewed != null && typeof reviewed !== "string") return reviewed;
  const { receipt, writeWarnings = [] } = options;
  const extra = reviewedRoundExtra(context.gate, effect, options.extra);
  const meta = { receipt, previewReceipt: options.previewReceipt, report, warnings: [...introducedWarnings, ...writeWarnings], extra };
  if (dryRun) {
    const diff = ledgerDiff(file, loaded, newLines, options.previewInsertions);
    return previewed(loaded, diff || "(no changes)\n", diff || "(no changes)", (report ?? "") + snapshotNote(context, loaded, options.apply, reviewed), meta);
  }
  // A verb that asked for the state the ledger is already in changed nothing;
  // say that on stdout (the same words `--dry-run` uses) instead of exiting 0
  // with empty output, which a retrying caller could not tell from a write
  // (dogfood #66).
  if (unchanged) {
    return appliedNoChanges(loaded, receipt, report);
  }
  // An active archive witness must not be discarded and silently recaptured
  // after a CAS refusal. Only an uncommitted source race can loop here.
  const written = writeLedger(context, file, loaded, content, options, local && options.beforeReplace == null);
  if (typeof written !== "string") return written;
  const releaseWarning = written;
  // The caller learns what landed and which bytes to feed the next
  // --if-unchanged, without a second `show` (dogfood #122).
  const receiptLine = receipt ? writeReceipt(file, receipt, content) : "";
  return applied(loaded, content, (report ?? "") + receiptLine + hardLinkNote(file, loaded) + releaseWarning, meta);
}

/** Preview both files or publish the export under the lock before replacing the ledger. */
function commitWithTarget(
  context: RunContext, file: string, loaded: Loaded, before: Diagnostic[], candidate: string[], dryRun: boolean,
  target: ExpungeToTarget, publish: NonNullable<NonNullable<ApplyPolicy["peek"]>["expungeTarget"]>["publish"], options: CommitOptions,
): CliResult {
  const gated = gateCandidate(file, loaded, before, candidate, options);
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const { receipt } = options;
  const meta = { receipt, previewReceipt: options.previewReceipt, report: gated.report, warnings: introducedWarnings, extra: options.extra };
  if (dryRun) {
    const diff = ledgerDiff(file, loaded, newLines) + target.previewDiff;
    return previewed(loaded, diff, diff, (gated.report ?? "") + snapshotNote(context, loaded, options.apply), meta);
  }
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const readOnly = readOnlyRefusal(context, file, loaded);
  if (readOnly) return readOnly;
  const sourceSha = loaded.doc.stat.sha256;
  let landed = false, verified = false, ledgerReplaced = false;
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { targetNote: string; ledgerNote: string }>>;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage(target.stage);
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha);
      if (changed) return changed;
      // Same read-set re-check as the frames branch, before the target publishes.
      const drift = readSetRefusal(context, true);
      if (drift) return { refusal: () => drift };
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const guards = targetPublicationGuards(context, target, options.beforeReplace);
      const published = publish(target.prepared, ownsLock, guards?.beforePublish, () => { landed = true; });
      const before = guards?.refused();
      if (before) return before;
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => publicationRefusal(file, loaded.snapshot, published.code, { stderr: target.refused(published.refusal) }) };
      verified = true;
      const targetNote = published.durable ? "" : target.notDurable(published.code ?? "unknown");
      if (guards && !published.durable) return { refusal: () => err(`${targetNote}the ledger was not changed; ${target.kept}\n`, 3) };
      testStage("ledger-write");
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock, guards?.beforeLedger(published.verified), guards?.finalLedger);
      const after = guards?.refused();
      if (after) return after;
      if (!written.ok && "lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${target.kept}`) };
      if (!written.ok) return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; the ledger was not changed; ${target.kept}. Re-read and retry\n`, "ledger-changed") };
      ledgerReplaced = true;
      return { targetNote, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    const detail = `${code ? `${code}: ` : ""}${message}`;
    if (ledgerReplaced) return err(`issuemd: the ledger was already replaced after export verification; ${detail}\n`, 2);
    if (landed) return target.crashed(detail);
    if (verified) return err(`issuemd: the ledger was not changed; the existing export was reused; ${detail}\n`, 2);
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
function commitUngated(context: RunContext, file: string, source: EditSource, candidate: string[], dryRun: boolean, gate: NoGate, files: FileTarget[]): CliResult {
  const refused = gate.refuse(candidate);
  if (refused) return refused;
  const options = ungatedRetirementOptions(context, source, candidate);
  if ("code" in options) return options;
  const { loaded } = source, { report, receipt } = gate;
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
    return previewed(loaded, (diff || "(no changes)\n") + "\n" + report, diff || "(no changes)", snapshotNote(context, loaded), { receipt, previewReceipt: gate.previewReceipt, emptyPreviewReceipt: "ledger unchanged", report, warnings: [] });
  }
  const content = joinDocument(candidate, loaded.doc);
  const unchanged = candidate.length === loaded.lines.length && candidate.every((line, index) => line === loaded.lines[index]);
  let releaseWarning = "";
  if (!unchanged) {
    const changedInputs = inputsRefusal(context, file, loaded.path);
    if (changedInputs) return changedInputs;
    const written = writeLedger(context, file, loaded, content, options);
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

/** Publish verified companion frames under the source lock before replacing the ledger. */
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
    return { result: refuse("archive file writes are not supported on this platform", 2) };
  }
  const gated = gateArchiveCandidate(file, loaded, before, candidate, frames, options);
  if ("code" in gated) return { result: gated };
  const { newLines, content, report, introducedWarnings } = gated;
  const problem = options.beforeLock?.(newLines);
  if (problem) return { result: publishRefusal(file, loaded.snapshot, problem) };
  const { receipt, writeWarnings = [] } = options;
  // No `extra` on this branch's results.
  const meta = { receipt, previewReceipt: options.previewReceipt, report, warnings: [...introducedWarnings, ...writeWarnings] };
  const source = joinDocument(loaded.lines, loaded.doc);
  const reviewDates = options.datedClose != null && (dryRun || !!context.gate?.reviewedEffect || !!options.datedClose.planApply);
  let prepared: PreparedPublication | ArchiveRefusal;
  let parsed: ReturnType<typeof parseLedger>;
  try {
    if (options.reuseSnapshot) testStage("archive-reuse-selected");
    parsed = loaded.serialized?.content === source ? loaded.serialized.parsed : parseLedger(source);
    prepared = prepareArchiveForFrames(loaded.path, parsed, frames, options, reviewDates);
  } catch (error) {
    return { result: writeFailure(file, error) };
  }
  if ("refusal" in prepared) return { result: refuse(prepared.refusal, prepared.code) };
  const notes = prepared.notes.join("");
  const archiveSnapshot = `archive: ${prepared.name} ${prepared.sha === "absent" ? "absent" : `sha256 ${prepared.sha.slice(0, 16)}`}\n`;
  const unchangedLedger = gated.unchanged;
  const append = planArchiveAppend(prepared, frames, reviewDates);
  const dated = reviewDatedClose(context, loaded, content, dryRun, options.datedClose, append);
  if ("code" in dated) return { result: dated };

  if (dryRun) {
    const refusal = options.beforePublish?.(loaded.lines, newLines);
    if (refusal) return { result: publishRefusal(file, loaded.snapshot, refusal) };
    const diff = ledgerDiff(file, loaded, newLines);
    const tail = options.archiveSummary ? archiveFrameSummary(prepared, frames, append.described) : archiveTailDiff(prepared, append);
    const shown = (diff + tail) || "(no changes)\n";
    const apply = dated.preferSnapshot ? undefined : options.apply;
    if (dated.preferSnapshot && options.apply?.kind === "if-plan") meta.report = report?.replace(`plan: ${options.apply.token}\n`, "");
    const exact = options.archiveMoveReview?.exactGate;
    const exactNote = exact ? `exact same-day alternative: --if-unchanged ${exact}\n` : "";
    return {
      result: previewed(loaded, shown, shown, (meta.report ?? "") + notes + archiveSnapshot + exactNote + snapshotNote(context, loaded, apply, dated.token ?? exact),
        options.previewPointerLines ? { ...meta, extra: { pointers: previewEvidencePointers(parsed, gated.parsed) } } : meta),
      preview: { name: prepared.name, created: !prepared.current, frames: append.described },
    };
  }
  if (unchangedLedger && append.text === "") {
    return { result: appliedNoChanges(loaded, receipt, report) };
  }
  const readOnly = readOnlyRefusal(context, file, loaded);
  if (readOnly) return { result: readOnly };

  const sourceSha = loaded.doc.stat.sha256;
  // The ledger's own marker is authoritative, wherever it sits in the file.
  const indexWrite = archiveIndexEnabled(loaded.lines);
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { archive: PublishedArchive; ledgerNote: string }>>;
  let landed: PublishedArchive | undefined, archiveReplaced = false, ledgerReplaced = false;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage("ledger-locked");
      // Bytes, not stat (B4): equal bytes prove the gate above judged exactly
      // what is on disk now, so it need not run again under the lock.
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha, options.allowPrePublishReplan ? loaded.doc.stat : undefined);
      if (changed) return options.allowPrePublishReplan ? { refusal: () => ({ ...changed.refusal(), prePublishLedgerRace: true as const }) } : changed;
      // A file the plan declared it reads (the archive, a manifest) must still
      // be the one planning saw, before anything is published (#326).
      const drift = readSetRefusal(context, true) ?? options.beforeReplace?.verify();
      if (drift) return { refusal: () => drift };
      // Equal bytes: `loaded.lines` is exactly the ledger under the lock.
      const refusal = options.beforePublish?.(loaded.lines, newLines);
      if (refusal) return { refusal: () => publishRefusal(file, loaded.snapshot, refusal) };
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const first = archivePublicationGuard(context, file, loaded, newLines, options, prepared.path);
      const witness = options.retirementArchive || options.archiveMoveReview;
      const mayIndex = indexWrite && (!options.archiveMoveReview || append.described.some(({ appended }) => appended));
      const published = publishFrames(prepared, frames, ownsLock, mayIndex, first.beforePublish, witness ? { onReplace: () => { archiveReplaced = true; } } : undefined);
      const lateDrift = first.failure();
      if (lateDrift) return { refusal: () => lateDrift };
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => refuse(published.refusal, published.code) };
      landed = published;
      if (unchangedLedger) return { archive: published, ledgerNote: "" };
      testStage("ledger-write");
      const dependencyDrift = !published.appended ? first.afterReuse() : undefined;
      if (dependencyDrift) return { refusal: () => dependencyDrift };
      const written = replaceAfterArchiveFrames(context, loaded, content, ownsLock, published, options.retirementArchive, !!options.archiveMoveReview);
      if ("retirementRefusal" in written) return { refusal: () => written.retirementRefusal };
      if (!written.ok) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        if ("lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${frameState}`) };
        return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; ${frameState}. Re-read and retry\n`, "ledger-changed") };
      }
      ledgerReplaced = true;
      faultPoint("ledger-renamed");
      return { archive: published, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed || archiveReplaced) {
      const { code, message } = error as NodeJS.ErrnoException;
      const status = ledgerReplaced ? "the ledger was already replaced" : "the ledger was not changed";
      const archiveStatus = landed?.appended ? `backup frame written to ${landed.name} (a retry reuses an identical frame)` : landed ? `existing archive ${landed.name} was reused` : `archive revision was written to ${prepared.name}`;
      return { result: err(`issuemd: ${archiveStatus}; ${status}: ${code ? `${code}: ` : ""}${message}\n`, 2) };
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
    lines.push(`  ${archiveFrameHeading(frame.kind, frame.key, frame, prepared.vocabulary)} — ${shown.lines} lines, ${shown.bytes.toLocaleString("en-US")} bytes, sha256 ${shown.sha256.slice(0, 16)}`);
  }
  return lines.join("\n") + "\n";
}

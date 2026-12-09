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
 * thrown misconfiguration) → the plan's `afterToken` refusal → an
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
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  archivePointersAfterPublishing, editBaseline, gateCandidate, hardLinkNote, lockedLedgerChange, lockedWrite, lockLost, openLedger, previewReceipt,
  publicationRefusal, publishRefusal, readOnlyRefusal, withLedgerLock, writeFailure, writeReceipt, durabilityNote, syncDirectoryAfterWrite,
  type CommitOptions, type CommitWithArchiveOptions, type LockedRefusal,
} from "../cli-commit.js";
import { inputsRefusal, snapshotNote, type RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { err, ok, type CliResult } from "../cli-result.js";
import { materializeEdits, type EditSource, type Loaded } from "../edit-plan.js";
import { parseLedger, type Diagnostic } from "../ledger.js";
import { snapshotOf } from "../ledger-document.js";
import { unifiedDiff } from "../write.js";
import { joinDocument, testStage, writeAtomically } from "../io.js";
import { archiveIndexEnabled } from "../archive-index-config.js";
import {
  archiveFrameHeading, archiveTailDiff, archiveWritesSupported, faultPoint, planArchiveAppend, prepareArchiveForPublish, publishFrames, setArchiveIndexWrite,
  type FrameInput, type PreparedArchive, type PreparedPublication, type PublishedArchive, type PublishedFrame, type SiblingScan,
} from "../archive-file.js";
import { parsePlanToken } from "../body-manifest.js";
import { noChanges } from "./noop.js";
import { openWriteSnapshot, type OpenHow, type WriteSnapshot } from "./snapshot.js";
import type { ApplyPolicy, ArchivePreview, BeforeLedgerTarget, FileTarget, NoGate, Planner, PlannerInput, WritePlan } from "./types.js";

/**
 * `input` may itself be a refusal: an argv problem the command found that
 * ranks after the guard (today's order), returned before the ledger opens.
 * The type keeps the two apart: a planner input never has a `code` field.
 */
export function executeWrite<I extends PlannerInput>(
  context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, planner: Planner<I>,
  input: NoInfer<I> | CliResult | (() => NoInfer<I> | CliResult),
): CliResult {
  const guarded = guardRefusal(policy, context, file, dryRun);
  if (guarded) return guarded;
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
    // A thunk builds the input after the guard, and again for every attempt:
    // its checks may read (compact's v3 date window), and a replan re-runs
    // them as compact's old attempt loop did.
    const value = typeof input === "function" ? input() : input;
    if (isRefusal(value)) return value;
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
  return { result: commitPlan(context, file, dryRun, policy, snap, plan, wrap), ...(plan.replan ? { replan: plan.replan } : {}) };
}

/** The token check, the no-op, the ungated preview and the commit branch for one plan. */
function commitPlan(context: RunContext, file: string, dryRun: boolean, policy: ApplyPolicy, snap: WriteSnapshot, plan: WritePlan, wrap: (result: CliResult) => CliResult): CliResult {
  const finish = (result: CliResult, published: { archive?: PublishedArchive; preview?: ArchivePreview } = {}) =>
    wrap(plan.finish ? plan.finish(result, published) : result);
  const targets = plan.extraTargets ?? [];
  const before = targets.filter((target): target is BeforeLedgerTarget => target.phase === "before-ledger");
  const files = targets.filter((target): target is FileTarget => target.phase !== "before-ledger");
  // adopt (spec §13 B3/I10): no commit gate, no token, no frames; its
  // report files are written after the ledger and on a preview.
  if ("none" in plan.gate) {
    if (before.length > 0 || plan.frames || "unchanged" in plan.change || policy.planToken) throw new Error("an ungated plan has only a candidate and file targets");
    // Before reading `errors`: a loadOnly source checks the ledger only when they are read.
    const { loaded } = snap.source;
    return finish(commitUngated(context, file, loaded, materializeEdits({ source: snap.source, ...plan.change }), dryRun, plan.gate, files));
  }
  if (files.length > 0 || before.length > 1 || before.length > 0 && plan.frames) throw new Error("a gated plan takes at most one before-ledger target, without frames");
  const { loaded, errors } = snap.source;
  const candidate = "unchanged" in plan.change ? loaded.lines : materializeEdits({ source: snap.source, ...plan.change });
  const tokens = policy.planToken;
  const token = plan.token ? plan.token.value : tokens?.compute?.(snap, candidate);
  const stale = plan.token ? plan.token.stale : tokens?.stale;
  // The plan binds the exact inputs; a mismatch means something changed
  // after review: exit 4 (retryable), never a partial write.
  if (!dryRun && tokens?.given != null) {
    if (token == null) throw new Error("a given plan token needs a token to compare (WritePlan.token or planToken.compute)");
    if (token !== tokens.given) return finish(retryPreview(context, stale!, "plan-changed"));
  }
  const late = plan.afterToken?.();
  if (late) return late;
  const gatesApply = tokens?.gatesApply ? token : undefined;
  if (tokens?.gatesApply && gatesApply == null) throw new Error("a plan token that gates the apply needs a token");
  const apply = gatesApply != null ? { kind: "if-plan" as const, token: gatesApply } : policy.apply;
  if ("unchanged" in plan.change) {
    const shownPlan = gatesApply ?? (dryRun ? token : undefined);
    return finish(noChanges({ ...plan.change.unchanged, ...(shownPlan != null ? { plan: shownPlan } : {}) }, context, loaded, apply));
  }
  if (dryRun && plan.ungatedPreview) {
    if (token == null) throw new Error("an ungated preview needs a plan token");
    return finish(ungatedPreview(file, loaded, candidate, token, plan.ungatedPreview));
  }
  const report = gatesApply != null && dryRun ? { report: `${plan.gate.report ?? ""}plan: ${gatesApply}\n` } : {};
  const options = { ...plan.gate, ...report, baselineWarnings: editBaseline(snap.source), ...(apply ? { apply } : {}) };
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
    return shown(finish(planned(result), { ...(archive ? { archive } : {}), ...(preview ? { preview } : {}) }));
  }
  if (before[0]) return shown(finish(planned(commitWithTarget(context, file, loaded, errors, candidate, dryRun, before[0], options))));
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
  switch (guard.kind) {
    case "none": return undefined;
    // `--if-unchanged` is present exactly when cli.ts set context.gate.
    case "preview-required": return dryRun || context.gate != null ? undefined : err(guard.message(file), 2);
    case "dry-run-xor-if-plan": return dryRun === (planToken?.given != null) ? err(guard.message, 2) : undefined;
    case "confirm":
      if (dryRun === guard.confirm) return err(guard.choose, 2);
      if (guard.confirm && context.gate == null) return err(guard.needsToken, 2);
      return !guard.confirm && context.gate != null ? err(guard.tokenWithoutConfirm, 2) : undefined;
  }
}

/** The preview of a plan that never reached the gate: the plain diff, its report, the plan token and the snapshot. */
function ungatedPreview(file: string, loaded: Loaded, candidate: readonly string[], token: string, { report, warnings }: NonNullable<WritePlan["ungatedPreview"]>): CliResult {
  const { doc } = loaded;
  const diff = unifiedDiff(loaded.lines, [...candidate], file, doc.finalNewline, doc.eol, doc.bom ? "\uFEFF" : "");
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

/**
 * The before-ledger target branch (moved verbatim from commands/maintenance.ts
 * `cmdExpunge`, round 73): the ledger passes the gate; then, under one lock,
 * its bytes are proved unchanged, the target is published (a crash leaves
 * rows a rerun finds and does not append again), and only then the ledger is
 * replaced. A preview shows the target's diff after the ledger's.
 */
function commitWithTarget(
  context: RunContext, file: string, loaded: Loaded, before: Diagnostic[], candidate: string[], dryRun: boolean,
  target: BeforeLedgerTarget, options: CommitOptions,
): CliResult {
  const gated = gateCandidate(file, loaded, before, candidate, options);
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const { receipt } = options;
  const extra = options.extra ? { extra: options.extra } : {};
  if (dryRun) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "") + target.previewDiff;
    return {
      code: 0, stdout: diff, stderr: (gated.report ?? "") + snapshotNote(context, loaded, options.apply),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: previewReceipt(receipt), report: gated.report, warnings: introducedWarnings, ...extra },
    };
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
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = target.target.publish(ownsLock);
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
  if ("locked" in locked) return locked.locked;
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { ...refusal, stderr: refusal.stderr + locked.releaseWarning };
  }
  const created = target.target.prepared.current ? "" : target.created;
  return {
    code: 0, stdout: "",
    stderr: (gated.report ?? "") + (receipt ? writeReceipt(file, receipt, content) : "") + created + value.targetNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report: gated.report, warnings: introducedWarnings, ...extra },
  };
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
    const diff = unifiedDiff(loaded.lines, candidate, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    return {
      code: 0, stdout: (diff || "(no changes)\n") + "\n" + report, stderr: snapshotNote(context, loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", receipt: previewReceipt(receipt), report, warnings: [] },
    };
  }
  const content = joinDocument(candidate, loaded.doc);
  const unchanged = candidate.length === loaded.lines.length && candidate.every((line, index) => line === loaded.lines[index]);
  let releaseWarning = "";
  if (!unchanged) {
    const changedInputs = inputsRefusal(context, file, loaded.path);
    if (changedInputs) return changedInputs;
    const readOnly = readOnlyRefusal(file, loaded);
    if (readOnly) return readOnly;
    try {
      const written = lockedWrite(context, loaded.path, content, loaded.doc.stat);
      if ("locked" in written) return written.locked;
      releaseWarning = written.durabilityNote + written.releaseWarning;
      if (!written.result.ok) return retryPreview(context, `issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    } catch (error) {
      return writeFailure(file, error);
    }
  }
  const receiptLine = unchanged ? "" : writeReceipt(file, receipt, content) + hardLinkNote(file, loaded) + releaseWarning;
  const failed = writeFiles(["after-ledger", "preview-too"]);
  if (failed) return { ...failed, stderr: receiptLine + failed.stderr };
  // Same words as every other no-op write, and as the preview: a retrying
  // caller can tell "already done" from "just done".
  return {
    code: 0,
    stdout: (unchanged ? "(no changes)\n\n" : "") + report,
    stderr: receiptLine,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report, warnings: [] },
  };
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
export function commitWithFrames(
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

/** The old `commitWithArchive`: the frame branch itself. */
export const commitWithArchive = commitWithFrames;

/** Test-only entry to the frame branch; see cli-test-seam.ts for the lazy wrapper. */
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
  return commitWithFrames(context, file, opened.loaded, opened.errors, candidate, dryRun, frames, options);
}

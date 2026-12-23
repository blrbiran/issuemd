/**
 * `compact` (round 73 Task 10d, moved from commands/close.ts): move sections
 * and older review rounds to the archive file in one run; the executor
 * publishes the frames.
 *
 * Pure evidence compaction uses an e1 effect; mixed and historical plans
 * retain the v3 intent or exact v1/v2 guard. The executor publishes under the
 * current source/companion witness and may retry a pre-publication source race.
 */
import { receiptIds } from "../../cli-format.js";
import { err, type CliResult } from "../../cli-result.js";
import { compactPlanToken, parsePlanToken } from "../../body-manifest.js";
import {
  boundedCompactIntent, boundedEvidenceIntent, changedEvidenceIntent, compareCompactIntent, moveConflictSummary, verifyCompactIntent, verifyEvidenceIntent, type CompactIntentChange, type DecodedCompactIntent, type DecodedEvidenceIntent,
} from "../../compact-intent.js";
import { planCompactCandidate, sectionSelector } from "../../compact-workflow.js";
import { freedIds } from "../../drop.js";
import { structuralView } from "../../ledger.js";
import { shellQuoteTitle } from "../../marker-guard.js";
import { planBound } from "../text.js";
import { noChanges } from "../noop.js";
import type { Planner, WriteSnapshot } from "../types.js";

export type CompactInput = {
  /** The given token, when an apply was given one. */
  given: string | undefined;
  /** The given token decoded as a v3 intent. */
  intent: DecodedCompactIntent | undefined;
  review: DecodedEvidenceIntent | undefined;
  sections: string[];
  keepLatest: number | undefined;
  keep: string[];
  /** What the run does, as the legacy token binds it (sections as spelled). */
  options: Record<string, unknown>;
  json: boolean;
};

function changedCompactPlan(snap: WriteSnapshot, changed: CompactIntentChange[]): CliResult {
  const detail = changed.length ? ` (${moveConflictSummary(changed)})` : "";
  return snap.retryPreview(`issuemd compact: the reviewed move changed${detail}; re-run --dry-run\n`, "plan-changed", changed.length ? { changed } : {});
}

export const planCompact: Planner<CompactInput> = (snap, input) => {
  const verb = "issuemd compact";
  const { context, file, dryRun: dry } = snap;
  const { given, intent, review, sections, keepLatest, keep, options, json } = input;
  const onlyBodies = keepLatest !== undefined && sections.length === 0;
  const opened = snap.source;
  const { loaded } = opened;
  const refusals: { line: string; code: number }[] = [];
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const dates = snap.dates();
  const date = review?.date ?? intent?.date ?? dates.given ?? dates.today;
  const binding = {
    ledger: snap.openedIdentityKey(),
    options: { ...options, sections: sections.map(sectionSelector) },
  };
  const stale = `${verb}: the ledger or the options changed since the preview ${planBound()}\n`;
  if (intent && !verifyCompactIntent(intent, binding)) {
    return snap.retryPreview(`${verb}: the file or options differ from the preview ${planBound()}\n`, "plan-changed");
  }
  if (review && (!onlyBodies || !verifyEvidenceIntent(review, binding))) {
    return snap.retryPreview(`${verb}: the file or options differ from the preview ${planBound()}\n`, "plan-changed");
  }
  const archive = snap.archive();
  if (review && !archive.writesSupported()) return err("issuemd compact: archive file writes are not supported on this platform; nothing written\n", 2);
  const selection = onlyBodies && archive.writesSupported() && (dry || review) ? archive.reviewedSelection(opened.ledger) : undefined;
  if (selection && "code" in selection) return selection;
  const candidate = planCompactCandidate({
    opened, file, intent, date, sections, keepLatest, keep,
    archive, evidenceSnapshot: selection,
    quoteTitle: shellQuoteTitle,
  });
  const { logical, lines, frames, report, jsonItems, snapshot, archiveSnapshot, archiveName, prove } = candidate;
  for (const refusal of candidate.refusals) refusals.push(refusal);

  if (intent) {
    const changed = compareCompactIntent(intent.items, logical);
    if (changed.length) return changedCompactPlan(snap, changed);
  }
  if (refusals.length > 0) {
    // Any structural refusal (exit 3) wins; everything else is input (exit 2).
    const code = refusals.some((refusal) => refusal.code === 3) ? 3 : 2;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  if (review) {
    const changed = changedEvidenceIntent(review, logical);
    if (changed) return changedCompactPlan(snap, changed);
  }
  const legacyOptions = {
    ...options,
    ...(logical.some(({ layout }) => layout !== undefined) ? { pointerLayout: 2 } : {}),
    ...(keepLatest === undefined ? {} : { archive: snapshot ? [snapshot.prepared.path, snapshot.prepared.sha] : null }),
  };
  const legacy = compactPlanToken(loaded.snapshot, legacyOptions, binding.ledger, date, given != null ? parsePlanToken(given) : undefined);
  const reviewed = review ?? intent;
  if (given != null && !reviewed && given !== legacy) return snap.retryPreview(stale, "plan-changed");
  const effects = { snapshot: loaded.snapshot, items: logical };
  const encoded = dry ? selection && logical.length ? boundedEvidenceIntent(date, effects, binding)
    : boundedCompactIntent(date, effects, binding) : undefined;
  const oversized = dry && encoded === undefined;
  const token = reviewed ? given! : encoded ?? legacy;
  if (oversized) report.push("note: the reviewed intent exceeds 16 KiB; this preview uses a v2 whole-ledger token");
  if (reviewed && reviewed.snapshot !== loaded.snapshot) report.push(`applied on newer bytes (preview snapshot ${reviewed.snapshot} → ${loaded.snapshot})`);
  const noParts = keepLatest === undefined && sections.length === 0;
  if (noParts) report.push("no part selected: pass --bodies keep-latest=N or --section TITLE");
  const shown = report.length > 0 ? report.join("\n") + "\n" : "";
  if (frames.length === 0) {
    // compact's own no-op: `report` before `plan`, `extra` after `warnings`.
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: shown, snapshotNote: true }, context, loaded, { kind: "if-plan", token });
    const { warnings, ...head } = none.meta!;
    const extra = { items: jsonItems, ...(noParts ? { reason: "no-parts", selectedParts: [] } : {}) };
    return { done: { ...none, meta: { ...head, report: shown || undefined, plan: token, warnings, extra } } };
  }

  // Ids cited only in the moved text stay reserved by the new frames (spec §15.2).
  const reservations = snapshot ? { archive: archiveSnapshot?.parsed, warning: "" } : snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(opened.ledger, asLedger(lines), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this compaction would free ids the moved text reserves by reference (${freed}); nothing written\n`, 3);

  // Under the lock (equal ledger bytes proven by the frame branch): the
  // ledger's identity is read again.
  const beforePublish = () => {
    const current = snap.recapture().identityKey();
    if (current.real !== binding.ledger.real || current.parent !== binding.ledger.parent) {
      return { stale: `${verb}: the ledger's identity changed since planning; re-run --dry-run` };
    }
    return undefined;
  };

  // Only ids that move: evidence items with at least one run (skipped/unordered ids stay out).
  const ids = jsonItems.filter((item) => item.kind === "evidence" && (item.runs as unknown[]).length > 0)
    .map((item) => `#${item.id}`);
  return {
    change: { candidate: lines },
    frames,
    // The executor appends the `plan:` line to a preview's report (gatesApply).
    gate: {
      report: shown + reservations.warning,
      ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
      receipt: `compact: ${frames.length} frame(s) moved to ${archiveName}${ids.length ? ` (${receiptIds([...new Set(ids)], json)})` : ""}`,
      previewReceipt: `compact: move ${frames.length} frame(s) to ${archiveName}${ids.length ? ` (${receiptIds([...new Set(ids)], json)})` : ""}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      beforeLock: prove,
      ...(reviewed ? { allowPrePublishReplan: true } : {}),
      ...(keepLatest !== undefined ? { archiveMoveReview: {} } : {}),
      beforePublish,
      // The same allowance as the three verbs: nothing is dropped.
      archivedMarkers: { allowDrop: false },
      archiveSummary: true,
      previewPointerLines: json && keepLatest !== undefined && frames.some(({ kind }) => kind === "evidence"),
    },
    // Already compared above (the intent, or the legacy token); the executor's compare cannot differ.
    token: { value: token, stale },
    ...(reviewed ? { replan: { attempts: 3 } } : {}),
    archiveReceipt: { plan: token, extra: { items: jsonItems } },
  };
};

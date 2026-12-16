/**
 * `compact` (round 73 Task 10d, moved from commands/close.ts): move criteria,
 * sections, older review rounds and older close notes to the archive file in
 * one run; the executor publishes the frames.
 *
 * Pure evidence compaction uses an e1 effect; mixed and historical plans
 * retain the v3 intent or exact v1/v2 guard. The executor publishes under the
 * current source/companion witness and may retry a pre-publication source race.
 */
import { manifestRetryReason } from "../../cli-commit.js";
import { receiptIds } from "../../cli-format.js";
import { err, type CliResult } from "../../cli-result.js";
import { readSetDigest } from "../../cli-preview.js";
import { shellQuote } from "../../cli-text.js";
import { compactPlanToken, manifestPlanToken, parsePlanToken, type Captured } from "../../body-manifest.js";
import {
  boundedCompactIntent, boundedEvidenceIntent, changedEvidenceIntent, compareCompactIntent, moveConflictSummary, verifyCompactIntent, verifyEvidenceIntent, type CompactIntentChange, type DecodedCompactIntent, type DecodedEvidenceIntent,
} from "../../compact-intent.js";
import { planCompactCandidate, sectionSelector } from "../../compact-workflow.js";
import { freedIds } from "../../drop.js";
import { structuralView } from "../../ledger.js";
import { shellQuoteTitle } from "../../marker-guard.js";
import { planBound } from "../text.js";
import { noChanges } from "../noop.js";
import { closeNoteMoveLines, criteriaAlreadyNote, criteriaMoveItems, criteriaMoveLines, manifestHash, unserialisableCriteria } from "./close.js";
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
  noteKeep: number | undefined;
  /** `--criteria-manifest`: the snapshot was opened with it (`ApplyPolicy.open` kind `compact`). */
  manifest: string | undefined;
  /** What the run does, as the legacy token binds it (sections as spelled). */
  options: Record<string, unknown>;
  json: boolean;
};

function changedCompactPlan(snap: WriteSnapshot, changed: CompactIntentChange[]): CliResult {
  const detail = changed.length ? ` (${moveConflictSummary(changed)})` : "";
  return snap.retryPreview(`issuemd compact: the reviewed move changed${detail}; re-run --dry-run\n`, "plan-changed", changed.length ? { changed } : {});
}

const manifestDigest = (manifest: Captured) =>
  manifestPlanToken({ path: manifest.path, parent: manifest.parentIdentity, hash: manifestHash(manifest.bytes) });

export const planCompact: Planner<CompactInput> = (snap, input) => {
  const verb = "issuemd compact";
  const { context, file, dryRun: dry } = snap;
  const { given, intent, review, sections, keepLatest, keep, noteKeep, manifest, options, json } = input;
  const onlyBodies = keepLatest !== undefined && sections.length === 0 && noteKeep === undefined && manifest === undefined;
  const opened = snap.source;
  const { loaded } = opened;
  const held = manifest != null ? snap.input(manifest, { compactManifest: true }) : undefined;
  const refusals: { line: string; code: number }[] = held?.refusal ? [held.refusal] : [];
  const captured = held?.manifest;
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const dates = snap.dates();
  const date = review?.date ?? intent?.date ?? dates.given ?? dates.today;
  const binding = {
    ledger: snap.openedIdentityKey(),
    options: { ...options, sections: sections.map(sectionSelector) },
    manifest: captured ? manifestDigest(captured) : undefined,
  };
  const stale = `${verb}: the ledger, the options or the manifest changed since the preview ${planBound(file)}\n`;
  const zeroToken = noteKeep === 0
    ? compactPlanToken(loaded.snapshot, { ...options, closedNoteScope: 1, pointerLayout: 2,
      ...(context.readSet ? { archive: readSetDigest(context) } : {}) }, binding.manifest, binding.ledger, date)
    : undefined;
  // Zero selects the entire current closed set, including IDs which did not
  // appear in the preview's moves. A v3 selected-owner filter cannot prove it.
  if (zeroToken && given != null && given !== zeroToken) return snap.retryPreview(stale, "plan-changed");
  if (intent && !verifyCompactIntent(intent, binding)) {
    return snap.retryPreview(`${verb}: the file, options or manifest differ from the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (review && (!onlyBodies || !verifyEvidenceIntent(review, binding))) {
    return snap.retryPreview(`${verb}: the file, options or manifest differ from the preview ${planBound(file)}\n`, "plan-changed");
  }
  const archive = snap.archive();
  if (review && !archive.writesSupported()) return err("issuemd compact: archive file writes are not supported on this platform; nothing written\n", 2);
  const selection = onlyBodies && archive.writesSupported() && (dry || review) ? archive.reviewedSelection(opened.ledger) : undefined;
  if (selection && "code" in selection) return selection;
  const candidate = planCompactCandidate({
    opened, file, quotedFile: shellQuote(file), intent, date, dry, sections, keepLatest, keep, noteKeep, items: held?.items ?? [],
    archive, evidenceSnapshot: selection,
    services: { quoteTitle: shellQuoteTitle, unserialisableCriteria, criteriaMoveLines, criteriaMoveItems, closeNoteMoveLines },
  });
  const { logical, lines, frames, report, jsonItems, unchanged, snapshot, archiveSnapshot, archiveName, prove, skippedCloseNotes } = candidate;
  const skipReceipt = skippedCloseNotes.length ? { skippedCloseNotes } : {};
  for (const refusal of candidate.refusals) refusals.push(refusal);
  const already = criteriaAlreadyNote(unchanged);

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
  const legacy = zeroToken ?? compactPlanToken(loaded.snapshot, legacyOptions, binding.manifest, binding.ledger, date, given != null ? parsePlanToken(given) : undefined);
  const reviewed = review ?? intent;
  if (given != null && !reviewed && given !== legacy) return snap.retryPreview(stale, "plan-changed");
  const effects = { snapshot: loaded.snapshot, items: logical };
  const encoded = dry && !zeroToken ? selection && logical.length ? boundedEvidenceIntent(date, effects, binding)
    : boundedCompactIntent(date, effects, binding) : undefined;
  const oversized = dry && !zeroToken && encoded === undefined;
  const token = reviewed ? given! : encoded ?? legacy;
  if (oversized) report.push("note: the reviewed intent exceeds 16 KiB; this preview uses a v2 whole-ledger token");
  if (reviewed && reviewed.snapshot !== loaded.snapshot) report.push(`applied on newer bytes (preview snapshot ${reviewed.snapshot} → ${loaded.snapshot})`);
  const noParts = keepLatest === undefined && sections.length === 0 && manifest === undefined && noteKeep === undefined;
  if (noParts) report.push("no part selected: pass --bodies keep-latest=N, --section TITLE, --criteria-manifest FILE, or --close-notes keep-latest=N");
  const shown = report.length > 0 ? report.join("\n") + "\n" : "";
  if (frames.length === 0) {
    // compact's own no-op: `report` before `plan`, `extra` after `warnings`.
    const none = noChanges({ preview: dry, diff: false, notesBeforeSnapshot: shown + already, snapshotNote: true }, context, loaded, { kind: "if-plan", token });
    const { warnings, ...head } = none.meta!;
    const extra = { items: jsonItems, ...skipReceipt, ...(noParts ? { reason: "no-parts", selectedParts: [] } : {}) };
    return { done: { ...none, meta: { ...head, report: shown || undefined, plan: token, warnings, extra } } };
  }

  // Ids cited only in the moved text stay reserved by the new frames (spec §15.2).
  const reservations = snapshot ? { archive: archiveSnapshot?.parsed, warning: "" } : snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(opened.ledger, asLedger(lines), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this compaction would free ids the moved text reserves by reference (${freed}); nothing written\n`, 3);

  // Under the lock (equal ledger bytes proven by the frame branch): the
  // ledger's identity and the manifest's bytes are read again.
  const beforePublish = () => {
    const current = snap.recapture().identityKey();
    if (current.real !== binding.ledger.real || current.parent !== binding.ledger.parent) {
      return { stale: `${verb}: the ledger's identity changed since planning; re-run --dry-run` };
    }
    if (manifest != null) {
      try {
        const again = snap.recapture().manifestBytes();
        const first = captured!;
        if (again.path !== first.path || again.parentIdentity !== first.parentIdentity ||
            (intent && (again.stat.ino !== first.stat.ino || again.stat.dev !== first.stat.dev)) || !again.bytes.equals(first.bytes)) {
          return { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
        }
      } catch (error) {
        return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
      }
    }
    return undefined;
  };

  // Only ids that move: criteria items, and evidence items with at least one run (skipped/unordered ids stay out).
  const ids = jsonItems.filter((item) => item.kind === "criteria" || item.kind === "close-note" || (item.kind === "evidence" && (item.runs as unknown[]).length > 0))
    .map((item) => `#${item.id}`);
  return {
    change: { candidate: lines },
    frames,
    // The executor appends the `plan:` line to a preview's report (gatesApply).
    gate: {
      report: shown + already + reservations.warning,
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
    archiveReceipt: { plan: token, extra: { items: jsonItems, ...skipReceipt } },
  };
};

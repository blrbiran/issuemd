import { createHash } from "node:crypto";
import { archiveNameOf, payloadSha, type ArchiveRead, type FrameInput } from "./archive-file.js";
import { compactConservation, planCriteriaBatch, planSectionCandidate, type CompactStep } from "./archive-edit-plans.js";
import type { CriteriaManifestItem } from "./body-manifest.js";
import { planAllOpenEvidence, planEvidenceCandidate } from "./evidence-workflow.js";
import { inventoryCloseNotes } from "./close-notes.js";
import type { CompactIntentItem, DecodedCompactIntent } from "./compact-intent.js";
import { closeNoteMoveProblem, conservationProblem, planCloseNoteArchive, type CloseNoteMove, type PointerRestoration, type SkippedCloseNote } from "./compaction.js";
import { archivedCriteriaPointers, type PlannedCriteriaMove } from "./criteria-source.js";
import type { EditSource } from "./edit-plan.js";
import { inPlaceMarkers, parseArchivedMarker, structuralView } from "./ledger.js";
import type { ArchiveView } from "./write/snapshot.js";

type Refusal = { line: string; code: number };

/** Bind any retained pointer prefix the candidate would rewrite. */
function extensionLayouts(candidate: readonly string[], restored: readonly PointerRestoration[]): Map<string, string> {
  const byKey = new Map<string, ReturnType<typeof createHash>>();
  for (const { pointerLine, payload, extension } of restored) {
    if (extension === undefined) continue;
    const { id } = parseArchivedMarker(candidate[pointerLine - 1]!)!;
    const hash = byKey.get(id) ?? createHash("sha256");
    hash.update(JSON.stringify([extension.prefix, payloadSha(payload)]));
    byKey.set(id, hash);
  }
  return new Map([...byKey].map(([id, hash]) => [id, hash.digest("hex")]));
}

export const sectionSelector = (title: string) => {
  const text = title.trim();
  const prefix = /^(#{2,3})[ \t]+/.exec(text);
  return `${prefix?.[1] ?? "##"} ${text.slice(prefix?.[0].length ?? 0).trim()}`;
};

/**
 * Build one candidate from the current ledger and archive, in publication
 * order. Pure (round 73): the archive is read only through the compact
 * planner's snapshot (`archive`); the executor replans a v3 apply after a
 * pre-publication ledger race (the old `runCompactAttempts`).
 */
export function planCompactCandidate(input: {
  opened: EditSource;
  file: string;
  quotedFile: string;
  intent: DecodedCompactIntent | undefined;
  date: string;
  dry: boolean;
  sections: readonly string[];
  keepLatest: number | undefined;
  keep: string[];
  noteKeep: number | undefined;
  items: CriteriaManifestItem[];
  archive: ArchiveView;
  services: {
    quoteTitle: (title: string) => string;
    unserialisableCriteria: (moves: PlannedCriteriaMove[]) => string | undefined;
    criteriaMoveLines: (moves: PlannedCriteriaMove[], path: string) => string[];
    criteriaMoveItems: (moves: PlannedCriteriaMove[]) => Record<string, unknown>[];
    closeNoteMoveLines: (moves: readonly CloseNoteMove[], archiveName: string, dry: boolean) => string[];
  };
}) {
  const { opened, file, quotedFile, intent, date, dry, sections, keepLatest, keep, noteKeep, archive, services } = input;
  const { loaded } = opened;
  let { items } = input;
  const verb = "issuemd compact";
  const refusals: Refusal[] = [];
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const selected = (kind: CompactIntentItem["kind"]) => intent && new Set(intent.items.filter(item => item.kind === kind).map(item => item.selector));
  const sectionTargets = selected("section"), evidenceTargets = selected("evidence"), criteriaTargets = selected("criteria"), notesTargets = selected("close-note");
  const selectedNotes = notesTargets && [...new Set([...notesTargets].map(key => key.split(".")[0]!))];
  if (criteriaTargets) items = items.filter(item => criteriaTargets.has(item.id));
  const logical: CompactIntentItem[] = [];
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  let ledger = opened.ledger;
  let lines = loaded.lines;
  const snapshot = archive.reuseSnapshot(ledger, true);
  const archiveSnapshot: ArchiveRead | undefined = snapshot && { parsed: snapshot.prepared.current?.parsed, ...(snapshot.prepared.current ? {} : { missing: true }) };
  const criteriaArchiveReader = () => archiveSnapshot ? () => archiveSnapshot : archive.onceArchive();
  const steps: CompactStep[] = [];
  const frames: FrameInput[] = [];
  const report: string[] = [];
  const jsonItems: Record<string, unknown>[] = [];

  // 1. criteria
  let unchanged: string[] = [];
  if (items.length > 0) {
    const batch = planCriteriaBatch(ledger, loaded.doc, items, date, quotedFile, criteriaArchiveReader());
    unchanged = batch.unchanged;
    for (const refusal of batch.refusals) refusals.push(refusal);
    const unserialisable = services.unserialisableCriteria(batch.moves);
    if (unserialisable) refusals.push({ line: unserialisable, code: 3 });
    if (!unserialisable) {
      const pointers = archivedCriteriaPointers(ledger);
      for (const move of batch.moves) logical.push({
        kind: "criteria", selector: move.frame.key, labels: [],
        sha256: createHash("sha256").update(JSON.stringify([move.sourcePayload, move.summary, move.frame.payload])).digest("hex"),
        pointers: (pointers.get(move.frame.key) ?? []).map(({ sha16 }) => ({ key: move.frame.key, sha16 })),
      });
    }
    if (batch.refusals.length === 0 && !unserialisable && batch.candidate) {
      steps.push({ kind: "criteria", before: lines });
      // Loops, not `push(...x)`: these scale with the ledger and a spread
      // past ~120k arguments overflows the call stack.
      for (const move of batch.moves) frames.push(move.frame);
      for (const line of services.criteriaMoveLines(batch.moves, loaded.path)) report.push(line);
      for (const item of services.criteriaMoveItems(batch.moves)) jsonItems.push({ kind: "criteria", ...item });
      lines = batch.candidate;
      ledger = batch.ledger;
    }
  }

  // 2. sections, in the order given
  for (const title of sections) {
    const selector = sectionSelector(title);
    if (sectionTargets && !sectionTargets.has(selector)) continue;
    const move = planSectionCandidate(ledger, lines, intent ? selector : title, undefined, date, snapshot);
    if ("error" in move) {
      let message = move.error.replace(/^issuemd section --to-archive: /, "");
      // compact takes no --occurrence: name the single-section route instead.
      message = message.replace(/; pick one with --occurrence N \(1-based, in document order\)$/,
        `; move that section first with: issuemd section ${quotedFile} ${services.quoteTitle(title)} --to-archive --occurrence N (then --if-unchanged)`);
      const more = move.candidates?.length ? ` (sections: ${move.candidates.map((name) => `'${name}'`).join(", ")})` : "";
      refusals.push({ line: `section "${title}": ${message}${more}`, code: move.code });
      continue;
    }
    if (move.none !== undefined) {
      report.push(move.none.trimEnd());
      continue;
    }
    const problem = conservationProblem(lines, move.candidate, move.restoredAt, "section");
    if (problem) {
      refusals.push({ line: `section "${title}": conservation check failed: ${problem}`, code: 3 });
      continue;
    }
    steps.push({ kind: "section", before: lines, restored: move.restoredAt });
    frames.push(...move.frames);
    const layout = extensionLayouts(move.candidate, move.restoredAt).get(move.run.key);
    logical.push({ kind: "section", selector: sectionSelector(title), labels: [], sha256: move.run.sha256, pointers: move.sourcePointers,
      ...(layout !== undefined ? { layout } : {}) });
    report.push(move.report.trimEnd());
    jsonItems.push({ kind: "section", ...move.item });
    lines = move.candidate;
    ledger = asLedger(lines);
  }

  // 3. bodies (body --all-open --to-archive --keep-latest N)
  if (keepLatest !== undefined) {
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep, frames, evidenceTargets, () => archive.reservations().archive?.frames ?? []);
    if ("error" in all) refusals.push({ line: all.error, code: all.code });
    else {
      const markers = inPlaceMarkers(ledger);
      for (const plan of all.plans) {
        if (!plan.runs.length) continue;
        const pointers = markers.filter(marker => marker.kind === "evidence" && marker.id === plan.id && !marker.inKeptBody)
          .map(({ id, sha16 }) => ({ key: id, sha16 }));
        for (const run of plan.runs) logical.push({ kind: "evidence", selector: plan.id, labels: run.blocks.map(block => block.label), sha256: run.sha256, pointers });
      }
      const evidence = planEvidenceCandidate(ledger, lines, all.plans, all.notes, date, snapshot);
      if ("error" in evidence) refusals.push({ line: evidence.error, code: evidence.code });
      else {
        const problem = evidence.frames.length > 0 ? conservationProblem(lines, evidence.candidate, evidence.restored) : undefined;
        if (problem) refusals.push({ line: `bodies: conservation check failed: ${problem}`, code: 3 });
        else {
          if (evidence.report) report.push(evidence.report.trimEnd());
          for (const item of evidence.items) jsonItems.push({ kind: "evidence", ...item });
          if (evidence.frames.length > 0) {
            const layouts = extensionLayouts(evidence.candidate, evidence.restored);
            for (const item of logical) {
              const layout = item.kind === "evidence" ? layouts.get(item.selector) : undefined;
              if (layout !== undefined) item.layout = layout;
            }
            steps.push({ kind: "evidence", before: lines, restored: evidence.restored });
            for (const frame of evidence.frames) frames.push(frame);
            lines = evidence.candidate;
          }
        }
      }
    }
  }

  // 4. close notes. Earlier steps may edit criteria and prose, but never the ID/status columns.
  let skippedCloseNotes: SkippedCloseNote[] = [];
  if (noteKeep !== undefined && (!selectedNotes || selectedNotes.length > 0)) {
    const noteLedger = asLedger(lines);
    const notes = planCloseNoteArchive(noteLedger, selectedNotes, noteKeep, date, `${verb} --close-notes`, opened.ledger);
    if ("error" in notes) refusals.push({ line: notes.error.replace(/^issuemd compact --close-notes: /, "close notes: "), code: notes.code });
    else {
      skippedCloseNotes = notes.skipped;
      for (const { id, reason } of skippedCloseNotes) report.push(`#${id}: skipped close notes (${reason === "open" ? "open row keeps its notes" : "cannot prove a unique current closed row"})`);
      if (notes.frames.length > 0) {
        const problem = closeNoteMoveProblem(lines, notes.candidate, notes.frames);
        if (problem) refusals.push({ line: `close notes: conservation check failed: ${problem}`, code: 3 });
        else {
          if (noteKeep !== 0) {
            const pointers = new Map<string, CompactIntentItem["pointers"]>();
            for (const { id, key, sha16 } of inventoryCloseNotes(noteLedger).pointers) {
              const owned = pointers.get(id);
              if (owned) owned.push({ key, sha16 });
              else pointers.set(id, [{ key, sha16 }]);
            }
            for (const frame of notes.frames) {
              const owner = frame.key.split(".")[0]!;
              logical.push({ kind: "close-note", selector: frame.key, labels: [], sha256: payloadSha(frame.payload), pointers: pointers.get(owner) ?? [] });
            }
          }
          steps.push({ kind: "close-note", before: lines, frames: notes.frames });
          for (const frame of notes.frames) frames.push(frame);
          for (const line of services.closeNoteMoveLines(notes.moves, archiveName, dry)) report.push(line);
          for (const move of notes.moves) jsonItems.push({ kind: "close-note", ...move });
          lines = notes.candidate;
        }
      }
    }
  }

  const prove = (final: string[]) => compactConservation(steps, loaded.lines, final, (target) => {
    const batch = planCriteriaBatch(asLedger(target), loaded.doc, items, date, quotedFile, criteriaArchiveReader());
    return batch.refusals.length === 0 ? batch.candidate : undefined;
  });
  return { logical, lines, frames, report, jsonItems, unchanged, refusals, snapshot, archiveSnapshot, archiveName, prove, skippedCloseNotes };
}

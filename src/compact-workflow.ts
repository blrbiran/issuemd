import { createHash } from "node:crypto";
import { archiveNameOf, payloadSha, type ArchiveRead, type FrameInput } from "./archive-file.js";
import { compactConservation, planCriteriaBatch, planSectionCandidate, reuseSnapshot, type CompactStep, type ReuseSnapshot } from "./archive-edit-plans.js";
import type { CriteriaManifestItem } from "./body-manifest.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { decodeCompactIntent, type CompactIntentItem, type DecodedCompactIntent } from "./compact-intent.js";
import { closeNoteMoveProblem, conservationProblem, planCloseNoteArchive, type CloseNoteMove, type EvidencePlan } from "./compaction.js";
import { archivedCriteriaPointers, type PlannedCriteriaMove } from "./criteria-source.js";
import type { EditSource } from "./edit-plan.js";
import { inPlaceMarkers, structuralView, type parseLedger } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;
type Refusal = { line: string; code: number };

/** Only compact v3 can replan after a pre-publication ledger race. */
export function runCompactAttempts<T extends { prePublishLedgerRace?: true }>(
  token: string | undefined, attempt: (intent: DecodedCompactIntent | undefined) => T,
): T {
  const intent = token?.startsWith("v3:") ? decodeCompactIntent(token) : undefined;
  let result = attempt(intent);
  for (let count = 1; intent && result.prePublishLedgerRace && count < 3; count++) result = attempt(intent);
  return result;
}

export const sectionSelector = (title: string) => {
  const text = title.trim();
  const prefix = /^(#{2,3})[ \t]+/.exec(text);
  return `${prefix?.[1] ?? "##"} ${text.slice(prefix?.[0].length ?? 0).trim()}`;
};

/** Build one candidate from the current ledger and archive, in publication order. */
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
  services: {
    quoteTitle: (title: string) => string;
    onceArchive: (path: string) => () => ArchiveRead | undefined;
    unserialisableCriteria: (moves: PlannedCriteriaMove[]) => string | undefined;
    criteriaMoveLines: (moves: PlannedCriteriaMove[], path: string) => string[];
    criteriaMoveItems: (moves: PlannedCriteriaMove[]) => Record<string, unknown>[];
    planAllOpenEvidence: (ledger: Ledger, file: string, keepLatest: number, keep: string[], pending: FrameInput[], selected?: ReadonlySet<string>) =>
      { plans: EvidencePlan[]; notes: string[] } | { error: string; code: number };
    planEvidenceCandidate: (ledger: Ledger, lines: string[], plans: EvidencePlan[], notes: string[], date: string, snapshot?: ReuseSnapshot) =>
      { frames: FrameInput[]; candidate: string[]; restored: { pointerLine: number; payload: string[] }[]; report?: string; items: Record<string, unknown>[] } |
      { error: string; code: number };
    closeNoteMoveLines: (moves: readonly CloseNoteMove[], archiveName: string, dry: boolean) => string[];
  };
}) {
  const { opened, file, quotedFile, intent, date, dry, sections, keepLatest, keep, noteKeep, services } = input;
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
  const snapshot = reuseSnapshot(loaded.path, ledger, true);
  const archiveSnapshot: ArchiveRead | undefined = snapshot && { parsed: snapshot.prepared.current?.parsed, ...(snapshot.prepared.current ? {} : { missing: true }) };
  const criteriaArchiveReader = () => archiveSnapshot ? () => archiveSnapshot : services.onceArchive(loaded.path);
  const steps: CompactStep[] = [];
  const frames: FrameInput[] = [];
  const report: string[] = [];
  const jsonItems: Record<string, unknown>[] = [];

  // 1. criteria
  let unchanged: string[] = [];
  if (items.length > 0) {
    const batch = planCriteriaBatch(ledger, loaded.doc, items, date, quotedFile, criteriaArchiveReader());
    unchanged = batch.unchanged;
    refusals.push(...batch.refusals);
    const unserialisable = services.unserialisableCriteria(batch.moves);
    if (unserialisable) refusals.push({ line: unserialisable, code: 3 });
    if (!unserialisable) {
      const pointers = archivedCriteriaPointers(ledger);
      logical.push(...batch.moves.map((move): CompactIntentItem => ({
        kind: "criteria", selector: move.frame.key, labels: [],
        sha256: createHash("sha256").update(JSON.stringify([move.sourcePayload, move.summary, move.frame.payload])).digest("hex"),
        pointers: (pointers.get(move.frame.key) ?? []).map(({ sha16 }) => ({ key: move.frame.key, sha16 })),
      })));
    }
    if (batch.refusals.length === 0 && !unserialisable && batch.candidate) {
      steps.push({ kind: "criteria", before: lines });
      frames.push(...batch.moves.map((move) => move.frame));
      report.push(...services.criteriaMoveLines(batch.moves, loaded.path));
      jsonItems.push(...services.criteriaMoveItems(batch.moves).map((item) => ({ kind: "criteria", ...item })));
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
    logical.push({ kind: "section", selector: sectionSelector(title), labels: [], sha256: move.run.sha256, pointers: move.sourcePointers });
    report.push(move.report.trimEnd());
    jsonItems.push({ kind: "section", ...move.item });
    lines = move.candidate;
    ledger = asLedger(lines);
  }

  // 3. bodies (body --all-open --to-archive --keep-latest N)
  if (keepLatest !== undefined) {
    const all = services.planAllOpenEvidence(ledger, file, keepLatest, keep, frames, evidenceTargets);
    if ("error" in all) refusals.push({ line: all.error, code: all.code });
    else {
      const markers = inPlaceMarkers(ledger);
      for (const plan of all.plans) {
        if (!plan.runs.length) continue;
        const pointers = markers.filter(marker => marker.kind === "evidence" && marker.id === plan.id && !marker.inKeptBody)
          .map(({ id, sha16 }) => ({ key: id, sha16 }));
        for (const run of plan.runs) logical.push({ kind: "evidence", selector: plan.id, labels: run.blocks.map(block => block.label), sha256: run.sha256, pointers });
      }
      const evidence = services.planEvidenceCandidate(ledger, lines, all.plans, all.notes, date, snapshot);
      if ("error" in evidence) refusals.push({ line: evidence.error, code: evidence.code });
      else {
        const problem = evidence.frames.length > 0 ? conservationProblem(lines, evidence.candidate, evidence.restored) : undefined;
        if (problem) refusals.push({ line: `bodies: conservation check failed: ${problem}`, code: 3 });
        else {
          if (evidence.report) report.push(evidence.report.trimEnd());
          jsonItems.push(...evidence.items.map((item) => ({ kind: "evidence", ...item })));
          if (evidence.frames.length > 0) {
            steps.push({ kind: "evidence", before: lines, restored: evidence.restored });
            frames.push(...evidence.frames);
            lines = evidence.candidate;
          }
        }
      }
    }
  }

  // 4. close notes (close --notes-to-archive --keep-latest N, every id)
  if (noteKeep !== undefined && (!selectedNotes || selectedNotes.length > 0)) {
    const noteLedger = asLedger(lines);
    const notes = planCloseNoteArchive(noteLedger, selectedNotes, noteKeep, date, `${verb} --close-notes`);
    if ("error" in notes) refusals.push({ line: notes.error.replace(/^issuemd compact --close-notes: /, "close notes: "), code: notes.code });
    else if (notes.frames.length > 0) {
      const problem = closeNoteMoveProblem(lines, notes.candidate, notes.frames);
      if (problem) refusals.push({ line: `close notes: conservation check failed: ${problem}`, code: 3 });
      else {
        const inventory = inventoryCloseNotes(noteLedger);
        for (const frame of notes.frames) {
          const owner = frame.key.split(".")[0]!;
          logical.push({ kind: "close-note", selector: frame.key, labels: [], sha256: payloadSha(frame.payload),
            pointers: inventory.pointers.filter(({ id }) => id === owner).map(({ key, sha16 }) => ({ key, sha16 })) });
        }
        steps.push({ kind: "close-note", before: lines, frames: notes.frames });
        frames.push(...notes.frames);
        report.push(...services.closeNoteMoveLines(notes.moves, archiveName, dry));
        jsonItems.push(...notes.moves.map((move) => ({ kind: "close-note", ...move })));
        lines = notes.candidate;
      }
    }
  }

  const prove = (final: string[]) => compactConservation(steps, loaded.lines, final, (target) => {
    const batch = planCriteriaBatch(asLedger(target), loaded.doc, items, date, quotedFile, criteriaArchiveReader());
    return batch.refusals.length === 0 ? batch.candidate : undefined;
  });
  return { logical, lines, frames, report, jsonItems, unchanged, refusals, snapshot, archiveSnapshot, archiveName, prove };
}

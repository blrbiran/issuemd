import {
  framesAfterAppend, prepareArchiveForSelection, serializeArchiveFrame,
  type ArchiveRead, type FrameInput, type ParsedArchive, type PreparedArchive,
} from "./archive-file.js";
import type { CriteriaManifestItem } from "./body-manifest.js";
import { inventoryCloseNotes } from "./close-notes.js";
import {
  applySectionRun, closeNoteMoveProblem, conservationProblem,
  planSectionMove, reuseSectionRun, sectionSwaps,
} from "./compaction.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { planCriteriaMove, type PlannedCriteriaMove } from "./criteria-source.js";
import { uniqueSectionHeading } from "./drop.js";
import { joinDocument, type Document } from "./io.js";
import { archivedPointers, inPlaceMarkers, parseLedger } from "./ledger.js";
import { claimedFrameIdentities, claimedFrameIdentitiesFrom } from "./ledger-check.js";

/**
 * Every pointer and marker that relies on the archive file, in the shape
 * `prepareArchive` takes: 附录 body/criteria pointers, in-place markers (kept
 * bodies included) and moved close notes (keyed `ID.N`).
 */
export function reliedPointers(ledger: ReturnType<typeof parseLedger>): { kind: string; id: string; sha16: string }[] {
  const notePointers = ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))
    ? inventoryCloseNotes(ledger).pointers.map(({ key, sha16 }) => ({ kind: "close-note", id: key, sha16 }))
    : [];
  return [...archivedPointers(ledger), ...inPlaceMarkers(ledger), ...notePointers];
}

export type ReuseSnapshot = { prepared: PreparedArchive; frames: ParsedArchive["frames"]; claimed: Set<string> };

export function reuseSnapshot(path: string, ledger: ReturnType<typeof parseLedger>, includeAll = false): ReuseSnapshot | undefined {
  try {
    // The final prepare still validates all relied-on pointers. Only use this
    // early snapshot for choosing possible reuse and proving the split.
    const selection = prepareArchiveForSelection(path);
    if ("refusal" in selection) return;
    const { prepared, claimLines } = selection;
    const frames = prepared.current?.parsed.frames ?? [];
    if (!includeAll && !frames.some(({ kind }) => kind === "evidence" || kind === "section")) return;
    const claimed = claimLines ? claimedFrameIdentitiesFrom(ledger, frames, claimLines) : claimedFrameIdentities(ledger, frames);
    return { prepared, frames, claimed };
  } catch { /* the final prepare reports the original archive failure */ }
  return undefined;
}

export function reuseAfter(snapshot: ReuseSnapshot, frames: FrameInput[]): ParsedArchive["frames"] {
  return framesAfterAppend(snapshot.prepared, frames);
}

export function uniqueArchiveClaims(ledger: ReturnType<typeof parseLedger>): boolean {
  const seen = new Set<string>();
  for (const { kind, id, sha16 } of reliedPointers(ledger)) {
    const key = `${kind}\0${id}\0${sha16}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function reuseReport(shas: readonly string[]): string {
  return shas.map(sha => `reused unclaimed frame sha256 ${sha}\n`).join("");
}

/**
 * The manifest items applied in order on one in-memory ledger (shared by
 * `close --criteria-manifest` and `compact`). Every refused item is listed;
 * ids already moved are `unchanged`. `candidate` is the last move's lines.
 */
export function planCriteriaBatch(
  ledger: ReturnType<typeof parseLedger>, doc: Document, items: CriteriaManifestItem[], date: string,
  quotedFile: string, readArchive: () => ArchiveRead | undefined,
) {
  const moves: PlannedCriteriaMove[] = [];
  const refusals: { line: string; code: number }[] = [];
  const unchanged: string[] = [];
  // Each move plans on the previous move's candidate, so its record lines are
  // in that intermediate text. Report the lines of the ledger the user is
  // reviewing instead (#236).
  const original = inventoryCriteriaItemsRecords(ledger).records;
  for (const item of items) {
    let planned = planCriteriaMove(ledger, item.id, item.summary, date, quotedFile, readArchive);
    if ("error" in planned) {
      refusals.push({ line: planned.error, code: planned.code });
      continue;
    }
    if ("unchanged" in planned) {
      unchanged.push(item.id);
      continue;
    }
    const at = planned.record && original.find((record) => record.id === item.id);
    if (at) planned = { ...planned, record: { start: at.start, end: at.end } };
    moves.push(planned);
    ledger = parseLedger(joinDocument(planned.candidate, doc));
  }
  return { moves, refusals, unchanged, ledger, candidate: moves.at(-1)?.candidate };
}

type SectionCandidateResult =
  | { error: string; code: number; candidates?: string[]; none?: undefined }
  | { none: string }
  | {
    none?: undefined;
    section: Extract<ReturnType<typeof planSectionMove>, { section: unknown }>["section"];
    run: NonNullable<Extract<ReturnType<typeof planSectionMove>, { section: unknown }>["run"]>;
    frames: FrameInput[];
    candidate: string[];
    restoredAt: { pointerLine: number; payload: string[] }[];
    report: string;
    item: { level: number; [key: string]: unknown };
    sourcePointers: { key: string; sha16: string }[];
    reused: string[];
  };

/**
 * One section move on `lines` (shared by `section --to-archive` and
 * `compact`): the frame, the candidate, where its pointer block lands (for
 * the conservation proof), the preview text and the `--json` item. `none`
 * says there is nothing after the section's pointer blocks to move.
 */
export function planSectionCandidate(ledger: ReturnType<typeof parseLedger>, lines: string[], title: string, occurrence: number | undefined, date: string, snapshot?: ReuseSnapshot, allowSplit = true): SectionCandidateResult {
  const plan = planSectionMove(ledger, title, occurrence);
  if ("error" in plan) return plan;
  const { section, run, refs } = plan;
  if (plan.identical) {
    return { none: `section "${section.title}": nothing moved: the text after its pointer blocks is ${plan.identical}; delete the copy by hand, or leave it\n` };
  }
  if (!run) return { none: `section "${section.title}": nothing after its pointer blocks to move\n` };
  if (snapshot && !plan.pointers.length && !uniqueSectionHeading(ledger, section) &&
      snapshot.frames.some(frame => frame.kind === "section" && frame.key === run.key && frame.sha256 === run.sha256)) {
    return { error: `section "${section.title}": cannot attribute the identical archive frame to one of the duplicate headings; distinguish their titles and preview again`, code: 3 };
  }
  const label = run.k === 1 ? "外移记录" : `外移记录 ${run.k}`;
  const bytes = Buffer.byteLength(run.payload.join("\n"), "utf8");
  const report = `section "${section.title}": move L${run.from + 1}–L${run.to} (${run.payload.length} lines, ${bytes.toLocaleString("en-US")} bytes) as **${label}**\n` +
    (refs.issues.length ? `issue references in it: ${refs.issues.map((id) => `#${id}`).join(", ")}\n` : "") +
    (refs.guide.length ? `guide references: ${refs.guide.map((line) => `L${line}`).join(", ")} (the heading stays, so they still resolve)\n` : "");
  const runs = snapshot && allowSplit ? reuseSectionRun(ledger, plan, snapshot.frames, snapshot.claimed) : [run];
  const frames: FrameInput[] = runs.map(({ key, payload }) => ({ kind: "section", key, date, payload, title: section.title }));
  try {
    frames.forEach(serializeArchiveFrame);
  } catch (error) {
    return { error: `section "${section.title}" (L${section.from}) cannot become an archive frame: ${(error as Error).message}`, code: 2 as const };
  }
  let candidate = lines;
  for (const part of [...runs].reverse()) candidate = applySectionRun(candidate, part);
  let shift = 0;
  let restoredAt = runs.map(part => {
    const pointerLine = part.from + part.pointer.length + shift;
    shift += part.pointer.length - part.payload.length;
    return { pointerLine, payload: part.payload };
  });
  const reused = runs.filter(part => part.reused).map(part => part.sha256);
  const parsed = parseLedger(candidate.join("\n"));
  const fallbackOrRefuse = () => reused.length
    ? planSectionCandidate(ledger, lines, title, occurrence, date, snapshot, false)
    : { error: `section "${section.title}" cannot name unique, readable archive frames`, code: 3 as const };
  if (!uniqueArchiveClaims(parsed)) return fallbackOrRefuse();
  if (snapshot) {
    const next = reuseAfter(snapshot, frames);
    const swaps = sectionSwaps(parsed, `${"#".repeat(section.level)} ${section.title}`, occurrence, next, "section --to-archive");
    const selected = new Set(restoredAt.map(({ pointerLine }) => pointerLine));
    if ("error" in swaps) return fallbackOrRefuse();
    const proven = swaps.swaps.filter(swap => selected.has(swap.marker + 1))
      .map(swap => ({ pointerLine: swap.marker + 1, payload: swap.frame.payload }));
    if (proven.length !== selected.size || conservationProblem(lines, candidate, proven, "section")) return fallbackOrRefuse();
    restoredAt = proven;
  }
  const item = { title: section.title, level: section.level, key: runs[0]!.key, from: run.from + 1, to: run.to, lines: run.payload.length, bytes, sha256: run.sha256, k: run.k, refs,
    ...(reused.length ? { runs: runs.map(({ from, to, sha256, reused }) => ({ from: from + 1, to, sha256, reused: !!reused })) } : {}) };
  return { section, run, frames, candidate, restoredAt, report: report + reuseReport(reused), item, reused,
    sourcePointers: plan.pointers.map(({ key, sha16 }) => ({ key, sha16 })) };
}

/** One part of a compaction, kept for the inverse proof before taking the lock. */
export type CompactStep =
  | { kind: "criteria"; before: string[] }
  | { kind: "section" | "evidence"; before: string[]; restored: { pointerLine: number; payload: string[] }[] }
  | { kind: "close-note"; before: string[]; frames: FrameInput[] };

/**
 * The whole-run proof (round 37 §10): undo the parts in reverse order — each
 * pointer block put back by position, the criteria part re-planned from its
 * input — and require every intermediate ledger, and finally the original,
 * byte for byte.
 */
export function compactConservation(
  steps: CompactStep[],
  original: string[],
  final: string[],
  criteriaFrom: (lines: string[]) => string[] | undefined,
): string | undefined {
  let current = final;
  for (let at = steps.length - 1; at >= 0; at--) {
    const step = steps[at]!;
    const target = at === 0 ? original : step.before;
    if (step.kind === "criteria") {
      const replanned = criteriaFrom(target);
      if (!replanned || replanned.length !== current.length || replanned.some((line, index) => line !== current[index])) {
        return "conservation check failed: the criteria part no longer reproduces from the ledger";
      }
    } else if (step.kind === "close-note") {
      const problem = closeNoteMoveProblem(target, current, step.frames);
      if (problem) return `conservation check failed (close notes): ${problem}`;
    } else {
      const problem = conservationProblem(target, current, step.restored, step.kind);
      if (problem) return `conservation check failed (${step.kind}): ${problem}`;
    }
    current = target;
  }
  return undefined;
}

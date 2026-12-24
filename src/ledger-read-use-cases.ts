import { dirname } from "node:path";
import { realpathSync } from "node:fs";
import type { ArchiveRead, SiblingScan } from "./archive-file.js";
import type { CheckFrameSource } from "./archive-check-facts.js";
import { IndexFallback } from "./archive-index-source.js";
import { type CheckScope, checkLedgerWithIndex, checkParsedLedger, missingIdsNotes } from "./ledger-check.js";
import { movedRows } from "./archived-row.js";
import type { LedgerDocument } from "./ledger-document.js";
import { closeNoteScope } from "./ledger-read.js";
import type { ReadBodyScan } from "./parse-index.js";
import { parseId, spanCovers } from "./issue-id.js";

type Ledger = ReturnType<LedgerDocument["parsed"]>;
type CheckOptions = NonNullable<Parameters<typeof checkParsedLedger>[2]>;
type CheckReport = ReturnType<typeof checkParsedLedger>;
type LedgerInspection = { ledger: Ledger; archive?: ArchiveRead; archiveSource?: CheckFrameSource; siblings?: SiblingScan; report: CheckReport; notes: string[] };

type CheckInput = Pick<CheckOptions, "strict" | "verifyCommits"> & {
  readArchive: () => ArchiveRead | undefined;
  /** Streamed facts for the CLI check path; when present it replaces readArchive. */
  withSource?: <T>(consume: (source: CheckFrameSource) => T) => { name: string; value: T; problem?: string; foreign?: true } | { name?: string; problem?: string; missing?: true; foreign?: true; siblings?: CheckFrameSource["siblings"]; siblingsDir?: string };
  bodySizeAdvice?: (ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => CheckOptions["bodySizeAdvice"];
  /** The deferred variant; see `Options.bodySizeAdviceWithBaseline`. */
  bodySizeAdviceWithBaseline?: (ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => CheckOptions["bodySizeAdviceWithBaseline"];
};

export function inspectLedger(document: LedgerDocument, file: string, input: CheckInput): LedgerInspection {
  const ledger = document.parsed();
  const common = { strict: input.strict, verifyCommits: input.verifyCommits, proseRepairFile: file };
  if (file !== "-" && input.withSource) {
    const read = input.withSource((source) => checkParsedLedger(ledger, file, {
      ...common,
      bodySizeAdvice: input.bodySizeAdvice?.(ledger, document.raw, undefined),
      bodySizeAdviceWithBaseline: input.bodySizeAdviceWithBaseline?.(ledger, document.raw, undefined),
      archiveSource: source,
      includeUnclaimedFrames: true,
      exportDir: dirname(realpathSync(file)),
    }));
    if ("value" in read) {
      const report = read.value;
      const archive: ArchiveRead | undefined = read.problem !== undefined || read.name !== undefined ? {
        ...(read.name !== undefined ? { name: read.name } : {}),
        ...(read.problem !== undefined ? { problem: read.problem } : {}),
        ...(read.foreign ? { foreign: true as const } : {}),
      } : undefined;
      return { ledger, ...(archive ? { archive } : {}), report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
    }
    const archive: ArchiveRead = {
      ...(read.name !== undefined ? { name: read.name } : {}),
      ...(read.problem !== undefined ? { problem: read.problem } : {}),
      ...(read.missing ? { missing: true as const } : {}),
      ...(read.foreign ? { foreign: true as const } : {}),
      ...(read.siblings !== undefined ? { siblings: [...read.siblings] as ArchiveRead["siblings"] } : {}),
      ...(read.siblingsDir !== undefined ? { siblingsDir: read.siblingsDir } : {}),
    };
    const siblings = archive.siblings && archive.siblingsDir ? { dir: archive.siblingsDir, archives: archive.siblings } : undefined;
    const report = checkParsedLedger(ledger, file, {
      ...common,
      bodySizeAdvice: input.bodySizeAdvice?.(ledger, document.raw, siblings),
      bodySizeAdviceWithBaseline: input.bodySizeAdviceWithBaseline?.(ledger, document.raw, siblings),
      archive,
      includeUnclaimedFrames: true,
      exportDir: dirname(realpathSync(file)),
    });
    return { ledger, archive, siblings, report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
  }
  const archive = file === "-" ? undefined : input.readArchive();
  const siblings = archive?.siblings && archive.siblingsDir ? { dir: archive.siblingsDir, archives: archive.siblings } : undefined;
  const report = checkParsedLedger(ledger, file, {
    ...common,
    bodySizeAdvice: file === "-" ? undefined : input.bodySizeAdvice?.(ledger, document.raw, siblings),
    bodySizeAdviceWithBaseline: file === "-" ? undefined : input.bodySizeAdviceWithBaseline?.(ledger, document.raw, siblings),
    ...(archive ? { archive, includeUnclaimedFrames: true } : {}),
    exportDir: file === "-" ? undefined : dirname(realpathSync(file)),
  });
  return { ledger, archive, siblings, report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
}

function needsArchivedNoteDiagnostics(document: LedgerDocument, selection?: string): boolean {
  if (!document.parsed().lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))) return false;
  if (selection == null) return true;
  const index = document.index();
  const found = index.findRow(selection);
  if (!found) return false;
  const scope = closeNoteScope(found);
  return index.closeNotes().pointers.some(({ id }) => {
    const owner = parseId(id);
    return owner != null && scope.some((span) => spanCovers(span, owner));
  });
}

export function issueReadDiagnostics(
  document: LedgerDocument,
  file: string,
  readArchive?: () => ArchiveRead | undefined,
  selection?: string,
  scanBody?: ReadBodyScan,
  readSource?: () => CheckFrameSource | undefined,
  scope: CheckScope = "full",
): CheckReport {
  // Round 72: a read view asks only for what it prints. The narrow scopes
  // apply where no archive is read; the archive paths below stay full.
  // Without a selection the counts are printed, and moved rows are in them (round 32).
  const countsMoved = selection == null && readArchive !== undefined && movedRows(document.parsed()).size > 0;
  if (!countsMoved && !needsArchivedNoteDiagnostics(document, selection)) {
    return checkLedgerWithIndex(document.parsed(), file, {}, scanBody, scope);
  }
  // Round 61: try the verified index source first; any doubt reruns the whole
  // diagnostic on the buffered read, which is the pre-round-61 behavior.
  if (readSource) {
    try {
      const source = readSource();
      if (source) return checkLedgerWithIndex(document.parsed(), file, { archiveSource: source }, scanBody);
    } catch (error) {
      if (!(error instanceof IndexFallback)) throw error;
    }
  }
  if (!readArchive) return checkLedgerWithIndex(document.parsed(), file, {}, scanBody, scope);
  const archive = readArchive() ?? { problem: "the ledger was read from stdin, so its archive file cannot be located" };
  return checkLedgerWithIndex(document.parsed(), file, { archive }, scanBody);
}

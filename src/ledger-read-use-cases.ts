import { dirname } from "node:path";
import { realpathSync } from "node:fs";
import type { ArchiveCheckRead, ArchiveRead, SiblingScan } from "./archive-file.js";
import type { CheckFrameSource } from "./archive-check-facts.js";
import { checkLedgerWithIndex, checkParsedLedger, missingIdsNotes } from "./ledger-check.js";
import type { LedgerDocument } from "./ledger-document.js";
import { closeNoteScope } from "./ledger-read.js";
import type { ReadBodyScan } from "./parse-index.js";
import { parseId, spanCovers } from "./issue-id.js";

type Ledger = ReturnType<LedgerDocument["parsed"]>;
type CheckOptions = NonNullable<Parameters<typeof checkParsedLedger>[2]>;
type CheckReport = ReturnType<typeof checkParsedLedger>;
type LedgerInspection = { ledger: Ledger; archive?: ArchiveCheckRead; archiveSource?: CheckFrameSource; siblings?: SiblingScan; report: CheckReport; notes: string[] };

type CheckInput = Pick<CheckOptions, "strict" | "verifyCommits"> & {
  readArchive: () => ArchiveCheckRead | undefined;
  /** Streamed facts for the CLI check path; when present it replaces readArchive. */
  withSource?: <T>(consume: (source: CheckFrameSource) => T) => { name: string; value: T; problem?: string; foreign?: true } | { name?: string; problem?: string; missing?: true; foreign?: true; ledgerName?: string; siblings?: CheckFrameSource["siblings"]; siblingsDir?: string };
  bodySizeAdvice: (ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => CheckOptions["bodySizeAdvice"];
};

export function inspectLedger(document: LedgerDocument, file: string, input: CheckInput): LedgerInspection {
  const ledger = document.parsed();
  if (file !== "-" && input.withSource) {
    const read = input.withSource((source) => checkParsedLedger(ledger, file, {
      strict: input.strict,
      bodySizeAdvice: input.bodySizeAdvice(ledger, document.raw, undefined),
      verifyCommits: input.verifyCommits,
      archiveSource: source,
      includeUnclaimedFrames: true,
      expungeTargetDir: dirname(realpathSync(file)),
    }));
    if ("value" in read) {
      const report = read.value;
      const archive: ArchiveCheckRead | undefined = read.problem !== undefined || read.name !== undefined ? {
        ...(read.name !== undefined ? { name: read.name } : {}),
        ...(read.problem !== undefined ? { problem: read.problem } : {}),
        ...(read.foreign ? { foreign: true as const } : {}),
      } : undefined;
      return { ledger, ...(archive ? { archive } : {}), report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
    }
    const archive: ArchiveCheckRead = {
      ...(read.name !== undefined ? { name: read.name } : {}),
      ...(read.problem !== undefined ? { problem: read.problem } : {}),
      ...(read.missing ? { missing: true as const } : {}),
      ...(read.foreign ? { foreign: true as const } : {}),
      ...(read.ledgerName !== undefined ? { ledgerName: read.ledgerName } : {}),
      ...(read.siblings !== undefined ? { siblings: [...read.siblings] as ArchiveCheckRead["siblings"] } : {}),
      ...(read.siblingsDir !== undefined ? { siblingsDir: read.siblingsDir } : {}),
    };
    const siblings = archive.siblings && archive.siblingsDir ? { dir: archive.siblingsDir, archives: archive.siblings } : undefined;
    const report = checkParsedLedger(ledger, file, {
      strict: input.strict,
      bodySizeAdvice: input.bodySizeAdvice(ledger, document.raw, siblings),
      verifyCommits: input.verifyCommits,
      archive,
      includeUnclaimedFrames: true,
      expungeTargetDir: dirname(realpathSync(file)),
    });
    return { ledger, archive, siblings, report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
  }
  const archive = file === "-" ? undefined : input.readArchive();
  const siblings = archive?.siblings && archive.siblingsDir ? { dir: archive.siblingsDir, archives: archive.siblings } : undefined;
  const report = checkParsedLedger(ledger, file, {
    strict: input.strict,
    bodySizeAdvice: file === "-" ? undefined : input.bodySizeAdvice(ledger, document.raw, siblings),
    verifyCommits: input.verifyCommits,
    ...(archive ? { archive, includeUnclaimedFrames: true } : {}),
    expungeTargetDir: file === "-" ? undefined : dirname(realpathSync(file)),
  });
  return { ledger, archive, siblings, report, notes: [...missingIdsNotes(ledger), ...(report.notes ?? [])] };
}

function closeNoteArchiveForDiagnostics(
  document: LedgerDocument, readArchive: () => ArchiveRead | undefined, selection?: string,
): ArchiveRead | undefined {
  if (!document.parsed().lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))) return undefined;
  if (selection != null) {
    const index = document.index();
    const found = index.findRow(selection);
    if (!found) return undefined;
    const scope = closeNoteScope(found);
    const hasPointer = index.closeNotes().pointers.some(({ id }) => {
      const owner = parseId(id);
      return owner != null && scope.some((span) => spanCovers(span, owner));
    });
    if (!hasPointer) return undefined;
  }
  return readArchive() ?? { problem: "the ledger was read from stdin, so its archive file cannot be located" };
}

export function issueReadDiagnostics(
  document: LedgerDocument, file: string, readArchive?: () => ArchiveRead | undefined, selection?: string, scanBody?: ReadBodyScan,
): CheckReport {
  const archive = readArchive && closeNoteArchiveForDiagnostics(document, readArchive, selection);
  return checkLedgerWithIndex(document.parsed(), file, { archive }, scanBody);
}

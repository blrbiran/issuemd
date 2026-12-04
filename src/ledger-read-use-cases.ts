import { dirname } from "node:path";
import { realpathSync } from "node:fs";
import type { ArchiveCheckRead, ArchiveRead, SiblingScan } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { checkParsedLedger, missingIdsNotes } from "./ledger-check.js";
import type { LedgerDocument } from "./ledger-document.js";
import { closeNoteScope, findRow } from "./ledger-read.js";
import { parseId, spanCovers } from "./issue-id.js";

type Ledger = ReturnType<LedgerDocument["parsed"]>;
type CheckOptions = NonNullable<Parameters<typeof checkParsedLedger>[2]>;
type CheckReport = ReturnType<typeof checkParsedLedger>;
type LedgerInspection = { ledger: Ledger; archive?: ArchiveCheckRead; siblings?: SiblingScan; report: CheckReport; notes: string[] };

type CheckInput = Pick<CheckOptions, "strict" | "verifyCommits"> & {
  readArchive: () => ArchiveCheckRead | undefined;
  bodySizeAdvice: (ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => CheckOptions["bodySizeAdvice"];
};

export function inspectLedger(document: LedgerDocument, file: string, input: CheckInput): LedgerInspection {
  const ledger = document.parsed();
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
  ledger: Ledger, readArchive: () => ArchiveRead | undefined, selection?: string,
): ArchiveRead | undefined {
  if (!ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))) return undefined;
  if (selection != null) {
    const found = findRow(ledger, selection);
    if (!found) return undefined;
    const scope = closeNoteScope(found);
    const hasPointer = inventoryCloseNotes(ledger).pointers.some(({ id }) => {
      const owner = parseId(id);
      return owner != null && scope.some((span) => spanCovers(span, owner));
    });
    if (!hasPointer) return undefined;
  }
  return readArchive() ?? { problem: "the ledger was read from stdin, so its archive file cannot be located" };
}

export function issueReadDiagnostics(ledger: Ledger, file: string, readArchive?: () => ArchiveRead | undefined, selection?: string): CheckReport {
  return checkParsedLedger(ledger, file, { archive: readArchive && closeNoteArchiveForDiagnostics(ledger, readArchive, selection) });
}

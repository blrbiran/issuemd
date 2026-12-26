import { lostRecordLines, type parseLedger } from "./ledger.js";
import { indexFrameLookup, type ArchiveRead } from "./archive-file.js";
import { IdSet, parseId } from "./issue-id.js";
import { archivedIssueOwners } from "./issue-allocation.js";
import { checkParsedLedger } from "./ledger-check.js";
import { archiveReservationFactsOf, referenceCeiling, reservesProseAt } from "./ledger-search.js";
import { issueArchiveHistoryProblem, reliedPointers } from "./archive-claims.js";

type Ledger = ReturnType<typeof parseLedger>;

/**
 * What `check` sees of the ledger with its companion, or why the archived
 * history is incomplete: then an id that looks unused may only be one the
 * unreadable part accounts for. Both ways to dispose of a gap ask this first.
 */
export function completeHistory(ledger: Ledger, file: string, archive: ArchiveRead): { problem: string } | { report: ReturnType<typeof checkParsedLedger>; problem?: undefined } {
  const parsed = archive.parsed;
  if ((archive.problem && !archive.missing) || (parsed && (parsed.problems.length || parsed.tornTail != null))) {
    return { problem: "cannot prove unused ids with unreadable or damaged archive history; restore it first" };
  }
  // The fact, not the code check gives it: a companion that is away is only advisory there, and proves nothing here.
  if (archive.missing && reliedPointers(ledger).length > 0) {
    return { problem: `cannot prove unused ids without the companion: ${archive.problem ?? "it is not beside the ledger"}, and it may account for them (W294)` };
  }
  const report = checkParsedLedger(ledger, file, { archive });
  return report.warnings.some(({ code }) => code === "W277" || code === "W278")
    ? { problem: "cannot prove unused ids without a complete archive; inspect W277/W278" } : { report };
}

/** Structural and content evidence, not a claim about erased external history. */
export function checkGapArchive(ledger: Ledger, file: string, archive: ArchiveRead) {
  const parsed = archive.parsed;
  // Reuse asks for more than retirement: a recorded loss may have held the id.
  if (parsed?.duplicates || lostRecordLines(ledger).length) {
    return { problem: "cannot prove unused ids with duplicated or recorded missing archive history; restore it first" };
  }
  const history = completeHistory(ledger, file, archive);
  if (history.problem !== undefined) return { problem: history.problem };
  const { report } = history;
  const frames = parsed?.frames ?? [];
  const lookup = indexFrameLookup({ frames });
  const problem = issueArchiveHistoryProblem(reliedPointers(ledger), (kind, key, sha16) => {
    const found = lookup(kind, key, sha16);
    return "ambiguous" in found ? { ambiguous: found.ambiguous.length } : found;
  }, (frame) => frame.payload);
  if (problem) return { problem };
  const facts = archiveReservationFactsOf(frames, ({ payload }) => payload, ledger.statuses.classOf);
  const owners = archivedIssueOwners(frames);
  const ceiling = referenceCeiling(ledger);
  const referenced = new Set(facts.prose.filter((ref) => reservesProseAt(ref, ceiling)).map(({ id }) => parseId(id)?.start));
  const cited = new IdSet(facts.cited.flatMap(({ ids }) => ids));
  return {
    missing: new Set(report.warnings.find(({ code }) => code === "W282")?.missingIds ?? []),
    reserves(id: number, includeProse: boolean) {
      return owners.has(String(id)) || cited.has({ start: id, end: id, suffix: "" }) || (includeProse && referenced.has(id));
    },
  };
}

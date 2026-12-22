import { lostRecordLines, type parseLedger } from "./ledger.js";
import { indexFrameLookup, type ArchiveRead } from "./archive-file.js";
import { IdSet, parseId } from "./issue-id.js";
import { archivedIssueOwners } from "./issue-allocation.js";
import { checkParsedLedger } from "./ledger-check.js";
import { archiveReservationFactsOf, referenceCeiling, reservesProseAt } from "./ledger-search.js";
import { issueArchiveHistoryProblem, reliedPointers } from "./archive-claims.js";

type Ledger = ReturnType<typeof parseLedger>;

/** Structural and content evidence, not a claim about erased external history. */
export function checkGapArchive(ledger: Ledger, file: string, archive: ArchiveRead) {
  const parsed = archive.parsed;
  if ((archive.problem && !archive.missing) || (parsed && (parsed.problems.length || parsed.duplicates || parsed.tornTail != null)) || lostRecordLines(ledger).length) {
    return { problem: "cannot prove unused ids with unreadable, damaged or recorded missing archive history; restore it first" };
  }
  const report = checkParsedLedger(ledger, file, { archive });
  if (report.warnings.some(({ code }) => code === "W277" || code === "W278")) {
    return { problem: "cannot prove unused ids without a complete archive; inspect W277/W278" };
  }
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

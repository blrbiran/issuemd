import { archivedPointers, lostRecordLines, type parseLedger } from "./ledger.js";
import { indexFrameLookup, type ArchiveRead } from "./archive-file.js";
import { frameIssueId, IdSet, parseId } from "./issue-id.js";
import { checkParsedLedger } from "./ledger-check.js";
import { archiveReservationFactsOf, referenceCeiling, reservesProseAt } from "./ledger-search.js";
import { resolveBodyEvidence } from "./archived-body-claims.js";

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
  const byPointer = (kind: string, id: string, sha16: string) => {
    const found = lookup(kind, id, sha16);
    return "frame" in found ? found.frame : undefined;
  };
  for (const { kind, id, sha16 } of archivedPointers(ledger)) {
    if (kind !== "body") continue;
    const body = byPointer(kind, id, sha16);
    if (!body) return { problem: `no unique archive body for #${id} (W278)` };
    const checked = resolveBodyEvidence(id, body.payload, (owner, sha) => byPointer("evidence", owner, sha), true);
    if ("problem" in checked) return { problem: checked.problem.replace(/; (?:restore the evidence before exporting|repair it before expunging)$/u, "") };
  }
  const facts = archiveReservationFactsOf(frames, ({ payload }) => payload, ledger.statuses.classOf);
  const owners = new Set<number>();
  for (const { kind, key } of frames) {
    const owner = frameIssueId(kind, key);
    if (owner) owners.add(owner.base);
  }
  const ceiling = referenceCeiling(ledger);
  const referenced = new Set(facts.prose.filter((ref) => reservesProseAt(ref, ceiling)).map(({ id }) => parseId(id)?.start));
  const cited = new IdSet(facts.cited.flatMap(({ ids }) => ids));
  return {
    missing: new Set(report.warnings.find(({ code }) => code === "W282")?.missingIds ?? []),
    reserves(id: number, includeProse: boolean) {
      return owners.has(id) || cited.has({ start: id, end: id, suffix: "" }) || (includeProse && referenced.has(id));
    },
  };
}

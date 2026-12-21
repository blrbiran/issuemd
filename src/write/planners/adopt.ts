/**
 * `adopt` (round 73 Task 12): migrate an old ledger to the canonical format.
 * It has no commit gate (spec §13 B3/I10): the planner proves the converted
 * ledger itself and refuses on any error it still has, with line numbers
 * mapped back to the source. The executor prints the report on stdout and
 * writes `--report` after the ledger, and on a preview too.
 */
import { err, type CliResult } from "../../cli-result.js";
import { joinDocument } from "../../io.js";
import { parseId } from "../../issue-id.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { closeNotesPreserved } from "../../close-note-protection.js";
import { allocatedMax, expungedIds, highWaterRecords, skippedIds, validateSerializedArchive, parseLedger, sectionName, type Diagnostic } from "../../ledger.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { inventoryExpungeTo } from "../../expunge-to.js";
import { lostArchiveMarkers, markerLossRefusal } from "../../marker-guard.js";
import { adopt, mergedInput, reclassHint, type Decision, type StatusClasses } from "../../adopt.js";
import type { Planner } from "../types.js";
import { renderLedgerArgument } from "../../cli-text.js";

type AdoptInput = { report?: string; statusClasses?: StatusClasses };

export const planAdopt: Planner<AdoptInput> = (snap, { report: reportPath, statusClasses }) => {
  const { file } = snap;
  const { loaded, ledger: input } = snap.source;
  /** Run one stage of the conversion; its typed throws are refusals (usage: 2, otherwise 3). */
  const attempt = <T>(stage: () => T): T | CliResult => {
    try { return stage(); } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "usage" && code !== "no-rows" && code !== "lost-content") throw error;
      return err(`issuemd adopt: ${(error as Error).message}\n`, code === "usage" ? 2 : 3);
    }
  };
  // Round 12 §6 B1: merge duplicate sections first; every invariant below is proven against
  // the merged ledger, so a merge is not taken for lost notes, proofs or markers.
  const merged = attempt(() => mergedInput(input));
  if ("code" in merged) return merged;
  const sourceLedger = merged.ledger;
  const sourceNotes = inventoryCloseNotes(sourceLedger);
  // `source.errors` checks the ledger only now (the adopt open checks lazily).
  const sourceErrors = sourceLedger === input ? snap.source.errors : checkParsedLedger(sourceLedger, "").errors;
  if ((sourceNotes.notes.length > 0 || sourceNotes.problems.length > 0 || sourceNotes.reservedIds.length > 0) && sourceErrors.length > 0) {
    return err("issuemd adopt: the source ledger has structural errors; fix the structure before migrating close notes\n", 3);
  }
  if (reportPath != null) {
    const refused = snap.peek(reportPath, { reportTarget: true });
    if (refused) return err(`issuemd adopt: refusing --report '${reportPath}': ${refused}\n`, 2);
  }
  const result = attempt(() => adopt(loaded.doc.text, input, { ...(statusClasses ? { statusClasses } : {}), merged }));
  if ("code" in result) return result;
  if (result.lines.some((line) => line.includes("\r"))) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const target = joinDocument(result.lines, loaded.doc);
  if (/\r(?!\n)/.test(target)) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const convertedLedger = parseLedger(target);
  const sourceExports = inventoryExpungeTo(sourceLedger);
  const convertedExports = inventoryExpungeTo(convertedLedger);
  const sourceProofs = sourceExports.proofRoutes;
  const convertedProofs = convertedExports.proofRoutes;
  if (sourceProofs.size !== convertedProofs.size || [...sourceProofs].some(([id, { owner, path, sha256 }]) => {
    const same = convertedProofs.get(id);
    return !same || same.owner !== owner || same.path !== path || same.sha256 !== sha256;
  })) return err("issuemd adopt: refusing to change or lose a required v2 export route\n", 3);
  const changed = target !== joinDocument(loaded.lines, loaded.doc);
  if (changed) {
    const retiredBefore = expungedIds(input), retiredAfter = expungedIds(convertedLedger);
    const skippedBefore = skippedIds(input), skippedAfter = skippedIds(convertedLedger);
    const originalExports = input === sourceLedger ? sourceExports : inventoryExpungeTo(input);
    const sameSet = <T>(left: ReadonlySet<T>, right: ReadonlySet<T>) =>
      left.size === right.size && [...left].every((item) => right.has(item));
    const legacyRoutes = ({ records }: typeof sourceExports) =>
      new Set(records.flatMap(({ ids, path }) => ids.map((id) => JSON.stringify([id, path]))));
    const hasNumberMarkers = highWaterRecords(input).length > 0 || retiredBefore.ids.size > 0 || skippedBefore.ids.size > 0;
    if ((hasNumberMarkers && allocatedMax(convertedLedger) < allocatedMax(input)) ||
        retiredBefore.problems.length || skippedBefore.problems.length || highWaterRecords(input).some(({ value }) => value === undefined) ||
        !sameSet(retiredBefore.ids, retiredAfter.ids) || !sameSet(retiredBefore.ownedIds, retiredAfter.ownedIds) ||
        !sameSet(skippedBefore.ids, skippedAfter.ids) || !sameSet(skippedBefore.hiddenIds, skippedAfter.hiddenIds) ||
        !sameSet(originalExports.proofRequired, convertedExports.proofRequired) ||
        !sameSet(legacyRoutes(originalExports), legacyRoutes(convertedExports))) {
      return err("issuemd adopt: refusing to change numbered preamble history; preserve the original records before converting\n", 3);
    }
  }
  if (changed && !closeNotesPreserved(sourceLedger, convertedLedger)) {
    return err("issuemd adopt: refusing to write; close note history would change or its boundaries are ambiguous\n", 3);
  }
  for (const id of changed ? sourceNotes.reservedIds : []) {
    const span = parseId(id)!;
    const owners = (ledger: ReturnType<typeof parseLedger>) => (["open", "closed"] as const).flatMap((table) =>
      ledger.rows[table].flatMap((row) => row.ids
        .filter((candidate) => candidate.suffix === span.suffix && candidate.start <= span.start && span.end <= candidate.end)
        .map(() => ({ row, table }))));
    const sourceOwners = owners(sourceLedger);
    const targetOwners = owners(convertedLedger);
    const unknown = sourceLedger.unreadable.some((row) => !row.ids || row.ids.some((candidate) => candidate.suffix === span.suffix && candidate.start <= span.start && span.end <= candidate.end));
    const identity = ({ row, table }: typeof sourceOwners[number]) => JSON.stringify([table, row.ids, row.status, row.priority, row.summary]);
    if (unknown || sourceOwners.length !== 1 || targetOwners.length !== 1 || identity(sourceOwners[0]!) !== identity(targetOwners[0]!)) {
      return err(`issuemd adopt: refusing ambiguous or changed close note owner #${id}\n`, 3);
    }
  }
  for (const { id, lines: payloadLines } of result.archivePayloads ?? []) {
    const invalid = validateSerializedArchive(convertedLedger, id, payloadLines);
    if (invalid) return err(`issuemd adopt: refusing v3 archive for #${id}: ${invalid}\n`, 3);
  }
  // adopt writes without gateCandidate, so it runs the marker guard itself
  // (spec §15.6; parked item 6): no evidence or section marker may be lost.
  const lostMarkers = lostArchiveMarkers(sourceLedger, convertedLedger);
  if (lostMarkers.length > 0) return markerLossRefusal(lostMarkers, undefined, sourceLedger);
  const checked = checkParsedLedger(convertedLedger, file);
  // Tables adopt keeps as text although they look like issue tables (W225):
  // say so, even when nothing else changes (#56/#57).
  const citedTables: Decision[] = checked.warnings
    .filter(({ code }) => code === "W225")
    .map(({ line }) => ({
      kind: "cited-table",
      line,
      message: "this table looks like an issue table but sits outside the ledger's table sections: kept as is, not migrated (W225); its ids are reserved, so new will not reuse them",
    }));
  // The report is also a file (--report): name the ledger as the caller did, never the placeholder.
  const changes = result.changes.map((change) => renderLedgerArgument(change, file, false));
  const report = renderAdoptReport(file, changes, [...result.decisions, ...citedTables], snap.dryRun, sectionName(convertedLedger, "statuses"));
  return {
    change: { candidate: result.lines },
    gate: {
      none: true,
      refuse: (candidate) => convertedErrors(candidate, loaded.lines, checked.errors, report),
      report,
      receipt: "adopted ledger",
      previewReceipt: "adopt ledger",
    },
    // The report is the point of a preview (review the decisions first), so
    // a preview writes it too; an apply writes it after the ledger, so a
    // failed conversion never leaves a report describing a write that did
    // not happen. It is never the ledger nor someone else's file (peeked above).
    ...(reportPath != null ? {
      files: [{
        phase: snap.dryRun ? "preview-too" as const : "after-ledger" as const,
        path: reportPath,
        content: report,
        failure: (error: unknown) => err(`issuemd adopt: cannot write --report: ${(error as Error).message}\n`, 2),
      }],
    } : {}),
  };
};

/** adopt's own last word on the converted ledger: any error refuses it. */
function convertedErrors(converted: readonly string[], source: readonly string[], after: readonly Diagnostic[], report: string): CliResult | undefined {
  if (after.length === 0) return undefined;
  // The converted text was never written, so its line numbers point at
  // nothing the user can open. Most lines are copied verbatim, so look each
  // one up in the source; say so plainly when it cannot be found.
  const located = after.map((diagnostic) => {
    const line = converted[diagnostic.line - 1];
    const at = line == null ? -1 : source.indexOf(line);
    const where = at >= 0 ? `source L${at + 1}` : "source line unknown";
    return `  ${where} (converted L${diagnostic.line})${diagnostic.id ? ` #${diagnostic.id}` : ""} ` +
      `${diagnostic.code}: ${diagnostic.message}`;
  });
  return err(
    `issuemd adopt: the converted ledger still has ${after.length} error(s); nothing written\n` +
      located.join("\n") + "\n" + report,
    3,
  );
}

const KEPT_KINDS = new Set<Decision["kind"]>(["cited-table", "kept-row", "foreign-section", "preamble", "orphan-body", "section-prose", "kept-section-text"]);

/** Round 11 §8 (D1, #429): the report is CLI prose, English for every ledger; quoted ledger words stay as written. */
function renderAdoptReport(file: string, changes: string[], decisions: Decision[], dryRun: boolean, statuses: string): string {
  const out = [`adopt: ${file}`, ""];
  out.push("Mechanical changes:");
  out.push(...(changes.length ? changes.map((change) => `  - ${change}`) : ["  (none)"]));
  const kept = decisions.filter((decision) => KEPT_KINDS.has(decision.kind));
  const defaults = decisions.filter((decision) => !KEPT_KINDS.has(decision.kind));
  const section = (title: string, list: Decision[]) => {
    out.push("", `${title} (${list.length}):`);
    if (list.length === 0) out.push("  (none)");
    const group = new Map<string, Decision[]>();
    for (const decision of list) {
      const entries = group.get(decision.kind) ?? [];
      entries.push(decision);
      group.set(decision.kind, entries);
    }
    for (const [kind, entries] of group) {
      out.push(`  ${kind} x${entries.length}`);
      for (const decision of entries) {
        const id = decision.id ? ` #${decision.id}` : "";
        const pair = decision.table != null
          ? `\n      table: ${decision.table}\n      body: ${decision.body ?? ""}`
          : "";
        // `L` is the output file; a decision with nothing left to point at in
        // the output falls back to the input coordinate, never a fake `L0`.
        const where = decision.line > 0
          ? `L${decision.line}`
          : decision.sourceLine != null ? `source L${decision.sourceLine}` : "L?";
        out.push(`    ${where}${id} ${decision.message}${decision.reclass ? reclassHint(file, decision.reclass, dryRun, statuses) : ""}${pair}`);
      }
    }
  };
  section("Kept as is", kept);
  section(dryRun ? "Defaults to review (written when applied)" : "Defaults to review (written)", defaults);
  return out.join("\n") + "\n";
}

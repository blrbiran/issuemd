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
import { validateSerializedArchive, parseLedger, type Diagnostic } from "../../ledger.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { inventoryExpungeTo } from "../../expunge-to.js";
import { lostArchiveMarkers, markerLossRefusal } from "../../marker-guard.js";
import { adopt, reclassHint, type Decision, type StatusClasses } from "../../adopt.js";
import type { Planner } from "../types.js";

type AdoptInput = { report?: string; statusClasses?: StatusClasses };

export const planAdopt: Planner<AdoptInput> = (snap, { report: reportPath, statusClasses }) => {
  const { file } = snap;
  const { loaded, ledger: sourceLedger } = snap.source;
  const sourceNotes = inventoryCloseNotes(sourceLedger);
  // `source.errors` checks the ledger only now (the adopt open checks lazily).
  if ((sourceNotes.notes.length > 0 || sourceNotes.problems.length > 0 || sourceNotes.reservedIds.length > 0) && snap.source.errors.length > 0) {
    return err("issuemd adopt: 源台账存在结构错误；请先修复结构，再迁移关闭复核记录\n", 3);
  }
  if (reportPath != null) {
    const refused = snap.peek(reportPath, { reportTarget: true });
    if (refused) return err(`issuemd adopt: refusing --report '${reportPath}': ${refused}\n`, 2);
  }

  let result;
  try {
    result = adopt(loaded.doc.text, sourceLedger, statusClasses ? { statusClasses } : {});
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "usage") return err(`issuemd adopt: ${(error as Error).message}\n`, 2);
    if (code === "no-rows" || code === "lost-content") {
      return err(`issuemd adopt: ${(error as Error).message}\n`, 3);
    }
    throw error;
  }
  if (result.lines.some((line) => line.includes("\r"))) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const target = joinDocument(result.lines, loaded.doc);
  if (/\r(?!\n)/.test(target)) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const convertedLedger = parseLedger(target);
  const sourceProofs = inventoryExpungeTo(sourceLedger).proofRoutes;
  const convertedProofs = inventoryExpungeTo(convertedLedger).proofRoutes;
  if (sourceProofs.size !== convertedProofs.size || [...sourceProofs].some(([id, { owner, path, sha256 }]) => {
    const same = convertedProofs.get(id);
    return !same || same.owner !== owner || same.path !== path || same.sha256 !== sha256;
  })) return err("issuemd adopt: refusing to change or lose a required v2 export route\n", 3);
  if (target !== joinDocument(loaded.lines, loaded.doc) && !closeNotesPreserved(sourceLedger, convertedLedger)) {
    return err("issuemd adopt: refusing to write; close note history would change or its boundaries are ambiguous\n", 3);
  }
  for (const id of target === joinDocument(loaded.lines, loaded.doc) ? [] : inventoryCloseNotes(sourceLedger).reservedIds) {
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
      message: "这张表看起来像 issue 表，但不在台账表小节下：不迁移、原样保留（W225）；表里的编号已被占用，new 不会再发",
    }));
  const report = renderAdoptReport(file, result.changes, [...result.decisions, ...citedTables], snap.dryRun);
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

function renderAdoptReport(file: string, changes: string[], decisions: Decision[], dryRun = false): string {
  const out = [`adopt: ${file}`, ""];
  out.push("机械改动：");
  out.push(...(changes.length ? changes.map((change) => `  - ${change}`) : ["  （无）"]));
  const kept = decisions.filter((decision) => KEPT_KINDS.has(decision.kind));
  const defaults = decisions.filter((decision) => !KEPT_KINDS.has(decision.kind));
  const section = (title: string, list: Decision[]) => {
    out.push("", `${title}（${list.length}）：`);
    if (list.length === 0) out.push("  （无）");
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
          ? `\n      表: ${decision.table}\n      文: ${decision.body ?? ""}`
          : "";
        // `L` is the output file; a decision with nothing left to point at in
        // the output falls back to the input coordinate, never a fake `L0`.
        const where = decision.line > 0
          ? `L${decision.line}`
          : decision.sourceLine != null ? `源 L${decision.sourceLine}` : "L?";
        out.push(`    ${where}${id} ${decision.message}${decision.reclass ? reclassHint(file, decision.reclass, dryRun) : ""}${pair}`);
      }
    }
  };
  section("原样保留的内容", kept);
  section(dryRun ? "将按默认处理、请复核的决定（真实运行时会写入）" : "已按默认处理、请复核的决定（已写入）", defaults);
  return out.join("\n") + "\n";
}

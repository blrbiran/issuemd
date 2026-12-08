/**
 * `adopt`: migrate an old ledger to the canonical format. The only importer of `../adopt.js`.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { retryPreview } from "../cli-token.js";
import { loadWritable, previewReceipt, writeReceipt, lockedWrite, readOnlyRefusal, writeFailure, hardLinkNote } from "../cli-commit.js";
import { type RunContext, inputsRefusal, snapshotNote } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { lstatSync, realpathSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { joinDocument } from "../io.js";
import { parseId } from "../issue-id.js";
import { inventoryCloseNotes } from "../close-notes.js";
import { closeNotesPreserved } from "../close-note-protection.js";
import { validateSerializedArchive, parseLedger } from "../ledger.js";
import { checkLedger, checkParsedLedger } from "../ledger-check.js";
import { unifiedDiff } from "../write.js";
import { snapshotOf } from "../ledger-document.js";
import { COMMANDS } from "../cli-help.js";
import { err, CliResult } from "../cli-result.js";
import { lostArchiveMarkers, markerLossRefusal } from "../marker-guard.js";
import { adopt, Decision } from "../adopt.js";

export function cmdAdopt(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.adopt.usage}\n`, 2);
  }
  const loaded = loadWritable(context, file, v["if-unchanged"]);
  if ("code" in loaded) return loaded;
  const sourceLedger = parseLedger(loaded.doc.text);
  const sourceNotes = inventoryCloseNotes(sourceLedger);
  if ((sourceNotes.notes.length > 0 || sourceNotes.problems.length > 0 || sourceNotes.reservedIds.length > 0) && checkParsedLedger(sourceLedger, file).errors.length > 0) {
    return err("issuemd adopt: 源台账存在结构错误；请先修复结构，再迁移关闭复核记录\n", 3);
  }
  if (v.report != null) {
    const refused = reportTargetProblem(file, v.report);
    if (refused) return err(`issuemd adopt: refusing --report '${v.report}': ${refused}\n`, 2);
  }

  let result;
  try {
    result = adopt(loaded.doc.text);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "no-rows" || code === "lost-content") {
      return err(`issuemd adopt: ${(error as Error).message}\n`, 3);
    }
    throw error;
  }
  if (result.lines.some((line) => line.includes("\r"))) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const target = joinDocument(result.lines, loaded.doc);
  if (/\r(?!\n)/.test(target)) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const convertedLedger = parseLedger(target);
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
  if (lostMarkers.length > 0) return markerLossRefusal(file, lostMarkers, undefined, sourceLedger);
  const checked = checkLedger(target, file);
  const after = checked.errors;
  // Tables adopt keeps as text although they look like issue tables (W225):
  // say so, even when nothing else changes (#56/#57).
  const citedTables: Decision[] = checked.warnings
    .filter(({ code }) => code === "W225")
    .map(({ line }) => ({
      kind: "cited-table",
      line,
      message: "这张表看起来像 issue 表，但不在台账表小节下：不迁移、原样保留（W225）；表里的编号已被占用，new 不会再发",
    }));
  const report = renderAdoptReport(file, result.changes, [...result.decisions, ...citedTables], !!v["dry-run"]);
  if (after.length > 0) {
    // The converted text was never written, so its line numbers point at
    // nothing the user can open. Most lines are copied verbatim, so look each
    // one up in the source; say so plainly when it cannot be found.
    const located = after.map((diagnostic) => {
      const converted = result.lines[diagnostic.line - 1];
      const source = converted == null ? -1 : loaded.lines.indexOf(converted);
      const where = source >= 0 ? `source L${source + 1}` : "source line unknown";
      return `  ${where} (converted L${diagnostic.line})${diagnostic.id ? ` #${diagnostic.id}` : ""} ` +
        `${diagnostic.code}: ${diagnostic.message}`;
    });
    return err(
      `issuemd adopt: the converted ledger still has ${after.length} error(s); nothing written\n` +
        located.join("\n") + "\n" + report,
      3,
    );
  }
  const writeReport = (): CliResult | null => {
    if (v.report == null) return null;
    try {
      writeFileSync(v.report, report, { flag: "wx" });
      return null;
    } catch (error) {
      return err(`issuemd adopt: cannot write --report: ${(error as Error).message}\n`, 2);
    }
  };
  if (v["dry-run"]) {
    // The report is the point of a dry run (review the decisions first); it
    // is never the ledger and never someone else's file (checked above).
    const failed = writeReport();
    if (failed) return failed;
    const diff = unifiedDiff(loaded.lines, result.lines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    return {
      code: 0, stdout: (diff || "(no changes)\n") + "\n" + report, stderr: snapshotNote(context, loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", receipt: previewReceipt("adopted ledger"), report, warnings: [] },
    };
  }
  const unchanged = result.lines.length === loaded.lines.length &&
    result.lines.every((line, index) => line === loaded.lines[index]);
  let releaseWarning = "";
  if (!unchanged) {
    const changedInputs = inputsRefusal(context, file, loaded.path);
    if (changedInputs) return changedInputs;
    const readOnly = readOnlyRefusal(file, loaded);
    if (readOnly) return readOnly;
    try {
      const written = lockedWrite(context, loaded.path, target, loaded.doc.stat);
      if ("locked" in written) return written.locked;
      releaseWarning = written.durabilityNote + written.releaseWarning;
      if (!written.result.ok) return retryPreview(context, `issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    } catch (error) {
      return writeFailure(file, error);
    }
  }
  // Written after the ledger so a failed conversion never leaves a report
  // that describes a write that did not happen.
  const receipt = "adopted ledger";
  const receiptLine = unchanged ? "" : writeReceipt(file, receipt, target) + hardLinkNote(file, loaded) + releaseWarning;
  const failed = writeReport();
  if (failed) return { ...failed, stderr: receiptLine + failed.stderr };
  // Same words as every other no-op write, and as this command's --dry-run:
  // a retrying caller can tell "already converted" from "just converted".
  return {
    code: 0,
    stdout: (unchanged ? "(no changes)\n\n" : "") + report,
    stderr: receiptLine,
    meta: { dryRun: false, snapshot: snapshotOf(target), snapshotBefore: loaded.snapshot, receipt, report, warnings: [] },
  };
}

export function reportTargetProblem(ledgerPath: string, reportPath: string): string | null {
  const base = basename(reportPath).toLowerCase();
  if (base.startsWith(".") && base.endsWith(".issuemd-lock")) return "the path is reserved for an issuemd lock";
  const real = (path: string) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  if (real(reportPath) === real(ledgerPath)) return "it is the ledger being adopted";
  try {
    lstatSync(reportPath);
    return "the file exists; choose a new report path";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return `cannot inspect the report path: ${(error as Error).message}`;
  }
}

export const KEPT_KINDS = new Set<Decision["kind"]>(["cited-table", "kept-row", "foreign-section", "preamble", "orphan-body", "section-prose", "kept-section-text"]);

export function renderAdoptReport(file: string, changes: string[], decisions: Decision[], dryRun = false): string {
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
        out.push(`    ${where}${id} ${decision.message}${pair}`);
      }
    }
  };
  section("原样保留的内容", kept);
  section(dryRun ? "将按默认处理、请复核的决定（真实运行时会写入）" : "已按默认处理、请复核的决定（已写入）", defaults);
  return out.join("\n") + "\n";
}

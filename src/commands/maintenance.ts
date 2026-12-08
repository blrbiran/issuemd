/**
 * `sync`, `prune`, `expunge` and `unlock`: ledger-wide repairs and removals.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { retryPreview } from "../cli-token.js";
import { CommitOptions, gateCandidate, previewReceipt, commitWithBaseline, commitFrom, commit, LockedRefusal, lockedLedgerChange, commitWithArchive, createdNote, publicationRefusal, writeReceipt, lockLost, withLedgerLock, syncDirectoryAfterWrite, durabilityNote, readOnlyRefusal, writeFailure, hardLinkNote, openLedger } from "../cli-commit.js";
import { type RunContext, applyToken, inputsRefusal, snapshotNote } from "../cli-preview.js";
import { bodyBlocksFor, bodyIdsOf } from "../document-index.js";
import { archiveForCheck, expungedRefusal, Values } from "../cli-shared.js";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { inCommentSpan } from "../round-stamps.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReason, hashSpans } from "../hash-scan.js";
import { matchProgressCue } from "../progress-matcher.js";
import { joinDocument, testStage, writeAtomically } from "../io.js";
import { archiveNameOf, payloadSha, readArchivedFrame, serializeArchiveFrame, archiveCopyFix, archiveHolders, prepareArchive, prepareArchiveForPublish, FrameInput } from "../archive-file.js";
import { IdSet, idText } from "../issue-id.js";
import { inventoryCloseNotes } from "../close-notes.js";
import { criteriaProjectionChanges, describeLostPointer, planArchiveLost } from "../archive-lost.js";
import { archivedCriteriaPointers } from "../criteria-source.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "../close-note-protection.js";
import { freedIdList, freedIds } from "../drop.js";
import { archiveForReservations } from "../archive-reservations.js";
import { clip, shellQuote } from "../cli-text.js";
import { inventoryExpungeTo, setExpungeTo } from "../expunge-to.js";
import { expungeConservationProblem, planExpunge, prepareExpungeTarget, publishExpungeTarget, targetTailDiff } from "../expunge.js";
import { appendixIntroEnd } from "../stray-appendix.js";
import { collapseBlankRuns, removeAppendixBlock } from "../blank-lines.js";
import { APPENDIX_AUTO, archivedPointers, archiveInventory as discoverArchives, archivePayloadRange, archivePayloadSnapshot, archiveFramingSnapshot, locateArchivePayload, bodyBlocks, setIdMarker, expungedIds, htmlBlockLines, parseLedger, prunableArchive, Diagnostic } from "../ledger.js";
import { checkParsedLedger, missingIdsNotes, registeredRemovedIds } from "../ledger-check.js";
import { archivedCitations, missingProseReferences } from "../ledger-search.js";
import { criteriaCellFingerprint, criteriaItemsFromCell, unprovenCutOffsets, unprovenCriteriaItemsRecords, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord, CriteriaItemsRecord } from "../criteria-items-record.js";
import { bodyVisibility, relabelAdvice, criteriaAliasRepair, labelBlock, blockHasListItems, mergeNearbyCriteria, NearbyMerge, unescapeCell, formatRow, guideBlockLines, insertBlock, insertLines, markerPair, removeLines, setArchivedPointer, endsInFence, fencedLines, replaceCell, rewriteBlock, statusBlockLines, tableRange } from "../ledger-edit.js";
import { spanText } from "../ledger-read.js";
import { unifiedDiff } from "../write.js";
import { snapshotOf } from "../ledger-document.js";
import { terminate, Loaded } from "../edit-plan.js";
import { COMMANDS } from "../cli-help.js";
import { formatDiagnostics, receiptIds } from "../cli-format.js";
import { err, ok, CliResult, RetryMeta } from "../cli-result.js";
import { shortenNote } from "../cli-text.js";
import { reliedPointers } from "../archive-edit-plans.js";
import { youngDeadHolderWaitMs, describeSentinel, readLock, removeCheckedLock, unlockChecks, legacyUnlockChecks, LEGACY_UNLOCK_MIN_AGE_MS } from "../lock.js";
import { localDate } from "../local-date.js";
import { expungeOperationDestination } from "../expunge-destination.js";

export function cmdUnlock(context: RunContext, rest: string[], v: Values): CliResult {
  const [file] = rest;
  if (file == null || rest.length !== 1 || !!v["dry-run"] === !!v.confirm) return err(`usage: ${COMMANDS.unlock.usage}\n`, 2);
  // A mistyped FILE must not read as "nothing to unlock".
  if (!existsSync(file)) return err(`issuemd unlock: no such ledger '${file}'\n`, 1);
  const info = readLock(file);
  const legacy = !!v.legacy;
  if (legacy && info.kind === "file" && !info.legacy) {
    return err("issuemd unlock: --legacy only applies to a pid-only lock (this one records a host); run unlock without --legacy\n", 2);
  }
  const checks = legacy ? legacyUnlockChecks(info) : unlockChecks(info);
  const passed = checks.every((check) => check.ok);
  const lines = info.kind === "missing" ? [`no lock for ${file}`] : [
    `lock ${info.path}`,
    ...(info.raw != null ? info.raw.trimEnd().split("\n").map((line) => `  | ${line}`) : []),
    ...checks.map((check) => `${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}`),
  ];
  const envelope = (code: number, removed: boolean, detail?: RetryMeta) => v.json
    ? {
      code,
      stdout: JSON.stringify({
        ok: code === 0, code, command: "unlock", lock: { ...info, raw: undefined }, checks, removed,
        dryRun: !!v["dry-run"], ...(legacy ? { legacy: true } : {}),
        ...(code === 0 ? { receipt: unlockReceipt(file, info.kind !== "missing", !!v["dry-run"]) } : {}),
        ...(detail ? { reason: detail.reason, snapshot: detail.snapshot } : {}),
      }) + "\n",
      stderr: code === 0 ? "" : lines.join("\n") + "\n",
    }
    : undefined;
  const retryUnlock = (message: string) => {
    const refusal = retryPreview(context, message, "lock-lost");
    return envelope(refusal.code, false, refusal.meta?.retry) ?? refusal;
  };
  if (info.kind === "missing") return envelope(0, false) ?? ok("(no changes)\n");
  if (!passed) {
    // A pid-only lock (older build) has its own opt-in; name it and its
    // conditions instead of sending the user to `rm` (round 37 B3).
    const legacyHint = !legacy && info.legacy
      ? "This is a pid-only lock from an older issuemd: it records no host, so a writer on another machine sharing this disk cannot be ruled out. " +
        `If no writer runs anywhere, 'issuemd unlock FILE --confirm --legacy' removes it when its pid is not running on this host and its mtime is at least ${LEGACY_UNLOCK_MIN_AGE_MS / 60_000} min old (preview with --dry-run --legacy)\n`
      : "If you are sure no writer is running anywhere, remove the lock by hand\n";
    const waitMs = legacy ? undefined : youngDeadHolderWaitMs(info);
    if (waitMs != null) {
      const young = `issuemd unlock: not removed: the lock is only ${Math.round(Math.max(0, info.ageMs ?? 0) / 1000)} s old; retry in about ${Math.ceil(waitMs / 1000)} s (or let the next write reclaim it)\n`;
      return envelope(3, false) ?? err(lines.join("\n") + "\n" + young, 3);
    }
    const reason = `issuemd unlock: not removed; ${checks.filter((check) => !check.ok).map((check) => check.name).join(", ")} failed. ` + legacyHint;
    return envelope(3, false) ?? err(lines.join("\n") + "\n" + reason, 3);
  }
  if (v["dry-run"]) return envelope(0, false) ?? { code: 0, stdout: "", stderr: lines.join("\n") + "\nwould remove the lock; re-run with --confirm\n" };
  // Test-only seam (inert unless ISSUEMD_TEST_HOOKS=1): a lock rewritten
  // after the checks must be kept, exit 4.
  testStage("unlock-checked");
  const removal = removeCheckedLock(file, info);
  if (removal === "busy") {
    let sentinel = "";
    try { sentinel = describeSentinel(file); } catch { /* keep the plain refusal */ }
    return retryUnlock("issuemd unlock: another process is removing this lock right now; nothing removed. Re-run --dry-run\n" + sentinel);
  }
  if (removal === "changed") {
    return retryUnlock("issuemd unlock: the lock changed while it was checked; nothing removed. Re-run --dry-run\n");
  }
  return envelope(0, true) ?? { code: 0, stdout: "", stderr: lines.join("\n") + `\nremoved ${info.path}\n` };
}

export function unlockReceipt(file: string, present: boolean, dryRun: boolean): string {
  if (!present) return dryRun ? `preview: no lock for ${file}` : `no lock for ${file}`;
  return dryRun ? `preview: would remove the lock for ${file}` : `removed the lock for ${file}`;
}

export function syncFixHashes(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  warnings: Diagnostic[],
  v: Values,
): CliResult {
  const problem = hasCloseNoteSignatures(ledger.lines) ? inventoryCloseNotes(ledger).problems[0] : undefined;
  if (problem) return err(`issuemd sync --fix-hashes: W273 at L${problem.line}; repair close note history first\n`, 3);
  const lines = [...loaded.lines];
  const hashWarnings = warnings.filter(({ code }) => code === "W202");
  const fenced = fencedLines(lines, true);
  const visibility = bodyVisibility(lines, fenced);
  const rawHtml = htmlBlockLines(lines, fenced);
  const repairRanges = hashRepairRanges(lines, fenced);
  const tableLines = new Set<number>();
  for (const block of ledger.blocks) {
    for (let offset = 0; offset < block.rows.length; offset++) tableLines.add(block.line + offset);
  }
  const openIds = new IdSet(ledger.rows.open.flatMap((row) => row.ids));
  const closedIds = new IdSet(ledger.rows.closed.flatMap((row) => row.ids));
  const allBodyLines = new Set<number>();
  const editableBodyLines = new Set<number>();
  const headings = new Set<number>(ledger.sections.map(({ line_start }) => line_start));
  for (const block of bodyBlocks(ledger)) {
    for (let line = block.line; line <= block.end; line++) allBodyLines.add(line);
    if (!openIds.has(block.id) || closedIds.has(block.id)) continue;
    for (let line = block.line + 1; line <= block.end; line++) editableBodyLines.add(line);
  }
  const appendixLines = new Set<number>();
  const archivePayloadLines = new Set<number>();
  const malformedArchiveLines = new Set<number>();
  const noteLines = closeNoteProtectedLines(ledger);
  const archiveIndex = discoverArchives(ledger);
  for (const appendix of archiveIndex.appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) appendixLines.add(line);
  }
  for (const { section: archive } of archiveIndex.archives) {
    headings.add(archive.line_start);
    const range = archivePayloadRange(ledger, archive, fenced);
    if (!range) {
      for (let line = archive.line_start; line <= archive.line_end; line++) malformedArchiveLines.add(line);
    } else {
      for (let line = range.start; line <= range.end; line++) archivePayloadLines.add(line);
    }
  }

  const edits: { line: number; column: number; hash: string; id?: string; start: number; end: number }[] = [];
  const skipped: { line: number; column?: number; reason: string }[] = [];
  for (const warning of hashWarnings) {
    const line = lines[warning.line - 1] ?? "";
    const hash = /Possible pinned commit hash: ([0-9a-f]{7,40})/.exec(warning.message)?.[1];
    const span = hashSpans(line).find((candidate) => candidate.hash === hash &&
      Array.from(line.slice(0, candidate.start)).length + 1 === warning.column);
    if (!span) {
      skipped.push({ line: warning.line, column: warning.column, reason: "source span could not be resolved" });
      continue;
    }
    let reason: string | undefined;
    if (tableLines.has(warning.line)) reason = "parsed table cell; preserve table ids and syntax";
    else if (headings.has(warning.line)) reason = "managed or structural heading";
    else if (noteLines.has(warning.line) || hasCloseNoteSignatures([line])) reason = "frozen close note history";
    else if (malformedArchiveLines.has(warning.line)) reason = "malformed archive subtree is read-only";
    else if (archivePayloadLines.has(warning.line)) reason = "frozen archive payload";
    else if (hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) != null) {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges);
    }
    else if (rawHtml[warning.line - 1]) reason = "raw HTML block";
    else if (fenced[warning.line - 1]) reason = "fenced code";
    else if (visibility.hidden[warning.line - 1] || inCommentSpan(line, span.start + 1)) reason = "HTML comment text";
    else if (!editableBodyLines.has(warning.line) && !appendixLines.has(warning.line)) {
      reason = allBodyLines.has(warning.line) ? "body is not open" : "outside open bodies and appendix prose";
    } else {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) ?? hashRepairSkipReason(line, span);
    }    if (reason) skipped.push({ line: warning.line, column: warning.column, reason });
    else edits.push({ line: warning.line, column: warning.column!, hash: span.hash, ...(warning.id ? { id: warning.id } : {}), start: span.start, end: span.end });
  }

  const editsByLine = new Map<number, typeof edits>();
  for (const edit of edits) {
    const group = editsByLine.get(edit.line) ?? [];
    group.push(edit);
    editsByLine.set(edit.line, group);
  }
  for (const [lineNo, group] of editsByLine) {
    let text = lines[lineNo - 1]!;
    for (const edit of group.sort((a, b) => b.start - a.start)) {
      text = `${text.slice(0, edit.start)}\`${text.slice(edit.start, edit.end)}\`${text.slice(edit.end)}`;
    }
    lines[lineNo - 1] = text;
  }
  let remaining = 0;
  const result = commit(context, file, loaded, errors, lines, !!v["dry-run"], {
    baselineWarnings: { parsed: ledger, warnings },
    ...(edits.length ? { receipt: "sync --fix-hashes" } : {}),
    observeCheck(report) {
      remaining = report.warnings.filter(({ code }) => code === "W202").length;
    },
    validateCandidate() {
      if (v["require-complete"] && remaining > 0) {
        return err(`issuemd sync --fix-hashes: --require-complete found ${remaining} remaining W202 warning(s); nothing written\n`, 3);
      }
      return undefined;
    },
  });
  const wrapVerb = result.code === 0 ? "wrapped" : "would wrap";
  const notes = [
    ...edits.map(({ line, column, id, hash }) => `${wrapVerb} W202${id ? ` #${id}` : ""} at L${line}:${column}: ${hash}`),
    ...skipped.map(({ line, column, reason }) => `skipped W202 at L${line}${column == null ? "" : `:${column}`}: ${reason}`),
  ];
  const summary = `W202: wrapped ${edits.length}, skipped ${skipped.length}, remaining ${remaining}\n`;
  return { ...result, stderr: `${result.stderr}${summary}${notes.length ? `${notes.join("\n")}\n` : ""}` };
}

export function syncCriteriaItems(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  // Heuristic splits describe what the cell *could* have been, not what it
  // was; a frame written from them would turn a guess into record truth
  // (independent review of #169). Preview lists the proposed items and the
  // snapshot; applying needs --confirm --if-unchanged, so the operator has
  // seen and accepted these exact boundaries.
  const inventory = inventoryCriteriaItemsRecords(ledger);
  if (v["drop-record"] != null) return syncDropCriteriaRecord(context, file, loaded, ledger, errors, baseline, inventory, v["drop-record"], v);
  // A record the pre-#211 splitter wrote is fingerprint-valid, so nothing
  // here would replace it. Name it in the preview, and refuse --confirm while
  // it exists: applying other boundaries would look like "the ledger's items
  // are now verified" while a wrong split is still record truth (#211
  // criterion 3). The exit is --drop-record ID.
  const wrong = unprovenCriteriaItemsRecords(ledger).map(({ id, line, cell }) => {
    const offsets = unprovenCutOffsets(cell);
    return `wrong-split record #${id} (L${line}): cut at offset ${offsets.join(", ")} of '${clip(cell)}' is not a provable boundary; ` +
      `remove it with --drop-record ${id}`;
  });
  const recorded = new Map(inventory.records.map((record) => [record.id, record]));
  const replace: CriteriaItemsRecord[] = [];
  const create: { id: string; row: (typeof ledger.rows.closed)[number]; items: string[] }[] = [];
  const skipped: string[] = [];
  // A cell moved to the archive file is a short summary; its items are in
  // the frame (round 37 §6.3), so it never gets a record of its own.
  const moved = archivedCriteriaPointers(ledger);
  for (const row of ledger.rows.closed) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = `${row.ids[0]!.start}${row.ids[0]!.suffix}`;
    if (moved.has(id)) continue;
    const cell = criteriaItemsFromCell(row.criteria);
    const existing = recorded.get(id);
    if (existing) {
      if (criteriaCellFingerprint(row.criteria) !== existing.cell) {
        if (cell.items.length > 1) replace.push(existing);
        else skipped.push(`#${id} (L${row.line}): stale record, and the corrected cell has no provable split; remove it with --drop-record ${id}`);
      }
      continue;
    }
    if (cell.items.length > 1) create.push({ id, row, items: cell.items });
    else if (cell.joined) skipped.push(`#${id} (L${row.line}): cannot prove item boundaries in '${shortenNote(row.criteria)}'`);
  }
  const candidates = [
    ...replace.map((record) => ({ id: record.id, record: record as CriteriaItemsRecord | undefined, items: [] as string[] })),
    ...create.map(({ id, items }) => ({ id, record: undefined as CriteriaItemsRecord | undefined, items })),
  ];
  if (candidates.length === 0) {
    const notes = [...(skipped.length ? [`skipped ${skipped.join("; ")}`] : []), ...wrong];
    if (v.confirm && wrong.length > 0) {
      return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
    }
    // Nothing to record: a preview still says so with the snapshot (no next command: nothing to apply).
    const previewing = !!v["dry-run"] || !v.confirm;
    return {
      code: 0, stdout: "(no changes)\n",
      stderr: notes.map((line) => `issuemd sync --criteria-items: ${line}\n`).join("") + (previewing ? snapshotNote(context, loaded, { kind: "confirm" }) : ""),
      meta: { dryRun: previewing, snapshot: loaded.snapshot, ...(previewing ? {} : { snapshotBefore: loaded.snapshot }), warnings: [] },
    };
  }
  // The operator confirms these exact boundaries, so show the text, not a
  // count: a heuristic split must be read before it becomes record truth.
  const preview = [
    ...candidates.map(({ id, record, items }) => {
      const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
      const proposed = record ? criteriaItemsFromCell(row.criteria).items : items;
      return [`${record ? "replace" : "record"} #${id} from cell '${shortenNote(row.criteria, 80)}':`,
        ...proposed.map((item, index) => `  ${index + 1}. ${item}`)].join("\n");
    }),
    ...skipped.map((entry) => `skip ${entry}`),
    ...wrong,
  ].join("\n") + "\n";
  // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
  const previewOnly = !!v["dry-run"] || !v.confirm;
  if (!previewOnly && v["if-unchanged"] !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items: --confirm needs --if-unchanged ${applyToken(context, loaded)} (the previewed state's S-I token)\n`, 2);
  }
  if (!previewOnly && wrong.length > 0) {
    return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists; nothing written:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }
  // Round 42 A4: records are joined by one blank; the edges' blanks are the
  // insertion point's job (insertBlock), so none is doubled.
  const frames = candidates.flatMap(({ id, record, items: proposed }, index) => {
    const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
    const items = record ? criteriaItemsFromCell(row.criteria).items : proposed;
    return [...(index === 0 ? [] : [""]), ...serializeCriteriaItemsRecord(id, localDate(), row.criteria, items)];
  });
  const priorRecords = candidates.flatMap(({ record }) => record ? [record] : []);
  const appendix = discoverArchives(ledger).appendices[0];
  let lines = loaded.lines;
  for (const record of [...priorRecords].sort((a, b) => b.start - a.start)) {
    lines = removeAppendixBlock(parseLedger(joinDocument(lines, loaded.doc)), record.start, record.end);
  }
  const fresh = parseLedger(lines.join("\n"));
  const target = discoverArchives(fresh).appendices[0];
  const at = target ? appendixIntroEnd(fresh) ?? target.line_start : appendix?.line_start;
  if (at != null) {
    lines = insertBlock(lines, at + 1, frames);
  } else {
    if (endsInFence(lines, true)) return err("issuemd sync --criteria-items: ledger ends inside an unclosed fence\n", 3);
    lines = [...lines, "", "## 附录", "", ...frames, "", APPENDIX_AUTO];
  }
  const result = commit(context, file, loaded, errors, lines, previewOnly, {
    baselineWarnings: baseline,
    report: preview,
    receipt: `recorded criteria items for ${candidates.length} closed row(s)`,
    apply: { kind: "confirm" },
    validateCandidate(candidate) {
      if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidate)) {
        return err("issuemd sync --criteria-items: refusing to write; existing archive framing would change\n", 3);
      }
      return undefined;
    },
  });
  return result;
}

export function syncDropCriteriaRecord(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  inventory: ReturnType<typeof inventoryCriteriaItemsRecords>,
  idText: string,
  v: Values,
): CliResult {
  const ownProblems = inventory.problems.filter((problem) => problem.id === idText);
  if (ownProblems.length > 0) {
    return err(`issuemd sync --criteria-items --drop-record: #${idText}'s record is malformed (${ownProblems.map((p) => `L${p.line}: ${p.message}`).join("; ")}); nothing written\n`, 3);
  }
  // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
  const previewOnly = !!v["dry-run"] || !v.confirm;
  const record = inventory.records.find((candidate) => candidate.id === idText);
  // A retry of an applied drop, guarded by the current snapshot, asks for the
  // state the ledger is already in: same answer as every other write verb.
  if (!record && v.confirm && v["if-unchanged"] === loaded.snapshot) {
    return {
      ...ok("(no changes)\n"),
      stderr: previewOnly ? snapshotNote(context, loaded, { kind: "confirm" }) : "",
      meta: { dryRun: previewOnly, snapshot: loaded.snapshot, ...(previewOnly ? {} : { snapshotBefore: loaded.snapshot }), warnings: [], id: idText },
    };
  }
  if (!record) return err(`issuemd sync --criteria-items --drop-record: no criteria items record for #${idText}; nothing written\n`, 2);
  const row = ledger.rows.closed.find((candidate) => candidate.ids.length === 1 && `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === idText);
  const fallback = row ? criteriaItemsFromCell(row.criteria).items : [];
  const preview = [
    `drop record #${idText} (L${record.start}-L${record.end}) with ${record.items.length} item(s):`,
    ...record.items.map((item, index) => `  ${index + 1}. ${item}`),
    row
      ? `after: #${idText} reads its cell '${clip(row.criteria)}' as ${fallback.length} item(s)`
      : `after: no closed row #${idText} uses this record`,
  ].join("\n") + "\n";
  if (!previewOnly && v["if-unchanged"] !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items --drop-record: --confirm needs --if-unchanged ${applyToken(context, loaded)} (the previewed state's S-I token)\n`, 2);
  }
  const lines = removeAppendixBlock(ledger, record.start, record.end);
  const result = commitWithBaseline(context, file, loaded, errors, baseline, lines, previewOnly, {
    report: preview,
    receipt: `#${idText} criteria items record dropped`,
    apply: { kind: "confirm" },
    validateCandidate(candidate) {
      const others = (inv: ReturnType<typeof inventoryCriteriaItemsRecords>) =>
        JSON.stringify(inv.records.filter((r) => r.id !== idText).map(({ id, cell, items }) => ({ id, cell, items })));
      const after = inventoryCriteriaItemsRecords(candidate);
      if (others(after) !== others(inventory) || after.records.some((r) => r.id === idText)) {
        return err("issuemd sync --criteria-items --drop-record: refusing to write; another record would change\n", 3);
      }
      return undefined;
    },
  });
  return result.meta ? { ...result, meta: { ...result.meta, id: idText } } : result;
}

export const errorIdentity = (diagnostics: Diagnostic[]) => diagnostics
  .map(({ code, id, message, expected, actual }) => `${code}|${id ?? ""}|${message}|${expected ?? ""}|${actual ?? ""}`)
  .sort()
  .join("\n");

export function cmdPrune(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.prune.usage}\n`, 2);
  const dry = !!v["dry-run"];
  const confirm = !!v.confirm;
  if (dry === confirm) return err("issuemd prune: choose exactly one of --dry-run or --confirm\n", 2);
  if (confirm && v["if-unchanged"] == null) {
    return err("issuemd prune: --confirm requires --if-unchanged SNAPSHOT from the preview\n", 2);
  }
  if (!confirm && v["if-unchanged"] != null) {
    return err("issuemd prune: --if-unchanged belongs with --confirm\n", 2);
  }
  const opened = openLedger(context, file, confirm ? v["if-unchanged"] : undefined);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const toArchive = !!v["to-archive"];
  const found = prunableArchive(ledger, idText);
  if (found.refusal) {
    // A body already moved to the archive file has a pointer instead of a
    // kept-body archive (round 36 spec §8). Frames are never deleted in v1;
    // re-running --to-archive is a no-op once the frame is proven present.
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    if (found.refusal.code === 1 && own.length === 1) {
      const frame = readArchivedFrame(loaded.path, "body", idText, own[0]!.sha16);
      if (!toArchive) {
        return err(`issuemd prune: #${idText}'s kept body is in ${frame.name ?? "the archive file"}; frames there are never pruned (v1)\n`, 2);
      }
      if ("problem" in frame) return err(`issuemd prune: #${idText}'s pointer leads nowhere: ${frame.problem} (W278); nothing written\n`, 3);
      return dry ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(context, loaded, { kind: "confirm" }), meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } } : { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
    }
    const locations = found.refusal.lines.map((line) => `L${line}`).join(", ");
    const where = locations ? ` (${locations})` : "";
    return err(`issuemd prune: #${idText}: ${found.refusal.reason}${where}; nothing written\n`, found.refusal.code);
  }
  const { start, end } = found.target;
  const candidate = removeAppendixBlock(ledger, start, end);
  const candidateLines = terminate(candidate, loaded.doc, loaded.lines);
  const candidateDoc = parseLedger(joinDocument(candidateLines, loaded.doc));
  const afterErrors = checkParsedLedger(candidateDoc, file).errors;
  if (errorIdentity(errors) !== errorIdentity(afterErrors)) {
    return err("issuemd prune: refusing to write; the deletion would change existing check errors\n", 3);
  }
  if (JSON.stringify(archivePayloadSnapshot(candidateDoc, idText)) !== JSON.stringify(archivePayloadSnapshot(ledger, idText)) ||
      JSON.stringify(archiveFramingSnapshot(candidateDoc, idText)) !== JSON.stringify(archiveFramingSnapshot(ledger, idText))) {
    return err("issuemd prune: refusing to write; another archive's payload or framing would change\n", 3);
  }
  if (!toArchive) {
    return commitFrom(context, file, opened, candidateLines, dry, {
      report: `pruned #${idText} archive at L${start}-L${end}\n`,
      receipt: `#${idText} archive pruned`,
      apply: { kind: "confirm" },
      archivedMarkers: { hint: `Move the kept body into a frame instead, pointers included: issuemd prune ${file} ${idText} --to-archive\n` },
    });
  }
  // --to-archive: the frame payload is exactly what reopen would restore from
  // this archive (spec §2): the v2/v3 payload, or for legacy the lines after
  // the heading, original H3 and provenance included.
  const inventory = discoverArchives(ledger);
  const located = locateArchivePayload(ledger, found.target.section, inventory.masks).range!;
  const payload = located.version === "legacy"
    ? loaded.lines.slice(found.target.section.line_start, located.end)
    : loaded.lines.slice(located.start - 1, located.end);
  let frame: FrameInput;
  let moved: string[];
  try {
    frame = { kind: "body", key: idText, date: localDate(), payload };
    serializeArchiveFrame(frame);
    moved = setArchivedPointer(candidateLines, parseLedger(candidateLines.join("\n")), idText, payloadSha(payload).slice(0, 16));
  } catch (error) {
    return err(`issuemd prune: #${idText}'s kept body cannot become an archive frame: ${(error as Error).message}; nothing written\n`, 3);
  }
  // Unlike close, moving a kept body is optional: refuse rather than let
  // `new` reuse ids that only its prose kept reserved (same rule as section --drop).
  const freed = freedIds(ledger, parseLedger(joinDocument(moved, loaded.doc)), archiveForReservations(file).archive);
  if (freed) {
    return err(`issuemd prune: moving #${idText}'s kept body out would free ids it reserves by reference (${freed}); nothing written\n`, 3);
  }
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const { result, archive: written } = commitWithArchive(context, file, loaded, errors, moved, dry, [frame], {
    report: `moved #${idText} kept body (L${start}-L${end}, ${payload.length} lines) to ${archiveName}\n`,
    receipt: `#${idText} kept body moved to ${archiveName}`,
    apply: { kind: "confirm" },
    archiveRefusal: (reason) => ({ stderr: `issuemd prune: ${reason}; nothing written\n` }),
  });
  if (result.code !== 0 || !written || !result.meta) return result;
  // Same `archive` envelope as a backing-up close, so scripts read one shape.
  const described = written.frames[0]!;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, extra: { ...result.meta.extra, archive: {
      file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
      bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
    } } },
  };
}

export function cmdExpunge(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd expunge";
  const [file, ...ids] = rest;
  if (file == null || ids.length === 0) return err(`usage: ${COMMANDS.expunge.usage}\n`, 2);
  const to = v.to;
  if (to == null || to === "") return err(`${verb}: needs --to PATH, the plain Markdown file the rows move to\n`, 2);
  const dry = !!v["dry-run"];
  if (!dry && v["if-unchanged"] == null) {
    return err(`${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const plan = planExpunge(ledger, file, ids);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  let prepared: ReturnType<typeof prepareExpungeTarget>;
  try {
    prepared = prepareExpungeTarget(loaded.path, to, plan.header, plan.rows, plan.attachments);
  } catch (error) {
    return writeFailure(to, error);
  }
  if ("refusal" in prepared) return err(`${verb}: ${prepared.refusal}; nothing written\n`, prepared.code);
  if ((dry || context.gate?.operation != null) && expungeOperationDestination(prepared.path, prepared.parent) !== context.destination) {
    return retryPreview(context, `${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const destination = { ids: plan.ids.map(Number), path: prepared.recordedPath };
  const destinations = inventoryExpungeTo(parseLedger(joinDocument(plan.lines, loaded.doc)));
  const lines = setExpungeTo(plan.lines, destinations, destination);
  const after = parseLedger(joinDocument(lines, loaded.doc));
  const expungedSet = new Set(plan.ids);
  // The expunged ids themselves stay reserved by the marker; anything else freed is refused.
  const freed = freedIdList(ledger, after, archiveForReservations(file).archive).filter((entry) => !expungedSet.has(entry.replace(/^#/, "")));
  if (freed.length > 0) return err(`${verb}: removing the row(s) and their attachments would free ids they reserve by reference (${freed.join(", ")}); nothing written\n`, 3);
  const conservation = expungeConservationProblem(ledger, after, plan);
  if (conservation) return err(`${verb}: refusing to write; ${conservation}; nothing written\n`, 3);
  const named = plan.ids.map((id) => `#${id}`);
  const receipt = `expunged ${receiptIds(named, !!v.json)} → ${to} (destination recorded in issuemd:expunged-to)`;
  const how = !prepared.current ? "creates the file" : prepared.appendedRows === plan.rows.length ? "appends" : `appends ${prepared.appendedRows}; ${plan.rows.length - prepared.appendedRows} already there`;
  const carried = plan.attachments.map(({ id, chunks }) => `  #${id} attachments: ${chunks.reduce((total, chunk) => total + chunk.length, 0)} line(s) in ${chunks.length} block(s) → '## Attachments of #${id}'\n`).join("");
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, !!v.json)}: ${plan.rows.length} row(s) → ${to} (+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the ledger's directory\n`;
  const removedLine = (line: number) => plan.removed.some(({ start, end }) => line >= start && line <= end);
  const gated = gateCandidate(file, loaded, errors, lines, {
    report,
    expunged: expungedSet,
    // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
    archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
  });
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const extra = {
    expunged: plan.ids,
    attachments: plan.attachments.map(({ id, chunks }) => ({ id, blocks: chunks.length, lines: chunks.reduce((total, chunk) => total + chunk.length, 0) })),
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current },
  };
  if (dry) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "﻿" : "") + targetTailDiff(prepared);
    return {
      code: 0, stdout: diff, stderr: (gated.report ?? "") + snapshotNote(context, loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: previewReceipt(receipt), report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
    };
  }
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  const target = prepared;
  const source = joinDocument(loaded.lines, loaded.doc);
  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  let landed = false;
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { targetNote: string; ledgerNote: string }>>;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage("expunge-locked");
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha);
      if (changed) return changed;
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = publishExpungeTarget(target, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => publicationRefusal(file, loaded.snapshot, published.code, { stderr: `${verb}: ${published.refusal}\n` }) };
      landed = true;
      const targetNote = published.durable ? "" : `note: ${to} written; durability not confirmed (directory fsync: ${published.code ?? "unknown"})\n`;
      testStage("ledger-write");
      const kept = `the rows are in '${to}' (harmless; a rerun finds them and does not append them again)`;
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${kept}`) };
      if (!written.ok) return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; the ledger was not changed; ${kept}. Re-read and retry\n`, "ledger-changed") };
      return { targetNote, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${code ? `${code}: ` : ""}${message}\n`, 2);
    }
    return writeFailure(file, error);
  }
  if ("locked" in locked) return locked.locked;
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { ...refusal, stderr: refusal.stderr + locked.releaseWarning };
  }
  const created = target.current ? "" : `note: created ${to} — commit it together with the ledger\n`;
  return {
    code: 0, stdout: "",
    stderr: (gated.report ?? "") + writeReceipt(file, receipt, content) + created + value.targetNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
  };
}

export function cmdSync(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.sync.usage}\n`, 2);
  }
  if (v["drop-record"] != null && !v["criteria-items"]) {
    return err("issuemd sync: --drop-record requires --criteria-items\n", 2);
  }
  if (v["require-complete"] && !v["fix-hashes"]) {
    return err("issuemd sync: --require-complete requires --fix-hashes\n", 2);
  }
  const modes = [!!v.guide, !!v["fix-tables"], !!v.titles, !!v["criteria-labels"], !!v["merge-nearby"], !!v["criteria-items"], !!v["fix-hashes"], !!v.expunged, !!v["archive-lost"], !!v["blank-lines"]].filter(Boolean).length;
  if (modes === 0) return err("issuemd sync: choose --guide, --fix-tables, --titles, --criteria-labels, --merge-nearby, --criteria-items, --fix-hashes, --expunged or --archive-lost\n" +
    "  --blank-lines is also available for appendix blank runs (W286)\n", 2);
  if (modes > 1) return err("issuemd sync: run one mode at a time\n", 2);
  if ((v["move-progress"] || v["drop-progress"]) && !v.titles) {
    return err("issuemd sync: --move-progress/--drop-progress require --titles\n", 2);
  }
  if (v.prefer != null && !v.titles) {
    return err("issuemd sync: --prefer only applies to --titles\n", 2);
  }
  if ((v["move-progress"] || v["drop-progress"]) && v.prefer === "table") {
    return err("issuemd sync: --move-progress/--drop-progress apply to --prefer body (the table summary is replaced)\n", 2);
  }
  if (v["move-progress"] && v["drop-progress"]) {
    return err("issuemd sync: choose --move-progress or --drop-progress, not both\n", 2);
  }
  const prefer = v.prefer ?? "body";
  if (prefer !== "body" && prefer !== "table") {
    return err(`issuemd sync: --prefer expects body or table, got '${prefer}'\n`, 2);
  }

  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  if (v["fix-hashes"]) return syncFixHashes(context, file, loaded, ledger, errors, opened.warnings, v);
  const baseline = { parsed: ledger, warnings: baselineWarnings };
  if (v["criteria-items"]) return syncCriteriaItems(context, file, loaded, ledger, errors, baseline, v);
  if (v.expunged) return syncExpunged(context, file, loaded, ledger, errors, baseline, v);
  if (v["archive-lost"]) return syncArchiveLost(context, file, loaded, ledger, errors, baseline, v);
  if (v["blank-lines"]) return syncBlankLines(context, file, loaded, ledger, errors, baseline, v);
  let lines = loaded.lines;

  if (v.guide) {
    // Only the owning section counts. A lookalike marker indented under a
    // list in 附录 used to make the rewrite silently do nothing ("(no
    // changes)", exit 0) while check kept failing. Each block is rewritten
    // against a fresh parse because the first rewrite shifts every later line.
    const blocks = [
      { title: "怎么用", begin: "<!-- issuemd:guide:begin -->", end: "<!-- issuemd:guide:end -->", content: guideBlockLines() },
      { title: "状态口径", begin: "<!-- issuemd:statuses:begin -->", end: "<!-- issuemd:statuses:end -->", content: statusBlockLines() },
    ];
    for (const block of blocks) {
      const section = parseLedger(lines.join("\n")).sections
        .find((candidate) => candidate.level === 2 && candidate.title === block.title);
      if (!section) return err(`issuemd sync --guide: the ${block.title} section is missing\n`, 3);
      const range = { start: section.line_start, end: section.line_end };
      if (!markerPair(lines, block.begin, block.end, range)) {
        return err(
          `issuemd sync --guide: 「${block.title}」 must contain exactly one ordered ${block.begin} / ${block.end} pair\n`,
          3,
        );
      }
      lines = rewriteBlock(lines, block.begin, block.end, block.content, range);
    }
    let remaining: Diagnostic[] = [];
    const result = commitFrom(context, file, opened, lines, !!v["dry-run"], {
      receipt: "sync --guide",
      observeCheck(report) { remaining = report.warnings.filter(({ code }) => code === "W203"); },
    });
    if (result.code !== 0 || remaining.length === 0) return result;
    const heading = `issuemd sync --guide: ${v["dry-run"] ? "candidate " : ""}W203 references need manual review (correct or remove the reference, or restore the section):\n`;
    return { ...result, stderr: result.stderr + heading + formatDiagnostics(remaining) + "\n" };
  }

  if (v["fix-tables"]) {
    lines = fixTables(lines, ledger);
    return commitFrom(context, file, opened, lines, !!v["dry-run"], { receipt: "sync --fix-tables" });
  }

  if (v["criteria-labels"]) return syncCriteriaLabels(context, file, loaded, ledger, errors, baseline, v);
  if (v["merge-nearby"]) return syncMergeNearby(context, file, loaded, ledger, errors, baseline, v);
  return syncTitles(context, file, loaded, ledger, errors, baseline, prefer, v);
}

export function syncExpunged(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  const archive = archiveForCheck(file);
  const report = checkParsedLedger(ledger, file, archive ? { archive } : {});
  // Round 41 A9: ids W271 calls "registered, row removed" are retired too;
  // the same helper words them in check, so the two cannot disagree.
  const framed = archivedCitations(archive?.parsed).flatMap(({ ids }) => ids);
  const removed = registeredRemovedIds(ledger, missingProseReferences(ledger, framed));
  const missing = [...new Set([...(report.warnings.find(({ code }) => code === "W282")?.missingIds ?? []), ...removed])].sort((a, b) => a - b);
  const notes = missingIdsNotes(ledger).map((note) => `note: ${note}\n`).join("");
  if (missing.length === 0) {
    const result = commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, !!v["dry-run"], { receipt: "sync --expunged" });
    return notes && result.stdout === "(no changes)\n" ? { ...result, stdout: notes + result.stdout } : result;
  }
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd sync --expunged needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const lines = setIdMarker(loaded.lines, ledger, "expunged", [...expungedIds(ledger).ids, ...missing]);
  const result = commitWithBaseline(context, file, loaded, errors, baseline, lines, !!v["dry-run"], { receipt: "sync --expunged" });
  return v["dry-run"] && result.code === 0
    ? { ...result, stderr: result.stderr + "note: if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good\n" }
    : result;
}

export function syncArchiveLost(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  const relied = reliedPointers(ledger);
  if (relied.length === 0) return commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, !!v["dry-run"], { receipt: "sync --archive-lost" });
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd sync --archive-lost needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  let prepared: ReturnType<typeof prepareArchiveForPublish>;
  try {
    prepared = prepareArchive(loaded.path, { pointers: relied });
  } catch (error) {
    return err(`issuemd sync --archive-lost: ${(error as Error).message}\n`, 2);
  }
  if (!("refusal" in prepared)) {
    return err(`issuemd sync --archive-lost: '${prepared.name}' is there; --archive-lost only records pointers into a missing archive file. ` +
      "Nothing written; see 'issuemd check' W278 for the pointers' state\n", 3);
  }
  if (!prepared.archiveMissing) {
    // The refusal is worded for close; --keep-body/--drop-body mean nothing here.
    const reason = prepared.refusal.replace(/;? ?(?:nothing written; )?use --keep-body or --drop-body$/, "");
    return err(`issuemd sync --archive-lost: ${reason}; --archive-lost only applies when the archive file is missing (see 'issuemd check' W278). Nothing written\n`, 3);
  }
  const name = prepared.archiveName!;
  const holders = archiveHolders(prepared.siblings ?? [], relied);
  if (holders.length > 0) {
    const named = holders.slice(0, 3).map(({ name: sibling }) => `'${sibling}'`).join(", ");
    return err(`issuemd sync --archive-lost: ${named} beside the ledger ${holders.length === 1 ? "holds" : "each hold"} every frame it points to, so nothing is lost: ` +
      `${archiveCopyFix(holders.length === 1 ? named : "the one it came from", name, basename(loaded.path))} (see 'issuemd check' W278). Nothing written\n`, 2);
  }
  const plan = planArchiveLost(ledger, loaded.lines, name, localDate(), shellQuote(file));
  // Final review C1: recording a loss must never change how an open issue's criteria read.
  const moved = criteriaProjectionChanges(ledger, plan.lines);
  if (moved.length > 0) {
    return err(`issuemd sync --archive-lost: the rewrite would change how the criteria of ${moved.map((id) => `#${id}`).join(", ")} read ` +
      `(criteriaItems, boundaries or W206/W261/W264/W268/W281/W285); nothing written. Review those bodies (issuemd check ${shellQuote(file)}) and report this\n`, 3);
  }
  const dryRun = !!v["dry-run"];
  const leftLines = plan.left.map((entry) => `left: ${entry.reason}: L${entry.line} ${describeLostPointer(entry)}\n`).join("");
  const extra = { lost: plan.lost, left: plan.left };
  if (plan.lost.length === 0) {
    const result = commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, dryRun, { receipt: "sync --archive-lost", ...(leftLines ? { report: leftLines } : {}), extra });
    // Round 41 J1: only kept bodies hold what is left; reopening one is the way on.
    const kept = plan.left.length > 0 && plan.left.every(({ keptId }) => keptId !== undefined) ? plan.left[0]!.keptId! : undefined;
    if (result.code !== 0 || kept === undefined) return result;
    const nextCommand = `issuemd reopen ${shellQuote(file)} ${kept}`;
    return { ...result, stderr: result.stderr + `next: ${nextCommand}\n`, meta: { ...result.meta!, nextCommand } };
  }
  const receipt = `sync --archive-lost: ${plan.lost.length} pointer(s) into ${name} recorded as lost`;
  const report = (dryRun ? `preview: ${receipt}\n` : "") +
    plan.lost.map((entry) => `${describeLostPointer(entry)} → recorded as lost\n`).join("") + leftLines +
    `note: irreversible — if ${name} is found later, put it back with git instead of reusing it; its frames would be orphans (W279)\n`;
  return commitWithBaseline(context, file, loaded, errors, baseline, plan.lines, dryRun, {
    receipt, report, extra,
    archivedMarkers: { allowDrop: plan.allowDrop },
    lostNotes: plan.lostNotes,
  });
}

export function syncBlankLines(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  const dryRun = !!v["dry-run"];
  if (!dryRun && v["if-unchanged"] == null) {
    return err("issuemd sync --blank-lines needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const { lines, changed } = collapseBlankRuns(ledger);
  if (changed.length === 0) {
    return commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, dryRun, { receipt: "sync --blank-lines" });
  }
  const perRun = changed.map((run) => `L${run.start}–L${run.end}: ${run.lines} → 1`).join("\n");
  const report = `${dryRun ? "preview: " : ""}collapse ${changed.length} blank run(s) in ## 附录 to 1 line each\n${perRun}\n`;
  const extra = { blankRuns: changed };
  return commitWithBaseline(context, file, loaded, errors, baseline, lines, dryRun, { receipt: `sync --blank-lines: collapsed ${changed.length} run(s)`, report, extra });
}

export function syncMergeNearby(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  const blocks = bodyBlocks(ledger);
  const edits: { block: ReturnType<typeof bodyBlocks>[number]; edit: NearbyMerge }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const block = bodyBlocksFor(ledger, id)[0];
    if (!block) continue;
    const bodyLines = loaded.lines.slice(block.line - 1, block.end);
    const merged = mergeNearbyCriteria(bodyLines, block.line - 1);
    // One prose-shaped supplement must not block every other issue in the
    // ledger; name it and keep going, like `--criteria-labels` does.
    if ("error" in merged) {
      skipped.push(`#${id} ${merged.error}`);
      continue;
    }
    if (merged.edit && (merged.edit.removals.length > 0 || merged.edit.canonical)) edits.push({ block, edit: merged.edit });
  }
  const skippedNote = skipped.length ? `issuemd sync --merge-nearby: skipped ${skipped.join("; ")}\n` : "";
  if (edits.length === 0) {
    const result = commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, !!v["dry-run"]);
    return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
  }

  let lines = [...loaded.lines];
  const receipts: string[] = [];
  // Apply from the bottom up so earlier line numbers stay valid.
  for (const { block, edit } of edits.sort((a, b) => b.block.line - a.block.line)) {
    const body = lines.slice(block.line - 1, block.end);
    // Remove from the bottom up first, then replace the canonical block, so
    // the canonical line numbers (computed before removal) stay valid.
    for (const { line, count } of [...edit.removals].sort((a, b) => b.line - a.line)) {
      body.splice(line - 1, count);
      // Collapse the separator the removed block left behind.
      if (body[line - 2]?.trim() === "" && body[line - 1]?.trim() === "") body.splice(line - 2, 1);
    }
    if (edit.canonical) body.splice(edit.canonical.line - 1, edit.canonical.count, ...edit.canonical.lines);
    lines = [...lines.slice(0, block.line - 1), ...body, ...lines.slice(block.end)];
    const id = idText(block.id);
    for (const { line, label, reason } of edit.removals) {
      const verb = reason === "merged" ? "merged" : reason === "pointer" ? "dropped pointer" : "dropped duplicate";
      // Report the absolute ledger line, like every other verb.
      receipts.push(`#${id} L${block.line + line - 1}: ${verb} **${label}**`);
    }
  }
  const result = commitWithBaseline(context, file, loaded, errors, baseline, lines, !!v["dry-run"], {
    receipt: "sync --merge-nearby",
    report: `${receipts.join("\n")}\n`,
  });
  return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
}

export function syncCriteriaLabels(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  v: Values,
): CliResult {
  // `new Map` from duplicate keys keeps the last one; the old code built this
  // map from the full block list, so keep that exact choice for repeated ids.
  const bodies = new Map([...bodyIdsOf(ledger)].map(([id, list]) => [id, list.at(-1)!] as const));
  const changes: { id: string; line: number; oldLabel: string; newLine: string }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const body = bodies.get(id);
    if (!body) continue;
    const bodyLines = loaded.lines.slice(body.line - 1, body.end);
    const repair = criteriaAliasRepair(bodyLines, body.line - 1);
    if (!repair) continue;
    if (!repair.eligible) {
      // With a canonical label present, the nearby block is merged, not renamed (dogfood #104).
      const merge = repair.reason?.startsWith("a canonical") ? `; merge it with issuemd sync ${shellQuote(file)} --merge-nearby` : "";
      const relabel = repair.qualified ? `; ${relabelAdvice(file, id, repair.qualified.label)}` : "";
      skipped.push(`#${id}: ${repair.reason ?? "nearby criteria labels need review"}${merge}${relabel}`);
      continue;
    }
    const candidate = repair.eligible;
    // Renaming prose that is not criteria-shaped would erase W261 and
    // promote a status sentence into the acceptance criteria (dogfood #104).
    const aliasBlock = labelBlock(bodyLines, candidate.line - body.line + 1, bodyLines.length, candidate.label);
    if (!blockHasListItems(aliasBlock) && !v.force) {
      skipped.push(`#${id}: the **${candidate.label}** block has no list items (prose is not criteria); write real criteria with ` +
        `issuemd criteria ${shellQuote(file)} ${id} --criteria-file - (--force renames the prose anyway)`);
      continue;
    }
    const source = loaded.lines[candidate.line - 1]!;
    const parsed = /^([ \t]{0,3})\*\*([^*]+)\*\*(.*)$/.exec(source);
    if (!parsed) continue;
    const colonInside = /[:：]\s*$/.test(parsed[2]!);
    const newLine = `${parsed[1]}**验收判据${colonInside ? "：" : ""}**${parsed[3]}`;
    changes.push({ id, line: candidate.line, oldLabel: candidate.label, newLine });
  }
  const skippedNote = skipped.length ? `issuemd sync --criteria-labels: skipped ${skipped.join("; ")}\n` : "";
  if (changes.length === 0) {
    const result = commitWithBaseline(context, file, loaded, errors, baseline, loaded.lines, !!v["dry-run"]);
    return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
  }
  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.line - a.line)) lines[change.line - 1] = change.newLine;
  const result = commitWithBaseline(context, file, loaded, errors, baseline, lines, !!v["dry-run"], { receipt: "sync --criteria-labels" });
  if (result.code !== 0) return result;
  const receipt = changes.map(({ id, line, oldLabel }) =>
    `updated #${id} criteria label at L${line}: ${JSON.stringify(oldLabel)} → "验收判据"`).join("\n");
  return { ...result, stderr: `${result.stderr}${receipt}\n${skippedNote}` };
}

export function syncTitles(
  context: RunContext,
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  baseline: NonNullable<CommitOptions["baselineWarnings"]>,
  prefer: "body" | "table",
  v: Values,
): CliResult {
  // Keyed by the full id: `21` and `21a` are different issues and must not
  // resolve to the same body block.
  const blocks = bodyBlocks(ledger);
  const byId = new Map([...bodyIdsOf(ledger)].map(([id, list]) => [id, list.at(-1)!] as const));
  const index = tableRange(ledger, "open");
  if (!index) return err("issuemd sync: the 索引 table is missing\n", 3);

  type Change = { id: string; oldSummary: string; title: string; rowLine: number; bodyLine?: number };
  const changes: Change[] = [];
  // Rows sync cannot touch (several ids share one summary) are reported, so
  // "nothing drifted" and "drifted but skipped" no longer look identical.
  const skipped: string[] = [];
  const unmoved: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
      const drifted = row.ids
        .map((span) => byId.get(spanText(span)))
        .some((block) => block != null && foldWhitespace(unescapeCell(block.title)) !== foldWhitespace(row.summary));
      if (drifted) skipped.push(row.ids.map(spanText).join(", "));
      continue;
    }
    const id = spanText(row.ids[0]!);
    const block = byId.get(id);
    if (!block) continue;
    // `\|` in a heading renders as `|`: not drift (E106 compares the same way).
    const title = unescapeCell(block.title);
    if (foldWhitespace(title) === foldWhitespace(row.summary)) {
      const progress = v["move-progress"] ? matchProgressCue(row.summary) : undefined;
      if (progress) unmoved.push(
        `issuemd sync --titles --move-progress: #${id} still has W260 progress text ` +
        `${JSON.stringify(progress.cue)} at summary column ${progress.column}. ` +
        "Review the issue, use 'issuemd rename FILE ID <title>', then preserve the progress note with 'issuemd body FILE ID --append --body-file -'.\n",
      );
      continue;
    }
    changes.push({ id, oldSummary: row.summary, title, rowLine: row.line, bodyLine: block.line });
  }
  const skippedNote = skipped.length === 0
    ? ""
    : `issuemd sync --titles: skipped ${skipped.length} multi-id row(s) whose summary differs from a body title ` +
      `(split the row first, then re-run): ${skipped.map((ids) => `#${ids}`).join("; ")}\n`;
  const notes = skippedNote + unmoved.join("");
  if (changes.length === 0) {
    // Same contract as every other dry-run: say "(no changes)", give the snapshot.
    return v["dry-run"]
      ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(context, loaded) + notes, meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } }
      : { code: 0, stdout: "(no changes)\n", stderr: notes, meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
  }

  // Only --prefer body loses the table wording; --prefer table copies it into
  // the heading, so there only real progress words are refused (review 11).
  const progress = changes.filter((change) => prefer === "body" || matchProgressCue(change.oldSummary) != null);
  if (prefer === "body" && progress.length > 0 &&
      (v.prefer !== "body" || (!v["move-progress"] && !v["drop-progress"]))) {
    const listed = progress.map(({ id, oldSummary, title }) => `  #${id}  摘要: ${oldSummary}；正文标题: ${title}`).join("\n");
    return err(
      `issuemd sync --titles: ${progress.length} summary(ies) differ from body titles; choosing the body would replace table text, nothing written\n` +
        `${listed}\n` +
        "choose --prefer body --move-progress to preserve the summary in the body, --prefer body --drop-progress to discard it, " +
        "or --prefer table to keep the summary\n",
      3,
    );
  }

  // --prefer table would copy the progress text into the body heading,
  // spreading exactly the drift W260 is about.
  if (prefer === "table" && progress.length > 0) {
    const listed = progress.map(({ id, oldSummary }) => `  #${id}  ${oldSummary}`).join("\n");
    return err(
      `issuemd sync --titles --prefer table: ${progress.length} table summary(ies) carry progress text; nothing written\n` +
        `${listed}\n` +
        "use --prefer body with --move-progress (keep it in the body) or --drop-progress, or rename those issues first\n",
      3,
    );
  }

  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.rowLine - a.rowLine)) {
    if (prefer === "body") {
      lines[change.rowLine - 1] = replaceCell(lines[change.rowLine - 1]!, 3, change.title);
    } else if (change.bodyLine != null) {
      lines[change.bodyLine - 1] = `### Issue ${change.id}: ${change.oldSummary}`;
    }
  }

  if (prefer === "body" && v["move-progress"]) {
    // Insert from the bottom up so earlier line numbers remain valid.
    const note = (summary: string) => `> **进展（来自旧表）**：${summary}`;
    for (const change of progress.sort((a, b) => (b.bodyLine ?? 0) - (a.bodyLine ?? 0))) {
      if (change.bodyLine == null) continue;
      // Anchor to the heading, not to "heading + 2": a body written with no
      // blank line after its heading would put the note in the next issue.
      const after = lines[change.bodyLine];
      lines = after !== undefined && after.trim() === ""
        ? insertLines(lines, change.bodyLine + 2, [note(change.oldSummary), ""])
        : insertLines(lines, change.bodyLine + 1, ["", note(change.oldSummary), ""]);
    }
  }

  const result = commitWithBaseline(context, file, loaded, errors, baseline, lines, !!v["dry-run"], { receipt: "sync --titles" });
  if (result.code !== 0) return notes ? { ...result, stderr: result.stderr + notes } : result;
  const changesNote = changes.map((change) => prefer === "body"
    ? `updated #${change.id} summary: ${JSON.stringify(change.oldSummary)} → ${JSON.stringify(change.title)}`
    : `updated #${change.id} body title: ${JSON.stringify(change.title)} → ${JSON.stringify(change.oldSummary)}`
  ).join("\n");
  const note = changesNote ? `${changesNote}\n` : "";
  return { ...result, stderr: result.stderr + note + notes };
}

export function fixTables(lines: string[], ledger: ReturnType<typeof parseLedger>): string[] {
  const missing = ledger.blocks.filter((block) => !block.separator);
  let result = [...lines];
  for (const block of [...missing].sort((a, b) => b.line - a.line)) {
    const width = block.rows[0]!.length;
    const separator = `|${"---|".repeat(width)}`;
    const inLedgerTable = ledger.sections.some(
      (section) =>
        (section.title === "索引" || section.title === "已关闭") &&
        block.line > section.line_start &&
        block.line <= section.line_end,
    );
    // A short separator (the right number of `---` cells, wrong count) is the
    // case the parser flags as "missing separator". Replacing that row is the
    // only fix that does not leave a malformed data row behind.
    const second = block.rows[1];
    const isShortSeparator =
      second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    const needsHeader = inLedgerTable && block.rows[0]!.join(" | ") !== COLUMN_HEADERS[width];
    if (isShortSeparator) {
      result = insertLines(removeLines(result, block.line + 1, 1), block.line + 1, [separator]);
    } else if (needsHeader) {
      result = insertLines(result, block.line, [canonicalHeaderLine(width), separator]);
    } else {
      result = insertLines(result, block.line + 1, [separator]);
    }
  }
  return result;
}

export function canonicalHeaderLine(width: number): string {
  return width === 4 ? formatRow(["#", "状态", "P", "摘要"]) : formatRow(["#", "状态", "P", "摘要", "判据"]);
}

export const COLUMN_HEADERS: Record<number, string> = {
  4: "# | 状态 | P | 摘要",
  5: "# | 状态 | P | 摘要 | 判据",
};

export const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

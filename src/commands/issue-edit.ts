/**
 * `new`, `rename`, `status`/`priority`, `limits`, `reopen` and `split`: single-issue edits.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { diagnosticKey, commitWithBaseline, commitFrom, commitEditPlan, commit, openLedger } from "../cli-commit.js";
import { type RunContext, checkPreviewInputs, snapshotNote } from "../cli-preview.js";
import { replayCommand } from "../cli-preview.js";
import { bodyBlocksFor, bodyIdsOf } from "../document-index.js";
import { archiveForCheck, archiveNameHint, expungedRefusal, isExpunged, loadFile, statusCategory, unusableLedger, Values } from "../cli-shared.js";
import { reconcileStamps, StampCounts } from "../round-stamps.js";
import { parseId, compareIds, rowHolding, spanCovers, IdSpan, idText } from "../issue-id.js";
import { inventoryCloseNotes } from "../close-notes.js";
import { archiveForReservations } from "../archive-reservations.js";
import { shellQuote } from "../cli-text.js";
import { expungedDestination } from "../expunge-to.js";
import { SPLIT_ID_LIMIT } from "../issue-id.js";
import { countSuffix, DEFAULT_LIMITS, effectiveLimits, allocatedMax, setIdMarker, expungedIds, formatIdRanges, skippedIds as skippedMarker, highWaterRecords, HIGH_WATER_MARKER, LIMITS_MARKER, limitsRecords, parseLedger, Diagnostic } from "../ledger.js";
import { checkParsedLedger, measureBody, PRIORITIES, summaryKey } from "../ledger-check.js";
import { archivedCitations, reservedProseReferences } from "../ledger-search.js";
import { bodySkeleton, extractCriteria, unescapeCell, formatRow, insertBlock, insertLines, removeLines, replaceCell, tableRange, bodyInsertAt } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { createParseIndex } from "../parse-index.js";
import { renameEdits, LineEdit } from "../edit-plan.js";
import { COMMANDS } from "../cli-help.js";
import { unreadableHolding } from "../cli-format.js";
import { badIdText, err, missingIssue, ok, CliResult } from "../cli-result.js";
import { planReopen, REOPEN_HISTORY_LABEL as reopenHistoryLabel } from "../reopen-workflow.js";
import { perIdRefusal, readBodyFile, introducedDuplicateNote, criteriaAliasWriteHint, extraArguments, withBodyBudget, withStampCounts } from "./write-shared.js";

/** The skipped marker holds at most this many ids (E133); `new --id N` records a jump only within it. */
export const MAX_JUMPED_IDS = 100_000;

export function titleProblem(title: string): string | null {
  // Raw comment delimiters in a generated Markdown heading can hide the rest
  // of the document even though they look like ordinary title text.
  if (title.includes("<!--") || title.includes("-->")) {
    return "the title contains a raw HTML comment delimiter; write it as '< !--' or '&lt;!--' instead.";
  }
  // new/rename refuse an empty title up front; reopen of an empty summary
  // would otherwise write `### Issue N: ` (round-twelve probe).
  if (title.trim() === "") return "the title is empty.";
  // A heading ending in a count is E121 (spec §2.2); say it before the gate does.
  if (countSuffix(title)) {
    return "the title ends with a count like '（2）'; headings must not carry counts (E121). Drop or reword it.";
  }
  return titleEndsWithHash(title);
}

export function titleEndsWithHash(title: string): string | null {
  const hashes = /#+\s*$/.exec(title);
  if (!hashes) return null;
  const before = title.slice(0, hashes.index);
  // The heading template inserts `: ` before the title, so a title that is
  // *only* hashes is also followed by a space in the rendered heading.
  if (before !== "" && !/\s$/.test(before)) return null; // `C#` is fine
  const stem = before.trim();
  return "the title ends with '#'; Markdown strips a trailing '#' as a heading's closing marker, " +
    `so the body title would not match the summary. Rephrase it (e.g. '${stem ? `${stem} ` : ""}hash #').`;
}

export function writeHighWaterMark(lines: string[], ledger: ReturnType<typeof parseLedger>, value: number): string[] {
  const marker = `${HIGH_WATER_MARKER} ${value} -->`;
  const records = highWaterRecords(ledger);
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const at = firstH2 > 1 && lines[firstH2 - 2]?.trim() === "" ? firstH2 - 1 : firstH2;
  return insertLines(lines, at, [marker]);
}

export function writeLimitsMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, values: { bodyBytes: number; bodyLines: number } | null): string[] {
  const records = limitsRecords(ledger);
  if (values == null) {
    let updated = [...lines];
    for (const record of [...records].reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const marker = `${LIMITS_MARKER} body-bytes=${values.bodyBytes} body-lines=${values.bodyLines} -->`;
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const at = firstH2 > 1 && lines[firstH2 - 2]?.trim() === "" ? firstH2 - 1 : firstH2;
  return insertLines(lines, at, [marker]);
}

export function cmdLimitsForId(file: string, id: string, v: Values): CliResult {
  const conflicting = (["body-bytes", "body-lines", "clear", "dry-run", "if-unchanged"] as const)
    .filter((name) => v[name] != null).map((name) => `--${name}`);
  if (conflicting.length > 0) return err(`issuemd limits: --id cannot be combined with ${conflicting.join(", ")}\n`, 2);
  const bad = badIdText("limits", id);
  if (bad) return bad;
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const found = findRow(ledger, id);
  const block = found?.table === "open" ? bodyBlocksFor(ledger, id)[0] : undefined;
  if (!block) {
    const reason = found ? `#${id} has no open body` : `no such issue: ${id}`;
    return { ...err(`issuemd limits: ${reason}\n`, 3), meta: { id } };
  }
  const { bodyBytes, bodyLines } = measureBody(ledger.lines, block.line, block.end);
  const { bodyBytes: maxBytes, bodyLines: maxLines } = effectiveLimits(ledger);
  const limits = { bodyBytes: maxBytes, bodyLines: maxLines };
  const remaining = { bodyBytes: maxBytes - bodyBytes, bodyLines: maxLines - bodyLines };
  if (v.json) return ok(JSON.stringify({ file, snapshot: loaded.byteSnapshot(), id, bodyBytes, bodyLines, limits, remaining }, null, 2) + "\n");
  return ok(`#${id} body: ${bodyBytes} bytes / limit ${maxBytes} (${remaining.bodyBytes} remaining), ` +
    `${bodyLines} lines / limit ${maxLines} (${remaining.bodyLines} remaining)\n`);
}

export function cmdLimits(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.limits.usage}\n`, 2);
  }
  if (v.id != null) return cmdLimitsForId(file, v.id, v);
  const bytes = v["body-bytes"];
  const linesOption = v["body-lines"];
  if (v.clear && (bytes != null || linesOption != null)) {
    return err("issuemd limits: --clear removes the marker; do not combine it with --body-bytes or --body-lines\n", 2);
  }
  if (!v.clear && bytes == null && linesOption == null) {
    return err(`issuemd limits: nothing to do; pass ${"`"}--body-bytes N${"`"}, ${"`"}--body-lines N${"`"} or ${"`"}--clear${"`"}\nusage: ${COMMANDS.limits.usage}\n`, 2);
  }
  const positive = (raw: string, flag: string): number | CliResult => {
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      return err(`issuemd limits: ${flag} expects a positive whole number, got '${raw}'\n`, 2);
    }
    return Number(raw);
  };
  const values: { bodyBytes: number; bodyLines: number } = { ...DEFAULT_LIMITS };
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const unsafe = limitsRecords(ledger).filter(({ unsafeToRewrite }) => unsafeToRewrite);
  if (unsafe.length > 0) {
    const locations = unsafe.map(({ line }) => `L${line}`).join(", ");
    return err(`issuemd limits: W267 the limits marker must be a standalone comment (${locations}); repair it without removing neighboring text\n`, 2);
  }
  const current = effectiveLimits(ledger);
  values.bodyBytes = current.bodyBytes;
  values.bodyLines = current.bodyLines;
  if (bytes != null) {
    const parsed = positive(bytes, "--body-bytes");
    if (typeof parsed !== "number") return parsed;
    values.bodyBytes = parsed;
  }
  if (linesOption != null) {
    const parsed = positive(linesOption, "--body-lines");
    if (typeof parsed !== "number") return parsed;
    values.bodyLines = parsed;
  }
  const lines = writeLimitsMarker(loaded.lines, ledger, v.clear ? null : values);
  const change: string[] = [];
  if (values.bodyBytes !== current.bodyBytes) change.push(`body-bytes ${current.bodyBytes} → ${values.bodyBytes}`);
  if (values.bodyLines !== current.bodyLines) change.push(`body-lines ${current.bodyLines} → ${values.bodyLines}`);
  const receipt = v.clear ? "limits cleared" : `limits ${change.join(", ") || "marker updated"}`;
  return commitWithBaseline(context, file, loaded, errors, { parsed: ledger, warnings: baselineWarnings }, lines, !!v["dry-run"], { receipt });
}

export function cmdNew(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (rest.length > 1) return extraArguments("new", rest.slice(1));
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.new.usage}\n`, 2);
  }
  if (v.title == null || v.title.trim() === "") return err("issuemd new: --title is required\n", 2);
  const title = unescapeCell(v.title.trim().replace(/\s+/g, " "));
  const badTitle = titleProblem(title);
  if (badTitle) return err(`issuemd new: ${badTitle}\n`, 2);
  const status = v.status ?? "未决";
  const priority = v.priority ?? "P2";
  if (!PRIORITIES.includes(priority)) {
    return err(`issuemd new: --priority expects one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${priority}'\n`, 2);
  }
  const category = statusCategory(status);
  if (!category) return err(`issuemd new: unknown status '${status}'\n`, 2);
  if (category === "closed") {
    return err(
      `issuemd new: '${status}' is a closed status; create the issue open, then run ` +
        `'issuemd close FILE ID --status ${status} --criteria "…"'\n`,
      2,
    );
  }

  const bodyFile = v["body-file"];
  const inputRefusal = checkPreviewInputs(context, file, "new", v, "body-file");
  if (inputRefusal) return inputRefusal;
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;

  // A retried `new` (the first call landed, its reply was lost) is the usual
  // way a ledger grows a duplicate. Refuse and name the existing issue so the
  // caller can treat it as filed (dogfood #34); closed rows never block.
  const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(title));
  if (twin && !v["allow-duplicate-title"]) {
    const ids = twin.ids.map(spanText);
    const showId = `${twin.ids[0]!.start}${twin.ids[0]!.suffix}`;
    return {
      ...err(`issuemd new: open issue #${ids.join(", ")} already has this summary ('${twin.summary}'); nothing written. ` +
        "Use --allow-duplicate-title only to create a separate issue.\n" +
        `Inspect the existing issue: issuemd show ${shellQuote(file)} ${showId}\n`, 2),
      meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [], existing: { ids, summary: twin.summary } },
    };
  }

  const records = highWaterRecords(ledger);
  if (records.some((record) => record.value == null)) {
    return err("issuemd new: the allocation high-water mark is malformed; repair its preamble marker before allocating another id\n", 3);
  }
  // Round 40 (spec §11 B2): expunged ids are never handed out again, so a
  // marker this run cannot read stops allocation like a bad high-water mark.
  const badMarker = [...expungedIds(ledger).problems, ...skippedMarker(ledger).problems][0];
  if (badMarker) {
    return err(`issuemd new: E133 at L${badMarker.line}: ${badMarker.message}; repair it before allocating another id\n`, 3);
  }
  const noteInventory = inventoryCloseNotes(ledger);
  const unknownNote = noteInventory.problems.find((problem) => !problem.id);
  if (unknownNote) return err(`issuemd new: W273 at L${unknownNote.line} has an unknown close note owner; repair it before allocating an id\n`, 3);
  const noteReservations = new Set(noteInventory.reservedIds);
  const max = allocatedMax(ledger);
  // Ids cited by W225 tables are reserved but not issues: skip them one by
  // one instead of jumping past the largest (an error-code table citing 500
  // must not move the next issue to 501).
  const { archive: reservingArchive, warning: archiveWarning } = archiveForReservations(file, ledger);
  // Round 40 §11 S2: moved close-note frames keep their id reserved.
  for (const { kind, key } of reservingArchive?.frames ?? []) if (kind === "close-note") noteReservations.add(key.split(".")[0]!);
  const proseReservations = new Map(reservedProseReferences(ledger, reservingArchive).reverse().map((reference) => [reference.id, reference]));
  let next = max + 1;
  // Ids allocation stepped over, for one explanatory note. A prose reference is
  // named with its line; a cited span is reported once, never per id (dogfood
  // #171: `new` silently filed #22 over `见本台账 #21`).
  const skippedIds: { id: string; line?: number; cited?: true; archived?: { kind: string; key: string } }[] = [];
  // Round 39 #248: a moved round's numbered table still reserves its ids.
  const framedCitations = archivedCitations(reservingArchive);
  const framedHolding = (id: string) => {
    const wanted = parseId(id);
    return wanted ? framedCitations.find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
  };
  // Round 40 §11 S3: ids an earlier `new` stepped over stay taken even if the
  // prose that cited them is gone.
  const skippedMarked = skippedMarker(ledger).ids;
  if (v.id == null) while (Number.isSafeInteger(next)) {
    if (skippedMarked.has(next)) { next++; continue; }
    const cited = unreadableHolding(ledger, String(next), ledger.cited) ?? framedHolding(String(next));
    const prose = proseReservations.get(String(next));
    if (!cited && !prose && !noteReservations.has(String(next))) break;
    if (prose) skippedIds.push({ id: String(next), line: prose.line, ...(prose.archived ? { archived: prose.archived } : {}) });
    // Step over the whole cited span at once (`1–900000000` must not loop).
    const span = cited?.ids?.find((s) => s.suffix === "" && s.start <= next && next <= s.end);
    if (cited && !prose) skippedIds.push({ id: span && span.end > next ? `${next}–${span.end}` : String(next), cited: true, ...("archived" in cited ? { archived: cited.archived } : {}) });
    next = span ? span.end + 1 : next + 1;
  }
  let idText = String(next);
  if (v.id == null && !Number.isSafeInteger(next)) {
    return err(
      `issuemd new: the next id after ${max} is outside the supported integer range; pass --id explicitly\n`,
      2,
    );
  }
  // Ids are never recycled (spec §4.4). An explicit `--id` at or below the
  // historical maximum is the only place a "new number" can be a reused one,
  // so W211 is raised here rather than by the history-free `check`.
  let reusedNumber = false;
  let registersNote = "";
  let claimsSkipped = false;
  if (v.id != null) {
    // Ids are `\d+[a-z]?` (the real ledgers contain `393b`), not plain ints.
    if (!/^[1-9]\d*[a-z]?$/.test(v.id) || parseId(v.id) == null) {
      return err(`issuemd new: --id expects a positive id like 42 or 393b, got '${v.id}'\n`, 2);
    }
    idText = v.id;
    // `2` and `2a` are distinct issues, so a suffixed id is always genuinely
    // new; only a bare number at or below the current max can be a reuse.
    claimsSkipped = /^\d+$/.test(idText) && skippedMarked.has(Number.parseInt(idText, 10));
    reusedNumber = /^\d+$/.test(idText) && Number.parseInt(idText, 10) <= max && !claimsSkipped;
    if (findRow(ledger, idText)) return err(`issuemd new: id ${idText} already exists\n`, 2);
    if (isExpunged(ledger, idText)) {
      const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
      return expungedRefusal(`issuemd new: id ${idText} was expunged${suffix}; expunged ids are never reused, pick another id`, 2, path, notes);
    }
    if (noteReservations.has(idText)) return err(`issuemd new: id ${idText} is reserved by close note history\n`, 2);
    const bad = unreadableHolding(ledger, idText);
    if (bad) return err(`issuemd new: id ${idText} already exists in an unreadable row (L${bad.line}: ${bad.reason})\n`, 2);
    // A number reserved only by prose (`见 #21`, W271) is what W271 asks the
    // user to register; an explicit --id does exactly that and says so
    // (dogfood #171). Rows, notes and cited tables still refuse.
    const reference = proseReservations.get(idText);
    if (reference?.archived) {
      registersNote = `note: registers #${idText} referenced in archived ${reference.archived.kind} frame ${reference.archived.key}\n`;
    } else if (reference) {
      registersNote = `note: registers #${idText} referenced at L${reference.line} ('${ledger.lines[reference.line - 1]!.trim()}')\n`;
    }
    const cited = unreadableHolding(ledger, idText, ledger.cited);
    if (cited) {
      return err(
        `issuemd new: id ${idText} is reserved: L${cited.line} is ${cited.reason}; ` +
          "pick another id, or rename that table's '#' column if its numbers are not issues\n",
        2,
      );
    }
    const framed = framedHolding(idText);
    if (framed) {
      return err(
        `issuemd new: id ${idText} is reserved: a table in archived ${framed.archived.kind} frame ${framed.archived.key} cites it; ` +
          (rowHolding(ledger.rows.open, framed.archived.key.replace(/\.\d+$/, ""))
            ? `to put that round back first: issuemd body ${shellQuote(file)} ${framed.archived.key.replace(/\.\d+$/, "")} --from-archive --dry-run (then --if-unchanged S), then edit the table or pick another id\n`
            : "pick another id\n"),
        2,
      );
    }
  }
  const span = parseId(idText);
  if (!span) return err(`issuemd new: '${idText}' is not a valid issue id\n`, 2);
  // Round 40 fix wave: ids an explicit --id jumps over (past the next free
  // one) go into the skipped marker in this write, so W282 does not report
  // them and `sync --expunged` cannot burn them; `new --id` still files them.
  // This extends spec §7 (prose-only skips). Ids held otherwise (a cited
  // table, a close note, the expunged marker) keep their own reservation.
  let jumped: number[] = [];
  const jumpsTooFar = v.id != null && span.start - max - 1 > MAX_JUMPED_IDS;
  if (v.id != null && !jumpsTooFar) {
    for (let id = max + 1; id < span.start; id++) {
      const text = String(id);
      if (skippedMarked.has(id) || isExpunged(ledger, text) || noteReservations.has(text)) continue;
      if (unreadableHolding(ledger, text, ledger.cited) || framedHolding(text)) continue;
      jumped.push(id);
    }
  }

  let body: string[];
  let stampCounts: StampCounts | undefined;
  if (bodyFile != null) {
    const read = readBodyFile(context, bodyFile);
    if ("code" in read) return read;
    // An initial body is not a review round and has no stamps to keep: a
    // copied stamp is foreign and goes, as in a create-by-replace (§8 R7).
    const reconciled = reconcileStamps([], read.lines);
    stampCounts = reconciled;
    body = [`### Issue ${idText}: ${title}`, "", ...reconciled.lines, ""];
  } else {
    body = bodySkeleton(idText, title);
  }

  const index = tableRange(ledger, "open");
  if (!index) return err("issuemd new: the 索引 table is missing\n", 3);

  // Keep the index ascending: insert before the first row with a larger id.
  const insertAt = (() => {
    for (const row of ledger.rows.open) {
      if (compareIds(row.ids[0]!, span) > 0) return row.line;
    }
    return index.end + 1;
  })();

  let lines = insertLines(loaded.lines, insertAt, [formatRow([idText, status, priority, title])]);
  // The body position is computed after the index edit, which sits above 正文
  // and therefore shifts every later line by one.
  const afterIndex = parseLedger(lines.join("\n"));
  const shiftedBody = afterIndex.sections.find((section) => section.level === 2 && section.title === "正文");
  if (!shiftedBody) return err("issuemd new: the 正文 section is missing\n", 3);
  lines = insertBlock(lines, bodyInsertAt(afterIndex, span, shiftedBody.line_end), body);
  // Ids stepped over for a prose reference go into the skipped marker in the
  // same write; filing a skipped id with --id N takes it out.
  const proseSkipped = skippedIds.filter(({ line, archived }) => line != null && !archived).map(({ id, line }) => ({ id: Number(id), line: line! }));
  // The marker holds at most 100,000 ids (E133); past that the jump is not recorded.
  const jumpOverflow = skippedMarked.size + proseSkipped.length + jumped.length > MAX_JUMPED_IDS;
  if (jumpOverflow) jumped = [];
  const wantSkipped = new Set([...skippedMarked, ...proseSkipped.map(({ id }) => id), ...jumped]);
  if (claimsSkipped) wantSkipped.delete(Number.parseInt(idText, 10));
  const markerChanged = wantSkipped.size !== skippedMarked.size || [...wantSkipped].some((id) => !skippedMarked.has(id));
  if (markerChanged) lines = setIdMarker(lines, ledger, "skipped", [...wantSkipped]);
  lines = writeHighWaterMark(lines, markerChanged ? parseLedger(lines.join("\n")) : ledger, Math.max(max, span.start));

  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const committed = commit(context, file, loaded, errors, lines, !!v["dry-run"], {
    receipt: `#${idText} new`,
    baselineWarnings: { parsed: ledger, warnings: baselineWarnings },
    observeCheck(report, candidate) {
      if (bodyFile != null && report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
    },
    validateCandidate(candidate) {
      // A body citing its own new id is not a collision, with or without
      // --id (dogfood #171); only a table citation in the candidate reserves.
      // W225 table citations are still checked here: an inserted body cannot
      // create one, and the candidate is where the row now lives.
      const cited = unreadableHolding(candidate, idText, candidate.cited);
      if (!cited) return;
      return err(
        `issuemd new: id ${idText} is reserved by a table in the proposed ledger ` +
          `(L${cited.line}, IDs ${(cited.ids ?? []).map(spanText).join(", ")}); ` +
          "nothing written. Pick another --id or edit the incoming reference table.\n",
        2,
      );
    },
  });
  // A caller that let `new` pick the id must learn it from this reply:
  // re-listing to guess "the newest row" races with other writers.
  const result = committed.code === 0 && !v["dry-run"] ? { ...committed, stdout: `${idText}\n` } : committed;
  // The citing line as `check` reports it after this write (the new row,
  // body and markers shift it), not the line it had before.
  const written = proseSkipped.length > 0 ? new Map(reservedProseReferences(parseLedger(lines.join("\n")), reservingArchive).reverse().map((reference) => [reference.id, reference.line])) : new Map<string, number>();
  const cites = proseSkipped.map(({ id, line }) => ({ id, line: written.get(String(id)) ?? line }));
  const skippedJson = [...cites.map(({ id, line }) => ({ id, cited: [{ line }] })), ...jumped.map((id) => ({ id, cited: [] }))].sort((a, b) => a.id - b.id);
  if (result.meta) result.meta = { ...result.meta, id: idText, extra: { ...result.meta.extra, skipped: skippedJson } };
  const warnings: string[] = archiveWarning ? [archiveWarning] : [];
  if (committed.code === 0) {
    // Ids that went into the marker get one note each (below); the summary
    // names only the ones reserved elsewhere (a cited table, an archive frame).
    const parts = skippedIds.filter(({ line, archived }) => line == null || archived).map(({ id, cited, archived }) =>
      cited ? `#${id} (reserved by a cited table${archived ? ` in archived ${archived.kind} frame ${archived.key}` : ""})` : archived ? `#${id} (reserved by a reference in archived ${archived.kind} frame ${archived.key})` : `#${id}`);
    if (parts.length > 0) warnings.push(`note: skipped ${parts.join(", ")}; filed #${idText}\n`);
    for (const { id, line } of cites) {
      const candidate = String(id);
      if (!v["dry-run"]) {
        warnings.push(`note: skipped #${id} (cited at L${line}); filed #${idText}\n`);
      } else {
        const sourceLine = proseReservations.get(candidate)?.line ?? line;
        const blocked = noteReservations.has(candidate) || isExpunged(ledger, candidate) ||
          findRow(ledger, candidate) || unreadableHolding(ledger, candidate) ||
          unreadableHolding(ledger, candidate, ledger.cited) || framedHolding(candidate);
        const action = blocked ? "; it also has another reservation" : bodyFile === "-"
          ? `; if this is the intended id, pipe the same body bytes into a fresh preview with --id ${id}`
          : `; if this is the intended id, re-run the preview: ${replayCommand(context.argv, new Set(["--if-unchanged"]), `--id ${id}`)}`;
        warnings.push(`note: would skip #${id} (cited at L${sourceLine}) and file #${idText}${action}\n`);
      }
    }
    if (jumpsTooFar || jumpOverflow) warnings.push(`note: --id ${idText} jumps over too many ids for the skipped marker (at most ${MAX_JUMPED_IDS}); they are not recorded\n`);
    if (jumped.length > 0) warnings.push(`note: skipped ${formatIdRanges(jumped).replaceAll("-", "–").replaceAll(",", ", ").replace(/(^|, )/g, "$1#")} (jumped over by --id ${idText}); file one later with issuemd new FILE --id N\n`);
  }
  if (result.code === 0 && registersNote) warnings.push(registersNote);
  if (reusedNumber) {
    warnings.push(`W211: id ${idText} is at or below the highest existing id ${max}; numbers are not recycled\n`);
  }
  if (title.includes("|")) {
    warnings.push("W205: the title contains a pipe; it was escaped in the table cell\n");
  }
  if (result.code === 0) {
    const aliasHint = criteriaAliasWriteHint(file, lines, idText);
    if (aliasHint) warnings.push(aliasHint);
    const duplicate = introducedDuplicateNote(committed.meta?.warnings, idText);
    if (duplicate) warnings.push(duplicate);
  }
  const withWarnings = result.code === 0 && warnings.length > 0 ? { ...result, stderr: result.stderr + warnings.join("") } : result;
  return withStampCounts(withBodyBudget(withWarnings, file, loaded, idText, budgetCandidate), stampCounts);
}

export function cmdReopen(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.reopen.usage}\n`, 2);
  }
  const reopenStatus = v.status ?? "未决";
  if (statusCategory(reopenStatus) !== "open") {
    return err(`issuemd reopen: --status expects an open status (未决 / 部分解决 / 观察), got '${reopenStatus}'\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger } = opened;

  const found = findRow(ledger, idText);
  if (!found && isExpunged(ledger, idText)) {
    const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
    return expungedRefusal(`issuemd reopen: no such issue: ${idText}; #${idText} was expunged${suffix} and cannot be reopened`, 2, path, notes);
  }
  if (!found) return missingIssue("reopen", idText);
  const refused = perIdRefusal("reopen", idText, found);
  if (refused) return refused;
  if (found.table === "open") {
    // Already open. Without --status there is nothing to do: the default
    // target is 未决, but silently turning 观察 into 未决 is a change nobody
    // asked for (round 14 review). An explicit, different open status is a
    // plain status update. Neither can create a second open row, so the
    // duplicate-summary guard below does not apply to this branch.
    const wanted = v.status;
    if (wanted == null || wanted === found.row.status) {
      return v["dry-run"]
        ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(context, loaded), meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } }
        : { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
    }
    const edit = { line: found.row.line, text: replaceCell(loaded.lines[found.row.line - 1]!, 1, wanted) };
    return commitEditPlan(context, file, { source: opened, edits: [edit] }, !!v["dry-run"], { receipt: `#${idText} status ${found.row.status} → ${wanted}` });
  }
  // Closed rows may carry summaries that cannot be a body heading (older
  // ledgers); reopening needs one, so name the fix instead of failing the gate.
  const badSummary = titleProblem(found.row.summary);
  if (badSummary) {
    return err(
      `issuemd reopen: #${idText}'s summary cannot be a body heading: ${badSummary}\n` +
        `rename it first: issuemd rename ${file} ${idText} "…"\n`,
      2,
    );
  }
  // Reopening is the third way two open rows end up with one summary (a
  // duplicate closed as 并入, then reopened); refuse it like new/rename.
  if (!v["allow-duplicate-title"]) {
    const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(found.row.summary));
    if (twin) {
      return err(
        `issuemd reopen: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          `nothing written. Rename one of them (issuemd rename ${file} ${idText} "…") or add --allow-duplicate-title\n`,
        2,
      );
    }
  }

  const plan = planReopen({
    source: opened, found, file, quotedFile: shellQuote(file), idText, reopenStatus,
    skeleton: v.skeleton === true, readCriteriaArchive: () => archiveForCheck(loaded.path),
  });
  if ("code" in plan) return err(plan.message, plan.code);
  const { edit, criteriaPromoted, skeletonReason, bodyLines, restored } = plan;

  const committed = commitEditPlan(context, file, edit, !!v["dry-run"], {
    preserveTrailingBlanks: plan.preserveTrailingBlanks,
    receipt: `#${idText} reopened as ${reopenStatus}`,
    ...(criteriaPromoted ? { extra: { criteriaPromoted } } : {}),
  });
  if (committed.code !== 0) return committed;
  const promotedNote = criteriaPromoted
    ? `note: #${idText} criteria in the table differ from the body; the table's ${criteriaPromoted.to.length} item${criteriaPromoted.to.length === 1 ? "" : "s"} ` +
      `${v["dry-run"] ? "would become" : "are now"} 验收判据, the old block is kept as **${reopenHistoryLabel}**\n`
    : "";
  const result = promotedNote ? { ...committed, stderr: committed.stderr + promotedNote } : committed;
  // With no kept-body archive the reopened body is a skeleton rebuilt from the
  // row, not the text that was there before close. Say so instead of letting an
  // empty `**现象**：` look like the real (now-deleted) body (dogfood #191).
  const skeletonNote = skeletonReason !== undefined
    ? `note: #${idText} was reopened with a skeleton body because its backed-up body cannot be restored (${skeletonReason}); ` +
      `the archive pointer was removed and the archive file left as it is\n`
    : !restored
    ? `note: #${idText} had no kept-body archive, so this reopened body is a skeleton rebuilt from the table row; ` +
      `its acceptance criteria (and closure reason, if any) were restored, but the previous free-form body is not available here. ` +
      `Recover it from git (git log -p -- ${file}). A default close backs a prose body up to ${archiveNameHint(file)} so reopen can restore it; ` +
      `'close --note' records evidence without reopening.\n`
    : "";
  if (extractCriteria(bodyLines.slice(1)) != null) {
    return skeletonNote ? { ...result, stderr: result.stderr + skeletonNote } : result;
  }
  return {
    ...result,
    stderr: result.stderr + skeletonNote + `issuemd reopen: #${idText} has no acceptance criteria; add **验收判据** before closing (W261)\n`,
  };
}

export function cmdRename(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  const title = rest[2];
  if (rest.length > 3 && rest.slice(1, -1).every((value) => parseId(value) != null)) {
    return err("issuemd rename: rename changes one issue per write; titles differ per issue, so run it once per id\n", 2);
  }
  if (file == null || idText == null || title == null || rest.length !== 3) {
    return err(`usage: ${COMMANDS.rename.usage}\n`, 2);
  }
  const next = unescapeCell(title.trim().replace(/\s+/g, " "));
  if (next === "") return err("issuemd rename: title must not be empty\n", 2);
  const badTitle = titleProblem(next);
  if (badTitle) return err(`issuemd rename: ${badTitle}\n`, 2);
  const source = openLedger(context, file, v["if-unchanged"]);
  if ("code" in source) return source;
  const { ledger } = source;

  const found = findRow(ledger, idText);
  if (!found) return missingIssue("rename", idText);
  const refused = perIdRefusal("rename", idText, found);
  if (refused) return refused;
  // The table summary may already match while the body or kept-body archive
  // has drifted. Only bypass duplicate detection here; let the full candidate
  // reach commit(), whose byte comparison decides whether this is a no-op.
  const sameSummary = next === found.row.summary;
  // Renaming is the other way two open rows end up with one summary; refuse
  // it like `new` does (dogfood #34).
  if (!sameSummary && found.table === "open" && !v["allow-duplicate-title"]) {
    const twin = ledger.rows.open.find(
      (row) => row.line !== found.row.line && summaryKey(row.summary) === summaryKey(next),
    );
    if (twin) {
      return err(
        `issuemd rename: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          "nothing written. To use it anyway, add --allow-duplicate-title\n",
        2,
      );
    }
  }

  const { edits, changes } = renameEdits(source, found, idText, next);
  const result = commitEditPlan(context, file, { source, edits }, !!v["dry-run"], { receipt: `#${idText} renamed` });
  if (result.code !== 0) return result;
  const titles = changes.map(({ copy, old }) => `updated #${idText} ${copy}: ${JSON.stringify(old)} → ${JSON.stringify(next)}\n`).join("");
  const pipe = next.includes("|") ? "W205: the new title contains a pipe; it was escaped in the table cell\n" : "";
  return { ...result, stderr: result.stderr + titles + pipe };
}

export function cmdCell(context: RunContext, verb: "priority" | "status", rest: string[], v: Values): CliResult {
  const file = rest[0];
  const next = rest.at(-1);
  if (file == null || next == null || rest.length < 3) return err(`usage: ${COMMANDS[verb].usage}\n`, 2);
  const ids = rest.slice(1, -1);
  const batch = ids.length > 1;
  if (batch && new Set(ids).size !== ids.length) return err(`issuemd ${verb}: an id is repeated in ${ids.join(" ")}\n`, 2);
  const to = verb === "status" ? statusCategory(next) : undefined;
  if (verb === "priority" && !PRIORITIES.includes(next)) {
    const hint = batch || parseId(next) ? " (the last argument is the value)" : "";
    return err(`issuemd priority: expected one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${next}'${hint}\n`, 2);
  }
  if (verb === "status" && !to) return err(`issuemd status: unknown status '${next}'${batch ? " (the last argument is the value)" : ""}\n`, 2);
  const source = openLedger(context, file, v["if-unchanged"]);
  if ("code" in source) return source;
  const { loaded, ledger } = source;
  const index = batch ? createParseIndex(() => ledger) : undefined;
  const problems: CliResult[] = [];
  const edits: LineEdit[] = [];
  const receipts: string[] = [];
  const skipped: string[] = [];
  const describe = (value: string) => verb === "priority" ? value || "(none)" : value;
  for (const id of ids) {
    const found = index ? index.findRow(id) : findRow(ledger, id);
    if (!found) { problems.push(missingIssue(verb, id)); continue; }
    const refused = perIdRefusal(verb, id, found);
    if (refused) { problems.push(refused); continue; }
    if (to) {
      // For a misspelled status, repair within the table the row lives in.
      const current = statusCategory(found.row.status) ?? found.table;
      if (current !== to) {
        problems.push(err(`issuemd status: #${id} is ${found.row.status} (${current}); ${next} is ${to} — use '${to === "closed" ? "issuemd close" : "issuemd reopen"}'\n`, 2));
        continue;
      }
    }
    const from = found.row[verb];
    if (batch && from === next) { skipped.push(`#${id} already ${describe(next)}`); continue; }
    const line = found.row.line;
    edits.push({ line, text: replaceCell(loaded.lines[line - 1]!, verb === "priority" ? 2 : 1, next) });
    receipts.push(`#${id} ${verb} ${describe(from)} → ${describe(next)}`);
  }
  if (problems.length > 0) {
    if (!batch) return problems[0]!;
    const code = problems.some((problem) => problem.code === 2) ? 2 : 1;
    return {
      code, stdout: "", stderr: problems.map((problem) => problem.stderr).join("") + `issuemd ${verb}: nothing written (${problems.length} of ${ids.length} id(s) refused)\n`,
      meta: { dryRun: !!v["dry-run"], snapshot: "", warnings: [], ids },
    };
  }
  const result = commitEditPlan(context, file, { source, edits }, !!v["dry-run"], {
    ...(skipped.length ? { report: `${skipped.join("; ")}\n` } : {}),
    receipt: receipts.join(", "),
  });
  return batch && result.meta ? { ...result, meta: { ...result.meta, ids } } : result;
}

export function cmdSplit(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.split.usage}\n`, 2);
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("split", idText);
  if (!found.inRange && found.row.ids.length === 1) {
    return err(`issuemd split: #${idText} already has a row of its own\n`, 2);
  }
  const total = found.row.ids.reduce((sum, span) => sum + (span.end - span.start + 1), 0);
  if (total > SPLIT_ID_LIMIT) {
    return err(`issuemd split: the row holds ${total} ids; splitting more than ${SPLIT_ID_LIMIT} is refused (split it by hand in parts)\n`, 2);
  }
  const spans: IdSpan[] = found.row.ids
    .flatMap((span) => Array.from({ length: span.end - span.start + 1 }, (_, at): IdSpan => (
      span.start === span.end ? span : { start: span.start + at, end: span.start + at, suffix: "" })))
    .sort(compareIds);
  const { row, table } = found;
  const cells = (id: string) => table === "open"
    ? [id, row.status, row.priority, row.summary]
    : [id, row.status, row.priority, row.summary, row.criteria];
  // A split used to write an empty skeleton body for every id that had none.
  // That turned the row's E102 ("index ID has no body") into silence or a
  // W212 duplicate: one legal write made `check` less honest (dogfood #64).
  // Bodies stay as they are; ids without one keep their E102 and are named.
  const bodyIds = bodyIdsOf(ledger);
  let lines = removeLines(loaded.lines, row.line, 1);
  lines = insertLines(lines, row.line, spans.map((span) => formatRow(cells(spanText(span)))));
  const missing = table === "open"
    ? spans.filter((span) => !bodyIds.has(`${span.start}${span.suffix}`)).map(spanText)
    : [];
  const rowIds = new Set(spans.map(spanText));
  const priorW212 = checkParsedLedger(ledger, file).warnings.filter(({ code }) => code === "W212");
  const priorCounts = new Map<string, number>();
  for (const diagnostic of priorW212) {
    const key = diagnosticKey(diagnostic);
    priorCounts.set(key, (priorCounts.get(key) ?? 0) + 1);
  }
  const addedW212: Diagnostic[] = [];
  // The ids this row covers are the only E102s split may multiply: they were
  // already reported (once, for the first missing one) before the split.
  const result = commitFrom(context, file, opened, lines, !!v["dry-run"], {
    receipt: `#${idText} split into ${rowIds.size} rows`,
    tolerate: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && rowIds.has(diagnostic.id),
    observeCheck: (report) => {
      const remaining = new Map(priorCounts);
      for (const diagnostic of report.warnings.filter(({ code }) => code === "W212")) {
        const key = diagnosticKey(diagnostic);
        const count = remaining.get(key) ?? 0;
        if (count > 0) remaining.set(key, count - 1);
        else addedW212.push(diagnostic);
      }
    },
  });
  if (result.code !== 0) return result;
  const duplicateIds = [...new Set(addedW212.flatMap(({ id, message }) => [
    ...(id == null ? [] : [id]),
    ...[...message.matchAll(/#(\d+[a-z]?)/g)].map((match) => match[1]!),
  ]))];
  const namedIds = duplicateIds.length <= 3
    ? duplicateIds.map((id) => `#${id}`).join(", ")
    : `#${duplicateIds[0]} … #${duplicateIds.at(-1)} (${duplicateIds.length} ids)`;
  const duplicateNote = addedW212.length > 0
    ? `issuemd split: introduced ${addedW212.length} W212 duplicate-summary warning(s) for ${namedIds}; ` +
      "run 'issuemd rename FILE ID \"…\"' to distinguish them; details: 'issuemd check FILE --json'\n"
    : "";
  if (missing.length === 0) return duplicateNote ? { ...result, stderr: result.stderr + duplicateNote } : result;
  const ids = missing.length <= 3
    ? missing.map((id) => `#${id}`).join(", ")
    : `${missing.length} ids (#${missing[0]}, … (${missing.length - 2} more), #${missing.at(-1)})`;
  const note = `issuemd split: no body block for ${ids}; ` +
    "nothing was invented — write one with 'issuemd body FILE ID --body-file -'\n";
  return { ...result, stderr: result.stderr + duplicateNote + note };
}

/**
 * `new` (round 73 Task 8): allocate an id (or take `--id`), add its index
 * row and body, and keep the high-water and skipped markers. The reply's
 * stdout is the id it filed.
 *
 * @internal
 */
import { replayCommand } from "../../cli-preview.js";
import { expungedRefusal, isExpunged } from "../../cli-shared.js";
import { shellQuote } from "../../cli-text.js";
import { unreadableHolding } from "../../cli-format.js";
import { err, type CliResult } from "../../cli-result.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { expungedDestination } from "../../expunge-to.js";
import { compareIds, parseId, rowHolding, spanCovers } from "../../issue-id.js";
import { allocatedMax, expungedIds, formatIdRanges, HIGH_WATER_MARKER, highWaterRecords, parseLedger, setIdMarker, skippedIds as skippedMarker, type Diagnostic } from "../../ledger.js";
import { summaryKey } from "../../ledger-check.js";
import { bodyInsertAt, bodySkeleton, formatRow, insertBlock, insertLines, removeLines, tableRange } from "../../ledger-edit.js";
import { findRow, spanText } from "../../ledger-read.js";
import { archivedCitations, reservedProseReferences } from "../../ledger-search.js";
import { reconcileStamps, type StampCounts } from "../../round-stamps.js";
import { criteriaAliasWriteHint, introducedDuplicateNote, normaliseBody, withBodyBudget, withStampCounts } from "../../commands/write-shared.js";
import type { Planner } from "../types.js";

/** The skipped marker holds at most this many ids (E133); `new --id N` records a jump only within it. */
export const MAX_JUMPED_IDS = 100_000;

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

export type NewInput = {
  /** The normalized, already validated title. */
  title: string;
  status: string;
  priority: string;
  /** `--id`, unvalidated. */
  id: string | undefined;
  bodyFile: string | undefined;
  allowDuplicateTitle: boolean;
};

export const planNew: Planner<NewInput> = (snap, { title, status, priority, id: wantedId, bodyFile, allowDuplicateTitle }) => {
  const { file, dryRun } = snap;
  const { loaded, ledger } = snap.source;

  // A retried `new` (the first call landed, its reply was lost) is the usual
  // way a ledger grows a duplicate. Refuse and name the existing issue so the
  // caller can treat it as filed (dogfood #34); closed rows never block.
  const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(title));
  if (twin && !allowDuplicateTitle) {
    const ids = twin.ids.map(spanText);
    const showId = `${twin.ids[0]!.start}${twin.ids[0]!.suffix}`;
    return {
      ...err(`issuemd new: open issue #${ids.join(", ")} already has this summary ('${twin.summary}'); nothing written. ` +
        "Use --allow-duplicate-title only to create a separate issue.\n" +
        `Inspect the existing issue: issuemd show ${shellQuote(file)} ${showId}\n`, 2),
      meta: { dryRun, snapshot: loaded.snapshot, warnings: [], existing: { ids, summary: twin.summary } },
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
  const { archive: reservingArchive, warning: archiveWarning } = snap.archive().reservations(ledger);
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
  if (wantedId == null) while (Number.isSafeInteger(next)) {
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
  if (wantedId == null && !Number.isSafeInteger(next)) {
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
  if (wantedId != null) {
    // Ids are `\d+[a-z]?` (the real ledgers contain `393b`), not plain ints.
    if (!/^[1-9]\d*[a-z]?$/.test(wantedId) || parseId(wantedId) == null) {
      return err(`issuemd new: --id expects a positive id like 42 or 393b, got '${wantedId}'\n`, 2);
    }
    idText = wantedId;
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
  const jumpsTooFar = wantedId != null && span.start - max - 1 > MAX_JUMPED_IDS;
  if (wantedId != null && !jumpsTooFar) {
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
    const bytes = snap.input(bodyFile, { flag: "body-file", verb: "new" });
    const read = Buffer.isBuffer(bytes) ? normaliseBody(bytes.toString("utf8"), "new") : bytes;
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
  return {
    change: { candidate: lines },
    gate: {
      receipt: `#${idText} new`,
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
    },
    finish: (committed: CliResult) => {
      // A caller that let `new` pick the id must learn it from this reply:
      // re-listing to guess "the newest row" races with other writers.
      const result = committed.code === 0 && !dryRun ? { ...committed, stdout: `${idText}\n` } : committed;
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
          if (!dryRun) {
            warnings.push(`note: skipped #${id} (cited at L${line}); filed #${idText}\n`);
          } else {
            const sourceLine = proseReservations.get(candidate)?.line ?? line;
            const blocked = noteReservations.has(candidate) || isExpunged(ledger, candidate) ||
              findRow(ledger, candidate) || unreadableHolding(ledger, candidate) ||
              unreadableHolding(ledger, candidate, ledger.cited) || framedHolding(candidate);
            const action = blocked ? "; it also has another reservation" : bodyFile === "-"
              ? `; if this is the intended id, pipe the same body bytes into a fresh preview with --id ${id}`
              : `; if this is the intended id, re-run the preview: ${replayCommand(snap.context.argv, new Set(["--if-unchanged"]), `--id ${id}`)}`;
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
      return withStampCounts(withBodyBudget(withWarnings, file, loaded, idText, budgetCandidate,
        (candidate, loadSource) => snap.archive().bodyAdvice(idText, candidate, loadSource)), stampCounts);
    },
  };
};

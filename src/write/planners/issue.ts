import { bodyVocabulary } from "../../vocabulary.js";
/**
 * The single-issue planners (round 73 Tasks 7, 8, 10a):
 * - `status` / `priority`: set one cell of one or more rows; a batch refuses as a whole when any id is refused, and skips ids already at the value.
 * - `rename`: one issue's title in every copy (table summary, body heading, kept-body archive headings).
 * - `new`: allocate an id (or take `--id`), add its row and body, keep the high-water and skipped markers; stdout is the id.
 * - `split`: give every id of a shared or ranged row a row of its own; bodies are not invented (the ids left without one
 *   are named) and the W212 duplicates the split introduces are reported.
 * - `limits`: write, update or clear the body-limits marker.
 * - `reopen`: move a closed row back to the open table and rebuild its body (from a backup frame, a kept body in 附录,
 *   or a skeleton). An id already open is a no-op, or a plain status update when `--status` names another open status.
 */
import { statusCategory, isExpunged } from "../../cli-shared.js";
import { err, type CliResult } from "../../cli-result.js";
import { type LineEdit, renameEdits } from "../../edit-plan.js";
import { replaceCell, bodyInsertAt, bodySkeleton, editOpenCriteria, formatRow, insertBlock, insertLines, removeLines, tableRange, extractCriteria } from "../../ledger-edit.js";
import { findRow, spanText } from "../../ledger-read.js";
import { createParseIndex } from "../../parse-index.js";
import { allocationMarkerRefusal, expungedIssue, missingRow, perIdRefusal, perIdRow, titleProblem } from "../refusals.js";
import type { CellReceiptFacts, Planner } from "../types.js";
import { checkGapArchive } from "../../archive-gap-proof.js";
import { summaryKey, checkParsedLedger } from "../../ledger-check.js";
import { inputsRefusal, replayCommand, shellWord } from "../../cli-preview.js";
import { LEDGER } from "../../cli-text.js";
import { DEFAULT_STATUSES, malformedStatusMessage, statusChoices } from "../../statuses.js";
import { unreadableHolding } from "../../cli-format.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { compareIds, parseId, rowHolding, spanCovers, SPLIT_ID_LIMIT, type IdSpan } from "../../issue-id.js";
import { allocatedMax, formatIdRanges, HIGH_WATER_MARKER, highWaterRecords, parseLedger, setIdMarker, skippedIds as skippedMarker, type Diagnostic, effectiveLimits, LIMITS_MARKER, limitsRecords, preambleInsertionLine, sectionName } from "../../ledger.js";
import { archiveReservationFactsOf, ledgerAllocationReferences, reservedProseReferences } from "../../ledger-search.js";
import { archivedIssueOwners, allocationReferences, avoidedCitation, avoidedCitationNotice, hiddenSkipRecovery, nextIssueAllocation, recordableProseSkip, unknownCloseNoteOwner } from "../../issue-allocation.js";
import { allocationCitations } from "../../allocation-citations.js";
import { reconcileStamps, type StampCounts } from "../../round-stamps.js";
import { criteriaAliasWriteHint, escapedTitleNotice, normaliseBodyInput, withBodyBudget, withStampCounts } from "../text.js";
import { diagnosticsBeyond } from "../../diagnostic-key.js";
import { bodyIdsOf } from "../../document-index.js";
import { planReopenCandidate, unreadableReopenNotes } from "../../reopen-workflow.js";
import { planOnLegacyForm, planOnMovedRow } from "../record-source.js";

type CellInput = {
  verb: "priority" | "status";
  ids: string[];
  next: string;
};

export const planCell: Planner<CellInput> = (snap, { verb, ids, next }) => {
  const { loaded, ledger } = snap.source;
  const batch = ids.length > 1;
  const { statuses } = ledger;
  const to = verb === "status" ? statusCategory(statuses, next) : undefined;
  if (verb === "status") {
    const malformed = malformedStatusMessage(statuses);
    if (malformed) return err(`issuemd status: ${malformed}\n`, 3);
    if (!to) return err(`issuemd status: unknown status '${next}'${batch ? " (the last argument is the value)" : ""}${statusChoices(statuses)}\n`, 2);
  }
  const index = batch ? createParseIndex(() => ledger) : undefined;
  const problems: CliResult[] = [];
  const edits: LineEdit[] = [];
  const changes: CellReceiptFacts["changes"] = [];
  const skipped: string[] = [];
  for (const id of ids) {
    const found = index ? index.findRow(id) : findRow(ledger, id);
    if (!found) { problems.push(missingRow(verb, ledger, id)); continue; }
    const refused = perIdRefusal(verb, id, found);
    if (refused) { problems.push(refused); continue; }
    if (to) {
      const current = found.table;
      if (current !== to) {
        problems.push(err(`issuemd status: #${id} is ${found.row.status} (${current}); ${next} is ${to} — use '${to === "closed" ? "issuemd close" : "issuemd reopen"}'\n`, 2));
        continue;
      }
    }
    const from = found.row[verb];
    if (batch && from === next) { skipped.push(id); continue; }
    const line = found.row.line;
    edits.push({ line, text: replaceCell(loaded.lines[line - 1]!, verb === "priority" ? 2 : 1, next) });
    changes.push({ id, from });
  }
  if (problems.length > 0) {
    if (!batch) return problems[0]!;
    const code = problems.some((problem) => problem.code === 2) ? 2 : 1;
    return {
      code, stdout: "", stderr: problems.map((problem) => problem.stderr).join("") + `issuemd ${verb}: nothing written (${problems.length} of ${ids.length} id(s) refused)\n`,
      meta: { dryRun: snap.dryRun, snapshot: "", warnings: [], ids },
    };
  }
  return {
    change: { edits },
    gate: {},
    receiptFacts: { verb, next, changes, skipped },
    ...(batch ? { finish: (result: CliResult) => result.meta ? { ...result, meta: { ...result.meta, ids } } : result } : {}),
  };
};

type RenameInput = {
  idText: string;
  /** The normalized, already validated title. */
  next: string;
  allowDuplicateTitle: boolean;
};

export const planRename: Planner<RenameInput> = (snap, { idText, next, allowDuplicateTitle }) => {
  const { ledger } = snap.source;
  const found = perIdRow("rename", ledger, idText);
  if ("code" in found) return found;
  // The table summary may already match while the body or kept-body archive
  // has drifted. Only bypass duplicate detection here; let the full candidate
  // reach the gate, whose byte comparison decides whether this is a no-op.
  const sameSummary = next === found.row.summary;
  // Renaming is the other way two open rows end up with one summary; refuse
  // it like `new` does (dogfood #34).
  if (!sameSummary && found.table === "open" && !allowDuplicateTitle) {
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

  const { edits, changes } = renameEdits(snap.source, found, idText, next);
  return {
    change: { edits },
    gate: { receipt: `#${idText} renamed`, previewReceipt: `rename #${idText}` },
    finish: (result: CliResult) => {
      if (result.code !== 0) return result;
      const titles = changes.map(({ copy, old }) => `${snap.dryRun ? "would update" : "updated"} #${idText} ${copy}: ${JSON.stringify(old)} → ${JSON.stringify(next)}\n`).join("");
      const pipe = next.includes("|") ? `W205: the new title contains a pipe; it ${snap.dryRun ? "would be" : "was"} escaped in the table cell\n` : "";
      return { ...result, stderr: result.stderr + titles + pipe };
    },
  };
};

/** The skipped marker holds at most this many ids (E133); `new --id N` records a jump only within it. */
const MAX_JUMPED_IDS = 100_000;

export function writeHighWaterMark(lines: string[], ledger: ReturnType<typeof parseLedger>, value: number): string[] {
  const marker = `${HIGH_WATER_MARKER} ${value} -->`;
  const records = highWaterRecords(ledger).filter(({ owned }) => owned);
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  return insertLines(lines, preambleInsertionLine(lines, ledger), [marker]);
}

type NewInput = {
  /** The normalized, already validated title. */
  title: string;
  status: string | undefined;
  priority: string;
  /** `--id`, unvalidated. */
  id: string | undefined;
  bodyFile: string | undefined;
  allowDuplicateTitle: boolean;
  allowEmptyBody: boolean;
  /** Delay a criteria input refusal when the archive also binds the reviewed inputs. */
  criteria: { lines: string[] } | CliResult | undefined;
};

export const planNew: Planner<NewInput> = (snap, { title, status: wantedStatus, priority, id: wantedId, bodyFile, allowDuplicateTitle, allowEmptyBody, criteria }) => {
  const { file, dryRun } = snap;
  const { loaded, ledger } = snap.source;

  const { statuses } = ledger;
  const malformed = malformedStatusMessage(statuses);
  if (malformed) return err(`issuemd new: ${malformed}\n`, 3);
  const status = wantedStatus ?? statuses.defaults.open;
  const category = statusCategory(statuses, status);
  if (!category) return err(`issuemd new: unknown status '${status}'${statusChoices(statuses)}\n`, 2);
  if (category === "closed") {
    const argument = DEFAULT_STATUSES.classOf.has(status) ? status : shellWord(status);
    // Criteria given to `new` go into the open body, and `close` takes them from there.
    const given = criteria !== undefined || bodyFile !== undefined;
    return err(`issuemd new: '${status}' is a closed status; create the issue open${given ? " (the same command without --status)" : ""}, then run ` +
      `'issuemd close ${LEDGER} ID --status ${argument}${given ? "" : ' --criteria "…"'}'${given ? ", which takes the criteria from its body" : ""}\n`, 2);
  }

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
        `Inspect the existing issue: issuemd show ${LEDGER} ${showId}\n`, 2),
      meta: { dryRun, snapshot: loaded.snapshot, warnings: [], existing: { ids, summary: twin.summary } },
    };
  }

  const badMarker = allocationMarkerRefusal("new", ledger);
  if (badMarker) return badMarker;
  const noteInventory = inventoryCloseNotes(ledger);
  const unknownNote = unknownCloseNoteOwner(noteInventory);
  if (unknownNote) return err(`issuemd new: W273 at L${unknownNote.line} has an unknown close note owner; repair it before allocating an id\n`, 3);
  const noteReservations = new Set(noteInventory.reservedIds);
  const max = allocatedMax(ledger);
  // Ids cited by W225 tables are reserved but not issues: skip them one by
  // one instead of jumping past the largest (an error-code table citing 500
  // must not move the next issue to 501).
  const { ids: skippedMarked, ownedIds: ownedSkips, hiddenLines } = skippedMarker(ledger);
  if (wantedId !== undefined) {
    if (!/^[1-9]\d*[a-z]?$/.test(wantedId) || !parseId(wantedId)) {
      return err(`issuemd new: --id expects a positive id like 42 or 393b, got '${wantedId}'\n`, 2);
    }
    if (findRow(ledger, wantedId)) return err(`issuemd new: id ${wantedId} already exists\n`, 2);
    if (isExpunged(ledger, wantedId)) {
      return expungedIssue(ledger, wantedId, 2, (where) => `issuemd new: id ${wantedId} was expunged${where}; expunged ids are never reused, pick another id`,
        () => snap.archive().archiveForCheck(false));
    }
    if (noteReservations.has(wantedId)) return err(`issuemd new: id ${wantedId} is reserved by close note history\n`, 2);
    const bad = unreadableHolding(ledger, wantedId);
    if (bad) return err(`issuemd new: id ${wantedId} already exists in an unreadable row (L${bad.line}: ${bad.reason})\n`, 2);
    const cited = unreadableHolding(ledger, wantedId, ledger.cited);
    if (cited) return err(
      `issuemd new: id ${wantedId} is reserved: L${cited.line} is ${cited.reason}; ` +
        "pick another id, or rename that table's '#' column if its numbers are not issues\n", 2,
    );
  }
  const explicit = wantedId === undefined || !/^\d+$/.test(wantedId) ? undefined : Number(wantedId);
  const hidden = explicit === undefined ? undefined : hiddenLines.get(explicit);
  if (hidden !== undefined) {
    return err(`issuemd new: cannot reclaim skipped id ${explicit} from ${hiddenSkipRecovery(hidden)}\n`, 3);
  }
  const allocationArchive = snap.archive().allocationArchive(ledger, explicit !== undefined && ownedSkips.has(explicit));
  const changed = inputsRefusal(snap.context, file, loaded.path);
  if (changed) return changed;
  if (criteria && "code" in criteria) return criteria;
  const reclaim = allocationArchive.read;
  if (reclaim && explicit !== undefined) {
    const proof = checkGapArchive(ledger, file, reclaim);
    if ("problem" in proof) return err(`issuemd new: cannot reclaim skipped id ${explicit}: ${proof.problem}\n`, 3);
    if (proof.reserves(explicit, false)) return err(`issuemd new: skipped id ${explicit} is reserved by archived history\n`, 2);
  }
  const { archive: reservingArchive, warning: archiveWarning, matching, guard } = allocationArchive;
  const owners = archivedIssueOwners(matching ? reservingArchive?.frames ?? [] : []);
  const owner = wantedId === undefined ? undefined : owners.get(wantedId);
  if (owner) return err(`issuemd new: id ${wantedId} is reserved by archived history (${owner.kind} frame ${owner.key})\n`, 2);
  const facts = archiveReservationFactsOf(reservingArchive?.frames ?? [], frame => frame.payload, ledger.statuses.classOf);
  const prose = allocationReferences();
  prose.add(ledgerAllocationReferences(ledger));
  prose.add(facts.prose);
  const framedCitations = facts.cited;
  const autoCitations = allocationCitations();
  if (wantedId == null) {
    autoCitations.add(ledger.cited, 0);
    autoCitations.add(framedCitations, 1);
  }
  const framedHolding = (id: string) => {
    const wanted = parseId(id);
    return wanted ? framedCitations.find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
  };
  const { next, skipped: skippedIds } = wantedId == null ? nextIssueAllocation(max, {
    skipped: (id) => skippedMarked.has(id),
    cited: autoCitations.at,
    prose: (id) => prose.at(id, max + 1),
    note: (id) => noteReservations.has(id),
    owner: (id) => owners.get(id),
  }) : { next: max + 1, skipped: [] };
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
    idText = wantedId;
    // `2` and `2a` are distinct issues, so a suffixed id is always genuinely
    // new; only a bare number at or below the current max can be a reuse.
    claimsSkipped = reclaim !== undefined;
    reusedNumber = /^\d+$/.test(idText) && Number.parseInt(idText, 10) <= max && !claimsSkipped;
    if (noteReservations.has(idText)) return err(`issuemd new: id ${idText} is reserved by close note history\n`, 2);
    // A number reserved only by prose (`见 #21`, W271) is what W271 asks the
    // user to register; an explicit --id does exactly that and says so
    // (dogfood #171). Rows, notes and cited tables still refuse.
    const hold = prose.at(idText, max + 1);
    const reference = hold?.ambiguous ? undefined : hold?.reference;
    if (reference?.archived) {
      registersNote = `note: registers #${idText} referenced in archived ${reference.archived.kind} frame ${reference.archived.key}\n`;
    } else if (reference) {
      registersNote = `note: registers #${idText} referenced at L${reference.line} ('${ledger.lines[reference.line - 1]!.trim()}')\n`;
    }
    const framed = framedHolding(idText);
    if (framed) {
      return err(
        `issuemd new: id ${idText} is reserved: a table in archived ${framed.archived.kind} frame ${framed.archived.key} cites it; ` +
          (rowHolding(ledger.rows.open, framed.archived.key.replace(/\.\d+$/, ""))
            ? `to put that round back first: issuemd body ${LEDGER} ${framed.archived.key.replace(/\.\d+$/, "")} --from-archive --dry-run (then --if-unchanged S-I), then edit the table or pick another id\n`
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
      if (skippedMarked.has(id) || isExpunged(ledger, text) || noteReservations.has(text) || owners.has(text)) continue;
      if (unreadableHolding(ledger, text, ledger.cited) || framedHolding(text)) continue;
      jumped.push(id);
    }
  }

  let body: string[];
  let stampCounts: StampCounts | undefined;
  if (bodyFile != null) {
    const bytes = snap.input(bodyFile, { flag: "body-file", verb: "new" });
    const read = Buffer.isBuffer(bytes) ? normaliseBodyInput(bytes, "new", allowEmptyBody) : bytes;
    if ("code" in read) return read;
    // An initial body is not a review round and has no stamps to keep: a
    // copied stamp is foreign and goes, as in a create-by-replace (§8 R7).
    const reconciled = reconcileStamps([], read.lines);
    stampCounts = reconciled;
    body = [`### Issue ${idText}: ${title}`, "", ...reconciled.lines, ""];
  } else {
    const words = bodyVocabulary(ledger.statuses);
    body = bodySkeleton(idText, title, "", words);
    if (criteria) {
      // The same writer `criteria` uses, so the block reads back the same.
      const edited = editOpenCriteria(body, criteria.lines, 0, words);
      if ("error" in edited) return err(`issuemd new: --criteria ${edited.error}\n`, 2);
      body = edited.body;
    }
  }

  const index = tableRange(ledger, "open");
  if (!index) return err(`issuemd new: the ${sectionName(ledger, "index")} table is missing\n`, 3);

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
  const shiftedBody = afterIndex.sections.find((section) => section.role === "body");
  if (!shiftedBody) return err(`issuemd new: the ${sectionName(ledger, "body")} section is missing\n`, 3);
  lines = insertBlock(lines, bodyInsertAt(afterIndex, span, shiftedBody.line_end), body);
  // Ids stepped over for a prose reference go into the skipped marker in the
  // same write; filing a skipped id with --id N takes it out.
  const proseSkipped = skippedIds.filter(recordableProseSkip).map(({ id, line }) => ({ id: Number(id), line }));
  const avoided = skippedIds.filter(({ ambiguous }) => ambiguous).map((step) => avoidedCitation(step));
  // The marker holds at most 100,000 ids (E133); past that the jump is not recorded.
  const jumpOverflow = ownedSkips.size + proseSkipped.length + jumped.length > MAX_JUMPED_IDS;
  if (jumpOverflow) jumped = [];
  const wantSkipped = new Set([...ownedSkips, ...proseSkipped.map(({ id }) => id), ...jumped]);
  if (claimsSkipped) wantSkipped.delete(Number.parseInt(idText, 10));
  const markerChanged = wantSkipped.size !== ownedSkips.size || [...wantSkipped].some((id) => !ownedSkips.has(id));
  if (markerChanged) lines = setIdMarker(lines, ledger, "skipped", [...wantSkipped]);
  lines = writeHighWaterMark(lines, markerChanged ? parseLedger(lines.join("\n")) : ledger, Math.max(max, span.start));

  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  return {
    change: { candidate: lines },
    gate: {
      receipt: `#${idText} new`,
      ...(guard ? { beforeReplace: guard } : {}),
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
      // Only a plan that previews or applies names its id (#423): a refusal
      // (a missing ledger without --create) allocated nothing.
      if (result.meta && committed.code === 0) result.meta = { ...result.meta, id: idText, extra: { ...result.meta.extra, skipped: skippedJson, ...(avoided.length ? { avoided } : {}) } };
      const warnings: string[] = archiveWarning ? [archiveWarning] : [];
      if (committed.code === 0) {
        // Ids that went into the marker get one note each (below); the summary
        // names only the ones reserved elsewhere (a cited table, an archive frame).
        const parts = skippedIds.filter(({ line, archived, ambiguous }) => !ambiguous && (line == null || archived)).map(({ id, cited, archived, owner }) =>
          owner ? `#${id} (reserved by archived history: ${archived!.kind} frame ${archived!.key})` :
          cited ? `#${id} (reserved by a cited table${archived ? ` in archived ${archived.kind} frame ${archived.key}` : ""})` : archived ? `#${id} (reserved by a reference in archived ${archived.kind} frame ${archived.key})` : `#${id}`);
        if (parts.length > 0) warnings.push(`note: skipped ${parts.join(", ")}; filed #${idText}\n`);
        for (const step of avoided) warnings.push(`${avoidedCitationNotice(step)}\n`);
        for (const [index, { id, line }] of cites.entries()) {
          if (!dryRun) {
            warnings.push(`note: skipped #${id} (cited at L${line}); filed #${idText}\n`);
          } else {
            const action = bodyFile === "-"
              ? `; if this is the intended id, pipe the same body bytes into a fresh preview with --id ${id}`
              : `; if this is the intended id, re-run the preview: ${replayCommand(snap.context.argv, new Set(["--if-unchanged"]), `--id ${id}`)}`;
            warnings.push(`note: would skip #${id} (cited at L${proseSkipped[index]!.line}) and file #${idText}${action}\n`);
          }
        }
        if (jumpsTooFar || jumpOverflow) warnings.push(`note: --id ${idText} jumps over too many ids for the skipped marker (at most ${MAX_JUMPED_IDS}); they are not recorded\n`);
        if (jumped.length > 0) warnings.push(`note: skipped ${formatIdRanges(jumped).replaceAll("-", "–").replaceAll(",", ", ").replace(/(^|, )/g, "$1#")} (jumped over by --id ${idText}); file one later with issuemd new ${LEDGER} --id N\n`);
      }
      if (result.code === 0 && registersNote) warnings.push(registersNote);
      if (reusedNumber) {
        warnings.push(`W211: id ${idText} is at or below the highest existing id ${max}; numbers are not recycled\n`);
      }
      if (title.includes("|")) {
        warnings.push(escapedTitleNotice());
      }
      if (result.code === 0) {
        const aliasHint = criteriaAliasWriteHint(file, lines, idText, dryRun);
        if (aliasHint) warnings.push(aliasHint);
      }
      const withWarnings = result.code === 0 && warnings.length > 0 ? { ...result, stderr: result.stderr + warnings.join("") } : result;
      return withStampCounts(withBodyBudget(withWarnings, loaded, idText, budgetCandidate,
        (candidate, loadSource) => snap.archive().bodyAdvice(idText, candidate, loadSource)), stampCounts);
    },
  };
};

type SplitInput = { idText: string };

export const planSplit: Planner<SplitInput> = (snap, { idText }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingRow("split", ledger, idText);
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
  const addedW212: Diagnostic[] = [];
  return {
    change: { candidate: lines },
    // Split changes no status: the row's own errors may reappear on each of
    // its ids — E102 (reported once, for the first missing body) and E112
    // (a status in the other table's class, first-run spec 3 §1).
    gate: {
      receipt: `#${idText} split into ${rowIds.size} rows`,
      previewReceipt: `split #${idText} into ${rowIds.size} rows`,
      tolerate: (diagnostic) => (diagnostic.code === "E102" || diagnostic.code === "E112") && diagnostic.id != null && rowIds.has(diagnostic.id),
      observeCheck: (report) => void addedW212.push(...diagnosticsBeyond(report.warnings.filter(({ code }) => code === "W212"), priorW212)),
    },
    finish: (result: CliResult) => {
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
          `run 'issuemd rename ${LEDGER} ID \"…\"' to distinguish them; details: 'issuemd check ${LEDGER} --json'\n`
        : "";
      if (missing.length === 0) return duplicateNote ? { ...result, stderr: result.stderr + duplicateNote } : result;
      const ids = missing.length <= 3
        ? missing.map((id) => `#${id}`).join(", ")
        : `${missing.length} ids (#${missing[0]}, … (${missing.length - 2} more), #${missing.at(-1)})`;
      const note = `issuemd split: no body block for ${ids}; ` +
        `nothing was invented — write one with 'issuemd body ${LEDGER} ID --body-file -'\n`;
      return { ...result, stderr: result.stderr + duplicateNote + note };
    },
  };
};

function writeLimitsMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, values: { bodyBytes: number; bodyLines: number } | null): string[] {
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
  return insertLines(lines, preambleInsertionLine(lines, ledger), [marker]);
}

type LimitsInput = {
  clear: boolean;
  /** The raw `--body-bytes` / `--body-lines` values, validated after the marker check. */
  bytes: string | undefined;
  lines: string | undefined;
};

const positive = (raw: string, flag: string): number | CliResult => {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    return err(`issuemd limits: ${flag} expects a positive whole number, got '${raw}'\n`, 2);
  }
  return Number(raw);
};

export const planLimits: Planner<LimitsInput> = (snap, { clear, bytes, lines: linesOption }) => {
  const { loaded, ledger } = snap.source;
  const unsafe = limitsRecords(ledger).filter(({ unsafeToRewrite }) => unsafeToRewrite);
  if (unsafe.length > 0) {
    const locations = unsafe.map(({ line }) => `L${line}`).join(", ");
    return err(`issuemd limits: W267 the limits marker must be a standalone comment (${locations}); repair it without removing neighboring text\n`, 2);
  }
  const current = effectiveLimits(ledger);
  const values = { bodyBytes: current.bodyBytes, bodyLines: current.bodyLines };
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
  const candidate = writeLimitsMarker(loaded.lines, ledger, clear ? null : values);
  const change: string[] = [];
  if (values.bodyBytes !== current.bodyBytes) change.push(`body-bytes ${current.bodyBytes} → ${values.bodyBytes}`);
  if (values.bodyLines !== current.bodyLines) change.push(`body-lines ${current.bodyLines} → ${values.bodyLines}`);
  const receipt = clear ? "limits cleared" : `limits ${change.join(", ") || "marker updated"}`;
  const previewReceipt = clear ? "clear limits" : change.length ? receipt : "update limits marker";
  return { change: { candidate }, gate: { receipt, previewReceipt } };
};

type ReopenInput = {
  idText: string;
  /** `--status` as given; on an already-open id only an explicit, different status changes anything. */
  wanted: string | undefined;
  skeleton: boolean;
  allowDuplicateTitle: boolean;
  /** The archive file's name for the skeleton note, resolved when the note is printed. */
  archiveHint: () => string;
};

/** Reopen plans on the legacy form of a closed record (#385); the reopened id keeps its history in 附录 pointers. */
export const planReopen: Planner<ReopenInput> = (snap, input) =>
  planOnMovedRow(snap, "issuemd reopen", input.idText, (settled) =>
    planOnLegacyForm(settled, "issuemd reopen", [input.idText], [], (legacy) => planReopenLegacy(legacy, input)));

const planReopenLegacy: Planner<ReopenInput> = (snap, { idText, wanted, skeleton, allowDuplicateTitle, archiveHint }) => {
  const { file, dryRun } = snap;
  const { loaded, ledger } = snap.source;
  const reopenStatus = wanted ?? ledger.statuses.defaults.open;
  const malformed = malformedStatusMessage(ledger.statuses);
  if (wanted != null && malformed) return err(`issuemd reopen: ${malformed}\n`, 3);
  if (statusCategory(ledger.statuses, reopenStatus) !== "open") {
    return err(`issuemd reopen: --status expects an open status (${ledger.statuses.open.join(" / ")}), got '${reopenStatus}'\n`, 2);
  }
  const found = findRow(ledger, idText);
  if (!found && isExpunged(ledger, idText)) {
    return expungedIssue(ledger, idText, 2, (where) => `issuemd reopen: no such issue: ${idText}; #${idText} was expunged${where} and cannot be reopened`,
      () => snap.archive().archiveForCheck(false));
  }
  if (!found) return missingRow("reopen", ledger, idText);
  const refused = perIdRefusal("reopen", idText, found);
  if (refused) return refused;
  if (found.table === "open") {
    // Already open. Without --status there is nothing to do: the default
    // target is 未决, but silently turning 观察 into 未决 is a change nobody
    // asked for (round 14 review). An explicit, different open status is a
    // plain status update. Neither can create a second open row, so the
    // duplicate-summary guard below does not apply to this branch.
    if (wanted == null || wanted === found.row.status) {
      return { change: { unchanged: { preview: dryRun, diff: false, snapshotNote: true } }, gate: {} };
    }
    const edit = { line: found.row.line, text: replaceCell(loaded.lines[found.row.line - 1]!, 1, wanted) };
    return {
      change: { edits: [edit] }, gate: {},
      receiptFacts: { verb: "status", next: wanted, changes: [{ id: idText, from: found.row.status }], skipped: [] },
    };
  }
  if (malformed) return err(`issuemd reopen: ${malformed}\n`, 3);
  // Closed rows may carry summaries that cannot be a body heading (older
  // ledgers); reopening needs one, so name the fix instead of failing the gate.
  const badSummary = titleProblem(found.row.summary);
  if (badSummary) {
    return err(
      `issuemd reopen: #${idText}'s summary cannot be a body heading: ${badSummary}\n` +
        `rename it first: issuemd rename ${LEDGER} ${idText} "…"\n`,
      2,
    );
  }
  // Reopening is the third way two open rows end up with one summary (a
  // duplicate closed as 并入, then reopened); refuse it like new/rename.
  if (!allowDuplicateTitle) {
    const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(found.row.summary));
    if (twin) {
      return err(
        `issuemd reopen: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          `nothing written. Rename one of them (issuemd rename ${LEDGER} ${idText} "…") or add --allow-duplicate-title\n`,
        2,
      );
    }
  }

  const plan = planReopenCandidate({
    source: snap.source, found, idText, reopenStatus, skeleton,
    readCriteriaArchive: () => snap.archive().archiveForCheck(),
    readBodyFrame: (sha16) => snap.archive().readArchivedFrame("body", idText, sha16),
  });
  if ("code" in plan) return err(plan.message, plan.code);
  const lostNotes = unreadableReopenNotes(ledger, idText, () => snap.archive().archiveForCheck());
  const lostNotesNote = lostNotes.length === 0 ? "" : `note: #${idText} ${dryRun ? "would be" : "is"} open with ${lostNotes.length} closing review note${lostNotes.length === 1 ? "" : "s"} that cannot be read: ${lostNotes.join("; ")}; ` +
    "the pointer stays, and check reports it until the archive file is back\n";
  const { edit: { source: _source, ...change }, criteriaPromoted, skeletonReason, bodyLines, restored } = plan;
  return {
    change,
    gate: {
      preserveTrailingBlanks: plan.preserveTrailingBlanks,
      receipt: `#${idText} reopened as ${reopenStatus}`,
      previewReceipt: `#${idText} reopen as ${reopenStatus}`,
      ...(criteriaPromoted ? { extra: { criteriaPromoted } } : {}),
    },
    finish(committed: CliResult) {
      if (committed.code !== 0) return committed;
      const promotedNote = criteriaPromoted
        ? `note: #${idText} criteria in the table differ from the body; the table's ${criteriaPromoted.to.length} item${criteriaPromoted.to.length === 1 ? "" : "s"} ` +
          `${dryRun ? "would become" : criteriaPromoted.to.length === 1 ? "is now" : "are now"} ${bodyVocabulary(snap.source.ledger.statuses).criteria}, the old block is kept as **${bodyVocabulary(snap.source.ledger.statuses).reopenHistory}**\n`
        : "";
      const noted = promotedNote + lostNotesNote;
      const result = noted ? { ...committed, stderr: committed.stderr + noted } : committed;
      // With no kept-body archive the reopened body is a skeleton rebuilt from the
      // row, not the text that was there before close. Say so instead of letting an
      // empty `**现象**：` look like the real (now-deleted) body (dogfood #191).
      const skeletonNote = skeletonReason !== undefined
        ? `note: #${idText} was reopened with a skeleton body because its backed-up body cannot be restored (${skeletonReason}); ` +
          `the archive pointer was removed and the archive file left as it is\n`
        : !restored
        ? `note: #${idText} had no kept-body archive, so this reopened body is a skeleton rebuilt from the table row; ` +
          `what the row held (criteria, or a closing reason) was restored, but the previous free-form body is not available here. ` +
          `Recover it from git (git log -p -- ${file}). A default close backs a prose body up to ${archiveHint()} so reopen can restore it; ` +
          `'close --note' records evidence without reopening.\n`
        : "";
      if (extractCriteria(bodyLines.slice(1)) != null) {
        return skeletonNote ? { ...result, stderr: result.stderr + skeletonNote } : result;
      }
      return {
        ...result,
        stderr: result.stderr + skeletonNote + `issuemd reopen: #${idText} has no acceptance criteria; add **${bodyVocabulary(snap.source.ledger.statuses).criteria}** before closing (W261)\n`,
      };
    },
  };
};

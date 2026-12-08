/**
 * `close` (single, batch, criteria-to-archive), `compact` and `section`: the archive-publishing closes.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { retryPreview } from "../cli-token.js";
import { CommitOptions, toArray, gateCandidate, editBaseline, commitFrom, commitEditPlan, commitArchiveEditPlan, commit, ArchiveRefusalText, commitWithArchive, createdNote, StalePlan, manifestRetryReason, openLedger } from "../cli-commit.js";
import { type RunContext, readInputBytes, checkPreviewInputs, snapshotNote } from "../cli-preview.js";
import { shellWord, replayCommand } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { archiveNameHint, onceArchive, parseOccurrence, readArchiveOrProblem, statusCategory, Values } from "../cli-shared.js";
import { TextDecoder } from "node:util";
import { joinDocument } from "../io.js";
import { PublishedFrame, archiveNameOf, payloadSha, readArchivedFrame, serializeArchiveFrame, FrameInput } from "../archive-file.js";
import { idText } from "../issue-id.js";
import { inventoryCloseNotes, serializeCloseNote, CloseNote } from "../close-notes.js";
import { captureJsonManifest, capturePlanManifestBytes, compactPlanToken, criteriaManifestItems, ledgerIdentity, manifestPlanToken, parsePlanToken, planTokenFor, CapturedJson, CriteriaManifestItem } from "../body-manifest.js";
import { compareCompactIntent, encodeCompactIntent, intentDateCurrent, MAX_COMPACT_INTENT_TOKEN, verifyCompactIntent, CompactIntentChange, DecodedCompactIntent } from "../compact-intent.js";
import { planCompactCandidate, runCompactAttempts, sectionSelector } from "../compact-workflow.js";
import { planCriteriaMove, PlannedCriteriaMove } from "../criteria-source.js";
import { freedIds, freedIdsNote, locateSection, planSectionDrop } from "../drop.js";
import { archiveForReservations } from "../archive-reservations.js";
import { shellQuote, shortenNote } from "../cli-text.js";
import { closeNoteMoveProblem, planCloseNoteArchive, CloseNoteMove, conservationProblem, planSectionRestore, sectionPointers } from "../compaction.js";
import { removeAppendixBlock } from "../blank-lines.js";
import { APPENDIX_AUTO, archivedPointers, structuralView, archiveInventory as discoverArchives, validateSerializedArchive, parseLedger, Diagnostic } from "../ledger.js";
import { checkLedger, checkParsedLedger } from "../ledger-check.js";
import { inventoryCriteriaItemsRecords } from "../criteria-items-record.js";
import { escapeCell, criteriaOccurrences, criteriaTextFromOccurrences, unescapeCell, removeArchivedPointer, endsInFence, replaceCell, reclaimEmptyAutoAppendix } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { terminate, Loaded } from "../edit-plan.js";
import { COMMANDS } from "../cli-help.js";
import { receiptIds } from "../cli-format.js";
import { badIdText, err, missingIssue, CliResult } from "../cli-result.js";
import { shellQuoteTitle } from "../marker-guard.js";
import { criteriaPipeNote, duplicateAppendixRefusal, hiddenAppendixGuard, insertNoteFrames, noteHistory, noteSequence, planCloseBatch, planOpenClose, supersedesRefusal } from "../close-workflow.js";
import { planCriteriaBatch, planSectionCandidate, reuseSnapshot } from "../archive-edit-plans.js";
import { localDate } from "../local-date.js";
import { moveReservations } from "./body-advice.js";
import { perIdRefusal, readCriteriaFile, planBound, labelArgument, givenPlan, planDate } from "./write-shared.js";

export function closeNoteInput(context: RunContext, v: Values): { lines: string[]; digest: string } | CliResult | undefined {
  if (v.note != null && v["note-file"] != null) return err("issuemd close: choose --note or --note-file\n", 2);
  if (v.note == null && v["note-file"] == null) return undefined;
  let text: string;
  if (v.note != null) {
    text = v.note;
    if (/[\r\n]/.test(text) || Array.from(text).some((char) => char.codePointAt(0) === 0x2028 || char.codePointAt(0) === 0x2029)) return err("issuemd close: --note must be one line\n", 2);
  } else {
    const raw = readInputBytes(context, "note-file", v["note-file"]!, "close");
    if (!Buffer.isBuffer(raw)) return raw;
    if (raw.length > 16 * 1024 + 3) return err("issuemd close: note exceeds 16 KiB\n", 2);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return err("issuemd close: cannot read --note-file as UTF-8\n", 2);
    }
    if (/\r(?!\n)/.test(text)) return err("issuemd close: note contains a bare CR\n", 2);
    text = text.replaceAll("\r\n", "\n");
  }
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return err("issuemd close: note contains a control character\n", 2);
  text = text.trim();
  const lines = text.split("\n");
  if (!text || lines.length > 300 || Buffer.byteLength(text) > 16 * 1024) return err("issuemd close: note must be nonempty and at most 300 lines / 16 KiB\n", 2);
  return { lines, digest: createHash("sha256").update(text).digest("hex") };
}

export function openCloseServices(context: RunContext, file: string) {
  return {
    archiveNameHint,
    quoteFile: shellQuote,
    readArchive: readArchiveOrProblem,
    freedNote: (before: ReturnType<typeof parseLedger>, after: ReturnType<typeof parseLedger>) => freedIdsNote(before, after, () => moveReservations(file).facts),
    stalePlan: (tokenMismatch?: true) => retryPreview(context,
      `issuemd close: --if-plan no longer matches the candidate${tokenMismatch ? ` ${planBound(file)}` : ""}\n`, "plan-changed"),
  };
}

export function closeBatch(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0]!;
  const ids = rest.slice(1);
  const several = ids.join(" ");
  if (v.criteria != null || v["criteria-file"] != null) {
    const flag = v.criteria != null ? "--criteria" : "--criteria-file";
    return err(`issuemd close: ${flag} records one conclusion for one id; close ${several} with --criteria-from-body or --no-criteria, or one at a time with ${flag}\n`, 2);
  }
  if (v["if-plan"] != null) {
    return err("issuemd close: --if-plan does not apply to several ids; preview with --dry-run and apply with the --if-unchanged it prints\n", 2);
  }
  const repeated = ids.find((id, at) => ids.indexOf(id) !== at);
  if (repeated != null) return err(`issuemd close: #${repeated} is repeated in ${several}\n`, 2);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const criteriaFlags = [!!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  const status = v.status ?? "已修";
  if (statusCategory(status) !== "closed") return err(`issuemd close: '${status}' is not a closed status\n`, 2);
  const ungated = !v["dry-run"] && v["if-unchanged"] == null;
  const inputRefusal = checkPreviewInputs(context, file, "close", v, "note-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(context, v);
  if (note && "code" in note) return note;
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger } = opened;
  // §3/§12 R11: --note on open issues closes them, so the status is named;
  // the refusal names the first open id and replays the whole batch. It comes
  // before the gate check (fix wave) so one retry fixes both: with no gate the
  // replay also adds --dry-run.
  if (note && v.status == null) {
    const first = ids.find((id) => findRow(ledger, id)?.table === "open");
    if (first != null) {
      return err(
        `issuemd close: #${first} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
          `  to close it:            ${replayCommand(context.argv, new Set(["--if-plan"]), ungated ? "--status 已修 --dry-run" : "--status 已修")}\n` +
          `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${localDate()}）**：…`)} | ` +
          `issuemd body ${shellWord(file)} ${shellWord(first)} --append --body-file -\n`,
        2,
      );
    }
  }
  // A batch is never applied blind: the preview shows every id's diff.
  if (ungated) {
    return err(`issuemd close: closing several ids needs a reviewed preview; run it with --dry-run, then apply with the --if-unchanged it prints\n`, 2);
  }
  // §12 N1: an --if-unchanged apply dates its frames with today.
  const closeDate = localDate();

  const { steps, refused, current, finalParse } = planCloseBatch({
    opened, ids, file, v, note, closeDate, services: openCloseServices(context, file),
    find(ledger, id) {
      const found = findRow(ledger, id);
      return found ? perIdRefusal("close", id, found) ?? found : missingIssue("close", id);
    },
    gate: (source, lines, options) => gateCandidate(file, source.loaded, source.errors, lines, {
      ...options, baselineWarnings: editBaseline(source),
    }),
  });
  const meta = { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [] as Diagnostic[], ids };
  if (refused.length > 0) {
    // §12 R6, as `status`/`priority` batches list theirs: every refused id
    // with its own message, then one summary line; nothing is written.
    const listed = refused.map(({ idText, result }) => `#${idText}: ${result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`}`).join("");
    return {
      code: Math.max(...refused.map(({ result }) => result.code)), stdout: "",
      stderr: listed + `issuemd close: nothing written (${refused.length} of ${ids.length} refused)\n`,
      meta,
    };
  }

  const frames = steps.flatMap(({ plan }) => plan.frame ? [plan.frame] : []);
  const planned = new Set(ids);
  const kept = steps.filter(({ plan }) => plan.keepBody);
  const notes = steps.flatMap(({ plan }) => toArray(plan.options.appendedNote));
  const items = steps.flatMap(({ plan }) => toArray(plan.options.appendedItems));
  let overLimit: Diagnostic[] = [];
  const keys = notes.map(({ key }) => ({ id: key.slice(0, key.lastIndexOf(".")), key }));
  const options: CommitOptions = {
    report: steps.map(({ plan }) => plan.options.report ?? "").join(""),
    appendedNote: notes,
    appendedItems: items,
    observeCheck(report) { overLimit = report.warnings.filter(({ code, id }) => code === "W201" && id != null && kept.some((step) => step.idText === id)); },
    // §12 R4: the E102 of every id in the batch may go; kept archives are
    // checked again on the final candidate.
    allowLost: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && planned.has(diagnostic.id),
    validateCandidate(candidate) {
      for (const { idText, plan } of kept) {
        const invalid = plan.keptPayload && validateSerializedArchive(candidate, idText, plan.keptPayload);
        if (invalid) return err(`issuemd close: refusing to write v3 archive for #${idText}: ${invalid}\n`, 3);
      }
      return undefined;
    },
    // Every step already applied its own trailing-blank rule (R4), so the
    // final candidate is taken as is. The last step parsed exactly these
    // bytes; the gate still runs, only its parse is reused.
    candidateParse: finalParse,
    preserveTrailingBlanks: true,
    receipt: `${ids.map((id) => `#${id}`).join(", ")} closed as ${status}`,
    extra: { closed: ids, ...(keys.length > 0 ? { notes: keys } : {}) },
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  const keptNotes = (): string => kept.map(({ idText }) =>
    `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n`).join("") +
    overLimit.map(({ id, message }) => `W201: #${id} ${message}\n`).join("");
  const withIds = (result: CliResult): CliResult => ({ ...result, meta: { ...(result.meta ?? meta), ids } });
  // §12 R7: no backup frame, no archive file: a plain commit.
  if (frames.length === 0) {
    const result = commitEditPlan(context, file, { source: opened, candidate: current.loaded.lines }, !!v["dry-run"], options);
    return withIds(result.code === 0 && kept.length > 0 ? { ...result, stderr: result.stderr + keptNotes() } : result);
  }
  const backedUp = steps.filter(({ plan }) => plan.backup);
  const named = ids.map((id) => `#${id}`).join(", ");
  // §12 R3: one refusal for the batch. A race never suggests --drop-body.
  const archiveRefusal = (reason: string, code: number): ArchiveRefusalText => code === 4 ? {
    meta,
    stderr: `issuemd close: the archive file changed while closing ${named}; nothing was deleted — retry the same command (${reason})\n`,
  } : {
    meta: { ...meta, prose: backedUp.map(({ idText, plan }) => ({ id: idText, ...plan.backup!.prose })) },
    stderr: `issuemd close: the bodies of ${backedUp.map(({ idText }) => `#${idText}`).join(", ")} cannot be backed up: ${reason}.\n` +
      backedUp.map(({ idText, plan }) => `  #${idText}: ${plan.backup!.prose.lines} line(s), ${plan.backup!.prose.bytes} bytes ${plan.backup!.what}\n`).join("") +
      "Choose: --keep-body (archive the bodies in 附录; reopen restores them) or --drop-body (delete them; git history keeps them)\n",
  };
  const published = commitArchiveEditPlan(context, file, { source: opened, candidate: current.loaded.lines, frames }, !!v["dry-run"], { ...options, archiveRefusal, archiveSummary: !v["archive-patch"] });
  const { result, archive: written, preview } = published;
  const shape = (name: string, created: boolean, list: PublishedFrame[]) => ({
    file: name, created, frames: list.map(({ key, sha256, lines, bytes, appended }) => ({ key, sha256, lines, bytes, appended })),
  });
  if (result.code !== 0 || !result.meta) return withIds(result);
  if (preview) {
    return withIds({ ...result, meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(preview.name, preview.created, preview.frames) } } });
  }
  if (!written) return withIds(result);
  return withIds({
    ...result,
    stderr: result.stderr + createdNote(written) + keptNotes(),
    meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(written.name, written.created, written.frames) } },
  });
}

export function cmdClose(context: RunContext, rest: string[], v: Values): CliResult {
  const result = closeCommand(context, rest, v);
  // Several ids (round 40 §12 R6): the envelope names them all in `ids`, on
  // every refusal too, never the first one as `id`.
  if (rest.length <= 2) return result;
  const { id: _single, ...meta } = result.meta ?? { dryRun: !!v["dry-run"], snapshot: "", warnings: [] };
  return { ...result, meta: { ...meta, ids: rest.slice(1) } };
}

export function closeCommand(context: RunContext, rest: string[], v: Values): CliResult {
  // Round 40 §5 (#249): the flag only qualifies a closed id's --criteria rewrite.
  if (v["replace-archived-criteria"] && v.criteria == null && v["criteria-file"] == null) {
    return err("issuemd close: --replace-archived-criteria qualifies --criteria or --criteria-file on a closed id; pass one of them\n", 2);
  }
  if (v["notes-to-archive"]) return closeNotesToArchive(context, rest, v);
  if (v["keep-latest"] != null) return err("issuemd close: --keep-latest applies to --notes-to-archive\n", 2);
  if ((v.supersedes?.length ?? 0) > 1) return err("issuemd close: --supersedes takes one key\n", 2);
  const supersedes = v.supersedes?.[0];
  if (supersedes != null) {
    if (v["criteria-to-archive"] || v["criteria-manifest"] != null) {
      return err("issuemd close: --supersedes marks a close note; it does not apply to --criteria-to-archive or --criteria-manifest\n", 2);
    }
    if (v.note == null && v["note-file"] == null) {
      return err("issuemd close: --supersedes needs --note or --note-file: the new note is the correction\n", 2);
    }
    if (rest.length > 2) return err("issuemd close: --supersedes applies to one id; close the others separately\n", 2);
    if (!/^[1-9]\d*[a-z]?\.[1-9]\d*$/.test(supersedes)) {
      return err(`issuemd close: --supersedes takes a close note key (ID.N, for example ${rest[1] ?? "14"}.1); 'show FILE ID' lists them\n`, 2);
    }
  }
  // Several ids (round 40 §5): every flag that names one id's content is refused.
  if (rest.length > 2) {
    for (const flag of ["criteria-to-archive", "criteria-manifest"] as const) {
      if (v[flag] === true || typeof v[flag] === "string") {
        return err(`issuemd close: --${flag} does not apply to several ids; run it for one id at a time\n`, 2);
      }
    }
  }
  if (v["criteria-to-archive"] || v["criteria-manifest"] != null) return closeCriteriaArchive(context, rest, v);
  if (v.summary != null) return err("issuemd close: --summary applies to --criteria-to-archive\n", 2);
  if (rest.length > 2) return closeBatch(context, rest, v);
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  }
  if (v["if-plan"] != null && (v.note == null && v["note-file"] == null || !parsePlanToken(v["if-plan"]))) {
    return err("issuemd close: --if-plan requires a note and a valid token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  if (v["if-plan"] != null && v["dry-run"]) return err("issuemd close: --if-plan cannot be combined with --dry-run\n", 2);
  // One date for every frame this run writes (note, criteria items record,
  // archive frame): the v2 token's preview date when applying one.
  const closeDate = planDate(v);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const inputRefusal = checkPreviewInputs(context, file, "close", v, "note-file", "criteria-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(context, v);
  if (note && "code" in note) return note;
  if (v.criteria != null && v["criteria-file"] != null) {
    return err("issuemd close: choose --criteria or --criteria-file\n", 2);
  }
  // `--criteria "$CRIT"` with CRIT unset is the usual way to pass nothing;
  // that is --no-criteria by accident, so say so instead of writing it.
  if (v.criteria != null && v.criteria.trim() === "") {
    return err("issuemd close: --criteria is empty; pass the criteria text, or --no-criteria to close without any\n", 2);
  }
  // A table cell cannot hold a newline. Folding it to spaces silently joined
  // items (`1. 甲 2. 乙 3. 丙`, dogfood #174); refuse and name the ways out.
  if (v.criteria != null && /[\r\n\u2028\u2029]/.test(v.criteria)) {
    return err(
      "issuemd close: --criteria must be one line for a table cell (a cell cannot hold a newline). " +
        "Use --criteria-from-body (default, keeps the items), --keep-body, a one-line --criteria-file, " +
        "or join the items with '；' on one line\n",
      2,
    );
  }
  // The cell write path takes exactly one line; `--criteria-file` is accepted
  // for a symmetric CLI, but a multi-line file is refused for the same reason
  // once the ledger is open, so the refusal can look at the body (round 40 §9).
  let cellCriteria: string | undefined = v.criteria ?? undefined;
  let criteriaFile: { lines: string[] } | undefined;
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(context, v["criteria-file"], "close");
    if ("code" in read) return read;
    criteriaFile = read;
    if (read.lines.length === 1) cellCriteria = read.lines[0]!;
  }
  const criteriaFlags = [cellCriteria != null || criteriaFile != null, !!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) {
    return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  if (criteriaFile && criteriaFile.lines.length !== 1) {
    const owned = bodyBlocksFor(ledger, idText)[0];
    const hasBodyCriteria = !!owned &&
      criteriaTextFromOccurrences(criteriaOccurrences(ledger.lines.slice(owned.line - 1, owned.end))) != null;
    return err(
      `issuemd close: --criteria-file has ${criteriaFile.lines.length} lines and a table cell holds one. ` +
        (hasBodyCriteria
          ? "Use --criteria-from-body (the body's **验收判据** has the items), or join them with '；' into one --criteria line. "
          : "Join them with '；' into one --criteria line, or close with --keep-body to keep the body. ") +
        "A multi-line criteria file works with 'issuemd criteria' and 'issuemd narrow', which edit the body.\n",
      2,
    );
  }

  // A usage refusal, not a stale plan: kept at exit 2 under --if-plan too.
  let openNoteRefusal: CliResult | undefined;
  const execute = (): CliResult => {
  const found = findRow(ledger, idText);
  if (!found) return v["if-plan"] ? retryPreview(context, "issuemd close: --if-plan no longer matches the ledger\n", "plan-changed") : missingIssue("close", idText);
  // Same row, same diagnosis for every per-id verb: check the row shape
  // before "already closed", or a multi-id closed row reads as a state error.
  const refused = perIdRefusal("close", idText, found);
  if (refused) return refused;
  // A review note on an already closed issue: the record is an appendix frame
  // independent of the row and criteria, so no reopen (and its body-restoring
  // delete-on-reclose hazard, dogfood #183) is needed. Only --note/--note-file
  // apply; every other write flag would mean "change the row" and is refused.
  const appendClosedNote = (): CliResult => {
    if (v["criteria"] != null || v["criteria-file"] != null || v["criteria-from-body"] || v["no-criteria"] || v["keep-body"]) {
      return err(`issuemd close: #${idText} is already closed; only --note may be added to it (do not combine it with criteria flags)\n`, 2);
    }
    if (v.status != null && v.status !== found.row.status) {
      return err(`issuemd close: #${idText} is already closed as '${found.row.status}'; --status '${v.status}' would change the closed state, which close cannot do\n`, 2);
    }
    // The note must have exactly one owner row: two closed rows that both
    // spell `1` would record history `show` cannot attribute (review finding 4).
    const owners = ledger.rows.closed.filter((row) => row.ids.some((span) => spanText(span) === idText));
    if (owners.length > 1) {
      return err(`issuemd close: #${idText} is owned by ${owners.length} closed rows (L${owners.map((row) => row.line).join(", L")}); merge or split them before adding a note\n`, 3);
    }
    const inventory = inventoryCloseNotes(ledger);
    if (inventory.problems.some((problem) => !problem.id || problem.id === idText)) {
      return err(`issuemd close: W273 close note history is ambiguous for #${idText}; repair it first\n`, 3);
    }
    const own = noteHistory(loaded, ledger, inventory, idText, readArchiveOrProblem);
    // Replaying the note this id's latest frame already holds records
    // nothing (#234; §12 item 4: only here, where the row cannot change, and
    // only against the latest frame, so A, B, A still writes the second A).
    // An --if-plan apply is judged by its plan alone: a token replayed after
    // it landed stays exit 4 (dogfood #221), and a duplicate's preview has no
    // plan to replay.
    const latest = own.reduce<CloseNote | undefined>((best, entry) =>
      !best || noteSequence(entry.key) > noteSequence(best.key) ? entry : best, undefined);
    // With --supersedes the call is a marking and always writes, except a
    // replay: the latest frame already supersedes the same key with the same
    // text (§12 R8: checked before "already superseded").
    if (v["if-plan"] == null && latest && latest.lines.join("\n") === note!.lines.join("\n") &&
        (supersedes == null || latest.supersedes === supersedes)) {
      const already = `note: already recorded as ${latest.key}\n`;
      return { code: 0, stdout: "(no changes)\n", stderr: already,
        meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, ...(v["dry-run"] ? {} : { snapshotBefore: loaded.snapshot }), report: already, extra: { duplicate: true, noteKey: latest.key }, warnings: [] } };
    }
    if (supersedes != null) {
      const refused = supersedesRefusal(idText, supersedes, own);
      if (refused) return refused;
    }
    // A key recorded as lost (round 41 E3) stays taken.
    const used = new Set([...own.map((entry) => entry.key), ...inventory.lost.filter((record) => record.id === idText).map((record) => record.key)]);
    // max + 1, not the first gap: file order must equal key order (D3).
    let sequence = 1 + Math.max(0, ...[...used].map(noteSequence));
    while (used.has(`${idText}.${sequence}`)) sequence++;
    const date = closeDate;
    const key = `${idText}.${sequence}`;
    const frame = serializeCloseNote(idText, date, sequence, note!.lines, supersedes);
    const before = parseLedger(joinDocument(loaded.lines, loaded.doc));
    const index = discoverArchives(before);
    // An earlier note, a kept body or an issue body may quote a literal
    // `## 附录` inside its own closed fence; that is payload, not a second
    // heading (review finding 4, round 41 E1).
    const appendixProblem = hiddenAppendixGuard(before) ?? duplicateAppendixRefusal("close", index.appendices, 3);
    if (appendixProblem) return appendixProblem;
    const appendix = index.appendices[0];
    if (appendix && endsInFence(loaded.lines.slice(0, appendix.line_end), true)) return err("issuemd close: 附录 ends inside an unclosed fence\n", 3);
    let lines = loaded.lines;
    if (appendix) {
      lines = insertNoteFrames(lines, before, appendix.line_start, idText, frame);
    } else {
      if (endsInFence(lines, true)) return err("issuemd close: ledger ends inside an unclosed fence\n", 3);
      lines = [...lines, "", "## 附录", "", ...frame, "", APPENDIX_AUTO];
    }
    // A closed-row note has its own plan (dogfood #221), bound to this
    // snapshot and candidate. A token from the earlier open-row close was
    // computed on another snapshot, so a retry of it still exits 4 and never
    // turns into a second note; neither does reapplying this token after it
    // landed, because the snapshot moved.
    const candidateText = joinDocument(lines, loaded.doc);
    const plan = planTokenFor({ snapshot: loaded.snapshot, ledger: ledgerIdentity(file), id: idText, mode: "closed-note", digest: note!.digest, date, key, ...(supersedes != null ? { supersedes } : {}),
      noteSource: v.note != null ? "note" : "note-file", candidate: createHash("sha256").update(candidateText, "utf8").digest("hex") }, date, givenPlan(v));
    if (v["if-plan"] != null && v["if-plan"] !== plan) {
      return retryPreview(context, `issuemd close: --if-plan no longer matches the candidate for the note on closed #${idText} ${planBound(file)}\n`, "plan-changed");
    }
    return commitFrom(context, file, opened, lines, !!v["dry-run"], {
      report: `note: ${key}\nnote-sha256: ${note!.digest}\n${v["dry-run"] ? `plan: ${plan}\n` : ""}`,
      appendedNote: { key, lines: frame },
      receipt: `#${idText} note ${key}`,
      apply: { kind: "if-plan", token: plan },
    });
  };
  // Round 40 §3/§12 R11 (dogfood #265): on an open issue --note closes it.
  // Reaching for it to record a review closed the issue as 已修 by default,
  // so the closed status must be named; print both commands that work.
  // Both are fresh commands (the replay drops --if-plan), so the date is today.
  if (found.table !== "closed" && note && v.status == null) {
    return openNoteRefusal = err(
      `issuemd close: #${idText} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
        `  to close it:            ${replayCommand(context.argv, new Set(["--if-plan"]), "--status 已修")}\n` +
        `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${localDate()}）**：…`)} | ` +
        `issuemd body ${shellWord(file)} ${shellWord(idText)} --append --body-file -\n`,
      2,
    );
  }
  if (found.table === "closed") {
    if (note) return appendClosedNote();
    // A retried close must be a no-op when it asks for the state the row is
    // already in (dogfood #156). Check that before the "only --criteria"
    // guard, or the retry path depended on whether --status was passed.
    const requested = cellCriteria == null ? undefined : unescapeCell(cellCriteria);
    // Re-running the exact close that already landed is how an interrupted
    // close resumes (spec §4 B2/S9), and the default close carries
    // --criteria-from-body: the body is gone now, so the row's own cell is
    // the answer. --no-criteria is the same state only when the cell is empty.
    // Only a backed-up close resumes that way: the id has an archive pointer.
    // Without one, "#N is already closed" (exit 2) stays the signal that
    // someone else closed it first (SKILL: racing agents).
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    const resumable = own.length > 0;
    const sameState = (v.status == null || v.status === found.row.status) &&
      (requested == null || requested === (found.row.criteria ?? "")) &&
      !v["keep-body"] &&
      (!v["criteria-from-body"] || resumable) &&
      (!v["no-criteria"] || (resumable && (found.row.criteria ?? "") === ""));
    if (sameState) {
      // "Already done" for a default close means the row is closed AND its
      // backup frame exists (spec §4 B2); a pointer to a frame that is gone
      // is the W278 failure, not a no-op.
      if (own.length > 1) {
        return err(`issuemd close: #${idText} has ${own.length} archive pointers (${own.map(({ line }) => `L${line}`).join(", ")}); keep one by hand (W278)\n`, 3);
      }
      if (own.length === 1) {
        const frame = readArchivedFrame(loaded.path, "body", idText, own[0]!.sha16);
        if ("problem" in frame) {
          return err(`issuemd close: #${idText} is closed, but its backed-up body cannot be found: ${frame.problem} (W278); restore the archive file (for example from git)\n`, 3);
        }
      }
      // Keep the lossy-input notice on the retry too: a caller that only sees
      // this output must still learn the pipe was escaped (review #9).
      const note = requested == null ? "" : criteriaPipeNote(requested, cellCriteria!);
      const result = commitFrom(context, file, opened, loaded.lines, !!v["dry-run"]);
      return note === "" ? result : { ...result, stderr: note + result.stderr };
    }
    if (cellCriteria == null) return err(`issuemd close: #${idText} is already closed\n`, 2);
    if (v.status != null || v["keep-body"] || v["criteria-from-body"] || v["no-criteria"]) {
      return err("issuemd close: on an already closed issue, only --criteria may update the recorded criteria\n", 2);
    }
    const criteria = requested!;
    if (unescapeCell(escapeCell(criteria)) !== criteria) {
      return err("issuemd close: the criteria contain '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it\n", 2);
    }
    if (criteria === found.row.criteria) return commitFrom(context, file, opened, loaded.lines, !!v["dry-run"]);
    // A correction invalidates the item record it used to match. Deleting it
    // here makes the invalidation permanent: without this, writing A -> B -> A
    // makes the fingerprint match again and revives boundaries the correction
    // withdrew (independent review of #169). The record is the only thing
    // removed; the row edit is the same line.
    const record = inventoryCriteriaItemsRecords(ledger).records.find((candidate) => candidate.id === idText);
    let lines = [...loaded.lines];
    lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 4, criteria);
    if (record) lines = removeAppendixBlock(structuralView(lines, loaded.doc.finalNewline), record.start, record.end);
    // A moved cell (round 37 §6.3, round 40 §5): the new text replaces the
    // short summary, so the criteria pointer goes and the frame becomes an
    // orphan W279 reports. That is never silent: it needs
    // --replace-archived-criteria (dogfood #249).
    const pointer = archivedPointers(ledger).find((candidate) => candidate.kind === "criteria" && candidate.id === idText);
    const moved = pointer != null;
    if (pointer && !v["replace-archived-criteria"]) {
      const quoted = shellQuote(file);
      return err(
        `issuemd close: #${idText}'s criteria are in the archive file (pointer L${pointer.line}, frame ${pointer.sha16}); ` +
          "rewriting the cell would drop the pointer and leave the frame an orphan. Nothing written. " +
          `Read the archived text with 'issuemd show ${quoted} ${idText} --archived'; 'issuemd reopen ${quoted} ${idText}' puts it back into the body. ` +
          "To replace the cell anyway, add --replace-archived-criteria (the frame stays; check reports it as W279)\n",
        2,
      );
    }
    if (moved) lines = reclaimEmptyAutoAppendix(removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, "criteria"));
    return commit(context, file, loaded, errors, lines, !!v["dry-run"], {
      baselineWarnings: { parsed: ledger, warnings: baselineWarnings },
      report: `updated #${idText} criteria: ${shortenNote(found.row.criteria ?? "")} → ${shortenNote(criteria)}\n` + criteriaPipeNote(criteria, cellCriteria!) +
        (record ? `removed the stale criteria items record at L${record.start}; item boundaries are now unknown\n` : "") +
        (pointer ? `note: #${idText} criteria were archived; the new cell replaces the short summary, the archived frame ${pointer.sha16} stays and is now an orphan (W279)\n` : ""),
      receipt: `#${idText} criteria`,
    });
  }
  if (v["replace-archived-criteria"]) {
    return err(`issuemd close: --replace-archived-criteria applies to an already closed id; #${idText} is open\n`, 2);
  }
  const planned = planOpenClose({ ...openCloseServices(context, file), file, v, idText, found, ledger, loaded, baselineWarnings, note, cellCriteria, closeDate, supersedes, withPlan: true });
  if ("code" in planned) return planned;
  const { lines, frame, backup, options: closeOptions, escapedNote, keepBody, overLimit: overLimitOf } = planned;
  if (backup && frame) {
    const published = commitArchiveEditPlan(context, file, { source: opened, candidate: lines, frames: [frame] }, !!v["dry-run"], { ...closeOptions, archiveRefusal: backup.refusal, archiveSummary: !v["archive-patch"] });
    const { result: backedUp, archive: written, preview } = published;
    if (backedUp.code === 0 && preview && backedUp.meta) {
      const planned = preview.frames[0]!;
      return {
        ...backedUp,
        meta: { ...backedUp.meta, extra: { ...backedUp.meta.extra, archive: {
          file: preview.name, kind: planned.kind, key: planned.key, sha256: planned.sha256, lines: planned.lines,
          bytes: planned.bytes, appended: planned.appended, created: preview.created,
        } } },
      };
    }
    if (backedUp.code !== 0 || !written) return backedUp;
    const described = written.frames[0]!;
    const created = createdNote(written);
    return {
      ...backedUp,
      stderr: backedUp.stderr + created + escapedNote,
      meta: {
        ...backedUp.meta!,
        extra: {
          ...backedUp.meta?.extra,
          archive: {
            file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
            bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
          },
        },
      },
    };
  }
  const result = commitEditPlan(context, file, { source: opened, candidate: lines }, !!v["dry-run"], closeOptions);
  if (keepBody && result.code === 0) {
    const overLimit = overLimitOf();
    const hint = overLimit ? `W201: #${idText} ${overLimit.message}\n` : "";
    return {
      ...result,
      code: 0, stdout: result.stdout,
      stderr: result.stderr + `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n` + escapedNote + hint,
    };
  }
  return result.code === 0 && escapedNote ? { ...result, stderr: result.stderr + escapedNote } : result;
  };
  const result = execute();
  if (result.meta) {
    // `plan` is printed on stderr in text mode; a --json caller needs it on
    // stdout or it cannot drive --if-plan at all.
    // Only --dry-run prints `plan:`; a real --if-plan run already had it.
    const planField = /^plan: (v1:[0-9a-f]{64}|v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})$/m.exec(result.stderr)?.[1];
    result.meta = { ...result.meta, id: idText, ...(planField ? { plan: planField } : {}) };
  }
  if (!v["if-plan"] || result.code === 0 || result.code === 1 || result === openNoteRefusal) return result;
  const lead = "issuemd close: --if-plan no longer matches a safe candidate\n";
  const message = result.stderr.startsWith(lead) || / --if-plan no longer matches/.test(result.stderr) ? result.stderr : lead + result.stderr;
  const detail = result.meta?.retry;
  return retryPreview(context, message, detail?.reason ?? "plan-changed", detail);
}

export function closeCriteriaArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const manifest = v["criteria-manifest"];
  const verb = manifest != null ? "issuemd close --criteria-manifest" : "issuemd close --criteria-to-archive";
  if (manifest != null && v["criteria-to-archive"]) return err("issuemd close: --criteria-to-archive moves one id; --criteria-manifest moves a batch. Choose one\n", 2);
  const mixed = ([
    ["status", v.status != null], ["criteria", v.criteria != null], ["criteria-file", v["criteria-file"] != null],
    ["criteria-from-body", !!v["criteria-from-body"]], ["no-criteria", !!v["no-criteria"]], ["keep-body", !!v["keep-body"]],
    ["drop-body", !!v["drop-body"]], ["note", v.note != null], ["note-file", v["note-file"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`${verb}: moves criteria only; do not combine it with ${mixed.join(", ")}\n`, 2);
  const file = rest[0];
  const dry = !!v["dry-run"];
  if (manifest != null) {
    if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
    if (v.summary != null) return err(`${verb}: each item carries its own "summary"; --summary applies to --criteria-to-archive\n`, 2);
    if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger and the manifest\n`, 2);
    const plan = v["if-plan"];
    if (dry === (plan != null)) return err(`${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n`, 2);
    if (plan != null && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n`, 2);
    return closeCriteriaManifest(context, file, manifest, plan, v);
  }
  if (file == null || rest.length !== 2) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  if (v["if-plan"] != null) return err(`${verb}: one id is gated by --if-unchanged SNAPSHOT; --if-plan applies to --criteria-manifest\n`, 2);
  if (!dry && v["if-unchanged"] == null) {
    return err(`${verb}: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const idText = rest[1]!;
  const summary = v.summary == null || v.summary === "auto" ? null : v.summary;
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const planned = planCriteriaMove(opened.ledger, idText, summary, localDate(), shellQuote(file), onceArchive(opened.loaded.path));
  if ("error" in planned) return err(`${verb}: ${planned.error}; nothing written\n`, planned.code);
  if ("unchanged" in planned) {
    const note = `note: #${idText}'s criteria are already in the archive file\n`;
    return { code: 0, stdout: "(no changes)\n", stderr: note + (dry ? snapshotNote(context, opened.loaded) : ""), meta: { dryRun: dry, snapshot: opened.loaded.snapshot, ...(dry ? {} : { snapshotBefore: opened.loaded.snapshot }), warnings: [] } };
  }
  return commitCriteriaMoves(context, file, opened, [planned], planned.candidate, dry, verb);
}

export function closeCriteriaManifest(context: RunContext, file: string, manifestPath: string, plan: string | undefined, v: Values): CliResult {
  const verb = "issuemd close --criteria-manifest";
  const dry = !!v["dry-run"];
  let captured: CapturedJson;
  let items: CriteriaManifestItem[];
  try {
    captured = captureJsonManifest(manifestPath, file);
    items = criteriaManifestItems(captured.parsed);
  } catch (error) {
    const message = `${verb}: ${(error as Error).message}; nothing written\n`;
    const reason = manifestRetryReason(error);
    return reason ? retryPreview(context, message, reason) : err(message, 2);
  }
  const opened = openLedger(context, file);
  if ("code" in opened) return opened;
  const { loaded } = opened;
  const date = planDate(v);
  const batch = planCriteriaBatch(opened.ledger, loaded.doc, items, date, shellQuote(file), onceArchive(loaded.path));
  const { moves, refusals, unchanged } = batch;
  const candidate = batch.candidate ?? loaded.lines;
  if (refusals.length > 0) {
    const code = refusals.some((refusal) => refusal.code === 2) ? 2 : 3;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const token = planTokenFor({
    version: 1,
    mode: "criteria-manifest",
    snapshot: loaded.snapshot,
    ledger: ledgerIdentity(file),
    manifest: { path: captured.manifest.path, parent: captured.manifest.parentIdentity, hash: manifestHash(captured.manifest.bytes) },
    items,
    candidate: createHash("sha256").update(joinDocument(terminate(candidate, loaded.doc, loaded.lines), loaded.doc), "utf8").digest("hex"),
  }, date, givenPlan(v));
  const already = criteriaAlreadyNote(unchanged);
  if (plan != null && plan !== token) {
    return retryPreview(context, `${verb}: the ledger or the manifest changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (moves.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), diff: "(no changes)", plan: token, warnings: [] };
    return { code: 0, stdout: "(no changes)\n", stderr: already + (dry ? snapshotNote(context, loaded, { kind: "if-plan", token }) : ""), meta };
  }
  // Under the lock the ledger bytes are re-proven by commitWithArchive; the
  // manifest is re-captured here, so an edit after the preview is exit 4.
  const recheck = () => {
    try {
      const again = captureJsonManifest(manifestPath, file);
      return manifestHash(again.manifest.bytes) === manifestHash(captured.manifest.bytes) && again.manifest.path === captured.manifest.path &&
        again.manifest.parentIdentity === captured.manifest.parentIdentity
        ? undefined
        : { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
    } catch (error) {
      return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
    }
  };
  return commitCriteriaMoves(context, file, opened, moves, candidate, dry, verb, { plan: token, already, recheck });
}

export const manifestHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export const criteriaAlreadyNote = (unchanged: string[]) =>
  unchanged.length > 0 ? `note: already in the archive file: ${unchanged.map((id) => `#${id}`).join(", ")}\n` : "";

export function criteriaMoveLines(moves: PlannedCriteriaMove[], path: string): string[] {
  return moves.flatMap((move) => [
    `#${move.frame.key} criteria → ${archiveNameOf(path) ?? "the archive file"}: cell ${shortenNote(move.summary)} (was ${[...move.original].length} characters` +
      `${move.record ? `; the criteria items record at L${move.record.start}-L${move.record.end} moves with it` : ""})` +
      (move.claimed ? `; reuses archived frame ${move.claimed} (same items; its pointer was lost), no new frame; the cell's bytes are replaced by the archived frame's (item-equal) text` : ""),
    ...move.warnings.map((warning) => `warning: ${warning}`),
  ]);
}

export const criteriaMoveItems = (moves: PlannedCriteriaMove[]) => moves.map((move) => ({
  id: move.frame.key, summary: move.summary, original: move.original, record: move.record != null,
  ...(move.claimed ? { claimed: move.claimed } : {}),
  ...(move.record ? { recordLines: [move.record.start, move.record.end] } : {}),
  sha256: payloadSha(move.frame.payload), ...(move.warnings.length ? { warnings: move.warnings } : {}),
}));

export function unserialisableCriteria(moves: PlannedCriteriaMove[]): string | undefined {
  for (const move of moves) {
    try {
      serializeArchiveFrame(move.frame);
    } catch (error) {
      return `#${move.frame.key} cannot become an archive frame: ${(error as Error).message}`;
    }
  }
  return undefined;
}

export function commitCriteriaMoves(
  context: RunContext,
  file: string,
  opened: { loaded: Loaded; ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] },
  moves: PlannedCriteriaMove[],
  candidate: string[],
  dry: boolean,
  verb: string,
  batch?: { plan: string; already: string; recheck: () => StalePlan | undefined },
): CliResult {
  const { loaded, errors } = opened;
  const frames = moves.map((move) => move.frame);
  const unserialisable = unserialisableCriteria(moves);
  if (unserialisable) return err(`${verb}: ${unserialisable}; nothing written\n`, 3);
  const lines = criteriaMoveLines(moves, loaded.path);
  const report = `${lines.join("\n")}\n${batch?.already ?? ""}${dry && batch ? `plan: ${batch.plan}\n` : ""}`;
  const ids = moves.map((move) => `#${move.frame.key}`).join(", ");
  const { result, archive: written, preview } = commitWithArchive(context, file, loaded, errors, candidate, dry, frames, {
    report,
    receipt: `${ids}: criteria moved to ${archiveNameOf(loaded.path) ?? "the archive file"}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    archiveSummary: true,
    ...(batch ? { beforePublish: () => batch.recheck(), apply: { kind: "if-plan", token: batch.plan } as const } : {}),
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  const items = criteriaMoveItems(moves);
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, ...(batch ? { plan: batch.plan } : {}), extra: { ...result.meta.extra, items, ...(archive ? { archive } : {}) } },
  };
}

export function closeNotesToArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd close --notes-to-archive";
  const mixed = ([
    "status", "criteria", "criteria-file", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file",
    "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "if-plan",
  ] as const).filter((name) => v[name] != null && v[name] !== false).map((name) => `--${name}`);
  if (mixed.length > 0) return err(`${verb} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (rest.length > 2) return err(`${verb} takes one ID; for every id use: issuemd compact FILE --close-notes keep-latest=N\n`, 2);
  const file = rest[0];
  const idArg = rest[1];
  if (file == null || idArg == null) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  const keepLatest = closeNotesKeepLatest(v["keep-latest"], `${verb}: needs --keep-latest N`);
  if (typeof keepLatest !== "number") return keepLatest;
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const bad = badIdText("close", idArg);
  if (bad) return bad;
  const dry = !!v["dry-run"];
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const found = findRow(ledger, idArg);
  if (!found) return missingIssue("close", idArg);
  const plan = planCloseNoteArchive(ledger, [found.id], keepLatest, localDate(), verb);
  if ("error" in plan) return err(`${plan.error}; nothing written\n`, plan.code);
  return commitCloseNoteMoves(context, file, loaded, errors, ledger, plan, dry, verb, v);
}

export function closeNotesKeepLatest(value: string | undefined, missing: string): number | CliResult {
  if (value == null) return err(`${missing} (N ≥ 1): the newest N close notes of each id stay in 附录; there is no default\n`, 2);
  if (!/^\d{1,6}$/.test(value)) return err(`issuemd: --keep-latest expects a whole number, got '${value}'\n`, 2);
  const keepLatest = Number(value);
  if (keepLatest < 1) return err("issuemd: keep-latest 0 would move every close note; N must be at least 1, so the newest note stays in 附录\n", 2);
  return keepLatest;
}

export function closeNoteMoveLines(moves: readonly CloseNoteMove[], archiveName: string, dry: boolean): string[] {
  return moves.map(({ id, keys, kept }) => `#${id} close note${keys.length === 1 ? "" : "s"} ${keys.join(", ")} ${dry ? "would move" : "moved"} to ${archiveName} (kept in 附录: ${kept.join(", ")})`);
}

export function commitCloseNoteMoves(
  context: RunContext,
  file: string, loaded: Loaded, errors: Diagnostic[], ledger: ReturnType<typeof parseLedger>,
  plan: { candidate: string[]; frames: FrameInput[]; moves: CloseNoteMove[] }, dry: boolean, verb: string, v: Values,
): CliResult {
  const { candidate, frames, moves } = plan;
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), warnings: [], extra: { moved: [] } };
    return { code: 0, stdout: "(no changes)\n", stderr: dry ? snapshotNote(context, loaded) : "", meta };
  }
  const early = closeNoteMoveProblem(loaded.lines, candidate, frames);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const reservations = archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this move would free ids the notes reserve (${freed}); nothing written\n`, 3);
  const report = closeNoteMoveLines(moves, archiveName, dry).join("\n") + "\n";
  const ids = receiptIds(moves.map(({ id }) => `#${id}`), !!v.json);
  const { result, archive: written, preview } = commitWithArchive(context, file, loaded, errors, candidate, dry, frames, {
    report: report + reservations.warning,
    receipt: `${ids}: ${frames.length} close note frame(s) moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, finalLines) => {
      const problem = closeNoteMoveProblem(lockedLines, finalLines, frames);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  return {
    ...result,
    stderr: result.stderr + createdNote(written),
    meta: { ...result.meta, extra: { ...result.meta.extra, moved: moves, ...(archive ? { archive } : {}) } },
  };
}

export function cmdSection(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, title] = rest;
  const modes = (["drop", "to-archive", "from-archive"] as const).filter((mode) => !!v[mode]);
  if (modes.length > 1) return err(`issuemd section: ${modes.map((mode) => `--${mode}`).join(", ")} are mutually exclusive\n`, 2);
  if (file == null || title == null || rest.length !== 2 || modes.length === 0) return err(`usage: ${COMMANDS.section.usage}\n`, 2);
  if (v["to-archive"] || v["from-archive"]) return sectionArchive(context, file, title, v);
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd section: --drop deletes a section; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n", 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const occurrence = parseOccurrence(v, "section");
  if (typeof occurrence === "object") return occurrence;
  const plan = planSectionDrop(ledger, title, occurrence, archiveForReservations(file).archive);
  if ("error" in plan) {
    const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    return err(`issuemd section: ${plan.error}; nothing written${more}\n`, plan.code);
  }
  const bytes = Buffer.byteLength(plan.removed.join("\n"), "utf8");
  const wanted = title.trim().replace(/^#{2,3}[ \t]+/, "");
  // Name only the guide references W203 will newly report once the heading is
  // gone (dogfood #214: a same-named 附录 H3 is not a reference). Lines after
  // the range are mapped back to their current numbers.
  const guideWarnings = (report: ReturnType<typeof checkParsedLedger>, shift = (line: number) => line) =>
    report.warnings.filter(({ code }) => code === "W203").map(({ line, message }) => ({ at: shift(line), key: `${shift(line)} ${message}` }));
  const existing = new Set(guideWarnings(checkParsedLedger(ledger, file)).map(({ key }) => key));
  const references = guideWarnings(checkLedger(plan.lines.join("\n"), file), (line) => line >= plan.from ? line + plan.removed.length : line)
    .filter(({ key }) => !existing.has(key))
    .map(({ at }) => `L${at}`);
  const report = `section "${wanted}": L${plan.from}–L${plan.to - 1}, ${plan.removed.length} lines, ${bytes} bytes\n` +
    (references.length ? `note: ${references.join(", ")} refer to "${wanted}"; W203 will report them as guide references to a missing heading after the drop (edit them by hand)\n` : "");
  const result = commitFrom(context, file, opened, plan.lines, !!v["dry-run"], {
    report,
    receipt: `dropped section "${wanted}" (${plan.removed.length} lines, ${bytes} bytes)`,
  });
  return result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: wanted, lines: plan.removed.length, bytes } } } } : result;
}

export function sectionArchive(context: RunContext, file: string, title: string, v: Values): CliResult {
  const mode = v["to-archive"] ? "--to-archive" : "--from-archive";
  const verb = `issuemd section ${mode}`;
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`issuemd section: ${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const occurrence = parseOccurrence(v, "section");
  if (typeof occurrence === "object") return occurrence;
  const dry = !!v["dry-run"];
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  const refusal = (plan: { error: string; code: number; candidates?: string[] }) => {
    const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    const message = plan.error.startsWith("issuemd ") ? plan.error : `${verb}: ${plan.error}`;
    return err(`${message}; nothing written${more}\n`, plan.code);
  };
  const noChanges = (report = "") => ({
    code: 0, stdout: "(no changes)\n", stderr: report + (dry ? snapshotNote(context, loaded) : ""),
    meta: { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report: report || undefined, warnings: [] },
  });

  if (mode === "--from-archive") {
    const located = locateSection(ledger, title, occurrence, "restore");
    if ("error" in located) return refusal(located);
    const pointers = sectionPointers(ledger, located);
    if (pointers.length === 0) return noChanges();
    const archive = readArchiveOrProblem(loaded.path);
    if (!archive.parsed || archive.problem) {
      return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but ${archive.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
    }
    const restored = planSectionRestore(ledger, title, occurrence, archive.parsed.frames);
    if ("error" in restored) return refusal(restored);
    const own = new Set(pointers.map((pointer) => pointer.marker + 1));
    const result = commit(context, file, loaded, errors, restored.lines, dry, {
      baselineWarnings: { parsed: ledger, warnings: baselineWarnings },
      report: `section "${located.title}": restore ${restored.restored} pointer block(s) from ${archive.name} (the frames stay there)\n`,
      receipt: `section "${located.title}" restored from ${archive.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      archivedMarkers: { allowDrop: (marker) => marker.kind === "section" && own.has(marker.line) },
    });
    return result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: located.title, restored: restored.restored } } } } : result;
  }

  const snapshot = reuseSnapshot(loaded.path, ledger);
  const move = planSectionCandidate(ledger, loaded.lines, title, occurrence, localDate(), snapshot);
  if ("error" in move) return refusal(move);
  if (move.none !== undefined) return noChanges(move.none);
  const { section, run, frames, candidate, restoredAt, report, item } = move;
  const conservation = (original: string[], final: string[]) => conservationProblem(original, final, restoredAt, "section");
  const early = conservation(loaded.lines, candidate);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  // Ids cited only in the moved text stay reserved by the new frame (spec §15.2).
  const reservations = archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: moving this section out would free ids it reserves by reference (${freed}); nothing written\n`, 3);

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const { result, archive: written, preview: planned } = commitWithArchive(context, file, loaded, errors, candidate, dry, frames, {
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    report: report + reservations.warning,
    receipt: `section "${section.title}": ${run.payload.length} lines moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `issuemd section: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, finalLines) => {
      const problem = conservation(lockedLines, finalLines);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    // Nothing is dropped: the section's earlier pointer blocks stay in place.
    archivedMarkers: { allowDrop: false },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, extra: { ...result.meta.extra, section: item, ...(archive ? { archive } : {}) } },
  };
}

export function cmdCompact(context: RunContext, rest: string[], v: Values): CliResult {
  return runCompactAttempts(v["if-plan"], (intent) => compactAttempt(context, rest, v, intent));
}

export function changedCompactPlan(context: RunContext, changed: CompactIntentChange[]): CliResult {
  const summary = changed.slice(0, 5).map(({ id, label, why }) => `${id.startsWith("#") ? id : `#${id}`} ${label}: ${why}`).join("; ");
  const more = changed.length > 5 ? `; ${changed.length - 5} more` : "";
  return retryPreview(context, `issuemd compact: the reviewed move changed (${summary}${more}); re-run --dry-run\n`, "plan-changed", { changed });
}

export function compactAttempt(context: RunContext, rest: string[], v: Values, intent: DecodedCompactIntent | undefined): CliResult {
  const verb = "issuemd compact";
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.compact.usage}\n`, 2);
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger, the options and the manifest\n`, 2);
  if (dry === (plan != null)) return err(`${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n`, 2);
  if (plan != null && !intent && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects a v3, v2 or v1 token from the preview\n`, 2);
  if (intent && !intentDateCurrent(intent.date, localDate())) return retryPreview(context, `${verb}: the preview date is outside the accepted window; re-run --dry-run\n`, "plan-changed");
  let keepLatest: number | undefined;
  if (v.bodies != null) {
    const match = /^keep-latest=(\d{1,6})$/.exec(v.bodies);
    if (!match) return err(`${verb}: --bodies expects keep-latest=N, got '${v.bodies}'\n`, 2);
    keepLatest = Number(match[1]);
    if (keepLatest < 1) return err(`${verb}: --bodies keep-latest=0 would move every round; N must be at least 1\n`, 2);
  }
  const keep = [...new Set((v.keep ?? []).map(labelArgument))];
  if (keep.length > 0 && keepLatest === undefined) return err(`${verb}: --keep applies to --bodies keep-latest=N\n`, 2);
  // Round 40 §4: older close-note frames of every id, keep-latest required.
  let noteKeep: number | undefined;
  if (v["close-notes"] != null) {
    const match = /^keep-latest=(.*)$/.exec(v["close-notes"]);
    if (!match) return err(`${verb}: --close-notes expects keep-latest=N, got '${v["close-notes"]}'\n`, 2);
    const parsed = closeNotesKeepLatest(match[1], `${verb}: --close-notes needs keep-latest=N`);
    if (typeof parsed !== "number") return parsed;
    noteKeep = parsed;
  }
  const sections = v.section ?? [];
  const manifestPath = v["criteria-manifest"];
  // The plan binds what the run does, not how it was spelled. `closeNotes`
  // joins only when given, so a token from before round 40 still matches.
  const options = { bodies: keepLatest ?? null, keep: [...keep].sort(), sections, criteriaManifest: manifestPath != null, ...(noteKeep !== undefined ? { closeNotes: noteKeep } : {}) };

  const refusals: { line: string; code: number }[] = [];
  let captured: CapturedJson | undefined;
  let items: CriteriaManifestItem[] = [];
  const digestOf = (manifest: CapturedJson["manifest"]) =>
    manifestPlanToken({ path: manifest.path, parent: manifest.parentIdentity, hash: manifestHash(manifest.bytes) });
  if (manifestPath != null) {
    try {
      captured = captureJsonManifest(manifestPath, file);
      items = criteriaManifestItems(captured.parsed);
    } catch (error) {
      const line = `--criteria-manifest: ${(error as Error).message}`;
      const reason = manifestRetryReason(error);
      if (reason) return retryPreview(context, `${verb}: nothing written:\n  ${line}\n`, reason);
      refusals.push({ line, code: 2 });
    }
  }
  const opened = openLedger(context, file);
  if ("code" in opened) return opened;
  const { loaded } = opened;
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const date = intent?.date ?? planDate(v);
  const binding = {
    ledger: ledgerIdentity(loaded.path),
    options: { ...options, sections: sections.map(sectionSelector) },
    manifest: captured ? digestOf(captured.manifest) : undefined,
  };
  if (intent && !verifyCompactIntent(intent, binding)) {
    return retryPreview(context, `${verb}: the file, options or manifest differ from the preview ${planBound(file)}\n`, "plan-changed");
  }
  const candidate = planCompactCandidate({
    opened, file, quotedFile: shellQuote(file), intent, date, dry, sections, keepLatest, keep, noteKeep, items,
    services: { quoteTitle: shellQuoteTitle, onceArchive, unserialisableCriteria, criteriaMoveLines,
      criteriaMoveItems, closeNoteMoveLines },
  });
  const { logical, lines, frames, report, jsonItems, unchanged, snapshot, archiveSnapshot, archiveName, prove } = candidate;
  refusals.push(...candidate.refusals);
  const already = criteriaAlreadyNote(unchanged);

  if (intent) {
    const changed = compareCompactIntent(intent.items, logical);
    if (changed.length) return changedCompactPlan(context, changed);
  }
  if (refusals.length > 0) {
    // Any structural refusal (exit 3) wins; everything else is input (exit 2).
    const code = refusals.some((refusal) => refusal.code === 3) ? 3 : 2;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const legacy = compactPlanToken(loaded.snapshot, options, binding.manifest, binding.ledger, date, givenPlan(v));
  if (plan != null && !intent && plan !== legacy) {
    return retryPreview(context, `${verb}: the ledger, the options or the manifest changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  const encoded = dry ? encodeCompactIntent(date, { snapshot: loaded.snapshot, items: logical }, binding) : undefined;
  const oversized = encoded !== undefined && encoded.length > MAX_COMPACT_INTENT_TOKEN;
  const token = intent ? plan! : encoded && !oversized ? encoded : legacy;
  if (oversized) report.push("note: the reviewed intent exceeds 16 KiB; this preview uses a v2 whole-ledger token");
  if (intent && intent.snapshot !== loaded.snapshot) report.push(`applied on newer bytes (preview snapshot ${intent.snapshot} → ${loaded.snapshot})`);
  const shown = report.length > 0 ? report.join("\n") + "\n" : "";
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report: shown || undefined, plan: token, warnings: [], extra: { items: jsonItems } };
    return { code: 0, stdout: "(no changes)\n", stderr: shown + already + (dry ? snapshotNote(context, loaded, { kind: "if-plan", token }) : ""), meta };
  }

  // Ids cited only in the moved text stay reserved by the new frames (spec §15.2).
  const reservations = snapshot ? { archive: archiveSnapshot?.parsed, warning: "" } : archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(opened.ledger, asLedger(lines), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this compaction would free ids the moved text reserves by reference (${freed}); nothing written\n`, 3);

  const beforePublish = () => {
    const current = ledgerIdentity(file);
    if (current.real !== binding.ledger.real || current.parent !== binding.ledger.parent) {
      return { stale: `${verb}: the ledger's identity changed since planning; re-run --dry-run` };
    }
    if (manifestPath != null) {
      try {
        const again = capturePlanManifestBytes(manifestPath);
        const first = captured!.manifest;
        if (again.path !== first.path || again.parentIdentity !== first.parentIdentity ||
            (intent && (again.stat.ino !== first.stat.ino || again.stat.dev !== first.stat.dev)) || !again.bytes.equals(first.bytes)) {
          return { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
        }
      } catch (error) {
        return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
      }
    }
    return undefined;
  };

  // Only ids that move: criteria items, and evidence items with at least one run (skipped/unordered ids stay out).
  const ids = jsonItems.filter((item) => item.kind === "criteria" || item.kind === "close-note" || (item.kind === "evidence" && (item.runs as unknown[]).length > 0))
    .map((item) => `#${item.id}`);
  const { result, archive: written, preview } = commitArchiveEditPlan(context, file, { source: opened, candidate: lines, frames }, dry, {
    report: shown + already + reservations.warning + (dry ? `plan: ${token}\n` : ""),
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    receipt: `compact: ${frames.length} frame(s) moved to ${archiveName}${ids.length ? ` (${receiptIds([...new Set(ids)], !!v.json)})` : ""}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    beforeLock: prove,
    ...(intent ? { allowPrePublishReplan: true } : {}),
    beforePublish,
    // The same allowance as the three verbs: nothing is dropped.
    archivedMarkers: { allowDrop: false },
    archiveSummary: true,
    apply: { kind: "if-plan", token },
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, plan: token, extra: { ...result.meta.extra, items: jsonItems, ...(archive ? { archive } : {}) } },
  };
}

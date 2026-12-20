import { materializedFrameIdentities } from "../../archive-file.js";
/**
 * The `close` and `section` planners (round 73 Tasks 10a–10c, moved from commands/close.ts).
 *
 * `close FILE ID`: an open row is planned by `planOpenClose` (criteria promotion, body backup frame, kept body,
 * note and criteria items record); a closed row takes a review note (`planClosedNote`, its own plan token,
 * dogfood #221), resumes as a no-op, or updates its criteria cell (`planClosedRow`). The executor owns the
 * `--if-plan` compare (the token is the planner's: it binds the note candidate and the options), the 2/3 → 4
 * wrapping with its lead line, and `meta.plan` on a preview. Every result after the open that carries `meta`
 * names the id (`meta.id`).
 *
 * `close FILE ID ID…`: every id is planned on the previous id's gated candidate (spec §6.5: the per-step gate
 * runs inside the planner, `gateCandidate` has no IO); the final plan carries every step's notes and items
 * records, its frames, and `preserveTrailingBlanks` (each step already applied its own trailing-blank rule).
 *
 * `--criteria-to-archive` / `--criteria-manifest`: move closed rows' criteria cells to criteria frames. One id is
 * gated by `--if-unchanged`; the manifest batch is opened with its manifest (`ApplyPolicy.open` kind `criteria`)
 * and gated by its plan token, which the executor computes (`criteriaManifestTokenOf`), compares, prints and puts
 * on every result (`planToken.gatesApply`); under the lock the manifest is captured again (`snap.recapture()`),
 * so an edit after the preview is exit 4.
 *
 * `--notes-to-archive --keep-latest N`: move one id's older close notes to frames, keeping the newest N in 附录;
 * the conservation proof runs again under the lock.
 *
 * `section --drop | --to-archive | --from-archive`: delete a custom section, move it to a frame (leaving pointer
 * blocks), or put its pointer blocks back from the frames. The executor publishes every frame.
 */
import { ledgerVocabulary, sectionHeading } from "../../vocabulary.js";
import { createdNote, gateCandidate, toArray, type ArchiveRefusalText, type CommitOptions, manifestRetryReason, type StalePlan } from "../../cli-commit.js";
import { replayCommand, shellWord } from "../../cli-preview.js";
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import type { Values } from "../../cli-shared.js";
import { inventoryCloseNotes, serializeCloseNote, type CloseNote } from "../../close-notes.js";
import { parseLedger, sectionName, APPENDIX_AUTO, archivedPointers, archiveInventory as discoverArchives, locateArchivePayload, structuralView, validateSerializedArchive, type Diagnostic } from "../../ledger.js";
import { LEDGER, shortenNote } from "../../cli-text.js";
import { keptBodyNotice, keptBodyReceipt } from "../../kept-body-advice.js";
import {
  planOpenClose, resolveCloseStatus, criteriaPipeNote, duplicateAppendixRefusal, hiddenAppendixGuard, insertCloseFrames, insertNoteFrames, noteSequence, supersedesRefusal, planCloseBatchSteps,
} from "../../close-workflow.js";
import { bodyBlocksFor } from "../../document-index.js";
import { freedIds, locateSection, planSectionDrop } from "../../drop.js";
import { criteriaOccurrences, criteriaTextFromOccurrences, endsInFence, escapeCell, reclaimEmptyAutoAppendix, removeArchivedPointer, replaceCell, unescapeCell } from "../../ledger-edit.js";
import { findRow, spanText, type FoundRow } from "../../ledger-read.js";
import { planBound } from "../text.js";
import { perIdRefusal, perIdRow } from "../refusals.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";
import { createHash } from "node:crypto";
import { parsePlanToken, planTokenFor } from "../../body-manifest.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import { criteriaItemsFromCell, criteriaItemsRecordProblem, hasMovedSuffix, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord } from "../../criteria-items-record.js";
import { closedCriteriaEvidence, criteriaRecordLanded } from "../criteria-record.js";
import { joinDocument } from "../../io.js";
import { type FrameInput, type PublishedFrame, archiveNameOf, assertArchiveFrame, findFrame, payloadSha } from "../../archive-file.js";
import { planCriteriaBatch, planSectionCandidate } from "../../archive-edit-plans.js";
import { criteriaFramePayload, planCriteriaMove, type PlannedCriteriaMove } from "../../criteria-source.js";
import { terminate } from "../../edit-plan.js";
import { receiptIds } from "../../cli-format.js";
import { closeNoteMoveProblem, planCloseNoteArchive, type CloseNoteMove, conservationProblem, planSectionRestore, sectionPointers } from "../../compaction.js";
import { noChanges } from "../noop.js";
import { checkLedger, checkParsedLedger } from "../../ledger-check.js";
import { collapseRecord, legacyCloseForTest } from "../../closed-record.js";
import { planOnLegacyForm } from "../record-source.js";

/** The `--note`/`--note-file` text as the command read it: its lines and their digest. */
type CloseNoteText = { lines: string[]; digest: string };

function reviewOnlyHint(file: string, id: string, inline: string | undefined): string {
  const command = `issuemd narrow ${shellWord(file)} ${shellWord(id)}`;
  const needsPlainText = inline !== undefined && /(?:^\s*(?:\*\*|#{1,6}\s)|<!--|-->)/u.test(inline);
  const arg = inline === undefined || needsPlainText ? "--note-file -"
    : inline.startsWith("-") ? shellWord(`--note=${inline}`) : `--note ${shellWord(inline)}`;
  return `  to only record a review: ${command} ${arg} --dry-run\n` +
    (needsPlainText ? "    Pipe the review as plain note text, without headings or comments.\n"
      : inline === undefined ? "    Pipe the original review note to that command.\n" : "");
}

type CloseInput = {
  idText: string;
  /** The command's flags, read only. */
  v: Values;
  note: CloseNoteText | undefined;
  /** `--criteria`, or a one-line `--criteria-file`. */
  cellCriteria: string | undefined;
  /** The line count of a `--criteria-file` with more than one line (refused once the body can be looked at). */
  criteriaFileLines: number | undefined;
  supersedes: string | undefined;
  /** `criteria` on a closed issue: the list items `cellCriteria` joins with ；, recorded as its item boundaries. */
  cellItems?: string[];
  /** The command the user ran, for its messages (`criteria` reuses this planner; #412). */
  verb?: string;
};

/**
 * The open-row stale-plan wording, single-sourced: planOpenClose's own
 * compare (`bound`, at the point the token is made) and the executor's
 * (`WritePlan.token.stale`) print the same text.
 */
const closeStaleWording = (bound?: true) =>
  `issuemd close: --if-plan no longer matches the candidate${bound ? ` ${planBound()}` : ""}\n`;

/** What planOpenClose reads besides its input: the snapshot, and the stale-plan refusal (the snapshot's retryable refusal, in close's wording). */
const closeServices = (snap: WriteSnapshot) =>
  ({ snap, stalePlan: (tokenMismatch?: true) => snap.retryPreview(closeStaleWording(tokenMismatch), "plan-changed") });

/** One frame's published or previewed shape in `extra.archive`. */
const archiveOf = (frame: { kind: string; key: string; sha256: string; lines: number; bytes: number; appended: boolean }) => ({
  kind: frame.kind, key: frame.key, sha256: frame.sha256, lines: frame.lines, bytes: frame.bytes, appended: frame.appended,
});

export const planClose: Planner<CloseInput> = (snap, input) => {
  const { idText, criteriaFileLines } = input;
  const { ledger } = snap.source;
  if (criteriaFileLines != null) {
    const owned = bodyBlocksFor(ledger, idText)[0];
    const hasBodyCriteria = !!owned &&
      criteriaTextFromOccurrences(criteriaOccurrences(ledger.lines.slice(owned.line - 1, owned.end))) != null;
    // Before the row is looked at: never wrapped, never names the id.
    return { done: err(
      `issuemd close: --criteria-file has ${criteriaFileLines} lines and a table cell holds one. ` +
        (hasBodyCriteria
          ? `Use --criteria-from-body (the body's **${ledgerVocabulary(ledger.lines).criteria}** has the items), or join them with '；' into one --criteria line. `
          : "Join them with '；' into one --criteria line, or close with --keep-body to keep the body. ") +
        "A multi-line criteria file works with 'issuemd criteria' and 'issuemd narrow', which edit the body.\n",
      2,
    ) };
  }
  const withId = (result: CliResult): CliResult => result.meta ? { ...result, meta: { ...result.meta, id: idText } } : result;
  const planned = planOne(snap, input);
  if ("done" in planned) return planned;
  if ("code" in planned) return withId(planned);
  const { finish } = planned;
  return { ...planned, finish: (result, published) => withId(finish ? finish(result, published) : result) };
};

function planOne(snap: WriteSnapshot, input: CloseInput): WritePlan | CliResult | { done: CliResult } {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const { idText, v, note, cellCriteria, supersedes } = input;
  const found = findRow(ledger, idText);
  if (!found) return v["if-plan"] ? snap.retryPreview("issuemd close: --if-plan no longer matches the ledger\n", "plan-changed") : missingIssue("close", idText);
  // Same row, same diagnosis for every per-id verb: check the row shape
  // before "already closed", or a multi-id closed row reads as a state error.
  const refused = perIdRefusal("close", idText, found);
  if (refused) return refused;
  // One date for every frame this run writes (note, criteria items record,
  // archive frame): the v2 token's preview date when applying one.
  const dates = snap.dates();
  const closeDate = dates.given ?? dates.today;
  // Round 40 §3/§12 R11 (dogfood #265): on an open issue --note closes it.
  // Reaching for it to record a review closed the issue as 已修 by default,
  // so the closed status must be named; print both commands that work.
  // Both are fresh commands (the replay drops --if-plan), so the date is today.
  // A usage refusal, not a stale plan: kept at exit 2 under --if-plan too.
  if (found.table !== "closed" && note && v.status == null) {
    return { done: err(
      `issuemd close: #${idText} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
        `  to close it:            ${replayCommand(snap.context.argv, new Set(["--if-plan"]), `--status ${ledger.statuses.defaults.fixed}`)}\n` +
        reviewOnlyHint(file, idText, v.note),
      2,
    ) };
  }
  if (found.table === "closed") return planClosedIssue(snap, input, found, closeDate);
  if (v["replace-archived-criteria"]) {
    return err(`issuemd close: --replace-archived-criteria applies to an already closed id; #${idText} is open\n`, 2);
  }
  const planned = planOpenClose({
    ...closeServices(snap),
    file, v, idText, found, ledger, loaded, baselineWarnings: snap.source.warnings, note, cellCriteria, closeDate, supersedes, withPlan: true,
  });
  if ("code" in planned) return planned;
  const { frame, backup, escapedNote, keepBody, overLimit: overLimitOf, plan, requiresFullToken } = planned;
  // #385: the closed issue's attachments collapse into one record pointer.
  const recorded = recordClosed(snap, planned.lines, idText, closeDate);
  const { lines, frames: recordFrames, options } = recorded.frames.length > 0
    ? { ...recorded, options: { ...planned.options, judged: { source: loaded.lines, candidate: planned.lines } } }
    : { lines: planned.lines, frames: [], options: planned.options };
  const destructiveGate = requiresFullToken ? { requiresFullToken } : {};
  // planOpenClose already compared a given token where it made it; the
  // executor's compare of the same token then always passes.
  const token = plan ? { token: { value: plan, stale: closeStaleWording(true) } } : {};
  if ((backup && frame) || recordFrames.length > 0) {
    return {
      change: { candidate: lines },
      frames: [...(frame ? [frame] : []), ...recordFrames],
      gate: { ...options, ...(backup ? { archiveRefusal: backup.refusal } : {}), archiveSummary: !v["archive-patch"] },
      ...token,
      ...destructiveGate,
      finish(backedUp, { archive: written, preview }) {
        if (backedUp.code === 0 && preview && backedUp.meta) {
          const planned = preview.frames[0]!;
          return {
            ...backedUp,
            meta: { ...backedUp.meta, extra: { ...backedUp.meta.extra, archive: {
              file: preview.name, ...archiveOf(planned), created: preview.created,
            } } },
          };
        }
        if (backedUp.code !== 0 || !written) return backedUp;
        const described = written.frames[0]!;
        return {
          ...backedUp,
          stderr: backedUp.stderr + createdNote(written) + escapedNote,
          meta: {
            ...backedUp.meta!,
            extra: {
              ...backedUp.meta?.extra,
              archive: { file: written.name, ...archiveOf(described), created: written.created, durable: written.durable },
            },
          },
        };
      },
    };
  }
  return {
    change: { candidate: lines },
    gate: options,
    ...token,
    ...destructiveGate,
    finish(result) {
      if (keepBody && result.code === 0) {
        const overLimit = overLimitOf();
        const hint = overLimit ? `W201: #${idText} ${overLimit.message}\n` : "";
        return {
          ...keptBodyReceipt(result),
          code: 0, stdout: result.stdout,
          stderr: result.stderr + keptBodyNotice(idText, snap.dryRun, sectionName(snap.source.ledger, "appendix")) + escapedNote + hint,
        };
      }
      return result.code === 0 && escapedNote ? { ...result, stderr: result.stderr + escapedNote } : result;
    },
  };
}

/** A closed id: a review note, or a criteria/status correction of its row. */
function planClosedIssue(snap: WriteSnapshot, input: CloseInput, found: FoundRow, closeDate: string): WritePlan | CliResult | { done: CliResult } {
  const { idText, note } = input;
  // #385: a recorded row plans on its legacy form and collapses again; a legacy row stays legacy (migration converts it).
  const recorded = found.row.record ? [idText] : [];
  return planOnLegacyForm(snap, input.verb ?? "issuemd close", recorded, recorded, (legacy) => {
    const row = findRow(legacy.source.ledger, idText);
    if (!row) return missingIssue(input.verb === "issuemd criteria" ? "criteria" : "close", idText);
    return note ? planClosedNote(legacy, { ...input, note }, row, closeDate) : planClosedRow(legacy, input, row);
  });
}

/**
 * `criteria ID` on a closed issue (2026-12-18): the same correction as
 * `close ID --criteria TEXT`, so the criteria verb works whatever the
 * issue's state. `cell` is the one-line table text.
 */
export function planClosedCriteria(snap: WriteSnapshot, idText: string, items: string[], replaceArchived: boolean): WritePlan | CliResult | { done: CliResult } {
  const found = findRow(snap.source.ledger, idText);
  if (!found) return missingIssue("criteria", idText);
  const dates = snap.dates();
  return planClosedIssue(snap, { idText, v: (replaceArchived ? { "replace-archived-criteria": true } : {}) as Values, note: undefined, cellCriteria: items.join("；"), criteriaFileLines: undefined, supersedes: undefined, cellItems: items, verb: "issuemd criteria" },
    found, dates.given ?? dates.today);
}

/**
 * #385: collapse closed `id`'s legacy attachments in `lines` into a record
 * when this platform writes archive files; otherwise (or when the id cannot
 * take a record) the legacy form stays, as before.
 */
export function recordClosed(snap: WriteSnapshot, lines: string[], id: string, date: string): { lines: string[]; frames: FrameInput[] } {
  if (!snap.archive().writesSupported() || legacyCloseForTest()) return { lines, frames: [] };
  const collapsed = collapseRecord(lines, id, date, "issuemd close", () => snap.archive().archiveForCheck());
  if ("skip" in collapsed || collapsed.members.length === 0) return { lines, frames: [] };
  return { lines: collapsed.lines, frames: collapsed.frames };
}

/**
 * A review note on an already closed issue: the record is an appendix frame
 * independent of the row and criteria, so no reopen (and its body-restoring
 * delete-on-reclose hazard, dogfood #183) is needed. Only --note/--note-file
 * apply; every other write flag would mean "change the row" and is refused.
 */
function planClosedNote(snap: WriteSnapshot, input: CloseInput & { note: CloseNoteText }, found: FoundRow, closeDate: string): WritePlan | CliResult {
  const { dryRun } = snap;
  const { loaded, ledger } = snap.source;
  const { idText, v, note, supersedes } = input;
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
  const own = snap.archive().noteHistory(ledger, inventory, idText);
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
  if (v["if-plan"] == null && latest && latest.lines.join("\n") === note.lines.join("\n") &&
      (supersedes == null || latest.supersedes === supersedes)) {
    const already = `note: already recorded as ${latest.key}\n`;
    return {
      change: { unchanged: { preview: dryRun, diff: false, notesBeforeSnapshot: already, snapshotNote: false, report: already, extra: { duplicate: true, noteKey: latest.key } } },
      gate: {},
    };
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
  const vocabulary = ledgerVocabulary(loaded.lines);
  const frame = serializeCloseNote(idText, date, sequence, note.lines, supersedes, vocabulary);
  const before = parseLedger(joinDocument(loaded.lines, loaded.doc));
  const index = discoverArchives(before);
  // An earlier note, a kept body or an issue body may quote a literal
  // `## 附录` inside its own closed fence; that is payload, not a second
  // heading (review finding 4, round 41 E1).
  const appendixProblem = hiddenAppendixGuard(before) ?? duplicateAppendixRefusal("close", index.appendices, 3);
  if (appendixProblem) return appendixProblem;
  const appendix = index.appendices[0];
  if (appendix && endsInFence(loaded.lines.slice(0, appendix.line_end), true)) return err(`issuemd close: ${sectionName(before, "appendix")} ends inside an unclosed fence\n`, 3);
  let lines = loaded.lines;
  if (appendix) {
    lines = insertNoteFrames(lines, before, appendix.line_start, idText, frame);
  } else {
    if (endsInFence(lines, true)) return err("issuemd close: ledger ends inside an unclosed fence\n", 3);
    lines = [...lines, "", sectionHeading(vocabulary, "appendix"), "", ...frame, "", APPENDIX_AUTO];
  }
  // A closed-row note has its own plan (dogfood #221), bound to this
  // snapshot and candidate. A token from the earlier open-row close was
  // computed on another snapshot, so a retry of it still exits 4 and never
  // turns into a second note; neither does reapplying this token after it
  // landed, because the snapshot moved.
  const candidateText = joinDocument(lines, loaded.doc);
  const plan = planTokenFor({ snapshot: loaded.snapshot, ledger: snap.identityKey(), id: idText, mode: "closed-note", digest: note.digest, date, key, ...(supersedes != null ? { supersedes } : {}),
    noteSource: v.note != null ? "note" : "note-file", candidate: createHash("sha256").update(candidateText, "utf8").digest("hex") }, date, v["if-plan"] != null ? parsePlanToken(v["if-plan"]) : undefined);
  return {
    change: { candidate: lines },
    gate: {
      report: `note: ${key}\nnote-sha256: ${note.digest}\n${dryRun ? `plan: ${plan}\n` : ""}`,
      appendedNote: { key, lines: frame },
      receipt: `#${idText} note ${key}`,
      apply: { kind: "if-plan", token: plan },
    },
    token: { value: plan, stale: `issuemd close: --if-plan no longer matches the candidate for the note on closed #${idText} ${planBound()}\n` },
  };
}

/** A closed row without a note: the resumed close (no changes), or a criteria cell update. */
function planClosedRow(snap: WriteSnapshot, input: CloseInput, found: FoundRow): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const { idText, v, cellCriteria } = input;
  const verb = input.verb ?? "issuemd close";
  // A retried close must be a no-op when it asks for the state the row is
  // already in (dogfood #156). Check that before the "only --criteria"
  // guard, or the retry path depended on whether --status was passed.
  const requested = cellCriteria == null ? undefined : unescapeCell(cellCriteria);
  // Re-running the exact close that already landed is how an interrupted
  // close resumes (spec §4 B2/S9), and the default close carries
  // --criteria-from-body: the body is gone now, so the row's own cell is
  // the answer. --no-criteria is the same state only when the cell is empty.
  // Retry only with a recoverable backup when the command needs the former
  // body's criteria. An automatic inline backup is the same data as an
  // external frame, not a reason to ask the caller to reopen and close again.
  const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
  let resumable = own.length > 0;
  if (!resumable && !v["keep-body"] && !v["drop-body"] && (v["criteria-from-body"] || v["no-criteria"])) {
    const inventory = discoverArchives(ledger);
    const kept = inventory.archives.filter(({ id }) => id === idText);
    if (kept.length === 1) {
      const version = locateArchivePayload(ledger, kept[0]!.section, inventory.masks).range?.version;
      resumable = version === "v3";
    }
  }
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
      return err(`${verb}: #${idText} has ${own.length} archive pointers (${own.map(({ line }) => `L${line}`).join(", ")}); keep one by hand (W278)\n`, 3);
    }
    if (own.length === 1) {
      const frame = snap.archive().readArchivedFrame("body", idText, own[0]!.sha16);
      if ("problem" in frame) {
        return err(`${verb}: #${idText} is closed, but its backed-up body cannot be found: ${frame.problem} (W278); restore the archive file (for example from git)\n`, 3);
      }
    }
    // Keep the lossy-input notice on the retry too: a caller that only sees
    // this output must still learn the pipe was escaped (review #9).
    const note = requested == null ? "" : criteriaPipeNote(requested, cellCriteria!);
    return {
      change: { candidate: loaded.lines },
      gate: {},
      ...(note === "" ? {} : { finish: (result: CliResult) => ({ ...result, stderr: note + result.stderr }) }),
    };
  }
  if (cellCriteria == null) return err(`${verb}: #${idText} is already closed\n`, 2);
  if (v.status != null || v["keep-body"] || v["criteria-from-body"] || v["no-criteria"]) {
    return err(`${verb}: on an already closed issue, only --criteria may update the recorded criteria\n`, 2);
  }
  const criteria = requested!;
  if (unescapeCell(escapeCell(criteria)) !== criteria) {
    return err(`${verb}: the criteria contain '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it\n`, 2);
  }
  if (criteria === found.row.criteria) return { change: { candidate: loaded.lines }, gate: {} };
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
  // #385: a closed record keeps the cell whole and files only its items
  // record as a criteria frame. Its pointer is then a stale items record,
  // not moved text: the correction drops it like the inline record above.
  // Proven by the frame (its cell is the row's): a hand-edited moved cell still needs the flag.
  const itemsOnly = pointer != null && !hasMovedSuffix(found.row.criteria ?? "") &&
    frameKeepsCell(snap, idText, pointer.sha16, found.row.criteria ?? "");
  const moved = pointer != null && !itemsOnly;
  if (moved && !v["replace-archived-criteria"]) {
    const quoted = LEDGER;
    return err(
      `${verb}: #${idText}'s criteria are in the archive file (pointer L${pointer.line}, frame ${pointer.sha16}); ` +
        "rewriting the cell would drop the pointer and leave the frame an orphan. Nothing written. " +
        `Read the archived text with 'issuemd show ${quoted} ${idText} --archived'; 'issuemd reopen ${quoted} ${idText}' puts it back into the body. ` +
        "To replace the cell anyway, add --replace-archived-criteria (the frame stays; check reports it as W279)\n",
      2,
    );
  }
  if (pointer) lines = reclaimEmptyAutoAppendix(removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, "criteria"));
  const decoded = criteria.trim();
  // Replacement of a moved cell can re-claim its existing frame later. A
  // legacy frame lacks a record and cannot claim a source that now has one.
  const explicitOverride = decoded !== "" && found.row.status === ledger.statuses.defaults.fixed &&
    (discoverArchives(ledger).archives.some(({ id }) => id === idText) || archivedPointers(ledger).some((p) => p.kind === "body" && p.id === idText));
  const inferred = (!moved || explicitOverride) && found.row.status !== ledger.statuses.defaults.merged ? criteriaItemsFromCell(decoded).items : [];
  const listed = input.cellItems && input.cellItems.length > 1 && input.cellItems.join("；") === decoded ? input.cellItems : undefined;
  let items: string[] | undefined;
  if (listed || inferred.length > 1 || explicitOverride) {
    const exact = !listed && inferred.length > 1 ? closedCriteriaEvidence(snap, found, decoded, "issuemd close") : undefined;
    if (exact && "code" in exact) return exact;
    items = listed ?? exact ?? (inferred.length > 1 ? inferred : [decoded]);
    const problem = criteriaItemsRecordProblem(items);
    if (problem) return err(`${verb}: #${idText} cannot record its criteria items: ${problem}; nothing written\n`, 3);
    const frame = serializeCriteriaItemsRecord(idText, snap.dates().today, decoded, items, explicitOverride, ledgerVocabulary(ledger.lines));
    const withFrame = insertCloseFrames(ledger, lines, loaded.doc.finalNewline, idText, frame);
    if ("code" in withFrame) return withFrame;
    lines = withFrame;
  }
  const confirmedItems = items;
  return {
    change: { candidate: lines },
    gate: {
      report: `${snap.dryRun ? "would update" : "updated"} #${idText} criteria: ${shortenNote(found.row.criteria ?? "")} → ${shortenNote(criteria)}\n` + criteriaPipeNote(criteria, cellCriteria) +
        (confirmedItems ? `${snap.dryRun ? "would record" : "recorded"} ${confirmedItems.length} criteria items for #${idText}\n`
          : record || itemsOnly ? `${snap.dryRun ? "would remove" : "removed"} the stale criteria items record${record ? ` at L${record.start}` : ""}; item boundaries ${snap.dryRun ? "would be" : "are now"} unknown\n` : "") +
        (moved ? `note: #${idText} criteria were archived; the new cell ${snap.dryRun ? "would replace" : "replaces"} the short summary, the archived frame ${pointer.sha16} ${snap.dryRun ? "would stay as" : "stays and is now"} an orphan (W279)\n` : ""),
      receipt: `#${idText} criteria`,
      ...(confirmedItems ? { validateCandidate: (candidate: typeof ledger) =>
        criteriaRecordLanded(candidate, idText, decoded, confirmedItems, ledger) ? undefined
          : err(`${verb}: #${idText}'s criteria correction did not preserve the records; nothing written\n`, 3) } : {}),
    },
    // #308: the new cell came from the command line, so a bare snapshot (which
    // binds only the ledger's bytes) cannot prove it was the reviewed text.
    requiresFullToken:
      `${verb}: #${idText}: this close replaces the recorded criteria cell; ` +
      "apply the S-I token the preview printed (a bare snapshot compares only the ledger's bytes), or re-run --dry-run and review\n",
  };
}

/** Whether the criteria frame `sha16` of `id` holds exactly `cell` (a record's items-only member, #385). */
function frameKeepsCell(snap: WriteSnapshot, id: string, sha16: string, cell: string): boolean {
  const read = snap.archive().archiveForCheck();
  if (!read?.parsed || read.problem) return false;
  const found = findFrame(read.parsed, "criteria", id, sha16);
  return "frame" in found && criteriaFramePayload(found.frame.payload, id).cell === cell;
}

export type CloseBatchInput = {
  ids: string[];
  /** The command's flags, read only. */
  v: Values;
  noteFor: (id: string) => CloseNoteText | undefined;
  /** Neither `--dry-run` nor `--if-unchanged`: a batch is never applied blind. */
  ungated: boolean;
};

export const planCloseBatch: Planner<CloseBatchInput> = (snap, { ids, v, noteFor, ungated }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const status = resolveCloseStatus(ledger.statuses, v.status);
  if (typeof status !== "string") return status;
  const { today, given } = snap.dates();
  // §3/§12 R11: --note on open issues closes them, so the status is named;
  // the refusal names the first open id and replays the whole batch. It comes
  // before the gate check (fix wave) so one retry fixes both: with no gate the
  // replay also adds --dry-run.
  if (v.status == null) {
    const first = ids.find((id) => noteFor(id) != null && findRow(ledger, id)?.table === "open");
    if (first != null) {
      const noteFlag = v["notes-manifest"] != null ? "--notes-manifest" : v["notes-dir"] != null ? "--notes-dir" : "--note";
      return err(
        `issuemd close: #${first} is open; ${noteFlag} on an open issue closes it, so name the closed status explicitly.\n` +
          `  to close it:            ${replayCommand(snap.context.argv, new Set(["--if-plan"]), ungated ? `--status ${ledger.statuses.defaults.fixed} --dry-run` : `--status ${ledger.statuses.defaults.fixed}`)}\n` +
          reviewOnlyHint(file, first, v.note),
        2,
      );
    }
  }
  // A batch is never applied blind: the preview shows every id's diff.
  if (ungated) {
    return err(`issuemd close: closing several ids needs a reviewed preview; run it with --dry-run, then apply with the --if-unchanged it prints\n`, 2);
  }
  const closeDate = given ?? today;

  const { steps, refused, current, finalParse } = planCloseBatchSteps({
    opened: snap.source, ids, file, v, noteFor, closeDate, batchStatus: status, services: closeServices(snap),
    find: (ledger, id) => perIdRow("close", ledger, id),
    gate: (source, lines, options) => gateCandidate(file, source.loaded, source.errors, lines, {
      ...options, baselineWarnings: { parsed: source.ledger, warnings: source.warnings },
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
  // #385: every closed id collapses into its record, in batch order.
  const legacy = current.loaded.lines;
  let recordedLines = legacy;
  for (const id of ids) {
    const recorded = recordClosed(snap, recordedLines, id, closeDate);
    recordedLines = recorded.lines;
    frames.push(...recorded.frames);
  }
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
    ...(frames.length || notes.length || items.length ? { datedClose: { date: closeDate } } : {}),
    observeCheck(report) { overLimit = report.warnings.filter(({ code, id }) => code === "W201" && id != null && kept.some((step) => step.idText === id)); },
    // §12 R4: the E102 of every id in the batch may go, and so may each id's
    // own misplaced row (E112 with an id, first-run spec 2 §4); kept archives
    // are checked again on the final candidate.
    allowLost: (diagnostic) => (diagnostic.code === "E102" || diagnostic.code === "E112") && diagnostic.id != null && planned.has(diagnostic.id),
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
    ...(recordedLines !== legacy ? { judged: { source: loaded.lines, candidate: legacy } } : {}),
    preserveTrailingBlanks: true,
    receipt: `${ids.map((id) => `#${id}`).join(", ")} closed as ${status}`,
    previewReceipt: `${ids.map((id) => `#${id}`).join(", ")} close as ${status}`,
    extra: { closed: ids, ...(keys.length > 0 ? { notes: keys } : {}) },
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  const keptNotes = (): string => kept.map(({ idText }) =>
    keptBodyNotice(idText, snap.dryRun, sectionName(snap.source.ledger, "appendix"))).join("") +
    overLimit.map(({ id, message }) => `W201: #${id} ${message}\n`).join("");
  const withIds = (result: CliResult): CliResult => ({ ...result, meta: { ...(result.meta ?? meta), ids } });
  // #308: any step that deletes a body or rewrites a criteria cell makes the
  // whole batch one a bare snapshot cannot vouch for; ONE message, once.
  const destructive = steps.find(({ plan }) => plan.requiresFullToken)?.plan.requiresFullToken;
  const guard = destructive ? { requiresFullToken: destructive } : {};
  const change = { candidate: recordedLines };
  // §12 R7: no backup frame, no archive file: a plain commit.
  if (frames.length === 0) {
    return {
      change, gate: options, ...guard,
      finish: (result) => withIds(result.code === 0 && kept.length > 0 ? { ...keptBodyReceipt(result), stderr: result.stderr + keptNotes() } : result),
    };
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
      `Choose: --keep-body (archive the bodies in ${sectionName(snap.source.ledger, "appendix")}; reopen restores them) or --drop-body (delete them; git history keeps them)\n`,
  };
  const shape = (name: string, created: boolean, list: PublishedFrame[]) => ({
    file: name, created, frames: list.map(({ key, sha256, lines, bytes, appended }) => ({ key, sha256, lines, bytes, appended })),
  });
  return {
    change, frames, ...guard,
    gate: { ...options, archiveRefusal, archiveSummary: !v["archive-patch"] },
    finish(result, { archive: written, preview }) {
      if (result.code !== 0 || !result.meta) return withIds(result);
      const receipt = kept.length > 0 ? keptBodyReceipt(result) : result;
      const publication = preview ?? written;
      if (!publication) return withIds(receipt);
      return withIds({
        ...receipt,
        stderr: result.stderr + (written ? createdNote(written) + keptNotes() : ""),
        meta: { ...receipt.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(publication.name, publication.created, publication.frames) } },
      });
    },
  };
};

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
      assertArchiveFrame(move.frame);
    } catch (error) {
      return `#${move.frame.key} cannot become an archive frame: ${(error as Error).message}`;
    }
  }
  return undefined;
}

/** `summary`: null is auto; false is `--summary none` (only the moved suffix, in the ledger's language). */
type CriteriaToArchiveInput = { idText: string; summary: string | null | false };

export const planCloseCriteriaToArchive: Planner<CriteriaToArchiveInput> = (snap, { idText, summary }) => {
  const verb = "issuemd close --criteria-to-archive";
  const { ledger } = snap.source;
  const planned = planCriteriaMove(ledger, idText, summary, snap.dates().today, snap.archive().onceArchive());
  if ("error" in planned) return err(`${verb}: ${planned.error}; nothing written\n`, planned.code);
  if ("unchanged" in planned) {
    const note = `note: #${idText}'s criteria are already in the archive file\n`;
    return { change: { unchanged: { preview: snap.dryRun, diff: false, notesBeforeSnapshot: note, snapshotNote: true } }, gate: {} };
  }
  return criteriaMovesPlan(snap, [planned], planned.candidate, verb);
};

type CriteriaManifestInput = { manifest: string };

/**
 * The plan token (round 37 §6.3): the ledger's snapshot and identity, the
 * manifest's path, parent and bytes, its items and the candidate, dated by
 * the given v2 token or today; a given v1 token is compared as v1.
 */
export function criteriaManifestTokenOf(snap: WriteSnapshot, manifest: string, given: string | undefined, candidate: readonly string[]): string {
  const { manifest: captured, items } = snap.input(manifest, { criteriaManifest: true });
  const { loaded } = snap.source;
  const { today, given: givenDate } = snap.dates();
  return planTokenFor({
    version: 1,
    mode: "criteria-manifest",
    snapshot: loaded.snapshot,
    ledger: snap.identityKey(),
    manifest: { path: captured.path, parent: captured.parentIdentity, hash: manifestHash(captured.bytes) },
    items,
    candidate: createHash("sha256").update(joinDocument(terminate([...candidate], loaded.doc, loaded.lines), loaded.doc), "utf8").digest("hex"),
  }, givenDate ?? today, given != null ? parsePlanToken(given) : undefined);
}

export const planCloseCriteriaManifest: Planner<CriteriaManifestInput> = (snap, { manifest }) => {
  const verb = "issuemd close --criteria-manifest";
  const { manifest: first, items } = snap.input(manifest, { criteriaManifest: true });
  const { loaded, ledger } = snap.source;
  const dates = snap.dates();
  const batch = planCriteriaBatch(ledger, loaded.doc, items, dates.given ?? dates.today, snap.archive().onceArchive());
  const { moves, refusals, unchanged } = batch;
  if (refusals.length > 0) {
    const code = refusals.some((refusal) => refusal.code === 2) ? 2 : 3;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const already = criteriaAlreadyNote(unchanged);
  if (moves.length === 0) {
    return { change: { unchanged: { preview: snap.dryRun, diff: true, notesBeforeSnapshot: already, snapshotNote: true } }, gate: {} };
  }
  // Under the lock the ledger bytes are re-proven by the frame branch; the
  // manifest is captured again here, so an edit after the preview is exit 4.
  const recheck = () => {
    try {
      const again = snap.recapture().manifest();
      return manifestHash(again.bytes) === manifestHash(first.bytes) && again.path === first.path && again.parentIdentity === first.parentIdentity
        ? undefined
        : { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
    } catch (error) {
      return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
    }
  };
  return criteriaMovesPlan(snap, moves, batch.candidate!, verb, { already, recheck });
};

/** The frames, report and `extra` of one or more criteria moves (the old `commitCriteriaMoves`). */
function criteriaMovesPlan(
  snap: WriteSnapshot,
  moves: PlannedCriteriaMove[],
  candidate: string[],
  verb: string,
  batch?: { already: string; recheck: () => StalePlan | undefined },
): WritePlan | CliResult {
  const { loaded } = snap.source;
  const unserialisable = unserialisableCriteria(moves);
  const refusal = unserialisable ? err(`${verb}: ${unserialisable}; nothing written\n`, 3) : undefined;
  // A batch refuses this after its plan-token compare, as before round 73.
  // The trigger is currently unreachable (no probe found a planned move whose frame fails to serialize).
  if (refusal && !batch) return refusal;
  const lines = criteriaMoveLines(moves, loaded.path);
  // A batch's `plan:` line follows on a preview (the executor's, `gatesApply`).
  const report = `${lines.join("\n")}\n${batch?.already ?? ""}`;
  const ids = moves.map((move) => `#${move.frame.key}`).join(", ");
  return {
    change: { candidate },
    frames: moves.map((move) => move.frame),
    ...(refusal ? { afterToken: () => refusal } : {}),
    gate: {
      report,
      receipt: `${ids}: criteria moved to ${archiveNameOf(loaded.path) ?? "the archive file"}`,
      previewReceipt: `${ids}: move criteria to ${archiveNameOf(loaded.path) ?? "the archive file"}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      archiveSummary: true,
      ...(batch ? { beforePublish: () => batch.recheck() } : {}),
    },
    archiveReceipt: { get extra() { return { items: criteriaMoveItems(moves) }; } },
  };
}

export function closeNoteMoveLines(moves: readonly CloseNoteMove[], archiveName: string, dry: boolean, appendix: string): string[] {
  return moves.map(({ id, keys, kept }) => `#${id} close note${keys.length === 1 ? "" : "s"} ${keys.join(", ")} ${dry ? "would move" : "moved"} to ${archiveName} (kept in ${appendix}: ${kept.join(", ")})`);
}

type NotesToArchiveInput = { idText: string; keepLatest: number; json: boolean };

export const planCloseNotesToArchive: Planner<NotesToArchiveInput> = (snap, { idText, keepLatest, json }) => {
  const verb = "issuemd close --notes-to-archive";
  const { dryRun: dry } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("close", idText);
  const plan = planCloseNoteArchive(ledger, [found.id], keepLatest, snap.dates().today, verb);
  if ("error" in plan) return err(`${plan.error}; nothing written\n`, plan.code);
  const { candidate, frames, moves } = plan;
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  if (frames.length === 0) {
    // `extra` after `warnings`, as before.
    const none = noChanges({ preview: dry, diff: false, snapshotNote: true }, snap.context, loaded);
    return { done: { ...none, meta: { ...none.meta!, extra: { moved: [] } } } };
  }
  const early = closeNoteMoveProblem(loaded.lines, candidate, frames);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const reservations = snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this move would free ids the notes reserve (${freed}); nothing written\n`, 3);
  const report = closeNoteMoveLines(moves, archiveName, dry, sectionName(ledger, "appendix")).join("\n") + "\n";
  const ids = receiptIds(moves.map(({ id }) => `#${id}`), json);
  return {
    change: { candidate },
    frames,
    gate: {
      report: report + reservations.warning,
      receipt: `${ids}: ${frames.length} close note frame(s) moved to ${archiveName}`,
      previewReceipt: `${ids}: move ${frames.length} close note frame(s) to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      beforePublish: (lockedLines, finalLines) => {
        const problem = closeNoteMoveProblem(lockedLines, finalLines, frames);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      archiveSummary: true,
    },
    archiveReceipt: { extra: { moved: moves } },
  };
};

type SectionInput = {
  mode: "drop" | "to-archive" | "from-archive";
  title: string;
  /** `--occurrence`; `--drop` reports a bad value after the ledger opens (today's order). */
  occurrence: number | undefined | CliResult;
};

export const planSection: Planner<SectionInput> = (snap, { mode, title, occurrence }) => {
  if (typeof occurrence === "object") return occurrence;
  if (mode === "drop") return planDrop(snap, title, occurrence);
  return mode === "from-archive" ? planFromArchive(snap, title, occurrence) : planToArchive(snap, title, occurrence);
};

function planDrop(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const { file } = snap;
  const { ledger } = snap.source;
  const plan = planSectionDrop(ledger, title, occurrence, snap.archive().reservations().archive);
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
  return {
    change: { candidate: plan.lines },
    gate: { report, receipt: `dropped section "${wanted}" (${plan.removed.length} lines, ${bytes} bytes)`, previewReceipt: `drop section "${wanted}" (${plan.removed.length} lines, ${bytes} bytes)` },
    finish: (result) => result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: wanted, lines: plan.removed.length, bytes } } } } : result,
  };
}

/** A section-plan refusal, worded for the archive modes. */
function refusal(verb: string, plan: { error: string; code: number; candidates?: string[] }): CliResult {
  const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
  const message = plan.error.startsWith("issuemd ") ? plan.error : `${verb}: ${plan.error}`;
  return err(`${message}; nothing written${more}\n`, plan.code);
}

/** Nothing to move or restore: the archive modes' own no-op (no `meta.diff`, `meta.report` kept). */
const unchanged = (snap: WriteSnapshot, report = ""): WritePlan => ({
  change: { unchanged: { preview: snap.dryRun, diff: false, notesBeforeSnapshot: report, snapshotNote: true, report: report || undefined } },
  gate: {},
});

function planFromArchive(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const verb = "issuemd section --from-archive";
  const { ledger } = snap.source;
  const located = locateSection(ledger, title, occurrence, "restore");
  if ("error" in located) return refusal(verb, located);
  const pointers = sectionPointers(ledger, located);
  if (pointers.length === 0) return unchanged(snap);
  const archive = snap.archive().readOrProblem();
  if (!archive.parsed || archive.problem) {
    return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but ${archive.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planSectionRestore(ledger, title, occurrence, archive.parsed.frames, materializedFrameIdentities(archive.parsed));
  if ("error" in restored) return refusal(verb, restored);
  const own = new Set(pointers.map((pointer) => pointer.marker + 1));
  return {
    change: { candidate: restored.lines },
    gate: {
      report: `section "${located.title}": restore ${restored.restored} pointer block(s) from ${archive.name} (the frames stay there)\n`,
      receipt: `section "${located.title}" restored from ${archive.name}`,
      previewReceipt: `restore section "${located.title}" from ${archive.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      sectionTransfer: own,
      archivedMarkers: { allowDrop: (marker) => marker.kind === "section" && own.has(marker.line) },
    },
    finish: (result) => result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: located.title, restored: restored.restored } } } } : result,
  };
}

function planToArchive(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const verb = "issuemd section --to-archive";
  const { loaded, ledger } = snap.source;
  const snapshot = snap.archive().reuseSnapshot(ledger);
  const move = planSectionCandidate(ledger, loaded.lines, title, occurrence, snap.dates().today, snapshot);
  if ("error" in move) return refusal(verb, move);
  if (move.none !== undefined) return unchanged(snap, move.none);
  const { section, run, frames, candidate, restoredAt, report, item } = move;
  const conservation = (original: string[], final: string[]) => conservationProblem(original, final, restoredAt, "section");
  const early = conservation(loaded.lines, candidate);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  // Ids cited only in the moved text stay reserved by the new frame (spec §15.2).
  const reservations = snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: moving this section out would free ids it reserves by reference (${freed}); nothing written\n`, 3);

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  return {
    change: { candidate },
    frames,
    gate: {
      ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
      report: report + reservations.warning,
      receipt: `section "${section.title}": ${run.payload.length} lines moved to ${archiveName}`,
      previewReceipt: `section "${section.title}": move ${run.payload.length} lines to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd section: ${reason}; nothing written\n` }),
      beforePublish: (lockedLines, finalLines) => {
        const problem = conservation(lockedLines, finalLines);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      // Nothing is dropped: the section's earlier pointer blocks stay in place.
      archivedMarkers: { allowDrop: false },
      archiveSummary: true,
    },
    archiveReceipt: { extra: { section: item } },
  };
}

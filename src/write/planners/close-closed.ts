/**
 * `close FILE ID` on an already closed row (round 73 Task 10b, moved from
 * commands/close.ts): a review note (`planClosedNote`, with its own plan
 * token, dogfood #221), the resumed close that changes nothing, or a
 * criteria cell update (`planClosedRow`).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { err, type CliResult } from "../../cli-result.js";
import { shellQuote, shortenNote } from "../../cli-text.js";
import { inventoryCloseNotes, serializeCloseNote, type CloseNote } from "../../close-notes.js";
import { criteriaPipeNote, duplicateAppendixRefusal, hiddenAppendixGuard, insertNoteFrames, noteSequence, supersedesRefusal } from "../../close-workflow.js";
import { parsePlanToken, planTokenFor } from "../../body-manifest.js";
import { removeAppendixBlock } from "../../blank-lines.js";
import { inventoryCriteriaItemsRecords } from "../../criteria-items-record.js";
import { joinDocument } from "../../io.js";
import { APPENDIX_AUTO, archivedPointers, archiveInventory as discoverArchives, parseLedger, structuralView } from "../../ledger.js";
import { endsInFence, escapeCell, reclaimEmptyAutoAppendix, removeArchivedPointer, replaceCell, unescapeCell } from "../../ledger-edit.js";
import { spanText, type FoundRow } from "../../ledger-read.js";
import { planBound } from "../../commands/write-shared.js";
import type { WritePlan, WriteSnapshot } from "../types.js";
import type { CloseInput, CloseNoteText } from "./close-open.js";

/**
 * A review note on an already closed issue: the record is an appendix frame
 * independent of the row and criteria, so no reopen (and its body-restoring
 * delete-on-reclose hazard, dogfood #183) is needed. Only --note/--note-file
 * apply; every other write flag would mean "change the row" and is refused.
 */
export function planClosedNote(snap: WriteSnapshot, input: CloseInput & { note: CloseNoteText }, found: FoundRow, closeDate: string): WritePlan | CliResult {
  const { file, dryRun } = snap;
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
  const frame = serializeCloseNote(idText, date, sequence, note.lines, supersedes);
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
    token: { value: plan, stale: `issuemd close: --if-plan no longer matches the candidate for the note on closed #${idText} ${planBound(file)}\n` },
  };
}

/** A closed row without a note: the resumed close (no changes), or a criteria cell update. */
export function planClosedRow(snap: WriteSnapshot, input: CloseInput, found: FoundRow): WritePlan | CliResult {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const { idText, v, cellCriteria } = input;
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
      const frame = snap.archive().readArchivedFrame("body", idText, own[0]!.sha16);
      if ("problem" in frame) {
        return err(`issuemd close: #${idText} is closed, but its backed-up body cannot be found: ${frame.problem} (W278); restore the archive file (for example from git)\n`, 3);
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
  if (cellCriteria == null) return err(`issuemd close: #${idText} is already closed\n`, 2);
  if (v.status != null || v["keep-body"] || v["criteria-from-body"] || v["no-criteria"]) {
    return err("issuemd close: on an already closed issue, only --criteria may update the recorded criteria\n", 2);
  }
  const criteria = requested!;
  if (unescapeCell(escapeCell(criteria)) !== criteria) {
    return err("issuemd close: the criteria contain '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it\n", 2);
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
  return {
    change: { candidate: lines },
    gate: {
      report: `updated #${idText} criteria: ${shortenNote(found.row.criteria ?? "")} → ${shortenNote(criteria)}\n` + criteriaPipeNote(criteria, cellCriteria) +
        (record ? `removed the stale criteria items record at L${record.start}; item boundaries are now unknown\n` : "") +
        (pointer ? `note: #${idText} criteria were archived; the new cell replaces the short summary, the archived frame ${pointer.sha16} stays and is now an orphan (W279)\n` : ""),
      receipt: `#${idText} criteria`,
    },
  };
}

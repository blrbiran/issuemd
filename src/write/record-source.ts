/**
 * Planning on closed records (#385): a verb that needs a recorded id's
 * attachments plans on the legacy form (the record expanded into 附录
 * pointers), so its existing logic and proofs apply unchanged. The executor
 * still diffs, gates and CAS-checks against the file's own bytes: the plan
 * returns a whole candidate, and `judged` hands the gate the legacy pair.
 */
import { companionCode, companionRemedy } from "../absent-companion.js";
import type { FrameInput } from "../archive-file.js";
import { err, type CliResult } from "../cli-result.js";
import { LEDGER } from "../cli-text.js";
import { collapseRecord, staleCriteriaNote, expandRecords, mergeBlocker, mixedRecordAdvice, recordMembers, recordsWithLegacyAttachments, singleRecordRow } from "../closed-record.js";
import type { RecordMember } from "../frame-dependencies.js";
import { idText } from "../issue-id.js";
import { registerLedgerView, sectionName, parseLedger } from "../ledger.js";
import { materializeEdits, type EditSource } from "../edit-plan.js";
import type { WriteSnapshot } from "./snapshot.js";
import type { WritePlan } from "./types.js";
import { findRow } from "../ledger-read.js";
import { isExpunged } from "../cli-shared.js";
import { findMovedRow, movedRowOf, putRowsBack, rowsToName, setRetiredRows, withoutRetired } from "../archived-row.js";
import { idMarkerProblem } from "../archived-rows-marker.js";

export type ExpandedPlanning = { snap: WriteSnapshot; members: Map<string, RecordMember[]> };

/**
 * `snap` with `ids`' records expanded in its source; `undefined` when none of
 * them has a record. A record that cannot be read refuses the write: its
 * members (and the close-note keys in use) exist only in the archive.
 */
export function expandForPlanning(snap: WriteSnapshot, verb: string, ids: Iterable<string>): ExpandedPlanning | CliResult | undefined {
  const wanted = new Set(ids);
  const { ledger, loaded } = snap.source;
  const recorded = ledger.rows.closed.filter((row) => row.record && singleRecordRow(row) && wanted.has(idText(row.ids[0]!)));
  if (recorded.length === 0) return undefined;
  const read = snap.archive().archiveForCheck(false);
  const members = recordMembers(ledger, read, wanted);
  const unread = recorded.find((row) => !members.has(row.record!.id));
  if (unread) {
    const why = read?.problem ?? (read?.parsed ? "its record frame is missing, ambiguous or damaged (see W278)" : "the archive file is unreadable");
    return err(`${verb}: #${unread.record!.id}'s closed record cannot be read: ${why}; nothing written. ${recovery(read)}\n`, 3);
  }
  // Checked after the read: the merge itself needs the record.
  const mixed = recordsWithLegacyAttachments(ledger).find((id) => wanted.has(id));
  if (mixed) {
    const blocker = mergeBlocker(loaded.lines, mixed, members.get(mixed)!, () => read);
    return err(`${verb}: #${mixed} has a closed record and also close notes or pointers in ${sectionName(snap.source.ledger, "appendix")} that an older issuemd (or a hand edit) added; ` +
      `${mixedRecordAdvice(mixed, blocker, LEDGER)}; nothing written\n`, 3);
  }
  return { snap: onLines(snap, expandRecords(loaded.lines, members)), members };
}

/** `snap` planning on `lines` instead of the file's own text. */
function onLines(snap: WriteSnapshot, lines: string[]): WriteSnapshot {
  const { loaded, ledger } = snap.source;
  const text = lines.join("\n") + (loaded.doc.finalNewline ? "\n" : "");
  const parsed = parseLedger(text);
  registerLedgerView(parsed, ledger);
  const source: EditSource = { ...snap.source, loaded: { ...loaded, lines, doc: { ...loaded.doc, text } }, ledger: parsed };
  return { ...snap, source };
}

/** Only `check` looks beside the ledger for a renamed or matching archive, so it alone says what to run. */
const recovery = (read: { missing?: true } | undefined) => read?.missing ? companionRemedy(read) : `'issuemd check ${LEDGER}' says how to recover it`;

const LINE_NOTE = "note: line numbers above count ";

/**
 * Run `inner` with #id's row back in the closed table and the id out of both
 * retirement markers, when its row is only in the archive file (round 31);
 * otherwise this is `inner(snap)`. The row frame stays as history.
 */
export function planOnMovedRow(
  snap: WriteSnapshot, verb: string, given: string, inner: (snap: WriteSnapshot) => WritePlan | CliResult | { done: CliResult },
): WritePlan | CliResult | { done: CliResult } {
  const { ledger, loaded } = snap.source;
  if (movedRowOf(ledger, given) === undefined && !(isExpunged(ledger, given) && !findRow(ledger, given))) return inner(snap);
  const badMarker = idMarkerProblem(ledger);
  if (badMarker) return err(`${verb}: E133 at L${badMarker.line}: ${badMarker.message}; repair it before bringing a row back; nothing written\n`, 3);
  let archive: ReturnType<ReturnType<WriteSnapshot["archive"]>["archiveForCheck"]>;
  const readArchive = () => archive ??= snap.archive().archiveForCheck(false);
  const moved = findMovedRow(ledger, given, readArchive);
  if (!moved) return inner(snap);
  if ("problem" in moved) return err(`${verb}: #${moved.id}'s row cannot be read back (${companionCode(readArchive())}): ${moved.problem}; nothing written. ${recovery(readArchive())}\n`, 3);
  const back = putRowsBack(ledger, new Map([[moved.id, moved.sha16]]), loaded.path, readArchive());
  const problem = back.unreadable.get(moved.id);
  if (problem !== undefined) {
    return err(`${verb}: #${moved.id}'s row cannot be read back (${companionCode(readArchive())}): ${problem}; nothing written. ${recovery(readArchive())}\n`, 3);
  }
  const only = new Set([moved.id]);
  const rows = rowsToName(ledger, readArchive());
  rows.delete(moved.id);
  const planning = onLines(snap, setRetiredRows(back.lines, withoutRetired(ledger, only), rows));
  const plan = inner(planning);
  if ("code" in plan && plan.code !== 0 && /\bL\d+/u.test(plan.stderr) && !plan.stderr.includes(LINE_NOTE)) {
    return { ...plan, stderr: `${plan.stderr}${LINE_NOTE}#${moved.id}'s row put back into the closed table\n` };
  }
  if ("done" in plan || "code" in plan) return plan;
  if (!("gate" in plan) || "none" in plan.gate || "unchanged" in plan.change) return err(`${verb}: internal error: a moved row cannot be planned for this write\n`, 3);
  const candidate = materializeEdits({ source: planning.source, ...plan.change });
  const judged = plan.gate.judged ?? { source: planning.source.loaded.lines, candidate };
  return { ...plan, change: { candidate }, gate: { ...plan.gate, judged } } as WritePlan;
}

/**
 * Run `inner` on the legacy form of `ids`' records and hand the executor a
 * plan against the file: the whole candidate, the inner frames plus a fresh
 * record for every id in `collapse` that is still closed (when this platform
 * writes archive files), and the legacy pair for the gate's history proofs.
 * Without records among `ids` this is `inner(snap)`, collapsing nothing
 * unless `collapse` names ids the inner plan closed.
 */
export function planOnLegacyForm(
  snap: WriteSnapshot, verb: string, ids: Iterable<string>, collapse: Iterable<string>,
  inner: (snap: WriteSnapshot) => WritePlan | CliResult | { done: CliResult },
): WritePlan | CliResult | { done: CliResult } {
  const expanded = expandForPlanning(snap, verb, ids);
  if (expanded && "code" in expanded) return expanded;
  const planning = expanded?.snap ?? snap;
  const plan = inner(planning);
  if ("code" in plan && expanded && plan.code !== 0 && /\bL\d+/u.test(plan.stderr)) {
    // The inner plan read the expanded view: say so where it cites lines.
    const ids = [...expanded.members.keys()].map((id) => `#${id}`).join(", ");
    return { ...plan, stderr: `${plan.stderr}${LINE_NOTE}${ids}'s closed record expanded into ${sectionName(expanded.snap.source.ledger, "appendix")} (as reopen would write it)\n` };
  }
  if ("done" in plan || "code" in plan) return plan;
  if (!("gate" in plan) || "none" in plan.gate) return expanded ? err(`${verb}: internal error: a closed record cannot be planned for this write\n`, 3) : plan;
  if ("unchanged" in plan.change) return plan;
  const legacy = materializeEdits({ source: planning.source, ...plan.change });
  // Nothing to say about the issue is nothing to write, whatever form an older build left its row in.
  if (expanded && !plan.frames?.length && legacy.join("\n") === planning.source.loaded.lines.join("\n")) return { ...plan, change: { candidate: snap.source.loaded.lines } } as WritePlan;
  let lines = legacy;
  const frames: FrameInput[] = [];
  const stale: string[] = [];
  if (snap.archive().writesSupported()) {
    const dates = snap.dates();
    for (const id of new Set(collapse)) {
      const collapsed = collapseRecord(lines, id, dates.given ?? dates.today, verb, () => snap.archive().archiveForCheck(),
        expanded?.members.get(id)?.find(({ whole }) => whole)?.whole);
      if ("skip" in collapsed || collapsed.members.length === 0) continue;
      lines = collapsed.lines;
      frames.push(...collapsed.frames);
      if (collapsed.staleCriteria) stale.push(`#${id}`);
    }
  }
  if (!expanded && frames.length === 0) return plan;
  const report = stale.length === 0 ? {} : { report: `${plan.gate.report ?? ""}${staleCriteriaNote(stale)}\n` };
  const gate = { ...plan.gate, ...report, judged: { source: planning.source.loaded.lines, candidate: legacy } };
  return { ...plan, change: { candidate: lines }, gate, ...(plan.frames || frames.length > 0 ? { frames: [...(plan.frames ?? []), ...frames] } : {}) } as WritePlan;
}

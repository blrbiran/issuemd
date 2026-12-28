/**
 * Closed rows into their finished form: whatever each id still has in 附录 (a
 * kept body, close notes, pointers, a criteria items record) becomes archive
 * frames and one record, through the same `collapseRecord` a close uses.
 * `compact --closed-records` runs it over every closed row and names what it
 * skips; `expunge` runs it over the rows it is about to move.
 *
 * `settleOne` is the rule, one id on the whole ledger. A run of rows is first
 * tried as one edit (collapse-batch.ts); when that cannot be proved equal it
 * is halved, down to `settleOne`. So n ordinary rows cost a few parses of the
 * ledger, not n, and every reason comes from the one-id code.
 */
import { absentWithCode, companionCode } from "../absent-companion.js";
import type { EditSource } from "../edit-plan.js";
import { collapseRecord, holdsLongCriteria, legacyRecordAttachmentIds, mergeRecord, recordFrames, resolveRecordFrames, shortenRow, singleRecordRow, type Renumbered } from "../closed-record.js";
import type { FrameLookup, RecordMember } from "../frame-dependencies.js";
import { idText, rowHolding } from "../issue-id.js";
import { archiveInventory, lostRecordLines, parseLedger, requireWritableAppendix, type LedgerRow } from "../ledger.js";
import { closeNoteProblemText, inventoryCloseNotes } from "../close-notes.js";
import { damagedRegionChange } from "../close-note-protection.js";
import { frameIdentityKey, materializedFrameIdentities, payloadSha, type ArchiveRead, type Frame, type FrameInput } from "../archive-file.js";
import { testStage } from "../io.js";
import { moveKeptBody } from "../kept-body-move.js";
import { appendixBlocks, collapseAlone, collapseTogether, parseLines, type Alone } from "./collapse-batch.js";
import { archiveReservationFactsOf, type ArchiveReservationFacts } from "../ledger-search.js";

export type SkippedRow = { id: string; reason: string };

/** `rows` are closed single-id rows of `source`, in table order. `batch: false` keeps to the one-id code; tests compare the two. */
export function collapseClosedRows({ loaded, ledger }: EditSource, rows: readonly LedgerRow[], archive: ArchiveRead, date: string, verb: string, batch = true) {
  const parsed = archive.problem ? undefined : archive.parsed;
  const identities = parsed && materializedFrameIdentities(parsed);
  const payloads = parsed && new Map(parsed.frames.map((frame) => [frameIdentityKey(frame), frame]));
  const find: FrameLookup<Frame> = (kind, key, sha) => {
    const matches = identities?.prefix(kind, key, sha) ?? [];
    const count = matches.reduce((total, match) => total + (match.count ?? 1), 0);
    if (count > 1) return { ambiguous: count } as const;
    const frame = matches[0] && payloads?.get(frameIdentityKey(matches[0].meta));
    return frame ? { frame } : { missing: true };
  };
  let lines = [...loaded.lines];
  const frames: FrameInput[] = [];
  const migrated: string[] = [];
  const skipped: SkippedRow[] = [];
  const leftBodies: SkippedRow[] = [];
  const renumbered: Renumbered[] = [];
  const staleCriteriaRecords: string[] = [];
  const notes = inventoryCloseNotes(ledger);
  const attachments = legacyRecordAttachmentIds(ledger, notes);
  const inventory = archiveInventory(ledger);
  const kept = new Set([...inventory.archives, ...inventory.hiddenArchives].map(({ id }) => id));
  /** The frames the shortened rows brought: in every later step they reserve what they cite. */
  let early = 0;
  let facts: ArchiveReservationFacts | undefined;
  const reserved = () => facts ??= archiveReservationFactsOf([...parsed?.frames ?? [], ...frames.slice(0, early)], ({ payload }) => payload, ledger.statuses.classOf);
  const lostOwners = new Set(lostRecordLines(ledger).map(({ key }) => key.split(".", 1)[0]!));
  const unownedDamage = notes.problems.findIndex(({ id }) => id === undefined);
  const firstDamage = new Map<string, number>();
  for (const [index, { id }] of notes.problems.entries()) if (id !== undefined && !firstDamage.has(id)) firstDamage.set(id, index);
  const seen = new Set<string>(), duplicate = new Set<string>();
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    if (seen.has(id)) duplicate.add(id);
    else seen.add(id);
  }
  // A record replaces 附录 pointers: the first id that would touch them asks
  // the appendix gate, so an ambiguous appendix is its sentence, exit 3, and
  // not a per-id skip (round 14 §2.2).
  let gated = false;

  // Damaged close-note history is read-only (round 16 §2.3): an id whose
  // collapse would change it is skipped here, so the others still go; the
  // write gate judges the whole write the same way. Every id kept before it
  // kept the region, so the reason names the problem at its line in the file.
  const bounding = notes.problems[0];
  const view = (text: readonly string[]) => parseLedger(text.join("\n") + (loaded.doc.finalNewline ? "\n" : ""));
  let current = bounding && ledger;
  /**
   * Publication reuses byte-identical frames, including ones already
   * duplicated: count the physical identities the resulting pointer would see,
   * not just the fact that a frame with that key is proposed.
   */
  const memberCountProblem = (id: string, members: readonly RecordMember[], fresh: readonly FrameInput[]) => {
    const pending = new Map(fresh.map(({ kind, key, payload }) => [`${kind}:${key}`, payloadSha(payload)]));
    for (const member of [...members, { kind: "record", key: id, sha16: pending.get(`record:${id}`)!.slice(0, 16) }]) {
      const { kind, key, sha16 } = member;
      const existing = identities?.prefix(kind, key, sha16) ?? [];
      const added = pending.get(`${kind}:${key}`);
      const count = existing.reduce((total, match) => total + (match.count ?? 1), 0) +
        Number(added?.startsWith(sha16) && !existing.some(({ meta }) => meta.sha256 === added) || false);
      if (count !== 1) return archive.missing && archive.name
        ? `${kind} frame ${key} sha256 ${sha16} cannot be checked: ${absentWithCode(archive.name)}`
        : `${memberProblem({ member, count })} (W278)`;
    }
    return undefined;
  };
  /** The rows whose finished form depends on nothing but their own blocks. */
  const rowsAlone = (candidates: readonly LedgerRow[]) => {
    const found = new Map<LedgerRow, Alone>();
    // An error or an unreadable row can put an id's ownership in doubt anywhere in the ledger.
    if (candidates.length < 2 || ledger.errors.length > 0 || ledger.unreadable.length > 0) return found;
    const shared = [...ledger.rows.open, ...ledger.rows.closed].filter((row) => !singleRecordRow(row));
    const open = new Set(ledger.rows.open.filter(singleRecordRow).map((row) => idText(row.ids[0]!)));
    const blocks = appendixBlocks(ledger);
    for (const row of candidates) {
      const id = idText(row.ids[0]!);
      const own = blocks.get(id);
      if (row.record || !own || lostOwners.has(id) || open.has(id) || rowHolding(shared, id)) continue;
      const form = collapseAlone(ledger, row.line, own, (one) => {
        const body = kept.has(id) ? moveKeptBody(parseLedger(one.join("\n")), id, date) : undefined;
        if (body && "problem" in body) return undefined;
        const collapsed = collapseRecord(body?.lines ?? one, id, date, verb, () => archive);
        if ("skip" in collapsed) return undefined;
        const fresh = [...(body ? [body.frame] : []), ...collapsed.frames];
        const recorded = collapsed.members.length > 0;
        return recorded && memberCountProblem(id, collapsed.members, fresh) ? undefined : { ...collapsed, frames: fresh, recorded };
      });
      if (form) found.set(row, form);
    }
    return found;
  };
  const settleOne = (row: LedgerRow): void => {
    const id = idText(row.ids[0]!);
    if (shortened.has(id)) return;
    let members: RecordMember[] | undefined;
    if (row.record) {
      const resolved = resolveRecordFrames(id, row.record.sha16, find, (frame) => frame.payload);
      const reason = row.record.id !== id || row.record.count !== 1 ? "the closed row does not own a unique record pointer"
        : archive.problem ? archive.problem
        : "missing" in resolved ? `record ${id} is missing from the companion`
        : "ambiguous" in resolved ? `record ${id} matches ${resolved.ambiguous} frames in the companion`
        : "problem" in resolved ? resolved.problem
        : resolved.unresolved.length > 0 ? memberProblem(resolved.unresolved[0]!) : undefined;
      if (reason) { skipped.push({ id, reason: `${reason} (${companionCode(archive)})` }); return; }
      if (!attachments.has(id) && !kept.has(id)) return;
      if ("members" in resolved) members = resolved.members;
    } else if (!duplicate.has(id)) {
      const owned = firstDamage.get(id) ?? Infinity;
      const problem = notes.problems[Math.min(owned, unownedDamage < 0 ? Infinity : unownedDamage)];
      if (problem && (unownedDamage >= 0 || current === ledger)) {
        // An unowned problem blocks every collapse. With owned damage,
        // preserve source coordinates until an earlier row actually moved.
        if (!gated) { requireWritableAppendix(ledger); gated = true; }
        skipped.push({ id, reason: closeNoteProblemText(ledger, problem) });
        return;
      }
      if (!attachments.has(id) && !kept.has(id) && !lostOwners.has(id)) return;
    }
    /** This id's finished form from `from`, or why it keeps the one it has; undefined when it has nothing to collapse. */
    const settle = (from: string[], body?: FrameInput) => {
      const collapsed: ReturnType<typeof mergeRecord> = members
        ? mergeRecord(from, id, members, date, verb, () => archive)
        : (() => { const plain = collapseRecord(from, id, date, verb, () => archive); return "skip" in plain ? plain : { ...plain, renumbered: [] }; })();
      if (!gated && ("skip" in collapsed || collapsed.members.length > 0 || collapsed.staleCriteria)) { requireWritableAppendix(ledger); gated = true; }
      if ("skip" in collapsed) return collapsed;
      const recorded = collapsed.members.length > 0;
      if (!recorded && !collapsed.staleCriteria) return undefined;
      const fresh = [...(body ? [body] : []), ...collapsed.frames];
      const unreadable = recorded ? memberCountProblem(id, collapsed.members, fresh) : undefined;
      if (unreadable) return { skip: unreadable };
      const next = current && view(collapsed.lines);
      if (next && damagedRegionChange(current!, next)) return { skip: closeNoteProblemText(ledger, bounding!) };
      return { ...collapsed, frames: fresh, recorded, next };
    };
    let settled: ReturnType<typeof settle>;
    let blocked: string | undefined;
    if (kept.has(id) && !duplicate.has(id)) {
      if (!gated) { requireWritableAppendix(ledger); gated = true; }
      const body = moveKeptBody(parseLedger(lines.join("\n")), id, date, reserved);
      if (!("problem" in body)) settled = settle(body.lines, body.frame);
      blocked = "problem" in body ? body.problem : settled && "skip" in settled ? settled.skip : undefined;
      // The body stays where it can be read; the rest of the issue still moves.
      if (blocked !== undefined) leftBodies.push({ id, reason: blocked });
    }
    if (blocked !== undefined || !kept.has(id) || duplicate.has(id)) settled = settle(lines);
    if (!settled) return;
    if ("skip" in settled) { skipped.push({ id, reason: settled.skip }); return; }
    lines = settled.lines;
    frames.push(...settled.frames);
    if (settled.next) current = settled.next;
    if (settled.recorded) migrated.push(id);
    if (settled.staleCriteria) staleCriteriaRecords.push(id);
    renumbered.push(...settled.renumbered);
  };

  /**
   * Rows with nothing in 附录 to collapse, but criteria that belong in the
   * archive file (round 33). Each changes only its own line, so they go
   * first, on the file's own line numbers. One that cannot is left as it is:
   * reading whole is no reason to skip a row.
   */
  const shortened = new Set<string>();
  for (const row of rows) {
    const id = idText(row.ids[0]!);
    if (!holdsLongCriteria(ledger.statuses, row) || attachments.has(id) || kept.has(id) || lostOwners.has(id) || duplicate.has(id)) continue;
    const resolved = row.record ? resolveRecordFrames(id, row.record.sha16, find, (frame) => frame.payload) : { members: [], unresolved: [] };
    if ((row.record && (row.record.id !== id || row.record.count !== 1)) || !("members" in resolved) || resolved.unresolved.length > 0) continue;
    const short = shortenRow(ledger, row, resolved.members, (sha16) => { const found = find("criteria", id, sha16); return "frame" in found ? found.frame.payload : undefined; });
    if (!short) continue;
    const fresh = short.criteria ? recordFrames(id, date, short) : [];
    if (fresh.length > 0 && memberCountProblem(id, short.members, fresh)) continue;
    lines[row.line - 1] = short.line;
    frames.push(...fresh);
    migrated.push(id);
    shortened.add(id);
  }
  early = frames.length;

  // Rows with nothing to collapse change no line: they stay in a run and only report.
  const idle = (row: LedgerRow) => { const id = idText(row.ids[0]!); return !attachments.has(id) && !kept.has(id) && (row.record !== undefined || !lostOwners.has(id)); };
  const alone = batch && !bounding ? rowsAlone(rows.filter((row) => !idle(row) && !duplicate.has(idText(row.ids[0]!)))) : new Map<LedgerRow, Alone>();
  const settleRun = (run: readonly LedgerRow[]): void => {
    const busy = run.filter((row) => alone.has(row));
    const together = busy.length > 1 ? collapseTogether(parseLines(lines), new Map(busy.map((row) => [idText(row.ids[0]!), alone.get(row)!])), reserved) : undefined;
    if (!together) {
      if (busy.length < 2) return run.forEach(settleOne);
      const half = run.indexOf(busy[busy.length >> 1]!);
      settleRun(run.slice(0, half));
      return settleRun(run.slice(half));
    }
    testStage(`collapse-together:${busy.length}`);
    lines = together;
    gated = true;
    for (const row of run) {
      const id = idText(row.ids[0]!), done = alone.get(row);
      if (!done) { settleOne(row); continue; }
      frames.push(...done.frames);
      if (done.recorded) migrated.push(id);
      if (done.staleCriteria) staleCriteriaRecords.push(id);
    }
  };
  // An id that needs the ledger around it also separates the runs: what is before and after it decides its outcome.
  let run: LedgerRow[] = [];
  for (const row of rows) {
    if (alone.has(row) || idle(row)) { run.push(row); continue; }
    settleRun(run);
    settleOne(row);
    run = [];
  }
  settleRun(run);
  return { lines, frames, migrated, skipped, leftBodies, renumbered, staleCriteriaRecords };
}

function memberProblem({ member, count }: { member: { kind: string; key: string; sha16: string }; count: number }): string {
  return `${member.kind} frame ${member.key} sha256 ${member.sha16} ${count === 0 ? "is missing from the companion" : `matches ${count} companion frames`}`;
}

/**
 * `expunge` (round 31): closed rows leave the table for the archive file. Each
 * row first reaches its finished form (one closed record, or nothing behind
 * it), then moves byte for byte into a `row` frame that both retirement
 * markers name; src/archived-row.ts reads it back.
 */
import { archivedRows, idMarkerProblem, insertRows, movedRows, retirementFits, setRetiredRows, soleId } from "../../archived-row.js";
import { payloadSha, type ArchiveRead, type Frame, type FrameInput } from "../../archive-file.js";
import { receiptIds } from "../../cli-format.js";
import { err, type CliResult } from "../../cli-result.js";
import { LEDGER } from "../../cli-text.js";
import { closeNoteHistoryRefusal, inventoryCloseNotes } from "../../close-notes.js";
import { hasMovedSuffix } from "../../criteria-items-record.js";
import { bodyBlocksFor } from "../../document-index.js";
import { freedIdListWithArchiveFacts } from "../../drop.js";
import { dependencyProblem, frameDependencies, resolveDependencies, type ArchiveClaim, type FrameLookup } from "../../frame-dependencies.js";
import { compareIds, exactKey, IdSet, idText, parseExactId, singletonSpan, SPLIT_ID_LIMIT, type ExactId, type IdSpan } from "../../issue-id.js";
import {
  archiveInventory, contentHidden, evidenceHeadingId, expungedIds, ID_MARKER_LIMIT, lostRecordLines, lostRecordOwner, parseLedger, retirementId,
  sectionName, strayEvidenceMarkers, type LedgerRow,
} from "../../ledger.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import { spanText } from "../../ledger-read.js";
import { collapseClosedRows } from "../collapse-closed.js";
import type { Planner } from "../types.js";

type Ledger = ReturnType<typeof parseLedger>;
type Refusal = { error: string; code: 1 | 2 | 3 };

const verb = "issuemd expunge";
const RETIREMENT_LINE = /^<!-- issuemd:(?:expunged|archived-rows|high-water): /u;

export const planExpungeRows: Planner<{ ids: readonly string[]; json: boolean }> = (snap, { ids, json }) => {
  const { loaded, ledger } = snap.source;
  const refuse = (error: string, code = 3): CliResult => err(`${verb}: ${error}; nothing written\n`, code);
  if (!snap.archive().writesSupported()) return refuse("archive file writes are not supported on this platform", 2);
  const { given, ranged, left } = expandRanges(ledger, ids);
  const nothing = () => err(`${verb}: no closed row to move in ${ids.join(" ")}${leftText(left)}\n`, 1);
  if (given.length === 0) return nothing();
  let selected = selectRows(ledger, given, ranged, left);
  if ("error" in selected) return selected.code === 1 ? err(`${verb}: ${selected.error}\n`, 1) : refuse(selected.error, selected.code);
  const archive = snap.archive().readCaptured();
  if ("code" in archive) return archive;
  if (archive.problem && !archive.missing) return refuse(`the archive cannot be verified (${archive.problem})`);

  const { today: date } = snap.dates();
  const parse = (lines: readonly string[]) => parseLedger(lines.join("\n"));
  let finished: ReturnType<typeof collapseClosedRows>, settled: Ledger, wanted: Set<string>;
  for (;;) {
    if (selected.rows.length === 0) return nothing();
    finished = collapseClosedRows(snap.source, selected.rows, archive, date, verb);
    settled = parse(finished.lines);
    wanted = new Set(selected.ids);
    // Rows a range brought in stay behind, with the reason; the rest is planned again without them.
    const stuck = new Map([...leftBehind(settled, wanted), ...finished.leftBodies, ...finished.skipped].map(({ id, reason }) => [id, reason]));
    if (stuck.size === 0) break;
    const named = [...stuck].find(([id]) => !ranged.has(id));
    if (named) return refuse(`#${named[0]} cannot be expunged: ${named[1]}. The row stays`);
    for (const [id, reason] of stuck) left.push({ id, reason });
    selected = {
      ids: selected.ids.filter((id) => !stuck.has(id)), exact: selected.exact.filter((id) => !stuck.has(exactKey(id))),
      rows: selected.rows.filter((row) => !stuck.has(soleId(row)!)),
    };
  }

  const moving = settled.rows.closed.filter((row) => wanted.has(soleId(row) ?? ""));
  const rowFrames = moving.map((row): FrameInput => ({ kind: "row", key: soleId(row)!, date, payload: [finished.lines[row.line - 1]!] }));
  const frames = [...finished.frames, ...rowFrames];
  const named = new Map(rowFrames.map(({ key, payload }) => [key, payloadSha(payload).slice(0, 16)]));
  const unread = unreadable(moving, named, frames, archive);
  if (unread) return refuse(`${unread} (W278). The row stays`);

  // The markers go in while the rows still count for the high-water mark.
  const retired = [...new Set([...expungedIds(ledger).ownedIds, ...selected.exact.map(retirementId)])];
  if (!retirementFits(retired)) return refuse(`the expunged marker would exceed the ${ID_MARKER_LIMIT}-id limit`);
  const marked = parse(setRetiredRows(finished.lines, retired, new Map([...archivedRows(ledger).rows, ...named])));
  const drop = new Set(marked.rows.closed.filter((row) => wanted.has(soleId(row) ?? "")).map(({ line }) => line));
  const lines = marked.lines.filter((_, index) => !drop.has(index + 1));
  const after = parse(lines);
  if (!restores(settled, after, rowFrames)) return refuse("the rows could not be put back exactly as they are");
  const reserved = archiveReservationFactsOf([...archive.parsed?.frames ?? [], ...frames], ({ payload }) => payload, ledger.statuses.classOf);
  const freed = freedIdListWithArchiveFacts(ledger, after, reserved);
  if (freed.length > 0) return refuse(`removing the row(s) would free ids they reserve by reference (${freed.join(", ")})`);

  const label = receiptIds(selected.ids.map((id) => `#${id}`), json);
  const [closedRows, remaining] = [ledger.rows.closed.length, after.rows.closed.length];
  return {
    change: { candidate: lines },
    frames,
    gate: {
      report: `${snap.dryRun ? "would move" : "moved"} ${rowFrames.length} of ${closedRows} closed row(s) to the archive file; ${remaining} remain in the table${leftText(left)}\n`,
      receipt: `expunged ${label}`,
      previewReceipt: `expunge ${label}`,
      archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
      archiveSummary: true,
      archivedMarkers: { allowDrop: false },
      beforeReplace: snap.archive().capturedGuard(),
      archiveMoveReview: {},
      // The collapse proved itself in closed-record.ts, the move in `restores`.
      judged: { source: loaded.lines, candidate: loaded.lines },
    },
    archiveReceipt: { extra: { expunged: selected.ids, closedRows, remaining, ...(left.length > 0 ? { leftInRange: byNumber(left) } : {}) } },
    finish: (result) => result.code !== 0 || !result.meta ? result : { ...result, meta: { ...result.meta, ids: selected.ids } },
  };
};

type LeftRow = { id: string; reason: string };
const byNumber = (left: readonly LeftRow[]) => [...left].sort((a, b) => Number.parseInt(a.id, 10) - Number.parseInt(b.id, 10));
const leftText = (left: readonly LeftRow[]) => left.length === 0 ? "" : `; left in the table: ${byNumber(left).map(({ id, reason }) => `#${id} (${reason})`).join(", ")}`;

/**
 * The ids `given` names, each `A-B` (bare numbers) replaced by the closed rows
 * it covers. A range says "whatever is closed in here", so it passes over ids
 * with no row and leaves rows this verb does not take (`ranged` are the ids
 * only a range named); a plain id is a claim, and refuses the write. Anything else goes through as it is.
 */
function expandRanges(ledger: Ledger, given: readonly string[]): { given: string[]; ranged: Set<string>; left: LeftRow[] } {
  const ids: string[] = [];
  const ranged = new Set<string>();
  const plain: string[] = [];
  const left = new Map<string, string>();
  for (const token of given.flatMap((text) => text.split(",").filter((part, _, all) => part !== "" || all.length === 1))) {
    const range = /^([1-9]\d*)-([1-9]\d*)$/u.exec(token);
    const [start, end] = range ? [Number(range[1]), Number(range[2])] : [0, -1];
    if (!Number.isSafeInteger(end) || end < start) { plain.push(token); continue; }
    const covers = (span: IdSpan) => span.suffix === "" && span.start <= end && span.end >= start;
    for (const { ids: held } of ledger.unreadable) for (const span of held ?? []) if (covers(span)) left.set(spanText(span), "its row cannot be read");
    for (const row of ledger.rows.open) for (const span of row.ids) if (covers(span)) left.set(spanText(span), "open");
    for (const row of ledger.rows.closed) {
      const id = soleId(row);
      if (id === undefined) { for (const span of row.ids) if (covers(span)) left.set(spanText(span), "shares a row"); }
      else if (covers(row.ids[0]!)) ids.push(id);
    }
  }
  const claimed = new Set(plain);
  for (const id of ids) if (!claimed.has(id)) ranged.add(id);
  return { given: [...claimed, ...ranged], ranged, left: [...left].map(([id, reason]) => ({ id, reason })) };
}

/** Every id must be one closed row of its own that this verb may touch; one of `ranged` that is not goes to `left`. Rows come back in table order. */
function selectRows(ledger: Ledger, given: readonly string[], ranged: ReadonlySet<string>, left: LeftRow[]): { ids: string[]; exact: ExactId[]; rows: LedgerRow[] } | Refusal {
  const problem = idMarkerProblem(ledger);
  if (problem) return { error: `E133 at L${problem.line}: ${problem.message}; repair it before expunging more ids`, code: 3 };
  const wanted = new Map<string, ExactId>();
  for (const text of given) {
    const parsed = parseExactId(text);
    if (!parsed) return { error: `'${text}' is not an issue id`, code: 2 };
    wanted.set(exactKey(parsed), parsed);
    if (wanted.size > ID_MARKER_LIMIT) return { error: `expunge selects more than ${ID_MARKER_LIMIT} ids`, code: 2 };
  }
  const drop = (id: string, reason: string) => { wanted.delete(id); left.push({ id, reason }); };
  for (const loss of lostRecordLines(ledger)) {
    const id = lostRecordOwner(loss) ?? "";
    if (!wanted.has(id)) continue;
    if (ranged.has(id)) { drop(id, `L${loss.line} records that part of it was lost`); continue; }
    return { error: `L${loss.line} records that part of #${lostRecordOwner(loss)} was lost; the row and that record stay together`, code: 3 };
  }
  const selected = new IdSet([...wanted.values()].map(singletonSpan));
  const holders = new Map<string, LedgerRow[]>();
  const open = new Set<string>();
  for (const table of ["open", "closed"] as const) for (const row of ledger.rows[table]) for (const span of row.ids) {
    for (const overlap of selected.overlaps(span)) for (let base = overlap.start; base <= overlap.end; base++) {
      const id = exactKey({ base, suffix: span.suffix });
      holders.set(id, [...holders.get(id) ?? [], row]);
      if (table === "open") open.add(id);
    }
  }
  const unreadableIds = new IdSet(ledger.unreadable.flatMap(({ ids }) => ids ?? []));
  const moved = movedRows(ledger);
  const retired = expungedIds(ledger).ids;
  const rows: LedgerRow[] = [];
  for (const [id, exact] of wanted) {
    if (unreadableIds.has(singletonSpan(exact)) && ranged.has(id)) { drop(id, "its row cannot be read"); continue; }
    if (unreadableIds.has(singletonSpan(exact))) return { error: `#${id} is held by an unreadable row; repair the row before expunging it`, code: 3 };
    const [row, another] = holders.get(id) ?? [];
    if (!row) {
      if (moved.has(id)) return { error: `#${id} is already in the archive file; read it with issuemd show ${LEDGER} ${id}, or bring it back with issuemd reopen ${LEDGER} ${id}`, code: 2 };
      return retired.has(retirementId(exact)) ? { error: `#${id} is already expunged`, code: 2 } : { error: `no such issue: ${id}`, code: 1 };
    }
    if (another && ranged.has(id)) { drop(id, "appears in more than one row"); continue; }
    if (another) return { error: `#${id} appears in more than one row; repair its ownership before expunging it`, code: 3 };
    if (open.has(id)) return { error: `#${id} is open; only closed rows can be expunged. Close it first: issuemd close ${LEDGER} ${id} --dry-run`, code: 2 };
    if (soleId(row) === undefined) {
      const members = row.ids.reduce((total, { start, end }) => total + end - start + 1, 0);
      const remedy = members <= SPLIT_ID_LIMIT ? `split the row first: issuemd split ${LEDGER} ${id}` : "separate the row by hand, preserving each exact id";
      return { error: `#${id} shares a row (${row.ids.map(spanText).join(", ")}); expunge takes single-id rows: ${remedy}`, code: 2 };
    }
    const indented = !ledger.lines[row.line - 1]!.startsWith("|");
    if (indented && ranged.has(id)) { drop(id, `its row at L${row.line} does not start with '|'`); continue; }
    if (indented) return { error: `#${id}'s row at L${row.line} does not start with '|'; remove what stands before it (an indent), then retry`, code: 3 };
    const body = bodyBlocksFor(ledger, id)[0];
    if (body && ranged.has(id)) { drop(id, `still has a body at L${body.line}`); continue; }
    if (body) return { error: `#${id} still has a body under ## ${sectionName(ledger, "body")} (L${body.line}); a closed issue's body belongs in the archive file: repair it by hand first`, code: 3 };
    rows.push(row);
  }
  const damaged = closeNoteHistoryRefusal(ledger, inventoryCloseNotes(ledger), (id) => wanted.has(id) && !ranged.has(id));
  if (damaged) return { error: damaged, code: 3 };
  return {
    ids: [...wanted.values()].map(singletonSpan).sort(compareIds).map(idText), exact: [...wanted.values()],
    rows: rows.sort((left, right) => left.line - right.line),
  };
}

/** What a record cannot hold: evidence an old issuemd printed in 附录, or pointers to it outside the issue's own body. */
function leftBehind(ledger: Ledger, ids: ReadonlySet<string>): LeftRow[] {
  const found = strayEvidenceMarkers(ledger).filter(({ id }) => ids.has(id)).map(({ id, line }) => ({ id, reason: `L${line} points to its evidence from outside its body` }));
  const { masks } = archiveInventory(ledger);
  for (const { level, line_start: line } of ledger.sections) {
    const id = level === 3 ? evidenceHeadingId(ledger.lines[line - 1]!) : undefined;
    if (id !== undefined && ids.has(id) && !contentHidden(masks, line - 1)) {
      found.push({ id, reason: `its evidence is written out at L${line} ('### Evidence from Issue #${id}')` });
    }
  }
  return found;
}

/** Each new row frame, and everything it relies on, must be there once: in the archive file or among this write's frames. */
function unreadable(rows: readonly LedgerRow[], named: ReadonlyMap<string, string>, frames: readonly FrameInput[], archive: ArchiveRead): string | undefined {
  type Item = Pick<Frame, "kind" | "key" | "payload">;
  const index = new Map<string, Map<string, { frame: Item; count: number }>>();
  const add = (frame: Item, sha256: string, fresh: boolean) => {
    const group = index.get(`${frame.kind}:${frame.key}`) ?? new Map<string, { frame: Item; count: number }>();
    index.set(`${frame.kind}:${frame.key}`, group);
    const known = group.get(sha256);
    // Publication reuses a frame the archive already has.
    if (!known) group.set(sha256, { frame, count: 1 });
    else if (!fresh) known.count++;
  };
  for (const frame of archive.parsed?.frames ?? []) add(frame, frame.sha256, false);
  for (const frame of frames) add(frame as Item, payloadSha(frame.payload), true);
  const find: FrameLookup<Item> = (kind, key, sha16) => {
    const matches = [...index.get(`${kind}:${key}`) ?? []].filter(([sha256]) => sha256.startsWith(sha16)).map(([, match]) => match);
    const count = matches.reduce((total, match) => total + match.count, 0);
    return count === 0 ? { missing: true } : count === 1 ? { frame: matches[0]!.frame } : { ambiguous: count };
  };
  const claims = [...named].map(([id, sha16]): ArchiveClaim => ({ kind: "row", id, sha16 }));
  const resolved = resolveDependencies(claims, find, ({ kind, key, payload }) => frameDependencies(kind, key, payload));
  for (const item of resolved) {
    const problem = dependencyProblem(item);
    if (problem) return problem;
  }
  const criteria = new Set(resolved.filter(({ claim }) => claim.kind === "criteria").map(({ claim }) => claim.id));
  const cut = rows.find((row) => hasMovedSuffix(row.criteria) && !criteria.has(soleId(row)!));
  return cut && `#${soleId(cut)}'s criteria cell names moved text but nothing points to it`;
}

/** The inverse proof: with its rows back, the ledger is the one they left, but for the order of rows and the markers. */
function restores(before: Ledger, after: Ledger, frames: readonly FrameInput[]): boolean {
  const rows = frames.map(({ payload }) => payload[0]!);
  const back = insertRows(after, rows);
  if ("problem" in back) return false;
  const again = parseLedger(back.lines.join("\n"));
  const own = new Map(again.rows.closed.map((row) => [soleId(row) ?? "", again.lines[row.line - 1]]));
  if (!frames.every(({ key, payload }) => own.get(key) === payload[0])) return false;
  const moved = new Set(rows);
  const rest = (lines: readonly string[]) => lines.filter((line) => !moved.has(line) && !RETIREMENT_LINE.test(line)).join("\n");
  return rest(before.lines) === rest(back.lines);
}

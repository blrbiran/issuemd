/**
 * What an archive frame relies on, and the one walk over it (round 29,
 * dogfood #489/#490). A ledger pointer relies on its frame; a `row` frame on
 * the record its row names (src/archived-row.ts); a `record` frame
 * on the members its payload lists; a `body` frame on the evidence frames its
 * labelled pointers name. Every question of the form "does this archive hold
 * what the ledger needs" is this walk, whatever it then does with the answer.
 *
 * A leaf below archive-file.ts, which scans sibling archives with it.
 */
import { archiveMasks, contentHidden, hasPointerLabel, parseArchivedMarker, splitCells } from "./ledger.js";
import { archivedPointerLine, closeNotePointerLine, parseCloseNotePointer, splitRecordCell, type RecordPointer } from "./record-pointer.js";

/** One pointer's claim on a frame: its kind, key and 16-hex digest prefix. */
export type ArchiveClaim = {
  kind: string; id: string; sha16: string;
  /**
   * An open issue's moved close note. A record's member until the issue was
   * reopened, and again once it closes: its loss is reported (W278) but, as
   * for any member, does not stop the archive from being appended to.
   */
  history?: true;
};

// ---- a closed record's payload --------------------------------------------

export type RecordMember = {
  kind: "body" | "criteria" | "close-note"; key: string; sha16: string;
  /** A criteria member that was read, on a row that shows a short text: the cell its frame holds, and that text. Not part of the payload. */
  whole?: { cell: string; shown: string };
};

const RANK: Record<RecordMember["kind"], number> = { body: 0, criteria: 1, "close-note": 2 };
export const noteSequence = (key: string) => Number(key.slice(key.lastIndexOf(".") + 1));

export function memberOrder(left: RecordMember, right: RecordMember): number {
  return RANK[left.kind] - RANK[right.kind] || (left.kind === "close-note" ? noteSequence(left.key) - noteSequence(right.key) : 0);
}

/** The one canonical payload for a set of members. */
export function serializeRecordPayload(members: readonly RecordMember[]): string[] {
  return [...members].sort(memberOrder).map(({ kind, key, sha16 }) =>
    kind === "close-note" ? closeNotePointerLine(key, sha16) : archivedPointerLine(key, sha16, kind));
}

/** Members of `id`'s record, or why the payload is not the canonical one this build writes. */
export function parseRecordPayload(payload: readonly string[], id: string): RecordMember[] | { problem: string } {
  const members: RecordMember[] = [];
  for (const [index, line] of payload.entries()) {
    const note = parseCloseNotePointer(line);
    if (note) {
      if (note.id !== id) return { problem: `line ${index + 1} names close note ${note.key}, not #${id}'s` };
      members.push({ kind: "close-note", key: note.key, sha16: note.sha16 });
      continue;
    }
    const match = /^<!-- issuemd:archived kind=(body|criteria) key=([1-9]\d*[a-z]?) sha256=([0-9a-f]{16}) -->$/u.exec(line);
    if (!match) return { problem: `line ${index + 1} is not a member pointer` };
    if (match[2] !== id) return { problem: `line ${index + 1} names #${match[2]}, not #${id}` };
    members.push({ kind: match[1] as "body" | "criteria", key: id, sha16: match[3]! });
  }
  if (members.length === 0) return { problem: "the record names no member" };
  if (new Set(members.map(({ kind, key }) => `${kind}\0${key}`)).size !== members.length) return { problem: "a member is named twice" };
  const canonical = serializeRecordPayload(members);
  if (canonical.length !== payload.length || canonical.some((line, index) => line !== payload[index])) {
    return { problem: "the members are duplicated or out of order" };
  }
  return members;
}

/** The member a record's dependency stands for. */
export const recordMember = ({ kind, id, sha16 }: ArchiveClaim): RecordMember => ({ kind: kind as RecordMember["kind"], key: id, sha16 });

// ---- a moved row's payload ------------------------------------------------

/** The closed table is canonical: id, status, priority, summary, criteria. */
const COLUMNS = 5;

/** The one reading of a `row` frame: a single closed-table row that belongs to `id` alone. */
export function parseRowPayload(id: string, payload: readonly string[]): { row: string; status: string; priority: string; record?: RecordPointer } | { problem: string } {
  const row = payload[0];
  if (payload.length !== 1 || row === undefined || !row.startsWith("|")) return { problem: "it is not one table row" };
  const cells = splitCells(row);
  if (cells.length !== COLUMNS) return { problem: `its row has ${cells.length} cells, not ${COLUMNS}` };
  if (cells[0] !== id) return { problem: `its row is for '${cells[0]}', not #${id}` };
  const { record } = splitRecordCell(cells[COLUMNS - 1]!);
  if (record && (record.id !== id || record.count !== 1)) return { problem: `its row does not own a unique record pointer` };
  return { row, status: cells[1]!, priority: cells[2]!, ...(record ? { record } : {}) };
}

// ---- dependencies -----------------------------------------------------------

export type FrameDependencies = readonly ArchiveClaim[] | { problem: string };

const NONE: readonly ArchiveClaim[] = [];

export const EVIDENCE_POINTER_START = "<!-- issuemd:archived kind=evidence ";

/**
 * The evidence digest a body line names for its own issue. Over a payload
 * these are a superset of the body's dependencies (a hidden or unlabelled
 * marker is text), so when all of them resolve nothing can be lost.
 */
export function namedEvidence(line: string, key: string): string | undefined {
  if (!line.startsWith(EVIDENCE_POINTER_START)) return undefined;
  const marker = parseArchivedMarker(line);
  return marker?.kind === "evidence" && marker.id === key ? marker.sha16 : undefined;
}

/**
 * Where a body names evidence frames of its own issue: 0-based lines, visible
 * ones only (a marker shown in a code fence or comment is text). `labelled` is
 * false for a marker without its pointer label; consecutive markers share one.
 */
export type EvidencePointer = { marker: number; label: number; labelled: boolean; claim: ArchiveClaim };

export function evidencePointers(body: readonly string[], key: string): EvidencePointer[] {
  if (!body.some((line) => namedEvidence(line, key) !== undefined)) return [];
  const masks = archiveMasks(body as string[]);
  const out: EvidencePointer[] = [];
  for (const [marker, line] of body.entries()) {
    if (contentHidden(masks, marker)) continue;
    const claim = parseArchivedMarker(line);
    if (claim?.kind !== "evidence" || claim.id !== key) continue;
    const previous = out.at(-1);
    const own = hasPointerLabel(body, marker + 1);
    const shared = !own && previous?.labelled === true && previous.marker === marker - 1;
    out.push({ marker, label: shared ? previous.label : marker - 1, labelled: own || shared, claim });
  }
  return out;
}

/** The frames `payload` relies on directly. Only these three kinds have any, so a reader need not keep other payloads. */
export function frameDependencies(kind: string, key: string, payload: readonly string[]): FrameDependencies {
  if (kind === "record") {
    const members = parseRecordPayload(payload, key);
    return "problem" in members ? members : members.map((member) => ({ kind: member.kind, id: member.key, sha16: member.sha16 }));
  }
  if (kind === "row") {
    const parsed = parseRowPayload(key, payload);
    if ("problem" in parsed) return parsed;
    return parsed.record ? [{ kind: "record", id: key, sha16: parsed.record.sha16 }] : NONE;
  }
  if (kind !== "body") return NONE;
  // A closed body restores to its own open issue. Only its labelled evidence
  // pointers are live there; appendix markers in prose are text.
  return evidencePointers(payload, key).flatMap(({ labelled, claim }) => labelled ? [claim] : []);
}

type FrameHead = { kind: string; key: string; sha256: string };

/** `frameDependencies` over frames known by their headers: a payload is loaded only when it can name any. */
export function dependencyReader<F extends FrameHead>(
  frames: readonly (FrameHead & { namesEvidence: readonly string[] })[], load: (frame: F) => readonly string[] | undefined,
): (frame: F) => FrameDependencies {
  const identity = ({ kind, key, sha256 }: FrameHead) => `${kind}\0${key}\0${sha256}`;
  let nesting: Set<string> | undefined;
  return (frame) => {
    nesting ??= new Set(frames.filter(({ namesEvidence }) => namesEvidence.length > 0).map(identity));
    if (frame.kind !== "record" && frame.kind !== "row" && !nesting.has(identity(frame))) return NONE;
    const payload = load(frame);
    return payload ? frameDependencies(frame.kind, frame.key, payload) : { problem: "its payload cannot be read" };
  };
}

export type FrameLookup<F> = (kind: string, key: string, sha16: string) => { frame: F } | { missing: true } | { ambiguous: number };

/** `owner` is the frame that led here; a claim without one is the ledger's own pointer. */
export type Dependency<F> = { claim: ArchiveClaim; owner?: ArchiveClaim } & ({ frame: F } | { missing: true } | { ambiguous: number } | { frame: F; damaged: string });

/** Every frame `claims` rely on, each once, in the order the walk meets it (a pointer, then what it leads to after all pointers). */
export function resolveDependencies<F>(claims: readonly ArchiveClaim[], find: FrameLookup<F>, dependenciesOf: (frame: F) => FrameDependencies): Dependency<F>[] {
  const pending: { claim: ArchiveClaim; owner?: ArchiveClaim }[] = claims.map((claim) => ({ claim }));
  const seen = new Set<string>();
  const out: Dependency<F>[] = [];
  for (let index = 0; index < pending.length; index++) {
    const { claim, owner } = pending[index]!;
    const identity = `${claim.kind}\0${claim.id}\0${claim.sha16}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const item = { claim, ...(owner ? { owner } : {}) };
    const found = find(claim.kind, claim.id, claim.sha16);
    if (!("frame" in found)) { out.push({ ...item, ...found }); continue; }
    const next = dependenciesOf(found.frame);
    if ("problem" in next) { out.push({ ...item, frame: found.frame, damaged: next.problem }); continue; }
    out.push({ ...item, frame: found.frame });
    for (const dependency of next) pending.push({ claim: dependency, owner: claim });
  }
  return out;
}

/** Why a dependency is not a whole, unique frame, or undefined when it is. The one wording. */
export function dependencyProblem<F>(item: Dependency<F>): string | undefined {
  const { claim, owner } = item;
  const name = `${claim.kind} ${claim.id} sha256 ${claim.sha16}`;
  const from = owner ? ` (named by ${owner.kind} ${owner.id})` : "";
  if ("missing" in item) return `${name} has no matching frame${from}`;
  if ("ambiguous" in item) return `${name} has ambiguous matching frames${from}`;
  return "damaged" in item ? `${name} is not valid: ${item.damaged}${from}` : undefined;
}

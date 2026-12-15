/**
 * Read views of a body that a default `close` backed up to `<stem>.archive.md`
 * (round 37 A1). The ledger keeps only a pointer in 附录; `show`, `show
 * --body-only`, `show --label` and `list --with-body` resolve it to the frame
 * exactly as `reopen` does: one pointer, one frame matching kind, key and the
 * sha256 prefix, whose payload hashes to its recorded sha256 (`parseArchive`
 * rejects a frame edited by hand).
 *
 * The archive file is read at most once per resolver, i.e. once per command.
 */

import { findFrame, frameIdentityKey, type ArchiveRead } from "./archive-file.js";
import type { CatalogProjection, FrameHeader } from "./archive-check-facts.js";
import { applyEvidenceSwaps, evidenceSwaps } from "./compaction.js";
import { attachNoteSource, type NoteFrameSource } from "./close-notes.js";
import { parseId, spanCovers, type IdSpan } from "./issue-id.js";
import { archivedPointers, inPlaceMarkers, type ArchivedPointer, type parseLedger } from "./ledger.js";

export type ArchiveFileBody = {
  id: string;
  payload: string[];
  archiveFile: string;
  /** 1-indexed archive-file line of the frame heading. */
  frameLine: number;
  /** 1-indexed archive-file line of the first payload line. */
  payloadLine: number;
  sha256: string;
  pointerLine: number;
};
type ArchiveFileBodyProblem = { id: string; archiveFile?: string; pointerLine: number; problem: string };
type ArchiveFileLookup = ArchiveFileBody | ArchiveFileBodyProblem;

export function catalogOwnerReader(projection: CatalogProjection) {
  const roots = new Map(projection.source.roots.map((root) => [root.id, root]));
  const problems = new Map(projection.problems.flatMap(({ id, problem }) => id ? [[id, problem] as const] : []));
  const global = projection.source.problems[0];
  return (id: string) => {
    const root = roots.get(id);
    // A surviving but invalid witness cannot tell us which owners' roots
    // vanished. It is not evidence that an unlisted owner had no history.
    if (global) return { state: "unavailable" as const, line: root?.line ?? global.line, problem: global.problem };
    const verified = projection.active.get(id);
    if (verified) return { state: "verified" as const, claim: verified };
    if (root) return { state: "unavailable" as const, line: root.line, problem: problems.get(id) ?? "catalog root was not verified" };
    return { state: "absent" as const };
  };
}

type CatalogBodyRead = {
  projection: CatalogProjection;
  owner: ReturnType<typeof catalogOwnerReader>;
  name: string;
  load(frame: FrameHeader): readonly string[] | undefined;
  bytesByIdentity?: ReadonlyMap<string, number>;
};

export type ArchiveBodyResolver = {
  catalog?: CatalogBodyRead;
  /** The backed-up body for a closed row, or undefined when it has no pointer. */
  forRow(rowIds: readonly IdSpan[], requestedId: string): ArchiveFileLookup | undefined;
  /** A lookup already resolved by `forRow`, by the pointer's id. */
  resolved(id: string): ArchiveFileLookup | undefined;
  /** The archive file as read for this command (read once, on first use); undefined for stdin. */
  archive(): ArchiveRead | undefined;
};



const covers = spanCovers;

/**
 * Round 60: when given, `readIndexed` may answer a body pointer
 * without the full-file read. It is asked only after the pointer's sha prefix
 * is known and returns `undefined` for every stale or unverifiable case, which
 * leaves the buffered read in charge.
 */
type IndexedBodyRead = (id: string, sha16: string) => { payload: string[]; archiveFile: string; frameLine: number; payloadLine: number; sha256: string } | undefined;

export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
): ArchiveBodyResolver;
export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
  readIndexed: IndexedBodyRead | undefined,
  readNoteSource?: () => NoteFrameSource | undefined,
  catalog?: CatalogBodyRead,
): ArchiveBodyResolver;
export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
  readIndexed?: IndexedBodyRead,
  readNoteSource?: () => NoteFrameSource | undefined,
  catalog?: CatalogBodyRead,
): ArchiveBodyResolver {
  let pointers: Map<string, ArchivedPointer[]> | undefined;
  let archive: { read: ArchiveRead | undefined } | undefined;
  const cache = new Map<string, ArchiveFileLookup>();
  const lookup = (id: string, own: ArchivedPointer[]): ArchiveFileLookup => {
    const pointerLine = own[0]!.line;
    if (own.length > 1) {
      return { id, pointerLine, problem: `#${id} has ${own.length} archive pointers (${own.map(({ line }) => `L${line}`).join(", ")}); see W278` };
    }
    const sha16 = own[0]!.sha16;
    const sparse = readIndexed?.(id, sha16);
    if (sparse) {
      return {
        id, payload: sparse.payload, archiveFile: sparse.archiveFile,
        frameLine: sparse.frameLine, payloadLine: sparse.payloadLine, sha256: sparse.sha256, pointerLine,
      };
    }
    archive ??= { read: readArchive() };
    const read = archive.read;
    if (!read) return { id, pointerLine, problem: "the ledger was read from stdin, so its archive file cannot be located" };
    const named = read.name ? { archiveFile: read.name } : {};
    if (!read.parsed || read.problem) return { id, ...named, pointerLine, problem: read.problem ?? "the archive file is unreadable" };
    const found = findFrame(read.parsed, "body", id, sha16);
    if ("missing" in found) {
      return { id, ...named, pointerLine, problem: `no body frame for #${id} with sha256 ${sha16} in '${read.name}' (the backup is gone or was edited by hand)` };
    }
    if ("ambiguous" in found) {
      return { id, ...named, pointerLine, problem: `sha256 ${sha16} matches ${found.ambiguous.length} body frames for #${id} in '${read.name}'` };
    }
    const { frame } = found;
    return {
      id, payload: frame.payload, archiveFile: read.name!, frameLine: frame.line,
      payloadLine: frame.line + 3, sha256: frame.sha256, pointerLine,
    };
  };
  const resolver: ArchiveBodyResolver = {
    ...(catalog && { catalog }),
    forRow(rowIds, requestedId) {
      const own = catalog?.owner(requestedId);
      if (own?.state === "unavailable") {
        const failure = { id: requestedId, archiveFile: catalog!.name, pointerLine: own.line, problem: own.problem };
        cache.set(requestedId, failure);
        return failure;
      }
      if (own?.state === "verified") {
        const body = own.claim.members.find(({ kind }) => kind === "body");
        if (body) {
          const cached = cache.get(requestedId);
          if (cached) return cached;
          const { line: pointerLine } = own.claim.root;
          const archiveFile = catalog!.name;
          const payload = catalog!.load(body);
          const result = payload ? { id: requestedId, archiveFile, pointerLine, payload: [...payload],
            frameLine: body.line, payloadLine: body.line + 3, sha256: body.sha256 } :
            { id: requestedId, archiveFile, pointerLine, problem: "catalog body could not be read" };
          cache.set(requestedId, result);
          return result;
        }
      }
      if (!pointers) {
        pointers = new Map();
        for (const pointer of archivedPointers(ledger)) {
          if (pointer.kind === "body") pointers.set(pointer.id, [...(pointers.get(pointer.id) ?? []), pointer]);
        }
      }
      if (pointers.size === 0) return undefined;
      let id: string | undefined = pointers.has(requestedId) ? requestedId : undefined;
      if (id === undefined) {
        // A multi-id row keeps one body; its pointer may name a sibling id.
        const candidates = [...pointers.keys()].filter((key) => {
          const span = parseId(key);
          return span !== undefined && rowIds.some((range) => covers(range, span));
        });
        if (candidates.length === 1) id = candidates[0];
      }
      if (id === undefined) return undefined;
      let result = cache.get(id);
      if (!result) {
        result = lookup(id, pointers.get(id)!);
        cache.set(id, result);
      }
      return result;
    },
    resolved: (id) => cache.get(id),
    archive() {
      archive ??= { read: readArchive() };
      return archive.read;
    },
  };
  if (readNoteSource) attachNoteSource(resolver, readNoteSource);
  return resolver;
}

/** Stderr note naming where a read view's body came from. */
export function archiveFileBodyNote(body: ArchiveFileBody, shownId: string): string {
  const owner = body.id === shownId ? "" : ` (backed up under #${body.id})`;
  return `note: #${shownId} body read from ${body.archiveFile} (frame L${body.frameLine}, sha256 ${body.sha256.slice(0, 16)})${owner}\n`;
}

const quoted = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Stderr note for a pointer that leads nowhere usable. */
export function archiveFileProblemNote(problem: ArchiveFileBodyProblem, file: string): string {
  // A stdin ledger has no directory: `check -` cannot read the archive file
  // either, so ask for the path instead of pointing at it (round 37 review).
  if (file === "-") {
    return `warning: #${problem.id}'s body was backed up to the ledger's archive file (pointer L${problem.pointerLine}); ` +
      "a ledger read from stdin has no directory, so pass the ledger's path instead of '-' to read it\n";
  }
  return `warning: #${problem.id}'s body was backed up${problem.archiveFile ? ` to '${problem.archiveFile}'` : ""} (pointer L${problem.pointerLine}) ` +
    `but cannot be read: ${problem.problem}; see W277/W278 in: issuemd check ${quoted(file)}\n`;
}

/** Catalog evidence names the authored root line and its actual physical
 * frame line. Several distinct identities can share the same authored line. */
export function archivedCatalogEvidence(resolver: ArchiveBodyResolver, id: string) {
  const read = resolver.catalog;
  const own = read?.owner(id);
  if (!read || own?.state !== "verified") return [];
  return own.claim.members.flatMap((frame) => {
    if (frame.kind !== "evidence") return [];
    return [{ file: read.name, sha256: frame.sha256, line: own.claim.root.line,
      lines: frame.end - frame.line - 4, bytes: read.bytesByIdentity?.get(frameIdentityKey(frame)), frameLine: frame.line }];
  });
}

// ---- moved evidence (round 37 C, spec §7) ----------------------------------

type Ledger = ReturnType<typeof parseLedger>;

/** Why the archive file cannot serve a frame, or undefined when it can. */
function unusableArchive(archive: ArchiveRead | undefined): string | undefined {
  if (!archive) return "the ledger was read from stdin, so its archive file cannot be located; pass the ledger's path instead of '-'";
  if (!archive.parsed || archive.problem) return archive.problem ?? `${archive.name ?? "the archive file"} is unreadable`;
  return undefined;
}

/** The live evidence markers of `id` (a kept body's frozen copies excluded). */
const evidenceMarkersOf = (ledger: Ledger, id: string) =>
  inPlaceMarkers(ledger).filter((marker) => marker.kind === "evidence" && marker.id === id && !marker.inKeptBody);

/**
 * `ledger.lines` with every evidence pointer block of open issue `id` put back
 * as its frame payload — the bytes `body --from-archive` would write, so a
 * read view of them equals the pre-move view (§4.1 byte conservation).
 * `sources` names each expanded block: the marker's ledger line and the
 * frame heading's archive-file line. An id without pointers comes back
 * unchanged; a pointer that leads nowhere is a `problem` (W278).
 */
export function expandEvidence(
  ledger: Ledger,
  archive: ArchiveRead | undefined,
  id: string,
): { lines: string[]; sources: { pointerLine: number; frameLine: number }[] } | { problem: string } {
  if (evidenceMarkersOf(ledger, id).length === 0) return { lines: ledger.lines, sources: [] };
  const unusable = unusableArchive(archive);
  if (unusable) return { problem: `#${id} has moved evidence but ${unusable}` };
  const found = evidenceSwaps(ledger, id, archive!.parsed!.frames, "issuemd show --archived");
  if ("error" in found) return { problem: found.error.replace(/^issuemd show --archived: /, "") };
  return {
    lines: applyEvidenceSwaps(ledger.lines, found.swaps),
    sources: found.swaps.map((swap) => ({ pointerLine: swap.marker + 1, frameLine: swap.frame.line })),
  };
}

type ArchivedEvidence =
  | { file: string; sha256: string; lines: number; bytes: number; line: number }
  | { file?: string; sha256: string; line: number; problem: string };

/**
 * `show --json`'s `archivedEvidence` (§7): one entry per evidence pointer
 * block of `id`, in ledger order, naming its frame without inlining it.
 * `line` is the marker's ledger line. A pointer whose frame cannot be found
 * keeps its 16-hex sha prefix and says why.
 */
export function archivedEvidence(ledger: Ledger, archive: ArchiveRead | undefined, id: string): ArchivedEvidence[] {
  const markers = evidenceMarkersOf(ledger, id);
  if (markers.length === 0) return [];
  const unusable = unusableArchive(archive);
  const named = archive?.name ? { file: archive.name } : {};
  return markers.map(({ sha16, line }): ArchivedEvidence => {
    if (unusable) return { ...named, sha256: sha16, line, problem: unusable };
    const found = findFrame(archive!.parsed!, "evidence", id, sha16);
    if ("missing" in found) return { ...named, sha256: sha16, line, problem: `no evidence frame for #${id} with sha256 ${sha16}` };
    if ("ambiguous" in found) return { ...named, sha256: sha16, line, problem: `sha256 ${sha16} matches ${found.ambiguous.length} evidence frames for #${id}` };
    const { payload, sha256 } = found.frame;
    return { file: archive!.name!, sha256, lines: payload.length, bytes: Buffer.byteLength(payload.join("\n")), line };
  });
}

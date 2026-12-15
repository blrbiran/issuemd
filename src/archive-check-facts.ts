import { compatibilityFrameIdentities, frameIdentityKey, indexFrameLookup, materializedFrameIdentities, withArchiveCheckPhysicalFacts, type FrameIdentities, type FrameIdentity, type ArchiveCheckRead, type ArchiveProblem, type ParsedArchive, type PayloadObserver } from "./archive-file.js";
import { archivedPointers, parseArchivedMarker } from "./ledger.js";
import { inventoryCloseNotes, parseCloseNotePointer } from "./close-notes.js";
import { CLOSED_ISSUE_CATALOG_KIND, closedIssueCatalogSource, resolveClosedIssueArchiveClaims } from "./closed-issue-archive-claims.js";
import { exactKey, frameIssueId } from "./issue-id.js";
import type { parseLedger } from "./ledger.js";

/**
 * One archive frame as `check` needs it: identity and position only.
 * Payloads are fetched on demand through `CheckFrameSource.load`, so a caller
 * can stream a large archive without retaining frame bodies.
 */
export type FrameHeader = FrameIdentity & {
  line: number;
  end: number;
  /** Only section frames keep their heading: W278 checks where a section moved from. */
  heading?: string;
};

/**
 * A frame's header fields. The heading is kept for a section frame, or for
 * any frame that has one with `anyHeading` (the manifest scan's frames).
 */
export const frameHeader = ({ kind, key, sha256, line, end, heading }: FrameHeader, anyHeading = false): FrameHeader =>
  ({ kind, key, sha256, line, end, ...((anyHeading || kind === "section") && heading !== undefined ? { heading } : {}) });

/** The parts of a parsed ledger the claim fold needs. */
type ClaimLedger = { lines: readonly string[] };

/** The archive-derived inputs of `check`, without the payload arrays that dominate RSS. */
export type CheckFrameSource = {
  name?: string;
  bytes?: number;
  missing?: true;
  problem?: string;
  foreign?: true;
  ledgerName?: string;
  siblings?: readonly { name: string; parsed: unknown }[];
  encoding?: ParsedArchive["encoding"];
  finalNewline?: boolean;
  problems: readonly ArchiveProblem[];
  tornTail?: number;
  duplicates: number;
  frames: readonly FrameHeader[];
  identities: FrameIdentities;
  /** Decoded payload bytes per frame identity (lines joined by LF), when known. */
  bytesByIdentity?: ReadonlyMap<string, number>;
  /**
   * One frame's payload lines. For a streamed source this is only valid inside
   * the producing callback; a materialized source keeps them for its lifetime.
   */
  load(frame: FrameHeader, retention?: "transient"): readonly string[] | undefined;
  /**
   * The conservative claim set (W279/W288): markers on the ledger, its
   * pointers and every payload line, folded once. A streamed source folds
   * them during its scan; the materialized adapter folds them on first use.
   */
  claims(ledger: ClaimLedger): ReadonlySet<string>;
};

type CatalogLedger = ReturnType<typeof parseLedger>;
export type CatalogProjection = ReturnType<typeof resolveClosedIssueArchiveClaims<FrameHeader>>;

/** No catalog signature: retain the legacy check/read path, including its
 * intentionally broader marker fold and diagnostic ordering. */
export function catalogProjection(ledger: CatalogLedger, source?: CheckFrameSource, selected?: ReadonlySet<string>): CatalogProjection | undefined {
  const slots = closedIssueCatalogSource(ledger);
  if (!slots.roots.length && !slots.witness && !slots.problems.length) return undefined;
  const lookup = source && !source.problem && !source.missing && source.encoding !== "invalid-utf8" ? {
    ...source.identities, loadPayload: (frame: FrameHeader) => source.load(frame, "transient"),
  } : undefined;
  return resolveClosedIssueArchiveClaims<FrameHeader>(ledger, lookup, selected);
}

/** A physical control alone cannot put a legacy owner in the catalog domain. */
export function catalogFrameDomain(projection?: CatalogProjection): (frame: Pick<FrameIdentity, "kind" | "key">) => boolean {
  const owners = new Set(projection?.source.roots.map(({ id }) => id));
  return ({ kind, key }) => {
    const owner = frameIssueId(kind, key);
    return owner !== undefined && owners.has(exactKey(owner));
  };
}

/** The generic frame reader leaves the new kind out of the writable grammar.
 * The read-only catalog consumers recognize this specific warning, not damaged
 * frame boundaries, wrong hashes, or warnings for any other unknown kind. */
export function unknownCatalogKind(problem: ArchiveProblem): boolean {
  return problem.message.startsWith(`archive frame kind=${CLOSED_ISSUE_CATALOG_KIND} is not known to this version of issuemd;`);
}

type MaterializedArchiveRead = {
  name?: string;
  parsed?: ParsedArchive;
  bytes?: number;
  missing?: true;
  problem?: string;
  foreign?: true;
  ledgerName?: string;
  siblings?: readonly { name: string; parsed: unknown }[];
};

const claimKey = (kind: string, id: string, sha16: string) => `${kind}\0${id}\0${sha16}`;

type ClaimScope = "check" | "reuse";

function foldClaimLine(line: string, into: Set<string>, includeCloseNote = true): void {
  if (!line.startsWith("<!-- issuemd:archived ")) return;
  const marker = parseArchivedMarker(line);
  if (marker) into.add(claimKey(marker.kind, marker.id, marker.sha16));
  if (includeCloseNote) {
    const pointer = parseCloseNotePointer(line);
    if (pointer) into.add(claimKey("close-note", pointer.key, pointer.sha16));
  }
}

function addLedgerClaims(ledger: ClaimLedger, named: Set<string>, hasCloseNoteFrame: boolean, scope: ClaimScope): void {
  const asLedger = ledger as Parameters<typeof archivedPointers>[0];
  // Checks recognize raw note markers even outside an appendix. Selection for
  // writes only treats structurally inventoried note pointers as live.
  for (const line of ledger.lines) foldClaimLine(line, named, scope === "check");
  for (const { kind, id, sha16 } of archivedPointers(asLedger)) named.add(claimKey(kind, id, sha16));
  if (hasCloseNoteFrame) {
    for (const pointer of inventoryCloseNotes(asLedger).pointers) named.add(claimKey("close-note", pointer.key, pointer.sha16));
  }
}

/** Fold live ledger markers and the marker lines from already accepted payloads. */
export function foldClaims(
  ledger: ClaimLedger, payloadLines: Iterable<string>, hasCloseNoteFrame: boolean, scope: ClaimScope = "check",
): Set<string> {
  const named = new Set<string>();
  addLedgerClaims(ledger, named, hasCloseNoteFrame, scope);
  for (const line of payloadLines) foldClaimLine(line, named);
  return named;
}

/**
 * The conservative claim set with the payload fold already done (a streaming
 * producer folds markers as it scans, so it must not re-read payloads). The
 * caller guarantees `payloadClaims` holds exactly the identities `foldClaims`
 * would have folded from the payload lines.
 */
export function ledgerClaims(ledger: ClaimLedger, payloadClaims: Iterable<string>, hasCloseNoteFrame: boolean): Set<string> {
  const named = new Set<string>(payloadClaims);
  addLedgerClaims(ledger, named, hasCloseNoteFrame, "check");
  return named;
}

/**
 * The compatibility adapter: an already-parsed archive presented through the
 * same source interface. This keeps `checkLedger`'s public `ArchiveRead`
 * input and the write gate's in-memory checks on the existing path.
 */
export function materializedSource(read: MaterializedArchiveRead): CheckFrameSource {
  const parsed = read.parsed;
  const frames: FrameHeader[] = (parsed?.frames ?? []).map((frame) => frameHeader(frame));
  const payloads = new Map<string, readonly string[]>();
  for (const frame of parsed?.frames ?? []) payloads.set(frameIdentityKey(frame), frame.payload);
  let claims: { ledger: ClaimLedger; value: Set<string> } | undefined;
  return {
    ...(read.name !== undefined ? { name: read.name } : {}),
    ...(read.bytes !== undefined ? { bytes: read.bytes } : {}),
    ...(read.missing ? { missing: true as const } : {}),
    ...(read.problem !== undefined ? { problem: read.problem } : {}),
    ...(read.foreign ? { foreign: true as const } : {}),
    ...(read.ledgerName !== undefined ? { ledgerName: read.ledgerName } : {}),
    ...(read.siblings !== undefined ? { siblings: read.siblings } : {}),
    ...(parsed ? { encoding: parsed.encoding, finalNewline: parsed.finalNewline } : {}),
    problems: parsed?.problems ?? [],
    ...(parsed?.tornTail !== undefined ? { tornTail: parsed.tornTail } : {}),
    duplicates: parsed?.duplicates ?? 0,
    frames,
    identities: parsed ? materializedFrameIdentities(parsed) : compatibilityFrameIdentities(frames),
    load: (frame) => payloads.get(frameIdentityKey(frame)),
    claims: (ledger) => {
      if (claims?.ledger === ledger) return claims.value;
      const lines = (function* () {
        for (const payload of payloads.values()) yield* payload;
      })();
      const value = foldClaims(ledger, lines, (parsed?.frames ?? []).some(({ kind }) => kind === "close-note"));
      claims = { ledger, value };
      return value;
    },
  };
}
/**
 * Sources built here walk the file once and verify each frame's payload
 * against its sha; a materialized caller-supplied `ParsedArchive` gives no
 * such guarantee, so only these may be proven by hash.
 */
const streamingSources = new WeakSet<object>();
export function isStreamingSource(source: CheckFrameSource): boolean {
  return streamingSources.has(source);
}
function streamingSource(source: CheckFrameSource): CheckFrameSource {
  streamingSources.add(source);
  return source;
}

/**
 * A streamed source: the scan folds claims and byte counts; payloads are read
 * on demand from the same descriptor, one array per frame per callback.
 * `consume` runs inside the descriptor scope; the returned value must not
 * retain the loader.
 */
export function withArchiveFacts<T>(
  ledgerPath: string,
  consume: (source: CheckFrameSource) => T,
  observeHits?: PayloadObserver,
): { name: string; value: T; problem?: string; foreign?: true } | { name?: string; problem?: string; missing?: true; foreign?: true; ledgerName?: string; siblings?: CheckFrameSource["siblings"]; siblingsDir?: string } {
  const payloadClaims = new Set<string>();
  const bytesByIdentity = new Map<string, number>();
  let hasCloseNote = false;
  const observe: PayloadObserver = {
    line(frame, text, index) {
      if (frame.kind === "close-note") hasCloseNote = true;
      foldClaimLine(text, payloadClaims);
      observeHits?.line(frame, text, index);
    },
    frame(frame, bytes, lines) {
      bytesByIdentity.set(frameIdentityKey(frame), bytes);
      observeHits?.frame?.(frame, bytes, lines);
    },
  };
  const read = withArchiveCheckPhysicalFacts(ledgerPath, ({ manifest, loadPayload, exact, prefix }) => {
    const cache = new Map<string, readonly string[]>();
    const frames = manifest.frames.map((meta) => frameHeader(meta, true));
    let claims: ReadonlySet<string> | undefined;
    const source: CheckFrameSource = streamingSource({
      ...(manifest.name !== undefined ? { name: manifest.name } : {}),
      bytes: manifest.bytes,
      encoding: manifest.encoding,
      finalNewline: manifest.finalNewline,
      problems: manifest.problems,
      ...(manifest.tornTail !== undefined ? { tornTail: manifest.tornTail } : {}),
      duplicates: manifest.duplicates,
      frames,
      identities: { exact, prefix },
      bytesByIdentity,
      load: (frame, retention) => {
        const key = frameIdentityKey(frame);
        const cached = cache.get(key);
        if (cached) return cached;
        const meta = exact(frame.kind, frame.key, frame.sha256)?.meta;
        if (!meta) return undefined;
        const payload = loadPayload(meta);
        if (retention !== "transient") cache.set(key, payload);
        return payload;
      },
      claims: (target) => claims ??= ledgerClaims(target, payloadClaims, hasCloseNote),
    });
    return consume(source);
  }, observe);
  if (!("value" in read) && read.manifest) {
    // An unusable archive (foreign header, damaged header) still reports its
    // encoding, damage and torn tail as W277, exactly like the buffered path.
    const manifest = read.manifest;
    const frames = manifest.frames.map((frame) => frameHeader(frame, true));
    const source: CheckFrameSource = {
      ...(read.name !== undefined ? { name: read.name } : {}),
      bytes: manifest.bytes,
      ...(read.problem !== undefined ? { problem: read.problem } : {}),
      ...(read.foreign ? { foreign: true as const } : {}),
      encoding: manifest.encoding,
      finalNewline: manifest.finalNewline,
      problems: manifest.problems,
      ...(manifest.tornTail !== undefined ? { tornTail: manifest.tornTail } : {}),
      duplicates: manifest.duplicates,
      frames,
      identities: compatibilityFrameIdentities(frames),
      load: () => undefined,
      claims: () => new Set<string>(),
    };
    return { name: read.name ?? "", value: consume(source), problem: read.problem, ...(read.foreign ? { foreign: true as const } : {}) };
  }
  return read;
}

/** A close-note frame source over any check source: identity lookup plus payload. */
export function noteFrameSource(source: CheckFrameSource): { find(kind: string, key: string, shaPrefix: string): { frame: { payload: readonly string[] } } | { missing: true } | { ambiguous: unknown[] } } {
  const lookup = indexFrameLookup({ frames: source.frames });
  return {
    find(kind, key, shaPrefix) {
      const found = lookup(kind, key, shaPrefix);
      if (!("frame" in found)) return found;
      const payload = source.load(found.frame);
      return payload ? { frame: { payload } } : { missing: true };
    },
  };
}

/** Present a streamed source through the ArchiveCheckRead shape checkArchiveFile expects. */
export function sourceAsCheckRead(source: CheckFrameSource): ArchiveCheckRead {
  return {
    ...(source.name !== undefined ? { name: source.name } : {}),
    ...(source.bytes !== undefined ? { bytes: source.bytes } : {}),
    ...(source.missing ? { missing: true as const } : {}),
    ...(source.problem !== undefined ? { problem: source.problem } : {}),
    ...(source.foreign ? { foreign: true as const } : {}),
    ...(source.ledgerName !== undefined ? { ledgerName: source.ledgerName } : {}),
    ...(source.siblings !== undefined ? { siblings: [...source.siblings] as ArchiveCheckRead["siblings"] } : {}),
    // The parsed field is only read for its presence by legacy consumers; the
    // source path never dereferences frames through it.
    parsed: { frames: [], problems: [...source.problems], duplicates: source.duplicates, finalNewline: source.finalNewline ?? true, encoding: source.encoding ?? "ok", ...(source.tornTail !== undefined ? { tornTail: source.tornTail } : {}) },
  };
}


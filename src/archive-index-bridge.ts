/**
 * The bridge between the archive scanner and `<archive>.idx` (round 60).
 *
 * `scanFrames` already walks every frame and validates every payload hash.
 * `indexFromScan` turns that one pass into index rows; `writeContractIndex`
 * and `readContractIndex` are the only places a publish or a sparse read
 * touch the file. Nothing here parses the archive on its own.
 */

import type { FrameMeta } from "./archive-file.js";
import { indexMatches, readArchiveIndex, readIndexedFrame } from "./archive-index.js";
import { writeArchiveIndex, type ArchiveIndexFrame, type IndexSource } from "./archive-index.js";

/** The part of `withArchiveManifest`'s result this module needs. */
export type ManifestFacts = {
  name?: string;
  ledger?: string;
  encoding: string;
  finalNewline: boolean;
  /** Scanned payload windows; the buffered scan loses them, so it writes no index. */
  frames: readonly (FrameMeta | { kind: string; key: string; sha256: string; line: number; end: number; namesEvidence: readonly string[] })[];
  problems: readonly { line: number; message: string }[];
  tornTail?: number;
  duplicates: number;
};

/**
 * Frame rows from a scan that kept `payloadStart`/`payloadEnd`. `offset` is the
 * byte offset of the heading; the payload begins after heading, marker and
 * fence, all of which the manifest no longer retains, so it is derived here
 * from the recorded payload start stored on the meta.
 */
export function indexFrames(manifest: ManifestFacts, offsets: readonly number[]): ArchiveIndexFrame[] {
  return manifest.frames.map((frame, at) => {
    const start = "payloadStart" in frame ? frame.payloadStart : undefined;
    const end = "payloadEnd" in frame ? frame.payloadEnd : undefined;
    return {
      kind: frame.kind,
      key: frame.key,
      sha256: frame.sha256,
      line: frame.line,
      end: frame.end,
      ...(frame.kind === "section" && "heading" in frame && typeof frame.heading === "string" ? { heading: frame.heading } : {}),
      namesEvidence: frame.namesEvidence,
      offset: offsets[at] ?? 0,
      payloadOffset: start ?? 0,
      payloadBytes: start !== undefined && end !== undefined ? end - start : 0,
      lines: frame.end - frame.line - 4,
    };
  });
}

export function indexSource(manifest: ManifestFacts, identity: IndexSource["identity"], offsets: readonly number[]): IndexSource {
  return {
    name: manifest.name ?? identity.name,
    identity,
    ...(manifest.ledger !== undefined ? { ledger: manifest.ledger } : {}),
    encoding: manifest.encoding,
    finalNewline: manifest.finalNewline,
    frames: indexFrames(manifest, offsets),
    problems: manifest.problems.map((problem) => ({ ...problem })),
    ...(manifest.tornTail !== undefined ? { tornTail: manifest.tornTail } : {}),
    duplicates: manifest.duplicates,
  };
}

/** Write the index for a manifest just produced by a verified scan. */
export function writeIndexFromManifest(archivePath: string, identity: IndexSource["identity"], manifest: ManifestFacts, offsets: readonly number[]): boolean {
  if (manifest.tornTail !== undefined || manifest.problems.length > 0) return false;
  return writeArchiveIndex(archivePath, indexSource(manifest, identity, offsets));
}
/**
 * A body frame read straight from the index, with no full-file parse.
 * Returns `undefined` for every reason the caller should fall back to the
 * existing read: no index, stale identity, no unique match, or a frame whose
 * bytes no longer verify.
 */
export function readIndexedBodyFrame(
  archivePath: string,
  archiveName: string,
  id: string,
  sha16: string,
): { payload: string[]; archiveFile: string; frameLine: number; payloadLine: number; sha256: string } | undefined {
  const index = readArchiveIndex(archivePath);
  if (!index || index.problems.length > 0 || index.tornTail !== undefined) return undefined;
  if (!indexMatches(index, archivePath)) return undefined;
  const matches = index.frames.filter((frame) => frame.kind === "body" && frame.key === id && frame.sha256.startsWith(sha16));
  if (matches.length !== 1) return undefined;
  const frame = matches[0]!;
  const read = readIndexedFrame(archivePath, frame);
  if (!("payload" in read)) return undefined;
  // Same numbers `parseArchive` used to report: heading line, payload start.
  return { payload: read.payload, archiveFile: archiveName, frameLine: frame.line, payloadLine: frame.line + 3, sha256: frame.sha256 };
}

/**
 * The bridge between the archive scanner and `<archive>.idx` (round 60).
 *
 * `scanFrames` already walks every frame and validates every payload hash.
 * `indexFromScan` turns that one pass into index rows; `writeContractIndex`
 * and `readContractIndex` are the only places a publish or a sparse read
 * touch the file. Nothing here parses the archive on its own.
 *
 * @internal
 */

import type { FrameMeta } from "./archive-file.js";
import { writeArchiveIndex, type ArchiveIndexFrame, type IndexSource } from "./archive-index.js";

/** The part of `withArchiveManifest`'s result this module needs. */
export type ManifestFacts = {
  name?: string;
  ledger?: string;
  encoding: string;
  finalNewline: boolean;
  frames: readonly FrameMeta[];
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
  return manifest.frames.map((frame, at) => ({
    kind: frame.kind,
    key: frame.key,
    sha256: frame.sha256,
    line: frame.line,
    end: frame.end,
    offset: offsets[at] ?? 0,
    payloadOffset: frame.payloadStart,
    payloadBytes: frame.payloadEnd - frame.payloadStart,
    lines: frame.end - frame.line - 4,
  }));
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
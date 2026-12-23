/**
 * `<archive>.idx` presented as a `CheckFrameSource` for read-view diagnostics
 * (round 61).
 *
 * The source is usable only when the index matches the archive's identity and
 * the archive has no recorded problems. Every consumed payload is re-read and
 * re-hashed by `readIndexedFrame`; a header line, payload hash or identity
 * mismatch throws `IndexFallback`, and the caller reruns the whole diagnostic
 * on the verified full scan. An index may therefore only make a read fall
 * back, never answer differently.
 *
 * The one shortcut is `claims`: when every non-body frame is already named by
 * the ledger, marker lines inside payloads cannot change a W279/W288 (body
 * frames never produce one), so the payload fold can be skipped; what a body
 * names (W278) is in its row. Any unnamed non-body frame throws and takes the full scan.
 */

import { basename } from "node:path";
import type { CheckFrameSource, FrameHeader } from "./archive-check-facts.js";
import { compatibilityFrameIdentities, type FrameIdentity } from "./archive-file.js";
import { frameHeader, ledgerClaims } from "./archive-check-facts.js";
import { dependencyReader } from "./frame-dependencies.js";
import { indexMatches, readArchiveIndex, readIndexedFrame, readIndexedFrameHeader } from "./archive-index.js";

/** The index cannot prove this answer; rerun on the verified scan. */
export class IndexFallback extends Error {}

const claimIdentity = (frame: { kind: string; key: string; sha256: string }) => `${frame.kind}\0${frame.key}\0${frame.sha256.slice(0, 16)}`;

/**
 * A verified-scan-backed source, or `undefined` when the index is absent,
 * stale, damaged, owned by another ledger, or lacks a section heading. The
 * caller keeps its existing materialized read for `undefined`.
 */
export function indexedCheckSource(archivePath: string, expectedLedgerName?: string): CheckFrameSource | undefined {
  const index = readArchiveIndex(archivePath);
  if (!index || index.problems.length > 0 || index.tornTail !== undefined) return undefined;
  // A non-canonical archive still has a valid scan, but its W277 wording is
  // easier to keep byte-identical by leaving it to the materialized read.
  if (index.header.encoding !== "ok") return undefined;
  if (index.archive.name !== basename(archivePath)) return undefined;
  if (expectedLedgerName !== undefined && index.header.ledger !== undefined && index.header.ledger !== expectedLedgerName) return undefined;
  // A section pointer's W278 needs the heading it was moved from; an older
  // index does not have it, and guessing would change that warning.
  if (index.frames.some((frame) => frame.kind === "section" && frame.heading === undefined)) return undefined;
  if (!indexMatches(index, archivePath)) return undefined;
  // W278 reads a section frame's heading without loading its payload, so the
  // heading bytes are verified once here rather than at first use.
  for (const frame of index.frames) {
    if (frame.kind === "section" && !readIndexedFrameHeader(archivePath, frame)) return undefined;
  }
  const frames: FrameHeader[] = index.frames.map((frame) => frameHeader(frame));
  const identities = compatibilityFrameIdentities(index.frames);
  const load = (frame: FrameIdentity) => {
    const row = identities.exact(frame.kind, frame.key, frame.sha256)?.meta;
    if (!row) throw new IndexFallback("frame is not in the index");
    const read = readIndexedFrame(archivePath, row);
    if (!("payload" in read)) throw new IndexFallback("frame no longer verifies");
    return read.payload;
  };
  return {
    name: index.archive.name,
    bytes: index.archive.size,
    ...(index.header.ledger !== undefined ? { ledgerName: index.header.ledger } : {}),
    encoding: index.header.encoding as CheckFrameSource["encoding"],
    finalNewline: index.header.finalNewline,
    problems: index.problems,
    duplicates: index.duplicates,
    frames,
    // The sidecar stores de-duplicated offsets and only a global duplicate count.
    identities,
    load,
    dependencies: dependencyReader(frames, load),
    claims(ledger) {
      const named = ledgerClaims(ledger, [], frames.some(({ kind }) => kind === "close-note"));
      for (const frame of frames) {
        if (frame.kind === "body") continue;
        if (!named.has(claimIdentity(frame))) throw new IndexFallback("payload claims would be needed");
      }
      return named;
    },
  };
}

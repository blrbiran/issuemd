import { withArchiveManifest } from "./archive-file.js";
import { archiveReservationFactsOf, type ArchiveReservationFacts } from "./ledger-search.js";

/** @internal Independent advisory read. Undefined asks the caller to use its legacy read. */
export function readArchiveReservationFacts(file: string): ArchiveReservationFacts | undefined {
  try {
    const read = withArchiveManifest(file, (manifest, load) => archiveReservationFactsOf(manifest.frames, load));
    if ("value" in read) return read.value;
    if (read.missing) return { cited: [], notes: [], prose: [] };
    // A foreign or damaged header can still have real frames in the buffered
    // reader. Never treat an unverified or unusable file as an empty archive.
  } catch { /* The legacy reader owns error handling on this path. */ }
  return undefined;
}

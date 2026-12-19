import { currentFile } from "./io.js";
import { readArchiveFor, withArchiveManifest, type ArchiveRead, type ParsedArchive } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { archivedPointers, inPlaceMarkers, type parseLedger } from "./ledger.js";
import { archiveReservationFactsOf, type ArchiveReservationFacts } from "./ledger-search.js";

/** Independent advisory read. Undefined asks the caller to use its legacy read. */
export function readArchiveReservationFacts(file: string, statuses?: ReturnType<typeof parseLedger>["statuses"]["classOf"]): ArchiveReservationFacts | undefined {
  try {
    const read = withArchiveManifest(file, (manifest, load) => archiveReservationFactsOf(manifest.frames, load, statuses));
    if ("value" in read) return read.value;
    if (read.missing) return { cited: [], notes: [], prose: [] };
    // A foreign or damaged header can still have real frames in the buffered
    // reader. Never treat an unverified or unusable file as an empty archive.
  } catch { /* The legacy reader owns error handling on this path. */ }
  return undefined;
}

export function archiveForReservations(file: string, ledger?: ReturnType<typeof parseLedger>): { archive?: ParsedArchive; warning: string } {
  let read: ArchiveRead;
  try {
    read = readArchiveFor(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // A ledger `new --create` has not created yet has no archive (start-ledger refused a present one).
    if (code === "ENOENT" && currentFile(file) === undefined) return { warning: "" };
    return { warning: `warning: the archive file next to '${file}' could not be read${code ? ` (${code})` : ""}; ids cited only inside it are not reserved\n` };
  }
  // A missing archive is normal, unless the ledger points into one (`new`
  // passes `ledger`): then the ids it reserves are unknown, as when unreadable.
  const markers = read.missing && read.name && ledger ? archivedPointers(ledger).length + inPlaceMarkers(ledger).length + inventoryCloseNotes(ledger).pointers.length : 0;
  const warning = read.problem && !read.missing && read.name
    ? `warning: archive file ${read.name} is not usable (${read.problem}); ids cited only inside it are not reserved\n`
    : markers > 0
      ? `warning: archive file ${read.name} is missing but the ledger has ${markers} archive marker(s) pointing into it; ids cited only inside it are not reserved\n`
      : "";
  return { ...(read.parsed ? { archive: read.parsed } : {}), warning };
}

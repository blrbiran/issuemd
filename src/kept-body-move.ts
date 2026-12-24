/**
 * A body `close --keep-body` left in 附录, moved into the archive file: one
 * rule for `prune --to-archive`, `compact --closed-records` and `expunge`.
 */
import { assertArchiveFrame, payloadSha, type FrameInput } from "./archive-file.js";
import { removeAppendixBlock } from "./blank-lines.js";
import { freedIdsWithArchiveFacts } from "./drop.js";
import { setArchivedPointer } from "./ledger-edit.js";
import type { ArchiveReservationFacts } from "./ledger-search.js";
import { AppendixRefusal, archiveFramingSnapshot, archiveInventory, archivePayloadSnapshot, locateArchivePayload, parseLedger, prunableArchive, type ArchivePruneTarget } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;
const parse = (lines: readonly string[]) => parseLedger(lines.join("\n"));

/** The ledger without #id's kept body, or undefined when another archive would read differently. */
export function withoutKeptBody(ledger: Ledger, id: string, { start, end }: ArchivePruneTarget): string[] | undefined {
  const lines = removeAppendixBlock(ledger, start, end);
  const after = parse(lines);
  return JSON.stringify(archivePayloadSnapshot(after, id)) === JSON.stringify(archivePayloadSnapshot(ledger, id)) &&
    JSON.stringify(archiveFramingSnapshot(after, id)) === JSON.stringify(archiveFramingSnapshot(ledger, id)) ? lines : undefined;
}

/**
 * The body as a frame and its pointer in 附录. The payload is exactly what
 * reopen would restore from the kept body (round 36 spec §2): the v2/v3
 * payload, or for legacy the lines after the heading, original H3 and
 * provenance included. Unlike close, moving a kept body is optional: refuse
 * rather than let `new` reuse ids that only its prose kept reserved.
 * Without `reserved` the caller proves that for the whole ledger itself.
 */
export function moveKeptBody(
  ledger: Ledger, id: string, date: string, reserved?: () => ArchiveReservationFacts,
): { lines: string[]; frame: FrameInput; target: ArchivePruneTarget } | { problem: string } {
  const found = prunableArchive(ledger, id);
  if (found.refusal) {
    const where = found.refusal.lines.length ? ` (${found.refusal.lines.map((line) => `L${line}`).join(", ")})` : "";
    return { problem: `the bounds of #${id}'s kept body cannot be proven: ${found.refusal.reason}${where}` };
  }
  const { target } = found;
  const rest = withoutKeptBody(ledger, id, target);
  if (!rest) return { problem: `moving #${id}'s kept body would change another archive's payload or framing` };
  const located = locateArchivePayload(ledger, target.section, archiveInventory(ledger).masks).range!;
  const payload = ledger.lines.slice(located.version === "legacy" ? target.section.line_start : located.start - 1, located.end);
  const frame: FrameInput = { kind: "body", key: id, date, payload };
  let lines: string[];
  try {
    assertArchiveFrame(frame);
    lines = setArchivedPointer(rest, parse(rest), id, payloadSha(payload).slice(0, 16));
  } catch (error) {
    if (error instanceof AppendixRefusal) return { problem: error.message };
    return { problem: `#${id}'s kept body cannot become an archive frame: ${(error as Error).message}` };
  }
  const freed = reserved && freedIdsWithArchiveFacts(ledger, parse(lines), reserved());
  if (freed) return { problem: `moving #${id}'s kept body out would free ids it reserves by reference (${freed})` };
  return { lines, frame, target };
}

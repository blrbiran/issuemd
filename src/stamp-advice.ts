import { readArchiveFor } from "./archive-file.js";
import { bodyBlocksFor } from "./document-index.js";
import { maxStampSeq } from "./round-stamps.js";
import { archiveInventory as discoverArchives, archivedPointers, inPlaceMarkers, parseLedger } from "./ledger.js";

/**
 * The next round-stamp number for `id` (round 38 §8 R3, §9 Q6): one more than
 * every stamp on a rendered line of the open body, of the in-ledger evidence
 * frames `--move-evidence` wrote, and — only when the id has an archive
 * pointer — of the archive file's body and evidence frames for the id. A
 * missing archive file adds nothing; one that exists but cannot be read or
 * parsed means the number cannot be proven not to repeat, so the round is not
 * stamped (`skip`).
 *
 * It lives here rather than with the write verbs because cli.ts exports it and
 * the surface gate compares resolved signatures, not file layout (round 67).
 */
export function nextStampSeq(ledger: ReturnType<typeof parseLedger>, id: string, file: string): { seq: number } | { skip: string } {
  const lines = ledger.lines;
  let max = 0;
  for (const block of bodyBlocksFor(ledger, id)) {
    max = Math.max(max, maxStampSeq(lines.slice(block.line - 1, block.end)));
  }
  const appendices = discoverArchives(ledger).appendices;
  const inAppendix = (line: number) => appendices.some(({ line_start, line_end }) => line > line_start && line <= line_end);
  for (const section of ledger.sections) {
    if (section.level !== 3 || section.title !== `Evidence from Issue #${id}` || !inAppendix(section.line_start)) continue;
    const own = lines.slice(section.line_start, section.line_end);
    const open = own.findIndex((line) => /^(?:~{3,}|`{3,})[ \t]*$/u.test(line));
    if (open < 0) continue;
    const fence = own[open]!.trim();
    const close = own.findIndex((line, at) => at > open && line.trim() === fence);
    max = Math.max(max, maxStampSeq(own.slice(open + 1, close < 0 ? own.length : close)));
  }
  const pointed = archivedPointers(ledger).some((marker) => marker.kind === "body" && marker.id === id) ||
    inPlaceMarkers(ledger).some((marker) => marker.kind === "evidence" && marker.id === id && !marker.inKeptBody);
  if (!pointed) return { seq: max + 1 };
  const archive = readArchiveFor(file);
  if (archive.missing) return { seq: max + 1 };
  const name = archive.name ? `'${archive.name}'` : "the archive file";
  if (archive.problem || !archive.parsed) return { skip: `${name}: ${archive.problem ?? "unreadable"}` };
  if (archive.parsed.problems.length > 0 || archive.parsed.tornTail != null) {
    const first = archive.parsed.problems[0];
    return { skip: `${name} does not parse${first ? ` (L${first.line}: ${first.message})` : archive.parsed.tornTail != null ? ` (incomplete tail at L${archive.parsed.tornTail})` : ""}` };
  }
  for (const frame of archive.parsed.frames) {
    if (frame.key === id && (frame.kind === "body" || frame.kind === "evidence")) max = Math.max(max, maxStampSeq(frame.payload));
  }
  return { seq: max + 1 };
}

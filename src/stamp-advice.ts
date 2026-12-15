import { readArchiveFor, type ArchiveRead } from "./archive-file.js";
import { bodyBlocksFor } from "./document-index.js";
import { maxStampSeq } from "./round-stamps.js";
import { archiveInventory as discoverArchives, archivedPointers, inPlaceMarkers, lostRecordLines, lostRecordOwner, parseLedger } from "./ledger.js";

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
  return stampSequenceLookup(ledger, () => readArchiveFor(file))(id);
}

/** Index once per write; archive payloads are read only if a pointed issue needs a stamp. */
export function stampSequenceLookup(ledger: ReturnType<typeof parseLedger>, readArchive: () => ArchiveRead, proveFor?: string) {
  const { lines } = ledger;
  const evidence = new Map<string, typeof ledger.sections>();
  const appendices = discoverArchives(ledger).appendices;
  for (const section of ledger.sections) {
    if (section.level !== 3 || !appendices.some(({ line_start, line_end }) => section.line_start > line_start && section.line_start <= line_end)) continue;
    const id = /^Evidence from Issue #(.+)$/.exec(section.title)?.[1];
    if (id == null) continue;
    const owned = evidence.get(id) ?? [];
    owned.push(section);
    evidence.set(id, owned);
  }
  const references = [...archivedPointers(ledger).filter(({ kind }) => kind === "body"),
    ...inPlaceMarkers(ledger).filter(({ kind, inKeptBody }) => kind === "evidence" && !inKeptBody)];
  const pointers = new Set(references.map(({ id }) => id));
  let archived: Map<string, string[][]> | { skip: string } | undefined;
  const archivedSequences = () => {
    const archive = readArchive();
    const maxima = new Map<string, string[][]>();
    const name = archive.name ? `'${archive.name}'` : "the archive file";
    if (archive.missing) return proveFor === undefined ? maxima : { skip: `${name} is missing` };
    if (archive.problem || !archive.parsed) return { skip: `${name}: ${archive.problem ?? "unreadable"}` };
    if (archive.parsed.problems.length > 0 || archive.parsed.tornTail != null) {
      const first = archive.parsed.problems[0];
      return { skip: `${name} does not parse${first ? ` (L${first.line}: ${first.message})` : archive.parsed.tornTail != null ? ` (incomplete tail at L${archive.parsed.tornTail})` : ""}` };
    }
    if (proveFor !== undefined) {
      if (archive.parsed.duplicates !== 0) return { skip: `${name} contains physically duplicated frames` };
      const matches = new Map<string, number>();
      for (const { key, kind, sha256 } of archive.parsed.frames) {
        if (key !== proveFor) continue;
        const identity = `${kind}:${sha256.slice(0, 16)}`;
        matches.set(identity, (matches.get(identity) ?? 0) + 1);
      }
      const absent = references.find(({ id, kind, sha16 }) => id === proveFor && matches.get(`${kind}:${sha16}`) !== 1);
      if (absent) return { skip: `${name} has no unique ${absent.kind} frame for #${proveFor}` };
    }
    for (const { key, kind, payload } of archive.parsed.frames) {
      if (!pointers.has(key) || (kind !== "body" && kind !== "evidence")) continue;
      const own = maxima.get(key) ?? [];
      own.push(payload);
      maxima.set(key, own);
    }
    return maxima;
  };
  return (id: string): { seq: number } | { skip: string } => {
    let max = 0;
    for (const block of bodyBlocksFor(ledger, id)) max = Math.max(max, maxStampSeq(lines.slice(block.line - 1, block.end)));
    for (const section of evidence.get(id) ?? []) {
      const own = lines.slice(section.line_start, section.line_end);
      const open = own.findIndex((line) => /^(?:~{3,}|`{3,})[ \t]*$/u.test(line));
      if (open < 0) continue;
      const fence = own[open]!.trim();
      const close = own.findIndex((line, at) => at > open && line.trim() === fence);
      max = Math.max(max, maxStampSeq(own.slice(open + 1, close < 0 ? own.length : close)));
    }
    if (proveFor === id) {
      if (lostRecordLines(ledger).some((loss) => (loss.kind === "body" || loss.kind === "evidence") && lostRecordOwner(loss) === id)) {
        return { skip: `#${id} records archive loss; restore that history before copying a stamp` };
      }
      const owned = new Set<string>();
      for (const { kind, sha16, id: owner } of references) {
        if (owner !== id) continue;
        const key = `${kind}:${sha16}`;
        if (owned.has(key)) return { skip: `#${id} has duplicate archive claims` };
        owned.add(key);
      }
    }
    if (!pointers.has(id)) return { seq: max + 1 };
    archived ??= archivedSequences();
    if ("skip" in archived) return archived;
    for (const payload of archived.get(id) ?? []) max = Math.max(max, maxStampSeq(payload));
    return { seq: max + 1 };
  };
}

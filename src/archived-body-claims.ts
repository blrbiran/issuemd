import { archiveMasks, LOST_RECORD, parseArchivedMarker } from "./ledger.js";

const pointerShape = /^ {0,3}<!-- issuemd:archived(?:\b|$)/u;

/** Prove each visible nested evidence pointer in a verified archived body. */
export function resolveBodyEvidence<F>(owner: string, payload: string[], lookup: (owner: string, sha16: string) => F | undefined,
  strict: boolean): { frames: F[] } | { problem: string } {
  const frames: F[] = [];
  if (!payload.some((line) => line.startsWith("<!-- issuemd:archived ") || (strict && (pointerShape.test(line) || LOST_RECORD.test(line))))) return { frames };
  const { fenced, comments, rawHtml } = archiveMasks(payload);
  const nested = new Set<string>();
  for (const [at, text] of payload.entries()) {
    if (fenced[at] || comments[at] || rawHtml[at]) continue;
    if (strict && LOST_RECORD.test(text)) return { problem: `archive body #${owner} records archive loss; restore the evidence before exporting` };
    const pointer = parseArchivedMarker(text);
    if (!pointer) {
      if (strict && pointerShape.test(text)) return { problem: `archive body #${owner} has a malformed archive pointer` };
      continue;
    }
    const { kind, id, sha16 } = pointer;
    const target = kind === "evidence" && id === owner ? lookup(id, sha16) : undefined;
    if (nested.has(sha16) || target === undefined) {
      return { problem: `archive body #${owner} contains an unverifiable ${kind} pointer to #${id} (W278); repair it before expunging` };
    }
    nested.add(sha16);
    frames.push(target);
  }
  return { frames };
}

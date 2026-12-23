import type { FrameIdentity } from "./archive-file.js";
import { anySpelling, escapeRegExp, spellingsOf } from "./vocabulary.js";
const ARCHIVED_TEXT = new RegExp(String.raw`issuemd:archived|issuemd-evidence-|${[...spellingsOf((v) => v.lostRecordPrefix.replace(/[：:]\s*$/u, ""))].map(escapeRegExp).join("|")}`, "u");
import { parseCloseNotePointer } from "./record-pointer.js";
import { exactKey, frameIssueId } from "./issue-id.js";
import { archiveMasks, LOST_RECORD, parseArchivedMarker } from "./ledger.js";
import { bodyVisibility, fencedLines } from "./ledger-edit.js";
import { inlineCodeRangesInDocument } from "./scan.js";

export const generatedEvidenceDefinition = /^<a id="(issuemd-evidence-([1-9]\d*[a-z]?)(?:-[1-9]\d*)?)"><\/a>$/;
const generatedLink = anySpelling((v) => new RegExp(String.raw`^ {0,3}\*\*[^*\r\n]+\*\*${escapeRegExp(v.colon)} \[${escapeRegExp(v.evidenceLink)}\]\(#(issuemd-evidence-[\w-]+)\)$`));
const EVIDENCE_LINK_TEXTS = [...spellingsOf((v) => `[${v.evidenceLink}]`)];
const POINTER_PREFIX = /^ {0,3}<!-- issuemd:archived(?:\b|$)/u;
const identity = (kind: string, key: string, sha16: string) => `${kind}\0${key}\0${sha16}`;

/** A proof starts only at an actual visible link written by move-evidence. */
export function ownerLinks(lines: string[]): { anchor: string; offset: number }[] {
  const fenced = fencedLines(lines, true);
  const visible = bodyVisibility(lines, fenced);
  // The body view hides comments and raw HTML blocks alike.
  const hidden = lines.map((_, index) => fenced[index]! || visible.hidden[index]!);
  const code = inlineCodeRangesInDocument(visible.text, hidden);
  return lines.flatMap((line, offset) => {
    if (hidden[offset] || visible.text[offset] !== line) return [];
    const anchor = generatedLink.exec(line)?.[1];
    const linkAt = Math.max(...EVIDENCE_LINK_TEXTS.map((text) => line.lastIndexOf(text)));
    if (code.get(offset)?.some(([from, to]) => from <= linkAt && linkAt < to)) return [];
    return anchor ? [{ anchor, offset }] : [];
  });
}

export function evidenceFenceEnd(lines: readonly string[], opener: number, limit: number): number | { problem: string } {
  const fence = lines[opener] ?? "";
  if (!/^~{3,}$/u.test(fence)) return { problem: "the evidence fence is missing" };
  for (let close = opener + 1; close < limit; close++) {
    if (lines[close] === fence) {
      if (close > opener + 1) return close;
      break;
    }
    if (lines[close]!.includes(fence)) return { problem: "the evidence fence has an ambiguous closing line" };
  }
  return { problem: "the evidence fence has no provable payload and closing line" };
}

/** The content digest and the evidence graph answer separate questions. */
export function exportClosure(id: string, criteriaMoved: boolean) {
  const references = new Map<string, { kind: string; key: string }>();
  const frames = new Map<string, number>();
  const links = new Set<string>();
  const anchors = new Map<string, number>();
  let problem: string | undefined;
  let criteria = false;
  return {
    text(lines: string[], inBodyFrame: boolean) {
      if (!lines.some((line) => ARCHIVED_TEXT.test(line))) return;
      const masks = archiveMasks(lines);
      for (const [at, line] of lines.entries()) {
        if (masks.fenced[at] || masks.comments[at]) continue;
        const anchor = generatedEvidenceDefinition.exec(line);
        const heading = at + 2;
        if (!inBodyFrame && anchor?.[2] === id && lines[at + 1] === "" && lines[heading] === `### Evidence from Issue #${id}` &&
            !masks.rawHtml[heading] && !masks.comments[heading] && !masks.fenced[heading] && lines[heading + 1] === "" &&
            typeof evidenceFenceEnd(lines, heading + 2, lines.length) === "number") {
          anchors.set(anchor[1]!, (anchors.get(anchor[1]!) ?? 0) + 1);
        }
        if (masks.rawHtml[at]) continue;
        if (LOST_RECORD.test(line)) problem ??= "export evidence records a loss";
        if (!POINTER_PREFIX.test(line)) continue;
        const normal = parseArchivedMarker(line);
        const note = parseCloseNotePointer(line);
        const kind = normal?.kind ?? (note ? "close-note" : undefined);
        const key = normal?.id ?? note?.key;
        const sha16 = normal?.sha16 ?? note?.sha16;
        if (!kind || !key || !sha16) { problem ??= "malformed embedded archive pointer"; continue; }
        const owner = frameIssueId(kind, key);
        if (!owner || exactKey(owner) !== id || (inBodyFrame && kind !== "evidence")) {
          problem ??= "embedded archive pointer has an unproved owner or kind";
          continue;
        }
        criteria ||= kind === "criteria";
        references.set(identity(kind, key, sha16), { kind, key });
      }
      if (lines.some((line) => EVIDENCE_LINK_TEXTS.some((text) => line.includes(text)))) {
        for (const { anchor } of ownerLinks(lines)) links.add(anchor);
      }
    },
    frame({ kind, key, sha256 }: FrameIdentity) {
      const prefix = identity(kind, key, sha256.slice(0, 16));
      frames.set(prefix, (frames.get(prefix) ?? 0) + 1);
    },
    problem() {
      if (problem) return problem;
      if (criteriaMoved && !criteria) return "moved criteria has no export pointer";
      for (const [key, ref] of references) {
        if (frames.get(key) !== 1) return `embedded ${ref.kind} ${ref.key} frame is missing or ambiguous`;
      }
      for (const anchor of links) if (anchors.get(anchor) !== 1) return `generated evidence link #${anchor} has no unique export definition`;
      return undefined;
    },
  };
}

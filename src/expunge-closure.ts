import { compatibilityFrameIdentities, type FrameIdentity } from "./archive-file.js";
import { closedIssueArchiveSlotKey, verifyClosedIssueCatalogRoot } from "./closed-issue-archive-claims.js";
import { inventoryCloseNotes, parseCloseNotePointer } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { exactKey, frameIssueId } from "./issue-id.js";
import { archiveInventory, archiveMasks, htmlBlockLines, LOST_RECORD, parseArchivedMarker, parseLedger, prunableArchive } from "./ledger.js";
import { bodyVisibility, fencedLines } from "./ledger-edit.js";
import { inlineCodeRangesInDocument } from "./scan.js";

export const generatedEvidenceDefinition = /^<a id="(issuemd-evidence-([1-9]\d*[a-z]?)(?:-[1-9]\d*)?)"><\/a>$/;
const generatedLink = /^ {0,3}\*\*[^*\r\n]+\*\*： \[移动证据\]\(#(issuemd-evidence-[\w-]+)\)$/;
const POINTER_PREFIX = /^ {0,3}<!-- issuemd:archived(?:\b|$)/u;
const identity = (kind: string, key: string, sha16: string) => `${kind}\0${key}\0${sha16}`;

/** A proof starts only at an actual visible link written by move-evidence. */
export function ownerLinks(lines: string[]): { anchor: string; offset: number }[] {
  const fenced = fencedLines(lines, true);
  const visible = bodyVisibility(lines, fenced);
  const html = htmlBlockLines(visible.text, fenced, visible.hidden, false);
  const hidden = html.map((isHtml, index) => isHtml || fenced[index]! || visible.hidden[index]!);
  const code = inlineCodeRangesInDocument(visible.text, hidden);
  return lines.flatMap((line, offset) => {
    if (hidden[offset] || visible.text[offset] !== line) return [];
    const anchor = generatedLink.exec(line)?.[1];
    const linkAt = line.lastIndexOf("[移动证据]");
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
  const references = new Map<string, { kind: string; key: string; sha16: string; count: number }>();
  const frames = new Map<string, number>();
  const links = new Set<string>();
  const anchors = new Map<string, number>();
  let problem: string | undefined;
  let criteria = false;
  return {
    text(lines: string[], inBodyFrame: boolean) {
      if (!lines.some((line) => /issuemd:archived|issuemd-evidence-|外移内容已丢失/u.test(line))) return;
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
        const keyOf = identity(kind, key, sha16);
        const previous = references.get(keyOf);
        if (previous) previous.count++;
        else references.set(keyOf, { kind, key, sha16, count: 1 });
      }
      this.bodyLinks(lines);
    },
    bodyLinks(lines: string[]) {
      if (lines.some((line) => line.includes("[移动证据]"))) {
        for (const { anchor } of ownerLinks(lines)) links.add(anchor);
      }
    },
    references: () => references.values(),
    frame({ kind, key, sha256 }: FrameIdentity) {
      const prefix = identity(kind, key, sha256.slice(0, 16));
      frames.set(prefix, (frames.get(prefix) ?? 0) + 1);
    },
    problem(catalog?: { hasCriteria: boolean }) {
      if (problem) return problem;
      if (criteriaMoved && !criteria && !catalog?.hasCriteria) return "moved criteria has no export pointer";
      for (const [key, ref] of references) {
        if (frames.get(key) !== 1) return `embedded ${ref.kind} ${ref.key} frame is missing or ambiguous`;
      }
      for (const anchor of links) if (anchors.get(anchor) !== 1) return `generated evidence link #${anchor} has no unique export definition`;
      if (catalog) for (const anchor of anchors.keys()) if (!links.has(anchor)) return `export evidence definition #${anchor} has no owner-body link`;
      return undefined;
    },
  };
}

export type CatalogExportFrame = FrameIdentity & { payload?: string[] };
export type CatalogExportRoot = { id: string; sha256: string; line: number };

/** Only already-verified catalog notes can resolve an inline note's missing target. */
export function unprovedExportNoteProblems(notes: ReturnType<typeof inventoryCloseNotes>, catalogKeys: ReadonlySet<string>) {
  if (!catalogKeys.size) return notes.problems;
  const resolvedLines = new Set([...notes.notes, ...notes.archived].flatMap(({ line, supersedes, supersedesInvalid }) =>
    supersedesInvalid && supersedes && catalogKeys.has(supersedes) ? [line] : []));
  return notes.problems.filter(({ line }) => !resolvedLines.has(line));
}

/** View the authenticated embedded envelopes as a descriptor of their own.
 * The stream only buffers payloads used by the shared root/record verifier. */
export function catalogExportProblem(root: CatalogExportRoot, frames: readonly CatalogExportFrame[], inline: readonly string[][],
  closure: ReturnType<typeof exportClosure>): string | undefined {
  const { id } = root;
  const indexed = compatibilityFrameIdentities(frames);
  // The scanner rejects every repeated physical identity before making this view.
  const archive = {
    exact(kind: string, key: string, sha256: string) {
      const found = indexed.exact(kind, key, sha256);
      return found && { meta: found.meta, count: 1 };
    },
    prefix: indexed.prefix,
    loadPayload: (frame: CatalogExportFrame) => frame.payload,
  };
  const legacySlots = new Map<string, number>();
  const claimed = new Set<CatalogExportFrame>();
  const legacy = ({ kind, key, sha16 }: { kind: string; key: string; sha16: string }) => {
    const matches = indexed.prefix(kind, key, sha16);
    return matches.length === 1 ? matches[0]!.meta : undefined;
  };
  // Feed a legacy archived body's nested evidence into the old closure fold.
  // A catalog body's links are bound by the root verifier instead.
  for (const ref of [...closure.references()]) {
    if (ref.kind === "body") {
      const body = legacy(ref)?.payload;
      if (body) closure.text(body, true);
    }
  }
  for (const ref of closure.references()) {
    const frame = legacy(ref);
    if (!frame) return `embedded ${ref.kind} ${ref.key} frame is missing or ambiguous`;
    claimed.add(frame);
    const slot = closedIssueArchiveSlotKey(ref.kind, ref.key, ref.sha16);
    if (ref.count !== 1 || legacySlots.has(slot)) return `embedded ${ref.kind} ${ref.key} has competing export slots`;
    legacySlots.set(slot, 1);
  }

  // Project the already-proven singleton row for the existing appendix parsers.
  // Chunk boundaries keep disjoint original source spans disjoint here too.
  const appendix = inline.length ? parseLedger([
    "# Export attachment inventory", "", "## 索引", "", "## 已关闭", "",
    "| # | 状态 | P | 摘要 | 判据 |", "| --- | --- | --- | --- | --- |", `| ${id} | 已修 | | Exported issue | |`, "", "## 正文", "", "## 附录", "",
    ...inline.flatMap((lines) => [...lines, "", "### Export chunk boundary", ""]),
  ].join("\n")) : undefined;
  const bodies = appendix ? archiveInventory(appendix).archives : [];
  if (appendix && (bodies.some((body) => body.id !== id) || bodies.length && prunableArchive(appendix, id).refusal)) return "export contains an unproved kept body";
  const records = appendix && inventoryCriteriaItemsRecords(appendix);
  if (records && (records.problems.length || records.records.some((item) => item.id !== id))) return "export contains an unproved inline criteria record";
  const notes = appendix && inventoryCloseNotes(appendix, {
    find(kind, key, sha16) {
      const payload = legacy({ kind, key, sha16 })?.payload;
      return payload ? { frame: { payload } } : { missing: true };
    },
  });
  if (notes && (notes.unreadable.length || [...notes.notes, ...notes.pointers].some((note) => note.id !== id))) return "export contains an unproved inline close note";
  const catalog = verifyClosedIssueCatalogRoot(root, archive, {
    state: "closed", legacySlots, hasKeptBody: bodies.length > 0, criteriaRecord: !!records && records.records.length > 0,
    notes: notes ? [...notes.notes, ...notes.archived] : undefined,
  });
  if ("problem" in catalog) return catalog.problem;
  if (notes && unprovedExportNoteProblems(notes, new Set(catalog.notes.map(({ key }) => key))).length) return "export contains an unproved close note history";
  for (const node of catalog.nodes) claimed.add(node);
  for (const member of catalog.members) {
    claimed.add(member);
    if (member.kind === "body" && member.payload) closure.bodyLinks(member.payload);
  }
  if (claimed.size !== frames.length) return "export contains unclaimed catalog controls or payloads";
  return closure.problem({ hasCriteria: catalog.criteria !== undefined });
}

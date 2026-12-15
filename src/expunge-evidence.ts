import { isRetirementControl } from "./section-retirement-proof.js";
import { frameIdentityKey, indexFrameLookup, type FrameIdentity } from "./archive-file.js";
import { reliedPointers } from "./archive-edit-plans.js";
import { archiveInventory, archivedPointers, evidenceHeadingId, locateArchivePayload, prunableArchive, type parseLedger } from "./ledger.js";
import { evidenceFenceEnd, generatedEvidenceDefinition as definition, ownerLinks } from "./expunge-closure.js";
export { ownerLinks };

type Ledger = ReturnType<typeof parseLedger>;
type Range = { start: number; end: number };
type Owned = { id: string; range: Range };
type Evidence = Owned & { anchor: string; heading: number };

export type ExpungeArchive<F extends FrameIdentity> = {
  frames: readonly F[];
  load(frame: F): string[];
  physicalCount?(frame: F): number;
  problem?: string;
};

const refuse = ({ id, heading }: Evidence, reason: string) => `#${id} has moved evidence at L${heading}; ${reason}. Keep the row and review its evidence`;

/** Only the literal envelope written by move-evidence is eligible to move. */
export function evidenceRanges(ledger: Ledger, selected: ReadonlySet<string>): Evidence[] | string {
  const { appendices, masks } = archiveInventory(ledger);
  const lines = ledger.lines;
  const out: Evidence[] = [];
  let appendixAt = 0;
  for (const section of ledger.sections) {
    if (section.level !== 3) continue;
    const heading = section.line_start;
    const at = heading - 1;
    const id = evidenceHeadingId(lines[at]!);
    if (!id || !selected.has(id) || masks.fenced[at] || masks.comments[at] || masks.rawHtml[at]) continue;
    while (appendices[appendixAt] && appendices[appendixAt]!.line_end < heading) appendixAt++;
    const appendix = appendices[appendixAt];
    if (!appendix || heading <= appendix.line_start) continue;
    const match = definition.exec(lines[at - 2] ?? "");
    const open = lines[at + 2] ?? "";
    const item: Evidence = { id, anchor: match?.[1] ?? "", heading, range: { start: heading - 2, end: heading } };
    if (appendices.length !== 1 || heading - 2 <= appendix.line_start || match?.[2] !== id ||
        masks.fenced[at - 2] || masks.comments[at - 2] || lines[at - 1] !== "" ||
        lines[at] !== `### Evidence from Issue #${id}` || lines[at + 1] !== "" || !/^~{3,}$/.test(open)) {
      return refuse(item, "the generated anchor, heading or fence does not match its owner");
    }
    const limit = Math.min(section.line_end, appendix.line_end);
    const close = evidenceFenceEnd(lines, at + 2, limit);
    if (typeof close !== "number") return refuse(item, close.problem);
    for (let next = close + 1; next < limit; next++) {
      if (lines[next]!.trim() === "") continue;
      // The anchor introducing the next generated H3 precedes that heading,
      // so the generic section scanner leaves it at the end of this section.
      const neighbour = definition.exec(lines[next]!);
      if (next + 2 === limit && neighbour && lines[next + 1] === "" &&
          lines[next + 2] === `### Evidence from Issue #${neighbour[2]}`) continue;
      return refuse(item, "there is unowned text after the evidence fence");
    }
    item.range.end = close + 1;
    out.push(item);
  }
  return out;
}

export function decodeEvidenceAnchorLine(line: string): string {
  // Markdown decodes entities before the renderer interprets the URI fragment.
  const entities = line.replace(/\\(?=[#_-])/g, "").replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));?|&(percnt|num);/gi, (match, hex, decimal, named) => {
    if (named) return named.toLowerCase() === "percnt" ? "%" : "#";
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code < 128 ? String.fromCharCode(code) : match;
  });
  return entities.replace(/%([\da-f]{2})/gi, (match, hex) => {
    const code = parseInt(hex, 16);
    return code > 0 && code < 128 ? String.fromCharCode(code) : match;
  });
}

/** Literal and commonly escaped forms count as possible references, even in historical frames. */
export function possibleAnchors(line: string): Iterable<string> {
  if (!line.includes("issuemd") && !line.includes("%") && !line.includes("&")) return [];
  return new Set([...decodeEvidenceAnchorLine(line).matchAll(/issuemd-evidence-[1-9]\d*[a-z]?(?:-[1-9]\d*)?/g)].map(([anchor]) => anchor));
}

export function expungeEvidence<F extends FrameIdentity>(ledger: Ledger, selected: ReadonlySet<string>, archive: ExpungeArchive<F>,
  catalogBodies?: ReadonlyMap<string, FrameIdentity>): Owned[] | string {
  if (!ledger.lines.some((line) => line.includes("### Evidence from Issue #"))) return [];
  const evidence = evidenceRanges(ledger, selected);
  if (typeof evidence === "string" || evidence.length === 0) return evidence;
  const byAnchor = new Map(evidence.map((item) => [item.anchor, item]));
  if (byAnchor.size !== evidence.length) return refuse(evidence[0]!, "an evidence anchor has more than one definition");
  const pointers = reliedPointers(ledger);
  if (archive.problem) return refuse(evidence[0]!, "the archive cannot be verified");
  const { frames, load } = archive;
  const lookup = indexFrameLookup({ frames });
  for (const pointer of pointers) {
    if (!("frame" in lookup(pointer.kind, pointer.id, pointer.sha16))) {
      return refuse(evidence[0]!, `archive pointer ${pointer.kind} ${pointer.id} cannot be verified`);
    }
  }
  const bodyClaims = new Map<string, number>();
  for (const pointer of pointers) if (pointer.kind === "body" && selected.has(pointer.id)) {
    bodyClaims.set(pointer.id, (bodyClaims.get(pointer.id) ?? 0) + 1);
  }
  const archivedBodies = new Map<string, F>();
  for (const pointer of archivedPointers(ledger)) {
    if (pointer.kind !== "body" || !selected.has(pointer.id)) continue;
    const match = lookup(pointer.kind, pointer.id, pointer.sha16);
    if (!("frame" in match) || bodyClaims.get(pointer.id) !== 1) {
      return refuse(evidence[0]!, `#${pointer.id} has ambiguous closed-body pointers`);
    }
    archivedBodies.set(pointer.id, match.frame);
  }
  if (catalogBodies?.size) for (const frame of frames) {
    const catalogBody = catalogBodies.get(frame.key);
    if (!catalogBody || frameIdentityKey(catalogBody) !== frameIdentityKey(frame)) continue;
    if (archivedBodies.has(frame.key)) return refuse(evidence[0]!, `#${frame.key} has ambiguous closed-body pointers`);
    archivedBodies.set(frame.key, frame);
  }
  const kept = archiveInventory(ledger).archives;
  const owners = new Set(evidence.map((item) => item.id));
  const found = new Set<string>();
  const liveLinks = new Map<number, string>();
  const frameLinks = new Map<F, Map<number, string>>();
  for (const id of owners) {
    const own = kept.filter((item) => item.id === id);
    const archived = archivedBodies.get(id);
    if (own.length > 0) {
      const range = locateArchivePayload(ledger, own[0]!.section).range;
      if (archived || own.length !== 1 || !range || prunableArchive(ledger, id).refusal) {
        return refuse(evidence.find((item) => item.id === id)!, "the kept body could not be proved exclusive");
      }
      for (const { anchor, offset } of ownerLinks(ledger.lines.slice(range.start - 1, range.end))) {
        if (byAnchor.get(anchor)?.id !== id) continue;
        liveLinks.set(range.start - 1 + offset, anchor);
        found.add(anchor);
      }
    } else if (archived) {
      const links = new Map<number, string>();
      for (const { anchor, offset } of ownerLinks(load(archived))) {
        if (byAnchor.get(anchor)?.id !== id) continue;
        links.set(offset, anchor);
        found.add(anchor);
      }
      frameLinks.set(archived, links);
    }
  }
  for (const item of evidence) {
    if (!found.has(item.anchor)) return refuse(item, "no verified owner-body link proves that it can move");
  }
  for (const [index, line] of ledger.lines.entries()) {
    for (const anchor of possibleAnchors(line)) {
      const item = byAnchor.get(anchor);
      if (item && index + 1 !== item.range.start && liveLinks.get(index) !== anchor) {
        return refuse(item, `another definition or reference at L${index + 1} prevents an exclusive move`);
      }
    }
  }
  for (const frame of frames) {
    const links = frameLinks.get(frame);
    const payload = load(frame);
    if (isRetirementControl(frame, payload)) continue;
    for (const [index, line] of payload.entries()) {
      for (const anchor of possibleAnchors(line)) {
        const item = byAnchor.get(anchor);
        if (item && links?.get(index) !== anchor) return refuse(item, `another reference in archive ${frame.kind} ${frame.key} prevents an exclusive move`);
      }
    }
  }
  return evidence.map(({ id, range }) => ({ id, range }));
}

import { indexFrameLookup, type ArchiveRead, type Frame } from "./archive-file.js";
import { reliedPointers } from "./archive-edit-plans.js";
import { archiveInventory, archivedPointers, evidenceHeadingId, htmlBlockLines, locateArchivePayload, prunableArchive, type parseLedger } from "./ledger.js";
import { bodyVisibility, fencedLines } from "./ledger-edit.js";
import { inlineCodeRangesInDocument } from "./scan.js";

type Ledger = ReturnType<typeof parseLedger>;
type Range = { start: number; end: number };
type Owned = { id: string; range: Range };
type Evidence = Owned & { anchor: string; heading: number };

const definition = /^<a id="(issuemd-evidence-([1-9]\d*[a-z]?)(?:-[1-9]\d*)?)"><\/a>$/;
const generatedLink = /^ {0,3}\*\*[^*\r\n]+\*\*： \[移动证据\]\(#(issuemd-evidence-[\w-]+)\)$/;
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
    let close = at + 3;
    for (; close < limit && lines[close] !== open; close++) {
      if (lines[close]!.includes(open)) return refuse(item, "the evidence fence has an ambiguous closing line");
    }
    if (close === at + 3 || close >= limit) return refuse(item, "the evidence fence has no provable payload and closing line");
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

export function expungeEvidence(ledger: Ledger, selected: ReadonlySet<string>, readArchive: () => ArchiveRead): Owned[] | string {
  if (!ledger.lines.some((line) => line.includes("### Evidence from Issue #"))) return [];
  const evidence = evidenceRanges(ledger, selected);
  if (typeof evidence === "string" || evidence.length === 0) return evidence;
  const byAnchor = new Map(evidence.map((item) => [item.anchor, item]));
  if (byAnchor.size !== evidence.length) return refuse(evidence[0]!, "an evidence anchor has more than one definition");
  const archive = readArchive();
  const pointers = reliedPointers(ledger);
  if ((!archive.missing && (!archive.parsed || archive.problem)) || archive.parsed?.problems.length || archive.parsed?.tornTail != null) {
    return refuse(evidence[0]!, "the archive cannot be verified");
  }
  const frames = archive.parsed?.frames ?? [];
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
  const archivedBodies = new Map<string, Frame>();
  for (const pointer of archivedPointers(ledger)) {
    if (pointer.kind !== "body" || !selected.has(pointer.id)) continue;
    const match = lookup(pointer.kind, pointer.id, pointer.sha16);
    if (!("frame" in match) || bodyClaims.get(pointer.id) !== 1) {
      return refuse(evidence[0]!, `#${pointer.id} has ambiguous closed-body pointers`);
    }
    archivedBodies.set(pointer.id, match.frame);
  }
  const kept = archiveInventory(ledger).archives;
  const owners = new Set(evidence.map((item) => item.id));
  const found = new Set<string>();
  const liveLinks = new Map<number, string>();
  const frameLinks = new Map<Frame, Map<number, string>>();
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
      for (const { anchor, offset } of ownerLinks(archived.payload)) {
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
    for (const [index, line] of frame.payload.entries()) {
      for (const anchor of possibleAnchors(line)) {
        const item = byAnchor.get(anchor);
        if (item && links?.get(index) !== anchor) return refuse(item, `another reference in archive ${frame.kind} ${frame.key} prevents an exclusive move`);
      }
    }
  }
  return evidence.map(({ id, range }) => ({ id, range }));
}

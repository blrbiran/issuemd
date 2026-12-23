import { noteProjection } from "./ledger-facts.js";
import { bothSpellings } from "./vocabulary.js";
import { frameIdentityKey, type FrameIdentities } from "./archive-file.js";
import {
  isAutoMarker, archiveMarkerScope, isCoreSectionTitle, hasPointerLabel, inPlaceMarkers, inPlacePointerLabels,
  isTableSection, parseArchivedMarker, physicalSectionLayout, sectionOwners, type parseLedger,
} from "./ledger.js";
import { lowerBound, sectionSpan, type LineSpan } from "./sections.js";

export const MANAGED_APPENDIX_H3 = new RegExp(String.raw`^(?:Evidence from Issue #|(?:${bothSpellings((v) => v.closeNote)}|${bothSpellings((v) => v.criteriaRecord)})(?=[\s#（(]|$)|#[1-9]\d*[a-z]?\b.*(?:${bothSpellings((v) => v.keptBodySuffix)})$)`, "u");
const blank = (text: string) => /^[ \t]*$/.test(text);

type Ledger = ReturnType<typeof parseLedger>;
type Boundary = {
  line: number;
  raw: string;
  title: string;
  level: number;
  ordinal: number;
  /** Exclusive next-heading/EOF bound before strict footer clipping. */
  physicalEnd: number;
  span: LineSpan;
  appendix?: Boundary;
  managed?: true;
};
type Pointer = {
  key: string;
  sha16: string;
  line: number;
  labelLine?: number;
  owner?: Boundary;
  status: "whole" | "legacy" | "frozen";
  reason?: string;
};

type LegacyPointer = {
  key: string;
  sha16: string;
  line: number;
  labelLine?: number;
  owner?: { line: number; level: number; title: string };
  misplaced: boolean;
};

type SectionPositions = {
  boundaries: readonly Boundary[];
  ordinaryHeadings: readonly Boundary[];
  ownerAt(line: number): Boundary | undefined;
};
export type SectionClaimInventory = SectionPositions & {
  pointers: readonly Pointer[];
  legacyByLine: ReadonlyMap<number, LegacyPointer>;
  legacyByOwner: ReadonlyMap<number, readonly LegacyPointer[]>;
};

const positionsCache = new WeakMap<readonly string[], SectionPositions>();
const claimsCache = new WeakMap<readonly string[], SectionClaimInventory>();
const atLine = ({ line }: { line: number }) => line;

/** Keep managed boundaries in the range walk and filter them only for selection. */
export function sectionPositions(ledger: Ledger): SectionPositions {
  const { lines } = ledger;
  const cached = positionsCache.get(lines);
  if (cached) return cached;
  noteProjection("sectionPositions");
  const { sections } = physicalSectionLayout(ledger);
  const { inPayload, inventory: { masks } } = archiveMarkerScope(ledger);
  const ordinals = new Map<string, number>();
  const boundaries: Boundary[] = [];
  let appendix: Boundary | undefined;
  let footer: number | undefined;
  for (const section of sections) {
    const { title, level, line_start: line } = section;
    if (level > 3) continue;
    if (level <= 2) {
      appendix = undefined;
      footer = undefined;
    }
    const raw = lines[line - 1]!;
    const ordinal = (ordinals.get(raw) ?? 0) + 1;
    ordinals.set(raw, ordinal);
    const span = sectionSpan(section);
    const physicalEnd = span.end;
    if (level === 3 && footer !== undefined && line < footer) span.end = Math.min(span.end, footer);
    const boundary: Boundary = { line, raw, level, title, ordinal, physicalEnd, span, ...(appendix && { appendix }) };
    if (appendix && level === 3 && MANAGED_APPENDIX_H3.test(title)) boundary.managed = true;
    boundaries.push(boundary);
    if (section.role === "appendix") {
      appendix = boundary;
      let last = span.end - 1;
      while (last > line && blank(lines[last - 1]!)) last--;
      if (last > line && isAutoMarker(lines, masks, last) && !inPayload(last)) footer = last;
    }
  }

  // An H3 under any structural 附录 is an appendix section; how many 附录
  // there are is the write gate's question (W266, round 14 §2.1).
  const cuts = boundaries.filter(({ level, appendix }) => level <= 2 || appendix);
  const ordinary = (heading: Boundary) => !heading.managed &&
    (heading.level === 2 || (heading.level === 3 && heading.appendix));
  const ownerAt = (line: number) => {
    const heading = cuts[lowerBound(cuts, line, atLine) - 1];
    if (!heading || line >= heading.span.end || !ordinary(heading) || inPayload(line)) return undefined;
    if (heading.level === 2 && (isCoreSectionTitle(heading.title) || isTableSection(heading.title))) return undefined;
    return heading;
  };
  const positions = { boundaries, ordinaryHeadings: boundaries.filter(ordinary), ownerAt };
  positionsCache.set(lines, positions);
  return positions;
}

/** Ledger-only facts. Frame resolution and layout eligibility are separate consumers. */
export function sectionClaimInventory(ledger: Ledger): SectionClaimInventory {
  const cached = claimsCache.get(ledger.lines);
  if (cached) return cached;
  noteProjection("sectionClaims");
  const positions = sectionPositions(ledger);
  const layout = physicalSectionLayout(ledger);
  const { lines } = ledger;
  const { hidden, inPayload } = archiveMarkerScope(ledger);
  const literal = (line: number) => hidden(line) || layout.inlineCode.get(line - 1)?.[0]?.[0] === 0;
  const uncertainAt = (line: number) => {
    const range = layout.uncertain[lowerBound(layout.uncertain, line + 1, ({ start }) => start) - 1];
    return range && line < range.end ? `kept-body extent is uncertain (${range.reason})` : undefined;
  };
  const pointers: Pointer[] = [];
  let headingIndex = 0;
  for (const [index, text] of lines.entries()) {
    if (!text.startsWith("<!-- issuemd:archived kind=section ")) continue;
    const marker = parseArchivedMarker(text);
    if (!marker) continue;
    const line = index + 1;
    const { id: key, sha16 } = marker;
    while (headingIndex < layout.sections.length && layout.sections[headingIndex]!.line_start < line) headingIndex++;
    const uncertainty = uncertainAt(line);
    if (!uncertainty && inPayload(line)) {
      pointers.push({ key, sha16, line, status: "frozen", reason: "inside a protected payload" });
      continue;
    }
    if (literal(line)) continue;
    const owner = positions.ownerAt(line);
    const previous = pointers.at(-1);
    const labelLine = hasPointerLabel(lines, line) && !literal(line - 1) && positions.ownerAt(line - 1) === owner
      ? line - 1
      : previous?.status === "whole" && previous.line === line - 1 && previous.key === key && previous.owner === owner
        ? previous.labelLine : undefined;
    const nearest = layout.sections[headingIndex - 1];
    const reason = uncertainty ?? (!owner ? "no ordinary section owner"
      : owner.level === 3 && nearest && nearest.level > 3 ? "inside a child heading"
        : labelLine === undefined ? "no adjacent visible label in the same section" : undefined);
    pointers.push(reason ? { key, sha16, line, owner, status: "legacy", reason }
      : { key, sha16, line, owner, labelLine, status: "whole" });
  }
  const inventory = {
    ...positions, pointers,
    get legacyByLine() { return legacySectionInventory(ledger).byLine; },
    get legacyByOwner() { return legacySectionInventory(ledger).byOwner; },
  };
  claimsCache.set(lines, inventory);
  return inventory;
}

const legacyCache = new WeakMap<readonly string[], { byLine: Map<number, LegacyPointer>; byOwner: Map<number, LegacyPointer[]> }>();
/** Compatibility diagnostics need no strict physical-position pass. */
export function legacySectionInventory(ledger: Ledger) {
  const cached = legacyCache.get(ledger.lines);
  if (cached) return cached;
  const byLine = new Map<number, LegacyPointer>();
  const byOwner = new Map<number, LegacyPointer[]>();
  const projection = { byLine, byOwner };
  legacyCache.set(ledger.lines, projection);
  const pointers = inPlaceMarkers(ledger).filter((marker) => marker.kind === "section" && !marker.inKeptBody);
  if (!pointers.length) return projection;
  const ownerAt = sectionOwners(ledger);
  const labels = inPlacePointerLabels(ledger);
  for (const marker of pointers) {
    const { line, id: key, sha16 } = marker;
    const owner = ownerAt(line);
    const misplaced = !owner || (owner.level === 2 && (isCoreSectionTitle(owner.title) || isTableSection(owner.title)));
    const entry = { key, sha16, line, labelLine: labels.get(line), owner, misplaced };
    byLine.set(line, entry);
    if (!owner) continue;
    const group = byOwner.get(owner.line);
    if (group) group.push(entry);
    else byOwner.set(owner.line, [entry]);
  }
  return projection;
}

/** Historical reveal/restore and diagnostics can still use incomplete blocks. */
export function legacySectionPointers(ledger: Ledger, ownerLine: number): readonly LegacyPointer[] {
  return legacySectionInventory(ledger).byOwner.get(ownerLine) ?? [];
}

/** Every whole pointer that names exactly one archived frame, by that frame. */
export function sectionClaimants(inventory: SectionClaimInventory, identities: FrameIdentities): Map<string, Pointer[]> {
  const claimants = new Map<string, Pointer[]>();
  for (const pointer of inventory.pointers) {
    if (pointer.status !== "whole") continue;
    const matches = identities.prefix("section", pointer.key, pointer.sha16);
    if (matches.length !== 1) continue;
    const exact = frameIdentityKey(matches[0]!.meta);
    const group = claimants.get(exact);
    if (group) group.push(pointer);
    else claimants.set(exact, [pointer]);
  }
  return claimants;
}

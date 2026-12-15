import {
  APPENDIX_AUTO, CORE_SECTIONS, archiveMarkerScope, hasPointerLabel, inPlaceMarkers, inPlacePointerLabels,
  isTableSection, parseArchivedMarker, physicalSectionLayout, sectionOwners, type parseLedger,
} from "./ledger.js";
import { lowerBound, sectionSpan, type LineSpan } from "./sections.js";

export const MANAGED_APPENDIX_H3 = /^(?:Evidence from Issue #|关闭复核记录(?=[\s#（(]|$)|关闭判据记录(?=[\s#（(]|$)|#[1-9]\d*[a-z]?\b.*（已关闭，正文保留）$)/u;
const RETIREMENT = /^### 已退休小节 <!-- issuemd:section-retired:v1 key=(s-[0-9a-f]{12}) sha256=([0-9a-f]{64}) -->$/u;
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
  managed?: "retired" | "appendix";
};
type Problem = { line: number; reason: string };
type Slot = {
  line: number;
  raw: string;
  span: LineSpan;
  previous?: Boundary;
  next?: Boundary;
  appendix?: Boundary;
  identity?: { key: string; sha256: string };
  problem?: Problem;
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

type SectionPositions = {
  boundaries: readonly Boundary[];
  appendices: readonly Boundary[];
  ordinaryHeadings: readonly Boundary[];
  ownerAt(line: number): Boundary | undefined;
};
export type SectionClaimInventory = SectionPositions & {
  pointers: readonly Pointer[];
  slots: readonly Slot[];
};

const positionsCache = new WeakMap<readonly string[], SectionPositions>();
const claimsCache = new WeakMap<readonly string[], SectionClaimInventory>();
const atLine = ({ line }: { line: number }) => line;

/** Keep managed boundaries in the range walk and filter them only for selection. */
export function sectionPositions(ledger: Ledger): SectionPositions {
  const { lines } = ledger;
  const cached = positionsCache.get(lines);
  if (cached) return cached;
  const { sections, managedSlots } = physicalSectionLayout(ledger);
  const { hidden, inPayload } = archiveMarkerScope(ledger);
  const ordinals = new Map<string, number>();
  const boundaries: Boundary[] = [];
  const appendices: Boundary[] = [];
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
    if (managedSlots.has(line)) boundary.managed = "retired";
    else if (appendix && level === 3 && MANAGED_APPENDIX_H3.test(title)) boundary.managed = "appendix";
    boundaries.push(boundary);
    if (level === 2 && title === "附录") {
      appendix = boundary;
      appendices.push(boundary);
      let last = span.end - 1;
      while (last > line && blank(lines[last - 1]!)) last--;
      if (last > line && lines[last - 1] === APPENDIX_AUTO && !hidden(last) && !inPayload(last)) footer = last;
    }
  }

  const cuts = boundaries.filter(({ level, appendix }) => level <= 2 || (appendices.length === 1 && appendix));
  const ordinary = (heading: Boundary) => !heading.managed &&
    (heading.level === 2 || (heading.level === 3 && appendices.length === 1 && heading.appendix));
  const ownerAt = (line: number) => {
    const heading = cuts[lowerBound(cuts, line, atLine) - 1];
    if (!heading || line >= heading.span.end || !ordinary(heading) || inPayload(line)) return undefined;
    if (heading.level === 2 && (CORE_SECTIONS.has(heading.title) || isTableSection(heading.title))) return undefined;
    return heading;
  };
  const positions = { boundaries, appendices, ordinaryHeadings: boundaries.filter(ordinary), ownerAt };
  positionsCache.set(lines, positions);
  return positions;
}

/** Ledger-only facts. Frame resolution and layout eligibility are separate consumers. */
export function sectionClaimInventory(ledger: Ledger): SectionClaimInventory {
  const cached = claimsCache.get(ledger.lines);
  if (cached) return cached;
  const positions = sectionPositions(ledger);
  const layout = physicalSectionLayout(ledger);
  const { lines } = ledger;
  const { hidden, inPayload } = archiveMarkerScope(ledger);
  const literal = (line: number) => hidden(line) || layout.inlineCode.get(line - 1)?.[0]?.[0] === 0;
  const uncertainAt = (line: number) => {
    const range = layout.uncertain[lowerBound(layout.uncertain, line + 1, ({ start }) => start) - 1];
    return range && line < range.end ? `kept-body extent is uncertain (${range.reason})` : undefined;
  };
  const slots: Slot[] = [];
  positions.boundaries.forEach((boundary, index) => {
    if (boundary.managed !== "retired") return;
    const { line, raw, span, appendix } = boundary;
    const previous = positions.boundaries[index - 1];
    const next = positions.boundaries[index + 1];
    const record: Slot = { line, raw, span, previous, next, appendix };
    const marker = RETIREMENT.exec(raw);
    const uncertainty = uncertainAt(line);
    if (uncertainty) record.problem = { line, reason: uncertainty };
    else if (!appendix || positions.appendices.length !== 1) {
      record.problem = { line, reason: "section retirement marker needs one visible ## 附录" };
    } else if (!marker) {
      record.problem = { line, reason: "malformed or unsupported section retirement marker" };
    } else {
      for (let at = line + 1; at < span.end; at++) {
        if (blank(lines[at - 1]!)) continue;
        record.problem = { line: at, reason: "section retirement slot contains additional content" };
        break;
      }
      if (!record.problem) record.identity = { key: marker[1]!, sha256: marker[2]! };
    }
    slots.push(record);
  });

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
  const inventory = { ...positions, pointers, slots };
  claimsCache.set(lines, inventory);
  return inventory;
}

/** Historical reveal/restore and diagnostics can still use incomplete blocks. */
const legacyCache = new WeakMap<readonly string[], ReadonlyMap<number, { key: string; sha16: string; line: number; labelLine?: number }[]>>();
export function legacySectionPointers(ledger: Ledger, ownerLine: number) {
  let result = legacyCache.get(ledger.lines);
  if (!result) {
    const byOwner = new Map<number, { key: string; sha16: string; line: number; labelLine?: number }[]>();
    const ownerAt = sectionOwners(ledger);
    const labels = inPlacePointerLabels(ledger);
    for (const marker of inPlaceMarkers(ledger)) {
      if (marker.kind !== "section" || marker.inKeptBody) continue;
      const owner = ownerAt(marker.line);
      if (!owner) continue;
      const group = byOwner.get(owner.line) ?? [];
      group.push({ key: marker.id, sha16: marker.sha16, line: marker.line, labelLine: labels.get(marker.line) });
      byOwner.set(owner.line, group);
    }
    result = byOwner;
    legacyCache.set(ledger.lines, result);
  }
  return result.get(ownerLine) ?? [];
}

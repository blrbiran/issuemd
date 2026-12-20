import { noteProjection } from "./ledger-facts.js";
import { bothSpellings } from "./vocabulary.js";
import { frameIdentityKey, type FrameIdentities } from "./archive-file.js";
import { sectionName,
  isAutoMarker, archiveMarkerScope, isCoreSectionTitle, hasPointerLabel, inPlaceMarkers, inPlacePointerLabels,
  isTableSection, parseArchivedMarker, physicalSectionLayout, sectionOwners, type parseLedger,
  retirementShape,
} from "./ledger.js";
import { lowerBound, sectionSpan, type LineSpan } from "./sections.js";

export const MANAGED_APPENDIX_H3 = new RegExp(String.raw`^(?:Evidence from Issue #|(?:${bothSpellings((v) => v.closeNote)}|${bothSpellings((v) => v.criteriaRecord)})(?=[\s#（(]|$)|#[1-9]\d*[a-z]?\b.*(?:${bothSpellings((v) => v.keptBodySuffix)})$)`, "u");
const RETIREMENT = new RegExp(String.raw`^### (?:${bothSpellings((v) => v.retiredSection)}) <!-- issuemd:section-retired:v1 key=(s-[0-9a-f]{12}) sha256=([0-9a-f]{64}) -->$`, "u");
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
export type SectionFrameRef = { key: string; sha256: string };
type Slot = {
  line: number;
  raw: string;
  span: LineSpan;
  previous?: Boundary;
  next?: Boundary;
  appendix?: Boundary;
  identity?: SectionFrameRef;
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
  appendices: readonly Boundary[];
  ordinaryHeadings: readonly Boundary[];
  ownerAt(line: number): Boundary | undefined;
};
export type SectionClaimInventory = SectionPositions & {
  pointers: readonly Pointer[];
  slots: readonly Slot[];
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
  const { sections, managedSlots } = physicalSectionLayout(ledger);
  const { inPayload, inventory: { masks } } = archiveMarkerScope(ledger);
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
    // A slot-shaped heading that is not a managed slot (quoted in a comment or
    // raw HTML, malformed) is a protected boundary, never a user section.
    else if (appendix && level === 3 && (MANAGED_APPENDIX_H3.test(title) || retirementShape(raw))) boundary.managed = "appendix";
    boundaries.push(boundary);
    if (section.role === "appendix") {
      appendix = boundary;
      appendices.push(boundary);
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
  const positions = { boundaries, appendices, ordinaryHeadings: boundaries.filter(ordinary), ownerAt };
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
    else if (!appendix) {
      record.problem = { line, reason: `section retirement marker is not under ## ${sectionName(ledger, "appendix")}` };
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
  const inventory = {
    ...positions, pointers, slots,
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

type LiveClaim = { identity: SectionFrameRef; pointer: Pointer };
type Unresolved = {
  pointer: Pointer;
  reason: "invalid-position" | "missing-frame" | "ambiguous-prefix" | "unknown-count" | "duplicate-frame" | "competing-pointers";
};

/** Only one whole pointer and one physical frame can establish a live claim. */
export function resolveLiveSections(inventory: SectionClaimInventory, identities: FrameIdentities) {
  const claims = new Map<string, LiveClaim>();
  const claimants = new Map<string, Pointer[]>();
  const unresolved = new Map<number, Unresolved>();
  for (const pointer of inventory.pointers) {
    const { key, sha16, line } = pointer;
    if (pointer.status !== "whole") {
      unresolved.set(line, { pointer, reason: "invalid-position" });
      continue;
    }
    const matches = identities.prefix("section", key, sha16);
    const frame = matches[0];
    if (matches.length !== 1 || !frame) {
      unresolved.set(line, { pointer, reason: frame ? "ambiguous-prefix" : "missing-frame" });
      continue;
    }
    const { sha256 } = frame.meta;
    const exact = frameIdentityKey(frame.meta);
    const group = claimants.get(exact);
    if (group) group.push(pointer);
    else claimants.set(exact, [pointer]);
    if (frame.count !== 1) {
      unresolved.set(line, { pointer, reason: frame.count === undefined ? "unknown-count" : "duplicate-frame" });
    } else claims.set(exact, { identity: { key, sha256 }, pointer });
  }
  for (const [identity, group] of claimants) {
    if (group.length === 1) continue;
    claims.delete(identity);
    for (const pointer of group) {
      if (!unresolved.has(pointer.line)) unresolved.set(pointer.line, { pointer, reason: "competing-pointers" });
    }
  }
  return { claims, claimants, unresolved };
}

/** The source and physical proof for live closed-issue archive claims. */
import { frameIdentityKey, type FrameIdentities, type FrameIdentity } from "./archive-file.js";
import { closedCatalogWitness, verifyClosedCatalog, type ClosedCatalog } from "./closed-issue-catalog.js";
import { inventoryCloseNotes, parseMovedNotePayload, type CloseNote, type CloseNoteInventory } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { verifiedCriteriaFramePayload } from "./criteria-source.js";
import { IdSet, idText, parseId } from "./issue-id.js";
import {
  APPENDIX_AUTO, ISSUE_HEADING, LOST_RECORD, archiveMarkerScope, archiveMasks, archivedPointers,
  inPlaceMarkers, inPlacePointerLabels, parseArchivedMarker, physicalSectionLayout, type parseLedger,
} from "./ledger.js";
import { inlineCodeRangesInDocument } from "./scan.js";
import { lowerBound, type LineSpan } from "./sections.js";

export const CLOSED_ISSUE_CATALOG_KIND = "issue-catalog";
const HEADING = "### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->";
const SIGNATURE = /^(?: {0,3}###[ \t]+.*?)?<!--[ \t]*issuemd:closed-catalog(?:-root|-witness)?(?=[: \t]|-->|$)/u;
const ROOT = /^<!-- issuemd:closed-catalog-root:v1 id=([1-9]\d{0,15}[a-z]?) sha256=([0-9a-f]{64}) -->$/u;
const WITNESS = /^<!-- issuemd:closed-catalog-witness:v1 count=(0|[1-9]\d{0,15}) sha256=([0-9a-f]{64}) -->$/u;
const LEGACY_MARKER = /^ {0,3}<!--[ \t]*issuemd:archived(?=[: \t]|-->|$)/u;
const MAX_CONTROL_BYTES = 256;

type Ledger = ReturnType<typeof parseLedger>;
type Meta = FrameIdentity & { payloadBytes?: number };
type Archive<F extends Meta> = FrameIdentities<{ meta: F; count?: number }> & { loadPayload(meta: F): readonly string[] | undefined };
type Root = { id: string; sha256: string; line: number };
type Witness = { count: number; sha256: string; line: number };
type Problem = { code: "W278"; line: number; id?: string; problem: string };
type Source = { roots: readonly Root[]; witness?: Witness; section?: LineSpan; problems: readonly Problem[] };
type BodyEvidence<F> = { offset: number; frame: F };
type CatalogCriterion<F> = { frame: F; value: NonNullable<ReturnType<typeof verifiedCriteriaFramePayload>> };
type CatalogClaim<F> = {
  root: Root; catalog: ClosedCatalog; nodes: readonly F[]; members: readonly F[]; bodyEvidence: readonly BodyEvidence<F>[];
  criteria?: CatalogCriterion<F>; notes: readonly CloseNote[];
};
type LegacyClaim<F> = { id: string; line: number; frame: F; bodyEvidence: readonly BodyEvidence<F>[] };
type LegacyPointer = { id: string; line: number; kind: string; key: string; sha16: string };
type Failure = { problem: string };

const problemAt = (line: number, problem: string, id?: string): Problem => ({ code: "W278", line, ...(id !== undefined && { id }), problem });

function maskedLines(lines: string[], masks: ReturnType<typeof archiveMasks>) {
  const block = masks.fenced.map((fenced, at) => fenced || masks.comments[at] || masks.rawHtml[at]);
  const code = lines.some((line) => line.includes("`")) ? inlineCodeRangesInDocument(lines, block) : undefined;
  return (at: number) => block[at] || code?.get(at)?.[0]?.[0] === 0;
}

export function hasClosedIssueCatalogSyntax(lines: readonly string[]): boolean {
  return lines.some((line) => SIGNATURE.test(line));
}

/** Parse an exact control line, not proof that the line sits in a live slot. */
export function parseClosedIssueCatalogRoot(text: string): { id: string; sha256: string } | undefined {
  const matched = ROOT.exec(text);
  if (!matched) return undefined;
  const id = parseId(matched[1]!);
  return id && idText(id) === matched[1] ? { id: matched[1]!, sha256: matched[2]! } : undefined;
}

/** Discover source slots without opening an archive. Spans are 1-based and half-open. */
export function closedIssueCatalogSource(ledger: Ledger): Source {
  const { lines } = ledger;
  if (!hasClosedIssueCatalogSyntax(lines)) return { roots: [], problems: [] };
  const layout = physicalSectionLayout(ledger);
  const { inPayload } = archiveMarkerScope(ledger);
  const masked = maskedLines(lines, layout.masks);
  const candidates: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (!SIGNATURE.test(line) || inPayload(index + 1)) continue;
    // A standalone reserved opener missing its closer is still a damaged slot.
    const ownOpener = layout.masks.commentOpeners.get(index) === line.indexOf("<!--");
    if (!masked(index) || (ownOpener && !layout.masks.rawHtml[index])) candidates.push(index + 1);
  }
  if (!candidates.length) return { roots: [], problems: [] };

  const sections = layout.sections.filter(({ line_start }) => !masked(line_start - 1) && !inPayload(line_start));
  const appendices = sections.filter(({ title, level }) => level === 2 && title === "附录");
  const known = sections.filter(({ line_start, level }) => level === 3 && lines[line_start - 1] === HEADING);
  const heading = known.length === 1 && appendices.length === 1 && known[0]?.parent === appendices[0] ? known[0] : undefined;
  const preambleEnd = sections.find(({ level }) => level === 2)?.line_start ?? lines.length + 1;
  const problems: Problem[] = [];
  const roots: Root[] = [];
  let witness: Witness | undefined;
  let section: LineSpan | undefined;
  if (heading) {
    let end = heading.line_end;
    while (end > heading.line_start && lines[end - 1]!.trim() === "") end--;
    const appendix = appendices[0]!;
    if (heading.line_end === appendix.line_end && lines[end - 1] === APPENDIX_AUTO && !masked(end - 1)) {
      end--;
      while (end > heading.line_start && lines[end - 1]!.trim() === "") end--;
    }
    if (layout.uncertain.some((range) => range.start <= end && heading.line_start < range.end)) {
      problems.push(problemAt(heading.line_start, "closed catalog overlaps an uncertain kept-body extent"));
    }
    section = { start: heading.line_start, end: end + 1 };
    for (let line = section.start + 1; line < section.end; line++) {
      const raw = lines[line - 1]!;
      if (raw.trim() && (!ROOT.test(raw) || masked(line - 1))) {
        problems.push(problemAt(line, "closed catalog slot contains content outside its root grammar"));
      }
    }
  }
  for (const line of candidates) {
    if (line === section?.start) continue;
    const text = lines[line - 1]!;
    const root = parseClosedIssueCatalogRoot(text);
    if (root && section && line > section.start && line < section.end) {
      roots.push({ line, ...root });
      continue;
    }
    const matched = WITNESS.exec(text);
    if (matched && line < preambleEnd && !witness && Number.isSafeInteger(Number(matched[1]))) {
      witness = { line, count: Number(matched[1]), sha256: matched[2]! };
      continue;
    }
    problems.push(problemAt(line, "misplaced, repeated or malformed closed catalog source slot"));
  }
  const expected = closedCatalogWitness(roots);
  if ("problem" in expected) problems.push(problemAt(witness?.line ?? candidates[0]!, expected.problem));
  else if (!witness || expected.count !== witness.count || expected.sha256 !== witness.sha256) {
    problems.push(problemAt(witness?.line ?? candidates[0]!, "closed catalog roots do not match their source witness"));
  }
  return { roots, witness, section, problems };
}

/** A coverage count per suffix handles ranges without expanding them. */
function ownerLookup(ledger: Ledger) {
  const closed = new IdSet(ledger.rows.closed.flatMap(({ ids }) => ids));
  const open = new IdSet(ledger.rows.open.flatMap(({ ids }) => ids));
  const groups = new Map<string, { starts: number[]; ends: number[] }>();
  for (const row of [...ledger.rows.closed, ...ledger.rows.open, ...ledger.unreadable]) {
    for (const { start, end, suffix } of row.ids ?? []) {
      const group = groups.get(suffix) ?? { starts: [], ends: [] };
      group.starts.push(start);
      group.ends.push(end);
      groups.set(suffix, group);
    }
  }
  for (const group of groups.values()) {
    group.starts.sort((a, b) => a - b);
    group.ends.sort((a, b) => a - b);
  }
  return (id: string): "open" | "closed" | undefined => {
    const span = parseId(id);
    const group = span && groups.get(span.suffix);
    if (!span || !group) return undefined;
    const { start } = span;
    const count = lowerBound(group.starts, start + 1, Number) - lowerBound(group.ends, start, Number);
    if (count !== 1) return undefined;
    return closed.has(span) ? "closed" : open.has(span) ? "open" : undefined;
  };
}

function uniqueFrame<F extends Meta>(archive: Archive<F>, kind: string, key: string, sha256: string): F | undefined {
  if (!/^[0-9a-f]{64}$/u.test(sha256)) return undefined;
  const found = archive.exact(kind, key, sha256);
  return found?.count === 1 && found.meta.kind === kind && found.meta.key === key && found.meta.sha256 === sha256 ? found.meta : undefined;
}

function uniquePrefix<F extends Meta>(archive: Archive<F>, kind: string, key: string, sha16: string): F | undefined {
  const candidates = archive.prefix(kind, key, sha16);
  const match = candidates.length === 1 ? candidates[0] : undefined;
  if (match?.count !== 1 || !match.meta.sha256.startsWith(sha16)) return undefined;
  return uniqueFrame(archive, kind, key, match.meta.sha256);
}

function bodyEvidence<F extends Meta>(archive: Archive<F>, body: F, target: (sha16: string) => F | undefined): BodyEvidence<F>[] | Failure {
  const source = archive.loadPayload(body);
  if (!source) return { problem: `unreadable archived body #${body.key}` };
  if (!source.some((line) => LEGACY_MARKER.test(line) || LOST_RECORD.test(line))) return [];
  const lines = [...source];
  const masked = maskedLines(lines, archiveMasks(lines));
  const seen = new Set<string>();
  const links: BodyEvidence<F>[] = [];
  for (const [offset, line] of lines.entries()) {
    if (masked(offset)) continue;
    if (LOST_RECORD.test(line)) return { problem: `archived body #${body.key} records lost evidence` };
    if (!LEGACY_MARKER.test(line)) continue;
    const marker = parseArchivedMarker(line);
    const frame = marker?.kind === "evidence" && marker.id === body.key ? target(marker.sha16) : undefined;
    if (!frame || seen.has(frame.sha256)) return { problem: `archived body #${body.key} lacks unique committed evidence for payload line ${offset + 1}` };
    seen.add(frame.sha256);
    links.push({ offset, frame });
  }
  return links;
}

type RootContext = {
  state: "open" | "closed";
  hasKeptBody?: boolean;
  legacySlots?: ReadonlyMap<string, number>;
  criteriaRecord?: boolean;
  notes?: readonly CloseNote[];
  reservedNoteKeys?: readonly string[];
};

/** Verify one exact root and the semantics of every attached record. Export
 * readers can call this over their independently verified physical facts. */
export function verifyClosedIssueCatalogRoot<F extends Meta>(root: Root, archive: Archive<F>, context: RootContext): CatalogClaim<F> | Failure {
  const { id, sha256 } = root;
  const { state, hasKeptBody, legacySlots } = context;
  const nodes: F[] = [];
  const catalog = verifyClosedCatalog(id, sha256, (digest) => {
    const meta = uniqueFrame(archive, CLOSED_ISSUE_CATALOG_KIND, id, digest);
    if (!meta || (meta.payloadBytes !== undefined && meta.payloadBytes > MAX_CONTROL_BYTES)) return undefined;
    const payload = archive.loadPayload(meta);
    if (payload?.length !== 1) return undefined;
    nodes.push(meta);
    return { count: 1, payload: payload[0]! };
  });
  if ("problem" in catalog) return catalog;
  const members: F[] = [];
  const evidence = new Map<string, F | undefined>();
  const notes: CloseNote[] = [];
  const noteKeys = new Set([...(context.notes ?? []).map(({ key }) => key), ...context.reservedNoteKeys ?? []]);
  let criteria: CatalogCriterion<F> | undefined;
  let body: F | undefined;
  for (const { kind, key, sha256 } of catalog.members()) {
    if (state === "open" && (kind === "body" || kind === "criteria")) return { problem: `open issue #${id} has a closed-only ${kind} member` };
    if (kind === "body" && hasKeptBody) return { problem: `catalog body for #${id} competes with a kept body` };
    if (legacySlots?.has(closedIssueArchiveSlotKey(kind, key, sha256.slice(0, 16)))) return { problem: `competing legacy and catalog slots for ${kind} ${key}` };
    const frame = uniqueFrame(archive, kind, key, sha256);
    if (!frame) return { problem: `missing or physically ambiguous ${kind} member ${key} ${sha256}` };
    members.push(frame);
    if (kind === "body") body = frame;
    if (kind === "evidence") {
      const prefix = sha256.slice(0, 16);
      evidence.set(prefix, evidence.has(prefix) ? undefined : frame);
    }
    if (kind === "criteria") {
      if (context.criteriaRecord) return { problem: `catalog criteria for #${id} compete with an inline criteria record` };
      const payload = archive.loadPayload(frame);
      const value = payload && verifiedCriteriaFramePayload(payload, id);
      if (!value) return { problem: `malformed catalog criteria for #${id} or invalid carried criteria record` };
      criteria = { frame, value };
    }
    if (kind === "close-note") {
      if (noteKeys.has(key)) return { problem: `catalog close note ${key} competes with a source note record` };
      const payload = archive.loadPayload(frame);
      const note = payload && parseMovedNotePayload(key, payload);
      if (!note) return { problem: `malformed catalog close note ${key}` };
      const { line } = root;
      notes.push({ ...note, line, start: line, end: line, archived: true });
      noteKeys.add(key);
    }
  }
  if (notes.length) {
    const corrected = new Set<string>();
    for (const { key, supersedes } of [...context.notes ?? [], ...notes]) {
      if (supersedes === undefined) continue;
      const [owner, sequence] = supersedes.split(".");
      if (owner !== id || !noteKeys.has(supersedes) || Number(sequence) >= Number(key.split(".")[1]) || corrected.has(supersedes)) {
        return { problem: `catalog close note history cannot prove ${key} supersedes ${supersedes}` };
      }
      corrected.add(supersedes);
    }
  }
  const links = body ? bodyEvidence(archive, body, (prefix) => evidence.get(prefix)) : [];
  return "problem" in links ? links : { root, catalog, nodes, members, bodyEvidence: links, notes, ...(criteria && { criteria }) };
}

export const closedIssueArchiveSlotKey = (kind: string, key: string, sha16: string) => kind === "evidence" ? `${kind}\0${key}\0${sha16}` : `${kind}\0${key}`;

/** Exact legacy pointers admitted by their live path, without the diagnostic payload fold. */
export function liveLegacyArchivePointers(ledger: Ledger, problems: Problem[], selected?: ReadonlySet<string>): LegacyPointer[] {
  if (!ledger.lines.some((line) => LEGACY_MARKER.test(line))) return [];
  const out: LegacyPointer[] = [];
  const { inventory } = archiveMarkerScope(ledger);
  const masked = maskedLines(ledger.lines, inventory.masks);
  const eligible = (id: string, line: number) => !masked(line - 1) && (!selected || selected.has(id));
  if (inventory.appendices.length === 1) {
    for (const { id, kind, sha16, line } of archivedPointers(ledger)) {
      if (eligible(id, line)) out.push({ id, kind, key: id, sha16, line });
    }
    if (ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))) {
      for (const { id, key, sha16, line, labelled } of inventoryCloseNotes(ledger).pointers) {
        if (labelled && eligible(id, line)) out.push({ id, kind: "close-note", key, sha16, line });
      }
    }
  }
  if (ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=evidence "))) {
    const bodies = physicalSectionLayout(ledger).sections.flatMap((section) => {
      if (section.level !== 3 || section.parent?.title !== "正文" || masked(section.line_start - 1)) return [];
      const match = ISSUE_HEADING.exec(section.title);
      const id = match ? parseId(match[1]!) : undefined;
      return id ? [{ id: idText(id), line: section.line_start, end: section.line_end }] : [];
    });
    const labels = inPlacePointerLabels(ledger);
    for (const { id, kind, sha16, line, inKeptBody, keptId } of inPlaceMarkers(ledger)) {
      if (kind !== "evidence" || !eligible(id, line)) continue;
      const body = bodies[lowerBound(bodies, line, (item) => item.line) - 1];
      const label = labels.get(line);
      const owned = inKeptBody ? keptId === id :
        body && body.end >= line && body.id === id && label !== undefined && !masked(label - 1);
      if (owned) out.push({ id, kind, key: id, sha16, line });
      else if ((inKeptBody && keptId !== id) || (body && body.end >= line && label !== undefined && !masked(label - 1))) {
        problems.push(problemAt(line, `evidence pointer #${id} has no matching visible body owner`, id));
      }
    }
  }
  return out;
}

/** Verify the source witness globally, then resolve the selected exact owners. */
export function resolveClosedIssueArchiveClaims<F extends Meta>(ledger: Ledger, archive?: Archive<F>, selected?: ReadonlySet<string>) {
  const source = closedIssueCatalogSource(ledger);
  const problems = [...source.problems];
  const active = new Map<string, CatalogClaim<F>>();
  const legacy: LegacyClaim<F>[] = [];
  const claimed = new Set<string>();
  const result = { source, problems, active, legacy, claimed };
  if (problems.length) return result;
  const roots = source.roots.filter(({ id }) => !selected || selected.has(id));
  const pointers = liveLegacyArchivePointers(ledger, problems, selected);
  if (!roots.length && !pointers.length) return result;
  const owner = ownerLookup(ledger);
  const kept = new Set(archiveMarkerScope(ledger).inventory.archives.map(({ id }) => id));
  const legacySlots = new Map<string, number>();
  for (const { kind, key, sha16 } of pointers) {
    const slot = closedIssueArchiveSlotKey(kind, key, sha16);
    legacySlots.set(slot, (legacySlots.get(slot) ?? 0) + 1);
  }
  const inlineCriteria = roots.length ? inventoryCriteriaItemsRecords(ledger) : undefined;
  const criteriaOwners = new Set([...inlineCriteria?.records ?? [], ...inlineCriteria?.problems ?? []].map(({ id }) => id));
  const inlineNotes = roots.length ? inventoryCloseNotes(ledger) : undefined;
  const notesByOwner = new Map<string, CloseNote[]>();
  const keysByOwner = new Map<string, string[]>();
  function addByOwner<T>(index: Map<string, T[]>, id: string, entry: T) {
    const bucket = index.get(id);
    if (bucket) bucket.push(entry);
    else index.set(id, [entry]);
  }
  for (const note of inlineNotes?.notes ?? []) addByOwner(notesByOwner, note.id, note);
  for (const { id, key } of inlineNotes?.lost ?? []) addByOwner(keysByOwner, id, key);
  const wantedNotes = new Set(roots.map(({ id }) => id));
  for (const { id, key, sha16, line } of inlineNotes?.pointers ?? []) {
    if (!archive || !wantedNotes.has(id) || legacySlots.get(closedIssueArchiveSlotKey("close-note", key, sha16)) !== 1) continue;
    const frame = uniquePrefix(archive, "close-note", key, sha16);
    const payload = frame && archive.loadPayload(frame);
    const note = payload && parseMovedNotePayload(key, payload);
    if (note) addByOwner(notesByOwner, id, { ...note, line, start: line, end: line, archived: true });
  }
  const refused = new Set<string>();
  for (const root of roots) {
    const { id, line } = root;
    const state = owner(id);
    const resolved = state && archive ? verifyClosedIssueCatalogRoot(root, archive, {
      state, hasKeptBody: kept.has(id), legacySlots, criteriaRecord: criteriaOwners.has(id),
      notes: notesByOwner.get(id), reservedNoteKeys: keysByOwner.get(id),
    }) : { problem: state ? "closed catalog needs a readable companion archive" : "closed catalog has no unique exact row owner" };
    if ("problem" in resolved) {
      problems.push(problemAt(line, resolved.problem, id));
      refused.add(id);
    } else active.set(id, resolved);
  }
  const staged: LegacyClaim<F>[] = [];
  for (const pointer of pointers) {
    const { id, line, kind, key, sha16 } = pointer;
    if (refused.has(id)) continue;
    const state = owner(id);
    if (!state || ((kind === "body" || kind === "criteria") && state !== "closed") || (kind === "body" && kept.has(id)) ||
        legacySlots.get(closedIssueArchiveSlotKey(kind, key, sha16)) !== 1) {
      problems.push(problemAt(line, `ambiguous or misplaced legacy ${kind} slot ${key}`, id));
      continue;
    }
    const frame = archive && uniquePrefix(archive, kind, key, sha16);
    if (!frame) {
      problems.push(problemAt(line, `missing or physically ambiguous legacy ${kind} frame ${key}`, id));
      continue;
    }
    const links = kind === "body" ? bodyEvidence(archive!, frame, (prefix) => uniquePrefix(archive!, "evidence", id, prefix)) : [];
    if ("problem" in links) problems.push(problemAt(line, links.problem, id));
    else staged.push({ id, line, frame, bodyEvidence: links });
  }

  // Two live source slots cannot claim the same physical frame. Count a
  // catalog's body link only through its already committed evidence member.
  const usage = new Map<string, number>();
  const account = (frames: readonly F[]) => frames.forEach((frame) => {
    const key = frameIdentityKey(frame);
    usage.set(key, (usage.get(key) ?? 0) + 1);
  });
  const legacyFrames = (claim: LegacyClaim<F>) => [claim.frame, ...claim.bodyEvidence.map(({ frame }) => frame)];
  for (const claim of active.values()) account(claim.members);
  for (const claim of staged) account(legacyFrames(claim));
  const competing = (frames: readonly F[]) => frames.some((frame) => usage.get(frameIdentityKey(frame)) !== 1);
  for (const [id, claim] of active) {
    if (competing(claim.members)) {
      problems.push(problemAt(claim.root.line, "catalog member has a competing live archive claim", id));
      active.delete(id);
    } else for (const frame of [...claim.nodes, ...claim.members]) claimed.add(frameIdentityKey(frame));
  }
  for (const claim of staged) {
    const frames = legacyFrames(claim);
    if (competing(frames)) problems.push(problemAt(claim.line, "legacy frame has a competing live archive claim", claim.id));
    else {
      legacy.push(claim);
      for (const frame of frames) claimed.add(frameIdentityKey(frame));
    }
  }
  problems.sort((left, right) => left.line - right.line);
  return result;
}

/** Combine only verified history. The legacy note inventory can flag a
 * correction whose target is absent from its view but present in the root. */
export function catalogCloseNotes<F extends Meta>(inventory: CloseNoteInventory, active: ReadonlyMap<string, CatalogClaim<F>>): CloseNoteInventory {
  const moved = [...active.values()].flatMap(({ notes }) => notes);
  if (!moved.length) return inventory;
  const owners = new Set(moved.map(({ id }) => id));
  const valid = (notes: CloseNote[]) => notes.map((note) =>
    owners.has(note.id) && note.supersedesInvalid ? { ...note, supersedesInvalid: undefined } : note);
  return {
    ...inventory, notes: valid(inventory.notes), archived: [...valid(inventory.archived), ...moved],
    problems: inventory.problems.filter(({ id, message }) => !id || !owners.has(id) || !message.startsWith("Close note ") || !message.includes("supersedes")),
  };
}

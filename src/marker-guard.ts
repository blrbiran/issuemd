/**
 * The marker guard (spec §15.6): which archive pointers a write would drop.
 *
 * A live `<!-- issuemd:archived … -->` marker is half of a pointer block. A
 * write that deletes the block (or moves it into another body/section) makes
 * the archived text unreachable even though the frame is still in the archive
 * file, so every write gate compares the markers before and after and refuses
 * with the exits that would restore them.
 *
 * Pure over parsed ledgers: no file I/O, no lock, no formatting of its own
 * beyond the refusal and warning text the spec fixes.
 */
import { CORE_SECTIONS, bodyBlocks, hasPointerLabel, inPlaceMarkers, isTableSection, parseArchivedMarker, sectionOwners, type parseLedger } from "./ledger.js";
import { parseId, spanCovers } from "./issue-id.js";
import { spanText } from "./ledger-read.js";
import { err, type CliResult } from "./cli-result.js";

/** A title in double quotes, as a person types it on the command line. */
export const shellQuoteTitle = (title: string) => `"${title.replace(/(["\\$`])/g, "\\$1")}"`;

/** An evidence or section marker a candidate no longer holds (spec §15.6). */
export type LostMarker = { kind: "evidence" | "section"; id: string; sha16: string; line: number };

/**
 * What the marker guard lets through (spec §15.6). `intoFrames` are the
 * payload lines this write publishes as archive frames: a marker found there
 * moved, it was not lost. `allowDrop` is an explicit opt-in (`close
 * --drop-body`, `body --allow-archived-drop`, manifest `"(archived)"`), or a
 * predicate for the markers a verb removes on purpose (`--from-archive`).
 */
export type MarkerAllowance = {
  intoFrames?: string[][];
  allowDrop?: boolean | ((marker: LostMarker) => boolean);
};

const markerIdentity = (marker: { kind: string; id: string; sha16: string }) => `${marker.kind}\u0000${marker.id}\u0000${marker.sha16}`;
const trackedMarker = (kind: string): kind is LostMarker["kind"] => kind === "evidence" || kind === "section";

/**
 * Where a live marker sits, for the marker guard: an evidence marker's
 * owning body (its own id while the body covers that id, so a merge or
 * split keeps it), a section marker's owning section. A marker in a kept
 * body's payload has no owner here: it moves with the body.
 */
function markerOwners(ledger: ReturnType<typeof parseLedger>): (marker: { kind: string; id: string; line: number; inKeptBody: boolean }) => string | undefined {
  const bodies = bodyBlocks(ledger);
  let sections: ReturnType<typeof sectionOwners> | undefined;
  return (marker) => {
    if (marker.inKeptBody) return undefined;
    if (marker.kind === "section") {
      const heading = (sections ??= sectionOwners(ledger))(marker.line);
      return heading ? `${heading.level} ${heading.title}` : "";
    }
    const body = bodies.find(({ line, end }) => marker.line > line && marker.line <= end);
    if (!body) return "";
    const own = parseId(marker.id);
    return own && spanCovers(body.id, own) ? marker.id : spanText(body.id);
  };
}

/**
 * Evidence and section markers of `before` that `after` (plus `intoFrames`)
 * no longer holds, compared as a `(owner, kind, key, sha16)` multiset: one
 * copy buys one copy, so losing one of two identical pointers is still a
 * loss, and a pointer block moved into another body or section is lost to
 * the one it left (its reads and restores look only at their own). Markers
 * inside a kept body's payload, and in the payloads this write publishes as
 * frames, count for any owner; they still rely on the frame.
 *
 * A live marker is half of a pointer block: one that keeps its line but
 * loses the `**外移记录[ k]**` label above it can no longer be read or
 * restored, so it counts as lost. A marker that had no label to begin with
 * (already W278) is held to nothing more than surviving.
 */
export function lostArchiveMarkers(
  before: ReturnType<typeof parseLedger>,
  after: ReturnType<typeof parseLedger>,
  intoFrames: string[][] = [],
): LostMarker[] {
  type Credit = { identity: string; owner?: string; whole: boolean; used?: true };
  const tracked = (ledger: ReturnType<typeof parseLedger>) => {
    const owner = markerOwners(ledger);
    return inPlaceMarkers(ledger)
      .filter((marker): marker is typeof marker & { kind: LostMarker["kind"] } => trackedMarker(marker.kind))
      .map((marker) => {
        const where = owner(marker);
        return { ...marker, identity: markerIdentity(marker), whole: marker.inKeptBody || hasPointerLabel(ledger.lines, marker.line), ...(where !== undefined ? { owner: where } : {}) };
      });
  };
  const old = tracked(before);
  if (old.length === 0) return [];
  const credits: Credit[] = tracked(after).map(({ identity, owner, whole }) => ({ identity, ...(owner !== undefined ? { owner } : {}), whole }));
  for (const payload of intoFrames) {
    for (const line of payload) {
      const marker = parseArchivedMarker(line);
      if (marker && trackedMarker(marker.kind)) credits.push({ identity: markerIdentity(marker), whole: true });
    }
  }
  const byIdentity = new Map<string, Credit[]>();
  for (const credit of credits) byIdentity.set(credit.identity, [...(byIdentity.get(credit.identity) ?? []), credit]);
  /** Use one unused credit that `fits`, preferring the marker's own owner over an owner-free one. */
  const take = (marker: (typeof old)[number], fits: (credit: Credit) => boolean) => {
    const pool = (byIdentity.get(marker.identity) ?? []).filter((credit) => !credit.used && fits(credit));
    const found = marker.owner === undefined ? pool[0] : pool.find((credit) => credit.owner === marker.owner) ?? pool.find((credit) => credit.owner === undefined);
    if (found) found.used = true;
    return found !== undefined;
  };
  const lost = new Set<(typeof old)[number]>();
  // Strictest first, so a looser marker never takes the credit a stricter one needs.
  for (const marker of old) if (marker.owner !== undefined && marker.whole && !take(marker, (credit) => credit.whole)) lost.add(marker);
  for (const marker of old) if (marker.owner !== undefined && !marker.whole && !take(marker, () => true)) lost.add(marker);
  for (const marker of old) if (marker.owner === undefined && !take(marker, () => true)) lost.add(marker);
  return old.filter((marker) => lost.has(marker)).map(({ kind, id, sha16, line }) => ({ kind, id, sha16, line }));
}

/** `L62 #2 evidence 53adff4de1f7c3eb` (a section key is printed as is). */
export function describeMarker(marker: LostMarker): string {
  return `L${marker.line} ${marker.kind === "section" ? marker.id : `#${marker.id}`} ${marker.kind} ${marker.sha16}`;
}

/** One indented line per marker, for a refusal. */
const markerList = (markers: LostMarker[]) => markers.map((marker) => `  ${describeMarker(marker)}`).join("\n");

/** The lost markers `allowDrop` does not excuse. */
export function unexcusedMarkers(lost: LostMarker[], allowDrop: MarkerAllowance["allowDrop"]): LostMarker[] {
  if (allowDrop === true) return [];
  return typeof allowDrop === "function" ? lost.filter((marker) => !allowDrop(marker)) : lost;
}

/**
 * The marker guard's verdict (spec §15.6): undefined when nothing is lost
 * beyond what `allowed` excuses, else the lost markers, one per line.
 */
export function markerLossProblem(
  before: ReturnType<typeof parseLedger>,
  after: ReturnType<typeof parseLedger>,
  allowed: MarkerAllowance = {},
): string | undefined {
  if (allowed.allowDrop === true) return undefined;
  const lost = unexcusedMarkers(lostArchiveMarkers(before, after, allowed.intoFrames), allowed.allowDrop);
  return lost.length === 0 ? undefined : markerList(lost);
}

/** The manifest `allowRemove` token that lets an item drop evidence pointers. */
export const ARCHIVED_REMOVE = "(archived)";

/**
 * The exits a marker refusal names, `--from-archive` first (spec §15.6). A
 * lost section marker names its section, found by position in `before`.
 */
export function archivedDropExits(file: string, lost: LostMarker[], before?: ReturnType<typeof parseLedger>): string {
  const owner = before && lost.some((marker) => marker.kind === "section") ? sectionOwners(before) : undefined;
  const sections = [...new Set(lost.filter((marker) => marker.kind === "section").map((marker) => {
    const heading = owner?.(marker.line);
    // A marker under a ledger section (e.g. in an issue body) is misplaced; its section is unknown here.
    const ledgerSection = heading?.level === 2 && (CORE_SECTIONS.has(heading.title) || isTableSection(heading.title));
    return heading && !ledgerSection ? (heading.level === 3 ? `### ${heading.title}` : heading.title) : "TITLE";
  }))];
  const sectionExit = sections.length === 0 ? "" :
    `Put the moved section text back first with ${sections.map((title) => `'issuemd section ${file} ${shellQuoteTitle(title)} --from-archive'`).join(", ")} (then edit it)` +
    (lost.some((marker) => marker.kind === "evidence") ? "; " : "\n");
  if (!lost.some((marker) => marker.kind === "evidence")) return sectionExit;
  const id = lost.find((marker) => marker.kind === "evidence")?.id ?? "ID";
  return sectionExit + `Put the archived text back first with 'issuemd body ${file} ${id} --from-archive' (then edit it), ` +
    `or drop the pointer on purpose: 'issuemd body ${file} ${id} --body-file PATH --allow-archived-drop', ` +
    "or a manifest item's allowRemove: [\"(archived)\"]\n";
}

/** The gate's refusal: exit 2, each lost marker named, then the exits. */
/** `before` (the ledger as read) lets the default hint name each lost section marker's section. */
export function markerLossRefusal(file: string, lost: LostMarker[], hint?: string, before?: ReturnType<typeof parseLedger>): CliResult {
  hint ??= archivedDropExits(file, lost, before);
  return err(
    `issuemd: refusing to write; the change would drop ${lost.length} archive marker(s), and the archived text they point at ` +
      `would become unreachable:\n${markerList(lost)}\n${hint}`,
    2,
  );
}

/** `warning: …` naming the frames an allowed drop leaves without a pointer. */
export function orphanWarning(lost: LostMarker[], why: string): string {
  if (lost.length === 0) return "";
  return `warning: ${why} drops ${lost.length} archive pointer(s); these frames are now orphans (W279): ` +
    `${lost.map(describeMarker).join(", ")}\n`;
}

import { frameIdentityKey, type FrameIdentities, type FrameIdentity } from "./archive-file.js";
import { resolveLiveSections, sectionClaimInventory } from "./section-claims.js";
import type { parseLedger } from "./ledger.js";
import { decodeRetirementProof, MAX_RETIREMENT_PROOF_BYTES, SECTION_RETIREMENT_PROOF_PREFIX, type RetirementLayout, type SectionFrameRef } from "./section-retirement-proof.js";

type Meta = FrameIdentity & { line: number; end: number; heading?: string; payloadBytes?: number; proofTagPrefix?: string };
type Archive<F extends Meta> = FrameIdentities<{ meta: F; count?: number }> & { loadPayload(meta: F): readonly string[] | undefined };
export type RetirementRecord = { line: number; identity?: SectionFrameRef; problem?: { reason: string } };
type ActiveRetirement<F extends Meta> = { record: RetirementRecord & { identity: SectionFrameRef }; layout: RetirementLayout; children: F[]; restoreProblem?: string };
/** `noArchive`: the slot itself is sound; only the companion is out of reach. */
type RetirementProblem = { line: number; problem: string; noArchive?: true };

export const sectionFrameIdentity = ({ key, sha256 }: SectionFrameRef) => frameIdentityKey({ kind: "section", key, sha256 });

/** Resolve complete proof-and-child ownership before exposing any active claim. */
export function resolveRetiredSections<F extends Meta>(records: readonly RetirementRecord[], archive?: Archive<F>, live: ReadonlySet<string> = new Set(),
  isControl: (meta: F) => boolean = () => false, layouts?: ReadonlyMap<string, RetirementLayout>): { active: ActiveRetirement<F>[]; problems: RetirementProblem[] } {
  const problems: RetirementProblem[] = [];
  const staged: ActiveRetirement<F>[] = [];
  const ownership = new Map<string, number>();
  const proofKeys = new Set(records.flatMap(({ identity }) => identity ? [sectionFrameIdentity(identity)] : []));
  const note = (line: number, problem: string) => { problems.push({ line, problem }); };
  for (const record of records) {
    const { identity, line } = record;
    if (!identity || record.problem) { note(line, record.problem?.reason ?? "invalid retirement slot"); continue; }
    if (!archive) { problems.push({ line, problem: "retirement proof requires the matching companion archive", noArchive: true }); continue; }
    const exact = archive.exact("section", identity.key, identity.sha256);
    if (exact?.count !== 1) { note(line, `retirement proof ${identity.key} is missing or physically ambiguous`); continue; }
    if (exact.meta.payloadBytes === undefined || exact.meta.payloadBytes > MAX_RETIREMENT_PROOF_BYTES) {
      note(line, `retirement proof ${identity.key} exceeds its byte limit`);
      continue;
    }
    let layout = layouts?.get(sectionFrameIdentity(identity));
    if (!layout) {
      const payload = archive.loadPayload(exact.meta);
      if (payload?.length !== 1) { note(line, `retirement proof ${identity.key} must occupy one line`); continue; }
      const decoded = decodeRetirementProof(Buffer.from(payload[0]!), identity);
      if ("problem" in decoded) { note(line, decoded.problem); continue; }
      layout = decoded;
    }
    const children: F[] = [];
    let failure: string | undefined;
    let restoreProblem: string | undefined;
    for (const child of layout.references) {
      const { key, sha256 } = child;
      const id = sectionFrameIdentity(child);
      const frame = archive.exact("section", key, sha256);
      if (frame?.count !== 1) { failure = `section frame ${key} is missing or physically ambiguous`; break; }
      if (proofKeys.has(id) || isControl(frame.meta)) { failure = `section frame ${key} is a retirement control record`; break; }
      if (live.has(id)) { failure = `section frame ${key} already has a live owner`; break; }
      children.push(frame.meta);
      if (archive.prefix("section", key, sha256.slice(0, 16)).length !== 1) {
        restoreProblem ??= `legacy pointer for section ${key} has an ambiguous digest prefix`;
      }
    }
    if (failure) { note(line, failure); continue; }
    for (const ref of [identity, ...children]) {
      const id = sectionFrameIdentity(ref);
      ownership.set(id, (ownership.get(id) ?? 0) + 1);
    }
    staged.push({ record: { ...record, identity }, layout, children, ...(restoreProblem ? { restoreProblem } : {}) });
  }
  const active = staged.filter(({ record, children }) => {
    if ([record.identity, ...children].every((ref) => ownership.get(sectionFrameIdentity(ref)) === 1)) return true;
    note(record.line, "retirement proof or section frame has competing active slots");
    return false;
  });
  return { active, problems: problems.sort((a, b) => a.line - b.line) };
}

/** Derive verified controls and claims for both read and write consumers. */
export function retirementArchiveState<F extends Meta>(ledger: ReturnType<typeof parseLedger>, frames: readonly Meta[], archive?: Archive<F>) {
  const inventory = sectionClaimInventory(ledger);
  const controls = new Set<string>();
  if (!archive) return { ...resolveRetiredSections<F>(inventory.slots), controls };
  const wanted = new Set(inventory.slots.flatMap(({ identity }) => identity ? [sectionFrameIdentity(identity)] : []));
  const layouts = new Map<string, RetirementLayout>();
  for (const { kind, key, sha256 } of frames) {
    if (kind !== "section") continue;
    const frame = archive.exact(kind, key, sha256);
    const meta = frame?.meta;
    if (!meta?.proofTagPrefix?.startsWith(SECTION_RETIREMENT_PROOF_PREFIX) ||
        meta.payloadBytes === undefined || meta.payloadBytes > MAX_RETIREMENT_PROOF_BYTES) continue;
    const payload = archive.loadPayload(meta);
    if (payload?.length !== 1) continue;
    const layout = decodeRetirementProof(Buffer.from(payload[0]!), meta);
    if ("problem" in layout) continue;
    const exact = sectionFrameIdentity(meta);
    controls.add(exact);
    if (wanted.has(exact)) layouts.set(exact, layout);
  }
  const live = new Set(resolveLiveSections(inventory, archive).claimants.keys());
  const resolved = resolveRetiredSections(inventory.slots, archive, live, (frame) => controls.has(sectionFrameIdentity(frame)), layouts);
  return { ...resolved, controls };
}

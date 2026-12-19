import { archiveFramingSnapshot, archivePayloadSnapshot } from "../../ledger.js";
import { ledgerVocabulary } from "../../vocabulary.js";
import { archiveReservationFactsOf } from "../../ledger-search.js";
import { freedIdListWithArchiveFacts } from "../../drop.js";
import { archiveReadSet } from "../../cli-shared.js";
import { captureArchiveWitness } from "../../cli-preview.js";
import { err, type CliResult } from "../../cli-result.js";
import { planToken } from "../../body-manifest.js";
import { resolveLiveSections, sectionClaimInventory } from "../../section-claims.js";
import { retirementArchiveState, sectionFrameIdentity } from "../../section-retirement-claims.js";
import { retireLayout, restoreLayout } from "../../section-retirement-layout.js";
import type { SectionFrameRef } from "../../section-retirement-proof.js";
import type { ArchivePhysicalFacts, FrameInput } from "../../archive-file.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";

export type RetirementSelector = { mode: "retire"; title: string; occurrence?: number } | { mode: "restore"; identity: SectionFrameRef };
const problem = (message: string, code: 2 | 3 = 3) => err(`issuemd section retirement: ${message}; nothing written\n`, code);

export const planSectionRetirement: Planner<RetirementSelector> = (snap, selector) => {
  if (selector.mode === "retire" && !snap.archive().writesSupported()) return problem("archive file writes are not supported on this platform", 2);
  const result = snap.archive().physicalFacts((facts) => withSectionArchive(snap, selector, facts), { witness: true });
  return "value" in result ? result.value : problem(result.problem ?? "the companion archive cannot be verified");
};

function withSectionArchive(snap: WriteSnapshot, selector: RetirementSelector, facts: ArchivePhysicalFacts): WritePlan | CliResult {
  const { loaded, ledger } = snap.source;
  const witness = facts.witness;
  if (!witness || facts.manifest.encoding !== "ok" || facts.manifest.problems.length || facts.manifest.tornTail !== undefined) {
    return problem("the matching companion archive must be complete LF UTF-8");
  }
  const dependency = () => archiveReadSet(snap.file, true);
  if (dependency()[0]?.path !== witness.path) return problem("the companion archive path changed");
  snap.context.readSet = dependency;
  captureArchiveWitness(snap.context, witness.path, witness);
  const inventory = sectionClaimInventory(ledger);
  const held = retirementArchiveState(ledger, facts.manifest.frames, facts);
  if (held.problems.length) return problem(held.problems[0]!.problem);
  let line: number;
  let effect: ReturnType<typeof retireLayout> | ReturnType<typeof restoreLayout>;
  let identity: SectionFrameRef;
  let references: readonly SectionFrameRef[];
  let frames: FrameInput[] | undefined;
  const when = snap.dates();
  const date = when.given ?? when.today;
  if (selector.mode === "retire") {
    const eligible = inventory.ordinaryHeadings.filter(({ level, title }) => level === 3 && title === selector.title);
    if (selector.occurrence === undefined && eligible.length !== 1) {
      return problem(eligible.length ? `heading occurs at ${eligible.map(({ line }) => `L${line}`).join(", ")}; use --occurrence` : "no ordinary appendix H3 has that title", 2);
    }
    const section = eligible[(selector.occurrence ?? 1) - 1];
    if (!section) return problem("the requested heading occurrence is absent", 2);
    line = section.line;
    const live = resolveLiveSections(inventory, facts);
    const owned = [...live.claims.values()].filter(({ pointer }) => pointer.owner?.line === line).sort((a, b) => a.pointer.line - b.pointer.line);
    if (!owned.length || owned.some(({ identity }) => held.controls.has(sectionFrameIdentity(identity)))) return problem("the selected H3 needs visible whole pointers to unique original frames");
    const planned = retireLayout(loaded, { start: line - 1, end: section.span.end - 1, title: section.title,
      occurrence: selector.occurrence ?? 1, references: owned.map(({ identity }) => identity) });
    if ("problem" in planned) return problem(planned.problem);
    if (facts.manifest.frames.some((frame) => frame.kind === "section" && frame.key === planned.identity.key && frame.sha256 !== planned.identity.sha256)) {
      return problem("the proposed layout proof key is already used by another frame");
    }
    const existing = facts.exact("section", planned.identity.key, planned.identity.sha256);
    if (existing && (existing.count !== 1 || !held.controls.has(sectionFrameIdentity(planned.identity)))) return problem("the existing layout proof is physically ambiguous");
    identity = planned.identity;
    references = planned.layout.references;
    frames = [{ kind: "section", key: identity.key, title: ledgerVocabulary(loaded.lines).retiredLayoutTitle, date, payload: [planned.line] }];
    effect = planned;
  } else {
    const active = held.active.find(({ record }) => sectionFrameIdentity(record.identity) === sectionFrameIdentity(selector.identity));
    if (!active) return problem("the exact layout proof has no verified active slot");
    if (active.restoreProblem) return problem(active.restoreProblem);
    line = active.record.line;
    identity = selector.identity;
    references = active.layout.references;
    effect = restoreLayout(loaded, line - 1, active.layout, identity);
    if ("problem" in effect) return problem(effect.problem);
  }
  const after = effect.parsed;
  if (JSON.stringify(archiveFramingSnapshot(ledger)) !== JSON.stringify(archiveFramingSnapshot(after)) ||
      JSON.stringify(archivePayloadSnapshot(ledger)) !== JSON.stringify(archivePayloadSnapshot(after))) {
    return problem("the candidate would change other managed appendix payloads or their boundaries");
  }
  const reservations = archiveReservationFactsOf(facts.manifest.frames, facts.loadPayload, ledger.statuses.classOf);
  const freed = freedIdListWithArchiveFacts(ledger, after, reservations);
  if (freed.length) return problem(`the selected splice would release reserved IDs (${freed.join(", ")})`);
  const token = { value: planToken([selector, line, snap.openedIdentityKey(), loaded.doc.stat.sha256, witness.path, witness.owner,
    `${witness.stat.dev}:${witness.stat.ino}`, witness.sha256, effect.content, identity], date),
  stale: "issuemd section retirement: the reviewed layout or its archive changed; re-run --dry-run\n" };
  const verb = selector.mode === "retire" ? "retire" : "restore";
  const base = {
    change: { candidate: effect.candidate }, token,
    gate: {
      retirement: { mode: selector.mode, line, identity, references },
      retirementArchive: { witness, active: held.active.flatMap(({ record, children }) => [record.identity, ...children]),
        identities: { exact: facts.exact, prefix: facts.prefix } }, preserveTrailingBlanks: true,
      candidateParse: { content: effect.content, parsed: effect.parsed },
      ...(selector.mode === "retire" ? { archivedMarkers: { allowDrop: (marker) => marker.kind === "section" && marker.line >= line &&
        inventory.ordinaryHeadings.some((heading) => heading.line === line && marker.line < heading.span.end) } } : {}),
      receipt: `${verb} appendix section at L${line}`, previewReceipt: `${verb} appendix section at L${line}`,
      report: `${snap.dryRun ? "preview: " : ""}${verb} L${line}; ${effect.bytesSaved} main-ledger bytes removed (negative means restored)\n`,
      extra: { sectionRetirement: { mode: selector.mode, line, key: identity.key, sha256: identity.sha256, bytesSaved: effect.bytesSaved } },
    },
  } satisfies WritePlan;
  return frames ? { ...base, frames } : base;
}

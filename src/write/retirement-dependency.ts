import { fstatSync, lstatSync } from "node:fs";
import { archiveFileFor, frameIdentityKey, withArchivePhysicalFacts, payloadSha, type ArchivePhysicalFacts, type ArchiveWitness, type FrameIdentities, type FrameInput, type PublishedArchive } from "../archive-file.js";
import { withRegularFileNoFollow, writeAtomically } from "../io.js";
import { digestFile } from "../sidecar-write.js";
import { err, type CliResult } from "../cli-result.js";
import type { RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { resolveLiveSections, sectionClaimInventory } from "../section-claims.js";
import { hasRetirementSyntax, liveSectionRefusal, retirementSlotRefusal } from "../section-retirement-guard.js";
import { parseLedger } from "../ledger.js";
import { retirementArchiveState } from "../section-retirement-claims.js";
import type { SectionFrameRef } from "../section-retirement-proof.js";
import type { CommitOptions } from "../cli-commit.js";
import type { EditSource, Loaded } from "../edit-plan.js";

type Source = Pick<EditSource, "loaded" | "ledger">;
export type RetirementArchiveDependency = { witness: ArchiveWitness; active: SectionFrameRef[]; identities: FrameIdentities };

/** Fold claims using the same descriptor as another archive-dependent planner when available. */
export function retirementDependencyOf(ledger: Source["ledger"], facts: ArchivePhysicalFacts): RetirementArchiveDependency | CliResult | undefined {
  const active = retirementArchiveState(ledger, facts.manifest.frames, facts);
  const detail = active.problems[0]?.problem ?? active.active.find(({ restoreProblem }) => restoreProblem)?.restoreProblem;
  if (detail) return err(`issuemd: cannot protect a retirement slot: ${detail}; recover the matching companion archive first\n`, 3);
  if (!active.active.length) return undefined;
  if (!facts.witness || facts.manifest.encoding !== "ok" || facts.manifest.problems.length || facts.manifest.tornTail !== undefined) {
    return err("issuemd: the archive used by active retirement slots cannot be verified\n", 3);
  }
  return { witness: facts.witness, active: active.active.flatMap(({ record, children }) => [record.identity, ...children]), identities: { exact: facts.exact, prefix: facts.prefix } };
}

export function readRetirementDependency(source: Source) {
  if (!hasRetirementSyntax(source.ledger) || !sectionClaimInventory(source.ledger).slots.length) return undefined;
  const result = withArchivePhysicalFacts(source.loaded.path, (facts) => retirementDependencyOf(source.ledger, facts), { witness: true });
  if ("value" in result) return result.value;
  return err(`issuemd: cannot protect a retirement slot: ${result.problem ?? "its companion archive is unavailable"}\n`, 3);
}

function sameEntry(path: string, stat: ArchiveWitness["stat"]) {
  try {
    const now = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return !!now?.isFile() && now.dev === stat.dev && now.ino === stat.ino && now.size === stat.size &&
      now.mtimeNs === stat.mtimeNs && now.ctimeNs === stat.ctimeNs;
  } catch { return false; }
}

function exactWitness({ path, stat, sha256 }: ArchiveWitness) {
  const same = (actual: ArchiveWitness["stat"]) => actual.dev === stat.dev && actual.ino === stat.ino && actual.size === stat.size &&
    actual.mtimeNs === stat.mtimeNs && actual.ctimeNs === stat.ctimeNs;
  try {
    return withRegularFileNoFollow(path, (fd, opened) => same(fstatSync(fd, { bigint: true })) && digestFile(fd, opened).sha === sha256 && sameEntry(path, stat)) === true;
  } catch { return false; }
}

export function retirementArchiveGuard(context: RunContext, dependency?: RetirementArchiveDependency, prior?: CommitOptions["beforeReplace"]): CommitOptions["beforeReplace"] {
  if (!dependency) return prior;
  return companionGuard(context, dependency.witness, "the archive used by a retirement slot changed", prior);
}

function companionGuard(context: RunContext, witness: ArchiveWitness, message: string, prior?: CommitOptions["beforeReplace"]) {
  const stale = () => retryPreview(context, `issuemd: ${message}; re-run --dry-run\n`, "plan-changed");
  return { verify: () => prior?.verify() ?? (!exactWitness(witness) ? stale() : undefined),
    recheck: () => prior?.recheck() ?? (!sameEntry(witness.path, witness.stat) ? stale() : undefined) };
}

export function guardedRetirementOptions<T extends CommitOptions>(context: RunContext, source: Source, gate: T, frames: readonly FrameInput[] = []): T | CliResult {
  const dependency = gate.retirementArchive ?? readRetirementDependency(source);
  if (dependency && "code" in dependency) return dependency;
  if (!dependency) return gate;
  if (retiresOverActiveFrame(dependency, frames)) return err("issuemd: a pending archive frame overlaps an active retirement proof; restore the section first\n", 3);
  return { ...gate, retirementArchive: dependency, beforeReplace: retirementArchiveGuard(context, dependency, gate.beforeReplace),
    validateCandidate(candidate) {
      return gate.validateCandidate?.(candidate) ?? validateRetirementClaims(candidate, dependency, gate.retirement);
    } };
}

function validateRetirementClaims(candidate: Source["ledger"], dependency: RetirementArchiveDependency, transition?: CommitOptions["retirement"]) {
  const inventory = sectionClaimInventory(candidate);
  const { claims, claimants } = resolveLiveSections(inventory, dependency.identities);
  const keyFor = (identity: SectionFrameRef) => frameIdentityKey({ kind: "section", ...identity });
  const transferred = new Set(transition?.mode === "restore" ? transition.references.map(keyFor) : []);
  const protectedFrames = transition?.mode === "retire" ? [...dependency.active, ...transition.references] : dependency.active;
  for (const ref of protectedFrames) {
    const exact = keyFor(ref);
    if (claimants.has(exact) && !transferred.has(exact)) return err(`issuemd: a live section pointer would claim retired archive frame ${ref.key}\n`, 3);
  }
  if (transition?.mode === "restore") {
    const actual = [...claims.values()].filter(({ pointer }) => pointer.owner?.line === transition.line)
      .sort((a, b) => a.pointer.line - b.pointer.line).map(({ identity }) => keyFor(identity));
    const expected = transition.references.map(keyFor);
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
      return err("issuemd: the restored section would not exclusively own its original ordered archive frames\n", 3);
    }
  }
}

export function ungatedRetirementOptions(context: RunContext, source: Source, candidate: string[]) {
  if (!hasRetirementSyntax(source.ledger) && !candidate.some((line) => line.includes("issuemd:section-retired")) &&
      !source.ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=section "))) return {};
  const parsed = parseLedger(candidate.join("\n"));
  const refused = retirementSlotRefusal(source.ledger, parsed) ?? liveSectionRefusal(source.ledger, parsed);
  if (refused) return refused;
  const guarded = guardedRetirementOptions(context, source, {} as CommitOptions);
  return "code" in guarded ? guarded : guarded.validateCandidate?.(parsed) ?? guarded;
}

export function retiresOverActiveFrame(dependency: RetirementArchiveDependency | undefined, frames: readonly FrameInput[]): boolean {
  if (!dependency) return false;
  const keys = new Set(dependency.active.map(({ key, sha256 }) => `${key}\0${sha256.slice(0, 16)}`));
  return frames.some(({ kind, key, payload }) => kind === "section" && keys.has(`${key}\0${payloadSha(payload).slice(0, 16)}`));
}

/** Use the verified installed archive (rather than the pre-append bytes) for source replacement. */
export function replaceAfterArchiveFrames(context: RunContext, loaded: Loaded, content: string, ownsLock: () => boolean,
  published: PublishedArchive, dependency?: RetirementArchiveDependency, reviewedMove = false) {
  if (dependency && !published.durable || (dependency || reviewedMove) && !published.verified) {
    return { retirementRefusal: err(`issuemd: archive publication in '${published.name}' could not be verified${dependency ? " as durable" : ""}; the ledger was not changed\n`, 3) };
  }
  const guard = published.verified && (dependency || reviewedMove)
    ? companionGuard(context, published.verified, dependency ? "the archive used by a retirement slot changed" : "the archive used by the reviewed move changed") : undefined;
  const lookup = () => {
    if (!reviewedMove || !published.verified) return undefined;
    const location = archiveFileFor(loaded.path);
    if ("path" in location && location.path === published.verified.path) return undefined;
    return retryPreview(context, "issuemd: the companion archive lookup changed; re-run --dry-run\n", "plan-changed");
  };
  let refusal: CliResult | undefined;
  const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock,
    guard ? () => !(refusal = lookup() ?? guard.verify()) : undefined,
    guard ? () => !(refusal = guard.recheck() ?? lookup()) : undefined);
  return refusal ? { retirementRefusal: { ...refusal, stderr: `${refusal.stderr}the ledger was not changed; an archive revision may already be present\n` } } : written;
}

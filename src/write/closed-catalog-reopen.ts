import { frameIdentityKey, type ArchivePhysicalFacts } from "../archive-file.js";
import { resolveClosedIssueArchiveClaims } from "../closed-issue-archive-claims.js";
import { editClosedCatalog } from "../closed-issue-catalog.js";
import { inPlaceMarkers, inPlacePointerLabels, parseLedger } from "../ledger.js";
import { bodyBlocksFor } from "../document-index.js";
import { finalizeCandidate, type EditSource } from "../edit-plan.js";
import { findRow } from "../ledger-read.js";
import { planReopenCandidate } from "../reopen-workflow.js";
import { shellQuote } from "../cli-text.js";

/** Prepare the ownership transfer in the verified descriptor scope. No ledger
 * or archive mutation happens here; publication must install the residual
 * root and the restored body together. */
export function prepareClosedCatalogReopen(source: EditSource, archive: ArchivePhysicalFacts, id: string) {
  const { ledger, loaded } = source;
  const found = findRow(ledger, id);
  if (found?.table !== "closed") return { problem: `#${id} is not a closed issue` };
  const { active, problems } = resolveClosedIssueArchiveClaims(ledger, archive, new Set([id]));
  if (problems.length) return { problem: problems[0]!.problem };
  const claim = active.get(id);
  if (!claim) return { problem: `#${id} has no verified closed catalog root` };

  // Restoring the raw body restores the original short locators. They must
  // remain unambiguous even among superseded physical evidence frames.
  const restoredEvidence = claim.bodyEvidence.map(({ frame }) => frame);
  for (const frame of restoredEvidence) {
    const candidates = archive.prefix(frame.kind, frame.key, frame.sha256.slice(0, 16));
    if (candidates.length !== 1 || candidates[0]!.count !== 1 || candidates[0]!.meta.sha256 !== frame.sha256) {
      return { problem: `#${id}'s restored evidence prefix ${frame.sha256.slice(0, 16)} is not physically unique` };
    }
  }
  const bodyFrame = claim.members.find(({ kind }) => kind === "body");
  const body = bodyFrame ? archive.loadPayload(bodyFrame) : undefined;
  if (bodyFrame && !body) return { problem: `#${id}'s catalog body could not be recovered` };
  const reopen = planReopenCandidate({
    source, found, idText: id, file: loaded.path, quotedFile: shellQuote(loaded.path),
    reopenStatus: ledger.statuses.defaults.open, skeleton: false,
    readCriteriaArchive: () => undefined,
    readBodyFrame: () => ({ problem: "no verified legacy body for this catalog entry" }),
    catalog: { body, criteria: claim.criteria?.value },
  });
  if ("code" in reopen) return { problem: reopen.message.trimEnd() };
  const candidate = finalizeCandidate(loaded, reopen.edit.candidate, reopen.preserveTrailingBlanks).parsed;
  if (!evidenceHasLiveOwner(candidate, id, body, claim.bodyEvidence)) {
    return { problem: `#${id}'s restored body cannot take a live evidence claim at its original position` };
  }
  const restored = new Set(restoredEvidence.map(frameIdentityKey));
  const transfer = claim.members.filter((frame) => frame.kind === "body" || frame.kind === "criteria" || restored.has(frameIdentityKey(frame)));
  const residual = editClosedCatalog(claim.catalog, transfer.map((remove) => ({ remove })));
  if ("problem" in residual) return residual;
  return { ...residual, sourceRoot: claim.root, body, criteria: claim.criteria?.value, restoredEvidence, reopen };
}

function evidenceHasLiveOwner(
  candidate: ReturnType<typeof parseLedger>, id: string, body: readonly string[] | undefined,
  evidence: readonly { offset: number; frame: { key: string; sha256: string } }[],
): boolean {
  const blocks = bodyBlocksFor(candidate, id);
  if (blocks.length !== 1) return false;
  if (!body || evidence.length === 0) return evidence.length === 0;
  const block = blocks[0]!;
  const labels = inPlacePointerLabels(candidate);
  const markers = inPlaceMarkers(candidate).filter(({ kind, line, inKeptBody }) =>
    kind === "evidence" && !inKeptBody && block.line < line && line <= block.end);
  if (markers.length !== evidence.length) return false;
  const byIdentity = new Map(markers.map((marker) => [`${marker.id}:${marker.sha16}`, marker]));
  return byIdentity.size === markers.length && evidence.every(({ offset, frame }) => {
    const marker = byIdentity.get(`${frame.key}:${frame.sha256.slice(0, 16)}`);
    return marker && (labels.get(marker.line) ?? 0) > block.line && candidate.lines[marker.line - 1] === body[offset];
  });
}

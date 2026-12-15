import { frameIdentityKey, type ArchivePhysicalFacts } from "../archive-file.js";
import { resolveClosedIssueArchiveClaims } from "../closed-issue-archive-claims.js";
import { editClosedCatalog } from "../closed-issue-catalog.js";
import { bodyBlocks, inPlacePointerLabels, parseLedger } from "../ledger.js";
import { idText } from "../issue-id.js";
import { findRow } from "../ledger-read.js";

/** Prepare the ownership transfer in the verified descriptor scope. No ledger
 * or archive mutation happens here; publication must install the residual
 * root and the restored body together. */
export function prepareClosedCatalogReopen(ledger: ReturnType<typeof parseLedger>, archive: ArchivePhysicalFacts, id: string) {
  if (findRow(ledger, id)?.table !== "closed") return { problem: `#${id} is not a closed issue` };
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
  if (body && restoredEvidence.length) {
    // The body crosses from an archive payload to ordinary open Markdown.
    // A bare or otherwise masked marker cannot take ownership in that view.
    const framing = ["## 索引", "", "## 已关闭", "", "## 正文", ""];
    const openBody = parseLedger([...framing, ...body].join("\n"));
    const sections = bodyBlocks(openBody);
    const labels = inPlacePointerLabels(openBody);
    if (sections.length !== 1 || idText(sections[0]!.id) !== id ||
      claim.bodyEvidence.some(({ offset }) => !labels.has(framing.length + offset + 1))) {
      return { problem: `#${id}'s restored body cannot take a live evidence claim at its original position` };
    }
  }
  const restored = new Set(restoredEvidence.map(frameIdentityKey));
  const transfer = claim.members.filter((frame) => frame.kind === "body" || frame.kind === "criteria" || restored.has(frameIdentityKey(frame)));
  const residual = editClosedCatalog(claim.catalog, transfer.map((remove) => ({ remove })));
  if ("problem" in residual) return residual;
  return { ...residual, sourceRoot: claim.root, body, criteria: claim.criteria?.value, restoredEvidence };
}

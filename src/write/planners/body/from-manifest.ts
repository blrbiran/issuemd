/**
 * `body --from-manifest` (round 73 Task 9b): replace several open bodies in
 * one reviewed batch. The executor opens the ledger with the manifest
 * (`ApplyPolicy.open`), computes and compares the plan token
 * (`manifestPlanTokenOf`), and previews without the gate, as before.
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { trimBlank } from "../../../cli-shared.js";
import { err } from "../../../cli-result.js";
import { isPointerLabel } from "../../../compaction.js";
import { terminate } from "../../../edit-plan.js";
import { joinDocument } from "../../../io.js";
import { archivePayloadSnapshot, archiveFramingSnapshot, bodyBlocks, parseLedger, type Diagnostic } from "../../../ledger.js";
import { isCriteriaLabel, insertBlock, removeLines } from "../../../ledger-edit.js";
import { spanText } from "../../../ledger-read.js";
import { ARCHIVED_REMOVE, lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, type LostMarker } from "../../../marker-guard.js";
import { parsePlanToken, planTokenFor } from "../../../body-manifest.js";
import { reconcileStamps, stampCountsLine, type StampCounts } from "../../../round-stamps.js";
import { normaliseBody, withStampCounts, criteriaLoss, criteriaChangedLine, shownItems, criteriaLossLine, criteriaLossDiagnostic } from "../../../commands/write-shared.js";
import type { CliResult } from "../../../cli-result.js";
import type { WriteSnapshot } from "../../snapshot.js";
import type { Planner } from "../../types.js";
import { blockReport, duplicateLabelNotice, PREAMBLE_BLOCK, removedTextNotice, unclosedFenceBefore } from "./blocks.js";

export type FromManifestInput = { manifest: string };

/**
 * The plan token (round 39): the ledger's identity and bytes, the manifest's
 * and every item's path, parent and bytes, the candidate, dated by the given
 * v2 token or today; a given v1 token is compared as v1.
 */
export function manifestPlanTokenOf(snap: WriteSnapshot, manifest: string, given: string | undefined, candidate: readonly string[]): string {
  const captured = snap.input(manifest, { manifest: true });
  const { doc, lines } = snap.source.loaded;
  const { today, given: givenDate } = snap.dates();
  return planTokenFor({
    version: 1,
    ledger: { ...snap.identityKey(), hash: createHash("sha256").update(captured.ledger.bytes).digest("hex") },
    manifest: { path: captured.manifestPath, parent: captured.manifestParentIdentity, hash: createHash("sha256").update(captured.manifestBytes).digest("hex") },
    items: captured.items.map((item) => ({ id: item.id, path: item.path, parent: item.parentIdentity, hash: createHash("sha256").update(item.bytes).digest("hex") })),
    candidate: createHash("sha256").update(joinDocument(terminate([...candidate], doc, lines), doc), "utf8").digest("hex"),
    options: { apply: true },
  }, givenDate ?? today, given != null ? parsePlanToken(given) : undefined);
}

export const planBodyFromManifest: Planner<FromManifestInput> = (snap, { manifest }) => {
  const { file, dryRun: dry } = snap;
  const captured = snap.input(manifest, { manifest: true });
  const { loaded, ledger, warnings: checked } = snap.source;
  const { doc, lines } = loaded;

  // Resolve each manifest item to one open, uniquely-owned body block.
  const blocks = bodyBlocks(ledger);
  type Target = { id: string; incoming: string[]; block: (typeof blocks)[number]; dropCriteria: boolean; allowRemove: string[] };
  const targets: Target[] = [];
  const itemStamps = new Map<string, StampCounts>();
  const unchangedViews: Record<string, unknown>[] = [];
  for (const item of captured.items) {
    const ownerRows = [
      ...ledger.rows.open.map((row) => ({ table: "open" as const, row })),
      ...ledger.rows.closed.map((row) => ({ table: "closed" as const, row })),
    ].filter(({ row }) => row.ids.some((span) => spanText(span) === item.id));
    const unreadable = ledger.unreadable.filter((row) => (row.ids ?? []).some((span) => spanText(span) === item.id));
    const owners = ownerRows.length + unreadable.length;
    if (owners !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owners} owners; each id must appear exactly once\n`, 2);
    if (unreadable.length > 0 || ownerRows[0]!.table !== "open") {
      return err(`issuemd body --from-manifest: #${item.id} is not an open issue\n`, 2);
    }
    const owned = blocks.filter((block) => spanText(block.id) === item.id);
    if (owned.length !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owned.length} body blocks; expected exactly one\n`, 2);
    // Same rule as one `body` write (dogfood #228): a block an unclosed fence
    // runs on from ends at EOF, and replacing it would swallow what follows.
    const openFence = unclosedFenceBefore(checked, owned[0]!.end);
    if (openFence) {
      return err(`issuemd body --from-manifest: an unclosed code fence opens at ${openFence}; #${item.id}'s body cannot be located safely; ` +
        "close the fence first; nothing written\n", 3);
    }
    const normalised = normaliseBody(item.bytes.toString("utf8"), "body --from-manifest", `#${item.id}: item file '${basename(item.path)}'`);
    if ("code" in normalised) return normalised;
    // Identical bodies are a no-op; skipping them keeps the original spacing
    // instead of re-normalising it through insertBlock.
    const current = trimBlank(lines.slice(owned[0]!.line, owned[0]!.end));
    // Stamps first (round 38 §8 R7): every check below, and the --if-plan
    // digest of the candidate, sees the reconciled lines.
    const reconciled = reconcileStamps(current, normalised.lines);
    const counts = { restored: reconciled.restored, dropped: reconciled.dropped, stripped: reconciled.stripped };
    if (stampCountsLine(counts)) itemStamps.set(item.id, counts);
    // An item the reconciled text leaves unchanged writes nothing; like a
    // single restore-only replace it still reports its stamp counts, in an
    // items[] entry marked noChanges, so the total stays the items' sum.
    // Round 41 G3: trailing blank lines alone are no change (middle lines stay byte-exact).
    const wanted = trimBlank(reconciled.lines);
    if (current.length === wanted.length && current.every((line, index) => line === wanted[index])) {
      if (itemStamps.has(item.id)) unchangedViews.push({ id: item.id, noChanges: true, stamps: counts });
      continue;
    }
    targets.push({ id: item.id, incoming: reconciled.lines, block: owned[0]!, dropCriteria: !!item.dropCriteria, allowRemove: item.allowRemove ?? [] });
  }
  const totalStamps: StampCounts = { restored: 0, dropped: 0, stripped: 0 };
  for (const counts of itemStamps.values()) {
    totalStamps.restored += counts.restored;
    totalStamps.dropped += counts.dropped;
    totalStamps.stripped += counts.stripped;
  }
  // Overlapping payloads would make the reverse-order splice ambiguous.
  const spans = targets.map((target) => [target.block.line, target.block.end] as const).sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < spans.length; index++) {
    if (spans[index]![0] <= spans[index - 1]![1]) {
      return err("issuemd body --from-manifest: two selected bodies overlap; split the row first\n", 2);
    }
  }

  // Build the candidate by replacing each block's content in reverse order.
  let candidate = [...lines];
  const criteriaReports: string[] = [];
  const blockReports: string[] = [];
  const batchWarnings: Diagnostic[] = [];
  const itemViews: Record<string, unknown>[] = [];
  const refusals: string[] = [];
  for (const target of [...targets].sort((a, b) => b.block.line - a.block.line)) {
    const { block, incoming } = target;
    const heading = candidate[block.line - 1]!;
    const beforeBody = candidate.slice(block.line, block.end);
    // The same criteria rule as one `body --body-file` (dogfood #217): a wipe
    // needs the item's own "dropCriteria": true; a partial loss is named.
    const loss = criteriaLoss([heading, "", ...beforeBody], [heading, "", ...incoming]);
    if (loss.lost.length > 0 && loss.before.length > 0 && loss.after.length === 0 && !target.dropCriteria) {
      refusals.push(`#${target.id} would remove all ${loss.before.length} criteria items for #${target.id}: ${shownItems(loss.lost)}; ` +
        "keep them, or set \"dropCriteria\": true on that item");
    }
    if (loss.before.length !== loss.after.length) criteriaReports.push(`#${target.id} criteria: ${loss.before.length} → ${loss.after.length}`);
    if (loss.lost.length > 0) {
      if (loss.after.length > 0) criteriaReports.push(criteriaLossLine(target.id, loss).trimEnd());
      batchWarnings.push(criteriaLossDiagnostic(target.id, block.line, loss, loss.after.length === 0, "\"dropCriteria\": true"));
    }
    const reworded = criteriaChangedLine(target.id, loss).trimEnd();
    if (reworded) criteriaReports.push(reworded);
    // A batch can drop the newest review round with no structural error
    // (dogfood #215); every removed or emptied non-empty block must be named
    // in the item's "allowRemove". Criteria blocks follow the criteria rule.
    // Shrinks and removals are W280 records as in a single `body --body-file`
    // (round 38): one comparison, reported, never gated beyond allowRemove.
    const blocksReport = blockReport(target.id, block.line, [heading, "", ...beforeBody], [heading, "", ...incoming]);
    const removed = blocksReport.lost;
    batchWarnings.push(...blocksReport.warnings);
    // A pointer block's removal is governed by the marker rule below:
    // "(archived)" covers both the marker and its **外移记录** label.
    const archivedOk = target.allowRemove.includes(ARCHIVED_REMOVE);
    const unlisted = removed.filter(({ label }) => !isCriteriaLabel(label) && !target.allowRemove.includes(label) &&
      !(archivedOk && isPointerLabel(label)));
    if (unlisted.length > 0) {
      refusals.push(`#${target.id} would remove non-empty block(s) ${unlisted.map(({ label, emptied }) => label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**${emptied ? " (emptied)" : ""}`).join(", ")}; ` +
        `list them in that item's "allowRemove" to delete them on purpose`);
    }
    const duplicate = duplicateLabelNotice(target.id, [heading, "", ...incoming], block.line - 1);
    if (duplicate) blockReports.push(duplicate.trimEnd());
    // Name the item on every block line: a batch report mixes several ids.
    const delta = blocksReport.delta.trimEnd();
    if (delta) blockReports.push(delta.split("\n").map((line) => `#${target.id} ${line}`).join("\n"));
    const emptied = removedTextNotice(target.id, removed).trimEnd();
    if (emptied) blockReports.push(emptied);
    if (blocksReport.shrinkNotice) blockReports.push(blocksReport.shrinkNotice.trimEnd());
    itemViews.unshift({
      id: target.id,
      bytes: Buffer.byteLength(incoming.join("\n"), "utf8"),
      blocks: { added: blocksReport.added, removed, ...(blocksReport.renamed.length > 0 ? { renamed: blocksReport.renamed } : {}) },
      criteria: { from: loss.before.length, to: loss.after.length, removed: loss.lost, ...(loss.changed.length > 0 ? { changed: loss.changed } : {}) },
      ...(itemStamps.has(target.id) ? { stamps: itemStamps.get(target.id) } : {}),
    });
    // Same splice as a single `body --body-file`, so a batch and the
    // equivalent serial writes leave identical bytes (separator blank line
    // before the next heading included).
    candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, "", ...incoming]);
  }
  const candidateContent = joinDocument(candidate, doc);
  const candidateDoc = parseLedger(candidateContent);
  // The marker guard (spec §15.6), per item: a dropped evidence pointer needs
  // that item's allowRemove: ["(archived)"]. Checked here as well as in the
  // gate because --dry-run never reaches the gate.
  const archivedAllowed = (marker: LostMarker) => targets.some((target) => target.allowRemove.includes(ARCHIVED_REMOVE) &&
    marker.line > target.block.line && marker.line <= target.block.end);
  const lostMarkers = lostArchiveMarkers(ledger, candidateDoc);
  const unexcused = unexcusedMarkers(lostMarkers, archivedAllowed);
  if (unexcused.length > 0) {
    const refusal = markerLossRefusal(file, unexcused, undefined, ledger);
    return { ...refusal, stderr: refusal.stderr.replace(/^issuemd:/, "issuemd body --from-manifest:") };
  }
  const orphaned = orphanWarning(lostMarkers, 'allowRemove: ["(archived)"]');
  if (orphaned) blockReports.push(orphaned.trimEnd());
  if (refusals.length > 0) {
    return err(`issuemd body --from-manifest: nothing written:\n${refusals.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }

  // Proof 1: everything outside the selected bodies is byte-identical. Remove
  // the selected blocks from both sides and compare what is left.
  const strip = (source: string[], selected: (typeof targets)[number]["block"][]) => {
    const sorted = [...selected].sort((a, b) => b.line - a.line);
    let out = [...source];
    for (const block of sorted) out = [...out.slice(0, block.line - 1), ...out.slice(block.end)];
    return out;
  };
  const oldSelected = targets.map((target) => target.block);
  const newBlocks = bodyBlocks(candidateDoc);
  const newSelected = targets.map((target) => {
    const found = newBlocks.find((block) => spanText(block.id) === target.id);
    if (!found) return undefined;
    return found;
  });
  if (newSelected.some((block) => block == null)) {
    return err("issuemd body --from-manifest: a selected body vanished from the candidate; nothing written\n", 3);
  }
  const oldRemainder = strip(lines, oldSelected);
  const newRemainder = strip(candidate, newSelected as (typeof targets)[number]["block"][]);
  if (JSON.stringify(oldRemainder) !== JSON.stringify(newRemainder)) {
    return err("issuemd body --from-manifest: the batch would change bytes outside the selected bodies; nothing written\n", 3);
  }
  // Proof 2: a selected body must not (re)define a link reference that already
// exists elsewhere in the ledger with a different target — an untouched
// `[x][ref]` elsewhere would then silently follow the new definition. The body
// being replaced does not carry that definition away, so comparing the whole
// document's old/new maps misses it; compare selected-body definitions against
// everything outside the selected bodies.
  const refDefs = (source: string[]) => {
    const map = new Map<string, string>();
    for (const line of source) {
      const match = /^\s{0,3}\[([^\]]+)\]:\s*(\S.*)$/.exec(line);
      if (match) map.set(match[1]!.trim().toLowerCase(), match[2]!.trim());
    }
    return map;
  };
  const outsideRefs = refDefs(oldRemainder);
  for (const target of targets) {
    for (const [name, targetUrl] of refDefs([`### Issue ${target.id}: x`, "", ...target.incoming])) {
      const existing = outsideRefs.get(name);
      if (existing != null && existing !== targetUrl) {
        return err(`issuemd body --from-manifest: #${target.id} retargets link reference [${name}] (already ${existing}); nothing written\n`, 3);
      }
    }
  }
  // Proof 3: no archive (visible, hidden or malformed) changes its framing or payload.
  if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidateDoc) ||
      archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(candidateDoc)) {
    return err("issuemd body --from-manifest: the batch would change a kept-body archive; nothing written\n", 3);
  }

  const report = [
    ...targets.map((target) => `#${target.id} body replaced, ${Buffer.byteLength(target.incoming.join("\n"), "utf8")} bytes`),
    ...criteriaReports,
    ...blockReports.filter(Boolean),
  ].join("\n");

  if (targets.length === 0) {
    return {
      change: { unchanged: { preview: dry, diff: dry, snapshotNote: false } },
      gate: {},
      finish: (result: CliResult) => withStampCounts(unchangedViews.length > 0 && result.code === 0 && result.meta
        ? { ...result, meta: { ...result.meta, extra: { items: unchangedViews } } } : result, totalStamps),
    };
  }
  return {
    change: { candidate },
    gate: {
      candidateParse: { content: candidateContent, parsed: candidateDoc },
      receipt: `body --from-manifest (${targets.length} bodies)`, writeWarnings: batchWarnings, archivedMarkers: { allowDrop: archivedAllowed },
    },
    ungatedPreview: { report, warnings: batchWarnings },
    finish(result) {
      if (result.code !== 0) return result;
      const items = { items: [...itemViews, ...unchangedViews] };
      // The executor's ungated preview: the items join its meta.
      if (result.meta?.dryRun) return withStampCounts({ ...result, meta: { ...result.meta, extra: items } }, totalStamps);
      const tagged = result.meta ? { ...result, meta: { ...result.meta, report, extra: items } } : result;
      return withStampCounts({ ...tagged, stderr: result.stderr + (report ? `${report}\n` : "") }, totalStamps);
    },
  };
};

import { rankRoundBlocks, roundBlocks, type RoundBlock } from "../compaction.js";
import type { parseLedger } from "../ledger.js";
import { stripVisibleStamps } from "../round-stamps.js";

type Ledger = ReturnType<typeof parseLedger>;

export type RemovedBlock = { label: string; lines: number; bytes: number; emptied?: true };
type CompareLosses = (before: string[], after: string[]) => RemovedBlock[];

/** Report payload changes and losses within the same rounds compaction keeps. */
export function newestRoundChanges(before: Ledger, after: Ledger, id: string, compareLosses?: CompareLosses) {
  const source = roundBlocks(before, id).blocks;
  if (source.length === 0) return { replacedNewest: [], removedNewest: [] as RemovedBlock[] };
  const { keep } = rankRoundBlocks(source, 1, new Set(), before.lines);
  const newest = source.filter((block) => keep.get(block) === "latest 1");
  const removedNewest: RemovedBlock[] = [];
  if (newest.length === 0) return { replacedNewest: [], removedNewest };
  const group = (blocks: readonly RoundBlock[]) => {
    const labels = new Map<string, RoundBlock[]>();
    for (const block of blocks) {
      const same = labels.get(block.label);
      if (same) same.push(block);
      else labels.set(block.label, [block]);
    }
    return labels;
  };
  const sourceLabels = group(source);
  const candidate = roundBlocks(after, id).blocks;
  const candidateLabels = group(candidate);
  const payload = (ledger: Ledger, block: RoundBlock) => ledger.lines.slice(block.from, block.to);
  const replacedNewest = newest.flatMap((block) => {
    const candidates = candidateLabels.get(block.label) ?? [];
    const sameStamp = (other: RoundBlock) => other.stamp === block.stamp && other.stampDate === block.stampDate;
    const afterStamp = block.stamp == null ? [] : candidates.filter(sameStamp);
    const match = afterStamp.length === 1 && sourceLabels.get(block.label)!.filter(sameStamp).length === 1 ? afterStamp[0] :
      candidates.length === 1 && sourceLabels.get(block.label)!.length === 1 ? candidates[0] : undefined;
    const oldLines = payload(before, block);
    if (compareLosses) {
      // Match the parent round before comparing its labels: equal riding blocks
      // can occur in other rounds, and their order is not evidence of ownership.
      const withStamp = block.stamp == null ? [] : candidate.filter(sameStamp);
      const owner = withStamp.length === 1 && source.filter(sameStamp).length === 1 ? withStamp[0] : match;
      if (owner || withStamp.length === 0) removedNewest.push(...compareLosses(oldLines, owner ? payload(after, owner) : []));
    }
    if (!match) return [];
    const withoutStamps = (lines: string[]) => stripVisibleStamps(lines, 0, lines.length).lines.join("\n");
    const oldText = withoutStamps(oldLines);
    const newText = withoutStamps(payload(after, match));
    if (oldText === newText) return [];
    return [{ label: block.label, lines: { before: block.to - block.from, after: match.to - match.from },
      bytes: { before: Buffer.byteLength(oldText), after: Buffer.byteLength(newText) }, stampKept: block.stamp != null && sameStamp(match) }];
  });
  return { replacedNewest, removedNewest };
}

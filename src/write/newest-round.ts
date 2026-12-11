import { rankRoundBlocks, roundBlocks, type RoundBlock } from "../compaction.js";
import type { parseLedger } from "../ledger.js";
import { stripVisibleStamps } from "../round-stamps.js";

type Ledger = ReturnType<typeof parseLedger>;

/** Report changed payloads, not the stamps reconciled by the replacement. */
export function newestRoundRewrites(before: Ledger, after: Ledger, id: string) {
  const source = roundBlocks(before, id).blocks;
  if (source.length === 0) return [];
  const { keep } = rankRoundBlocks(source, 1, new Set());
  const newest = source.filter((block) => keep.get(block) === "latest 1");
  if (newest.length === 0) return [];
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
  const candidateLabels = group(roundBlocks(after, id).blocks);
  const payload = (ledger: Ledger, block: RoundBlock) => {
    const lines = ledger.lines.slice(block.from, block.to);
    return stripVisibleStamps(lines, 0, lines.length).lines.join("\n");
  };
  return newest.flatMap((block) => {
    const candidates = candidateLabels.get(block.label) ?? [];
    const sameStamp = (other: RoundBlock) => other.stamp === block.stamp && other.stampDate === block.stampDate;
    const afterStamp = block.stamp == null ? [] : candidates.filter(sameStamp);
    const match = afterStamp.length === 1 && sourceLabels.get(block.label)!.filter(sameStamp).length === 1 ? afterStamp[0] :
      candidates.length === 1 && sourceLabels.get(block.label)!.length === 1 ? candidates[0] : undefined;
    if (!match) return [];
    const oldText = payload(before, block);
    const newText = payload(after, match);
    if (oldText === newText) return [];
    return [{ label: block.label, lines: { before: block.to - block.from, after: match.to - match.from },
      bytes: { before: Buffer.byteLength(oldText), after: Buffer.byteLength(newText) }, stampKept: block.stamp != null && sameStamp(match) }];
  });
}

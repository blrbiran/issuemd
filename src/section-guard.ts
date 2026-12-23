import { sectionClaimInventory, type SectionClaimInventory } from "./section-claims.js";
import { err, type CliResult } from "./cli-result.js";
import type { parseLedger } from "./ledger.js";

type Boundary = SectionClaimInventory["boundaries"][number];
type Ledger = ReturnType<typeof parseLedger>;

const sameBoundary = (left: Boundary | undefined, right: Boundary | undefined) =>
  left && right ? left.level === right.level && left.raw === right.raw && left.ordinal === right.ordinal : left === right;

/** Whole live pointers by frame, each with every line that holds one. */
function wholePointers({ pointers }: SectionClaimInventory) {
  const groups = new Map<string, SectionClaimInventory["pointers"][number][]>();
  for (const pointer of pointers) {
    if (pointer.status !== "whole") continue;
    const key = `${pointer.key}\0${pointer.sha16}`;
    const matches = groups.get(key);
    if (matches) matches.push(pointer);
    else groups.set(key, [pointer]);
  }
  return groups;
}

/** Preserve whole live pointers at the same structural owner unless the write transfers them. */
export function liveSectionRefusal(before: Ledger, after: Ledger, transfer?: ReadonlySet<number>): CliResult | undefined {
  if (!before.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=section "))) return undefined;
  const candidate = wholePointers(sectionClaimInventory(after));
  for (const [key, pointers] of wholePointers(sectionClaimInventory(before))) {
    const [pointer] = pointers;
    if (!pointer?.owner || pointers.length !== 1 || transfer?.has(pointer.line)) continue;
    const matches = candidate.get(key);
    const owner = matches?.[0]?.owner;
    if (matches?.length !== 1 || !sameBoundary(pointer.owner, owner) || !sameBoundary(pointer.owner.appendix, owner?.appendix)) {
      return err(`issuemd: refusing to write; the live section pointer at L${pointer.line} would lose its exclusive structural owner\n`, 3);
    }
  }
}

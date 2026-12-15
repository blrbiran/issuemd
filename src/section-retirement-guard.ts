import { sectionClaimInventory, type SectionClaimInventory } from "./section-claims.js";
import { err, type CliResult } from "./cli-result.js";
import type { parseLedger } from "./ledger.js";
import type { SectionFrameRef } from "./section-retirement-proof.js";

export type RetirementTransition = { mode: "retire" | "restore"; line: number; identity: SectionFrameRef; references: readonly SectionFrameRef[] };
type Boundary = SectionClaimInventory["boundaries"][number];
type Ledger = ReturnType<typeof parseLedger>;
type Slot = SectionClaimInventory["slots"][number];

function sameBoundary(left: Boundary | undefined, right: Boundary | undefined, target?: RetirementTransition) {
  if (!left || !right) return left === right;
  if (target && left.line === target.line && right.line === target.line) return true;
  return left.level === right.level && left.raw === right.raw && left.ordinal === right.ordinal;
}

export function hasRetirementSyntax(ledger: Ledger): boolean {
  return ledger.lines.some((line) => line.includes("issuemd:section-retired"));
}

/** A visible slot can change only through its one exact reviewed layout splice. */
export function retirementSlotRefusal(before: Ledger, after: Ledger, transition?: RetirementTransition): CliResult | undefined {
  if (!transition && !hasRetirementSyntax(before) && !hasRetirementSyntax(after)) return undefined;
  const from = sectionClaimInventory(before);
  const to = sectionClaimInventory(after);
  const matched = (slot: Slot) => transition !== undefined && slot.line === transition.line &&
    slot.identity?.key === transition.identity.key && slot.identity?.sha256 === transition.identity.sha256;
  const refusal = (text: string) => err(`issuemd: refusing to alter a retirement slot: ${text}; restore the section first\n`, 3);
  if (transition && !(transition.mode === "retire" ? to : from).slots.some(matched)) return refusal("the reviewed slot boundary is missing or ambiguous");
  const left = transition?.mode === "restore" ? from.slots.filter((slot) => !matched(slot)) : from.slots;
  const right = transition?.mode === "retire" ? to.slots.filter((slot) => !matched(slot)) : to.slots;
  if (left.length !== right.length) return refusal("a visible slot would be added, duplicated, hidden, or removed");
  for (let index = 0; index < left.length; index++) {
    const previous = left[index]!;
    const next = right[index]!;
    if (previous.problem || next.problem || previous.raw !== next.raw || !sameBoundary(previous.appendix, next.appendix) ||
        !sameBoundary(previous.previous, next.previous, transition) || !sameBoundary(previous.next, next.next, transition)) {
      return refusal(`the slot at L${previous.line} or its neighbors changed`);
    }
  }
}

/** Preserve whole live pointers at the same structural owner unless the selected splice consumes them. */
export function liveSectionRefusal(before: Ledger, after: Ledger, transfer?: ReadonlySet<number>, transition?: RetirementTransition): CliResult | undefined {
  if (!before.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=section "))) return undefined;
  const left = sectionClaimInventory(before);
  const right = sectionClaimInventory(after);
  const scoped = (inventory: typeof left) => {
    const groups = new Map<string, (typeof left.pointers)[number][]>();
    for (const pointer of inventory.pointers) {
      if (pointer.status !== "whole") continue;
      const key = `${pointer.key}\0${pointer.sha16}`;
      const matches = groups.get(key);
      if (matches) matches.push(pointer);
      else groups.set(key, [pointer]);
    }
    return groups;
  };
  const candidate = scoped(right);
  const replaced = transition && left.boundaries.find(({ line }) => line === transition.line);
  const inserted = transition && right.boundaries.find(({ line }) => line === transition.line);
  for (const [key, pointers] of scoped(left)) {
    const [p] = pointers;
    if (!p?.owner || pointers.length !== 1 || transfer?.has(p.line) ||
        (transition?.mode === "retire" && p.owner.line === transition.line && transition.references.some(({ key, sha256 }) => key === p.key && sha256.startsWith(p.sha16)))) continue;
    const matches = candidate.get(key);
    const owner = matches?.[0]?.owner;
    const ordinal = p.owner.ordinal - (replaced?.raw === p.owner.raw && replaced.line < p.owner.line ? 1 : 0) +
      (inserted?.raw === p.owner.raw && inserted.line < (owner?.line ?? 0) ? 1 : 0);
    if (matches?.length !== 1 || !owner || owner.raw !== p.owner.raw || owner.ordinal !== ordinal || !sameBoundary(p.owner.appendix, owner.appendix)) {
      return err(`issuemd: refusing to write; the live section pointer at L${p.line} would lose its exclusive structural owner\n`, 3);
    }
  }
}

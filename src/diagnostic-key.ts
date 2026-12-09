/**
 * The identity two diagnostics share when they report the same problem
 * (`code|id|message`, not the line). Pure, so the write planners can count
 * introduced warnings without importing the commit module.
 */
import type { Diagnostic } from "./ledger.js";

export const diagnosticKey = (d: Diagnostic) => `${d.code}|${d.id ?? ""}|${d.message}`;

/**
 * `list` minus `base` as multisets of keys, in `list` order. Count, don't set:
 * several codes (E110, E108, E122, …) carry no id, so one copy in `base`
 * covers exactly one identical copy in `list`, no more.
 */
export function diagnosticsBeyond(list: readonly Diagnostic[], base: readonly Diagnostic[]): Diagnostic[] {
  const budget = new Map<string, number>();
  for (const diagnostic of base) budget.set(diagnosticKey(diagnostic), (budget.get(diagnosticKey(diagnostic)) ?? 0) + 1);
  return list.filter((diagnostic) => {
    const remaining = budget.get(diagnosticKey(diagnostic)) ?? 0;
    if (remaining > 0) budget.set(diagnosticKey(diagnostic), remaining - 1);
    return remaining === 0;
  });
}

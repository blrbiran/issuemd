/**
 * The identity two diagnostics share when they report the same problem
 * (`code|id|message`, not where it is). Line references inside the message
 * (`L61–L61`, `closed row L48`) are not part of it: a write that shifts lines
 * above an existing problem has not introduced a new one (2026-12-18 review
 * of the write-gate design). Pure, so the write planners can count introduced
 * warnings without importing the commit module.
 */
import type { Diagnostic } from "./ledger.js";

/**
 * W262/W292 name the headings a block hides from rendering (heading model,
 * 2026-12-19); which headings, and their text, is detail. The problem is the
 * open block, so their identity is the code alone.
 */
const NAMES_HIDDEN_HEADINGS = new Set(["W262", "W292"]);
const diagnosticKey = (d: Diagnostic) => NAMES_HIDDEN_HEADINGS.has(d.code)
  ? `${d.code}|${d.id ?? ""}`
  : `${d.code}|${d.id ?? ""}|${d.message.replace(/\bL\d+\b/gu, "L#")}`;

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

/**
 * The diagnostics of `list` whose `(code, id)` occurs more often than in
 * `base`: the extra copies, last first dropped. Message text does not count.
 */
export function growingDiagnostics(list: readonly Diagnostic[], base: readonly Diagnostic[]): Diagnostic[] {
  const key = (d: Diagnostic) => `${d.code}|${d.id ?? ""}`;
  const budget = new Map<string, number>();
  for (const diagnostic of base) budget.set(key(diagnostic), (budget.get(key(diagnostic)) ?? 0) + 1);
  return list.filter((diagnostic) => {
    const remaining = budget.get(key(diagnostic)) ?? 0;
    if (remaining > 0) budget.set(key(diagnostic), remaining - 1);
    return remaining === 0;
  });
}

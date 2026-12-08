/**
 * The identity two diagnostics share when they report the same problem
 * (`code|id|message`, not the line). Pure, so the write planners can count
 * introduced warnings without importing the commit module.
 *
 * @internal
 */
import type { Diagnostic } from "./ledger.js";

export const diagnosticKey = (d: Diagnostic) => `${d.code}|${d.id ?? ""}|${d.message}`;

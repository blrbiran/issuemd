import type { Diagnostic } from "../ledger.js";
import { criteriaChangedJson, criteriaChangedLine, criteriaLossDiagnostic, criteriaLossLine, needsFullToken, needsPreview, type CriteriaLoss } from "./text.js";

export function criteriaLossReport(id: string, line: number, loss: CriteriaLoss): { report?: string; writeWarnings: Diagnostic[]; extra?: Record<string, unknown> } {
  const counts = loss.before.length !== loss.after.length ? `criteria items: ${loss.before.length} → ${loss.after.length}\n` : "";
  const changed = criteriaChangedLine(id, loss);
  const extra = loss.changed.length > 0 ? { extra: { criteriaChanged: criteriaChangedJson(id, loss) } } : {};
  if (loss.lost.length === 0) return { ...(counts + changed ? { report: counts + changed } : {}), writeWarnings: [], ...extra };
  return { report: counts + changed + criteriaLossLine(id, loss), writeWarnings: [criteriaLossDiagnostic(id, line, loss)], ...extra };
}

export function criteriaReview(verb: "criteria" | "narrow", loss?: CriteriaLoss) {
  return loss?.unpreserved ? { reviewRequired: {
    message: needsPreview(`issuemd ${verb}: removing or replacing existing criteria`),
    requiresFullToken: needsFullToken(`issuemd ${verb}`, "replacement"),
  } } : {};
}

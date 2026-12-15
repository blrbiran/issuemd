import { inputsRefusal, type RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import { retryPreview } from "../cli-token.js";
import { closedIssueCatalogSource } from "../closed-issue-archive-claims.js";
import type { parseLedger } from "../ledger.js";
import type { ApplyPolicy, WritePlan } from "./types.js";

/** Guard all source/companion writes until planners can transfer catalog ownership. */
export function unsupportedCatalogWrite(ledger: ReturnType<typeof parseLedger>): string | undefined {
  const catalog = closedIssueCatalogSource(ledger);
  if (catalog.section || catalog.witness || catalog.problems.length > 0) {
    return "this ledger uses a closed-issue archive catalog; writes are not supported by this build";
  }
}

/** A gate that compares only the ledger's bytes (a bare S): no identity/operation segments, not a legacy token. */
export const lenientGate = (gate: RunContext["gate"]): boolean =>
  gate != null && gate.identity == null && gate.operation == null && !gate.legacy;

/**
 * `close --if-plan` (spec §13 I8): an apply whose plan no longer fits is
 * retryable, so its 2/3 refusals become exit 4, led by the policy's line
 * unless the message already says the plan no longer matches.
 */
export function wrapIfPlanFailure(context: RunContext, { planToken, wrapIfPlanFailure: wrapping }: ApplyPolicy, result: CliResult): CliResult {
  if (!wrapping || planToken?.given == null || result.code === 0 || result.code === 1) return result;
  const message = result.stderr.startsWith(wrapping.lead) || wrapping.already.test(result.stderr) ? result.stderr : wrapping.lead + result.stderr;
  const detail = result.meta?.retry;
  return retryPreview(context, message, detail?.reason ?? "plan-changed", detail);
}

export function stalePlanning(context: RunContext, policy: ApplyPolicy, result: CliResult): CliResult {
  return policy.stalePlanning && (result.code === 2 || result.code === 3)
    ? retryPreview(context, policy.stalePlanning + result.stderr, "plan-changed") : result;
}

/** The policy's guard, checked before the ledger is opened; the wording is the verb's own. */
export function guardRefusal({ guard, planToken }: ApplyPolicy, context: RunContext, file: string, dryRun: boolean): CliResult | undefined {
  const wholeTokenRefusal = (message: string | undefined) => {
    if (message === undefined || dryRun) return undefined;
    const gate = context.gate;
    // Preserve the old-build E132 path, which returns before identity lookup.
    if (gate?.legacy) return inputsRefusal(context, file, file);
    if (gate?.identity != null && gate.inputs != null && gate.operation != null) return undefined;
    return retryPreview(context, message, "plan-changed");
  };
  switch (guard.kind) {
    case "none": return undefined;
    case "preview-required": return !dryRun && context.gate == null ? err(guard.message(file), 2) : wholeTokenRefusal(guard.requiresFullToken);
    case "dry-run-xor-if-plan": return dryRun === (planToken?.given != null) ? err(guard.message, 2) : undefined;
    case "confirm":
      if (dryRun === guard.confirm) return err(guard.choose, 2);
      if (guard.confirm && context.gate == null) return err(guard.needsToken, 2);
      return !guard.confirm && context.gate != null ? err(guard.tokenWithoutConfirm, 2) : wholeTokenRefusal(guard.requiresFullToken);
  }
}

/** Some destructive effects are known only after the planner compares the candidate. */
export function plannedReviewRefusal(plan: WritePlan, context: RunContext, file: string, dryRun: boolean): CliResult | undefined {
  if (!("reviewRequired" in plan) || !plan.reviewRequired) return undefined;
  const { message, requiresFullToken } = plan.reviewRequired;
  return guardRefusal({ guard: { kind: "preview-required", message: () => message, requiresFullToken } }, context, file, dryRun);
}

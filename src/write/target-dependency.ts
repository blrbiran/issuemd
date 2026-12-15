import { type CommitOptions, type LockedRefusal } from "../cli-commit.js";
import { readSetRefusal, type RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { type CliResult } from "../cli-result.js";
import { testStage } from "../io.js";
import { type ExpungeToTarget } from "./types.js";

/** Use the original read set before publication, then substitute its verified output. */
export function targetPublicationGuards(context: RunContext, target: ExpungeToTarget, companion?: CommitOptions["beforeReplace"]) {
  const dependency = target.durableDependency;
  if (!dependency) return undefined;
  let drift: CliResult | undefined;
  let stillPublished: (() => boolean) | undefined;
  let readEntries: ReturnType<NonNullable<RunContext["readSet"]>> | undefined;
  const targetChanged = () => {
    drift = retryPreview(context, `issuemd: the published export changed; the ledger was not changed; ${target.kept}\n`, "plan-changed");
    return false;
  };
  const publishedInputsCurrent = (verify: boolean) => {
    const refusal = readSetRefusal(context, verify, dependency.replacedReads, readEntries) ??
      (verify ? companion?.verify() : companion?.recheck());
    if (!refusal) return true;
    drift = { ...refusal, stderr: `${refusal.stderr}the ledger was not changed; ${target.kept}\n` };
    return false;
  };
  return {
    beforePublish: () => (drift = readSetRefusal(context, true) ?? companion?.verify()) === undefined,
    beforeLedger: (verified?: { dev: number; ino: number }) => () => {
      testStage(dependency.stage);
      readEntries = context.readSet?.();
      if (!publishedInputsCurrent(true)) return false;
      testStage("expunge-final-target");
      stillPublished = verified && dependency.guardPublished(target.prepared, verified);
      return stillPublished !== undefined || targetChanged();
    },
    finalLedger: () => {
      testStage("expunge-final-target-entry");
      return publishedInputsCurrent(false) && (stillPublished?.() || targetChanged());
    },
    refused(): LockedRefusal | undefined {
      const result = drift;
      return result && { refusal: () => result };
    },
  };
}

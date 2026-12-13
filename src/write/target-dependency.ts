import { type LockedRefusal } from "../cli-commit.js";
import { readSetRefusal, type RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { type CliResult } from "../cli-result.js";
import { testStage } from "../io.js";
import { type ExpungeToTarget } from "./types.js";

/** Use the original read set before publication, then substitute its verified output. */
export function targetPublicationGuards(context: RunContext, target: ExpungeToTarget) {
  const dependency = target.durableDependency;
  if (!dependency) return undefined;
  let drift: CliResult | undefined;
  return {
    beforePublish: () => (drift = readSetRefusal(context, true)) === undefined,
    beforeLedger: (verified?: { dev: number; ino: number }) => () => {
      testStage(dependency.stage);
      drift = readSetRefusal(context, true, dependency.replacedReads);
      if (drift) return false;
      if (verified && dependency.matchesPublished(target.prepared, verified)) return true;
      drift = retryPreview(context, `issuemd: the published export changed; the ledger was not changed; ${target.kept}\n`, "plan-changed");
      return false;
    },
    refused(): LockedRefusal | undefined {
      const result = drift;
      return result && { refusal: () => result };
    },
  };
}

import { realpathSync } from "node:fs";
import { archiveFileFor } from "../archive-file.js";
import { lockedLedgerChange, publishRefusal, type CommitWithArchiveOptions } from "../cli-commit.js";
import { READ_SET_PREFIX, readSetRefusal, type RunContext } from "../cli-preview.js";
import type { CliResult } from "../cli-result.js";
import { retryPreview } from "../cli-token.js";
import type { Loaded } from "../edit-plan.js";

/** Check external inputs and the reviewed source at the first visible publication seam. */
export function archivePublicationGuard(context: RunContext, file: string, source: Loaded, candidate: string[], options: CommitWithArchiveOptions, archivePath: string) {
  const bindsInputs = context.reads.some(({ flag }) => flag.startsWith(READ_SET_PREFIX) && flag !== `${READ_SET_PREFIX}archive`);
  let failure: CliResult | undefined;
  const checkSource = () => {
    try {
      if (realpathSync(file) !== realpathSync(source.path)) throw new Error("different target");
    } catch { return retryPreview(context, "issuemd: the ledger path no longer names the reviewed target; re-run --dry-run\n", "wrong-file"); }
    const changed = lockedLedgerChange(context, file, source.path, source.doc.stat.sha256, source.doc.stat);
    if (changed) {
      const refused = changed.refusal();
      return options.allowPrePublishReplan ? { ...refused, prePublishLedgerRace: true as const } : refused;
    }
    const refused = options.beforePublish?.(source.lines, candidate);
    return refused ? publishRefusal(file, source.snapshot, refused) : undefined;
  };
  // The archive writer itself compares actual selected archive bytes before link/rename.
  const checkInputs = () => readSetRefusal(context, true, ["archive"]);
  const checkArchiveName = () => {
    const current = archiveFileFor(source.path);
    return "path" in current && current.path === archivePath ? undefined
      : retryPreview(context, "issuemd: the companion archive lookup changed; re-run --dry-run\n", "plan-changed");
  };
  return {
    beforePublish: options.archiveMoveReview || bindsInputs ? () => {
      failure = (options.archiveMoveReview ? checkSource() ?? checkArchiveName() : undefined) ?? checkInputs();
      return failure === undefined;
    } : undefined,
    failure: () => failure,
    afterReuse: () => bindsInputs ? checkInputs() : undefined,
  };
}

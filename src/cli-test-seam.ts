import { type FrameInput, type PublishedArchive } from "./archive-file.js";
import { type CliResult } from "./cli-result.js";
import { type CommitWithArchiveOptions } from "./cli-commit.js";
import { parseLedger } from "./ledger.js";

/**
 * Test-only entry to the frame commit branch (round 36 T5; options since round 37
 * T4). It lives in its own leaf that *lazily* loads the write engine: cli.ts
 * has to export it, and a static re-export would put the whole commit path —
 * and with it every write planner — back on `--version` (round 67).
 */
export async function __commitWithArchiveForTest(
  file: string,
  build: (ledger: ReturnType<typeof parseLedger>, lines: string[]) => { candidate: string[]; frames: FrameInput[] },
  dryRun: boolean,
  options: CommitWithArchiveOptions = {},
): Promise<{ result: CliResult; archive?: PublishedArchive }> {
  const engine = await import("./write/executor.js");
  return engine.__commitWithArchiveForTest(file, build, dryRun, options);
}

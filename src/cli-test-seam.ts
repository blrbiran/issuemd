import { type FrameInput, type PublishedArchive } from "./archive-file.js";
import { type CliResult } from "./cli-result.js";
import { type CommitWithArchiveOptions } from "./cli-commit.js";
import { type RunContext } from "./cli-preview.js";
import { parseLedger } from "./ledger.js";

/**
 * Test-only entry to the frame commit branch (round 36 T5; options since round 37
 * T4), through the write executor since round 73: one plan with the built
 * candidate and frames, no guard. It lives in its own leaf that *lazily*
 * loads the executor: cli.ts has to export it, and a static re-export would
 * put the whole commit path — and with it every write planner — back on
 * `--version` (round 67).
 */
export async function __commitWithArchiveForTest(
  file: string,
  build: (ledger: ReturnType<typeof parseLedger>, lines: string[]) => { candidate: string[]; frames: FrameInput[] },
  dryRun: boolean,
  options: CommitWithArchiveOptions = {},
): Promise<{ result: CliResult; archive?: PublishedArchive }> {
  const { executeWrite } = await import("./write/executor.js");
  const context: RunContext = { argv: [], reads: [], file };
  let archive: PublishedArchive | undefined;
  const result = executeWrite(context, file, dryRun, { guard: { kind: "none" } }, (snap) => {
    const { candidate, frames } = build(snap.source.ledger, snap.source.loaded.lines);
    return { change: { candidate }, frames, gate: options, finish: (done, published) => (archive = published.archive, done) };
  }, {});
  return { result, ...(archive ? { archive } : {}) };
}

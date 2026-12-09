import { type FrameInput, type PublishedArchive } from "../src/archive-file.js";
import { type CliResult } from "../src/cli-result.js";
import { type CommitWithArchiveOptions } from "../src/cli-commit.js";
import { type RunContext } from "../src/cli-preview.js";
import { parseLedger } from "../src/ledger.js";
import { executeWrite, UNGUARDED } from "../src/write/executor.js";

/**
 * Test-only entry to the frame commit branch (round 36 T5; options since round
 * 37 T4), through the write executor since round 73: one plan with the built
 * candidate and frames, no guard. A test helper since round 74: with the
 * package exporting only the façade, nothing in src/ has to carry it.
 */
export async function __commitWithArchiveForTest(
  file: string,
  build: (ledger: ReturnType<typeof parseLedger>, lines: string[]) => { candidate: string[]; frames: FrameInput[] },
  dryRun: boolean,
  options: CommitWithArchiveOptions = {},
): Promise<{ result: CliResult; archive?: PublishedArchive }> {
  const context: RunContext = { argv: [], reads: [], file };
  let archive: PublishedArchive | undefined;
  const result = executeWrite(context, file, dryRun, UNGUARDED, (snap) => {
    const { candidate, frames } = build(snap.source.ledger, snap.source.loaded.lines);
    return { change: { candidate }, frames, gate: options, finish: (done, published) => (archive = published.archive, done) };
  }, {});
  return { result, ...(archive ? { archive } : {}) };
}

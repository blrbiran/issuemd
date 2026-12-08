/**
 * The planner's only way to read (round 73, spec §6.1, §13 I7): the opened
 * ledger plus lazy capabilities. Opening is exactly `openLedger` — same reads,
 * same parse and check count — so the executor adds no pass of its own.
 *
 * Capabilities no migrated planner needs yet throw; the task that migrates
 * their first user implements them (no speculative readers).
 *
 * @internal
 */
import { openLedger } from "../cli-commit.js";
import type { RunContext } from "../cli-preview.js";
import type { CliResult } from "../cli-result.js";
import type { EditSource } from "../edit-plan.js";
import { ledgerIdentityDigest } from "../body-manifest.js";
import { localDate } from "../local-date.js";

/** The archive read facade (spec §6.3); methods arrive with the planners that need them. */
export interface ArchiveView {}
/** How a tokenized input file is read (Task 9). */
export interface InputPolicy {}
/** A tokenized input file (Task 9). */
export interface InputFile {}
/** A non-token probe of a path (Task 12). */
export interface PeekResult {}
/** The ledger re-read under the lock, for in-lock hooks (Task 10). */
export interface Recaptured {}

export interface WriteSnapshot {
  readonly context: RunContext;
  readonly file: string;
  readonly source: EditSource;
  archive(): ArchiveView;
  input(path: string, how: InputPolicy): InputFile;
  peek(path: string): PeekResult;
  /** The ledger identity digest bound into preview tokens. */
  identity(): string;
  dates(): { today: string; given?: string };
  recapture(): Recaptured;
}

const notYet = (task: string) => (): never => {
  throw new Error(`not implemented until ${task}`);
};

export function openWriteSnapshot(context: RunContext, file: string, ifUnchanged: string | undefined): WriteSnapshot | CliResult {
  const source = openLedger(context, file, ifUnchanged);
  if ("code" in source) return source;
  let identity: string | undefined;
  let today: string | undefined;
  return {
    context,
    file,
    source,
    archive: notYet("Task 9"),
    input: notYet("Task 9"),
    peek: notYet("Task 12"),
    identity: () => identity ??= ledgerIdentityDigest(file),
    dates: () => ({ today: today ??= localDate() }),
    recapture: notYet("Task 10"),
  };
}

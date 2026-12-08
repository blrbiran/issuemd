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
import { readInputBytes, type InputFlag, type RunContext } from "../cli-preview.js";
import type { CliResult } from "../cli-result.js";
import type { EditSource } from "../edit-plan.js";
import type { ArchiveRead, ParsedArchive } from "../archive-file.js";
import type { parseLedger } from "../ledger.js";
import { ledgerIdentityDigest } from "../body-manifest.js";
import { archiveForReservations } from "../archive-reservations.js";
import { nextStampSeq } from "../stamp-advice.js";
import { archiveBodyAdvice, type ArchiveAdviceSource } from "../commands/body-advice.js";
import { localDate } from "../local-date.js";
import { readArchiveOrProblem } from "../cli-shared.js";

type Ledger = ReturnType<typeof parseLedger>;

/** The archive read facade (spec §6.3); methods arrive with the planners that need them. */
export interface ArchiveView {
  /**
   * Ids the archive reserves for allocation, and why it could not say (`new`);
   * without `ledger`, a missing archive is never warned about (`body --drop-block`).
   */
  reservations(ledger?: Ledger): { archive?: ParsedArchive; warning: string };
  /** The ledger's archive as read for a restore, or the problem reading it (`body --from-archive`). */
  readOrProblem(): ArchiveRead;
  /** The next review-round stamp number for an issue, counting its archived rounds (`narrow`). */
  nextStampSeq(ledger: Ledger, id: string): { seq: number } | { skip: string };
  /** W201 advice: whether `body --to-archive --keep-latest 1` would take this body. */
  bodyAdvice(id: string, candidate: Ledger, loadSource: () => ArchiveAdviceSource | undefined): string | undefined;
}
/** How an input file is read: the flag that names it and the verb that reports problems. Task 9 adds tokenized inputs. */
export interface InputPolicy { flag: InputFlag; verb: string }
/** An input file's bytes, or the refusal for a path that cannot be read. */
export type InputFile = Buffer | CliResult;
/** A non-token probe of a path (Task 12). */
export interface PeekResult {}
/** The ledger re-read under the lock, for in-lock hooks (Task 10). */
export interface Recaptured {}

export interface WriteSnapshot {
  readonly context: RunContext;
  readonly file: string;
  readonly source: EditSource;
  /** Whether this run previews (`--dry-run`); set by executeWrite. */
  readonly dryRun: boolean;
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

export function openWriteSnapshot(context: RunContext, file: string, ifUnchanged: string | undefined, dryRun: boolean): WriteSnapshot | CliResult {
  const source = openLedger(context, file, ifUnchanged);
  if ("code" in source) return source;
  let identity: string | undefined;
  let today: string | undefined;
  const archive: ArchiveView = {
    reservations: (ledger) => archiveForReservations(file, ledger),
    readOrProblem: () => readArchiveOrProblem(source.loaded.path),
    nextStampSeq: (ledger, id) => nextStampSeq(ledger, id, file),
    bodyAdvice: (id, candidate, loadSource) => archiveBodyAdvice(file, id, candidate, loadSource),
  };
  return {
    context,
    file,
    source,
    dryRun,
    archive: () => archive,
    input: (path, { flag, verb }) => readInputBytes(context, flag, path, verb),
    peek: notYet("Task 12"),
    identity: () => identity ??= ledgerIdentityDigest(file),
    dates: () => ({ today: today ??= localDate() }),
    recapture: notYet("Task 10"),
  };
}

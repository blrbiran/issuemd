/**
 * The unified write executor's types (round 73, spec §6.1 and §13 I7–I10).
 * A write verb is a planner that reads only through a WriteSnapshot and
 * returns a WritePlan; executeWrite owns every IO step.
 *
 * Internal: not part of the package-root declarations.
 *
 * @internal
 */
import type { ApplyMode } from "../cli-preview.js";
import type { CommitWithArchiveOptions } from "../cli-commit.js";
import type { CliResult } from "../cli-result.js";
import type { LineEdit } from "../edit-plan.js";
import type { FrameInput, PublishedArchive, PublishedFrame } from "../archive-file.js";
import type { WriteSnapshot } from "./snapshot.js";

export type { WriteSnapshot } from "./snapshot.js";

/** What a `--dry-run` with frames would publish (commitWithArchive's `preview`). */
export type ArchivePreview = { name: string; created: boolean; frames: PublishedFrame[] };

/** A planner's refusal: an ordinary result with `code !== 0`. */
export type Refusal = CliResult;
/** A planner's early result that is not a refusal (a hand-written no-op, for example). */
export type Done = { done: CliResult };

/** Checked before the ledger is opened; each variant carries the verb's own wording (spec §13 I8). */
export type PreviewGuard =
  | { kind: "none" }
  | { kind: "preview-required"; message: (file: string) => string }
  | { kind: "dry-run-xor-if-plan"; message: string }
  | { kind: "confirm"; message: string };

export type ApplyPolicy = {
  /** Runs before the ledger is opened. */
  guard: PreviewGuard;
  /** How a preview is applied; decides the snapshot note and `nextCommand`. */
  apply?: ApplyMode;
  /** The executor compares `given` with `compute` and prints the token on a preview. */
  planToken?: { compute: (snap: WriteSnapshot, plan: WritePlan) => string; given?: string };
  /** `close --if-plan`: wrap exit 2/3 as 4 with a leading line. */
  wrapIfPlanFailure?: { lead: string };
  /** `false`: no `--if-unchanged` source gate (manifest, compact, criteria-manifest). */
  sourceGate?: false;
};

/** A file other than the ledger and its archive that the write produces (spec §13 B3/I10). */
export type ExtraTarget = {
  path: string;
  content: string;
  phase: "before-ledger" | "after-ledger" | "preview-too";
  failure: (error: unknown) => CliResult;
};

export type WritePlan = {
  change: { edits: readonly LineEdit[] } | { candidate: string[] };
  frames?: FrameInput[];
  extraTargets?: ExtraTarget[];
  gate: CommitWithArchiveOptions | { none: true; refuse: (candidate: string[]) => CliResult | undefined; reportOnStdout?: boolean };
  replan?: { attempts: number };
  /** Called on every result the executor produces for this plan (preview, apply, unchanged, gate refusal). */
  finish?: (result: CliResult, published: { archive?: PublishedArchive; preview?: ArchivePreview }) => CliResult;
};

/** A planner's input is a plain record without a `code` field (executeWrite tells a refusal input by shape). */
export type Planner<I> = (snap: WriteSnapshot, input: I) => WritePlan | Refusal | Done;

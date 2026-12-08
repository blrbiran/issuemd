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
import type { Diagnostic } from "../ledger.js";
import type { NoChangesVariant } from "./noop.js";
import type { FrameInput, PublishedArchive, PublishedFrame } from "../archive-file.js";
import type { WriteSnapshot } from "./snapshot.js";

export type { WriteSnapshot } from "./snapshot.js";

/** What a `--dry-run` with frames would publish (commitWithFrames' `preview`). */
export type ArchivePreview = { name: string; created: boolean; frames: PublishedFrame[] };

/** A planner's refusal: an ordinary result with `code !== 0`. */
export type Refusal = CliResult;
/**
 * A planner's early result, returned exactly as it is: no `finish`, no
 * `--if-plan` wrapping (a hand-written no-op, or a usage refusal that must keep
 * its own exit code).
 */
export type Done = { done: CliResult };

/** Checked before the ledger is opened; each variant carries the verb's own wording (spec §13 I8). */
export type PreviewGuard =
  | { kind: "none" }
  | { kind: "preview-required"; message: (file: string) => string }
  | { kind: "dry-run-xor-if-plan"; message: string }
  /**
   * `prune`: exactly one of `--dry-run` and `--confirm` (`choose`); `--confirm`
   * needs `--if-unchanged` (`needsToken`), which belongs with it alone
   * (`tokenWithoutConfirm`).
   */
  | { kind: "confirm"; confirm: boolean; choose: string; needsToken: string; tokenWithoutConfirm: string };

export type ApplyPolicy = {
  /** Runs before the ledger is opened. */
  guard: PreviewGuard;
  /** How a preview is applied; decides the snapshot note and `nextCommand`. */
  apply?: ApplyMode;
  /**
   * The plan token. With `compute`, the executor computes the token over the
   * final candidate (the source lines for an unchanged plan) and puts it on
   * the preview; a planner whose token binds something else returns it as
   * `WritePlan.token` instead. Either way the executor refuses an apply whose
   * `given` token differs (exit 4, "plan-changed"); with no `given` token
   * nothing is compared, and a `given` token with no token to compare it
   * with is a misconfiguration (thrown). A v2 `given` token's date is
   * `snap.dates().given`.
   */
  planToken?: PlanTokenPolicy;
  /**
   * `close --if-plan` (spec §13 I8): with a `given` token, every result after
   * the open that exits 2 or 3 (a planner refusal, a gate refusal) becomes a
   * retryable exit 4, its stderr led by `lead` unless it already says so
   * (`already`). A planner's `done` result is never wrapped.
   */
  wrapIfPlanFailure?: { lead: string; already: RegExp };
  /** `false`: no `--if-unchanged` source gate (manifest, compact, criteria-manifest). */
  sourceGate?: false;
  /**
   * How the ledger is opened; default `openLedger`. With a manifest, the
   * manifest is captured first and its refusals are worded for `verb`:
   * `body`, the ledger is captured with it and its item files (`body
   * --from-manifest`); `criteria`, its `{id, summary}` items are validated,
   * then the ledger is opened as usual (`close --criteria-manifest`);
   * `compact`, the same, except that a manifest problem that is not a retry
   * is kept for the planner, which reports it with its other refusals.
   */
  open?: { manifest: string; verb: string; kind: ManifestOpenKind };
};

/** How `ApplyPolicy.open` captures its manifest (see there). */
export type ManifestOpenKind = "body" | "criteria" | "compact";

/**
 * Where the plan token comes from: computed by the policy (`compute`, with
 * the `stale` wording a mismatch is refused with), or made by the planner
 * (`WritePlan.token`, which carries its own wording).
 */
export type PlanTokenPolicy = (
  | { compute: (snap: WriteSnapshot, candidate: readonly string[]) => string; stale: string }
  | { compute?: never; stale?: never }
) & {
  /** The `--if-plan` token an apply was given. */
  given?: string;
  /**
   * The token is how this verb applies (`close --criteria-manifest`): a gated
   * preview's report ends with `plan: TOKEN` and its snapshot line (an
   * unchanged preview's too) says `--if-plan TOKEN`; every successful result,
   * apply and no-op included, carries `meta.plan` (before a `finish`'s `extra`).
   */
  gatesApply?: true;
};

/** A file other than the ledger and its archive that the write produces (spec §13 B3/I10). */
export type ExtraTarget = {
  path: string;
  content: string;
  phase: "before-ledger" | "after-ledger" | "preview-too";
  failure: (error: unknown) => CliResult;
};

export type WritePlan = {
  /** `unchanged`: nothing to write; after the token check the executor returns `noChanges(variant)` (the token on a preview). */
  change: { edits: readonly LineEdit[] } | { candidate: string[] } | { unchanged: Omit<NoChangesVariant, "plan"> };
  frames?: FrameInput[];
  extraTargets?: ExtraTarget[];
  gate: CommitWithArchiveOptions | { none: true; refuse: (candidate: string[]) => CliResult | undefined; reportOnStdout?: boolean };
  /**
   * A ledger race before publishing (the frame branch with
   * `gate.allowPrePublishReplan`) opens the snapshot again and plans again,
   * up to `attempts` runs in all; the last race's refusal is returned
   * (`compact` with a v3 intent).
   */
  replan?: { attempts: number };
  /**
   * A refusal that ranks after the plan-token compare and before the commit,
   * returned as it is (`close --criteria-manifest`: a move that cannot become
   * an archive frame).
   */
  afterToken?: () => Refusal | undefined;
  /**
   * `--dry-run` skips the gate and prints the plain diff, `report`, the plan
   * token and the snapshot (`body --from-manifest`: its preview never reached
   * the gate). Needs a `planToken` policy.
   */
  ungatedPreview?: { report: string; warnings: Diagnostic[] };
  /**
   * A plan token the planner computed itself, because it binds more than the
   * final candidate (`close --note`: the note candidate and the options).
   * The planner prints it in its own report; the executor compares it with
   * `ApplyPolicy.planToken.given` (a mismatch is refused with `stale`) and
   * puts it on a gated preview's `meta.plan`.
   */
  token?: { value: string; stale: string };
  /** Called on every result the executor produces for this plan (preview, apply, unchanged, gate refusal). */
  finish?: (result: CliResult, published: { archive?: PublishedArchive; preview?: ArchivePreview }) => CliResult;
};

/**
 * A planner's input: a plain record without a `code` field. executeWrite also
 * takes a refusal (a CliResult) in its place and tells the two apart by that
 * field, so the type forbids it.
 */
export type PlannerInput = object & { readonly code?: never };
export type Planner<I extends PlannerInput> = (snap: WriteSnapshot, input: I) => WritePlan | Refusal | Done;

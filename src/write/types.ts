/**
 * The unified write executor's types (round 73, spec §6.1 and §13 I7–I10).
 * A write verb is a planner that reads only through a WriteSnapshot and
 * returns a WritePlan; executeWrite owns every IO step.
 *
 * Internal: not part of the package-root declarations.
 */
import type { ApplyMode, ReadSetEntry } from "../cli-preview.js";
import type { CommitWithArchiveOptions } from "../cli-commit.js";
import type { CliResult } from "../cli-result.js";
import type { LineEdit } from "../edit-plan.js";
import type { Diagnostic } from "../ledger.js";
import type { NoChangesVariant } from "./noop.js";
import type { FrameInput, PublishedArchive, PublishedFrame } from "../archive-file.js";
import type { PeekReaders, WriteSnapshot } from "./snapshot.js";
import type { PreparedTarget } from "../expunge.js";
import type { TailAppendScope } from "./local-append-effect.js";

export type { WriteSnapshot } from "./snapshot.js";

/** What a `--dry-run` with frames would publish (the frame branch's `preview`). */
export type ArchivePreview = { name: string; created: boolean; frames: PublishedFrame[] };

/** A planner's refusal: an ordinary result with `code !== 0`. */
type Refusal = CliResult;
/**
 * A planner's early result, returned exactly as it is: no `finish`, no
 * `--if-plan` wrapping (a hand-written no-op, or a usage refusal that must keep
 * its own exit code).
 */
type Done = { done: CliResult };

/** Checked before the ledger is opened; each variant carries the verb's own wording (spec §13 I8). */
export type PreviewGuard =
  | { kind: "none" }
  | { kind: "preview-required"; message: (file: string) => string; requiresFullToken?: string }
  | { kind: "dry-run-xor-if-plan"; message: string }
  /**
   * `prune`: exactly one of `--dry-run` and `--confirm` (`choose`); `--confirm`
   * needs `--if-unchanged` (`needsToken`), which belongs with it alone
   * (`tokenWithoutConfirm`).
   */
  | { kind: "confirm"; confirm: boolean; choose: string; needsToken: string; tokenWithoutConfirm: string; requiresFullToken?: string };

export type ApplyPolicy = {
  /** Runs before the ledger is opened. */
  guard: PreviewGuard;
  /** A reviewed apply must reproduce the final bytes of a ledger-only write. */
  reviewedLedger?: true;
  /** Exact (r1) review of a date-bearing ordinary close, including companion publication. */
  reviewedDate?: true;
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
  /** Refuse a reviewed apply that cannot currently be replanned, without rewriting commit I/O errors. */
  stalePlanning?: string;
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
  /**
   * `adopt`: the ledger is loaded (`loadWritable`) and its text parsed once,
   * with no unusable-ledger refusal (it migrates ledgers the other verbs
   * refuse); it is checked only if the planner reads `source.errors` or
   * `source.warnings`.
   */
  loadOnly?: true;
  /**
   * The verb's own non-token readers behind `snap.peek` (`expunge --to`,
   * `adopt --report`), lent by the command so the shared executor never
   * loads the verb's modules (round 68: one chunk per verb family).
   */
  peek?: PeekReaders;
  /**
   * Files this verb's *selection* depends on besides the ledger and the CLI
   * inputs (#326): the archive the ids are judged against, a manifest's item
   * bytes, another verb's read set. The executor captures their identity
   * before opening, binds it into the token's inputs segment, and re-checks
   * it after planning and inside the lock.
   */
  readSet?: () => readonly ReadSetEntry[];
  /** The planner captures the archive dependency from its own scan. */
  plannedArchiveRead?: true;
};

/** How `ApplyPolicy.open` captures its manifest (see there). */
export type ManifestOpenKind = "body" | "criteria" | "compact";

/**
 * Where the plan token comes from: computed by the policy (`compute`, with
 * the `stale` wording a mismatch is refused with), or made by the planner
 * (`WritePlan.token`, which carries its own wording).
 */
type PlanTokenPolicy = (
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

/**
 * `expunge --to`, a before-ledger target (spec §13 B3/I10): published under the ledger lock
 * after the ledger's bytes are proved unchanged and before the ledger is
 * written; never on a preview, which shows `previewDiff` after the ledger's
 * diff. A ledger write that fails after it landed keeps it (a rerun reuses it).
 * Its one user is `expunge`; the executor publishes it with the reader the
 * command lent (`ApplyPolicy.peek.expungeTarget.publish`), so no planner can write.
 */
export type ExpungeToTarget = {
  /** What `snap.peek` prepared. */
  prepared: PreparedTarget;
  previewDiff: string;
  /** Under the lock, before anything else (a test stage name). */
  stage: string;
  /** The stderr of a refusal to publish it. */
  refused: (reason: string) => string;
  /** What a failed ledger write (lost lock, E130) says about it. */
  kept: string;
  /** The result when the ledger write throws after it landed. */
  crashed: (detail: string) => CliResult;
  /** Notes on success: it was created, and its directory fsync could not be confirmed. */
  created: string;
  notDurable: (code: string) => string;
  /** The target remains a verified dependency of the final ledger replacement. */
  durableDependency?: {
    stage: string;
    replacedReads: readonly string[];
    guardPublished: (prepared: PreparedTarget, identity: { dev: number; ino: number }) => (() => boolean) | undefined;
  };
};

/**
 * A new file written with `wx` (`adopt --report`): "after-ledger", after a
 * successful apply; "preview-too", on a preview as well. Its failure follows
 * the apply's receipt line.
 */
export type FileTarget = {
  phase: "after-ledger" | "preview-too";
  path: string;
  content: string;
  failure: (error: unknown) => CliResult;
};

/**
 * No commit gate (`adopt`, spec §13 B3/I10): the planner proved the
 * candidate itself; `refuse` is its last word on it (adopt: every error of
 * the converted ledger, with line numbers mapped back to the source). The
 * report is printed on stdout after the diff (or after "(no changes)"); an
 * unchanged apply writes nothing and skips the input and read-only checks.
 */
export type NoGate = {
  none: true;
  refuse: (candidate: readonly string[]) => CliResult | undefined;
  report: string;
  receipt: string;
  previewReceipt?: string;
};

/** The ledger's new text: edits on the source, or the whole candidate. */
type Change = { edits: readonly LineEdit[] } | { candidate: string[] };

/**
 * A plan, in one of the executor's commit branches (round 74: the types admit
 * only the parts each branch reads): ledger only, or with archive `frames`,
 * or with a before-ledger `target` (expunge --to); or ungated (adopt) with
 * its `files`, no plan token and nothing unchanged.
 */
export type WritePlan = GatedPlan & (
  | { frames: FrameInput[]; archiveReceipt?: ArchiveReceiptFacts; target?: never }
  | { frames?: never; archiveReceipt?: never; target?: never }
  | { target: ExpungeToTarget; frames?: never; archiveReceipt?: never; replan?: never }
) | UngatedPlan;

type UngatedPlan = {
  change: Change;
  gate: NoGate;
  /** Files other than the ledger and its archive that the write produces. */
  files?: FileTarget[];
  frames?: never; archiveReceipt?: never; target?: never; replan?: never; afterToken?: never; ungatedPreview?: never; token?: never;
  finish?: GatedPlan["finish"];
};

/** Command-specific fields for the frame branch's `extra.archive` receipt. */
export type ArchiveReceiptFacts = {
  extra: Record<string, unknown>;
  batchLine?: string;
  plan?: string;
};

/** Facts shared by status/priority changes and a status change on an already-open issue. */
export type CellReceiptFacts = {
  verb: "status" | "priority";
  next: string;
  changes: { id: string; from: string }[];
  skipped: string[];
};

type GatedOptions = CommitWithArchiveOptions & { none?: never };
type GatedReceipt =
  | {
    gate: GatedOptions;
    receiptFacts?: never;
    /** `unchanged`: after checking the token, the executor returns `noChanges(variant)`. */
    change: Change | { unchanged: Omit<NoChangesVariant, "plan"> };
    /** With a plan token, a preview can skip the gate (`body --from-manifest`). */
    ungatedPreview?: { report: string; warnings: Diagnostic[] };
  }
  | {
    gate: GatedOptions & { report?: never; receipt?: never };
    receiptFacts: CellReceiptFacts;
    change: Change;
    ungatedPreview?: never;
  };

type GatedPlan = GatedReceipt & {
  files?: never;
  /** A proposed tail edit, checked against the final serialized ledger. */
  localAppend?: TailAppendScope;
  /**
   * A ledger race before publishing (the frame branch with
   * `gate.allowPrePublishReplan`) opens the snapshot again and plans again,
   * up to `attempts` runs in all; the last race's refusal is returned
   * (`compact` with a v3 intent).
   */
  replan?: { attempts: number };
  /**
   * A refusal that ranks after the plan-token compare and before the commit
   * (`close --criteria-manifest`: a move that cannot become an archive frame).
   * Like every other result it goes through `finish` and the `--if-plan` wrapper.
   */
  afterToken?: () => Refusal | undefined;
  /**
   * A plan token the planner computed itself, because it binds more than the
   * final candidate (`close --note`: the note candidate and the options).
   * The planner prints it in its own report; the executor compares it with
   * `ApplyPolicy.planToken.given` (a mismatch is refused with `stale`) and
   * puts it on a gated preview's `meta.plan`.
   */
  token?: { value: string; stale: string };
  /**
   * The plan destroys something that cannot be undone from the ledger alone:
   * it deletes a body without a backup, or replaces recorded criteria. When
   * the apply carries a bare snapshot (no S-I identity/operation segments),
   * the executor refuses it (exit 4) with this message and a re-preview
   * hint: a bare snapshot compares the ledger's bytes, not the operation, so
   * it cannot prove the destructive option and its input were the reviewed
   * ones (dogfood #308). A plan without it, a direct apply with no token, and
   * an unchanged plan are unaffected.
   */
  requiresFullToken?: string;
  /** A destructive effect detected by the planner, not by the verb's argv. */
  reviewRequired?: { message: string; requiresFullToken: string };
  /** Called on every result the executor produces for this plan (preview, apply, unchanged, gate refusal). */
  finish?: (result: CliResult, published: { archive?: PublishedArchive; preview?: ArchivePreview }) => CliResult;
};

/**
 * A planner's input: a plain record without a `code` or `thunk` field.
 * executeWrite also takes a refusal (a CliResult) or an `InputThunk` in its
 * place and tells them apart by those fields, so the type forbids them.
 */
// `call?: never` keeps a bare function (an unbranded thunk) out: every function has `call`.
export type PlannerInput = object & { readonly code?: never; readonly thunk?: never; readonly call?: never };
/**
 * An input built after the guard, and again before every replanned attempt:
 * its checks may read (compact's v3 date window), and a replan re-runs them.
 */
export type InputThunk<I> = { thunk: () => I | CliResult };
/** The input of a planner that takes nothing beyond the ledger (most `sync` modes). */
export type NoInput = Record<string, never>;
export type Planner<I extends PlannerInput> = (snap: WriteSnapshot, input: I) => WritePlan | Refusal | Done;

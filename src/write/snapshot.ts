/**
 * The planner's only way to read (round 73, spec §6.1, §13 I7): the opened
 * ledger plus lazy capabilities. Opening is exactly `openLedger`, or for
 * `body --from-manifest` the manifest capture that read the ledger before,
 * or for `close --criteria-manifest` and `compact --criteria-manifest` the
 * manifest capture and then `openLedger` — same reads, same parse and check
 * count — so the executor adds no pass of its own. `recapture()` reads the
 * manifest (as opened, or its bytes alone) and the ledger identity again,
 * for in-lock hooks.
 *
 * `adopt` opens with `loadOnly` (no unusable-ledger refusal, a lazy check).
 * `peek()` reads what a write names but does not bind, through readers the
 * command lends (`ApplyPolicy.peek`), so this shared module never loads a
 * verb's own modules.
 */
import { loadWritable, manifestRetryReason, openLedger, writeBlockReason, writeFailure } from "../cli-commit.js";
import { applyToken, capturePreviewArchive, readInputBytes, readSetRefusal, type InputFlag, type RunContext } from "../cli-preview.js";
import { err, type CliResult, type RetryDetail, type RetryReason } from "../cli-result.js";
import { retryPreview } from "../cli-token.js";
import { bindWriteSource, type EditSource } from "../edit-plan.js";
import { archiveWritesSupported, prepareArchive, readArchivedFrame, withArchivePhysicalFacts, type ArchivePhysicalFacts, type ArchiveRead } from "../archive-file.js";
import { noteHistory, type CloseNote, type CloseNoteInventory } from "../close-notes.js";
import { decodeDocument, joinDocument, sha256Hex, type Document } from "../io.js";
import { parseLedger, prunableArchive } from "../ledger.js";
import { checkParsedLedger } from "../ledger-check.js";
import { absentArchiveGuard, readCapturedArchive, reviewedArchiveSelection, reuseSnapshot } from "./archive-reads.js";
import { snapshotOf } from "../ledger-document.js";
import {
  captureJsonManifest, captureManifest, capturePlanManifestBytes, criteriaManifestItems, ledgerIdentity, ledgerIdentityDigest, type Captured, type CriteriaManifestItem,
} from "../body-manifest.js";
import { archiveForReservations } from "../archive-reservations.js";
import type { ReuseSnapshot } from "../archive-edit-plans.js";
import type { ManifestOpenKind } from "./types.js";
import type { Attachment, prepareExpungeTarget, publishExpungeTarget } from "../expunge.js";
import { nextStampSeq, stampSequenceLookup } from "../stamp-advice.js";
import type { CommitOptions } from "../cli-commit.js";
import { reviewedStampArchive } from "./reviewed-ledger.js";
import { identifyExpungeTarget, readRelocationSources, type PeekedExpungeTarget } from "./target-snapshot.js";
import { archiveBodyAdvice, moveReservations, type ArchiveAdviceSource } from "../body-advice.js";
import { localDate } from "../local-date.js";
import { archiveForCheck, archiveNameHint, onceArchive, readArchiveOrProblem, requireIntactExportRoutes, unusableLedger } from "../cli-shared.js";

type Ledger = ReturnType<typeof parseLedger>;
type ArchivePointers = NonNullable<NonNullable<Parameters<typeof prepareArchive>[1]>["pointers"]>;

/** The archive read facade (spec §6.3); methods arrive with the planners that need them. */
export interface ArchiveView {
  /**
   * Ids the archive reserves for allocation, and why it could not say (`new`);
   * without `ledger`, a missing archive is never warned about (`body --drop-block`).
   */
  reservations(ledger?: Ledger): ReturnType<typeof archiveForReservations>;
  allocationArchive(ledger: Ledger, reclaim: boolean): ReturnType<typeof archiveForReservations> & { read?: ArchiveRead; guard: CommitOptions["beforeReplace"] };
  /** Read and bind the same companion bytes to the closed-records plan and publication guard. */
  closedRecordsArchive(): { archive: ArchiveRead; identity: readonly string[]; guard: CommitOptions["beforeReplace"] };
  /** The ledger's archive as read for a restore, or the problem reading it (`body --from-archive`). */
  readOrProblem(): ArchiveRead;
  /** Parse the actual bytes already bound by an archive read-set entry. */
  readCaptured(): ArchiveRead | CliResult;
  capturedGuard(): NonNullable<CommitOptions["beforeReplace"]>;
  physicalFacts<T>(consume: (facts: ArchivePhysicalFacts) => T, options?: Parameters<typeof withArchivePhysicalFacts<T>>[2]): ReturnType<typeof withArchivePhysicalFacts<T>>;
  /** The next review-round stamp number for an issue, counting its archived rounds (`narrow`). */
  nextStampSeq(ledger: Ledger, id: string, prove?: boolean): { seq: number } | { skip: string };
  stampSequences(ledger: Ledger): ReturnType<typeof stampSequenceLookup>;
  /** W201 advice: whether `body --to-archive --keep-latest 1` would take this body. */
  bodyAdvice(id: string, candidate: Ledger, loadSource: () => ArchiveAdviceSource | undefined): string | undefined;
  /**
   * The archive as read early, for choosing frames to reuse; undefined when there is none to reuse (`body --to-archive`),
   * or, with `includeAll`, when there is no archive to read (`compact`).
   */
  reuseSnapshot(ledger: Ledger, includeAll?: boolean): ReuseSnapshot | undefined;
  reviewedSelection(ledger: Ledger): ReuseSnapshot | CliResult;
  /** The ids the archive reserves, as facts, for a move that must not free one (`body --to-archive`). */
  moveReservations(): ReturnType<typeof moveReservations>;
  /** The archive as `check` reads it, siblings included; for criteria moved out of a closed row (`reopen`). */
  archiveForCheck(siblings?: boolean): ArchiveRead | undefined;
  /** The archive as `check` reads it, read at most once by the thunk returned (`close --criteria-to-archive`, `--criteria-manifest`). */
  onceArchive(): () => ArchiveRead | undefined;
  /** One frame of the ledger's archive by kind, key and short hash, or why it cannot be read (`reopen`). */
  readArchivedFrame(kind: string, key: string, sha16: string): ReturnType<typeof readArchivedFrame>;
  /** One id's close-note history: the ledger's notes plus the moved ones read back from the archive (`close --note`). */
  noteHistory(ledger: Ledger, inventory: CloseNoteInventory, idText: string): CloseNote[];
  /** Whether this platform takes archive file writes; a body backup is refused before planning further when not (`close`). */
  writesSupported(): boolean;
  /** The kept-body archive `prune` would delete or move, or why there is none (`prune`). */
  prunableArchive(ledger: Ledger, id: string): ReturnType<typeof prunableArchive>;
  /** The archive file prepared for these pointers, or why it cannot take frames; throws as the read does (`sync --archive-lost`). */
  prepareArchive(pointers: ArchivePointers): ReturnType<typeof prepareArchive>;
  absentGuard(path: string): NonNullable<CommitOptions["beforeReplace"]>;
}
/** How an input file is read: the flag that names it and the verb that reports problems. */
interface InputPolicy { flag: InputFlag; verb: string }
/** The manifest the ledger was opened with (`ApplyPolicy.open`): captured once, with the ledger and the item files. */
interface ManifestInput { manifest: true }
type CapturedManifest = ReturnType<typeof captureManifest>;
/** The criteria manifest the ledger was opened with (`ApplyPolicy.open` kind `criteria`). */
interface CriteriaManifestInput { criteriaManifest: true }
type CapturedCriteriaManifest = { manifest: Captured; items: CriteriaManifestItem[] };
/** `compact`'s criteria manifest (`ApplyPolicy.open` kind `compact`). */
interface CompactManifestInput { compactManifest: true }
/**
 * What the compact open captured: the manifest when its bytes were read, its
 * items when they were valid, and otherwise the refusal line compact reports
 * among its others (exit 2).
 */
type CapturedCompactManifest = { manifest?: Captured; items: CriteriaManifestItem[]; refusal?: { line: string; code: number } };
type InputFile = Buffer | CliResult;
interface ExpungeTargetPeek { expungeTarget: { header: readonly string[]; rows: readonly string[]; attachments: readonly Attachment[] } }
interface ReportTargetPeek { reportTarget: true }
type PeekedExpungeRefusal = { refusal: string; code: 2 | 3 };
/**
 * The verb's readers behind `peek` (ApplyPolicy.peek): the command lends
 * them, so the shared executor never loads the verb's modules.
 */
export type PeekReaders = {
  expungeTarget?: { prepare: typeof prepareExpungeTarget; publish: typeof publishExpungeTarget };
  reportTarget?: (ledgerPath: string, reportPath: string) => string | null;
};
/** What an in-lock hook reads again, never memoized: each call reads anew. */
interface Recaptured {
  /** The manifest the snapshot was opened with, captured again the way the open captured it; throws as that capture does. */
  manifest(): Captured;
  /** The manifest's bytes alone, captured again (`compact`, which also compares their inode); throws as the capture does. */
  manifestBytes(): Captured;
  /** Name the first changed input without parsing the ledger or the manifest again. */
  changedBodyInput(): string | undefined;
  /** The ledger identity, resolved again. */
  identityKey(): { real: string; parent: string };
}

export interface WriteSnapshot {
  readonly context: RunContext;
  readonly file: string;
  readonly source: EditSource;
  /** Whether this run previews (`--dry-run`); set by executeWrite. */
  readonly dryRun: boolean;
  archive(): ArchiveView;
  readRelocationSources(ids: readonly string[], to: string): ReturnType<typeof readRelocationSources>;
  input(path: string, how: InputPolicy): InputFile;
  input(path: string, how: ManifestInput): CapturedManifest;
  input(path: string, how: CriteriaManifestInput): CapturedCriteriaManifest;
  input(path: string, how: CompactManifestInput): CapturedCompactManifest;
  /**
   * A non-token read of a path the write names but does not bind (spec §13
   * I7): `expunge --to` (the target planned for these rows; its refusal; or
   * the read's failure as a write failure on the path), `adopt --report`.
   */
  peek(path: string, how: ExpungeTargetPeek): PeekedExpungeTarget | PeekedExpungeRefusal | CliResult;
  peek(path: string, how: ReportTargetPeek): string | null;
  /** The ledger identity digest bound into preview tokens. */
  identity(): string;
  /** The ledger identity plan tokens bind: its real path and its directory's `<dev>:<ino>`. */
  identityKey(): { real: string; parent: string };
  /** The same identity resolved from the path the ledger was opened at (a symlink's target); compact's token binds this one. */
  openedIdentityKey(): { real: string; parent: string };
  /** Today, and the date of the given plan token (a v2 `--if-plan`), which an apply writes instead. */
  dates(): { today: string; given?: string };
  reviewedReadGuard(): CommitOptions["beforeReplace"];
  /** The S-I token a preview of this ledger and these inputs prints (it resolves the ledger identity), for a refusal that names it. */
  applyToken(): string;
  recapture(): Recaptured;
  /** The archive file a default close would write for this ledger, for a hint; resolved on each call (it lstats the ledger). */
  archiveNameHint(): string;
  /** A retryable refusal (exit 4) with this wording; the ledger's current snapshot is read on each call. */
  retryPreview(message: string, reason: RetryReason, detail?: RetryDetail): CliResult;
}

/** What one of the opens below produced: the ledger, and the manifest it was opened with. */
type Opened = { source: EditSource | CliResult; captured?: CapturedManifest; criteria?: CapturedCriteriaManifest; compact?: CapturedCompactManifest };

/** How executeWrite opens the snapshot. */
export type OpenHow = {
  /** The `--if-unchanged` source gate's snapshot. */
  ifUnchanged?: string;
  /** Open the ledger together with this manifest (`ApplyPolicy.open`). */
  manifest?: { path: string; verb: string; kind: ManifestOpenKind };
  /** The given plan token's date (v2). */
  givenDate?: string;
  reviewedLedger?: true;
  /** Load and parse without the unusable-ledger refusal; check lazily (`ApplyPolicy.loadOnly`). */
  loadOnly?: true;
  deferDigest?: true;
  /** The verb's readers behind `peek` (`ApplyPolicy.peek`). */
  peek?: PeekReaders;
};

export function openWriteSnapshot(context: RunContext, file: string, dryRun: boolean, how: OpenHow = {}): WriteSnapshot | CliResult {
  const manifest = how.manifest;
  const opened: Opened | CliResult = manifest?.kind === "body" ? openWithManifest(context, file, manifest.path, manifest.verb)
    : manifest ? openWithItemsManifest(context, file, manifest.path, manifest.verb, manifest.kind === "compact")
    : how.loadOnly ? { source: loadOnly(context, file, how.ifUnchanged) }
    : { source: openLedger(context, file, how.ifUnchanged, how.deferDigest) };
  if ("code" in opened) return opened;
  const { captured, criteria, compact } = opened;
  const source = requireIntactExportRoutes(opened.source);
  if ("code" in source) return source;
  let identity: string | undefined;
  let identityKey: { real: string; parent: string } | undefined;
  let openedIdentityKey: { real: string; parent: string } | undefined;
  let today: string | undefined;
  let stampArchive: ReturnType<typeof reviewedStampArchive> | undefined;
  const archive: ArchiveView = {
    reservations: (ledger) => archiveForReservations(file, ledger),
    allocationArchive: (ledger, reclaim) => {
      let observed = false;
      const reader = reviewedStampArchive(context, source.loaded.path, reclaim, (path, digest) => {
        observed = true;
        // Allocation consumes the matching path's content; the reader's guard
        // also protects the exact entry from changes during this invocation.
        if (digest !== "absent") capturePreviewArchive(context, path, digest.replace(/^sha256:/u, ""));
      });
      if (reclaim) {
        const read = reader.read();
        return { read, archive: read.parsed, warning: "", ...(!read.problem ? { matching: true as const } : {}), guard: reader.guard() };
      }
      const result = archiveForReservations(file, ledger, reader.read);
      return { ...result, guard: observed || result.matching ? reader.guard() : undefined };
    },
    closedRecordsArchive: () => {
      let identity: readonly string[] | undefined;
      const reader = reviewedStampArchive(context, source.loaded.path, false, (path, digest, stamp) => {
        const [device, inode] = digest === "absent" ? ["", ""] : JSON.parse(stamp) as [string, string];
        identity = [path, digest, device, inode];
      });
      const archive = reader.read();
      return { archive, identity: identity ?? [archive.name ?? "", archive.problem ?? "unverified"], guard: reader.guard() };
    },
    readOrProblem: () => readArchiveOrProblem(source.loaded.path),
    readCaptured: () => readCapturedArchive(context, source.loaded.path),
    capturedGuard: () => ({ verify: () => readSetRefusal(context, true), recheck: () => readSetRefusal(context) }),
    physicalFacts: (consume, options) => withArchivePhysicalFacts(source.loaded.path, consume, options),
    nextStampSeq: (ledger, id, prove) => how.reviewedLedger
      ? stampSequenceLookup(ledger, (stampArchive ??= reviewedStampArchive(context, source.loaded.path)).read, prove ? id : undefined)(id)
      : nextStampSeq(ledger, id, file),
    stampSequences: (ledger) => stampSequenceLookup(ledger, () => readArchiveOrProblem(source.loaded.path)),
    bodyAdvice: (id, candidate, loadSource) => archiveBodyAdvice(file, id, candidate, loadSource),
    reuseSnapshot: (ledger, includeAll) => reuseSnapshot(source.loaded.path, ledger, includeAll),
    reviewedSelection: (ledger) => reviewedArchiveSelection(source.loaded.path, ledger),
    moveReservations: () => moveReservations(file, source.ledger.statuses.classOf),
    archiveForCheck: (siblings) => archiveForCheck(source.loaded.path, siblings),
    onceArchive: () => onceArchive(source.loaded.path),
    readArchivedFrame: (kind, key, sha16) => readArchivedFrame(source.loaded.path, kind, key, sha16),
    noteHistory: (ledger, inventory, idText) => noteHistory(source.loaded, ledger, inventory, idText, readArchiveOrProblem),
    writesSupported: () => archiveWritesSupported(),
    prunableArchive: (ledger, id) => prunableArchive(ledger, id),
    prepareArchive: (pointers) => prepareArchive(source.loaded.path, { pointers }),
    absentGuard: (path) => absentArchiveGuard(context, path),
  };
  function input(path: string, policy: InputPolicy): InputFile;
  function input(path: string, policy: ManifestInput): CapturedManifest;
  function input(path: string, policy: CriteriaManifestInput): CapturedCriteriaManifest;
  function input(path: string, policy: CompactManifestInput): CapturedCompactManifest;
  function input(
    path: string, policy: InputPolicy | ManifestInput | CriteriaManifestInput | CompactManifestInput,
  ): InputFile | CapturedManifest | CapturedCriteriaManifest | CapturedCompactManifest {
    if ("flag" in policy) return readInputBytes(context, policy.flag, path, policy.verb);
    const held = "manifest" in policy ? captured : "criteriaManifest" in policy ? criteria : compact;
    if (!held || path !== manifest?.path) throw new Error(`the snapshot was not opened with the manifest '${path}'`);
    return held;
  }
  const expungeSource: EditSource = source;
  function peek(path: string, what: ExpungeTargetPeek): PeekedExpungeTarget | PeekedExpungeRefusal | CliResult;
  function peek(path: string, what: ReportTargetPeek): string | null;
  function peek(path: string, what: ExpungeTargetPeek | ReportTargetPeek): PeekedExpungeTarget | PeekedExpungeRefusal | CliResult | string | null {
    if ("reportTarget" in what) {
      if (!how.peek?.reportTarget) throw new Error("the command lent no report-target reader");
      return how.peek.reportTarget(file, path);
    }
    const readers = how.peek?.expungeTarget;
    if (!readers) throw new Error("the command lent no expunge-target reader");
    const { header, rows, attachments } = what.expungeTarget;
    try {
      const prepared = readers.prepare(expungeSource.loaded.path, path, header, rows, attachments);
      return "refusal" in prepared ? prepared : identifyExpungeTarget(expungeSource, prepared);
    } catch (error) {
      return writeFailure(path, error);
    }
  }
  const ledgerPath = captured ? captured.ledger.path : file;
  return {
    context,
    file,
    source,
    dryRun,
    archive: () => archive,
    readRelocationSources: (ids, to) => readRelocationSources(context, source, ids, to),
    input,
    peek,
    identity: () => identity ??= ledgerIdentityDigest(file),
    identityKey: () => identityKey ??= ledgerIdentity(ledgerPath),
    openedIdentityKey: () => openedIdentityKey ??= ledgerIdentity(source.loaded.path),
    dates: () => ({ today: today ??= localDate(), ...(how.givenDate != null ? { given: how.givenDate } : {}) }),
    reviewedReadGuard: () => stampArchive?.guard(),
    applyToken: () => applyToken(context, source.loaded),
    recapture: () => ({
      // Every manifest open captures the manifest with captureJsonManifest first.
      manifest: () => {
        if (!manifest) throw new Error("the snapshot was not opened with a manifest");
        return captureJsonManifest(manifest.path, file).manifest;
      },
      manifestBytes: () => {
        if (!manifest) throw new Error("the snapshot was not opened with a manifest");
        return capturePlanManifestBytes(manifest.path);
      },
      changedBodyInput: () => {
        if (!manifest || !captured) throw new Error("the snapshot was not opened with body inputs");
        const matches = (input: string, path: string, parent: string, bytes: Buffer): boolean => {
          try {
            const actual = capturePlanManifestBytes(input);
            return actual.path === path && actual.parentIdentity === parent && actual.bytes.equals(bytes);
          } catch { return false; }
        };
        if (!matches(manifest.path, captured.manifestPath, captured.manifestParentIdentity, captured.manifestBytes)) return manifest.path;
        return captured.items.find((item) => !matches(item.inputPath, item.path, item.parentIdentity, item.bytes))?.path;
      },
      identityKey: () => ledgerIdentity(ledgerPath),
    }),
    archiveNameHint: () => archiveNameHint(file),
    retryPreview: (message, reason, detail) => retryPreview(context, message, reason, detail),
  };
}

/**
 * `adopt`'s open (moved from commands/adopt.ts): `loadWritable`, then one
 * parse of the decoded text and no unusable-ledger refusal; the check runs
 * at most once, when the planner first reads the errors or warnings.
 */
function loadOnly(context: RunContext, file: string, expected?: string): EditSource | CliResult {
  const loaded = loadWritable(context, file, expected);
  if ("code" in loaded) return loaded;
  const ledger = parseLedger(loaded.doc.text);
  let checked: ReturnType<typeof checkParsedLedger> | undefined;
  const check = () => checked ??= checkParsedLedger(ledger, file);
  return {
    loaded, ledger,
    get errors() { return check().errors; },
    get warnings() { return check().warnings; },
  };
}

/**
 * A manifest capture, or its refusal: a retry when the manifest or the ledger
 * changed under the read, else exit 2 (`keep` turns that into a value instead).
 */
function capturedOr<T>(context: RunContext, capture: () => T, message: (detail: string) => string, keep?: (detail: string) => T): T | CliResult {
  try {
    return capture();
  } catch (error) {
    const detail = (error as Error).message;
    const reason = manifestRetryReason(error);
    if (reason) return retryPreview(context, message(detail), reason);
    return keep ? keep(detail) : err(message(detail), 2);
  }
}

/**
 * `close --criteria-manifest`'s and `compact --criteria-manifest`'s open (moved
 * from commands/close.ts): the manifest is captured beside the ledger and its
 * items validated, then the ledger is opened as `openLedger` opens it (no
 * `--if-unchanged` gate: the plan token binds the ledger and the manifest).
 * For compact, a manifest that cannot be used is kept as a refusal line for
 * the planner (compact reports it with its other refusals); only a retry
 * returns here.
 */
function openWithItemsManifest(context: RunContext, file: string, manifest: string, verb: string, compact: boolean): Opened | CliResult {
  let read: Captured | undefined;
  const line = (detail: string) => `--criteria-manifest: ${detail}`;
  const capture = (): CapturedCriteriaManifest => {
    const captured = captureJsonManifest(manifest, file);
    read = captured.manifest;
    return { manifest: read, items: criteriaManifestItems(captured.parsed) };
  };
  if (!compact) {
    const criteria = capturedOr(context, capture, (detail) => `${verb}: ${detail}; nothing written\n`);
    return "code" in criteria ? criteria : { source: openLedger(context, file), criteria };
  }
  const held = capturedOr<CapturedCompactManifest>(context, capture, (detail) => `${verb}: nothing written:\n  ${line(detail)}\n`,
    // Bytes that were read stay bound into the plan even when their items are not valid.
    (detail) => ({ ...(read ? { manifest: read } : {}), items: [], refusal: { line: line(detail), code: 2 } }));
  return "code" in held ? held : { source: openLedger(context, file), compact: held };
}

/**
 * `body --from-manifest`'s open (moved from commands/body.ts): the ledger is
 * captured with the manifest and its items, one stable read each, so the plan
 * token binds exactly the bytes that were planned. Same parse and check count
 * as `openLedger`; no `--if-unchanged` gate (the token binds the ledger).
 */
function openWithManifest(context: RunContext, file: string, manifest: string, verb: string): { source: EditSource; captured: CapturedManifest } | CliResult {
  const captured = capturedOr(context, () => captureManifest(manifest, file), (detail) => `${verb}: ${detail}\n`);
  if ("code" in captured) return captured;
  const blocked = writeBlockReason(captured.ledger.bytes);
  // writeBlockReason only treats a bare CR as a line-ending problem when close
  // notes are present; the manifest path refuses it unconditionally.
  if (blocked === "utf8" || blocked === "eol" || captured.ledger.bytes.toString("latin1").includes("\r") && !captured.ledger.bytes.toString("latin1").includes("\r\n")) {
    return err(`${verb}: the ledger is not clean UTF-8 with one line-ending style; normalise it first\n`, 2);
  }
  const doc: Document = { ...decodeDocument(captured.ledger.bytes), stat: { ...captured.ledger.stat, sha256: sha256Hex(captured.ledger.bytes) } };
  const lines = doc.text === "" ? [] : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
  const content = joinDocument(lines, doc);
  const ledger = parseLedger(content);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const { errors, warnings } = checkParsedLedger(ledger, file);
  const loaded = bindWriteSource({ doc, lines, path: captured.ledger.path, links: 1, snapshot: snapshotOf(content) }, { content, parsed: ledger });
  return { source: { loaded, ledger, errors, warnings }, captured };
}

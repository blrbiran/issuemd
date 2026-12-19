import { AsyncLocalStorage } from "node:async_hooks";
import { currentSnapshot, isLocalReview, openFailure, retryPreview, retryResult } from "./cli-token.js";
import { ApplyMode, inputsRefusal, type RunContext } from "./cli-preview.js";
import { archiveFileRefusal, ledgerFilePath, unusableLedger } from "./cli-shared.js";

import { accessSync, closeSync, constants as fsConstants, lstatSync, readFileSync, statSync, unlinkSync, writeSync, type Stats } from "node:fs";
import { dirname } from "node:path";
import { TextDecoder } from "node:util";
import { ABSENT_STAT, decodeDocument, fsyncDir, joinDocument, readRaw, testStage, writeAtomically, Document } from "./io.js";
import { archiveCompanionPresent, PreparedArchive, payloadSha, FrameInput, PublishedArchive } from "./archive-file.js";
import { packagedTemplate } from "./package-root.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { ManifestError } from "./body-manifest.js";
import { closeNotesPreserved, hasCloseNoteSignatures } from "./close-note-protection.js";

import { isBlankLedger, structuralView, parseLedger, Diagnostic } from "./ledger.js";
import { refusedWhenIntroduced } from "./diagnostic-classes.js";
import { diagnosticsBeyond, growingDiagnostics } from "./diagnostic-key.js";
import { checkLedger, checkLedgerWithIndex, checkParsedLedger, CheckScope } from "./ledger-check.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";

import { snapshotOf } from "./ledger-document.js";
import { bindWriteSource, terminate, EditSource, Loaded } from "./edit-plan.js";
import { formatDiagnostics } from "./cli-format.js";
import { err, CliResult, RetryDetail, RetryReason } from "./cli-result.js";
import { lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, MarkerAllowance } from "./marker-guard.js";
import { reliedPointers } from "./archive-edit-plans.js";
import { liveSectionRefusal, retirementSlotRefusal, type RetirementTransition } from "./section-retirement-guard.js";
import { relationTransitionRefusal } from "./issue-relations.js";
import type { RetirementArchiveDependency } from "./write/retirement-dependency.js";
import { createLockFile, describeLock, describeSentinel, lockContent, lockPath, readLock, reclaimStaleLock } from "./lock.js";
import type { ArchivePreview, ArchiveReceiptFacts } from "./write/types.js";
import { LEDGER } from "./cli-text.js";

/**
 * The write engine (round 67): the candidate gate, the ledger lock, and the
 * preview/refusal plumbing the commit branches share. The commit branches
 * themselves live in src/write/executor.ts (round 73). cli.ts keeps only
 * argument parsing, dispatch and rendering; this module is what a write verb
 * loads. Nothing here imports cli.ts or the executor.
 */

/**
 * Why these ledger bytes cannot be written back faithfully, if they cannot:
 * `utf8` when they are not valid UTF-8, `eol` when CRLF and LF lines are
 * mixed, or a bare CR sits in a ledger with close-note signatures.
 */
export function writeBlockReason(raw: Buffer): "utf8" | "eol" | undefined {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_ENCODING_INVALID_ENCODED_DATA") return "utf8";
    throw error;
  }
  const text = raw.toString("latin1");
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length;
  if ((crlf > 0 && lf > crlf) || (/\r(?!\n)/.test(text) && hasCloseNoteSignatures([raw.toString("utf8")]))) return "eol";
  return undefined;
}

export function loadWritable(
  context: RunContext, file: string, expected?: string, beforeToken?: (content: string) => void, deferDigest = false,
): Loaded | CliResult {
  if (file === "-") return err("issuemd: write commands do not support stdin ('-')\n", 2);
  try {
    let path: string;
    try {
      path = ledgerFilePath(file, () => {
        if (!context.target) context.ledgerMissing = true;
      });
    } catch (error) {
      // `new --create` plans a missing file on a virtual empty source; the commit creates it.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || existsEntry(file)) throw error;
      context.ledgerMissing = true;
      if (!context.startsLedger?.create) throw error;
      return absentLedger(context, file, expected, beforeToken);
    }
    context.target = { file, path };
    if (!statSync(path).isFile()) return err(`issuemd: cannot open '${file}': expected a regular file\n`, 2);
    const links = statSync(path).nlink;
    // Validation, parsing and the snapshot come from one stable byte read.
    const { raw, stat } = readRaw(path);
    const blocked = writeBlockReason(raw);
    if (blocked === "utf8") {
      return err(
        `issuemd: refusing to write '${file}': it is not valid UTF-8, and rewriting it would corrupt the bytes. ` +
          "Convert it to UTF-8 first.\n",
        2,
      );
    }
    if (blocked === "eol") {
      return err(
        `issuemd: refusing to write '${file}': it has mixed line endings or a bare CR, and this write would convert every line ` +
          "to one style. Normalise the line endings first.\n",
        2,
      );
    }
    const doc: Document = { ...decodeDocument(raw), stat };
    const archived = archiveFileRefusal(file, doc.text);
    if (archived) return archived;
    // Split without the trailing sentinel: `joinDocument` adds the final
    // newline back, so keeping the "" would double it on every rewrite.
    const lines = doc.text === ""
      ? []
      : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
    const content = joinDocument(lines, doc);
    const snapshot = snapshotOf(content);
    const laid = context.startsLedger && isBlankLedger(lines) ? freshLedger(context, file, path, doc) : undefined;
    if (laid && "code" in laid) return laid;
    beforeToken?.(laid ? joinDocument(laid.lines, laid.doc) : content);
    const refusal = expected == null ? undefined : inputsRefusal(context, file, path, deferDigest);
    if (refusal) return refusal;
    // A local review still checks all non-content segments on the resolved path.
    // Its target bytes are compared after the write gate finalizes the effect.
    if (expected != null && !isLocalReview(context.gate) && expected !== snapshot) {
      return retryPreview(
        context,
        `issuemd: E130 '${file}' changed since snapshot ${expected} (now ${snapshot}); ` +
          "re-read or re-run the dry-run, review again, then retry\n",
        "ledger-changed",
      );
    }
    return laid ? { ...laid, path, links, snapshot, diffBase: lines } : { doc, lines, path, links, snapshot };
  } catch (e) {
    return openFailure(file, e);
  }
}

/**
 * An empty ledger file, laid out from the packaged template (first-run spec
 * §3): the template's lines and text, the file's own format and stat. Refused
 * when the ledger's archive exists (an empty ledger with an archive was most
 * likely truncated) or the template cannot be read.
 */
function freshLedger(context: RunContext, file: string, path: string, doc: Document): { doc: Document; lines: string[] } | CliResult {
  const archive = archiveCompanionPresent(path);
  if (archive) {
    return err(`issuemd: refusing to lay out a new ledger in '${file}': the ledger is ${doc.stat === ABSENT_STAT ? "missing" : "empty"} but its archive '${archive}' exists; ` +
      "it was probably truncated, moved or deleted — restore it (for example from git)\n", 3);
  }
  const template = packagedTemplate();
  if ("problem" in template) return err(`issuemd: cannot lay out a new ledger in '${file}': ${template.problem}\n`, 2);
  context.freshLedger = true;
  const text = template.text.endsWith("\n") ? template.text.slice(0, -1) : template.text;
  return { doc: { ...doc, text: `${text}\n`, finalNewline: true }, lines: text.split("\n") };
}

/** Whether anything (a file, a link, a directory) is at `path`. */
function existsEntry(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * `new --create` on a missing file: a virtual empty source, planned like an
 * empty file in preview and apply alike, so a preview token applies. The
 * commit creates the file (`writeAtomically` with an absent source).
 */
function absentLedger(context: RunContext, file: string, expected: string | undefined, beforeToken?: (content: string) => void): Loaded | CliResult {
  if (/[\\/]$/.test(file)) return err(`issuemd: cannot create '${file}': the path names a directory; --create makes a ledger file\n`, 2);
  const directory = dirname(file);
  let parent: Stats;
  try {
    parent = statSync(directory);
  } catch (error) {
    return err(`issuemd: cannot create '${file}': its directory '${directory}' ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "does not exist" : "cannot be read"}; --create never creates directories\n`, 2);
  }
  if (!parent.isDirectory()) return err(`issuemd: cannot create '${file}': '${directory}' is not a directory\n`, 2);
  context.target = { file, path: file };
  const empty: Document = { text: "", bom: false, eol: "\n", finalNewline: true, stat: ABSENT_STAT };
  const snapshot = snapshotOf("");
  const laid = freshLedger(context, file, file, empty);
  if ("code" in laid) return laid;
  beforeToken?.(joinDocument(laid.lines, laid.doc));
  const refusal = expected == null ? undefined : inputsRefusal(context, file, file, false);
  if (refusal) return refusal;
  if (expected != null && !isLocalReview(context.gate) && expected !== snapshot) {
    return retryPreview(context, `issuemd: E130 '${file}' changed since snapshot ${expected} (now absent); re-read or re-run the dry-run, review again, then retry\n`, "ledger-changed");
  }
  return { ...laid, path: file, links: 1, snapshot, diffBase: [], absent: true };
}

/**
 * The single write gate shared by every ledger verb.
 *
 * 1. Join the candidate lines with the document's BOM/EOL/trailing-newline.
 * 2. Validate in memory and refuse if any error is *new* (exit 3).
 * 3. `--dry-run` prints a diff; otherwise replace atomically (E130 on a race).
 */
/**
 * Name the close-note problems a refused candidate would introduce. The old
 * message said only "history would change"; a user quoting a frame example or
 * editing the wrong line had no line to look at (dogfood #187).
 */
function closeNoteRefusal(source: string[], candidate: string[]): CliResult {
  // Name damage that already exists at its source line (stable across verbs,
  // dogfood #202); only a problem this write would introduce is located in
  // the candidate.
  const existing = inventoryCloseNotes(parseLedger(source.join("\n"))).problems;
  const problems = existing.length > 0 ? existing : inventoryCloseNotes(parseLedger(candidate.join("\n"))).problems;
  const detail = problems.slice(0, 8).map(({ line, id, message }) => `  L${line}${id ? ` #${id}` : ""} ${message}`).join("\n");
  const more = problems.length > 8 ? `\n  … ${problems.length - 8} more` : "";
  const hint = existing.length > 0
    ? "\nThe history above is already damaged (W273). A write may add a block before it, or append one at the end of 附录, " +
      "but not change, move or delete bytes at or after it. Repair it by hand first: a hand-written `### 关闭复核记录 #N` " +
      "heading without its `<!-- issuemd:close-note:v1 … -->` frame is the usual cause — rename it (for example `### 复核记录 #N`) " +
      `or remove it, then re-run 'issuemd check ${LEDGER}'.\n`
    : "\n";
  return err(
    "issuemd: refusing to write; close note history would change or its boundaries are ambiguous" +
      (detail ? `:\n${detail}${more}` : "") + hint,
    3,
  );
}

export type CommitOptions = {
  beforeWrite?: () => CliResult | undefined; // Last ledger-only read-dependent check, under the lock.
  beforeReplace?: { verify(): CliResult | undefined; recheck(): CliResult | undefined }; // Finalized dependencies at atomic replace.
  retirement?: RetirementTransition;
  retirementArchive?: RetirementArchiveDependency;
  sectionTransfer?: ReadonlySet<number>;
  neutralSectionClaims?: true;
  /** Optional insertion-only preview hint; verified against the final lines. */
  previewInsertions?: readonly import("./write.js").PreviewInsertion[];
  relationBlock?: readonly string[]; // Exact preamble bytes an authorized relate operation may install.
    /** Split may name missing bodies individually instead of once per range. */
    tolerate?: (diagnostic: Diagnostic) => boolean;
    /** Existing errors a verb is allowed to resolve intentionally. */
    allowLost?: (diagnostic: Diagnostic) => boolean;
    /** Optional observer for warnings computed with the candidate snapshot. */
    observeCheck?: (report: ReturnType<typeof checkLedger>, candidate: ReturnType<typeof parseLedger>) => void;
    validateCandidate?: (ledger: ReturnType<typeof parseLedger>) => CliResult | undefined;
    /** Full baseline warnings from the same parsed and normalized source. */
    baselineWarnings?: { parsed: ReturnType<typeof parseLedger>; warnings: readonly Diagnostic[] };
    /** Optional analysis of a candidate; reusable only for identical gated text. */
    candidateParse?: ParsedText;
    /** Reopen may restore source body lines that were archived before EOF. */
    preserveTrailingBlanks?: boolean;
    /** A previewable change summary; printed on --dry-run and on the real write. */
    report?: string;
    /** One line describing what changed; printed with the post-write snapshot. */
    receipt?: string;
    /** Prospective form for JSON previews; text applies still use receipt. */
    previewReceipt?: string;
    /** How the preview is applied (#242); default `--if-unchanged S[-I]`. */
    apply?: ApplyMode;
  datedClose?: { date: string; planApply?: true }; // An ordinary close that emits a dated record or backup.
    /**
     * The close-note frame(s) this write appends. One frame gets the full
     * proof (padding stripped, history preserved); an array (a `close` batch,
     * round 40 §12 R5, each frame already proved per id on its own step)
     * proves that every existing frame is byte-identical and that the new
     * keys are exactly the planned ones.
     */
    appendedNote?: { key: string; lines: string[] } | { key: string; lines: string[] }[];
    /** A criteria items frame (or, for a batch, frames) this write appends; proved like a close note. */
    appendedItems?: { id: string; lines: string[] } | { id: string; lines: string[] }[];
    /** #385: source and candidate in the legacy form (records expanded). The history proofs judge
     * these; the error check judges what is written. Collapse/expansion prove themselves (closed-record.ts). */
    judged?: { source: string[]; candidate: string[] };
    /** Write-time findings check cannot recompute (W276, W280); added to the --json warnings. */
    writeWarnings?: Diagnostic[];
    /** Extra top-level --json fields (e.g. `criteriaChanged`). */
    extra?: Record<string, unknown>;
    /**
     * The marker guard (spec §15.6): what this write may do with evidence and
     * section markers. `warn` names the opt-in in the orphan warning an
     * allowed drop prints; `hint` replaces the refusal's list of exits.
     * The executor's frame branch adds its frame payloads to `intoFrames` itself.
     */
    archivedMarkers?: MarkerAllowance & { warn?: string; hint?: string };
    /** `expunge` (round 40 Task 2): the ids whose close notes and note pointers this write may remove, and no others. */
    expunged?: ReadonlySet<string>;
    /** `sync --archive-lost` (round 41 E3): the close-note pointer keys this write turns into lost-record lines. */
    lostNotes?: ReadonlySet<string>;
};

export const toArray = <T,>(value: T | T[] | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];

/**
 * The final proof for a `close` batch (round 40 §12 R5): each id's note
 * and criteria items frames were proved on that id's own step; here every
 * frame the source already had must be byte-identical, in order, and the
 * frames this write adds must be exactly the planned ones, each once. No
 * combined blank-line stripping is attempted.
 */
function batchFramesRefusal(
  loaded: Pick<Loaded, "lines">,
  newLines: string[],
  source: ReturnType<typeof parseLedger>,
  candidate: ReturnType<typeof parseLedger>,
  notes: { key: string; lines: string[] }[],
  items: { id: string; lines: string[] }[],
): CliResult | undefined {
  const text = (ledger: ReturnType<typeof parseLedger>, ranges: { start: number; end: number }[]) =>
    JSON.stringify(ranges.map(({ start, end }) => ledger.lines.slice(start - 1, end)));
  const exact = <T extends { start: number; end: number }>(found: T[], lines: string[]) =>
    found.length === 1 && JSON.stringify(newLines.slice(found[0]!.start - 1, found[0]!.end)) === JSON.stringify(lines);

  const itemIds = new Set(items.map(({ id }) => id));
  const records = inventoryCriteriaItemsRecords(candidate).records;
  if (!items.every(({ id, lines }) => exact(records.filter((record) => record.id === id), lines)) ||
      text(source, inventoryCriteriaItemsRecords(source).records) !== text(candidate, records.filter((record) => !itemIds.has(record.id)))) {
    return err("issuemd: refusing to write; criteria items history would change or its boundaries are ambiguous\n", 3);
  }
  const keys = new Set(notes.map(({ key }) => key));
  const old = inventoryCloseNotes(source);
  const next = inventoryCloseNotes(candidate);
  if (next.problems.length !== old.problems.length ||
      !notes.every(({ key, lines }) => exact(next.notes.filter((note) => note.key === key), lines)) ||
      text(source, old.notes) !== text(candidate, next.notes.filter((note) => !keys.has(note.key)))) {
    return closeNoteRefusal(loaded.lines, newLines);
  }
  return undefined;
}

/** Validated output consumed by both the preview and application paths. */
type GatedCandidate = {
  unchanged: boolean;
  newLines: string[];
  content: string;
  parsed: ReturnType<typeof parseLedger>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
  /** The report, plus any note the gate added (existing W273 left unchanged). */
  report?: string;
  introducedWarnings: Diagnostic[];
};

type ParsedText = { content: string; parsed: ReturnType<typeof parseLedger> };

/**
 * Every check `commit` runs before it touches the disk, split out so a write
 * that also publishes archive frames (round 36) passes the exact same gate.
 * Returns the bytes to write, or the refusal.
 */
export function gateCandidate(
  file: string,
  loaded: Pick<Loaded, "doc" | "lines" | "normalized">,
  before: Diagnostic[],
  candidate: string[],
  options: CommitOptions = {},
): GatedCandidate | CliResult {
  return gateCandidateIn("full", file, loaded, before, candidate, options);
}

/**
 * The W201 advice's gate (round 69): the same refusals as
 * gateArchiveCandidate, but the candidate is checked for errors only. The
 * advice reuses its parse to measure the gated body. Kept apart from
 * CommitOptions so no write can lose its warnings by forwarding an option.
 */
export function adviceGate(
  file: string,
  loaded: Pick<Loaded, "doc" | "lines" | "normalized">,
  before: Diagnostic[],
  candidate: string[],
  frames: FrameInput[],
  candidateParse?: ParsedText,
): Pick<GatedCandidate, "newLines" | "parsed"> | CliResult {
  const gated = gateCandidateIn("errors", file, loaded, before, candidate, {
    archivedMarkers: { intoFrames: frames.map((frame) => frame.payload) },
    ...(candidateParse ? { candidateParse } : {}),
  });
  return "code" in gated ? gated : { newLines: gated.newLines, parsed: gated.parsed };
}

function gateCandidateIn(
  scope: CheckScope,
  file: string,
  loaded: Pick<Loaded, "doc" | "lines" | "normalized">,
  before: Diagnostic[],
  candidate: string[],
  { tolerate, allowLost, observeCheck, validateCandidate, candidateParse, baselineWarnings, preserveTrailingBlanks, report, appendedNote, appendedItems, archivedMarkers, expunged, lostNotes, retirement, sectionTransfer, neutralSectionClaims, relationBlock, judged }: CommitOptions,
): GatedCandidate | CliResult {
  const writtenLines = terminate(candidate, loaded.doc, loaded.lines, preserveTrailingBlanks);
  if (writtenLines.some((line) => line.includes("\r"))) return err("issuemd: refusing a candidate containing a bare CR\n", 2);
  const writtenContent = joinDocument(writtenLines, loaded.doc);
  if (/\r(?!\n)/.test(writtenContent)) return err("issuemd: refusing to write a candidate containing a bare CR\n", 2);
  const writtenParsed = candidateParse?.content === writtenContent ? candidateParse.parsed : parseLedger(writtenContent);
  // History proofs below judge the pre-collapse candidate when there is one (#385).
  const newLines = judged ? terminate(judged.candidate, loaded.doc, loaded.lines, preserveTrailingBlanks) : writtenLines;
  const content = judged ? joinDocument(newLines, loaded.doc) : writtenContent;
  const parsed = judged ? parseLedger(content) : writtenParsed;
  const diskSource = loaded.normalized?.content === loaded.doc.text ? loaded.normalized.parsed : parseLedger(loaded.doc.text);
  // A close judges the file's own source (only its candidate collapsed): reuse that parse.
  const judgedText = judged && judged.source !== loaded.lines ? joinDocument(judged.source, loaded.doc) : loaded.doc.text;
  const source = judgedText !== loaded.doc.text ? parseLedger(judgedText) : diskSource;
  const protectedSlots = retirementSlotRefusal(source, parsed, retirement) ?? relationTransitionRefusal(source, parsed, relationBlock);
  if (protectedSlots) return protectedSlots;
  // The marker guard (spec §15.6): a write that loses an evidence or section
  // marker leaves its frames unreachable while check stays green. Every verb
  // passes here; only an explicit allowance lets one through.
  if (loaded.doc.text.includes("<!-- issuemd:archived ")) {
    const lost = lostArchiveMarkers(source, parsed, archivedMarkers?.intoFrames);
    const refused = unexcusedMarkers(lost, archivedMarkers?.allowDrop);
    if (refused.length > 0) return markerLossRefusal(refused, archivedMarkers?.hint, source);
    const warning = archivedMarkers?.warn ? orphanWarning(lost, archivedMarkers.warn) : "";
    if (warning) report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${warning}` : warning;
  }
  const live = neutralSectionClaims ? undefined : liveSectionRefusal(source, parsed, sectionTransfer, retirement);
  if (live) return live;
  const unchangedCandidate = writtenLines.length === loaded.lines.length && writtenLines.every((line, index) => line === loaded.lines[index]);
  // An appended criteria-items frame is proved first, on its own: remove that
  // exact frame from the candidate and require every other record to be
  // byte-identical. The note proof then runs on the remainder, so a close that
  // writes both frames is validated for both, not skipped (independent review
  // of #169).
  let candidateLines = newLines;
  let candidateParsed = parsed;
  const batch = Array.isArray(appendedNote) || Array.isArray(appendedItems);
  if (!unchangedCandidate && batch) {
    const refusal = batchFramesRefusal(loaded, newLines, source, parsed, toArray(appendedNote), toArray(appendedItems));
    if (refusal) return refusal;
  } else if (!unchangedCandidate && appendedItems && !Array.isArray(appendedItems)) {
    const added = inventoryCriteriaItemsRecords(parsed).records.filter((record) => record.id === appendedItems.id);
    const withoutAdded = [...newLines];
    if (added.length === 1) withoutAdded.splice(added[0]!.start - 1, added[0]!.end - added[0]!.start + 1);
    // Structural scan proves the remainder; the inventory reads lines only (round 63).
    const stripped = structuralView(withoutAdded, loaded.doc.finalNewline);
    const frames = (ledger: ReturnType<typeof parseLedger>) => inventoryCriteriaItemsRecords(ledger).records
      .map((record) => ledger.lines.slice(record.start - 1, record.end).join("\n"));
    if (added.length !== 1 ||
        JSON.stringify(newLines.slice(added[0]!.start - 1, added[0]!.end)) !== JSON.stringify(appendedItems.lines) ||
        JSON.stringify(frames(source)) !== JSON.stringify(frames(stripped))) {
      return err("issuemd: refusing to write; criteria items history would change or its boundaries are ambiguous\n", 3);
    }
    candidateLines = withoutAdded;
    candidateParsed = stripped;
  }
  if (!unchangedCandidate && (hasCloseNoteSignatures(loaded.lines) || hasCloseNoteSignatures(candidateLines))) {
    if (batch) {
      // Proved above, frame by frame.
    } else if (appendedNote && !Array.isArray(appendedNote)) {
      const old = inventoryCloseNotes(source);
      const next = inventoryCloseNotes(candidateParsed);
      const added = next.notes.filter((note) => note.key === appendedNote.key);
      const frames = (ledger: ReturnType<typeof parseLedger>, notes: typeof old.notes) => notes.map((note) => ledger.lines.slice(note.start - 1, note.end));
      // The frame was inserted with one blank line before it and, at the top
      // of 附录, one after; after an earlier note of the same id insertBlock
      // pads only where a neighbour is non-blank (D3). Strip whichever padding
      // restores a preserved history.
      const strip = (after: number) => {
        const out = [...candidateLines];
        if (added.length === 1) out.splice(added[0]!.start - 2, appendedNote.lines.length + 1 + after);
        return structuralView(out, loaded.doc.finalNewline);
      };
      if (added.length !== 1 || next.problems.length !== old.problems.length ||
          JSON.stringify(candidateLines.slice(added[0]!.start - 1, added[0]!.end)) !== JSON.stringify(appendedNote.lines) ||
          JSON.stringify(frames(source, old.notes)) !== JSON.stringify(frames(candidateParsed, next.notes.filter((note) => note.key !== appendedNote.key))) ||
          !(closeNotesPreserved(source, strip(1)) || closeNotesPreserved(source, strip(0)))) {
        return closeNoteRefusal(loaded.lines, candidateLines);
      }
    } else if (!closeNotesPreserved(source, candidateParsed, expunged, lostNotes)) {
      return closeNoteRefusal(loaded.lines, candidateLines);
    }
    // Damaged history the write proved untouched is named, not passed silently
    // (dogfood #202 criterion 6).
    const kept = inventoryCloseNotes(parsed).problems;
    if (kept.length > 0) {
      const at = kept.slice(0, 3).map((problem) => `L${problem.line}`).join(", ") + (kept.length > 3 ? `, … ${kept.length - 3} more` : "");
      const line = `note: existing W273 left unchanged (${at}); fix it by hand or see 'issuemd check ${LEDGER}'\n`;
      report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${line}` : line;
    }
  }
  const checked = scope === "full" ? checkParsedLedger(writtenParsed, file) : checkLedgerWithIndex(writtenParsed, file, {}, undefined, scope);
  if (checked.notes) {
    const prior = report && !report.endsWith("\n") ? `${report}\n` : report ?? "";
    report = prior + checked.notes.map((note) => `note: ${note}\n`).join("");
  }
  const after = checked.errors;
  observeCheck?.(checked, writtenParsed);
  // A second copy of an error that already exists must still be refused.
  const introduced = diagnosticsBeyond(after, before);
  const refused = tolerate ? introduced.filter((diagnostic) => !tolerate(diagnostic)) : introduced;
  // Warnings the candidate adds, for the --json receipt: existing noise (W274
  // on every write, W202 on old text) must not be re-reported each time. The
  // baseline is the same ledger re-checked before the change, counted like
  // errors so one pre-existing copy buys exactly one identical candidate copy.
  // The errors scope has no candidate warnings to compare, so it does not
  // re-check the source for a baseline either.
  const sourceWarnings = scope === "errors" ? [] : baselineWarnings?.parsed === diskSource ? baselineWarnings.warnings : checkParsedLedger(diskSource, file).warnings;
  // W289 is reported by the next check, even when this edit drops the last link.
  const introducedWarnings = diagnosticsBeyond(checked.warnings.filter((diagnostic) => diagnostic.code !== "W289"), sourceWarnings);
  if (refused.length > 0) {
    return err(
      `issuemd: refusing to write; the change would introduce ${refused.length} error(s):\n` +
        formatDiagnostics(refused) + "\n",
      3,
    );
  }
  // A write must not break managed structure it found intact (Q2′): the
  // integrity warnings it would introduce refuse it like errors do.
  // Counted per code and id, not by message: a message that quotes numbers
  // (a highest id, a byte count) changes when the write moves them, and that
  // is the same problem, not a new one (2026-12-18 review of the gate design).
  const broken = growingDiagnostics(checked.warnings.filter(refusedWhenIntroduced), sourceWarnings.filter(refusedWhenIntroduced));
  if (broken.length > 0) {
    const merge = broken.some(({ code }) => code === "W210")
      ? `a 并入 row names its target in its criteria cell: give it with --criteria "并入 #N" (issuemd close ${LEDGER} ID --status 并入 --criteria "并入 #N")\n`
      : "";
    return err(
      `issuemd: refusing to write; the change would introduce ${broken.length} structural problem(s):\n` +
        formatDiagnostics(broken) + "\n" + merge,
      3,
    );
  }
  if (allowLost) {
    const lost = diagnosticsBeyond(before, after).filter((diagnostic) => !allowLost(diagnostic));
    if (lost.length > 0) {
      const detail = lost.map((diagnostic) => {
        const fix = diagnostic.code === "E106" && diagnostic.id
          ? `; align its title with 'issuemd rename ${LEDGER} ${diagnostic.id} \"…\"' or 'issuemd sync ${LEDGER} --titles'`
          : "; repair the existing error before closing (run 'issuemd check')";
        return `  L${diagnostic.line}${diagnostic.id ? ` #${diagnostic.id}` : ""} ${diagnostic.code}: ${diagnostic.message}${fix}`;
      }).join("\n");
      return err(`issuemd close: refusing to make ${lost.length} existing error(s) disappear:\n${detail}\n`, 3);
    }
  }
  const candidateRefusal = validateCandidate?.(parsed);
  if (candidateRefusal) return candidateRefusal;
  return { unchanged: unchangedCandidate, newLines: writtenLines, content: writtenContent, parsed: writtenParsed, errors: after, warnings: checked.warnings, report, introducedWarnings };
}

export type ArchiveRefusalText = Pick<CliResult, "stderr" | "meta">;

/** Render the refusal after lock cleanup so a retry snapshot never extends the write lock. */
export type LockedRefusal = { refusal: () => CliResult };

export function lockedLedgerChange(context: RunContext, file: string, path: string, sourceSha: string, expected?: Document["stat"]): LockedRefusal | undefined {
  let stat: Document["stat"];
  try {
    ({ stat } = readRaw(path));
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "E130 file changed while being read") throw error;
    return { refusal: () => retryPreview(context, `issuemd: cannot write '${file}': ${error.message}\nRe-read and retry\n`, "ledger-changed") };
  }
  if ((!expected || (stat.ino === expected.ino && stat.dev === expected.dev && stat.mtimeMs === expected.mtimeMs && stat.ctimeMs === expected.ctimeMs)) &&
      stat.sha256 === sourceSha) return undefined;
  return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; nothing written. Re-read and retry\n`, "ledger-changed") };
}

export type CommitWithArchiveOptions = CommitOptions & {
  /** Format the verb's own message for an archive-file refusal. */
  archiveRefusal?: (reason: string, code: number) => ArchiveRefusalText;
  /**
   * Last check before anything is published (round 37 spec §9): runs under the
   * lock once the ledger bytes are proven unchanged, with those ledger lines
   * and the final candidate lines. A returned string is the reason to refuse: exit 3, nothing written;
   * `{ stale }` says an input changed since the preview: exit 4.
   * `--dry-run` runs it too, so a preview never promises a write it refuses.
   */
  beforePublish?: (lockedLines: string[], finalLines: string[]) => string | StalePlan | undefined;
  /** Prove the final gated bytes without extending the duration of the lock. */
  beforeLock?: (finalLines: string[]) => string | undefined;
  allowPrePublishReplan?: true; // Retry only an inode/byte change before publishing.
  archiveMoveReview?: { exactGate?: string }; // Recheck publication; exactGate is the same-day body alternative.
  /**
   * `--dry-run` shows each new frame's heading and size instead of the
   * archive payload diff (round 37 spec §5.5): the payload is already the
   * ledger diff's removed lines.
   */
  archiveSummary?: boolean;
  /** Project evidence marker coordinates from the final candidate for JSON previews. */
  previewPointerLines?: boolean;
  /** The archive bytes used to select and verify the frames being reused. */
  reuseSnapshot?: PreparedArchive;
};

export function archivePointersAfterPublishing(ledger: ReturnType<typeof parseLedger>, frames: FrameInput[]) {
  // A body or criteria pointer can be replaced in the same write. For
  // evidence, sections and close notes, only the exact publishing hash can
  // be excused: an older archive copy may lack earlier frames of that key.
  const publishes = (pointer: { kind: string; id: string; sha16: string }) => frames.some((frame) =>
    frame.kind === pointer.kind && frame.key === pointer.id &&
    (pointer.kind !== "evidence" && pointer.kind !== "section" && pointer.kind !== "close-note" || payloadSha(frame.payload).startsWith(pointer.sha16)));
  return reliedPointers(ledger).filter((pointer) => !publishes(pointer));
}

/**
 * Say to commit the archive file. Created now: say so. Holding only frames
 * this run reused: it may be new (a crashed run of the same command created
 * it) or long committed (close → commit → reopen → close), so the note is
 * conditional (Task 11 review).
 */
export function createdNote(written: PublishedArchive | undefined): string {
  if (!written) return "";
  if (written.created) return `note: created ${written.name} — commit it together with the ledger\n`;
  return written.newFile ? `note: ${written.name} holds only frames this command wrote; if it is not committed yet, commit it together with the ledger\n` : "";
}

/** A completed frame commit can reuse every frame. An unchanged apply may skip publication entirely. */
export function renderArchiveReceipt(result: CliResult, facts: ArchiveReceiptFacts, written?: PublishedArchive, preview?: ArchivePreview): CliResult {
  if (result.code !== 0 || !result.meta) return result;
  const publication = written ?? preview;
  const archive = publication && {
    file: publication.name, created: publication.created, ...(written ? { durable: written.durable } : {}), frames: publication.frames,
  };
  return {
    ...result,
    stderr: result.stderr + createdNote(written),
    meta: {
      ...result.meta,
      ...(facts.plan != null ? { plan: facts.plan } : {}),
      ...(facts.batchLine ? { batchLine: facts.batchLine } : {}),
      extra: { ...result.meta.extra, ...facts.extra, ...(archive ? { archive } : {}) },
    },
  };
}

/** Report a ledger change when the snapshot confirms it, or retain the known cause. */
function publicationRetry(file: string, before: string, message: string, reason: RetryReason = "plan-changed"): CliResult {
  const snapshot = currentSnapshot(file);
  return retryResult(message, { snapshot, reason: snapshot !== null && snapshot !== before ? "ledger-changed" : reason });
}

export function publicationRefusal(file: string, before: string, code: number, { stderr, meta }: ArchiveRefusalText): CliResult {
  if (code !== 4) return { ...err(stderr, code), ...(meta ? { meta } : {}) };
  const result = publicationRetry(file, before, stderr);
  return { ...result, meta: { ...meta, ...result.meta } };
}

export type StalePlan = { stale: string; reason?: "ledger-changed" | "input-unstable" };

export function manifestRetryReason(error: unknown): StalePlan["reason"] {
  if (!(error instanceof ManifestError) || error.code !== 4) return undefined;
  return error.source === "ledger" ? "ledger-changed" : "input-unstable";
}

/** A failed proof is exit 3; staleness since the preview is exit 4. */
export function publishRefusal(file: string, before: string, refusal: string | StalePlan): CliResult {
  return typeof refusal === "string"
    ? err(`issuemd: refusing to write; ${refusal}; nothing written\n`, 3)
    : publicationRetry(file, before, `issuemd: ${refusal.stale}; nothing written\n`, refusal.reason);
}

export function writeReceipt(file: string, description: string, content: string): string {
  const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]/g, (character) => JSON.stringify(character).slice(1, -1).replace(/[\u2028\u2029]/g, " "));
  return `wrote ${oneLine(file)} ${oneLine(description)} (snapshot ${snapshotOf(content)})\n`;
}

const LOCK_WAIT_MS = 2000;
let noLockPollForTest: AsyncLocalStorage<true> | undefined;

/** Skip only the poll, after acquisition and reclaim, for this test's async chain. */
export function __withoutLockPollForTest<T>(body: () => T): T {
  return (noLockPollForTest ??= new AsyncLocalStorage<true>()).run(true, body);
}

/** Exit 4 when a writer finds its own lock gone or replaced right before committing. */
export function lockLost(context: RunContext, file: string, what: string): CliResult {
  return retryPreview(context, `issuemd: the write lost its lock on '${file}' (removed or replaced by another process); ${what}. Re-read and retry\n`, "lock-lost");
}

/**
 * writeAtomically re-checks the snapshot right before its rename, but two
 * writers can both pass that check and then both rename: the first write is
 * lost while its command exited 0 (round-ten probe: 7 of 29 parallel writes).
 * A lock file beside the ledger makes check + rename one critical section
 * among issuemd writers; the loser then sees the new snapshot and exits 4.
 * Held for milliseconds, so a waiter polls briefly. A waiter removes an
 * existing lock only when it is provably stale by unlock's own checks
 * (round 38 #222, `reclaimStaleLock`), and then still has to win the
 * exclusive create like any other writer.
 *
 * `fn` runs while the lock is held. Taking and releasing the lock are kept
 * apart from what runs inside it so a write that touches two files (the
 * ledger and its archive file, round 36) runs both under one lock.
 */
export function withLedgerLock<T>(context: RunContext, path: string, fn: (ownsLock: () => boolean) => T): { value: T; releaseWarning: string } | { locked: CliResult } {
  const lock = lockPath(path);
  const mine = lockContent();
  const deadline = performance.now() + LOCK_WAIT_MS;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let reclaimed: string | undefined;
  const timeout = () => {
    // Report who holds it (dogfood #222). readLock never follows a link or
    // blocks on a FIFO; a lock it cannot read is reported as such.
    let holder = "";
    const detail: NonNullable<RetryDetail["lock"]> = { path: lock };
    try {
      const info = readLock(path);
      if (info.pid != null) detail.pid = info.pid;
      if (info.host != null) detail.host = info.host;
      if (info.ageMs != null) detail.ageSeconds = Math.round(info.ageMs / 1000);
      holder = describeLock(info, path);
    } catch { /* keep the plain message */ }
    // A stale lock nobody can reclaim because a sentinel is in the way: name it.
    try { if (holder) holder += describeSentinel(path); } catch { /* keep the lock line */ }
    return {
      locked: retryPreview(
        context,
        (reclaimed ?? "") +
        `issuemd: another issuemd write is in progress (lock '${lock}'); nothing written. Retry` +
          (holder ? `.\n${holder}` : "; before manually clearing a leftover lock, stop all writers and confirm its owner exited\n"),
        "lock-held",
        { lock: detail },
      ),
    };
  };
  // Windows only (createLockFile): a create refused while a released lock
  // is still being deleted. If the wait ends with no lock there at all, the
  // refusal was a real one and is reported as the error it is.
  let denied: NodeJS.ErrnoException | undefined;
  const expired = () => {
    if (denied) {
      let there = true;
      try { there = lstatSync(lock, { throwIfNoEntry: false }) !== undefined; } catch { /* still being deleted */ }
      if (!there) throw denied;
    }
    return timeout();
  };
  for (;;) {
    if (performance.now() >= deadline) return expired();
    let fd: number | undefined;
    const created = createLockFile(lock);
    // A later attempt that finds a lock (or creates one) clears an earlier refusal.
    if ("fd" in created) fd = created.fd;
    else denied = created.denied;
    if (fd != null) {
      try {
        writeSync(fd, mine);
        closeSync(fd);
      } catch (error) {
        try { closeSync(fd); } catch { /* preserve the original error */ }
        try { unlinkSync(lock); } catch (cleanupError) {
          if (error instanceof Error) error.message += `; lock cleanup failed for '${lock}': ${(cleanupError as Error).message}`;
        }
        throw error;
      }
      break;
    }
    // Never open an existing lock: it might be a FIFO whose read blocks
    // (readLock does not). A provably stale one is reclaimed, and the next
    // turn competes for a fresh lock through the exclusive create (#222).
    if (!reclaimed) {
      reclaimed = reclaimStaleLock(path);
      if (reclaimed) continue;
    }
    if (performance.now() >= deadline || noLockPollForTest?.getStore()) return expired();
    Atomics.wait(pause, 0, 0, 10);
  }
  // Round 38 (#222 review): a writer re-reads its own lock bytes right before
  // each commit rename; if another process removed or replaced the lock
  // (a racing remover, an older build, a hand `rm`), it writes nothing.
  const ownsLock = (): boolean => {
    testStage("commit-check");
    try {
      return readFileSync(lock, "utf8") === mine;
    } catch {
      return false;
    }
  };
  let value: T | undefined;
  let failure: unknown;
  let failed = false;
  try {
    value = fn(ownsLock);
  } catch (error) {
    failed = true;
    failure = error;
  }
  let releaseWarning = "";
  try {
    if (readFileSync(lock, "utf8") !== mine) throw new Error("lock ownership changed");
    unlinkSync(lock);
  } catch (error) {
    releaseWarning = `issuemd: could not release lock '${lock}': ${(error as Error).message}; re-read the ledger and stop all writers before resolving the lock\n`;
  }
  if (failed) {
    if (failure instanceof Error && releaseWarning) failure.message += `; ${releaseWarning.trim()}`;
    throw failure;
  }
  // The reclaim note rides with the release warning so every caller that
  // reports one reports the other (#222).
  return { value: value as T, releaseWarning: (reclaimed ?? "") + releaseWarning };
}

/**
 * fsync the directory after a rename or link already landed. The write is
 * done at that point, so no failure here may turn into "nothing written":
 * it only means durability is not confirmed (round 36 spec §4).
 */
export function syncDirectoryAfterWrite(path: string): { durable: boolean; code?: string } {
  try {
    return fsyncDir(dirname(path));
  } catch (error) {
    return { durable: false, code: (error as NodeJS.ErrnoException).code ?? "unknown" };
  }
}

export function durabilityNote(sync: { durable: boolean; code?: string }): string {
  return sync.durable ? "" : `note: written; durability not confirmed (directory fsync: ${sync.code ?? "unknown"})\n`;
}

/** The single-file write: atomic replace plus directory fsync, under the ledger lock. */
export function lockedWrite(
  context: RunContext,
  path: string,
  content: string,
  expected: Document["stat"],
  /** Runs inside the lock, before the rename: a refusal here writes nothing (`retryPreview`, #326's read set). */
  beforeWrite?: () => CliResult | undefined,
  beforeReplace?: CommitOptions["beforeReplace"],
): { result: ReturnType<typeof writeAtomically>; releaseWarning: string; durabilityNote: string } | { locked: CliResult } {
  const locked = withLedgerLock(context, path, (ownsLock): { result: ReturnType<typeof writeAtomically>; note: string } | { refused: CliResult } => {
    if (beforeWrite) testStage("ledger-only-locked");
    const refused = beforeWrite?.();
    if (refused) return { refused };
    let drift: CliResult | undefined;
    const final = beforeReplace ? () => !(drift = beforeReplace.recheck()) : undefined;
    const verify = beforeReplace ? () => !(drift = beforeReplace.verify()) : undefined;
    const result = writeAtomically(path, content, expected, ownsLock, verify, final);
    return drift ? { refused: drift } : { result, note: result.ok ? durabilityNote(syncDirectoryAfterWrite(path)) : "" };
  });
  if ("locked" in locked) return locked;
  const value = locked.value;
  if ("refused" in value) return { locked: { ...value.refused, stderr: value.refused.stderr + locked.releaseWarning } };
  if (!value.result.ok && "lockLost" in value.result) {
    const refusal = lockLost(context, path, "nothing written");
    return { locked: { ...refusal, stderr: refusal.stderr + locked.releaseWarning } };
  }
  return { result: value.result, releaseWarning: locked.releaseWarning, durabilityNote: value.note };
}

/** Honor read-only files even when the parent directory permits replacement. */
export function readOnlyRefusal(file: string, loaded: Loaded): CliResult | undefined {
  // A ledger `new --create` is about to create has no mode yet; its directory decides.
  if (loaded.absent) return undefined;
  try {
    accessSync(loaded.path, fsConstants.W_OK);
    return undefined;
  } catch (error) {
    return writeFailure(file, error, "file");
  }
}

export function writeFailure(file: string, error: unknown, target: "file" | "directory" = "directory"): CliResult {
  const { code, message } = error as NodeJS.ErrnoException;
  let reason: string;
  switch (code) {
    case "EACCES":
      reason = target === "file"
        ? "the file is read-only or write permission was denied (if you own it, check whether chmod u+w is appropriate)"
        : "permission denied while writing in the ledger directory";
      break;
    case "EPERM": reason = "write denied by permissions or policy (for example a sandbox or immutable file)"; break;
    case "EROFS": reason = "the filesystem is mounted read-only"; break;
    case "ENOENT": reason = "the file or its directory is no longer there; re-read it with 'issuemd list' or 'issuemd show' before retrying"; break;
    default: return err(`issuemd: cannot write '${file}': ${message}\n`, 2);
  }
  return err(`issuemd: cannot write '${file}': ${code}: ${reason} (${message}); nothing written\n`, 2);
}

/** The atomic rename gives the ledger a new inode; other hard links keep the old one. */
export function hardLinkNote(file: string, loaded: Loaded): string {
  if (loaded.links <= 1) return "";
  return `warning: '${file}' had ${loaded.links - 1} other hard link(s); they still show the old content ` +
    "(an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\n";
}

/**
 * The sibling archive's frames, for id reservation (round 37 §15.2). An absent
 * archive is normal; one that exists but cannot be used warns and allocates
 * anyway (conservative, like W271), counting whatever frames did parse.
 */
/** Ledger view plus the exact bytes it came from, for write verbs. */
export function openLedger(
  context: RunContext,
  file: string,
  expected?: string,
  deferDigest = false,
): EditSource | CliResult {
  let parsed: ReturnType<typeof parseLedger> | undefined;
  const operationForLedger = context.operationForLedger;
  const loaded = loadWritable(context, file, expected, operationForLedger && ((content) => {
    parsed = parseLedger(content);
    context.operation = operationForLedger(parsed);
  }), deferDigest);
  if ("code" in loaded) return loaded;
  const content = joinDocument(loaded.lines, loaded.doc);
  const ledger = parsed ?? parseLedger(content);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  // Baseline diagnostics must be the checker's full set, not just the parser's:
  // the write gate only refuses *new* errors, so a pre-existing E112 in the
  // input must not look new after the edit.
  const { errors, warnings } = checkParsedLedger(ledger, file);
  return { loaded: bindWriteSource(loaded, { content, parsed: ledger }), ledger, errors, warnings };
}

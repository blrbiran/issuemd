import { bodyVocabulary, bothSpellings, isCanonicalCriteriaLabel, ledgerVocabulary, mixedCriteriaLines, VOCABULARIES, type Vocabulary } from "./vocabulary.js";
import { legacyCloseForTest } from "./closed-record.js";
import { archiveNameOf, payloadSha, type FrameInput } from "./archive-file.js";
import { bodyBlocksFor } from "./document-index.js";
import { parsePlanToken, planTokenFor } from "./body-manifest.js";
import type { ApplyMode } from "./cli-preview.js";
import type { CliResult } from "./cli-result.js";
import { criteriaRecordLanded } from "./write/criteria-record.js";
import type { MarkerAllowance } from "./marker-guard.js";
import { inventoryCloseNotes, serializeCloseNote, type CloseNote } from "./close-notes.js";
import { criteriaItemsFromCell, criteriaItemsRecordProblem, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord } from "./criteria-items-record.js";
import { criteriaRepairOwners, formatNearbyCriteriaRepair, nearbyCriteriaRepair } from "./criteria-repair.js";
import { bindWriteSource, finalizeCandidate, terminate, type EditSource, type Loaded } from "./edit-plan.js";
import { joinDocument } from "./io.js";
import { APPENDIX_AUTO, archiveFramingSnapshot, archiveInventory as discoverArchives, archivePayloadSnapshot, hiddenAppendixHeadings, hiddenAppendixReason, hiddenArchiveNote, parseLedger, structuralView, validateSerializedArchive, type Diagnostic } from "./ledger.js";
import { closedCellIsCriteria, malformedStatusMessage, statusChoices, type StatusDeclaration } from "./statuses.js";
import {
  bareLabelHint, closingCriteriaAdvice, closingCriteriaMismatch, criteriaItemsFromOccurrences, criteriaOccurrences,
  criteriaTextFromOccurrences, currentCriteriaOccurrences, duplicateAppendixProblem, escapeCell, formatRow,
  insertBlock, insertLines, labelBlocksIn, missingCriteriaHint,
  removeArchivedPointer, removeLines, serializeKeptBodyV3, setArchivedPointer, tableRange, unescapeCell,
} from "./ledger-edit.js";
import { criteriaViewText, findRow, type FoundRow } from "./ledger-read.js";
import { bodyVisibility, endsInFence, fencedAfter, fencedLines } from "./scan.js";
import { appendixTopAnchor } from "./stray-appendix.js";
import { reopenSkeletonBody, sameReopenPayload } from "./reopen-skeleton.js";
import { hintWord, LEDGER, shortenNote } from "./cli-text.js";
import { freedIdsNote } from "./drop.js";
import type { WriteSnapshot } from "./write/snapshot.js";

type Ledger = ReturnType<typeof parseLedger>;

function nearbyCloseAdvice(ledger: Ledger): (id: string) => string {
  let isOwner: ReturnType<typeof criteriaRepairOwners> | undefined;
  return (id) => {
    const block = bodyBlocksFor(ledger, id)[0];
    const allowed = !!block && (isOwner ??= criteriaRepairOwners(ledger))(id);
    const body = block ? ledger.lines.slice(block.line - 1, block.end) : [];
    return formatNearbyCriteriaRepair(nearbyCriteriaRepair(body, (block?.line ?? 1) - 1, allowed), id);
  };
}

type ParsedText = ReturnType<typeof finalizeCandidate>;
type ArchiveRefusalText = Pick<CliResult, "stderr" | "meta">;
const err = (stderr: string, code: number): CliResult => ({ code, stdout: "", stderr });

type CloseFlags = {
  status?: string;
  note?: string;
  "criteria-file"?: string;
  "keep-body"?: boolean;
  "drop-body"?: boolean;
  "no-criteria"?: boolean;
  "criteria-from-body"?: boolean;
  "dry-run"?: boolean;
  "if-plan"?: string;
};

type OpenCloseOptions = {
  report: string;
  appendedNote?: { key: string; lines: string[] };
  appendedItems?: { id: string; lines: string[] };
  candidateParse?: ParsedText;
  observeCheck: (report: { warnings: Diagnostic[] }) => void;
  allowLost: (diagnostic: Diagnostic) => boolean;
  preserveTrailingBlanks: boolean;
  receipt: string;
  previewReceipt: string;
  apply?: ApplyMode;
  datedClose?: { date: string; planApply?: true };
  archivedMarkers?: MarkerAllowance & { warn?: string };
};

function proseOf(payload: string[], promotes: boolean): { lines: number; bytes: number; labels: string[] } {
  const fenced = fencedLines(payload, true);
  const visibility = bodyVisibility(payload, fenced);
  const blocks = labelBlocksIn(payload, 1, payload.length, fenced, visibility);
  const skip = new Set<number>();
  const owner = new Map<number, string>();
  for (const block of blocks) {
    const span = block.lines.map((_, index) => block.line + index);
    for (const at of span) owner.set(at, block.label);
    const empty = block.inline.trim() === "" && block.lines.slice(1).every((line) => line.trim() === "");
    if (empty) skip.add(block.line);
    // Only what the cell will hold is deducted: a comment inside the criteria
    // block is hidden from the promoted text and would be lost (review #1).
    if (promotes && isCanonicalCriteriaLabel(block.label)) for (const at of span) if (!visibility.hidden[at - 1]) skip.add(at);
  }
  const first = blocks[0]?.line ?? payload.length + 1;
  const counted = payload.map((line, index) => ({ line, at: index + 1 })).filter(({ line, at }) => line.trim() !== "" && !skip.has(at));
  const labels = [...new Set(counted.map(({ at }) => owner.get(at) ?? (at < first ? "preamble" : "unlabelled")))];
  return { lines: counted.length, bytes: Buffer.byteLength(counted.map(({ line }) => line).join("\n"), "utf8"), labels };
}

const CRITERIA_LABEL_TEXT = new RegExp(String.raw`\*\*(?:${bothSpellings((v) => v.criteria)})\*\*`, "u");
/** True when a `**验收判据**` line exists only as fenced example text (dogfood #104). */
function fencedCriteriaLabel(body: string[]): boolean {
  const fenced = fencedLines(body, true);
  return body.some((line, index) => fenced[index] && CRITERIA_LABEL_TEXT.test(line));
}

/**
 * Where a new close-review frame goes: right after the last valid note of the
 * same id, so one issue's notes read oldest first (dogfood #204); otherwise at
 * the top of 附录 as before. `ledger` must be the parse of `lines`.
 */
export function insertNoteFrames(lines: string[], ledger: ReturnType<typeof parseLedger>, appendixLine: number, idText: string, frames: string[]): string[] {
  const inventory = inventoryCloseNotes(ledger);
  const own = inventory.notes.filter((note) => note.id === idText);
  const last = own.reduce<(typeof own)[number] | undefined>((latest, note) => !latest || note.end > latest.end ? note : latest, undefined);
  // Damaged history above the insertion point could claim the new frame; the
  // top of 附录 is always before it.
  if (last && !inventory.problems.some((problem) => problem.line < last.end)) return insertBlock(lines, last.end + 1, frames);
  // Below the appendix's intro prose, so the intro is not pushed under the
  // frame and reported as stray (W284). Damaged history keeps the old place.
  // Round 42 A4: add a blank only where none is adjacent already; two closes
  // in a row must leave exactly one blank line between their frame groups.
  const anchor = inventory.problems.length === 0 ? appendixTopAnchor(ledger, appendixLine)
    : ledger.lines[appendixLine] === APPENDIX_AUTO ? appendixLine + 1 : appendixLine;
  return insertBlock(lines, anchor + 1, frames);
}

export function insertCloseFrames(ledger: ReturnType<typeof parseLedger>, lines: string[], finalNewline: boolean, id: string, frames: string[]): string[] | CliResult {
  const view = structuralView(lines, finalNewline);
  const index = discoverArchives(view);
  const problem = hiddenAppendixGuard(ledger, view) ??
    duplicateAppendixRefusal("close", index.appendices.length > 1 ? discoverArchives(ledger).appendices : [], 3) ??
    duplicateAppendixRefusal("close", index.appendices, 3);
  if (problem) return problem;
  const vocabulary = ledgerVocabulary(ledger.lines);
  const appendix = index.appendices[0];
  if (appendix) {
    if (endsInFence(lines.slice(0, appendix.line_end), true)) return err(`issuemd close: ${vocabulary.sections.appendix} ends inside an unclosed fence\n`, 3);
    return insertNoteFrames(lines, view, appendix.line_start, id, frames);
  }
  if (endsInFence(lines, true)) return err("issuemd close: ledger ends inside an unclosed fence\n", 3);
  return [...lines, "", `## ${vocabulary.sections.appendix}`, "", ...frames, "", APPENDIX_AUTO];
}

export function duplicateAppendixRefusal(verb: string, appendices: { line_start: number }[], code = 2, vocabulary?: Vocabulary): CliResult | undefined {
  const problem = duplicateAppendixProblem(appendices, vocabulary);
  return problem === undefined ? undefined : err(`issuemd ${verb}: ${problem}\n`, code);
}

/**
 * Refuse an archive/note write when a `## 附录`-shaped line is hidden by a
 * block that does not close inside its own unit (round 41 E1). The judgement
 * is made on `planned`, the in-memory ledger the write will extend (moving a
 * body out can remove the block that hid the heading); the line number is
 * taken from `source`, the ledger as the user has it, when it shows one too.
 */
export function hiddenAppendixGuard(source: ReturnType<typeof parseLedger>, planned: ReturnType<typeof parseLedger> = source): CliResult | undefined {
  const hidden = hiddenAppendixHeadings(planned);
  if (hidden.length === 0) return;
  const fromSource = hiddenAppendixHeadings(source)[0];
  const [ledger, line] = fromSource != null ? [source, fromSource] : [planned, hidden[0]!];
  const structural = !discoverArchives(ledger).masks.fenced[line - 1];
  if (structural || discoverArchives(ledger).appendices.length === 0) {
    return err(`issuemd close: ${hiddenAppendixReason(ledger, line)}; ${structural ? "close that block before it" : "move it out or remove it"}, then retry\n`, 3);
  }
  return err(`issuemd close: ## ${ledgerVocabulary(ledger.lines).sections.appendix} at L${line} is hidden inside a fence/comment/HTML block outside any issue body; move it out or remove it, then retry\n`, 3);
}

export function criteriaPipeNote(criteria: string, raw: string): string {
  const pipe = criteria.includes("|")
    ? "W205: pipes in --criteria are escaped in the Markdown cell; input \\| denotes a literal pipe\n"
    : "";
  const rewritten = unescapeCell(raw) !== raw
    ? `--criteria was read as table-cell text; stored value is ${JSON.stringify(criteria)} (write \\\\| for a literal backslash before a pipe)\n`
    : "";
  return pipe + rewritten;
}


/** The sequence part of a close-note key (`2` in `14.2`). */
export const noteSequence = (key: string) => Number(key.split(".").at(-1)) || 0;

/**
 * Round 40 §6 (dogfood #264): the key --supersedes names must be a note of
 * this id that no other note supersedes yet; the refusal names the keys
 * that can be superseded.
 */
export function supersedesRefusal(idText: string, key: string, own: CloseNote[]): CliResult | undefined {
  // A moved note that cannot be read back (the note history's key-only stub: no
  // payload) hides its own `supersedes`, so "already superseded" cannot be
  // proved; refuse instead of risking a second correction (round 40 §4 review).
  const unread = own.filter((note) => note.archived && note.lines.length === 0).map((note) => note.key);
  if (unread.length > 0) {
    return err(`issuemd close: --supersedes ${key}: #${idText}'s moved close note${unread.length === 1 ? "" : "s"} ${unread.join(", ")} cannot be read from the archive file ` +
      "(missing, unreadable or the frame is gone; see 'issuemd check' W278), so the existing corrections are unknown; restore the archive file (for example from git) and retry\n", 3);
  }
  const supersededBy = new Map(own.flatMap((note) => note.supersedes == null ? [] : [[note.supersedes, note.key] as const]));
  const available = own.map((note) => note.key).filter((entry) => !supersededBy.has(entry))
    .sort((left, right) => noteSequence(left) - noteSequence(right));
  const keys = available.length > 0 ? `available: ${available.join(", ")}` : `#${idText} has no close note to supersede`;
  const by = supersededBy.get(key);
  if (by != null) return err(`issuemd close: --supersedes ${key}: ${key} is already superseded by ${by}; ${keys}\n`, 2);
  if (!own.some((note) => note.key === key)) return err(`issuemd close: --supersedes ${key} is not a close note of #${idText}; ${keys}\n`, 2);
  return undefined;
}

/** A planned open-row close: the candidate and everything its commit needs; nothing is written. */
type OpenClosePlan = {
  /** The candidate lines (not yet terminated). */
  lines: string[];
  /** The body backup frame for the archive file, when the body holds prose. */
  frame?: FrameInput;
  backup?: {
    payload: string[];
    refusal: (reason: string, code: number) => ArchiveRefusalText;
    prose: { lines: number; bytes: number; labels: string[] };
    what: string;
  };
  options: OpenCloseOptions;
  escapedNote: string;
  keepBody: boolean;
  /** The kept body's payload lines in 附录 (`--keep-body`). */
  keptPayload?: string[];
  /** W201 for this id as the commit's check saw it (set by `options.observeCheck`). */
  overLimit: () => Diagnostic | undefined;
  /** The `--if-plan` token of a note close (`withPlan`); the executor compares it with the given one. */
  plan?: string;
  /**
   * Set when this close destroys something a bare snapshot cannot vouch for:
   * it deletes the body without a backup (`--drop-body`), or it stores
   * criteria bytes the caller supplied on the command line that differ from
   * the cell (`--criteria`/`--criteria-file`/`--no-criteria`). A bare S binds
   * only the ledger's bytes, so it cannot prove those options/inputs were the
   * reviewed ones (#308); the executor refuses it (exit 4).
   */
  requiresFullToken?: string;
};

/** The parsed declaration is checked once for a batch and reused for its steps. */
export function resolveCloseStatus(statuses: StatusDeclaration, requested?: string): string | CliResult {
  const malformed = malformedStatusMessage(statuses);
  if (malformed) return err(`issuemd close: ${malformed}\n`, 3);
  const status = requested ?? statuses.defaults.fixed;
  const kind = statuses.classOf.get(status);
  return kind === "closed" ? status
    : err(`issuemd close: '${status}' is not a closed status${kind === undefined ? statusChoices(statuses, "closed") : ""}\n`, 2);
}

/**
 * Plan closing one open row (round 40 §5): the criteria inference, body
 * backup, W264/W268/W281 refusals, note frame and criteria items record of
 * `close FILE ID`, without writing anything. The single-id close commits the
 * result; a batch plans each id on the previous id's candidate. `loaded` is
 * the document the candidate starts from (`loaded.lines`), `ledger` its parse.
 * `withPlan` computes the --if-plan token for a note (single id only) and
 * compares it with a given token at once, as before round 73. Every read goes through
 * `snap` (round 73), so this plans without IO of its own.
 */
export function planOpenClose(input: {
  file: string;
  v: CloseFlags;
  /** For a batch, already resolved against the original ledger. */
  batchStatus?: string;
  idText: string;
  found: FoundRow;
  ledger: ReturnType<typeof parseLedger>;
  loaded: Loaded;
  baselineWarnings: Diagnostic[];
  nearbyAdvice?: (id: string) => string;
  note: { lines: string[]; digest: string } | undefined;
  cellCriteria: string | undefined;
  closeDate: string;
  supersedes: string | undefined;
  withPlan: boolean;
  /** The write snapshot (round 73): the note history, freed ids, the platform, the identity and the archive name hint are read through it. */
  snap: WriteSnapshot;
  /** The plan no longer matches: nothing left to promote, or (`tokenMismatch`) the given token differs. */
  stalePlan: (tokenMismatch?: true) => CliResult;
}): CliResult | OpenClosePlan {
  const { file, v, idText, found, ledger, loaded, baselineWarnings, note, cellCriteria, closeDate, supersedes, withPlan, snap, stalePlan } = input;
  // `close ID --criteria TEXT` closes with the default closed status like a
  // bare close does (#188 overturned 2026-12-18: the flag says what the
  // criteria are, not whether to close).
  const status = input.batchStatus ?? resolveCloseStatus(ledger.statuses, v.status);
  if (typeof status !== "string") return status;

  // Match the full id: `2` and `2a` are distinct issues with distinct bodies.
  const block = bodyBlocksFor(ledger, idText)[0];
  const bodyText = block ? ledger.lines.slice(block.line - 1, block.end) : [];
  const vocabulary = ledgerVocabulary(ledger.lines);
  const appendixName = vocabulary.sections.appendix;
  let keepBody = !!v["keep-body"] && block != null;
  const h2Sections = ledger.sections.filter((section) => section.level === 2);
  const bodySection = h2Sections.find((section) => section.role === "body");
  const keptBodyRefusal = () => {
    const archiveIndex = discoverArchives(ledger);
    const appendices = archiveIndex.appendices;
    const ambiguity = duplicateAppendixRefusal("close", appendices);
    if (ambiguity) return ambiguity;
    const existing = archiveIndex.archives.find(({ id }) => id === idText)?.section;
    if (existing) {
      return err(
        `issuemd close: ${appendixName} already has an archive for #${idText} (L${existing.line_start}); ` +
          "merge or remove it first, then close --keep-body\n",
        3,
      );
    }
    const hidden = hiddenArchiveNote(archiveIndex, idText, ledger);
    if (hidden) return err(`issuemd close: ${hidden}\n`, 3);
    return undefined;
  };
  if (keepBody) {
    const problem = keptBodyRefusal();
    if (problem) return problem;
  }
  // Criteria are stored once and must not vanish silently (spec §7.2): the
  // body is deleted by close, so whatever it says has to land somewhere.
  // Several canonical blocks are numbered like the read view's `.criteria`, so
  // a --keep-body cell does not read `1. A；2. B；1. C` (round 41 A11).
  const bodyCriteria = criteriaOccurrences(bodyText, block ? block.line - 1 : 0);
  const mixed = cellCriteria == null && !v["no-criteria"] && mixedCriteriaLines(bodyCriteria);
  if (mixed) return err(`issuemd close: #${idText} has mixed acceptance-criteria labels at ${mixed.map((line) => `L${line}`).join(", ")}; choose one canonical block or pass reviewed --criteria TEXT\n`, 2);
  // A detached example stays in the kept body. Only a body-derived cell and
  // its items record take the current projection.
  const promotedCriteria = keepBody && cellCriteria == null && !v["no-criteria"]
    ? currentCriteriaOccurrences(bodyCriteria)
    : bodyCriteria;
  const fromBody = criteriaViewText(promotedCriteria);
  const activeCriteriaLabel = bodyCriteria.find(({ kind, text }) => kind === "canonical" && text.trim() !== "")?.label ?? bodyVocabulary(ledger.statuses).criteria;
  const labelHint = block ? missingCriteriaHint(bodyText, block.line - 1, undefined, undefined, { file, id: idText, label: activeCriteriaLabel }) : undefined;
  const hintText = labelHint ? `L${labelHint.line}: ${labelHint.message}; ` : "";
  const canonical = bodyCriteria.filter((occurrence) => occurrence.kind === "canonical" && occurrence.text.trim() !== "");
  const duplicateCanonical = canonical.length > 1 ? `Duplicate body label: ${canonical[0]!.label};` : undefined;
  const criteriaRisks = baselineWarnings.filter((warning) => warning.id === idText &&
    (warning.code === "W268" || warning.code === "W264" || warning.code === "W281" || warning.code === "W290" ||
      (duplicateCanonical !== undefined && warning.code === "W206" && warning.message.startsWith(duplicateCanonical))));
  // Round 41 H1/I1: the body's last **关闭时判据** (reopen's record of the
  // criteria it was closed with) differs from 验收判据, so a close that takes
  // its criteria from the body would silently put the old ones back (#237).
  // Its own refusal, whatever --keep-body says; --criteria TEXT and
  // --no-criteria are explicit and pass.
  const closingMismatch = block && cellCriteria == null && !v["no-criteria"]
    ? closingCriteriaMismatch(bodyText, block.line - 1)
    : undefined;
  if (closingMismatch) {
    const advice = fromBody
      ? closingCriteriaAdvice(file, idText, activeCriteriaLabel, false, closingMismatch.label)
      : `**${closingMismatch.label}** is historical, not current **${activeCriteriaLabel}**. Add current criteria or use reviewed --criteria TEXT or --no-criteria`;
    return err(`issuemd close: #${idText}: L${closingMismatch.line}: ${advice}; nothing written\n`, 2);
  }
  const bare = block ? bareLabelHint(bodyText, block.line - 1) : undefined;
  const bareText = bare ? `L${bare.line}: make '${bare.label}' bold (**${activeCriteriaLabel}**) so close can promote it; ` : "";
  // A numbered criteria item under another label (W281, #241) is missing from
  // the promoted criteria whether or not the body is kept, so --keep-body
  // does not get past it; refused at the same place as W268.
  const continuation = criteriaRisks.some(({ code }) => code === "W281" || code === "W290");
  if (block && criteriaRisks.length > 0 && (!keepBody || continuation) && cellCriteria == null && !v["no-criteria"]) {
    // With a W281 in the list the sentence below says --keep-body does not
    // help; the embedded W268 and W264 must not recommend it too (round 41
    // A12, final review Minor 3).
    const details = [...new Set(criteriaRisks.map(({ code, line, message }) =>
      `${code} L${line}: ${continuation ? message.replace(/, or use --keep-body$/, "") : message}`))].join("; ");
    const advice = criteriaRisks.some(({ code }) => code === "W264")
      ? (input.nearbyAdvice?.(idText) ?? nearbyCloseAdvice(ledger)(idText)) + " " : "";
    const extracted = criteriaRisks.some(({ code }) => code === "W290")
      ? `the closed cell would use only ${criteriaItemsFromOccurrences(bodyCriteria)?.length ?? 0} extracted item(s); ` : "";
    return err(
      `issuemd close: #${idText} has ambiguous criteria boundaries (${details}); ${advice}${extracted}` +
        (continuation
          ? `fix the body first, or close with reviewed criteria: choose a closed status (for example --status ${ledger.statuses.defaults.fixed}) and pass --criteria TEXT, or use --no-criteria (--keep-body does not help: the cell would still miss the item)\n`
          : `review and merge with chosen criteria: choose a closed status (for example --status ${ledger.statuses.defaults.fixed}) and pass --criteria TEXT, use --no-criteria intentionally, or preserve the body with --keep-body ` +
            "(the default close then backs the body up to the archive file)\n"),
      2,
    );
  }
  let criteria: string;
  if (cellCriteria != null) {
    // Input convention, as for titles: `\|` is how a caller spells a literal
    // pipe (unescapeCell); the cell then stores the escaped form. Newlines
    // were refused above, so no folding happens here (dogfood #174).
    criteria = unescapeCell(cellCriteria);
  } else if (v["no-criteria"]) {
    criteria = "";
  } else if (v["criteria-from-body"]) {
    if (fromBody == null) {
      if (v["if-plan"]) return stalePlan();
      return err(
        `issuemd close: #${idText} has no non-empty **${activeCriteriaLabel}** in its body; ` +
          (bareText || hintText || (fencedCriteriaLabel(bodyText) ? "a label line inside a code fence is an example and does not count; " : "")) +
          `pass a closed status (for example --status ${ledger.statuses.defaults.fixed}) and --criteria TEXT, or --no-criteria (the default close then backs the body up to the archive file)\n`,
        2,
      );
    }
    criteria = fromBody;
  } else if (fromBody != null) {
    criteria = fromBody; // the default: promote what the body already says
  } else if (keepBody) {
    criteria = ""; // nothing is lost: the whole body moves to 附录
  } else if (v["keep-body"]) {
    return err(
      `issuemd close: #${idText} has no body to keep and no criteria to record; ` +
        `pass a closed status (for example --status ${ledger.statuses.defaults.fixed}) and --criteria TEXT, or --no-criteria to close it without criteria on purpose\n`,
      2,
    );
  } else {
    if (v["if-plan"]) return stalePlan();
    return err(
      `issuemd close: #${idText} has no criteria to record (no --criteria and no non-empty **${activeCriteriaLabel}** in the body)` +
        (bareText || labelHint ? `; ${(bareText || `L${labelHint!.line}: ${labelHint!.message}`).replace(/;\s*$/, "")}` : "") + "\n" +
        // Round 10 §4: the usual exit first, as a command; the rest on one line.
        `  record a conclusion: issuemd close ${LEDGER} ${idText} --status ${hintWord(ledger.statuses.defaults.fixed)} --criteria 'TEXT' --dry-run\n` +
        `  or close without one: --no-criteria (the body is backed up to ${snap.archiveNameHint()} and reopen restores it; ` +
        `--drop-body deletes it, --keep-body keeps it in ${appendixName})\n`,
      2,
    );
  }

  // `new`/`rename` tell the caller a pipe was escaped in the cell (W205);
  // `close --criteria` used to rewrite the input just as silently (dogfood
  // #111). Report it on the same terms.
  const escapedNote = cellCriteria == null ? "" : criteriaPipeNote(criteria, cellCriteria);
  // A table cell cannot store a backslash directly before `|`: the reader
  // takes it as a pipe escape (`echo a \| b` reads back as `echo a | b`), so
  // promoting the text would change it silently. Refuse and name the ways
  // out (round 14 black-box finding).
  if (unescapeCell(escapeCell(criteria)) !== criteria) {
    return err(
      `issuemd close: the criteria contain '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it; ` +
        "choose a closed status and pass --criteria with the text as it should read in the table, or close with --no-criteria: the body, criteria included, " +
        `is then backed up verbatim to ${snap.archiveNameHint()} (add --keep-body to keep it inline in ${appendixName} instead)\n`,
      2,
    );
  }

  const bodyItems = block && fromBody != null && criteria === fromBody
    ? criteriaItemsFromOccurrences(promotedCriteria) : undefined;
  // The flattened cell is a display, not proof that the input Markdown
  // survives. Compare against the very renderer reopen would use, only for
  // the otherwise skippable path; a body with prose already needs storage.
  let backup: OpenClosePlan["backup"];
  let automaticInline = false;
  if (block && !keepBody && !v["drop-body"]) {
    const promotes = fromBody != null && criteria === fromBody;
    const payload = bodyText.slice(1);
    const prose = proseOf(payload, promotes);
    const words = bodyVocabulary(ledger.statuses);
    const label = closedCellIsCriteria(ledger.statuses, status) ? words.criteria : words.closingReason;
    // Round 10 §2.1 (review I6): the generated empty skeleton carries no
    // information, whatever the cell says; reopen rebuilds it with the cell.
    const generatedSkeleton = prose.lines === 0 && !legacyCloseForTest() && Object.values(VOCABULARIES).some((spelling) =>
      sameReopenPayload(bodyText, reopenSkeletonBody(idText, found.row.summary, spelling, label, "", []), spelling));
    if (!generatedSkeleton && (prose.lines > 0 || !sameReopenPayload(bodyText, reopenSkeletonBody(idText, found.row.summary, words, label, criteria.trim(), bodyItems ?? []), words))) {
      if (!snap.archive().writesSupported()) {
        const problem = keptBodyRefusal();
        if (problem) return problem;
        keepBody = automaticInline = true;
      } else {
        const exact = prose.lines === 0;
        const unrepresented = exact ? { ...prose, lines: payload.length, bytes: Buffer.byteLength(payload.join("\n")), labels: [activeCriteriaLabel] } : prose;
        const what = exact ? "(the closed row cannot reproduce the original Markdown)"
          : promotes ? "besides the criteria it promotes"
          : v["no-criteria"] ? "(the whole body: the criteria cell is left empty)" : "(the whole body: the criteria come from the command line, not the body)";
        const refusal = (reason: string, code: number): ArchiveRefusalText => code === 4 ? {
          // A race must never turn into a suggestion to delete without a backup.
          stderr: `issuemd close: #${idText}: the archive file changed while closing; nothing was deleted — retry the same command (${reason})\n`,
          meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [] },
        } : {
          stderr: `issuemd close: #${idText} body has ${unrepresented.lines} line(s), ${unrepresented.bytes} bytes ${what} (labels: ${unrepresented.labels.slice(0, 6).join(", ")}${unrepresented.labels.length > 6 ? `, … ${unrepresented.labels.length - 6} more` : ""}); it cannot be backed up: ${reason}.\n` +
            `Choose: --keep-body (archive the body in ${appendixName}; reopen restores it) or --drop-body (delete it; git history keeps it)\n`,
          meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [], prose: unrepresented },
        };
        backup = { payload, refusal, prose: unrepresented, what };
      }
    }
  }
  const preserveTrailingBlanks = keepBody && bodySection != null && h2Sections.at(-1) === bodySection &&
    block?.end === bodySection.line_end;

  // Highest line number first so earlier coordinates stay valid.
  let lines = loaded.lines;

  // The archived heading is deliberately not an `Issue N:` heading: 附录
  // must not contain issue headings (E123), so the id moves into the text.
  let archive: string[] | undefined;
  let archivedPayloadLines: string[] | undefined;
  /** 1-indexed line of the archive heading in the candidate, once inserted. */
  let archiveLine: number | undefined;
  if (block) {
    if (keepBody) {
      // Preserve the source block's lines exactly after its heading. The first
      // blank separates heading from body; any additional edge blanks belong to
      // the user's text and must survive close/reopen.
      const kept = bodyText.slice(1);
      if (endsInFence(kept, true)) {
        return err(
          `issuemd close: the body of #${idText} ends inside an unclosed code fence; close the fence before archiving it\n`,
          3,
        );
      }
      archivedPayloadLines = kept;
      archive = serializeKeptBodyV3(idText, found.row.summary, kept, vocabulary);
    }
    lines = removeLines(lines, block.line, block.end - block.line + 1);
  }
  if (archive) {
    // Locate 附录 *after* the body removal: it may sit before 正文, in which
    // case inserting first would shift the block we then delete.
    const afterRemoval = structuralView(lines, loaded.doc.finalNewline);
    const archiveIndex = discoverArchives(afterRemoval);
    const hiddenAppendix = hiddenAppendixGuard(ledger, afterRemoval);
    if (hiddenAppendix) return hiddenAppendix;
    if (archiveIndex.appendices.length > 1) {
      return err(`issuemd close: duplicate ## ${appendixName} headings (W266); resolve them before archiving\n`, 3);
    }
    const target = archiveIndex.appendices[0];
    // Place the archive before the appendix's existing trailing blank lines so
    // `reopen` can later restore those bytes instead of `terminate` discarding
    // them when the archive is removed.
    const scopeStart = target?.line_start ?? 0;
    let last = target?.line_end ?? lines.length;
    while (last > scopeStart && lines[last - 1] === "") last--;
    const insertAt = last + 1;
    // An archive inserted after an unclosed fence is code to every reader:
    // check and reopen would never see it (the body is gone for good). Ask
    // whether the first inserted line would be fenced under either fence
    // reading (S75 bug 5): an outdented ``` can reopen a list fence, while a
    // list fence the heading itself closes swallows nothing.
    if (fencedAfter(lines.slice(0, insertAt - 1), target ? archive[0]! : `## ${appendixName}`)) {
      return err(
        `issuemd close: ${appendixName} ends inside an unclosed code fence; close the fence first, ` +
          "or the kept body would be swallowed by it\n",
        3,
      );
    }
    if (target) {
      lines = insertLines(lines, insertAt, ["", ...archive]);
      archiveLine = insertAt + 1;
    } else {
      lines = insertLines(lines, insertAt, ["", `## ${appendixName}`, APPENDIX_AUTO, "", ...archive]);
      archiveLine = insertAt + 4;
    }
  }
  // The row is located again after the archive insertion: 附录 may sit above
  // 索引, in which case the insertion shifts the row. Using the stale line
  // number would delete the wrong line (and the gate would refuse with a
  // confusing E102/E104 pointing at the user's ledger).
  const afterArchive = structuralView(lines, loaded.doc.finalNewline);
  const rowNow = findRow(afterArchive, idText);
  if (!rowNow) return err(`issuemd close: #${idText} disappeared from the index during the edit\n`, 2);
  lines = removeLines(lines, rowNow.row.line, 1);
  const closedAt = tableRange(structuralView(lines, loaded.doc.finalNewline), "closed");
  if (!closedAt) return err(`issuemd close: the ${vocabulary.sections.closed} table is missing\n`, 3);
  lines = insertLines(lines, closedAt.end + 1, [
    formatRow([idText, status, found.row.priority, found.row.summary, criteria]),
  ]);

  let noteKey: string | undefined;
  let noteFrame: string[] | undefined;
  // Only its bytes are needed here; the single finalize below owns the parse.
  let noteCandidate: { content: string } | undefined;
  let itemsFrame: string[] | undefined;
  let plan: string | undefined;
  // A proven record preserves item boundaries independently of the backup.
  const inferred = bodyItems === undefined && cellCriteria != null && status !== ledger.statuses.defaults.merged
    ? criteriaItemsFromCell(criteria).items : [];
  // Preserve authority separately from itemization. A nonempty legacy
  // fallback by itself may be closure prose, not permission to replace a
  // restored body criterion.
  const explicitOverride = cellCriteria != null && criteria !== "" && fromBody != null && fromBody !== criteria &&
    status === ledger.statuses.defaults.fixed && !v["drop-body"];
  const criteriaItems = bodyItems ?? (inferred.length > 1 ? inferred : explicitOverride ? [criteria.trim()] : undefined);
  // Closed reads give an exact match from the kept body priority over the
  // new record. A fence containing the label itself can change the legacy
  // items without changing the flat cell, so that match would undo the cut.
  if (promotedCriteria !== bodyCriteria &&
      criteriaTextFromOccurrences(bodyCriteria) === criteria &&
      JSON.stringify(criteriaItemsFromOccurrences(bodyCriteria)) !== JSON.stringify(bodyItems)) {
    return err(
      `issuemd close: #${idText}: W268 the kept body and closed cell would disagree on the criteria items; ` +
      "move the fence under its own label, or choose a closed status and pass reviewed criteria with --criteria\n",
      2,
    );
  }
  // Body criteria promoted as a `；`-joined cell lose their item boundaries in
  // a way no reader can prove (dogfood #169). Record the exact items beside
  // the row, keyed by a fingerprint of the cell, so reopen/read can restore
  // them and a later criteria correction invalidates the record. A single
  // item is recorded too: `1. 甲；2. 乙` reads as two items to the fallback,
  // and the body is gone by then (independent review of #169). Round 10 §2.2
  // (review B2): a single plain item the cell already reads back exactly, with
  // no authority to carry, needs no record — one rule, the reader's own.
  const recordCell = bodyItems ? criteria : criteria.trim();
  const fromCell = criteriaItems?.length === 1 && !explicitOverride && !legacyCloseForTest() ? criteriaItemsFromCell(recordCell) : undefined;
  const cellStandsAlone = fromCell !== undefined && !fromCell.joined && fromCell.items.length === 1 && fromCell.items[0] === criteriaItems![0];
  if (criteriaItems && criteriaItems.length > 0 && !cellStandsAlone) {
    const records = inventoryCriteriaItemsRecords(ledger);
    if (records.problems.some((problem) => !problem.id || problem.id === idText)) {
      return err("issuemd close: criteria items history is ambiguous for this ID; repair it first\n", 3);
    }
    const existing = records.records.find((record) => record.id === idText);
    if (existing) {
      return err(`issuemd close: ${appendixName} already has a criteria items record for #${idText} (L${existing.start}); remove it before closing again\n`, 3);
    }
    // The record format has hard limits; exceeding them must be a named
    // refusal, not an exception that kills the CLI (second independent review
    // of #169).
    const problem = criteriaItemsRecordProblem(criteriaItems);
    if (problem) return err(`issuemd close: #${idText} cannot record its ${criteriaItems.length} criteria items: ${problem}; nothing written\n`, 3);
    itemsFrame = serializeCriteriaItemsRecord(idText, closeDate, recordCell, criteriaItems, explicitOverride, vocabulary);
  }
  if (note || itemsFrame) {
    const sourceNotes = inventoryCloseNotes(ledger);
    if (sourceNotes.problems.some((problem) => !problem.id || problem.id === idText)) return err("issuemd close: W273 close note history is ambiguous for this ID; repair it first\n", 3);
    const ownNotes = snap.archive().noteHistory(ledger, sourceNotes, idText);
    if (note && supersedes != null) {
      const refused = supersedesRefusal(idText, supersedes, ownNotes);
      if (refused) return refused;
    }
    // A key recorded as lost (round 41 E3) stays taken.
    const used = new Set([...ownNotes.map((entry) => entry.key), ...sourceNotes.lost.filter((record) => record.id === idText).map((record) => record.key)]);
    // max + 1, not the first gap: file order must equal key order (D3).
    let sequence = 1 + Math.max(0, ...[...used].map(noteSequence));
    while (used.has(`${idText}.${sequence}`)) sequence++;
    const date = closeDate;
    noteKey = note ? `${idText}.${sequence}` : undefined;
    noteFrame = note ? serializeCloseNote(idText, date, sequence, note.lines, supersedes, vocabulary) : undefined;
    const withFrames = insertCloseFrames(ledger, lines, loaded.doc.finalNewline, idText, [...(itemsFrame ?? []), ...(noteFrame ?? [])]);
    if ("code" in withFrames) return withFrames;
    lines = withFrames;
    // This proof only needs the archive inventory: a structural scan of the
    // same bytes answers it without the full parse (round 63). The final
    // candidate is finalized once, below, and the gate reuses that parse.
    const noteLines = terminate(lines, loaded.doc, loaded.lines, preserveTrailingBlanks);
    const candidateText = joinDocument(noteLines, loaded.doc);
    const candidateView = structuralView(noteLines, loaded.doc.finalNewline);
    if (archivePayloadSnapshot(ledger, keepBody ? idText : undefined) !== archivePayloadSnapshot(candidateView, keepBody ? idText : undefined) ||
        archiveFramingSnapshot(ledger, keepBody ? idText : undefined) !== archiveFramingSnapshot(candidateView, keepBody ? idText : undefined)) {
      return err("issuemd close: existing archive payload or framing would change\n", 3);
    }
    noteCandidate = { content: candidateText };
    if (note && withPlan) {
      plan = planTokenFor({ snapshot: loaded.snapshot, ledger: snap.identityKey(), id: idText, status, criteria, keepBody, options: { status: v.status ?? null, criteria: cellCriteria ?? null, criteriaFile: v["criteria-file"] ?? null, keepBody: !!v["keep-body"], dropBody: !!v["drop-body"], criteriaFromBody: !!v["criteria-from-body"], noCriteria: !!v["no-criteria"], noteSource: v.note != null ? "note" : "note-file" }, digest: note.digest, date, key: noteKey, ...(supersedes != null ? { supersedes } : {}), candidate: candidateText }, date, v["if-plan"] == null ? undefined : parsePlanToken(v["if-plan"]));
      // Compared here, before the refusals below (pointer update, v3 proof),
      // so a stale token always reads as one (round 73 Task 10b fix).
      if (v["if-plan"] != null && v["if-plan"] !== plan) return stalePlan(true);
    }
  }

  // The pointer block opens 附录, so it goes in after any note or criteria
  // frame inserted at the top. Every close path drops a stale pointer for
  // this id first (spec §17 N1): one left behind by an older client would
  // make a later reopen restore an old frame after --drop-body.
  let frame: FrameInput | undefined;
  try {
    if (backup) {
      // The pointer goes into 附录: the same guards as any frame written there
      // (before round 10 a one-item criteria record always ran them first).
      const view = structuralView(lines, loaded.doc.finalNewline);
      const guarded = hiddenAppendixGuard(ledger, view) ?? duplicateAppendixRefusal("close", discoverArchives(view).appendices, 3, vocabulary);
      if (guarded) return guarded;
      frame = { kind: "body", key: idText, date: closeDate, payload: backup.payload };
      lines = setArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, payloadSha(backup.payload).slice(0, 16));
    } else {
      lines = removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText);
    }
  } catch (error) {
    return err(`issuemd close: cannot update the archive pointer in ${appendixName}: ${(error as Error).message}\n`, 3);
  }

  // Reuse the plan's parse at the gate when the bytes match. An unadorned
  // close needs no parse before the gate; keep that path lazy.
  const final = backup || archive || noteCandidate
    ? finalizeCandidate(loaded, lines, preserveTrailingBlanks)
    : undefined;

  if (archive && archivedPayloadLines) {
    // The v3 proof has always judged the post-pointer, *unterminated* text.
    // Keep that preimage exactly; reuse the attempt's parse only when the
    // terminated bytes are identical, otherwise parse the preimage as before.
    const preimage = joinDocument(lines, loaded.doc);
    const candidate = final?.content === preimage ? final.parsed : parseLedger(preimage);
    const invalid = validateSerializedArchive(candidate, idText, archivedPayloadLines);
    if (invalid) return err(`issuemd close: refusing to write v3 archive for #${idText}: ${invalid}\n`, 3);
  }

  // A closing reason does not override the body's criteria (round 11 §6, D2): they go to the archive with the body.
  const overrideNote = cellCriteria != null && fromBody != null && criteria !== fromBody && closedCellIsCriteria(ledger.statuses, status)
    ? `#${idText} closing criteria override: ${shortenNote(fromBody)} → ${shortenNote(criteria)}\n`
    : undefined;
  // Close deletes the body by design (ADR-0003), but a silent deletion is how
  // a reopen -> body --append -> close round loses the appended evidence
  // (dogfood #183). Say what leaves the body and name the flag that keeps it.
  const removedPayload = bodyText.slice(1);
  const removedLines = removedPayload.length;
  // Locate the archive in the final candidate: a note or criteria record
  // inserted at the top of 附录 after the archive moved it down (dogfood #194).
  if (archive) {
    const index = lines.findIndex((_, at) => archive!.every((text, offset) => lines[at + offset] === text));
    if (index >= 0) archiveLine = index + 1;
  }
  const removedBytes = Buffer.byteLength(removedPayload.join("\n"), "utf8");
  const archiveName = backup ? archiveNameOf(loaded.path) ?? "the archive file" : undefined;
  const bodyNotice = block == null ? "" : keepBody
    ? `kept ${removedLines} body line(s), ${removedBytes} bytes in ${appendixName}${archiveLine ? ` at L${archiveLine}` : ""}${automaticInline ? " (this platform cannot write the companion archive)" : ""}\n`
    : backup
    ? v["dry-run"]
      ? `#${idText} body would be backed up to ${archiveName} (${removedLines} lines, ${removedBytes} bytes, sha256 ${payloadSha(removedPayload).slice(0, 8)}); reopen would restore it\n`
      : `#${idText} body backed up to ${archiveName} (${removedLines} lines, ${removedBytes} bytes, sha256 ${payloadSha(removedPayload).slice(0, 8)}); reopen restores it\n`
    : `removed ${removedLines} body line(s), ${removedBytes} bytes from #${idText} (${v["no-criteria"] ? "closed with an empty criteria cell" : "criteria promoted into the table"})` +
      (v["drop-body"] ? "\n" : `; use --keep-body to keep the body in ${appendixName}\n`);
  // Prose references (#N) in the body kept those ids reserved for `new`;
  // with the body moved out they are free again. Closing deletes the body
  // anyway, so this is a note, not a refusal (spec §6). Only a body backup
  // frees ids: a kept body stays in this ledger and keeps them reserved.
  const freed = backup && final ? freedIdsNote(ledger, final.parsed, () => snap.archive().moveReservations().facts) : "";
  const reservationNote = freed ? `note: no longer reserved after the body moved out: ${freed}\n` : "";
  let overLimit: Diagnostic | undefined;
  const options: OpenCloseOptions = {
    report: (overrideNote ?? "") + bodyNotice + (noteKey ? `note: ${noteKey}\nnote-sha256: ${note!.digest}\n${v["dry-run"] && plan ? `plan: ${plan}\n` : ""}` : ""),
    // A criteria items record (or no note) uses the generic close-note
    // preservation check; only an actual note needs the appended-frame proof.
    ...(noteKey && noteFrame ? { appendedNote: { key: noteKey, lines: noteFrame } } : {}),
    ...(itemsFrame ? { appendedItems: { id: idText, lines: itemsFrame } } : {}),
    ...(frame || itemsFrame || noteFrame ? { datedClose: { date: closeDate, ...(v["if-plan"] ? { planApply: true as const } : {}) } } : {}),
    ...(inferred.length > 1 ? { validateCandidate: (candidate: ReturnType<typeof parseLedger>) =>
      criteriaRecordLanded(candidate, idText, criteria.trim(), inferred) ? undefined
        : err(`issuemd close: #${idText}'s explicit criteria record did not land; nothing written\n`, 3) } : {}),
    candidateParse: final,
    observeCheck(report) { overLimit = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
    // Closing also repairs the issue's own misplaced row (E112 with an id: a
    // closed status in the index, first-run spec 2 §4).
    allowLost: (diagnostic) => (diagnostic.code === "E102" || diagnostic.code === "E112") && diagnostic.id === idText,
    preserveTrailingBlanks,
    receipt: `#${idText} closed as ${status}`,
    previewReceipt: `#${idText} close as ${status}`,
    ...(plan ? { apply: { kind: "if-plan", token: plan } as const } : {}),
    // A backed-up or kept body carries its pointers along (the gate finds
    // them in the frame or the kept payload); --drop-body is the user's
    // explicit delete, so it passes with the orphaned frames named.
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  // The single-id write appends the freed-ids note after the report; the
  // batch keeps it per id, in the same place.
  if (backup && frame) options.report = (options.report ?? "") + reservationNote;
  // #308: a bare snapshot binds only ledger bytes, not explicit changes
  // or a reviewed choice of backup storage. Direct ungated close is unchanged.
  const deletesBody = block != null && !keepBody && !!v["drop-body"];
  const overridesCriteria = cellCriteria != null || (!!v["no-criteria"] && fromBody != null);
  const choosesBackup = automaticInline || backup !== undefined;
  const requiresFullToken = deletesBody || overridesCriteria || choosesBackup
    ? `issuemd close: #${idText}: this close ${deletesBody ? "deletes the body without a backup" : overridesCriteria ? "replaces the recorded criteria cell" : "selects how the original body is backed up"}; ` +
      "apply the S-I token the preview printed (a bare snapshot compares only the ledger's bytes), or re-run --dry-run and review\n"
    : undefined;
  return {
    lines, frame, backup, options, escapedNote, keepBody, keptPayload: archivedPayloadLines, overLimit: () => overLimit,
    ...(plan ? { plan } : {}), ...(requiresFullToken ? { requiresFullToken } : {}),
  };
}

type BatchStep = { idText: string; plan: Pick<OpenClosePlan, "backup" | "frame" | "keptPayload" | "keepBody" | "requiresFullToken"> & { options: Pick<OpenCloseOptions, "appendedNote" | "appendedItems" | "report"> } };

/** Plan each close on the previous step's validated bytes. Keep only its effects. */
export function planCloseBatchSteps(input: {
  opened: EditSource;
  ids: string[];
  file: string;
  v: CloseFlags;
  noteFor: (id: string) => { lines: string[]; digest: string } | undefined;
  closeDate: string;
  batchStatus: string;
  services: Pick<Parameters<typeof planOpenClose>[0], "snap" | "stalePlan">;
  find: (ledger: Ledger, id: string) => FoundRow | CliResult;
  gate: (source: EditSource, lines: string[], options: OpenCloseOptions) => (ParsedText & {
    newLines: string[]; errors: Diagnostic[]; warnings: Diagnostic[];
  }) | CliResult;
}) {
  const { opened, ids, file, v, noteFor, closeDate, services, find, gate } = input;
  const { loaded, warnings: baselineWarnings } = opened;
  const nearbyAdvice = nearbyCloseAdvice(opened.ledger);
  const steps: BatchStep[] = [];
  const refused: { idText: string; result: CliResult }[] = [];
  // Each step starts from the previous step's gated candidate, as the next
  // single-id close would start from the file the previous one wrote.
  let current = opened;
  /** The last step's gated bytes and parse: the final commit's candidate. */
  let finalParse: ParsedText | undefined;
  for (const idText of ids) {
    const refuse = (result: CliResult) => { refused.push({ idText, result }); };
    const found = find(current.ledger, idText);
    if ("code" in found) { refuse(found); continue; }
    if (found.table === "closed") {
      refuse(err(`issuemd close: #${idText} is already closed; several ids close open issues only (a note on a closed issue: 'issuemd close ${LEDGER} ${idText} --note …')\n`, 2));
      continue;
    }
    const plan = planOpenClose({ ...services, batchStatus: input.batchStatus,
      file, v, idText, found, ledger: current.ledger, loaded: current.loaded, baselineWarnings, nearbyAdvice,
      note: noteFor(idText), cellCriteria: undefined, closeDate, supersedes: undefined, withPlan: false,
    });
    if ("code" in plan) { refuse(plan); continue; }
    // §12 R5: this id's frames are proved on its own step by the same gate a
    // single-id close passes (padding, history, markers, new errors).
    const gated = gate(current, plan.lines, {
      ...plan.options,
      archivedMarkers: { ...plan.options.archivedMarkers, intoFrames: [...(plan.options.archivedMarkers?.intoFrames ?? []), ...(plan.frame ? [plan.frame.payload] : [])] },
    });
    if ("code" in gated) { refuse(gated); continue; }
    // Keep the accumulated effects, not every intermediate ledger and parse.
    const { backup, frame, keptPayload, keepBody, requiresFullToken, options: { appendedNote, appendedItems, report } } = plan;
    steps.push({ idText, plan: { backup, frame, keptPayload, keepBody, ...(requiresFullToken ? { requiresFullToken } : {}), options: { appendedNote, appendedItems, report } } });
    const text = gated.newLines.join("\n") + (loaded.doc.finalNewline && gated.newLines.length > 0 ? "\n" : "");
    const next = bindWriteSource({ ...loaded, lines: gated.newLines, doc: { ...loaded.doc, text } }, gated);
    current = { loaded: next, ledger: gated.parsed, errors: gated.errors, warnings: gated.warnings };
    finalParse = gated;
  }
  return { steps, refused, current, finalParse };
}

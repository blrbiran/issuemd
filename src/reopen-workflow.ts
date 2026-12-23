import { bodyVocabulary, criteriaVocabulary, isCanonicalCriteriaLabel, isCriteriaAtCloseLabel, labelLine, ledgerVocabulary, mixedCriteriaLines, spellingsOf, type Vocabulary } from "./vocabulary.js";
import { closedCellIsCriteria } from "./statuses.js";
import { findFrame, type ArchiveRead, type Frame } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { dependencyProblem, frameDependencies, resolveDependencies, type FrameDependencies } from "./frame-dependencies.js";
import { bodyBlocksFor } from "./document-index.js";
import { hasLostBody } from "./archive-lost.js";
import { appendixBlankLines, removeAppendixBlock } from "./blank-lines.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { closedCriteriaItems, closedCriteriaSource } from "./criteria-source.js";
import { terminate, type EditPlan, type EditSource, type Loaded } from "./edit-plan.js";
import { hashSpans } from "./hash-scan.js";
import { compareIds } from "./issue-id.js";
import { sectionName, APPENDIX_AUTO, archivedPointers, archivePayloadSnapshot, bodyBlocks, archiveInventory, hiddenArchiveNote, locateArchivePayload, structuralView, type parseLedger, writableAppendix, hiddenAppendixHeadings } from "./ledger.js";
import {
  bodyInsertAt, bodyVisibility, criteriaItemsFromOccurrences, criteriaOccurrences,
  criteriaTextFromOccurrences, currentCriteriaOccurrences, extractCriteria, fencedLines,
  formatRow, insertBlock, insertLines,
  isCriteriaLabel, labelBlocksIn, labelName, parseLabelLine, reclaimEmptyAutoAppendix,
  removeArchivedPointer, removeLines, tableRange,
} from "./ledger-edit.js";
import { spliceLines } from "./splice-lines.js";
import { criteriaViewText, spanText, type FoundRow } from "./ledger-read.js";
import { commentOpenAtLineStart, inlineCodeRanges, openerSkip, scanComments } from "./scan.js";
import { reopenSkeletonBody } from "./reopen-skeleton.js";

type ReopenCandidateInput = {
  source: EditSource;
  found: FoundRow;
  idText: string;
  reopenStatus: string;
  skeleton: boolean;
  readCriteriaArchive: () => ArchiveRead | undefined;
  /** The body frame a pointer names, read from the ledger's archive (the planner's snapshot). */
  readBodyFrame: (sha16: string) => { name: string; frame: Frame } | { name?: string; problem: string; foreign?: true };
};

type ReopenRefusal = { code: 2 | 3; message: string };
type ReopenPlan = {
  edit: Extract<EditPlan, { candidate: string[] }>;
  preserveTrailingBlanks: boolean;
  criteriaPromoted?: { from: string[]; to: string[] };
  restored: boolean;
  skeletonReason?: string;
  bodyLines: string[];
};

const refuse = (message: string, code: ReopenRefusal["code"]): ReopenRefusal => ({ message, code });

/**
 * Wrap commit-hash-shaped tokens in inline code. Candidates come from
 * `hashSpans`, W202's own rule (a digit is required, UUIDs are skipped), so
 * evidence wraps exactly what the checker would flag (round 39 #27).
 */
function inlineCodeCommitHashes(text: string): string {
  const ranges = inlineCodeRanges(text);
  let result = text;
  for (const { hash, start: index } of hashSpans(text).reverse()) {
    if (ranges.some(([start, end]) => index > start && index < end)) continue;
    let start = index;
    while (start > 0 && text[start - 1] === "`") start--;
    let end = index + hash.length;
    while (end < text.length && text[end] === "`") end++;
    const content = text.slice(start, end);
    const ticksInside = [...content.matchAll(/`+/g)].reduce((max, run) => Math.max(max, run[0].length), 0);
    const delimiter = "`".repeat(ticksInside + 1);
    const replacement = `${delimiter} ${content} ${delimiter}`;
    result = result.slice(0, start) + replacement + result.slice(end);
  }
  return result;
}

/**
 * The body lines reopen puts under `### Issue N:` from an archived payload.
 * A table-only close cell stays separate from the payload: criteria that
 * differ from the body's are appended as `**关闭时判据**` (history; W285
 * guards a close from the body), a closing reason as `**关闭理由**`
 * (round 11 §6, D2: never as criteria, so no false W285). A cell equal to the
 * body's criteria came from the body and adds nothing. The line is derived
 * at reopen time, never part of an archived payload; so when the payload
 * already ends with such a one-line block (an earlier reopen wrote it), it is
 * updated in place instead of adding a second (round 41 I3).
 */
function restoreArchivedBody(criteria: string, payload: string[], criterionEvidence: string, vocabulary: Vocabulary, cell: "criteria" | "reason", fillEmpty: boolean): string[] {
  const restored = [...payload];
  const archivedCriteria = extractCriteria(restored);
  if (criteria === "" || archivedCriteria === criteria) return restored;
  // Round 10 §2.4: a fixed close's criteria fill an empty criteria block in
  // place (promotion below), so there is no history to keep.
  if (fillEmpty && cell === "criteria" && (archivedCriteria === undefined || archivedCriteria.trim() === "")) return restored;
  const label = cell === "criteria" ? vocabulary.criteriaAtClose : vocabulary.closingReason;
  const isLabel = (name: string) => cell === "criteria" ? isCriteriaAtCloseLabel(name) : isClosingReasonLabel(name);
  const line = labelLine(vocabulary, label, criterionEvidence);
  const blocks = labelBlocksIn(restored);
  const last = blocks.filter(({ label: name }) => isLabel(name)).at(-1);
  // A closing reason is also a label people write: only the body's last
  // label block, on one line, is the one an earlier reopen wrote (review M3).
  const owned = last && (cell === "criteria" || last === blocks.at(-1));
  if (last && owned) {
    if ([last.inline, ...last.lines.slice(1)].join("\n").trimEnd() === criterionEvidence) return restored;
    // Only the one-line form is rewritten; a hand-written block with more
    // lines stays, and the new line goes after it (the last one counts).
    if (last.lines.slice(1).every((text) => text.trim() === "")) {
      const at = last.line - 1;
      const raw = restored[at]!;
      // Only replace an unadorned source line. A visible label parsed by
      // stripping an inline comment is not permission to delete that comment.
      const parsed = !raw.includes("<!--") ? parseLabelLine(raw, true) : undefined;
      if (parsed && labelName(parsed.label) === last.label && parsed.rest !== "") {
        const indent = /^ */.exec(raw)![0];
        restored[at] = indent + line;
        return restored;
      }
    }
  }
  return appendLabelLines(restored, [line]);
}

/**
 * Insert before the payload's trailing blank lines, so the line keeps one
 * blank before it and the next heading keeps its separator (a push after the
 * trailing blank left a double blank above and none below).
 */

function appendLabelLines(restored: string[], added: readonly string[]): string[] {
  let end = restored.length;
  while (end > 0 && restored[end - 1]!.trim() === "") end--;
  restored.splice(end, 0, "", ...added);
  return restored;
}

/**
 * The label reopen gives a restored body's old criteria once the table's
 * criteria replace them (round 39 §12-2, #237). It must not read as a
 * criteria label or alias, a review/round head, or a sentence label: it holds
 * history, so `close --criteria-from-body` and `criteriaItems` skip it.
 */
const CLOSING_REASON = spellingsOf((v) => v.closingReason);
const isClosingReasonLabel = (name: string) => CLOSING_REASON.has(name);
import { LEDGER } from "./cli-text.js";

const LEADING_BOLD_LABEL = /^( {0,3})\*\*([^*]+?)([:：]?)\*\*/;
/** Trailing `（…）` / `(…)` qualifiers of a label name, kept when it is renamed. */
const LABEL_QUALIFIERS = /(?:[ \t]*[（(][^（）()]*[）)])+$/u;

/**
 * Rewrite the bold label span of one body line. The parser reads labels from
 * the rendered text (HTML comments removed), so the span is found there and
 * then located in the raw line outside any comment: `<!-- n -->**验收判据**`
 * renames the label, not the comment. `openAtStart`: a comment from an
 * earlier line runs into this one (the body view's own state, round 19).
 * Undefined when it cannot be located.
 */
function rewriteLabelSpan(
  raw: string,
  visible: string,
  openAtStart: boolean,
  rewrite: (name: string, colon: string) => string,
): string | undefined {
  const match = LEADING_BOLD_LABEL.exec(visible);
  if (!match) return undefined;
  const span = match[0].slice(match[1]!.length);
  const comments: [number, number][] = [];
  scanComments(raw, openAtStart, openerSkip(raw), (start, end) => comments.push([start, end]));
  for (let at = raw.indexOf(span); at >= 0; at = raw.indexOf(span, at + 1)) {
    if (!comments.some(([start, end]) => start < at + span.length && at < end)) {
      return raw.slice(0, at) + rewrite(match[2]!, match[3]!) + raw.slice(at + span.length);
    }
  }
  return undefined;
}

/**
 * Round 39 §4.2/§12-2 (#237): a restored body whose criteria differ from the
 * closed row's items gets a canonical `**验收判据**` with those items, and
 * every criteria block it had (canonical and alias) becomes one history block
 * at the first one's place: the first label is renamed (its qualifier kept),
 * later labels lose their bold (they are content of the history block now),
 * and every content line stays byte for byte. Undefined when the body has no
 * criteria block, or when the result does not read back as exactly one
 * criteria block holding `items` (the caller then keeps round 38's restore).
 */
function promoteTableCriteria(restored: string[], items: string[], words: Vocabulary): string[] | undefined {
  const fenced = fencedLines(restored, true);
  const visibility = bodyVisibility(restored, fenced);
  const blocks = labelBlocksIn(restored, 1, restored.length, fenced, visibility).filter(({ label }) => isCriteriaLabel(label));
  const openAtStart = commentOpenAtLineStart(restored, fenced);
  const first = blocks[0];
  if (items.length === 0) return undefined;
  const lines = [...restored];
  const name = blocks.find(({ label }) => isCanonicalCriteriaLabel(label))?.label ?? words.criteria;
  const spelling = criteriaVocabulary(name) ?? words;
  // Items go in verbatim (no hash wrapping): §4.2 requires criteriaItems to
  // read the same before and after reopen, or the next close drifts the cell.
  const canonical = items.length > 1
    ? [labelLine(spelling, name), ...items.map((item, index) => `${index + 1}. ${item}`)]
    : [labelLine(spelling, name, items[0]!)];
  // Round 10 §2.4: a body without criteria, or with one empty criteria
  // block, holds no history: the table's criteria go in (in place, or after
  // the body when it has no criteria label at all).
  const filled = (candidate: string[]) =>
    criteriaItemsFromOccurrences(criteriaOccurrences(candidate))?.join("\n") === items.join("\n") ? candidate : undefined;
  if (!first) return filled(appendLabelLines(lines, canonical));
  if (blocks.length === 1 && first.inline.trim() === "" && first.lines.slice(1).every((line) => line.trim() === "")) {
    spliceLines(lines, first.line - 1, 1, canonical);
    return filled(lines);
  }
  const renamed = rewriteLabelSpan(restored[first.line - 1]!, visibility.text[first.line - 1]!, openAtStart[first.line - 1]!, (name, colon) =>
    `**${words.reopenHistory}${LABEL_QUALIFIERS.exec(name.trim())?.[0] ?? ""}${colon}**`);
  if (renamed === undefined) return undefined;
  const history = [renamed, ...first.lines.slice(1)];
  for (const block of blocks.slice(1)) {
    const plain = rewriteLabelSpan(restored[block.line - 1]!, visibility.text[block.line - 1]!, openAtStart[block.line - 1]!, (name, colon) => name + colon);
    if (plain === undefined) return undefined;
    // A bare `追加判据` above a list reads as a forgotten label; keep a colon.
    history.push("", /[:：]/.test(plain) ? plain : `${plain}：`, ...block.lines.slice(1));
  }
  for (const block of blocks.slice(1).reverse()) {
    const at = block.line - 1;
    lines.splice(at, block.lines.length);
    // Leave one blank where the block was, not two.
    if (at > 0 && lines[at - 1]!.trim() === "" && (at >= lines.length || lines[at]!.trim() === "")) lines.splice(at - 1, 1);
  }
  // The new block goes above the history, and above the comment the history
  // label's line closes, if any: inside it the parser would not see it.
  let above = first.line - 1;
  while (above > 0 && openAtStart[above]) above--;
  spliceLines(lines, first.line - 1, first.lines.length, history);
  spliceLines(lines, above, 0, [...canonical, ""]);
  // Post-condition: the parser must see one criteria block with these items.
  const after = labelBlocksIn(lines).filter(({ label }) => isCriteriaLabel(label));
  const readBack = criteriaItemsFromOccurrences(criteriaOccurrences(lines)) ?? [];
  if (after.length !== 1 || after[0]!.label !== name || JSON.stringify(readBack) !== JSON.stringify(items)) return undefined;
  return lines;
}

/**
 * Prove a reopen candidate puts `payload` back line for line right under the
 * issue heading, and leaves every other kept-body archive as it was.
 */
function verifyRestoredPayload(
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  lines: string[],
  restoreAtEof: boolean,
  idText: string,
  payload: string[],
  what: string,
): ReopenRefusal | undefined {
  const candidateLines = terminate(lines, loaded.doc, loaded.lines, restoreAtEof);
  const candidateLedger = structuralView(candidateLines, loaded.doc.finalNewline);
  const restoredBlock = bodyBlocksFor(candidateLedger, idText)[0];
  const actual = restoredBlock
    ? candidateLedger.lines.slice(restoredBlock.line, Math.min(restoredBlock.end, restoredBlock.line + payload.length))
    : [];
  if (!restoredBlock || actual.length !== payload.length || actual.some((line, index) => line !== payload[index])) {
    return refuse(`issuemd reopen: refusing to write; restored ${what} for #${idText} would change line records\n`, 3);
  }
  if (archivePayloadSnapshot(candidateLedger, idText) !== archivePayloadSnapshot(ledger, idText)) {
    return refuse(`issuemd reopen: refusing to write; reopening #${idText} would hide or alter another archive\n`, 3);
  }
  return undefined;
}

/** The claims the archive does not hold once, as sentences. */
function archiveGaps(readArchive: () => ArchiveRead | undefined, claims: FrameDependencies): string[] {
  if ("problem" in claims || claims.length === 0) return [];
  const parsed = readArchive()?.parsed;
  return resolveDependencies(claims, (kind, key, sha16) => {
    const found = parsed ? findFrame(parsed, kind, key, sha16) : { missing: true as const };
    return "ambiguous" in found ? { ambiguous: found.ambiguous.length } : found;
  }, () => []).flatMap((item) => dependencyProblem(item) ?? []);
}

/** Close notes that come back as pointers to frames the archive does not hold: kept, still W278, and said (#496). */
export function unreadableReopenNotes(ledger: ReturnType<typeof parseLedger>, id: string, readArchive: () => ArchiveRead | undefined): string[] {
  return archiveGaps(readArchive, inventoryCloseNotes(ledger).pointers.filter((pointer) => pointer.id === id)
    .map(({ key, sha16 }) => ({ kind: "close-note", id: key, sha16 })));
}

/** Construct and prove the closed-row candidate from the original write snapshot. */
export function planReopenCandidate(input: ReopenCandidateInput): ReopenPlan | ReopenRefusal {
  const { source, found, idText, reopenStatus, skeleton, readCriteriaArchive, readBodyFrame } = input;
  const { ledger, loaded } = source;
  // "" is a legal priority (most open rows in real ledgers have none).
  const priority = found.row.priority;
  // One source for closed criteria (round 37 §6.3): a moved cell reopens with
  // its original text and record, read from the criteria frame.
  const criteriaSource = closedCriteriaSource(ledger, readCriteriaArchive, idText, found.row.criteria);
  if (criteriaSource.unavailable) {
    return refuse(`issuemd reopen: #${idText}'s criteria were moved to the archive file but cannot be read: ${criteriaSource.unavailable}. ` +
      "Restore the archive file (for example from git) and retry; reopening now would replace the criteria with the short summary. " +
      `If the frame is lost for good, rewrite the cell first: issuemd close ${LEDGER} ${idText} --criteria "TEXT" --replace-archived-criteria, then reopen ` +
      "(--skeleton does not cover criteria; it only replaces a lost body)\n", 3);
  }
  const lostItems = criteriaSource.itemsUnavailable;
  if (lostItems && !lostItems.file) {
    // The pointer goes with the closed row, so nothing would name the loss any more (#496).
    return refuse(`issuemd reopen: #${idText}'s recorded criteria items cannot be read: ${lostItems.problem}. ` +
      "Restore the archive file (for example from git) and retry; reopening now would drop the item boundaries without a trace. " +
      `If the frame is lost for good, drop its pointer first: issuemd close ${LEDGER} ${idText} --criteria "TEXT" --replace-archived-criteria --dry-run ` +
      `(TEXT may be the cell as it is; to name the items again use issuemd criteria ${LEDGER} ${idText} --criteria-file ITEMS --replace-archived-criteria --dry-run), then reopen\n`, 3);
  }
  if (criteriaSource.lost) {
    // Round 41 E3: the summary is all that is left; it must not become the criteria.
    return refuse(`issuemd reopen: #${idText}'s criteria were lost with the archive file (the cell ends with ${ledgerVocabulary(ledger.lines).lostSuffix.trim()}); ` +
      `the summary is not the criteria. Write them first: issuemd close ${LEDGER} ${idText} --criteria "TEXT", then reopen\n`, 2);
  }
  const closedCell = criteriaSource.cell;
  const criteria = closedCell.trim();
  const criterionEvidence = inlineCodeCommitHashes(criteria);
  // `close --keep-body` archived the body in 附录 precisely so it could be
  // recovered. Restore it instead of leaving an empty skeleton and a W250
  // heading that claims the (now open) issue still has a kept body.
  const archiveIndex = archiveInventory(ledger);
  const appendices = archiveIndex.appendices;
  const vocabulary = ledgerVocabulary(ledger.lines);
  // The closed cell holds acceptance criteria after a fixed close, and on a
  // misplaced open row (E112's reopen, #424); any other closed status's cell
  // is a closing reason. One rule for the skeleton, the restore and promotion.
  const fixed = closedCellIsCriteria(ledger.statuses, found.row.status);
  const cell = fixed ? "criteria" : "reason";
  // A hidden 附录 hides #N's frames from the lookup itself; several visible
  // ones only matter when #N has something there to restore or remove
  // (round 13 §2.3, review I3). Either way the one gate says why.
  const gate = writableAppendix(ledger);
  if ("problem" in gate && (hiddenAppendixHeadings(ledger).length > 0 ||
      archiveIndex.archives.some(({ id }) => id === idText) || archivedPointers(ledger).some(({ id }) => id === idText))) {
    return refuse(`issuemd reopen: ${gate.problem}\n`, 3);
  }
  const archivedCandidates = archiveIndex.archives.filter(({ id }) => id === idText);
  if (archivedCandidates.length > 1) {
    const locations = archivedCandidates.map(({ section }) => `L${section.line_start}`).join(", ");
    return refuse(
      `issuemd reopen: multiple archives for #${idText} in ${sectionName(ledger, "appendix")} (${locations}); merge or remove duplicates first\n`,
      3,
    );
  }
  const archived = archivedCandidates[0]?.section;
  if (!archived) {
    const hidden = hiddenArchiveNote(archiveIndex, idText, ledger);
    if (hidden) return refuse(`issuemd reopen: ${hidden}\n`, 3);
  }
  // Round 36 spec §7: a body backed up to the archive file is named by one
  // pointer in 附录. A kept body and a pointer together only come from hand
  // edits or an older client; neither is preferred silently.
  // Only the body pointer restores the body; a criteria pointer beside it is
  // a different kind, not a duplicate (round 37 spec §4.0).
  const pointers = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
  if (archived && pointers.length > 0) {
    return refuse(
      `issuemd reopen: #${idText} has both a kept-body archive in ${sectionName(ledger, "appendix")} (L${archived.line_start}) and an archive pointer ` +
        `(L${pointers[0]!.line}); remove the one that is stale by hand, then retry\n`,
      3,
    );
  }
  if (pointers.length > 1) {
    return refuse(`issuemd reopen: #${idText} has ${pointers.length} archive pointers (${pointers.map(({ line }) => `L${line}`).join(", ")}); keep one by hand, then retry\n`, 3);
  }
  const pointer = pointers[0];
  let framePayload: string[] | undefined;
  let skeletonReason: string | undefined;
  if (pointer) {
    const frame = readBodyFrame(pointer.sha16);
    if ("problem" in frame && frame.foreign) {
      // The archive file is there; only its header names another ledger
      // (a rename). A skeleton would throw away a body that is one edit away.
      return refuse(`issuemd reopen: #${idText}'s backed-up body is in ${frame.name ? `'${frame.name}'` : "the archive file"}, but ${frame.problem}\n`, 3);
    }
    if ("problem" in frame) {
      if (!skeleton) {
        return refuse(
          `issuemd reopen: #${idText}'s body was backed up${frame.name ? ` to '${frame.name}'` : ""} but cannot be restored: ${frame.problem}. ` +
            `Restore the file (for example from git) and retry, or reopen with a skeleton body: issuemd reopen ${LEDGER} ${idText} --skeleton\n`,
          3,
        );
      }
      skeletonReason = frame.problem;
    } else if (skeleton) {
      return refuse(`issuemd reopen: #${idText}'s backed-up body is available in '${frame.name}'; --skeleton would discard it. Reopen without --skeleton\n`, 2);
    } else {
      framePayload = frame.frame.payload;
      const gap = archiveGaps(readCriteriaArchive, frameDependencies("body", idText, framePayload))[0];
      if (gap) {
        return refuse(`issuemd reopen: #${idText}'s backed-up body points to moved evidence that cannot be read: ${gap} in '${frame.name}' (W278). Restore the archive file (for example from git) and retry\n`, 3);
      }
    }
  } else if (skeleton && (archived || !hasLostBody(ledger, idText))) {
    // Round 41 E3: a body recorded as lost by sync --archive-lost reopens as a skeleton either way.
    return refuse(`issuemd reopen: --skeleton applies only when #${idText}'s archive pointer names a frame that cannot be read; #${idText} has no archive pointer\n`, 2);
  }
  // The body's own refusals above come first: they name the repair of the file.
  if (lostItems && skeletonReason === undefined) {
    return refuse(`issuemd reopen: #${idText}'s recorded criteria items cannot be read: ${lostItems.problem}. Repair or restore the archive file and retry; ` +
      `if it is lost for good, record that first: issuemd sync ${LEDGER} --archive-lost --dry-run\n`, 3);
  }
  // The archive spans heading → end marker. Archives written before the
  // marker existed fall back to the H3's extent, minus trailing blank lines
  // (those separate it from whatever follows and must stay).
  let archiveSpan: { start: number; end: number } | undefined;
  let restored: string[] | undefined;
  let provePayload = false;
  let matchesProjectedKeep = false;
  if (archived) {
    const located = locateArchivePayload(ledger, archived, archiveIndex.masks);
    if (!located.range) {
      const reason = located.refusal?.reason ?? "the payload boundary is invalid";
      return refuse(`issuemd reopen: archive for #${idText} cannot be restored: ${reason}; repair it first\n`, 3);
    }
    const range = located.range;
    if (range.version === "v2" || range.version === "v3") {
      restored = loaded.lines.slice(range.start - 1, range.end);
      provePayload = true;
    } else {
      const overlapping = archiveIndex.hiddenArchives.filter(({ line }) => line >= range.start && line <= range.framingEnd);
      if (overlapping.length > 0) {
        const locations = overlapping.map(({ id, line }) => `#${id} at L${line}`).join(", ");
        return refuse(`issuemd reopen: legacy archive for #${idText} overlaps a hidden kept-body archive (${locations}). Review the boundaries before retrying\n`, 3);
      }
      // Legacy keeps its original H3 and provenance note as restored body text.
      restored = loaded.lines.slice(archived.line_start, range.end);
    }
    // A new kept close can leave a detached fence in the payload without
    // recording it in the cell. Recognize only the exact projected cell and
    // item record, never the old raw cell or a split guessed from text.
    if (range.version === "v3" && criteriaSource.record && !criteriaSource.archived) {
      const raw = criteriaOccurrences(restored);
      const current = currentCriteriaOccurrences(raw);
      matchesProjectedKeep = current !== raw &&
        criteriaTextFromOccurrences(raw) !== closedCell &&
        criteriaViewText(current) === closedCell &&
        JSON.stringify(criteriaItemsFromOccurrences(current)) === JSON.stringify(criteriaSource.record);
    }
    if (!matchesProjectedKeep) restored = restoreArchivedBody(criteria, restored, criterionEvidence, vocabulary, cell, true);
    const leadingBlank = loaded.lines[archived.line_start - 2] === "" && appendixBlankLines(ledger)[archived.line_start - 2];
    archiveSpan = { start: leadingBlank ? archived.line_start - 1 : archived.line_start, end: range.framingEnd };
  } else if (framePayload) {
    provePayload = true;
    restored = restoreArchivedBody(criteria, framePayload, criterionEvidence, vocabulary, cell, true);
  }

  // Reclaim only the exact generated section, and only if every remaining
  // line is empty or the provenance marker. User comments also count as data.
  const appendix = appendices[0];
  if (archiveSpan && appendix && loaded.lines[appendix.line_start] === APPENDIX_AUTO) {
    const remaining = loaded.lines.slice(appendix.line_start + 1, appendix.line_end)
      .filter((_, index) => {
        const line = appendix.line_start + 2 + index;
        return line < archiveSpan!.start || line > archiveSpan!.end;
      });
    if (remaining.every((line) => line === "")) {
      const start = loaded.lines[appendix.line_start - 2] === "" ? appendix.line_start - 1 : appendix.line_start;
      archiveSpan = { start, end: archiveSpan.end };
    }
  }

  // Remove the later block first so the earlier coordinates stay valid.
  // The criteria-items record (and any close note) describes the closed row;
  // reopening replaces that row with a body that carries the items again, so
  // the record is reclaimed with it instead of being left stale.
  // Remove only the exact generated frame: heading through end marker, plus
  // one trailing blank the writer emitted. Anything before or after belongs to
  // the user and stays (independent review of #169).
  const recordInv = inventoryCriteriaItemsRecords(ledger);
  if (recordInv.problems.some((problem) => problem.id === idText)) {
    return refuse(`issuemd reopen: criteria items history for #${idText} is ambiguous or malformed; repair it before reopening\n`, 3);
  }
  const itemsRecord = recordInv.records.find((record) => record.id === idText);
  const removals = [
    { line: found.row.line, end: found.row.line, managed: false },
    ...(archiveSpan ? [{ line: archiveSpan.start, end: archiveSpan.end, managed: false }] : []),
    ...(itemsRecord ? [{ line: itemsRecord.start, end: itemsRecord.end, managed: true }] : []),
  ].sort((a, b) => b.line - a.line);
  let lines = loaded.lines;
  for (const removal of removals) {
    lines = removal.managed
      ? removeAppendixBlock(structuralView(lines, loaded.doc.finalNewline), removal.line, removal.end)
      : removeLines(lines, removal.line, removal.end - removal.line + 1);
  }
  // A kept body and its items record can share a generated 附录, and a
  // dropped body leaves the record alone in one; the span check above sees
  // only the archive, so reclaim an emptied auto 附录 whenever a record went.
  if (itemsRecord) lines = reclaimEmptyAutoAppendix(lines);
  if (pointer) lines = reclaimEmptyAutoAppendix(removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText));
  // The criteria marker goes with the closed row; its frame stays (§6.3).
  if (archivedPointers(ledger).some((marker) => marker.kind === "criteria" && marker.id === idText)) {
    lines = reclaimEmptyAutoAppendix(removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, "criteria"));
  }

  const fresh = structuralView(lines, loaded.doc.finalNewline);
  const index = tableRange(fresh, "open");
  if (!index) return refuse(`issuemd reopen: the ${sectionName(ledger, "index")} table is missing\n`, 3);
  const insertAt = (() => {
    for (const row of fresh.rows.open) {
      // Full ids: `2` sorts before `2a`.
      if (compareIds(row.ids[0]!, found.span) > 0) return row.line;
    }
    return index.end + 1;
  })();
  lines = insertLines(lines, insertAt, [
    formatRow([spanText(found.span), reopenStatus, priority, found.row.summary]),
  ]);

  // Coordinates for the body block are taken after the index edit landed,
  // so they already reflect the one-line shift it caused.
  const reopened = structuralView(lines, loaded.doc.finalNewline);
  const bodySection = reopened.sections.find(
    (section) => section.role === "body",
  );
  if (!bodySection) return refuse(`issuemd reopen: the ${sectionName(ledger, "body")} section is missing\n`, 3);
  const hasRestoredBody = (archived != null || framePayload != null) && restored != null;
  const bodyBlocksAfterReopen = bodyBlocks(reopened);
  const hasLaterBody = bodyBlocksAfterReopen.some((block) => compareIds(block.id, found.span) > 0);
  const lastBodyBlock = bodyBlocksAfterReopen.at(-1);
  const appendToEnd = hasRestoredBody && bodySection.line_end === lines.length && !hasLaterBody &&
    (!lastBodyBlock || lastBodyBlock.end === bodySection.line_end);
  const bodyAt = appendToEnd ? lines.length + 1 : bodyInsertAt(reopened, found.span, bodySection.line_end);
  let bodyLines: string[];
  if (hasRestoredBody) {
    bodyLines = [`### Issue ${spanText(found.span)}: ${found.row.summary}`, ...restored!];
  } else {
    const words = bodyVocabulary(ledger.statuses);
    const label = fixed ? words.criteria : words.closingReason;
    // Only the record proves boundaries. Never write the compatibility
    // reader's guessed item split as a reconstructed list (#169).
    bodyLines = reopenSkeletonBody(spanText(found.span), found.row.summary, words, label, closedCell, criteriaSource.record ?? []);
  }
  const restoreAtEof = appendToEnd;
  const beforeBody = lines[bodyAt - 2];
  const restoredBlock = hasRestoredBody && beforeBody !== undefined && beforeBody.trim() !== ""
    ? ["", ...bodyLines]
    : bodyLines;
  lines = hasRestoredBody
    ? insertLines(lines, bodyAt, restoredBlock)
    : insertBlock(lines, bodyAt, bodyLines);

  const restoredFrom = framePayload ? "archive frame" : "v2/v3 payload";
  if (provePayload) {
    // The immutable payload is only transformed by restoreArchivedBody's
    // closing-history rule. Validate the rendered result, including insertions
    // before trailing separators, at the actual body location.
    const refusal = verifyRestoredPayload(loaded, ledger, lines, restoreAtEof, idText, restored!, restoredFrom);
    if (refusal) return refusal;
  }

  // Round 39 §12-2 (#237): only after the payload is proven restored, rewrite
  // the candidate when the table's criteria differ from the body's. "Table
  // items" are what closed-row `show --json` reports as criteriaItems (one
  // helper, `closedCriteriaItems`); a later default close would otherwise put
  // the old body criteria back into the table with no warning.
  let criteriaPromoted: { from: string[]; to: string[] } | undefined;
  // Only a cell that holds criteria is promoted: the skeleton path's rule
  // (已修 → 验收判据, any other closed status → 关闭理由) decides, so a
  // closure reason never becomes acceptance criteria.
  if (hasRestoredBody && !matchesProjectedKeep && criteria !== "" && fixed) {
    const occurrences = criteriaOccurrences(restored!);
    const bodyItems = criteriaItemsFromOccurrences(occurrences) ?? [];
    const tableItems = closedCriteriaItems(criteriaSource, occurrences).criteriaItems ?? [];
    // The original cell is already visible as closing history when it differs.
    // A legacy record or inferred split proves boundaries at most, not intent.
    const keepsUnprovenHistory = bodyItems.length > 0 && !criteriaSource.explicit;
    const filled = keepsUnprovenHistory || mixedCriteriaLines(occurrences) || JSON.stringify(tableItems) === JSON.stringify(bodyItems)
      ? undefined
      : promoteTableCriteria(restored!, tableItems, bodyVocabulary(ledger.statuses));
    // restoreArchivedBody skipped the history line for a criteria-less body,
    // counting on this promotion; when it cannot happen, the history line
    // keeps the closed cell's criteria (review finding 2).
    const promoted = filled ?? (bodyItems.length === 0 ? restoreArchivedBody(criteria, restored!, criterionEvidence, vocabulary, "criteria", false) : undefined);
    if (promoted && promoted.join("\n") !== restored!.join("\n")) {
      const headingAt = bodyAt - 1 + (restoredBlock.length - bodyLines.length);
      lines = [...lines.slice(0, headingAt + 1), ...promoted, ...lines.slice(headingAt + 1 + restored!.length)];
      if (provePayload) {
        const refusal = verifyRestoredPayload(loaded, ledger, lines, restoreAtEof, idText, promoted, restoredFrom);
        if (refusal) return refusal;
      }
      bodyLines = [bodyLines[0]!, ...promoted];
      if (filled) criteriaPromoted = { from: bodyItems, to: tableItems };
    }
  }
  return {
    edit: { source, candidate: lines },
    preserveTrailingBlanks: restoreAtEof,
    criteriaPromoted,
    restored: hasRestoredBody,
    skeletonReason,
    bodyLines,
  };
}

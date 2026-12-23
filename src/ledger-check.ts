import { legacySectionInventory } from "./section-claims.js";
import { retirementArchiveState, sectionFrameIdentity } from "./section-retirement-claims.js";
import { hasRetirementSyntax } from "./section-retirement-guard.js";
import { bodyVocabulary, criteriaLabelName, labelLine, ledgerVocabulary, mixedCriteriaLines, type Vocabulary } from "./vocabulary.js";
import { blankComments, blankHtmlTags, inlineCodeFacts, multilineInlineCodeRanges } from "./scan.js";
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { compareIds, exactKey, frameIssueId, idText, IdSet, parseExactId, parseId, rowHolding, singletonSpan, spanCovers, SPLIT_ID_LIMIT, type IdSpan } from "./issue-id.js";
import { FRAME_KINDS, indexFrameLookup, missingArchiveRecovery, payloadSha, sectionFrameTitle, type ArchiveCheckRead, type ArchiveRead } from "./archive-file.js";
import { matchArchivePayloads } from "./archive-payload-match.js";
import { isStreamingSource, materializedSource, noteFrameSource, sourceAsCheckRead, type CheckFrameSource, type FrameHeader } from "./archive-check-facts.js";
import { criteriaRepairOwners, criteriaSupplements, formatNearbyCriteriaRepair, nearbyCriteriaRepair } from "./criteria-repair.js";
import { relationDiagnostics } from "./issue-relations.js";
import { hintWord, LEDGER } from "./cli-text.js";
import { isAdvisoryWarning, WARNING_CODES, strictFailures } from "./diagnostic-classes.js";
import { keptBodyAdvice, KEPT_BODY_FACT } from "./kept-body-advice.js";
import { archiveMasks, guideMarkerPair, archivePruneFacts, sectionName, duplicateSectionsNext, namedHiddenHeadings, malformedHighWater } from "./ledger.js";
import { foreignSpellings } from "./foreign-spellings.js";
import { keptReservationLosses } from "./drop.js";
import { archiveCloseNoteSpans, reliedPointers, unmatchedArchiveClaim } from "./archive-claims.js";
import { compactSortedIdRanges, lostRecordLines, type GapScope } from "./ledger.js";
import { archivedIssueOwners, hiddenSkipRecovery } from "./issue-allocation.js";
import { ARCHIVE_HEADING, namedHeadings, rawHtmlTag, unhideStep, renderHiddenStructure, archivedPointers, archiveInventory, inPlaceMarkers, inPlacePointerLabels, strayEvidenceMarkers, hiddenArchiveReason, hiddenAppendixHeadings, hiddenAppendixReason, archivePayloadRange, bodyBlocks, bodyBytesOf, closedPhysicalRows, countSuffix, evidenceAnchorsWithoutMentions, effectiveLimits, mergeTargetOf, type EffectiveLimits, highWaterRecords, allocatedMax, expungedIds, formatRetirementIds, retirementBase, retirementId, skippedIds, limitsRecords, LOST_RECORD, maxIssueId, parseLedger, prunableArchive, ISSUE_HEADING, type Diagnostic, type LedgerRow, type RetirementId, type TableKind } from "./ledger.js";
import { differentExpungeAliasPath, exportReadPaths, inspectExpungeTarget, inventoryExpungeTo, legacyExportRecords } from "./expunge-to.js";
import { inspectVerifiedExport, proofRoutesByPath, WRONG_ROUTE_OWNER, type ExportProofResult } from "./expunge-proof.js";
import { diagnosticHashSpans, hashInsideIdentifier, hashSpans } from "./hash-scan.js";
import { matchProgressCue } from "./progress-matcher.js";
import { archivedCitations, archivedCitationsOf, missingProseReferences, proseScan, referenceCeiling, reservesProseAt, suffixedFamilies, type ProseReference } from "./ledger-search.js";
import { inventoryCloseNotes, type CloseNoteInventory } from "./close-notes.js";
import { strayAppendixRuns } from "./stray-appendix.js";
import { criteriaFramePayload, criteriaItemsOf, sameCriteriaItems } from "./criteria-source.js";
import { archivedCriteriaPointers, criteriaItemsRecordFor, hasMovedSuffix, movedSuffixOf, inventoryCriteriaItemsRecords, staleCriteriaItemsRecords, unprovenCriteriaItemsRecords, unrecordedSplitableCells } from "./criteria-items-record.js";
import { closeNoteProtectedLines, hasCloseNoteSignatures } from "./close-note-protection.js";
import { bareLabelHint, bodyLabels, bodyStatusLabels, closingCriteriaMismatch, closingCriteriaAdvice, criteriaAddPreview, labelBlocksIn, criteriaBoundaryHints, criteriaCandidates, criteriaContinuation, criteriaItemsFromOccurrences, criteriaOccurrences, criteriaOccurrencesFromLabelBlocks, criteriaTextFromOccurrences, fencedLines, isCriteriaLabel, missingCriteriaHint, unescapeCell } from "./ledger-edit.js";
import { fencesOf, visibilityOf } from "./body-scope.js";
import { bodyBlocksFor } from "./document-index.js";
import { bodyView, closesTopLevelFence, type Fence, openTopLevelFence, sameLineCodeRangesInDocument, scanFences, structuralFences } from "./scan.js";
import { testStage } from "./io.js";
import { appendixBlankRuns } from "./blank-lines.js";
import type { ReadBodyScan } from "./parse-index.js";

import { STATUS_CLASSES } from "./statuses.js";
import { mergeBlocker, mixedRecordAdvice, resolveRecordFrames, recordsWithLegacyAttachments, singleRecordRow } from "./closed-record.js";
import { maskRecordPointers } from "./record-pointer.js";
export { STATUS_CLASSES };
/** Priorities `new` accepts and `check` knows; "" means "not prioritised". */
export const PRIORITIES: readonly string[] = ["P0", "P1", "P2", "P3", ""];
/**
 * Advisory warnings: they have a mechanical exit (or are guarded by close /
 * prune) and must not make a long-lived ledger permanently fail `--strict`.
 */
// The advisory set is a projection of the one registry (diagnostic-classes.ts).
export const STRICT_EXEMPT_WARNINGS: ReadonlySet<string> = new Set(WARNING_CODES.filter(isAdvisoryWarning));
export { isAdvisoryWarning };
type Ledger = ReturnType<typeof parseLedger>;
type Options = {
  strict?: boolean;
  verifyCommits?: boolean;
  /**
   * The ledger's archive file as read by the CLI `check` (round 36 §9). Absent
   * for `check -` and for the write gate's in-memory check, so a damaged
   * archive file never blocks an unrelated ledger write.
   */
  archive?: ArchiveRead;
  /** W288 and its inventory are explicit check output, not read-view diagnostics. */
  includeUnclaimedFrames?: boolean;
  /** Directory of a named ledger for `check` to probe expunge targets. */
  expungeTargetDir?: string;
  /** CLI check can verify whether this open body can move older rounds to its archive. */
  bodySizeAdvice?: (id: string) => string | undefined;
  /**
   * The deferred variant used by the CLI (round 61): resolved after the whole
   * report is final, so it may reuse this run's errors/warnings instead of
   * re-checking the source ledger.
   */
  bodySizeAdviceWithBaseline?: (id: string, baseline: AdviceBaseline) => string | undefined;
};
export type AdviceBaseline = { errors: Diagnostic[]; warnings: Diagnostic[] };
type ParsedCheckOptions = Omit<Options, "archive"> & {
  archive?: ArchiveCheckRead; archiveSource?: CheckFrameSource;
  proseRepairFile?: string;
};
type RowId = { span: IdSpan; row: LedgerRow };
/**
 * "errors" computes only the errors (see checkLedgerWithIndex);
 * `criteriaFor` also computes the per-body pass for the given body ids, so a
 * read view can print their W268/W281/W290 notes (round 72).
 */
export type CheckScope = "full" | "errors" | { criteriaFor: ReadonlySet<string> };
const flatten = (rows: LedgerRow[]): RowId[] => rows.flatMap((row) => row.ids.map((span) => ({ span, row })));

function checkDuplicateIds(entries: RowId[], kind: TableKind, errors: Diagnostic[]) {
  const rightmost = new Map<string, number>();
  for (const { span, row } of [...entries].sort((a, b) => compareIds(a.span, b.span) || a.row.line - b.row.line)) {
    const end = rightmost.get(span.suffix) ?? 0;
    if (span.start <= end) {
      errors.push({ code: "E103", line: row.line, id: idText(span), message: `Duplicate ID in ${kind} table` });
    }
    rightmost.set(span.suffix, Math.max(end, span.end));
  }
}

/**
 * W293 (round 10 review B1; round 11 §9, D6): format words spelled in the
 * other language than the ledger's — the list adopt rewrites
 * (foreignSpellings). It reads as is. The message carries no line list or
 * count (review M1): the write gate compares messages.
 */
function checkSpelling(ledger: Ledger, file: string, warnings: Diagnostic[]) {
  const edits = foreignSpellings(ledger);
  if (edits.size === 0) return;
  const other = ledgerVocabulary(ledger.lines).lang === "en" ? "Chinese" : "English";
  warnings.push({
    code: "W293", line: Math.min(...edits.keys()),
    message: `the ledger spells some of its format in ${other}; it reads as is; preview converting it with issuemd adopt ${file === "-" ? "FILE" : LEDGER} --dry-run`,
  });
}

function checkHeadings(ledger: Ledger) {
  const { sections, errors } = ledger;
  const body = sections.find((section) => section.role === "body")!;
  const bodies: { id: IdSpan; title: string; line: number; end: number }[] = [];
  for (const section of sections) {
    const { level, title, line_start: line } = section;
    const inBody = line > body.line_start && line <= body.line_end;
    const issue = level === 3 ? ISSUE_HEADING.exec(title) : null;
    if (!inBody) {
      if (level === 3 && /^Issue(?:\s|$)/.test(title)) {
        errors.push({ code: "E123", line, message: `Issue headings belong in ${sectionName(ledger, "body")}` });
      }
      continue;
    }
    if (!issue) {
      errors.push({ code: "E110", line, message: `Only Issue headings are allowed in ${sectionName(ledger, "body")}; use bold labels for sections` });
      continue;
    }
    const id = parseId(issue[1]);
    if (!id) {
      errors.push({ code: "E109", line, message: `Invalid issue ID: ${issue[1]}` });
      continue;
    }
    bodies.push({ id, title: issue[2], line, end: section.line_end });
  }
  const headingLines = new Set(sections.map(({ line_start }) => line_start));
  for (let line = body.line_start + 2; line <= body.line_end; line++) {
    if (!ledger.unfenced.has(line) || !ledger.unfenced.has(line - 1) || headingLines.has(line - 1)) continue;
    const text = ledger.lines[line - 2];
    // A Setext underline follows a single-line paragraph on the immediately
    // preceding line. An indented line only starts a paragraph when the line
    // above it is blank; otherwise it is a list continuation (its `---` is a
    // thematic break). A blank line, ATX heading, or block starter ends the
    // paragraph.
    const unindented = /^\S/.test(text);
    const indented = /^ {1,3}\S/.test(text) &&
      (line <= 2 || (ledger.lines[line - 3] ?? "").trim() === "");
    const paragraph = (unindented || indented) &&
      !/^ {0,3}(?:[>|<]|[-*+]\s|\d+[.)]\s|(?:-+|=+|\*{3,}|_{3,})\s*$)/.test(text);
    if (paragraph && /^ {0,3}(?:-+|=+)[ \t]*$/.test(ledger.lines[line - 1])) {
      errors.push({ code: "E110", line: line - 1, message: `Setext headings are not allowed in ${sectionName(ledger, "body")}` });
    }
  }
  return { body, bodies };
}

function checkStatusBlock(ledger: Ledger) {
  const { statuses, errors } = ledger;
  if (statuses.state !== "declared" && statuses.diagnosticLine !== undefined) {
    errors.push({ code: "E112", line: statuses.diagnosticLine, message: `${sectionName(ledger, "statuses")} block must match the canonical status table` });
  }
}

function ignoredFenceLines(
  lines: string[],
  masks: { fenced: boolean[]; comments: boolean[]; rawHtml: boolean[] },
  startLine: number,
  count: number,
): boolean[] {
  let hiddenFence: Fence | undefined;
  return Array.from({ length: count }, (_, index) => {
    const absoluteIndex = startLine + index - 1;
    const line = lines[absoluteIndex] ?? "";
    if (hiddenFence && closesTopLevelFence(line, hiddenFence)) {
      hiddenFence = undefined;
      return true;
    }
    const htmlHidden = masks.comments[absoluteIndex] || masks.rawHtml[absoluteIndex];
    if (htmlHidden && masks.fenced[absoluteIndex]) hiddenFence = openTopLevelFence(line) ?? hiddenFence;
    return !!htmlHidden;
  });
}

/** Count the payload on W201's basis, including blank lines and excluding the heading. */
export function measureBody(lines: string[], line: number, end: number, finalNewline = false) {
  return { bodyBytes: bodyBytesOf(lines, line, end, finalNewline), bodyLines: end - line };
}

type BodySize = ReturnType<typeof measureBody>;
export function bodyOverage(size: BodySize, limit: BodySize): BodySize {
  return { bodyBytes: Math.max(0, size.bodyBytes - limit.bodyBytes), bodyLines: Math.max(0, size.bodyLines - limit.bodyLines) };
}

/** W201 names only the dimensions that exceed their limits. */
function checkBodySize(
  lines: string[],
  line: number,
  end: number,
  limits: EffectiveLimits,
  id: string | undefined,
  warnings: Diagnostic[],
  diagnosticLine = line,
  subject = "Issue body",
  finalNewline = false,
  pending?: { id: string; warning: Diagnostic }[],
): void {
  const { bodyBytes: byteCount, bodyLines: lineCount } = measureBody(lines, line, end, finalNewline);
  if (lineCount <= limits.bodyLines && byteCount <= limits.bodyBytes) return;
  const over: string[] = [];
  if (byteCount > limits.bodyBytes) {
    over.push(`${byteCount} UTF-8 bytes (limit ${limits.bodyBytes})`);
  }
  if (lineCount > limits.bodyLines) over.push(`${lineCount} lines (limit ${limits.bodyLines})`);
  const warning: Diagnostic = { code: "W201", line: diagnosticLine, ...(id != null ? { id } : {}),
    message: `${subject} exceeds limits: ${over.join(", ")}` };
  warnings.push(warning);
  // The advice is resolved by checkLedgerWithIndex once every check has run.
  if (pending && id != null) pending.push({ id, warning });
}

function checkBodies(ledger: Ledger, file: string, openEntries: RowId[], ids: Record<TableKind, IdSet>, limits: EffectiveLimits, advice?: boolean, scanBody?: ReadBodyScan, full = true, criteriaFor?: ReadonlySet<string>, proseRepairFile?: string): { id: string; warning: Diagnostic }[] {
  const pendingAdvice: { id: string; warning: Diagnostic }[] = [];
  let criteriaOwner: ReturnType<typeof criteriaRepairOwners> | undefined;
  const { lines, errors, warnings } = ledger;
  const words = ledgerVocabulary(lines);
  const { body, bodies } = checkHeadings(ledger);
  const markdownMasks = archiveInventory(ledger).masks;
  const byId = new Map<string, LedgerRow>();
  const ranges: RowId[] = [];
  for (const entry of openEntries) {
    if (entry.span.start === entry.span.end) byId.set(idText(entry.span), entry.row);
    else ranges.push(entry);
  }
  const reportBodyStatus = (start: number, bodyLines: string[]) => {
    for (const { line } of bodyStatusLabels(bodyLines, words)) {
      errors.push({ code: "E107", line: start + line - 1, message: `Status belongs in the table; remove **${words.columns.status}** from the body or keep the evidence under **${words.review}**` });
    }
  };
  const bodyIds = new Set<string>();
  let previous: IdSpan | undefined;
  for (const entry of bodies) {
    const { id: span, line, title, end } = entry;
    const id = idText(span);
    if (bodyIds.has(id) || (previous && compareIds(previous, span) >= 0)) {
      errors.push({ code: "E105", line, id, message: "Body issue IDs must be unique and strictly increasing" });
    }
    previous = span;
    bodyIds.add(id);
    if (ids.closed.has(span)) {
      errors.push({ code: "E111", line, id, message: "Closed issue still has a body" });
    } else if (!ids.open.has(span)) {
      errors.push({ code: "E101", line, id, message: "Body has no index row" });
    }
    const row = byId.get(id) ?? (!span.suffix ? ranges.find(({ span: range }) => range.start <= span.start && span.start <= range.end)?.row : undefined);
    // `\|` in a heading renders as `|`, like the escaped cell it must match.
    if (row && foldWhitespace(row.summary) !== foldWhitespace(unescapeCell(title))) {
      errors.push({ code: "E106", line, id, message: "Body title and index summary differ", expected: row.summary, actual: title });
    }
    if (full || criteriaFor?.has(id)) {
      // errors-scope: skip
      const local = scanBody?.(line, end);
      const bodyLines = local?.lines ?? lines.slice(line - 1, end);
      // Report a fence left open under either structural or body semantics.
      const ignored = ignoredFenceLines(lines, markdownMasks, line, bodyLines.length);
      const unclosedFence = structuralFences(bodyLines, ignored.includes(true) ? ignored : undefined).unclosed ??
        (bodyView(bodyLines).walked ? fencesOf(bodyLines).unclosed : undefined);
      if (unclosedFence) warnings.push({
        code: "W270", line: line + unclosedFence.line - 1, id,
        message: "Unclosed fenced code block; close it before modifying this issue section (close --keep-body and reopen refuse while the fence is unclosed)",
      });
      const fenced = fencesOf(bodyLines).fenced;
      const visibility = visibilityOf(bodyLines, fenced);
      const labelLines = new Map<string, number[]>();
      for (const { label: name, line: current } of bodyLabels(bodyLines, 2, bodyLines.length, fenced, visibility)) {
        // Bold Q/A dialogue is readable through show --label but is not a field
        // schema; repeated turns are not duplicate ledger labels.
        if (name === "Q" || name === "A") continue;
        const positions = labelLines.get(name) ?? [];
        positions.push(current);
        labelLines.set(name, positions);
      }
      for (const [name, positions] of labelLines) {
        if (positions.length < 2) continue;
        const locations = positions.map((current) => `L${line + current - 1}`).join(", ");
        // A repeated criteria label is a data question (which block is the
        // criteria?); any other repeat only affects addressing (#155, W275).
        const criteria = isCriteriaLabel(name);
        // Round 41 H3b: say how many items the merged read view holds.
        const itemCount = criteria ? criteriaItemsFromOccurrences(criteriaOccurrences(bodyLines, 0, fenced, visibility))?.length : undefined;
        const merged = itemCount ? `; read as one list of ${itemCount} items` : "";
        for (const current of positions.slice(1)) {
          warnings.push(criteria
            ? { code: "W206", line: line + current - 1, id, message: `Duplicate body label: ${name}; occurrences at ${locations}${merged}` }
            : { code: "W275", line: line + current - 1, id, message: `Duplicate label **${name}** (${locations}); show --label returns the first, --before/--move-evidence/--drop-block refuse unless given --occurrence N, or rename one with issuemd body ${LEDGER} ${id} --relabel "${name}" --to "NEW" --occurrence N` });
        }
      }
      const sourceBlocks = labelBlocksIn(bodyLines, 2, bodyLines.length, fenced, visibility);
      const label = criteriaLabelName(sourceBlocks, bodyVocabulary(ledger.statuses).criteria);
      const mixed = mixedCriteriaLines(sourceBlocks, line - 1);
      if (mixed) warnings.push({ code: "W206", line: mixed[0]!, id,
        message: `Mixed acceptance-criteria labels at ${mixed.map((line) => `L${line}`).join(", ")}; keep one canonical spelling before promoting criteria` });
      const continuation = criteriaContinuation(bodyLines, line - 1, fenced, visibility, sourceBlocks);
      const hints = criteriaBoundaryHints(bodyLines, line - 1, fenced, visibility, sourceBlocks);
      for (const hint of hints) {
        // Numbered items after the prose: a label on the prose would move them
        // out of the criteria (#241), so suggest moving the prose instead.
        // A W281 on the same issue says the same thing about the items; do not
        // also recommend a **复核记录** label (round 41 A12).
        const advice = hint.numbered || continuation
          ? "The numbered items after it are still criteria; move this prose after the list or merge it into an item,"
          : `Mark review notes with ${labelLine(words, words.review)}`;
        warnings.push({
          code: "W268", line: hint.line, id,
          message: `${hint.detail}. ${advice} or choose a closed status and pass reviewed criteria with --criteria, or use --keep-body`,
        });
      }
      const candidates = criteriaCandidates(bodyLines, line - 1, fenced, visibility, sourceBlocks).filter((candidate) =>
        candidate.firstItemLine !== continuation?.line && !hints.some(({ line }) => line === candidate.line));
      if (ids.open.has(span) && candidates.length > 0) warnings.push({
        code: "W290", line: candidates[0]!.firstItemLine, id, candidates,
        message: `#${id}: possible criteria at ${candidates.map(({ firstItemLine }) => `L${firstItemLine}`).join(", ")} are not included under **${label}**; review the list and move intended criteria into that block`,
      });
      if (continuation) warnings.push({
        code: "W281", line: continuation.line, id,
        message: `criteria list continues under **${continuation.label}** ("${continuation.text}"); move the item into ${label} (renumbering it only hides it from the criteria)`,
      });
      checkBodySize(lines, line, end, limits, id, warnings, line, "Issue body", false, advice ? pendingAdvice : undefined);
      // An open issue whose body has no non-empty 验收判据 can never be closed
      // (`close --criteria-from-body` refuses it), so a bare `new` skeleton or a
      // deleted criteria block leaves an open item that is not verifiable at
      // all (dogfood #62). Closed rows keep criteria in their table column and
      // are deliberately not judged here.
      const { occurrences, text: criteria } = bodyCriteria(sourceBlocks, line - 1);
      if (ids.open.has(span) && !criteria) {
        const bare = bareLabelHint(bodyLines, line - 1);
        const hint = bare
          ? { line: bare.line, message: `'${bare.label}' is plain text; write **${bare.label}** (bold) so close can promote it` }
          : missingCriteriaHint(bodyLines, line - 1, fenced, visibility, { file: proseRepairFile ?? "FILE", id, label });
        warnings.push({
          code: "W261", line: hint?.line ?? line, id,
          message: `Open issue has no non-empty **${label}**; \`close --criteria-from-body\` will refuse it` +
            (hint ? `. ${hint.message}` : `. Preview adding them with ${criteriaAddPreview(file, id)}`),
        });
      } else if (ids.open.has(span)) {
        const uncovered = criteriaSupplements(occurrences);
        const recovery = proseRepairFile != null && uncovered.length > 0
          ? formatNearbyCriteriaRepair(nearbyCriteriaRepair(bodyLines, line - 1, (criteriaOwner ??= criteriaRepairOwners(ledger))(id), sourceBlocks, uncovered), id) : undefined;
        for (const [index, occurrence] of uncovered.entries()) {
          warnings.push({
            code: "W264", line: occurrence.line, id,
            message: `Possible additional criteria block is not included in the canonical criteria: review **${occurrence.label}**.` +
              (index === 0 && recovery ? ` ${recovery}` : ""),
          });
        }
      }
      // Round 41 H1/I1: reopen's **关闭时判据** says something else than
      // 验收判据, which a close from the body would silently use (#237).
      const closing = ids.open.has(span) && criteria ? closingCriteriaMismatch(bodyLines, line - 1) : undefined;
      const currentCanonical = occurrences.filter(({ kind, text }) => kind === "canonical" && text.trim() !== "");
      const adviceLabel = currentCanonical[0]?.label ?? label;
      const adviceAmbiguous = !!mixed || currentCanonical.length !== 1 || hints.length > 0 || criteriaSupplements(occurrences).length > 0;
      if (closing) warnings.push({ code: "W285", line: closing.line, id,
        message: `${closingCriteriaAdvice(file, id, adviceLabel, adviceAmbiguous, closing.label)}` });
      // errors-scope: end
    }
  }
  const preambleEnd = bodies[0] ? bodies[0].line - 1 : body.line_end;
  reportBodyStatus(body.line_start + 1, lines.slice(body.line_start, preambleEnd));
  for (const entry of bodies) {
    reportBodyStatus(entry.line, scanBody?.(entry.line, entry.end)?.lines ?? lines.slice(entry.line - 1, entry.end));
  }
  const inOrder = [...bodies].sort((a, b) => compareIds(a.id, b.id));
  const firstMissing = (span: IdSpan): number | undefined => {
    if (span.start === span.end) return bodyIds.has(idText(span)) ? undefined : span.start;
    // A range covers integers only. Skip a contiguous run of body IDs even
    // when the input range contains billions of missing IDs.
    let low = 0;
    let high = inOrder.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (inOrder[mid].id.start < span.start) low = mid + 1;
      else high = mid;
    }
    let next = span.start;
    for (let i = low; i < inOrder.length && next <= span.end; i++) {
      const id = inOrder[i].id;
      if (id.start > next) break;
      if (!id.suffix && id.start === next) next++;
    }
    return next <= span.end ? next : undefined;
  };
  for (const { span, row } of openEntries) {
    const missing = firstMissing(span);
    if (missing !== undefined) {
      errors.push({ code: "E102", line: row.line, id: idText({ ...span, start: missing }), message: "Index ID has no body" });
    }
  }
  return pendingAdvice;
}

const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * How a row whose status belongs in the other table moves (first-run spec 3
 * §1). A row of several ids is split first (split keeps the row's E112 on
 * each piece). One id is reopened, or closed: with its merge target for the
 * merge status, with --no-criteria when its body records no criteria (W261's
 * predicate), else promoting the criteria its body records.
 */
function misplacedRowMove(ledger: Ledger, row: LedgerRow, id: string, to: TableKind): string {
  const width = row.ids.reduce((sum, span) => sum + span.end - span.start + 1, 0);
  if (width > 1) {
    return width > SPLIT_ID_LIMIT
      ? `the row holds ${width} ids, more than split takes (${SPLIT_ID_LIMIT}): split it by hand`
      : `the row holds several ids: split it first with issuemd split ${LEDGER} ${id}`;
  }
  const status = hintWord(row.status);
  if (to === "open") return `preview the move with issuemd reopen ${LEDGER} ${id} --status ${status} --dry-run`;
  if (row.status === ledger.statuses.defaults.merged) {
    return `preview the move with issuemd close ${LEDGER} ${id} --status ${status} --criteria ${hintWord(`${row.status} #N`)} --dry-run (N: the issue it merges into)`;
  }
  return `preview the move with issuemd close ${LEDGER} ${id} --status ${status}${bodyRecordsCriteria(ledger, id) ? "" : " --no-criteria"} --dry-run`;
}

/** The criteria an open issue's body records, as close promotes them: W261 reports their absence. */
function bodyCriteria(blocks: ReturnType<typeof labelBlocksIn>, offset: number) {
  const occurrences = criteriaOccurrencesFromLabelBlocks(blocks, offset);
  return { occurrences, text: criteriaTextFromOccurrences(occurrences) };
}

function bodyRecordsCriteria(ledger: Ledger, id: string): boolean {
  const [block] = bodyBlocksFor(ledger, id);
  if (!block) return false;
  const bodyLines = ledger.lines.slice(block.line - 1, block.end);
  const fenced = fencesOf(bodyLines).fenced;
  return !!bodyCriteria(labelBlocksIn(bodyLines, 2, bodyLines.length, fenced, visibilityOf(bodyLines, fenced)), block.line - 1).text;
}

function checkRows(ledger: Ledger, ids: Record<TableKind, IdSet>) {
  const { rows, errors, warnings } = ledger;
  for (const kind of ["open", "closed"] as const) {
    for (const row of rows[kind]) {
      const id = idText(row.ids[0]);
      const info = { line: row.line, id };
      const category = ledger.statuses.classOf.get(row.status);
      if (!PRIORITIES.includes(row.priority)) {
        warnings.push({ ...info, code: "W221", message: `Undeclared priority: ${row.priority} (expected P0–P3 or empty)` });
      }
      if (!category) warnings.push({ ...info, code: "W220", message: `Undeclared status: ${row.status}` });
      else if (category !== kind) errors.push({ ...info, code: "E112", message: `Status ${row.status} belongs in the ${category} table`, next: misplacedRowMove(ledger, row, id, category) });
      const progress = kind === "open" ? matchProgressCue(row.summary) : undefined;
      if (progress) {
        warnings.push({
          ...info,
          code: "W260",
          cue: progress.cue,
          column: progress.column,
          message: `Move progress text from the summary into the body (matched ${JSON.stringify(progress.cue)} at column ${progress.column})`,
        });
      }
      if (kind === "closed" && row.status === ledger.statuses.defaults.merged) {
        const target = mergeTargetOf(row, ledger.statuses.defaults.merged);
        if (!target || (!ids.open.has(target) && !ids.closed.has(target))) {
          warnings.push({ ...info, code: "W210", message: "Merge target is missing from the ledger" });
        }
      }
    }
  }
}

/**
 * `close --keep-body` archives a body under `## 附录` as a plain heading
 * `### #N <summary>（已关闭，正文保留）`. That keeps 附录 free of `Issue N:`
 * headings (E123) while still recording where the text came from. The archive
 * heading is the only way `check` can tell a kept body apart from prose, so it
 * is what W250 keys on. Fenced lookalikes are not data.
 */
/**
 * W292 (heading model D3, 2026-12-19): raw HTML that hides structural
 * headings from rendering. issuemd reads them as structure (only a code
 * fence quotes one), so the reader of the rendered file and every command
 * would otherwise disagree in silence. Comments are W262's.
 */
function checkRenderHiddenStructure(ledger: Ledger, masks: ReturnType<typeof archiveInventory>["masks"]) {
  const { lines, warnings } = ledger;
  for (const [at, heads] of renderHiddenStructure(lines, ledger.sections, masks).raw) {
    const them = heads.length === 1 ? "it" : "them";
    warnings.push({
      code: "W292", line: at + 1,
      message: `raw HTML block ${rawHtmlTag(masks.rawOpeners.get(at)!)} hides ${namedHeadings(lines, heads)} from rendering, but ${them === "it" ? "it is" : "they are"} still structure to issuemd. ` +
        `Quote examples in a code fence, or ${unhideStep(masks, { kind: "raw", at }, them, false)}`,
    });
  }
}

function checkAppendix(ledger: Ledger, limits: EffectiveLimits, file: string, companion: ArchiveInspection) {
  const { lines, warnings, rows } = ledger;
  const inventory = archiveInventory(ledger);
  const { appendices, archives, hiddenArchives, masks } = inventory;
  checkRenderHiddenStructure(ledger, masks);
  // A frame under a comment or raw HTML is a structural heading that W262/W292 name.
  for (const candidate of hiddenArchives.filter(({ mask }) => mask === "code fence")) {
    warnings.push({ code: "W269", line: candidate.line, id: candidate.id, message: hiddenArchiveReason(candidate) });
  }
  const isVisible = (line: number) => ledger.unfenced.has(line) && !masks.rawHtml[line - 1] && !masks.comments[line - 1];
  if (appendices.length > 1) {
    const next = duplicateSectionsNext(masks, renderHiddenStructure(lines, ledger.sections, masks), appendices);
    for (const appendix of appendices) warnings.push({
      code: "W266", line: appendix.line_start,
      message: `Duplicate ## ${appendix.title} heading (${appendices.length} found); resolve the ambiguity before reading the section or writing archives`,
      next,
    });
  }
  // The same judgement the archive writers refuse on (round 41 E1), so a
  // refused close always has a matching check line.
  // A structural 附录 that rendering hides is W262/W292's when they name it
  // (one report per cause); W266 keeps the fenced one and any other, so a
  // refused archive write always has a matching check line.
  const named = namedHiddenHeadings(ledger);
  for (const line of hiddenAppendixHeadings(ledger).filter((line) => masks.fenced[line - 1] || !named.has(line))) warnings.push({
    code: "W266", line,
    message: `${hiddenAppendixReason(ledger, line, false)}; archive writes refuse until it is moved out or removed`,
  });
  const archiveByLine = new Map(archives.map((archive) => [archive.section.line_start, archive] as const));
  const pruneFacts = archives.length > 0 ? archivePruneFacts(ledger, inventory) : undefined;
  const locate = (section: (typeof archives)[number]["section"]) => pruneFacts!.locate(section);
  const single = (kind: TableKind, id: string) => pruneFacts
    ? (kind === "open" ? pruneFacts.singleOpen : pruneFacts.singleClosed).get(id)
    : rows[kind].find((row) => row.ids.length === 1 && idText(row.ids[0]) === id);
  let reservedInRange: ReturnType<typeof keptReservationLosses> | undefined;
  const assessments = new Map<string, { command: string; ownerLine?: number; multi?: boolean }>();
  const assess = (id: string) => {
    const cached = assessments.get(id);
    if (cached) return cached;
    const plan = prunableArchive(ledger, id, true, pruneFacts);
    const target = plan.target;
    const ownerLine = target?.closedRowLine ?? pruneFacts?.owners.get(id)?.sole?.line;
    const blocked = companion.keptBlocker?.(id);
    const overlap = target?.needsSplit && pruneFacts?.overlaps.has(target.closedRowLine);
    const reservation = target && !target.needsSplit && !blocked && companion.absentReservation &&
      (reservedInRange ??= keptReservationLosses(ledger, companion.absentReservation))(target.start, target.end);
    const result = { ownerLine, multi: target?.needsSplit,
      command: plan.refusal ? `cannot prune: ${plan.refusal.reason}`
        : overlap ? "review the overlapping row ownership before splitting"
        : reservation ? `review the reserved reference ${reservation.id} at L${reservation.line} before moving`
        : keptBodyAdvice(file, id, { needsSplit: target?.needsSplit, blocked }) };
    assessments.set(id, result);
    return result;
  };
  const seen = new Map<string, number>();
  const duplicate = (line: number, id: string, archive: boolean) => {
    const copies = (seen.get(id) ?? 0) + 1;
    seen.set(id, copies);
    const others = copies - 1 + (single("open", id) ? 1 : 0);
    if (others > 0 && (!archive || copies > 1)) {
      warnings.push({ code: "W253", line, id, message: `Another copy of this issue's body already exists (body, archive or escaped copy in ${sectionName(ledger, "appendix")})` });
    }
  };
  for (const appendix of appendices) {
    const appendixLines = lines.slice(appendix.line_start, appendix.line_end);
    const ignored = ignoredFenceLines(lines, masks, appendix.line_start + 1, appendixLines.length);
    for (const { section } of archives.filter(({ appendix: owner }) => owner.line_start === appendix.line_start)) {
      const located = locate(section);
      if (!located.range || located.range.version === "legacy") continue;
      for (let line = section.line_start; line <= located.range.framingEnd; line++) {
        ignored[line - appendix.line_start - 1] = true;
      }
    }
    const unclosedFence = structuralFences(appendixLines, ignored).unclosed;
    if (unclosedFence) warnings.push({
      code: "W270", line: appendix.line_start + unclosedFence.line,
      message: "Unclosed fenced code block; close the fence before modifying this appendix section",
    });
  }
  for (const appendix of appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) {
      if (!isVisible(line)) continue;
      const escaped = /^\\#{1,6}[ \t]+Issue[ \t]+(\d+[a-z]?)[ \t]*:/.exec(lines[line - 1]);
      if (escaped) duplicate(line, escaped[1], false);
      const archive = archiveByLine.get(line);
      if (!archive) continue;
      const match = ARCHIVE_HEADING.exec(lines[line - 1]);
      if (!match) continue;
      const id = archive.id;
      const summary = match[2]!;
      duplicate(line, id, true);
      // prune needs a closed *singleton* row; on a row that holds several ids
      // (a list or a `7–9` range) the default advice is a guaranteed failure,
      // so point at split first (dogfood #193).
      const { command, ownerLine, multi } = assess(id);
      const closedRow = single("closed", id);
      const at = closedRow ? ` (closed row L${closedRow.line})` : "";
      const appendixName = sectionName(ledger, "appendix");
      const fact = multi ? `Issue body kept in ${appendixName}; the closed row L${ownerLine} holds several ids`
        : `Issue body kept in ${appendixName}${command.startsWith("cannot prune:") ? "" : " by close --keep-body"}${at}`;
      const warning = { code: "W250", line, id, message: `${fact}${multi ? " — " : "; "}${command}`, [KEPT_BODY_FACT]: fact };
      warnings.push(warning);
      const located = locate(archive.section);
      if (located.refusal?.recognized) warnings.push({
        code: "W269", line: located.refusal.line, id,
        message: `Malformed kept-body archive: ${located.refusal.reason}`,
      });
      if (located.range) {
        const range = located.range;
        checkBodySize(lines, range.start - 1, range.end, limits, id, warnings, line, "Archived body", range.finalNewline);
      }
      if (closedRow && foldWhitespace(closedRow.summary) !== foldWhitespace(unescapeCell(summary))) {
        warnings.push({
          code: "W251", line, id, message: "Archive heading summary differs from the closed table",
          expected: closedRow.summary, actual: summary,
        });
      }
      if (single("open", id)) {
        warnings.push({ code: "W252", line, id, message: "Archive kept for an issue that is open again; reopen normally restores it" });
      }
    }
  }
  // W272 (dogfood #115): make archive volume visible. W202 can be silenced by
  // backticking hashes; the archived-body share cannot, so a ledger that keeps
  // growing is reported rather than only "0 errors". Advisory (never --strict).
  let archivedLines = 0;
  const blocks: { id: string; lines: number; bytes: number; archiveLine: number }[] = [];
  for (const { section, id } of archives) {
    const located = locate(section);
    if (!located.range) continue;
    const count = located.range.end - located.range.start + 1;
    archivedLines += count;
    // Payload bytes as written (LF-joined plus each line's newline).
    blocks.push({ id, archiveLine: section.line_start, lines: count, bytes: Buffer.byteLength(lines.slice(located.range.start - 1, located.range.end).join("\n"), "utf8") + count });
  }
  if (archivedLines > 0 && (archivedLines >= 500 || archivedLines * 5 > lines.length)) {
    const first = archives[0]?.section.line_start;
    const detail = `${archivedLines} of ${lines.length} lines`;
    // Name the blocks worth moving (round 37, dogfood #193): "N lines" alone
    // left the reader to find them by hand.
    const top = 5;
    const largest = [...blocks].sort((left, right) => right.lines - left.lines || right.bytes - left.bytes);
    const listed = largest.slice(0, top).map(({ id, lines: count, bytes, archiveLine }) => {
      const { command, ownerLine } = assess(id);
      const location = `${ownerLine == null ? "no closed row" : `closed row L${ownerLine}`}, archive L${archiveLine}`;
      return { fact: `#${id} (${count} lines, ${bytes} bytes; ${location})`, command };
    });
    const rest = largest.length > top ? ` and ${largest.length - top} more` : "";
    const head = `Archived bodies hold ${detail}; largest: `;
    const warning = { code: "W272", line: first ?? 1,
      message: `${head}${listed.map(({ fact, command }) => `${fact}: ${command}`).join("; ")}${rest}`,
      [KEPT_BODY_FACT]: `${head}${listed.map(({ fact }) => fact).join("; ")}${rest}`,
    };
    warnings.push(warning);
  }
}

function checkGuide(ledger: Ledger) {
  const { lines, sections, warnings } = ledger;
  const guide = sections.find((section) => section.role === "guide");
  if (!guide) return;
  const headings = new Set(sections.map(({ level, title }) => `${"#".repeat(level)} ${title}`));
  // Inside the controlled block `sync --guide` rewrites the row; outside it the
  // sentence is user prose and only a hand edit can fix it (dogfood #160).
  const pair = guideMarkerPair(lines, guide);
  const masks = archiveMasks(lines);
  const from = guide.line_start;
  const prose = lines.slice(from, guide.line_end);
  const masked = prose.map((_, index) => {
    const at = from + index;
    // An inline tag can protect a metadata example without hiding adjacent prose.
    return !!(masks.fenced[at] || masks.comments[at] || (masks.rawHtml[at] && !masks.inlineTagLines.has(at)) ||
      masks.indentedCode.has(at) || masks.nestedComments.has(at) || masks.nestedFences.has(at));
  });
  const text = prose.map((line, index) => masked[index] ? "" : blankComments(blankHtmlTags(line), true));
  for (const [index, spans] of sameLineCodeRangesInDocument(text, masked)) {
    const line = from + index + 1;
    for (const [start, end] of spans) {
      const match = /^(`+)(#{1,6} [^`]+)\1$/.exec(text[index]!.slice(start, end));
      if (!match || headings.has(match[2])) continue;
      // A whole-table rewrite replaces every controlled row, so a reference
      // there is removed by `sync --guide`; anything outside the markers is
      // user prose that only a hand edit can fix.
      const inside = pair != null && line - 1 > pair.begin && line - 1 < pair.end;
      const next = inside
        ? `this row is inside the controlled guide block; run 'issuemd sync ${LEDGER} --guide' to rewrite it`
        : "this line is outside the controlled guide block, so 'sync --guide' will not touch it; edit it by hand (correct the name or restore the section)";
      warnings.push({ code: "W203", line, message: `Guide refers to missing heading: ${match[2]}. ${next}` });
    }
  }
}

/**
 * Normalised summary for duplicate detection: width and case folded, and every
 * whitespace character removed. A retried `new` almost always retypes the
 * title (`导出 CSV 丢空行` / `导出CSV丢空行`); folding spaces to one space let
 * those slips through (case 65). Chinese titles never carry meaning in a
 * space, and an English title written without its spaces is not a different
 * issue, so dropping them is the honest equivalence class.
 */
export const summaryKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");

/**
 * Two rows with the same summary are almost always one issue recorded twice
 * (a retried `new`, two agents filing the same thing). `new` cannot know, so
 * `check` makes the duplicate visible instead of letting it pass (W212).
 */
function checkDuplicateSummaries(ledger: Ledger) {
  const seen = new Map<string, LedgerRow>();
  // Open rows only: a duplicate that was closed (并入, 撤回…) is resolved,
  // and closed history legitimately repeats summaries.
  for (const row of [...ledger.rows.open].sort((a, b) => a.line - b.line)) {
    if (row.ids.length !== 1 || row.ids[0].start !== row.ids[0].end) continue;
    const key = summaryKey(row.summary);
    if (key === "") continue;
    const first = seen.get(key);
    if (!first) {
      seen.set(key, row);
      continue;
    }
    ledger.warnings.push({
      code: "W212", line: row.line, id: idText(row.ids[0]),
      message: `Same summary as #${idText(first.ids[0])}: possibly a duplicate issue`,
    });
  }
}

/**
 * A controlled `<!-- issuemd:kind[:vN] … -->` metadata line the tool writes
 * itself (criteria-items and close-note frames, high-water, limits, kept-body
 * envelopes). Its hex payloads — record fingerprints especially — are tool
 * data, not author-pinned commits, so W202 must not flag them (dogfood #27).
 * A comment with visible text beside it is not metadata and stays covered.
 */
const ISSUEMD_METADATA = /^ {0,3}<!-- issuemd:(?:[a-z][a-z0-9-]*(?::[a-z0-9-]+)*|expunged-to:)[ \t][^>]*-->[ \t]*$/;
function isIssuemdMetadataLine(line: string): boolean {
  return ISSUEMD_METADATA.test(line);
}

function checkHashes(ledger: Ledger, file: string, verify: boolean) {
  // Where a hash is *meant* to be: the closed table's 判据 column records the
  // commit that closed an issue (GLOSSARY: "a test count, a commit, …").
  // Those are verified by --verify-commits but are not "pinned" (W202).
  const closedLines = new Set(ledger.rows.closed.map((row) => row.line));
  const lastCellRange = (line: string): [number, number] => {
    const trimmed = line.trimEnd();
    const end = trimmed.endsWith("|") ? trimmed.length - 1 : trimmed.length;
    let start = end - 1;
    while (start >= 0 && !(trimmed[start] === "|" && trimmed[start - 1] !== "\\")) start--;
    return [start + 1, end];
  };
  const verification = new Map<string, { line: number; pinned: boolean }>();
  const fullFences = fencedLines(ledger.lines, true);
  const sourceFences = structuralFences(ledger.lines).fenced;
  const multilineCode = multilineInlineCodeRanges(ledger.lines, sourceFences);
  const verificationCode = !verify || sourceFences === fullFences ? multilineCode : multilineInlineCodeRanges(ledger.lines, fullFences);
  const archivePayloadLines = closeNoteProtectedLines(ledger);
  const inventory = archiveInventory(ledger);
  for (const { section } of inventory.archives) {
    const range = archivePayloadRange(ledger, section, fullFences);
    if (!range) continue;
    for (let line = range.start; line <= range.end; line++) archivePayloadLines.add(line);
  }
  const openIds = new IdSet(ledger.rows.open.flatMap((row) => row.ids));
  const closedIds = new IdSet(ledger.rows.closed.flatMap((row) => row.ids));
  const bodyOwners: { start: number; end: number; id: string }[] = [];
  for (const block of bodyBlocks(ledger)) {
    const id = idText(block.id);
    if (!openIds.has(block.id) || closedIds.has(block.id)) continue;
    bodyOwners.push({ start: block.line, end: block.end, id });
  }
  let bodyOwnerIndex = 0;
  // W240 verifies hashes in list-item fences (spec §6, W202 row); only a
  // top-level fence (the margin-free scan) is out of its scope.
  const topLevelFenced = scanFences(ledger.lines, false).fenced;
  ledger.lines.forEach((source, index) => {
    const lineNo = index + 1;
    const verifyHere = verify && !topLevelFenced[index];
    const reportHere = !sourceFences[index];
    if (!verifyHere && !reportHere) return;
    // A closed row's record pointer digest is tool data, not a commit (#385).
    const line = closedLines.has(lineNo) ? maskRecordPointers(source) : source;
    // A lost-record line's sha prefix and section key are tool data (round 41 E3).
    if (isIssuemdMetadataLine(line) || LOST_RECORD.test(line)) return;
    const codeRanges = inlineCodeFacts(line, multilineCode.get(index)).ranges;
    const verificationRanges = !verifyHere || verificationCode === multilineCode ? codeRanges : inlineCodeFacts(line, verificationCode.get(index)).ranges;
    const criteriaRange = closedLines.has(lineNo) ? lastCellRange(line) : undefined;
    for (const span of hashSpans(line)) {
      const literal = (ranges: typeof codeRanges) => ranges.some(([start, end]) => span.start > start && span.start < end) ||
        (criteriaRange != null && span.start >= criteriaRange[0] && span.end <= criteriaRange[1]);
      const inMultiline = (ranges: typeof multilineCode) =>
        (ranges.get(index) ?? []).some(([start, end]) => span.start >= start && span.end <= end);
      if (verifyHere) {
        const pinned = !literal(verificationRanges) && !inMultiline(verificationCode);
        const known = verification.get(span.hash);
        if (!known || (pinned && !known.pinned)) verification.set(span.hash, { line: lineNo, pinned });
      }
      if (!reportHere || literal(codeRanges) || inMultiline(multilineCode) || inventory.masks.nestedFences.has(index) || inventory.masks.indentedCode.has(index) ||
          inventory.masks.nestedComments.has(index) || archivePayloadLines.has(lineNo) || hashInsideIdentifier(line, span)) continue;
      const column = Array.from(line.slice(0, span.start)).length + 1;
      while (bodyOwnerIndex < bodyOwners.length && lineNo > bodyOwners[bodyOwnerIndex]!.end) bodyOwnerIndex++;
      const bodyOwner = bodyOwners[bodyOwnerIndex];
      const id = bodyOwner && lineNo > bodyOwner.start && lineNo <= bodyOwner.end ? bodyOwner.id : undefined;
      const warning: Diagnostic = { code: "W202", line: lineNo, column, ...(id ? { id } : {}),
        message: `Possible pinned commit hash: ${span.hash}` };
      diagnosticHashSpans.set(warning, span);
      ledger.warnings.push(warning);
    }
  });
  if (!verify || verification.size === 0) return;
  const hashesToCheck = [...verification.keys()];
  const cwd = file === "-" ? process.cwd() : dirname(resolve(file));
  // rev-parse uses the same exit status for a non-repository and real errors.
  // Classify its diagnostic in a known locale without changing the caller's.
  const env = { ...process.env, LC_ALL: "C", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
  const repository = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd, encoding: "utf8", env,
  });
  if (repository.error) throw new Error(`git rev-parse could not inspect the ledger directory: ${repository.error.message}`);
  if (repository.status !== 0 || repository.stdout.trim() !== "true") {
    const undiscovered = /^fatal: not a git repository \((?:or any of the parent directories\): \.git|or any parent up to mount point [^\r\n]+\))\r?$/m;
    if (repository.status !== 0 && !undiscovered.test(repository.stderr)) {
      throw new Error("git rev-parse could not determine whether the ledger directory is a Git worktree");
    }
    const firstLine = verification.get(hashesToCheck[0]!)!.line;
    ledger.warnings.push({
      code: "W263",
      line: firstLine,
      message: "Commit verification skipped: the ledger directory is not a Git repository",
    });
    return;
  }
  const result = spawnSync("git", ["cat-file", "--batch-check=%(objecttype)"], {
    cwd,
    input: hashesToCheck.map((hash) => `${hash}^{commit}\n`).join(""),
    encoding: "utf8", env,
  });
  if (result.status !== 0) throw new Error("git cat-file could not verify commits in the ledger directory");
  const objects = result.stdout.split(/\r?\n/);
  for (const [index, hash] of hashesToCheck.entries()) {
    if (objects[index] !== "commit") {
      ledger.warnings.push({ code: "W240", line: verification.get(hash)!.line, message: `Commit not found: ${hash}` });
    }
  }
}

const openId = (ledger: Ledger, id: string) => rowHolding(ledger.rows.open, id) !== undefined;

/** W278: a record pointer the ledger alone can tell is misplaced (#385). */
function checkRecordRows(ledger: Ledger) {
  for (const row of ledger.rows.closed) {
    const record = row.record;
    if (!record) continue;
    const at = (message: string) => ledger.warnings.push({ code: "W278", id: record.id, line: row.line, message });
    if (!singleRecordRow(row)) at(`closed row L${row.line} (${row.ids.map(idText).join(", ")}) holds several ids but carries a record pointer for #${record.id}; records belong to single-id rows`);
    else if (idText(row.ids[0]!) !== record.id) at(`#${idText(row.ids[0]!)}'s closed row carries the record pointer of #${record.id}`);
    else if (record.count > 1) at(`#${record.id}'s criteria cell holds ${record.count} record pointers; the last one is read`);
  }
}

/** W278: a closed cell ending in （全文已外移） with no criteria pointer (round 37 §6.3). */
function checkMovedCriteriaCells(ledger: Ledger) {
  const { warnings } = ledger;
  // A closed cell that says its text moved needs the pointer that leads to
  // the frame; without it reads give no criteria and reopen refuses (§6.3).
  const criteriaPointers = archivedCriteriaPointers(ledger);
  const appendixName = sectionName(ledger, "appendix");
  for (const row of ledger.rows.closed) {
    // A record carries the criteria frame; checkRecordFrames proves it.
    if (row.record) continue;
    if (!hasMovedSuffix(row.criteria)) continue;
    const single = row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;
    const id = idText(row.ids[0]!);
    if (single && criteriaPointers.has(id)) continue;
    warnings.push({
      code: "W278", id, line: row.line,
      message: `#${row.ids.map(idText).join(", ")}'s criteria cell ends with ${movedSuffixOf(row.criteria)!.movedSuffix} but ${appendixName} has no criteria pointer for it, so the full criteria cannot be read and reopen refuses. ` +
        `Put the \`<!-- issuemd:archived kind=criteria key=${id} sha256=… -->\` line back in ${appendixName} (for example from git), or rewrite the cell: issuemd close ${LEDGER} ${id} --criteria "TEXT"`,
    });
  }
}

type EvidenceFrameSource<F extends FrameHeader> = Pick<CheckFrameSource, "problem"> & {
  frames: readonly F[];
  load(frame: F, retention?: "transient"): readonly string[] | undefined;
};

export function unlinkedEvidence<F extends FrameHeader>(ledger: Ledger, file: string, archive?: ArchiveCheckRead, source?: EvidenceFrameSource<F>) {
  return evidenceAnchorsWithoutMentions(ledger, () => evidenceReachableBodies(ledger, archive, source), file === "-" ? undefined : basename(file));
}

function checkEvidenceEntries(ledger: Ledger, file: string, archive?: ArchiveCheckRead, source?: CheckFrameSource) {
  const missing = unlinkedEvidence(ledger, file, archive, source);
  if (missing.length === 0) return;
  const blocks = bodyBlocks(ledger);
  const { appendices } = archiveInventory(ledger);
  let at = 0;
  for (const { anchor, line, archived } of missing) {
    while (blocks[at] && blocks[at]!.end < line) at++;
    const owner = blocks[at];
    const id = owner && owner.line <= line ? idText(owner.id) : undefined;
    const appendixId = !archived && appendices.some((section) => section.line_start < line && line <= section.line_end)
      ? /^issuemd-evidence-(\d+)$/.exec(anchor)?.[1]
      : undefined;
    const target = appendixId === undefined ? undefined : parseId(appendixId);
    const matches = target && idText(target) === appendixId
      ? ledger.rows.open.filter((row) => row.ids.some((span) => spanCovers(span, target)))
      : [];
    const spans = matches[0]?.ids;
    const writable = matches.length === 1 && spans?.length === 1 && spans[0]!.start === spans[0]!.end;
    const advice = writable && file !== "-"
      ? `append one with: issuemd body ${LEDGER} ${appendixId} --append --body-file -`
      : "move the definition back into its issue body, or re-link it by hand";
    ledger.warnings.push({
      code: "W289", line, ...(id === undefined ? {} : { id }),
      message: `moved evidence #${anchor} has no link in the ledger; ${advice}`,
    });
  }
}

/** Only body frames reachable through a live, unambiguous pointer supply evidence text. */
function evidenceReachableBodies<F extends FrameHeader>(ledger: Ledger, archive: ArchiveCheckRead | undefined, source?: EvidenceFrameSource<F>) {
  if (source && source.problem === undefined) return reachableBodies(ledger, source.frames, (frame) => source.load(frame, "transient"));
  if (archive?.parsed && !archive.problem) return reachableBodies(ledger, archive.parsed.frames, (frame) => frame.payload);
  return [];
}

function* reachableBodies<F extends FrameHeader>(ledger: Ledger, frames: readonly F[], load: (frame: F) => readonly string[] | undefined): Iterable<{ lines: string[]; pointerLine: number }> {
  const find = indexFrameLookup({ frames });
  for (const { kind, id, sha16, line } of archivedPointers(ledger)) {
    if (kind !== "body") continue;
    const found = find(kind, id, sha16);
    if (!("frame" in found)) continue;
    const payload = load(found.frame);
    if (payload) yield { lines: [...payload], pointerLine: line };
  }
}

/**
 * The W278 findings that need only the ledger (round 37 spec §7, §15.1), so
 * `check -` and the write gate see them too: an in-place marker repeated, an
 * evidence marker outside its own open body, a criteria pointer on an open id,
 * a marker without its label line, a moved-criteria cell without its pointer.
 */
function checkArchiveMarkers(ledger: Ledger, openIds: IdSet) {
  const { warnings } = ledger;
  const words = ledgerVocabulary(ledger.lines);
  checkMovedCriteriaCells(ledger);
  checkRecordRows(ledger);
  if (!ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived "))) return;
  // Evidence and section markers may repeat per key (one per moved run);
  // only the same (kind, key, sha16) twice is a duplicate (§15.1). Markers
  // frozen in a kept body are that body's text, not live markers.
  const inPlace = new Map<string, ReturnType<typeof inPlaceMarkers>>();
  for (const marker of inPlaceMarkers(ledger)) {
    if (marker.inKeptBody) continue;
    const group = `${marker.kind}\0${marker.id}\0${marker.sha16}`;
    const entries = inPlace.get(group);
    if (entries === undefined) inPlace.set(group, [marker]);
    else entries.push(marker);
  }
  for (const own of inPlace.values()) {
    if (own.length < 2) continue;
    const { kind, id, sha16, line } = own[0]!;
    warnings.push({
      code: "W278", line, ...(kind === "section" ? {} : { id }),
      message: `${kind} marker ${kind === "section" ? id : `#${id}`} sha256 ${sha16} appears ${own.length} times (${own.map(({ line: at }) => `L${at}`).join(", ")}); each moved run has its own frame, so keep one`,
    });
  }
  // A marker is half of a pointer block (§4.1, §4.2): without its
  // `**外移记录[ k]**` line above it, show --archived, read --archived and
  // --from-archive refuse it, so the moved text has no way back.
  // A stray or misplaced marker is reported once, below, for where it sits.
  const legacySections = legacySectionInventory(ledger).byLine;
  const elsewhere = new Set(strayEvidenceMarkers(ledger).map(({ line }) => line));
  const pointerLabels = inPlacePointerLabels(ledger);
  for (const { kind, id, sha16, line, inKeptBody } of inPlaceMarkers(ledger)) {
    if (inKeptBody || (kind !== "evidence" && kind !== "section")) continue;
    const section = legacySections.get(line);
    if (kind === "section" ? section?.misplaced || section?.labelLine !== undefined : elsewhere.has(line) || pointerLabels.has(line)) continue;
    const who = kind === "section" ? id : `#${id}`;
    const exit = kind === "section" ? "read --archived and section --from-archive" : "show --archived and body --from-archive";
    warnings.push({
      code: "W278", line, ...(kind === "section" ? {} : { id }),
      message: `${kind} marker ${who} sha256 ${sha16} has no **${words.pointer}** line directly above it; ${exit} cannot use it until it does. ` +
        `Put the label line back by hand right above the marker (\`${labelLine(words, words.pointer, "…")}\`, or \`${labelLine(words, `${words.pointer} k`, "…")}\` when there are several)`,
    });
  }
  // A section marker belongs right under the heading it was moved from
  // (§4.2): `section --from-archive` and `read --archived` find it by its
  // position, never under a ledger section or outside any section.
  for (const { line, key: id, sha16, owner, misplaced } of legacySections.values()) {
    if (!misplaced) continue;
    warnings.push({
      code: "W278", line,
      message: `section marker ${id} sha256 ${sha16} sits ${owner ? `under '${"#".repeat(owner.level)} ${owner.title}', a ledger section` : "outside any section"}; ` +
        `a section marker must follow the heading of the section it was moved from. Move the **${words.pointer}** line and the marker back under that heading by hand`,
    });
  }
  // `body --from-archive` and `show --archived` read only the open body's own
  // markers; anywhere else the moved text has no way back.
  for (const { id, sha16, line, owner } of strayEvidenceMarkers(ledger)) {
    const where = owner === undefined ? "outside any issue body" : owner === id ? `in #${id}'s body, which is not open` : `in #${owner}'s body`;
    warnings.push({
      code: "W278", id, line,
      message: `evidence marker for #${id} (sha256 ${sha16}) sits ${where}; only a marker inside #${id}'s own open body can be read back or restored ` +
        `(show --archived, body --from-archive). Move the **${words.pointer}** line and the marker back into that body by hand`,
    });
  }
  for (const pointer of archivedPointers(ledger)) {
    if (pointer.kind !== "criteria") continue;
    const id = parseId(pointer.id);
    if (id === undefined || !openIds.has(id)) continue;
    warnings.push({
      code: "W278", id: pointer.id, line: pointer.line,
      message: `#${pointer.id} is open but ${sectionName(ledger, "appendix")} has a criteria archive pointer for it (frame sha256 ${pointer.sha16}); criteria move out only from a closed row — restore the cell by hand or remove the pointer`,
    });
  }
}

/** Legacy misplaced markers used by archive-lost recovery. */
export function misplacedSectionMarkers(ledger: Ledger) {
  return [...legacySectionInventory(ledger).byLine.values()]
    .filter(({ misplaced }) => misplaced);
}

/** Identity of an archive frame listed by check (W279/W288). */
type OrphanFrame = { kind: string; key: string; sha16: string; sha256?: string; title?: string; frameLine?: number; code?: "W279" };

type FrameDiagnostics = { orphanFrames: OrphanFrame[]; unclaimedFrames?: OrphanFrame[];
  retiredSections?: { line: number; title: string; key: string; sha256: string; restoreProblem?: string }[] };

/** W279 keeps its archived-body exemptions; W288 checks text on the live ledger only. */
function frameDiagnostics(ledger: Ledger, source: CheckFrameSource, out: FrameDiagnostics, retired: ReadonlySet<string>): FrameDiagnostics {
  const frames = source.frames;
  const unclaimed = out.unclaimedFrames;
  if (frames.length === 0) return out;
  const named = source.claims(ledger);
  let bodies: Map<string, ReturnType<typeof bodyBlocks>[number] | null> | undefined;
  const bodyHashes = new Map<string, string>();
  const streaming = isStreamingSource(source);
  const equalsOpenBody = (frame: FrameHeader) => {
    if (!bodies) {
      bodies = new Map();
      for (const body of bodyBlocks(ledger)) {
        const key = idText(body.id);
        bodies.set(key, bodies.has(key) ? null : body);
      }
    }
    const body = bodies.get(frame.key);
    if (!body || !openId(ledger, frame.key)) return false;
    // Default close archives exactly the lines after the issue heading.
    if (body.end - body.line !== frame.end - frame.line - 4) return false;
    if (!streaming) {
      // A caller-supplied ParsedArchive may hold payload text that no longer
      // matches its sha, and programmatic text can contain lone surrogates.
      // Compare the actual lines, as before.
      const payload = source.load(frame, "transient");
      return !!payload && payload.every((line, at) => ledger.lines[body.line + at] === line);
    }
    // The streamed scan verified this frame's payload against its sha; the
    // ledger lines are decoded from disk, so equal hashes mean equal lines.
    let sha = bodyHashes.get(frame.key);
    if (sha === undefined) {
      sha = payloadSha(ledger.lines.slice(body.line, body.end));
      bodyHashes.set(frame.key, sha);
    }
    return sha === frame.sha256;
  };
  const closedRow = (id: string) => rowHolding(ledger.rows.closed, id);
  // Expunge takes the pointers out on purpose and leaves frames as history.
  const expunged = expungedIds(ledger).ids;
  let live: IdSet | undefined;
  const namedOrRetired = ({ kind, key, sha256 }: FrameHeader): boolean => {
    if (kind === "section" && retired.has(sectionFrameIdentity({ key, sha256 }))) return true;
    if (named.has(`${kind}\0${key}\0${sha256.slice(0, 16)}`)) return true;
    // Body frames use equalsOpenBody below, not the retired-ID test.
    if (kind === "body" || kind === "section") return false;
    const owner = frameIssueId(kind, key);
    if (!owner || !expunged.has(retirementId(owner))) return false;
    live ??= new IdSet([...ledger.rows.open, ...ledger.rows.closed].flatMap(({ ids }) => ids));
    return !live.has(singletonSpan(owner));
  };
  const known = ({ kind }: FrameHeader) => FRAME_KINDS.some((supported) => supported === kind);
  // Exclude claimed/retired frames before building any payload index. Keep
  // original order for the public orphan / unclaimed reports.
  const candidates = frames.filter((frame) => known(frame) && !namedOrRetired(frame));
  const payloads = new Map<FrameHeader, readonly string[]>();
  for (const frame of candidates) {
    if (frame.kind === "body" || frame.kind === "criteria" || frame.kind === "record") continue;
    const payload = source.load(frame);
    if (payload !== undefined) payloads.set(frame, payload);
  }
  // A backup can exempt any unclaimed non-body payload. Only read backups
  // if some payload still needs checking, and release each before the next.
  function* backups() {
    for (const frame of frames) {
      if (frame.kind !== "body") continue;
      const payload = source.load(frame, "transient");
      if (payload !== undefined) yield payload;
    }
  }
  const { inLedger, inBackup } = matchArchivePayloads([...payloads.values()], ledger.lines, backups());
  // Only an id's newest criteria frame is eligible for W279.
  const newestCriteria = new Map<string, string>();
  for (const frame of frames) if (frame.kind === "criteria") newestCriteria.set(frame.key, frame.sha256);
  for (const frame of candidates) {
    const { kind, key, sha256 } = frame;
    const sha16 = sha256.slice(0, 16);
    const info = { kind, key, sha16 };
    if (kind === "body") {
      if (unclaimed && equalsOpenBody(frame)) unclaimed.push(info);
      continue;
    }
    if (kind === "record") {
      // An id's records are its history (each collapse writes a complete new
      // one); a missing row pointer is W278 (checkRecordFrames), not an orphan.
      if (openId(ledger, key) || closedRow(key)) continue;
    } else if (kind === "criteria") {
      if (newestCriteria.get(key) !== sha256 || openId(ledger, key)) continue;
      // A changed cell is an orphan unless it actually restored the items.
      const row = closedRow(key);
      const cell = row?.criteria ?? "";
      if (row && !hasMovedSuffix(cell)) {
        const archived = criteriaFramePayload(source.load(frame, "transient")!, key);
        const record = criteriaItemsRecordFor(inventoryCriteriaItemsRecords(ledger), key, cell);
        if (sameCriteriaItems(criteriaItemsOf(archived.cell, archived.record), criteriaItemsOf(cell, record?.items))) continue;
      }
    } else {
      const payload = payloads.get(frame)!;
      if (inLedger.has(payload)) {
        unclaimed?.push(info);
        continue;
      }
      if (inBackup.has(payload)) continue;
    }
    if (kind === "section") {
      const title = sectionFrameTitle(frame.heading);
      out.orphanFrames.push({ ...info, sha256, ...(title === undefined ? {} : { title }), frameLine: frame.line, code: "W279" });
    } else out.orphanFrames.push(info);
  }
  return out;
}

/**
 * W278 for closed-issue records (#385): the row pointer must lead to exactly
 * one canonical record whose members all exist; a closed row that lost its
 * pointer while the archive still holds a record for it (a hand edit, an
 * older writer) is reported too, since its history would otherwise read as
 * empty. Ledger-only shape problems are in checkRecordRows.
 */
type ArchiveDependencySource = Pick<CheckFrameSource, "frames" | "identities" | "load" | "encoding" | "problems" | "tornTail">;
type ArchiveSearchCoverage = { incomplete: boolean; skipped: boolean; stdin: boolean };

function checkRecordFrames(
  ledger: Ledger, archive: ArchiveCheckRead, facts: ArchiveDependencySource | undefined,
  find: ((kind: string, key: string, sha16: string) => ReturnType<ReturnType<typeof indexFrameLookup>>) | undefined,
  unreachable: (line: number, id: string) => void, recordCriteria?: Map<string, boolean>, search?: ArchiveSearchCoverage,
): void {
  const { warnings } = ledger;
  const name = archive.name ?? "the archive file";
  const recorded = ledger.rows.closed.filter((row) => row.record && singleRecordRow(row));
  // A closed row without a pointer is not flagged even when the archive has
  // an older record for its id: reopen and a later close leave exactly that
  // (the record is history of the earlier closure; review 2026-12-18).
  const mixed = !search && recorded.length > 0 ? new Set(recordsWithLegacyAttachments(ledger)) : new Set<string>();
  for (const row of recorded) {
    const id = row.record!.id;
    if (!find || !facts) { unreachable(row.line, id); continue; }
    const w278 = (message: string) => {
      if (search) search.incomplete = true;
      warnings.push({ code: "W278", id, line: row.line, message });
    };
    const resolved = resolveRecordFrames(id, row.record!.sha16, (kind, key, sha) => {
      const match = find(kind, key, sha);
      return "ambiguous" in match ? { ambiguous: match.ambiguous.length } : match;
    }, (frame) => facts.load(frame as FrameHeader, "transient"));
    if ("missing" in resolved) { w278(`#${id}'s record pointer names no record frame with sha256 ${row.record!.sha16} in ${name}; its archived history is unreachable`); continue; }
    if ("ambiguous" in resolved) { w278(`#${id}'s record pointer sha256 ${row.record!.sha16} matches ${resolved.ambiguous} record frames in ${name}`); continue; }
    if ("problem" in resolved) { w278(`#${id}'s record frame in ${name} is not valid: ${resolved.problem}`); continue; }
    const { members, unresolved } = resolved;
    recordCriteria?.set(id, members.some(({ kind }) => kind === "criteria"));
    for (const { member, count } of unresolved) {
      if (count === 0) w278(`#${id}'s record names a ${member.kind} frame ${member.key} sha256 ${member.sha16} that ${name} does not hold`);
      else w278(`#${id}'s record member ${member.kind} ${member.key} sha256 ${member.sha16} matches ${count} frames in ${name}`);
    }
    // The merge reads the record, so it is advised only once the record reads
    // whole, and only as the merge itself (run dry) would do it (#411, #414).
    if (mixed.has(id) && unresolved.length === 0) {
      w278(`#${id} has a closed record and also close notes or pointers in ${sectionName(ledger, "appendix")}; an older issuemd, which cannot see records, or a hand edit added them, ` +
        `and writes on #${id} refuse until they are merged; ${mixedRecordAdvice(id, mergeBlocker(ledger.lines, id, members, undefined, ledger), LEDGER)}`);
    }
  }
}

/**
 * W277: the archive file itself is damaged or not this ledger's. W278: a
 * pointer in 附录 or an in-place marker does not lead to exactly one frame —
 * the only signal that moved text is gone (spec §9, round 37 §7). W279: one
 * advisory summary of frames nothing leads to. All are reported against the
 * ledger line they concern; archive-file lines are named in the message.
 */
function checkArchiveFile(ledger: Ledger, ids: { open: IdSet; closed: IdSet }, archive: ArchiveCheckRead, notes: CloseNoteInventory | undefined,
  includeUnclaimed: boolean, source?: CheckFrameSource, recordCriteria?: Map<string, boolean>,
  search?: ArchiveSearchCoverage, searchSource?: ArchiveDependencySource): FrameDiagnostics {
  const { warnings } = ledger;
  const pointers = archivedPointers(ledger);
  const inPlace = inPlaceMarkers(ledger);
  const notePointers = notes?.pointers ?? [];
  const name = archive.name ?? "the archive file";
  const anchorLine = pointers[0]?.line ?? Math.min(...inPlace.map(({ line }) => line), ...notePointers.map(({ line }) => line), Infinity);
  const anchor = Number.isFinite(anchorLine) ? anchorLine : 1;
  const parsed = archive.parsed;
  const fullFacts = source ?? (parsed ? materializedSource(archive) : undefined);
  const facts = searchSource ?? fullFacts;
  const legacyLookup = !search && facts && !archive.problem ? indexFrameLookup({ frames: facts.frames }) : undefined;
  const find = facts && !archive.problem ? (kind: string, key: string, sha16: string) => {
    if (!search && (kind !== "section" || sha16.length !== 16)) return legacyLookup!(kind, key, sha16);
    const matches = facts.identities.prefix(kind, key, sha16);
    if (matches.length === 0) return { missing: true } as const;
    if (matches.length > 1) return { ambiguous: matches.map(({ meta }) => meta) };
    return { frame: matches[0]!.meta };
  } : undefined;
  // A file that could not be read at all (no derivable name, e.g. a
  // hard-linked ledger; not a regular file) only matters to a pointer that
  // relies on it, so it is reported once per pointer as W278 below, never as
  // W277 on a ledger that does not use an archive file.
  if (facts) {
    const w277 = (message: string) => warnings.push({ code: "W277", line: anchor, message });
    if (archive.problem) w277(archive.problem);
    if (facts.encoding !== undefined && facts.encoding !== "ok") {
      const what = { bom: "starts with a BOM", crlf: "has CRLF line endings", "invalid-utf8": "is not valid UTF-8" }[facts.encoding];
      w277(`${name} ${what}; archive files are LF-only UTF-8 without a BOM, and appends are refused until it is fixed`);
    }
    for (const problem of facts.problems) w277(`${name}:L${problem.line}: ${problem.message}`);
    if (search && (facts.tornTail !== undefined || facts.problems.some(({ kind }) => kind !== "unknown-kind") || facts.encoding === "invalid-utf8")) search.incomplete = true;
    if (facts.tornTail !== undefined) {
      w277(`${name}:L${facts.tornTail}: the tail from here is not a complete frame; delete or complete it by hand (appends are refused until then)`);
    }
  }

  // Round 37 spec §15.1: body and criteria allow one pointer per id; a kept
  // body only conflicts with the body pointer (§4.0).
  const byKindId = new Map<string, typeof pointers>();
  for (const pointer of pointers) {
    const group = `${pointer.kind}\0${pointer.id}`;
    const entries = byKindId.get(group);
    if (entries === undefined) byKindId.set(group, [pointer]);
    else entries.push(pointer);
  }
  const kept = new Set(archiveInventory(ledger).archives.map(({ id }) => id));
  // Without a companion (`find` is undefined) everything that leads into it
  // has one cause, so it is one W278, not one per pointer (#258, round 27).
  const dependents: { line: number; id?: string }[] = [];
  const unreachable = (line: number, id?: string) => {
    dependencyGap();
    dependents.push({ line, ...(id === undefined ? {} : { id }) });
  };
  const dependencyGap = () => { if (search) search.incomplete = true; };
  for (const own of byKindId.values()) {
    const { kind, id } = own[0]!;
    const what = kind === "body" ? "archive pointer" : `${kind} archive pointer`;
    const w278 = (message: string) => warnings.push({ code: "W278", id, line: own[0]!.line, message });
    if (own.length > 1) {
      w278(`#${id} has ${own.length} ${what}s (${own.map(({ line }) => `L${line}`).join(", ")}); keep the one for the current frame`);
      continue;
    }
    // The checker already indexed both tables for counts and diagnostics.
    // This only needs membership, not whichever overlapping row came first.
    const wanted = parseId(id);
    const closed = wanted !== undefined && ids.closed.has(wanted);
    const open = wanted !== undefined && ids.open.has(wanted);
    if (kind === "body" && open) {
      // The frame may hold text the open body no longer has (an older client
      // reopened it without restoring): never advise deleting it blind.
      w278(`#${id} is open but ${sectionName(ledger, "appendix")} still has its archive pointer: the backed-up body is frame sha256 ${own[0]!.sha16} in ${name}; ` +
        `compare it with the open body ('issuemd find ${LEDGER} <text>') before restoring it by hand or removing the pointer`);
      continue;
    }
    // A criteria pointer on an open id is a ledger-only finding (checkArchiveMarkers).
    if (kind === "criteria" && open) continue;
    if (!closed && !open) { w278(`#${id} is not in the ledger but ${sectionName(ledger, "appendix")} has an ${what} for it`); continue; }
    if (kind === "body" && kept.has(id)) { w278(`#${id} has both a kept-body archive and an archive pointer; keep one`); continue; }
    if (!find) { unreachable(own[0]!.line, id); continue; }
    const frame = find(kind, id, own[0]!.sha16);
    if ("missing" in frame) { dependencyGap(); w278(`#${id}'s ${kind === "body" ? "pointer" : `${kind} pointer`} names no ${kind} frame with sha256 ${own[0]!.sha16} in ${name}; the backup is gone or was edited`); }
    else if ("ambiguous" in frame) { dependencyGap(); w278(`#${id}'s ${kind === "body" ? "pointer" : `${kind} pointer`} sha256 ${own[0]!.sha16} matches ${frame.ambiguous.length} ${kind} frames in ${name}`); }
  }

  checkRecordFrames(ledger, archive, facts, find, unreachable, recordCriteria, search);

  // In-place markers (evidence, section, and any marker frozen in a kept
  // body) rely on the archive file just as 附录 pointers do (§7).
  // A stray evidence marker is already W278 for its place (checkArchiveMarkers).
  const stray = new Set(strayEvidenceMarkers(ledger).map(({ line }) => line));
  const legacySections = legacySectionInventory(ledger).byLine;
  for (const { kind, id, sha16, line, inKeptBody } of inPlace) {
    if (stray.has(line)) continue;
    const who = kind === "section" ? `section ${id}` : `#${id}'s ${kind}`;
    const where = inKeptBody ? " (in a kept body)" : "";
    if (!find) { unreachable(line, kind === "section" ? undefined : id); continue; }
    const w278 = (message: string) => warnings.push({ code: "W278", line, ...(kind === "section" ? {} : { id }), message });
    const frame = find(kind, id, sha16);
    if (!("frame" in frame)) dependencyGap();
    if ("missing" in frame) w278(`${who} marker${where} names no ${kind} frame with sha256 ${sha16} in ${name}; the moved text is gone or was edited`);
    else if ("ambiguous" in frame) w278(`${who} marker${where} sha256 ${sha16} matches ${frame.ambiguous.length} ${kind} frames in ${name}`);
    else if (kind === "section" && !inKeptBody && !legacySections.get(line)?.misplaced) {
      // §4.2: the frame heading names the section it came from; the marker must sit under that heading.
      const title = sectionFrameTitle(frame.frame.heading);
      const heading = legacySections.get(line)?.owner;
      if (title !== undefined && heading && heading.title !== title) {
        w278(`${who} marker sits under '${"#".repeat(heading.level)} ${heading.title}' but its frame was moved from section 「${title}」; ` +
          `move the **${ledgerVocabulary(ledger.lines).pointer}** line and the marker back under the heading of 「${title}」 by hand`);
      }
    }
  }

  const unreadableNoteReasons = new Map(notes?.unreadable.map(({ line, reason }) => [line, reason]));
  for (const { id, key, sha16, line, labelled } of notePointers) {
    if (!find) { unreachable(line, id); continue; }
    const w278 = (message: string) => warnings.push({ code: "W278", id, line, message });
    const frame = find("close-note", key, sha16);
    if (!("frame" in frame)) dependencyGap();
    if ("missing" in frame) w278(`#${id}'s close-note pointer ${key} names no close-note frame with sha256 ${sha16} in ${name}; the moved note is gone or was edited`);
    else if ("ambiguous" in frame) w278(`#${id}'s close-note pointer ${key} sha256 ${sha16} matches ${frame.ambiguous.length} close-note frames in ${name}`);
    else if (labelled && unreadableNoteReasons.has(line)) w278(`#${id}'s moved close note ${key} cannot be read: ${unreadableNoteReasons.get(line)}`);
  }

  const canResolve = facts && !archive.problem ? { ...facts.identities, loadPayload: (frame: FrameHeader) => facts.load(frame, "transient") } : undefined;
  const hasControls = facts?.frames.some(({ kind, key, sha256 }) => kind === "section" && facts.identities.exact(kind, key, sha256)?.meta.proofTagPrefix) === true;
  const retirement = hasControls || hasRetirementSyntax(ledger) ? retirementArchiveState(ledger, facts?.frames ?? [], canResolve) : undefined;
  let retiredSectionsLost = false;
  for (const { line, problem, noArchive } of retirement?.problems ?? []) {
    if (noArchive) { retiredSectionsLost = true; unreachable(line); continue; }
    dependencyGap();
    warnings.push({ code: "W278", line, message: `retirement slot: ${problem}; recover the matching ledger and archive` });
  }
  if (dependents.length > 0) {
    // A missing archive is usually a copied or renamed ledger (#258): say so,
    // and name a sibling archive that holds the frames.
    const reason = !archive.missing ? `which cannot be read: ${(archive.problem ?? "it is unreadable").replace(`${archive.name}: `, "")}`
      : search?.stdin || archive.name === undefined ? "which cannot be located from stdin"
      : search ? "which is missing"
      : `which is missing; ${missingArchiveRecovery({ dir: archive.siblingsDir, ledgerName: archive.ledgerName, retiredSections: retiredSectionsLost }, archive.siblings ?? [],
        [...pointers, ...inPlace, ...notePointers.map(({ key, sha16 }) => ({ kind: "close-note", id: key, sha16 }))]).hint}`;
    dependents.sort((a, b) => a.line - b.line);
    const affected = [...new Set(dependents.flatMap(({ id: affectedId }) => affectedId ?? []))];
    warnings.push({
      code: "W278", line: dependents[0]!.line, ...(archive.name === undefined ? {} : { file: archive.name }), ...(affected.length ? { ids: affected } : {}),
      message: `${dependents.length} archive pointer(s)/marker(s)${affected.length ? ` (${idListText(affected.map((text) => { const exact = parseExactId(text); return exact ? retirementId(exact) : text; }))})` : ""} lead into ${archive.name ?? "the companion archive"}, ${reason}`,
    });
  }
  const retired = retirement?.controls ?? new Set<string>();
  const retiredSections = retirement?.active.map(({ record, layout, children, restoreProblem }) => {
    for (const child of children) retired.add(sectionFrameIdentity(child));
    if (restoreProblem) warnings.push({ code: "W278", line: record.line, message: `retirement slot: ${restoreProblem}; exact retired content remains readable` });
    return { line: record.line, title: layout.title, ...record.identity, ...(restoreProblem ? { restoreProblem } : {}) };
  });
  const result: FrameDiagnostics = { orphanFrames: [], ...(includeUnclaimed ? { unclaimedFrames: [] } : {}), ...(retiredSections?.length ? { retiredSections } : {}) };
  const diagnostics = fullFacts && !archive.problem ? frameDiagnostics(ledger, fullFacts, result, retired) : result;
  const orphans = diagnostics.orphanFrames;
  if (orphans.length > 0) {
    const shown = orphans.slice(0, 8).map(({ kind, key, sha16 }) => `${kind} ${kind === "section" ? key : `#${key}`} ${sha16}`).join(", ") +
      (orphans.length > 8 ? `, … ${orphans.length - 8} more` : "");
    warnings.push({
      code: "W279", line: anchor,
      message: `${orphans.length} archive frame(s) in ${name} have no marker in the ledger and were not restored (${shown}); ` +
        `the text is still there; to search it, replace TEXT in issuemd find ${LEDGER} -- TEXT — put a pointer back or restore the text by hand, or leave it (check --json: archive.orphanFrames)`,
    });
  }
  for (const { kind, key, sha16 } of diagnostics.unclaimedFrames ?? []) {
    warnings.push({
      code: "W288", line: anchor,
      message: `archive frame ${kind} ${kind === "section" ? key : `#${key}`} sha256 ${sha16} is not claimed by the ledger; ` +
        "its text still stands in the ledger (restored, or left by an interrupted write)",
    });
  }
  return diagnostics;
}

/** Coverage facts, without check's sibling discovery, orphan or repair work. */
export function findArchiveCoverage(parsed: Ledger, archive: ArchiveCheckRead, source?: ArchiveDependencySource, stdin = false) {
  const coverage: ArchiveSearchCoverage = { skipped: !archive.missing && archive.problem !== undefined, incomplete: false, stdin };
  const warnings: Diagnostic[] = [];
  const ledger = { ...parsed, warnings };
  const ids = { open: new IdSet(parsed.rows.open.flatMap(({ ids }) => ids)), closed: new IdSet(parsed.rows.closed.flatMap(({ ids }) => ids)) };
  checkMovedCriteriaCells(ledger);
  coverage.incomplete = warnings.length > 0;
  const prior = warnings.length;
  checkArchiveFile(ledger, ids, archive, inventoryCloseNotes(parsed), false, undefined, undefined, coverage, source);
  if (archive.missing && (warnings.length > prior && coverage.incomplete || reliedPointers(parsed).length > 0)) {
    coverage.skipped = true;
    if (!coverage.incomplete) {
      coverage.incomplete = true;
      warnings.push({ code: "W278", line: 1, message: stdin ? "the companion archive cannot be located from stdin" : `'${archive.name ?? "the companion archive"}' is missing` });
    }
  }
  if (coverage.skipped && warnings.length === 0 && archive.problem) warnings.push({ code: "W277", line: 1, message: archive.problem });
  return { skipped: coverage.skipped, incomplete: coverage.incomplete || coverage.skipped, warnings };
}

/**
 * Round 40 §4 (dogfood #235): W283, advisory — an id whose note keys, in the
 * ledger and moved (pointers), skip a number. Keys are handed out as max + 1
 * from 1, so 1.1 and 1.3 without 1.2 means a frame was deleted by hand. The
 * newest (or only) frame deleted leaves no gap and is not detected (spec §11);
 * an id with damaged frames (W273) is left to W273. W278: a moved note's
 * pointer block without its `**外移记录**` label line.
 */
function checkCloseNoteKeys(notes: ReturnType<typeof inventoryCloseNotes>, warnings: Diagnostic[], words: Vocabulary) {
  const damaged = new Set(notes.problems.map(({ id }) => id));
  const keys = new Map<string, { sequences: Set<number>; line: number }>();
  // A lost note (round 41 E3) still took its key: no gap.
  for (const { id, key, line } of [...notes.notes, ...notes.archived, ...notes.pointers, ...notes.lost]) {
    const entry = keys.get(id) ?? { sequences: new Set<number>(), line };
    entry.sequences.add(Number(key.split(".").at(-1)));
    entry.line = Math.min(entry.line, line);
    keys.set(id, entry);
  }
  for (const [id, { sequences, line }] of keys) {
    if (damaged.has(id)) continue;
    const top = Math.max(...sequences);
    const missing: string[] = [];
    for (let sequence = 1; sequence < top && missing.length <= 8; sequence++) if (!sequences.has(sequence)) missing.push(`${id}.${sequence}`);
    if (missing.length === 0) continue;
    warnings.push({
      code: "W283", id, line,
      message: `#${id} close note keys skip ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ", …" : ""}`,
    });
  }
  for (const pointer of notes.pointers) {
    if (pointer.labelled) continue;
    warnings.push({
      code: "W278", id: pointer.id, line: pointer.line,
      message: `close-note marker ${pointer.key} sha256 ${pointer.sha16} has no **${words.pointer}** line above its block; show cannot read the moved note until it does. ` +
        `Put the label line back by hand right above the first marker (\`${labelLine(words, words.pointer, "…")}\`)`,
    });
  }
}

/**
 * Ids W271 calls "registered and its row was removed": cited in prose, at or
 * under the allocation upper bound, not skipped, not expunged, and with no
 * suffixed sibling row (`22a` never registered the integer 22, round 41 E4).
 * `check` words them and `sync --expunged` retires them from this one list.
 */
export function registeredRemovedIds(parsed: Ledger, references: readonly ProseReference[], framed: readonly IdSpan[] = [], owners?: ReadonlyMap<string, unknown>): number[] {
  const retired = expungedIds(parsed);
  const skippedHere = skippedIds(parsed).ids;
  const upperBound = allocatedMax(parsed);
  const suffixed = suffixedFamilies(parsed, framed);
  // A close note still holds its id (W282 skips it too): not retired here.
  const noted = new Set(inventoryCloseNotes(parsed).reservedIds.map((id) => Number.parseInt(id, 10)));
  const found = new Set<number>();
  for (const { id } of references) {
    if (!/^\d+$/.test(id)) continue;
    const number = Number(id);
    if (retired.ids.has(number) || skippedHere.has(number) || suffixed.has(number) || noted.has(number) || owners?.has(id)) continue;
    if (number >= 1 && number <= upperBound) found.add(number);
  }
  return [...found].sort((a, b) => a - b);
}

export function checkLedger(src: string, file: string, options: Options = {}) {
  return checkParsedLedger(parseLedger(src), file, options);
}

const GAP_TEXT_BUDGET = 320;
const MISSING_IDS_BOUND_LIMIT = 100_000;

/**
 * Ids in 1..upper bound that nothing accounts for (W282): not in a table row
 * (ranges expanded), an unreadable/cited table, the expunged or skipped
 * marker, a close note reservation, nor already named by W271 (`prose`).
 * One pass over the ids; no per-id rescans.
 */
function missingTableIds(parsed: Ledger, prose: ReadonlySet<number> = new Set(), framed: readonly IdSpan[] = []): number[] {
  const bound = allocatedMax(parsed);
  // A bound beyond what an expunged marker can hold (a typo'd or sentinel id) is not a gap list.
  if (bound < 1 || bound > MISSING_IDS_BOUND_LIMIT) return [];
  const present = new Uint8Array(bound + 2);
  const mark = (id: number) => { if (id >= 1 && id <= bound) present[id] = 1; };
  const markSpan = (span: IdSpan) => {
    if (span.suffix !== "") { mark(span.start); return; }
    for (let id = Math.max(span.start, 1); id <= Math.min(span.end, bound); id++) present[id] = 1;
  };
  for (const row of [...parsed.rows.open, ...parsed.rows.closed]) row.ids.forEach(markSpan);
  for (const row of [...parsed.unreadable, ...parsed.cited]) (row.ids ?? []).forEach(markSpan);
  for (const id of expungedIds(parsed).ids) mark(retirementBase(id));
  for (const id of skippedIds(parsed).ids) mark(id);
  framed.forEach(markSpan);
  for (const id of prose) mark(id);
  for (const id of inventoryCloseNotes(parsed).reservedIds) mark(Number.parseInt(id, 10));
  const missing: number[] = [];
  for (let id = 1; id <= bound; id++) if (!present[id]) missing.push(id);
  return missing;
}

/** The note `check` and `sync --expunged` print when W282 is skipped (no warning: nothing is wrong). */
export function missingIdsNotes(parsed: Ledger): string[] {
  return allocatedMax(parsed) > MISSING_IDS_BOUND_LIMIT ? ["W282 skipped: the id range exceeds 100,000"] : [];
}

/** Validate the same parsed snapshot a read command uses for its view. */
/**
 * Full-scope appendix advice: text after a managed block that belongs to no
 * block (W284), and a blank run inside 附录 (W286). Same order as before the
 * round-75 extraction; the caller runs it only in the full scope.
 */
function checkAppendixAdvice(parsed: Ledger, warnings: Diagnostic[]) {
  // Round 40 Task 6 (spec §6, §11 S4, dogfood #247): not advisory — --strict fails on it.
  for (const run of strayAppendixRuns(parsed)) {
    warnings.push({
      code: "W284", line: run.start,
      message: `${run.totalLines} line(s) (${run.textLines} with text) through L${run.end}, ${run.totalBytes} bytes after ${run.after} belong to no block; ` +
        `preview safe repairs with issuemd sync ${LEDGER} --appendix-strays --dry-run; ` +
        "ambiguous ranges stay untouched",
    });
  }
  // Round 42 A4 (#271): two or more blank lines inside 附录, outside every
  // managed frame, fence, comment, raw HTML block and indented code block.
  // Advisory; `sync FILE --blank-lines` collapses it with the same predicate.
  for (const run of appendixBlankRuns(parsed)) {
    warnings.push({
      code: "W286", line: run.start, lines: run.lines,
      message: `blank run L${run.start}–L${run.end} (${run.lines} lines) in ## ${sectionName(parsed, "appendix")}; collapse it with: issuemd sync ${LEDGER} --blank-lines --dry-run`,
    });
  }
}

/**
 * Criteria-items records: a malformed frame is an error (E131); a stale
 * record and an unrecorded flattened cell are advisory (W274). The first read
 * uses the record or the compatibility heuristic, both of which
 * `sync --criteria-items` can settle. E131 runs in every scope, the W274s
 * only in the full scope; the order is unchanged from round 74.
 */
function checkCriteriaItemsRecords(parsed: Ledger, errors: Diagnostic[], warnings: Diagnostic[], full: boolean) {
  for (const problem of inventoryCriteriaItemsRecords(parsed).problems) errors.push({ code: "E131", ...problem });
  if (!full) return;
  // errors-scope: skip
  for (const { id, line } of staleCriteriaItemsRecords(parsed)) {
    warnings.push({ code: "W274", id, line,
      message: "Closed criteria items record is stale: the cell was changed after the record was written. " +
        `Preview a replacement with 'issuemd sync ${LEDGER} --criteria-items' and apply it with --confirm --if-unchanged; ` +
        `if the corrected cell has no provable split, remove the record with 'issuemd sync ${LEDGER} --criteria-items --drop-record ${id}'`,
    });
  }
  for (const { id, line } of unprovenCriteriaItemsRecords(parsed)) {
    warnings.push({ code: "W274", id, line,
      message: "Closed criteria items record matches an unproven split of its cell (a `；` with a list marker inside quotes, code or prose was cut). " +
        `Check the record against the cell; if the cell is one criterion, remove the record with 'issuemd sync ${LEDGER} --criteria-items --drop-record ${id}' ` +
        "(preview first, then --confirm --if-unchanged SNAPSHOT)",
    });
  }
  // errors-scope: end
}

/**
 * Flattened legacy cells are one upgrade task, not one finding per row: a
 * ledger with 60 of them says so once, not burying the rest of check. Run
 * after the archive check, which says whether each closed record keeps a
 * criteria frame (#406); a record it could not read is not guessed about.
 */
function checkUnrecordedCells(parsed: Ledger, warnings: Diagnostic[], recordCriteria: ReadonlyMap<string, boolean>) {
  // errors-scope: skip
  const unrecorded = unrecordedSplitableCells(parsed, (id) => recordCriteria.get(id));
  if (unrecorded.length > 0) {
    const ids = unrecorded.slice(0, 8).map(({ id }) => `#${id}`).join(", ") + (unrecorded.length > 8 ? ", …" : "");
    warnings.push({ code: "W274", line: unrecorded[0]!.line,
      message: `${unrecorded.length} closed criteria cell(s) look like a flattened list with no item record (${ids}); ` +
        `item boundaries are guessed. Preview them with 'issuemd sync ${LEDGER} --criteria-items', then apply with --confirm --if-unchanged`,
    });
  }
  // errors-scope: end
}

/**
 * Allocation markers (W265/W267/E133): an expunged id still counts as present
 * and a marker `new` cannot read is an error (E133); a malformed or
 * duplicated high-water marker, a high-water above the highest id, an
 * expunged id that still has a row, and a malformed limits marker are W265
 * and W267. Runs in every scope for E133; the warnings need the full scope, as
 * before the round-75 extraction.
 */
function checkAllocationMarkers(ledger: Ledger, errors: Diagnostic[], warnings: Diagnostic[], file: string, options: ParsedCheckOptions, full: boolean) {
  // Round 40 (spec §11 B2): it could let allocation hand out an expunged id again.
  const expunged = expungedIds(ledger);
  for (const problem of [...expunged.problems, ...skippedIds(ledger).problems]) errors.push({ code: "E133", ...problem });
  if (!full) return;
  // errors-scope: skip
  const highWater = highWaterRecords(ledger);
  const ownedWater = highWater.filter(({ owned }) => owned);
  const hiddenFloor = highWater.reduce((max, record) => record.owned ? max : Math.max(max, record.value ?? 0), 0);
  const maximum = Math.max(maxIssueId(ledger.rows, ledger.unreadable), expunged.max, hiddenFloor);
  const highest = ownedWater[0];
  const malformed = malformedHighWater(highWater);
  if (malformed) warnings.push(malformed);
  else if (ownedWater.length > 1) {
    warnings.push({
      code: "W265",
      line: ownedWater[0]!.line,
      message: "Allocation high-water metadata is malformed or duplicated; repair the preamble marker",
    });
  } else if (highest?.value && highest.value > maximum) {
    warnings.push({
      code: "W265",
      line: highest.line,
      id: String(highest.value),
      message: `Allocation high-water mark ${highest.value} exceeds the current highest issue id ${maximum}; a historical row may have been removed`,
    });
  }
  // Round 40 Task 2: an expunged id that still has a row is a half-finished
  // expunge (a crash between the target write and the ledger write) or a
  // hand edit. The row wins everywhere; rerunning expunge finishes the job.
  if (expunged.ownedIds.size > 0) {
    const retired = new IdSet([...expunged.ownedIds].map((id) => parseId(String(id))!));
    for (const row of [...ledger.rows.open, ...ledger.rows.closed]) {
      for (const span of row.ids) for (const overlap of retired.overlaps(span)) {
        for (let base = overlap.start; base <= overlap.end; base++) {
          const id = exactKey({ base, suffix: overlap.suffix });
          warnings.push({
            code: "W265",
            line: row.line,
            id,
            message: `#${id} is in the expunged marker but still has a row; finish with 'issuemd expunge ${LEDGER} ${id} --to PATH' ` +
              "(the same PATH: rows already there are not appended again), or take it out of the marker by hand",
          });
        }
      }
    }
  }
  checkHashes(ledger, file, options.verifyCommits ?? false);
  const limitsRecordsFound = limitsRecords(ledger);
  if (limitsRecordsFound.length > 1 || limitsRecordsFound.some((record) => record.problem)) {
    warnings.push({
      code: "W267",
      line: limitsRecordsFound[0]?.line ?? 1,
      message: "The ledger limits marker is malformed or duplicated; default limits (20 KiB / 300 lines) are in effect",
    });
  }
  // errors-scope: end
}
/**
 * W271/W282: why a prose reference is reserved, and the ids below the
 * allocation upper bound that nothing holds. Full scope only, as before the
 * round-75 extraction; the order inside the step is unchanged.
 */
type ArchiveInspection = {
  scope: GapScope;
  keptBlocker?: (id: string) => string | undefined;
  absentReservation?: (key: string) => boolean;
};

function archiveInspection(ledger: Ledger, archive?: ArchiveCheckRead, source?: CheckFrameSource): ArchiveInspection {
  if (!archive && !source) return { scope: "ledger-only" };
  const claims = reliedPointers(ledger);
  const missing = !source && archive?.missing;
  const broken = source?.problem ?? (source?.foreign || archive?.foreign ? "the companion belongs to a different ledger (W277)" : undefined) ?? (missing ? undefined : archive?.problem) ?? (source?.tornTail !== undefined ? `incomplete archive frame at L${source.tornTail}` : undefined) ??
    (source?.encoding != null && source.encoding !== "ok" ? "the archive lacks clean LF UTF-8 (W277)" : undefined);
  const mismatch = source && unmatchedArchiveClaim(claims, source.identities);
  const scope = missing ? claims.length || hasRetirementSyntax(ledger) ? "archive-incomplete" : "archive-absent"
    : !source || broken || mismatch || source.problems.length ? "archive-incomplete" : "archive-checked";
  let unrepairable: { kind: string; id: string }[] | undefined;
  const keptBlocker = (id: string) => {
    if (broken) return broken;
    // Prune appends a body frame, replacing only its own body slot. Exact
    // duplicate physical frames do not make the writer's digest lookup ambiguous.
    unrepairable ??= claims.filter((claim) => missing || source && source.identities.prefix(claim.kind, claim.id, claim.sha16).length !== 1);
    const problem = unrepairable.find((claim) => claim.kind !== "body" || claim.id !== id);
    return problem && (missing ? "the ledger points into a missing archive (W278)" : `no unique frame for ${problem.kind} ${problem.id} (W278)`);
  };
  // We have frame headers, not a full reservation census. Unknown is not an
  // empty archive; a body frame alone cannot contribute a reservation.
  const kinds = source && !broken && !source.problems.length ? new Set(source.frames.map(({ kind }) => kind)) : undefined;
  const absentReservation = missing ? () => true : kinds ? (key: string) => key.startsWith("cited:") ? !kinds.has("evidence")
    : key.startsWith("#") ? !kinds.has("evidence") && !kinds.has("section") && !kinds.has("criteria") : !kinds.has("close-note") : undefined;
  return { scope, keptBlocker, absentReservation };
}

function checkProseReferences(parsed: Ledger, framed: readonly IdSpan[], warnings: Diagnostic[], gapScope: GapScope, gapFramed: readonly IdSpan[], archive?: CheckFrameSource) {
// A citation alone can establish a collision, not a historical allocation or eligibility to reclaim.
const { ownedIds, hiddenLines } = skippedIds(parsed);
const proseReferences = missingProseReferences(parsed, framed);
const archiveHolders = archivedIssueOwners(archive && !archive.foreign && !archive.problem ? archive.frames : []);
const registeredRemoved = new Set(registeredRemovedIds(parsed, proseReferences, framed, archiveHolders));
let reclaimIncomplete: boolean | undefined;
let noteHolders: Set<string> | undefined;
for (const { id, line, start } of proseReferences) {
  const number = Number(id);
  const column = Array.from(parsed.lines[line - 1]!.slice(0, start)).length + 1;
  const hidden = hiddenLines.get(number);
  if (hidden !== undefined || ownedIds.has(number)) {
    noteHolders ??= new Set(inventoryCloseNotes(parsed).reservedIds);
    const message = noteHolders.has(id) ? `#${id} has no row and is reserved by close note history; it cannot be reclaimed`
      : hidden !== undefined ? `#${id} is held by ${hiddenSkipRecovery(hidden)}`
      : (reclaimIncomplete ??= gapScope === "archive-incomplete" || warnings.some(({ code }) => code === "W277" || code === "W278") || lostRecordLines(parsed).length > 0)
        ? `#${id} is marked skipped, but archive history is incomplete; restore it before attempting to reclaim the id`
        : archiveHolders.has(id)
          ? `#${id} is marked skipped but is reserved by archived history; it cannot be reclaimed`
          : `#${id} is marked skipped; if this is the intended id, preview filing it with issuemd new ${LEDGER} --id ${id} --title 'TITLE' --dry-run (replace TITLE; the preview verifies history)`;
    warnings.push({ code: "W271", id, line, column, message });
  } else if (archiveHolders.has(id)) {
    warnings.push({ code: "W271", id, line, column, message: `#${id} has no row but is reserved by archived history; restore its row rather than filing a new issue` });
  } else if (/^\d+$/.test(id) && registeredRemoved.has(number)) {
    warnings.push({ code: "W271", id, line, column,
      message: `#${id} is within the allocated range but has no row; if you confirm it was used and deliberately removed, preview retirement with issuemd sync ${LEDGER} --expunged --ids ${id} --dry-run; ` +
        `if it belongs to another ledger, add a source prefix (${ledgerVocabulary(parsed.lines).sourcePrefixExamples})`,
    });
  } else {
    warnings.push({ code: "W271", id, line, column,
      // `new` never allocates a suffixed id, so only a bare one is reserved against reuse.
      message: `Prose references #${id}, which is not tracked in this ledger. ${/^\d+$/.test(id) ? "This ID is reserved against reuse here. " : ""}` +
        `Add a source prefix (${ledgerVocabulary(parsed.lines).sourcePrefixExamples}) if it belongs to another ledger; otherwise preview filing it with issuemd new ${LEDGER} --id ${id} --title 'TITLE' --dry-run (replace TITLE)`,
    });
  }
}
// Round 40 Task 3 (spec §3.3, §11 S3): one advisory summary of the ids
// below the upper bound that no table, marker, citation or note holds.
const present = new Set(proseReferences.map(({ id }) => Number(id)));
const retained = proseScan(parsed).historical;
if (retained?.length) {
  const ceiling = referenceCeiling(parsed);
  for (const ref of retained) if (reservesProseAt(ref, ceiling)) present.add(Number(ref.id));
}
for (const id of archiveHolders.keys()) if (/^\d+$/.test(id)) present.add(Number(id));
const missing = missingTableIds(parsed, present, gapFramed);
if (missing.length > 0) {
  const path = LEDGER;
  const ranges = compactSortedIdRanges(missing, GAP_TEXT_BUDGET);
  const fullList = `issuemd check ${path} --json → diagnostics.warnings[].missingIds (W282)`;
  const incomplete = gapScope === "ledger-only" || gapScope === "archive-incomplete";
  warnings.push({
    code: "W282", line: highWaterRecords(parsed)[0]?.line ?? 1, missingIds: missing, gapScope,
    ...(missing.length === 1 ? { id: String(missing[0]) } : {}),
    message: `ids missing from the tables: ${ranges ?? `${missing.length} gaps; full list: ${fullList}`} (not expunged); ` +
      (incomplete ? `companion not verified; use ${ranges ? `${fullList}; ` : "a named ledger and its companion; "}` : "") +
      "leave uncertain gaps advisory or restore deleted rows. " +
      `For confirmed unused IDs only, replace CONFIRMED_IDS with your selection: issuemd sync ${path} --skipped --ids CONFIRMED_IDS --dry-run; --expunged retires IDs for good`,
  });
}
}
/**
 * The close-note inventory (W273), full scope only. With the archive read,
 * moved notes join the inventory, so W273 also covers `supersedes` relations
 * that involve them (round 40 §4 review: a second correction of a moved note
 * written while the archive was away). Same order as before the round-76
 * extraction.
 */
function readCloseNotes(parsed: Ledger, checkSource: CheckFrameSource | undefined, warnings: Diagnostic[]): CloseNoteInventory | undefined {
  if (!hasCloseNoteSignatures(parsed.lines)) return undefined;
  const ledgerOnly = inventoryCloseNotes(parsed);
  const readable = checkSource && checkSource.problem === undefined ? noteFrameSource(checkSource) : undefined;
  const closeNotes = readable && ledgerOnly.pointers.length > 0 ? inventoryCloseNotes(parsed, readable) : ledgerOnly;
  // A frame W262/W292 name is theirs: they say how to unhide it (round 14 §2.3).
  const named = namedHiddenHeadings(parsed);
  for (const problem of closeNotes.problems) if (!named.has(problem.line)) warnings.push({ code: "W273", ...problem });
  checkCloseNoteKeys(closeNotes, warnings, ledgerVocabulary(parsed.lines));
  return closeNotes;
}
/** Full-scope archive facts: archive markers and evidence entries. */
function checkArchiveFacts(ledger: Ledger, file: string, options: ParsedCheckOptions, checkSource: CheckFrameSource | undefined, openIds: IdSet) {
  checkArchiveMarkers(ledger, openIds);
  checkEvidenceEntries(ledger, file, options.archive, checkSource);
}

/** Round 61: resolve W201 advice once the report is final. */
function applyDeferredAdvice(
  pendingAdvice: { id: string; warning: Diagnostic }[], errors: Diagnostic[], warnings: Diagnostic[],
  deferredAdvice: ParsedCheckOptions["bodySizeAdviceWithBaseline"], plainAdvice: ParsedCheckOptions["bodySizeAdvice"],
) {
  if (!deferredAdvice && !plainAdvice) return;
  for (const { id, warning } of pendingAdvice) {
    const advice = deferredAdvice ? deferredAdvice(id, { errors, warnings }) : plainAdvice!(id);
    if (advice) warning.message += `; ${advice}`;
  }
}
/** Full-scope table/appendix/guide checks, in the order they always ran. */
function checkAppendixAndGuide(ledger: Ledger, limits: EffectiveLimits, file: string, companion: ArchiveInspection) {
  checkDuplicateSummaries(ledger);
  checkAppendix(ledger, limits, file, companion);
  checkGuide(ledger);
}
/** The table/body checks under the E120 guard; returns the effective limits the full block reuses. */
function checkTablesAndBodies(
  ledger: Ledger, file: string, { open, closed }: { open: RowId[]; closed: RowId[] }, ids: { open: IdSet; closed: IdSet }, errors: Diagnostic[],
  pendingAdvice: { id: string; warning: Diagnostic }[], options: ParsedCheckOptions, scanBody: ReadBodyScan | undefined,
  full: boolean, scope: CheckScope,
): EffectiveLimits {
  const limits = effectiveLimits(ledger);
  checkStatusBlock(ledger);
  checkDuplicateIds(open, "open", errors);
  checkDuplicateIds(closed, "closed", errors);
  for (const { span, row } of closed) {
    const overlap = ids.open.firstOverlap(span);
    if (overlap !== undefined) {
      errors.push({ code: "E104", line: row.line, id: idText({ ...span, start: overlap }), message: "ID appears in both tables" });
    }
  }
  for (const advice of checkBodies(ledger, file, open, ids, limits, options.bodySizeAdvice != null || options.bodySizeAdviceWithBaseline != null,
    scanBody, full, typeof scope === "object" ? scope.criteriaFor : undefined, options.proseRepairFile)) pendingAdvice.push(advice);
  checkRows(ledger, ids);
  return limits;
}
export function checkParsedLedger(parsed: Ledger, file: string, options: ParsedCheckOptions = {}) {
  return checkLedgerWithIndex(parsed, file, options);
}

const idListText = (ids: readonly RetirementId[]) => `#${formatRetirementIds(ids).replaceAll("-", "–")}`;

const foreignExportAdvice = (ledgerName: string) =>
  `use the export for '${ledgerName}', or check whether this ledger was copied or renamed; do not rewrite a shared export's owner`;

/** One sentence for every export the ledger points to and cannot use. */
function exportWarning(code: "W287" | "W291", { path, line }: { path: string; line: number }, ids: readonly RetirementId[], problem: string): Diagnostic {
  return {
    code, line, file: path, ids: ids.map(String),
    message: `expunged rows ${idListText(ids)} were moved to '${path}', ${problem}`,
  };
}

/**
 * Verify an export under the owner its routes record, as `--relocate` does:
 * after a rename the content is still provable, so a missing or damaged file
 * is reported as that, and only sound content as belonging to another name
 * (`renamed`: relocating it works).
 */
function inspectRecordedExport(target: string, ledgerName: string, claims: Omit<Parameters<typeof inspectVerifiedExport>[1], "owner">) {
  const recorded = claims.routes[0]!.owner;
  const owner = claims.routes.every((route) => route.owner === recorded) ? recorded : ledgerName;
  const checked = inspectVerifiedExport(target, { ...claims, owner });
  if (owner === ledgerName) return { ...checked, renamed: false };
  return { ...checked, renamed: true, proofs: checked.proofs.map((proof): ExportProofResult => proof.state === "verified" || proof.state === "legacy-unverified"
    ? { id: proof.id, state: "damaged", reason: WRONG_ROUTE_OWNER } : proof) };
}

/** W291 (v2, provable) and W287 (legacy, advisory): one per recorded path and reason, not one per id. */
function unverifiedExports({ proofs, renamed }: { proofs: readonly ExportProofResult[]; renamed: boolean }, ledgerName: string, routes: ReadonlyMap<string, { path: string; line: number; owner: string }>,
  legacy: ReadonlyMap<string, { path: string; line: number }>): Diagnostic[] {
  const groups = new Map<string, { code: "W287" | "W291"; record: { path: string; line: number }; ids: RetirementId[]; problem: string }>();
  const owner = renamed ? routes.values().next().value!.owner : undefined;
  for (const { id, state, reason } of proofs) {
    if (state === "verified" || state === "legacy-unverified") continue;
    const route = routes.get(id);
    if (!route && state === "not-checked") continue;
    const record = route ?? legacy.get(id)!;
    const problem = state === "missing" ? "which is missing; restore it (for example from git)"
      : state === "not-checked" ? `which was not checked: ${reason}`
      : owner !== undefined && reason === WRONG_ROUTE_OWNER ? !route ? `which names ledger '${owner}', not '${ledgerName}'; ${foreignExportAdvice(ledgerName)}`
        : `which is recorded for ledger '${owner}'; if this ledger was copied or renamed, ` +
        `preview issuemd expunge ${LEDGER} ID… --relocate --to NEW.md --dry-run`
      : `but ${reason}; restore the matching copy (for example from git)`;
    const code = route ? "W291" : "W287";
    const key = `${code}\0${record.path}\0${problem}`;
    const group = groups.get(key);
    if (group) { group.ids.push(retirementId(parseExactId(id)!)); group.record = record.line < group.record.line ? record : group.record; }
    else groups.set(key, { code, record, ids: [retirementId(parseExactId(id)!)], problem });
  }
  return [...groups.values()].map(({ code, record, ids, problem }) => exportWarning(code, record, ids, problem));
}

export function checkLedgerWithIndex(parsed: Ledger, file: string, options: ParsedCheckOptions, scanBody?: ReadBodyScan, scope: CheckScope = "full") {
  testStage("check-parsed-ledger");
  // Round 69: the "errors" scope (W201 advice, which reads only the
  // candidate's errors) skips every pass that can only add warnings or
  // notes. Each skipped block is marked `errors-scope: skip`; a test proves
  // none of them mentions `errors`, and that both scopes agree on errors.
  const full = scope === "full";
  // The errors scope is for an in-memory candidate only: archive reads, expunge
  // targets and W201 advice would be silently dropped with the warnings.
  if (!full && (options.archive || options.archiveSource || options.expungeTargetDir !== undefined || options.bodySizeAdvice || options.bodySizeAdviceWithBaseline)) {
    throw new Error("checkLedgerWithIndex: the errors scope takes no archive, expunge-target or advice options");
  }
  const ledger = {
    ...parsed,
    errors: parsed.errors.map((diagnostic) => ({ ...diagnostic })),
    warnings: parsed.warnings.map((diagnostic) => ({ ...diagnostic })),
  };
  const { rows, errors, warnings } = ledger;
  for (const diagnostic of relationDiagnostics(parsed)) errors.push(diagnostic);
  if (full) {
    // errors-scope: skip
    checkSpelling(ledger, file, warnings);
    // errors-scope: end
  }
  const checkSource = options.archiveSource ?? (options.archive?.parsed && !options.archive.problem ? materializedSource(options.archive) : undefined);
  const open = flatten(rows.open);
  const closed = flatten(rows.closed);
  const ids = {
    open: new IdSet(open.map(({ span }) => span)),
    closed: new IdSet(closed.map(({ span }) => span)),
  };
  const byStatus = new Map<string, IdSpan[]>();
  for (const { span, row } of [...open, ...closed]) {
    const group = byStatus.get(row.status) ?? [];
    group.push(span);
    byStatus.set(row.status, group);
  }
  // Priority is stored, not interpreted (dogfood #175): "" is the unset bucket.
  // Ordered P0→P3→""→any undeclared value, zero buckets omitted, so a caller
  // can add the buckets up to the table total the same way byStatus works.
  // Round 35 (D4): open and closed are separate buckets, so "open P0/P1 left"
  // is one lookup instead of a mix of both tables.
  const priorityOrder = ["P0", "P1", "P2", "P3", "", ...PRIORITIES.filter((value) => value !== "" && !["P0", "P1", "P2", "P3"].includes(value))];
  const priorityBuckets = (entries: typeof open) => {
    const groups = new Map<string, IdSpan[]>();
    for (const { span, row } of entries) {
      const group = groups.get(row.priority) ?? [];
      group.push(span);
      groups.set(row.priority, group);
    }
    return groups;
  };
  const byPriorityOpen = priorityBuckets(open);
  const byPriorityClosed = priorityBuckets(closed);
  const ordered = (groups: Map<string, IdSpan[]>) => [...priorityOrder.filter((value) => groups.has(value)),
    ...[...groups.keys()].filter((value) => !priorityOrder.includes(value)).sort()];
  const safeCount = (count: bigint, label: string): number | null => {
    if (count <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(count);
    errors.push({ code: "E109", line: 1, message: `${label} count exceeds the supported integer range` });
    return null;
  };
  const counts = {
    open: safeCount(ids.open.count, "Open"),
    closed: safeCount(ids.closed.count, "Closed"),
    byStatus: Object.fromEntries([...byStatus].map(([status, spans]) => [status, safeCount(new IdSet(spans).count, status)])),
    byPriority: {
      open: Object.fromEntries(ordered(byPriorityOpen).map((priority) => [priority, safeCount(new IdSet(byPriorityOpen.get(priority)!).count, priority || "unset")])),
      closed: Object.fromEntries(ordered(byPriorityClosed).map((priority) => [priority, safeCount(new IdSet(byPriorityClosed.get(priority)!).count, priority || "unset")])),
    },
  };

  // A heading's count is judged even when the canonical section it was meant
  // to name is missing: `## 已关闭（3）` must report E120 (no section) *and*
  // E121 (count). The E120 guard below used to hide the count entirely
  // (round 14 black-box finding). An `Issue 2: （3）` heading is judged on its
  // title alone, as new/rename and adopt judge it.
  for (const { title, line_start: line } of ledger.sections) {
    if (countSuffix(/^Issue\s+[^:\s]+\s*:\s*(.*)$/.exec(title)?.[1] ?? title)) {
      errors.push({ code: "E121", line, message: "Heading contains a count; use a stable title" });
    }
  }

  let closeNotes: CloseNoteInventory | undefined;
  let referenceCheck: { framed: IdSpan[]; gapFramed: IdSpan[]; scope: GapScope } | undefined;
  if (full) {
    // errors-scope: skip
    closeNotes = readCloseNotes(parsed, checkSource, warnings);
    checkAppendixAdvice(parsed, warnings);
    // errors-scope: end
  }
  checkCriteriaItemsRecords(parsed, errors, warnings, full);

  const pendingAdvice: { id: string; warning: Diagnostic }[] = [];
  if (!errors.some(({ code }) => code === "E120")) {
    const limits = checkTablesAndBodies(ledger, file, { open, closed }, ids, errors, pendingAdvice, options, scanBody, full, scope);
    if (full) {
      // errors-scope: skip
      const companion = archiveInspection(parsed, options.archive, checkSource);
      checkAppendixAndGuide(ledger, limits, file, companion);
      // Round 39 #248: an id a moved round's table still holds is not untracked
      // (`new --id` refuses it), so W271 must not advise filing it.
      const framed = (checkSource
        ? archivedCitationsOf(checkSource.frames, (frame) => checkSource.load(frame), ledger.statuses.classOf)
        : archivedCitations(options.archive?.parsed, ledger.statuses.classOf)).flatMap(({ ids }) => ids);
      const noteSpans = checkSource && !checkSource.foreign && !checkSource.problem ? archiveCloseNoteSpans(checkSource.frames) : [];
      referenceCheck = { framed: [...framed, ...noteSpans], gapFramed: framed, scope: companion.scope };
      // errors-scope: end
    }
    checkAllocationMarkers(ledger, errors, warnings, file, options, full);
  }
  const inventory = inventoryExpungeTo(ledger);
  const { proofErrors, proofRoutes } = inventory;
  const notes = [...inventory.notes];
  const destinations = legacyExportRecords(inventory);
  for (const problem of proofErrors) errors.push({ code: "E134", ...problem });
  const targetDir = options.expungeTargetDir;
  const checkedTargets = new Map<string, ReturnType<typeof inspectExpungeTarget>>();
  const ledgerName = targetDir !== undefined && file !== "-" && (destinations.length || proofRoutes.size)
    ? (() => { try { return basename(realpathSync(file)); } catch { return basename(file); } })()
    : basename(file);
  const emptyClosedRows = closedPhysicalRows(ledger) === 0;
  const closedTableEmpty = destinations.length > 0 && emptyClosedRows;
  const countTargets = new Set(destinations.filter(({ ids }) => ids.length > 1 || closedTableEmpty).map(({ path }) => path));
  const readPath = targetDir !== undefined && proofRoutes.size ? exportReadPaths(targetDir) : (path: string) => resolve(targetDir ?? ".", path);
  const recordedTargets = new Map<string, Set<RetirementId>>();
  const legacyRecords = new Map<string, { path: string; line: number }>();
  const legacyAliases = new Map<string, Set<string>>();
  if (targetDir !== undefined && file !== "-") for (const { path, ids, line } of destinations) {
    const target = readPath(path);
    if (proofRoutes.size) {
      for (const id of ids) legacyRecords.set(String(id), { path, line });
      const aliases = legacyAliases.get(target) ?? new Set<string>();
      aliases.add(resolve(targetDir, path));
      legacyAliases.set(target, aliases);
    }
    let wanted = recordedTargets.get(target);
    if (!wanted) recordedTargets.set(target, wanted = new Set());
    for (const id of ids) wanted.add(id);
  }
  const proofTargets = new Map<string, ReturnType<typeof inspectVerifiedExport>>();
  const proofExports: { path: string; ids: RetirementId[]; exists?: boolean; rows?: number; budget?: string; proofs: ExportProofResult[] }[] = [];
  if (file === "-" || targetDir !== undefined) for (const [target, routes] of proofRoutesByPath(proofRoutes.values(), readPath)) {
    const path = routes[0]!.path;
    if (targetDir === undefined) {
      const reason = "stdin has no ledger directory";
      const ids = routes.map(({ id }) => retirementId(parseExactId(id)!));
      warnings.push(exportWarning("W291", routes[0]!, ids, `which was not checked: ${reason}`));
      proofExports.push({ path, ids, proofs: routes.map(({ id }) => ({ id, state: "not-checked", reason })) });
      continue;
    }
    const legacy = new Set(Array.from(recordedTargets.get(target) ?? [], String));
    const aliases = [...routes.map((route) => resolve(targetDir, route.path)), ...(legacyAliases.get(target) ?? [])];
    const checked = inspectRecordedExport(target, ledgerName, { routes, legacy, aliases });
    proofTargets.set(target, checked);
    if (checked.budget) warnings.push({ code: "W291", line: routes[0]!.line, file: path, message: `v2 export '${path}' was not checked: ${checked.budget}` });
    warnings.push(...unverifiedExports(checked, ledgerName, new Map(routes.map((route) => [route.id, route])), legacyRecords));
    const alternate = targetDir !== dirname(resolve(file)) ? differentExpungeAliasPath(file, target, path) : undefined;
    if (alternate !== undefined) notes.push(`v2 export ${JSON.stringify(path)} resolves to ${JSON.stringify(target)} from the real ledger directory and to ${JSON.stringify(alternate)} from the supplied directory; issuemd uses the real ledger directory`);
    proofExports.push({ path, ids: [...routes.map(({ id }) => id), ...legacy].map((id) => retirementId(parseExactId(id)!)), exists: checked.exists,
      proofs: checked.proofs, ...(checked.budget ? { budget: checked.budget } : {}), ...(checked.rows !== undefined ? { rows: checked.rows } : {}) });
  }
  const compareAlias = targetDir !== undefined && targetDir !== dirname(resolve(file));
  const aliasPaths = new Set<string>();
  const missingByTarget = new Map<string, Set<RetirementId>>();
  // Several v1 records may share one export: one warning per path, like v2.
  const unusable = new Map<string, { path: string; line: number; ids: RetirementId[]; missingIds: RetirementId[]; problem?: string; recovery: string }>();
  const expunged = targetDir === undefined || file === "-" ? [] : destinations.filter(({ path }) => !proofTargets.has(readPath(path))).map(({ ids, path, line }) => {
    const target = readPath(path);
    let checked = checkedTargets.get(target);
    if (!checked) {
      checkedTargets.set(target, checked = inspectExpungeTarget(target, ledgerName, countTargets.has(path), recordedTargets.get(target)));
      if (checked.missingIds?.length) missingByTarget.set(target, new Set(checked.missingIds));
    }
    const { exists, problem, rows, rowScan, owner, expectedOwner } = checked;
    const missing = missingByTarget.get(target);
    const missingIds = missing && ids.filter((id) => missing.has(id));
    if (!exists || problem || missingIds?.length) {
      const recovery = owner !== undefined && expectedOwner !== undefined
        ? foreignExportAdvice(expectedOwner)
        : "restore it (for example from git)";
      const group = unusable.get(path);
      if (group) { for (const id of ids) group.ids.push(id); for (const id of missingIds ?? []) group.missingIds.push(id); }
      else unusable.set(path, { path, line, ids: [...ids], missingIds: [...missingIds ?? []], problem, recovery });
    }
    if (compareAlias && !aliasPaths.has(path)) {
      aliasPaths.add(path);
      const alternate = differentExpungeAliasPath(file, target, path);
      if (alternate !== undefined) warnings.push({ code: "W287", line,
        message: `expunge destination ${JSON.stringify(path)} resolves to ${JSON.stringify(target)} from the real ledger directory and to ${JSON.stringify(alternate)} from the supplied directory; issuemd uses the real ledger directory` });
    }
    return { ids, path, exists, ...(rows != null ? { rows } : {}), ...(missingIds?.length ? { missingIds } : {}),
      ...(rowScan ? { rowScan } : {}), ...(owner !== undefined ? { owner, expectedOwner } : {}) };
  });
  for (const { path, line, ids, missingIds, problem, recovery } of unusable.values()) {
    const shown = missingIds.slice(0, 5).map((id) => `#${id}`).join(", ") + (missingIds.length > 5 ? ` and ${missingIds.length - 5} more` : "");
    warnings.push(exportWarning("W287", { path, line }, ids, `which ${problem ?? (missingIds.length ? `is missing recorded export rows (${shown})` : "is missing")}; ${recovery}`));
  }
  if (emptyClosedRows) {
    const verified = proofExports.reduce((total, { proofs }) => total + proofs.filter(({ state }) => state === "verified").length, 0);
    if (verified > 0) notes.push(`the closed table is empty; ${verified} retired IDs have verified export content`);
  }
  if (closedTableEmpty) {
    let countedRows = 0;
    for (const { rows } of checkedTargets.values()) countedRows += rows ?? 0;
    if (countedRows > 0) notes.push(`the closed table is empty; export tables contain ${countedRows} rows (content not verified)`);
  }
  const recordCriteria = new Map<string, boolean>();
  if (full) {
    // errors-scope: skip
    checkArchiveFacts(ledger, file, options, checkSource, ids.open);
    // errors-scope: end
  }
  const archive = options.archive || options.archiveSource || (file === "-" && hasRetirementSyntax(ledger))
    ? checkArchiveFile(ledger, ids, options.archive ?? (options.archiveSource ? sourceAsCheckRead(options.archiveSource) : { missing: true }), closeNotes, options.includeUnclaimedFrames === true, checkSource, recordCriteria)
    : undefined;
  if (full) checkUnrecordedCells(parsed, warnings, recordCriteria);
  if (referenceCheck) checkProseReferences(parsed, referenceCheck.framed, warnings, referenceCheck.scope, referenceCheck.gapFramed, checkSource);
  // Round 61: resolve W201 advice once the report is final. The old path reran
  // checkParsedLedger on the same source and then built and checked a whole
  // candidate ledger from inside checkBodies; the advice only needs the
  // baseline and the gate's own candidate proof.
  applyDeferredAdvice(pendingAdvice, errors, warnings, options.bodySizeAdviceWithBaseline, options.bodySizeAdvice);
  const compare = (a: Diagnostic, b: Diagnostic) => a.line - b.line || a.code.localeCompare(b.code);
  errors.sort(compare);
  warnings.sort(compare);
  // W250 records a deliberate `--keep-body` archive, not a defect. Failing
  // `--strict` on it would leave every ledger that used the escape hatch
  // permanently red, so it is reported but does not affect `ok`.
  return {
    file, counts, errors, warnings, ok: errors.length === 0 && (!options.strict || strictFailures(warnings).length === 0),
    expunged: [...expunged, ...proofExports],
    ...(notes.length > 0 ? { notes } : {}),
    ...(archive ? { archive } : {}),
  };
}

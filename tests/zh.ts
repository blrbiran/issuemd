/**
 * Round 12 §1: generators in src take the ledger's vocabulary — none falls
 * back to Chinese. Most fixtures here are Chinese (undeclared) ledgers, so
 * the tests call these wrappers, which keep the old signatures and pass the
 * Chinese vocabulary (or the legacy status table) explicitly.
 */
import * as archive from "../src/archive-file.js";
import * as closeNotes from "../src/close-notes.js";
import * as closedRecord from "../src/closed-record.js";
import * as criteriaRecord from "../src/criteria-items-record.js";
import * as ledger from "../src/ledger.js";
import * as ledgerEdit from "../src/ledger-edit.js";
import * as ledgerRead from "../src/ledger-read.js";
import * as ledgerSearch from "../src/ledger-search.js";
import * as reservations from "../src/archive-reservations.js";
import * as archivePlans from "../src/archive-edit-plans.js";
import * as layout from "../src/section-retirement-layout.js";
import * as statuses from "../src/statuses.js";
import { ZH_VOCABULARY as ZH, type Vocabulary } from "../src/vocabulary.js";

const classes = statuses.DEFAULT_STATUSES.classOf;
type Prepared = (archive.PreparedArchive | archive.PreparedPublication) & { vocabulary?: Vocabulary };
/** A test's prepared archive, published in Chinese unless it already names a vocabulary. */
const publication = (prepared: Prepared): archive.PreparedPublication =>
  (prepared.vocabulary ? prepared : Object.assign(prepared, { vocabulary: ZH })) as archive.PreparedPublication;

export const serializeArchiveFrame = (frame: archive.FrameInput) => archive.serializeArchiveFrame(frame, ZH);
export const ARCHIVE_HEADER = (name: string, words: Vocabulary = ZH) => archive.ARCHIVE_HEADER(name, words);
export const archiveFrameHeading = (kind: archive.FrameInput["kind"], key: string, extra: { label?: string; title?: string; blocks?: number } = {}, words: Vocabulary = ZH) =>
  archive.archiveFrameHeading(kind, key, extra, words);
export const prepareArchiveForPublish = (path: string, options?: Parameters<typeof archive.prepareArchiveForPublish>[2]) =>
  archive.prepareArchiveForPublish(path, ZH, options);
export const planArchiveAppend = (prepared: Prepared, frames: readonly archive.FrameInput[], reviewDates?: boolean) =>
  archive.planArchiveAppend(publication(prepared), frames, reviewDates);
export const archiveTailDiff = (prepared: Prepared, append: Parameters<typeof archive.archiveTailDiff>[1]) =>
  archive.archiveTailDiff(publication(prepared), append);
export const publishFrames = (prepared: Prepared, frames: readonly archive.FrameInput[], ...rest: Parameters<typeof archive.publishFrames> extends [unknown, unknown, ...infer R] ? R : never) =>
  archive.publishFrames(publication(prepared), frames, ...rest);
export const framesAfterAppend = (prepared: archive.PreparedArchive, frames: readonly archive.FrameInput[]) => archive.framesAfterAppend(prepared, frames, ZH);
export const archiveAfterAppend = (prepared: archive.PreparedArchive, frames: readonly archive.FrameInput[]) => archive.archiveAfterAppend(prepared, frames, ZH);
export const reuseAfter = (snapshot: Parameters<typeof archivePlans.reuseAfter>[0], frames: archive.FrameInput[]) => archivePlans.reuseAfter(snapshot, frames, ZH);

export const serializeCloseNote = (id: string, date: string, sequence: number, lines: string[], supersedes?: string, words: Vocabulary = ZH) =>
  closeNotes.serializeCloseNote(id, date, sequence, lines, supersedes, words);
export const closeNotePointerLabel = (id: string, count: number, words: Vocabulary = ZH) => closeNotes.closeNotePointerLabel(id, count, words);
export const serializeKeptBodyV3 = (id: string, summary: string, payload: string[], words: Vocabulary = ZH) => ledgerEdit.serializeKeptBodyV3(id, summary, payload, words);
export const archiveHeading = (id: string, summary: string, words: Vocabulary = ZH) => ledgerEdit.archiveHeading(id, summary, words);
export const guideBlockLines = (words: Vocabulary = ZH) => ledgerEdit.guideBlockLines(words);
export const statusBlockLines = (entries: readonly statuses.StatusEntry[] = statuses.DEFAULT_STATUSES.entries, words: Vocabulary = ZH) => statuses.statusBlockLines(entries, words);
export const lostRecordLine = (kind: string, key: string, sha16: string, archiveName: string, date: string, words: Vocabulary = ZH) =>
  ledger.lostRecordLine(kind, key, sha16, archiveName, date, words);
export const memberLines = (id: string, members: Parameters<typeof closedRecord.memberLines>[1], words: Vocabulary = ZH) => closedRecord.memberLines(id, members, words);
export const serializeCriteriaItemsRecord = (id: string, date: string, cell: string, items: string[], explicit = false, words: Vocabulary = ZH) =>
  criteriaRecord.serializeCriteriaItemsRecord(id, date, cell, items, explicit, words);
export const retirementSlot = (ref: Parameters<typeof layout.retirementSlot>[0], words: Vocabulary = ZH) => layout.retirementSlot(ref, words);
export const formatListedIssue = (issue: Parameters<typeof ledgerRead.formatListedIssue>[0], words: Vocabulary = ZH) => ledgerRead.formatListedIssue(issue, words);

export const archivedCitations = (frames?: Parameters<typeof ledgerSearch.archivedCitations>[0], statusClasses = classes) => ledgerSearch.archivedCitations(frames, statusClasses);
export const archivedCitationsOf = <F extends { kind: string; key: string }>(frames: Iterable<F>, load: (frame: F) => readonly string[] | undefined, statusClasses = classes) =>
  ledgerSearch.archivedCitationsOf(frames, load, statusClasses);
export const archiveReservationFactsOf = <F extends { kind: string; key: string; sha256?: string }>(frames: Iterable<F>, load: (frame: F) => readonly string[], statusClasses = classes) =>
  ledgerSearch.archiveReservationFactsOf(frames, load, statusClasses);
export const readArchiveReservationFacts = (file: string, statusClasses = classes) => reservations.readArchiveReservationFacts(file, statusClasses);

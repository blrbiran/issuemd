/**
 * issuemd CLI — a single-file issue ledger tool.
 *
 * One entry point, one spelling per action:
 *   issuemd check   FILE [--json] [--strict] [--verify-commits]
 *   issuemd list    FILE [--status S] [--priority P] [--closed | --all] [--json]
 *   issuemd show    FILE ID [--json] [--label NAME]
 *   issuemd counts  FILE [--json]
 *   issuemd read    FILE <H2 标题>
 *
 * The write verbs (new/close/reopen/status/rename/sync) live below the read
 * verbs and all end in the same gate: build lines → re-check in memory →
 * print a diff or replace the file atomically.
 *
 * Exit codes:
 *   0  success
 *   1  no such issue / empty result
 *   2  usage or I/O error
 *   3  ledger validation failed
 */

import { createHash } from "node:crypto";
import { parseArgs, type ParseArgsConfig } from "node:util";
import {
  accessSync, closeSync, constants as fsConstants, existsSync, lstatSync, openSync, readFileSync, realpathSync, statSync,
  unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { TextDecoder } from "node:util";
import { fileURLToPath } from "node:url";

import { inlineCodeRanges, mayContainFence, scan } from "./scan.js";
import { inCommentSpan, MAX_STAMP_SEQ, maxStampSeq, reconcileStamps, stampCountsLine, stampLine, stampRefusal, stripVisibleStamps, visibleStamp, type StampCounts } from "./round-stamps.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReason, hashSpans } from "./hash-scan.js";
import { matchProgressCue } from "./progress-matcher.js";
import { buildSections, countLines } from "./sections.js";
import { decodeDocument, fsyncDir, joinDocument, readBytesNoFollow, readRaw, testStage, writeAtomically, type Document } from "./io.js";
import { archiveBodyResolver, archiveFileBodyNote, archiveFileProblemNote, archivedEvidence, expandEvidence } from "./archive-body.js";
import { archiveBytesAfter, archiveFrameHeading, archiveHeaderLedger, parseArchive, planArchiveAppend, type PreparedArchive, type PublishedFrame, archiveNameOf, payloadSha, readArchiveFor, readArchiveForCheck, readArchivedFrame, serializeArchiveFrame, type ArchiveRead, type ParsedArchive, type SiblingScan, archiveCopyFix, archiveHolders, archiveTailDiff, archiveWritesSupported, faultPoint, prepareArchive, probeArchive, publishFrames, withArchiveManifest, type FrameInput, type PublishedArchive } from "./archive-file.js";
import { parseId, parseIds, compareIds, IdSet, rowHolding, spanCovers, type IdSpan } from "./issue-id.js";
import { inventoryCloseNotes, serializeCloseNote, type CloseNote } from "./close-notes.js";
import { criteriaProjectionChanges, describeLostPointer, hasLostBody, lostRecordsFor, planArchiveLost } from "./archive-lost.js";
import { captureJsonManifest, captureManifest, capturePlanManifestBytes, compactPlanToken, criteriaManifestItems, ledgerIdentity, ledgerIdentityDigest, ManifestError, manifestPlanToken, parsePlanToken, planTokenFor, type CapturedJson, type ParsedPlanToken, type CriteriaManifestItem } from "./body-manifest.js";
import { compareCompactIntent, decodeCompactIntent, encodeCompactIntent, intentDateCurrent, MAX_COMPACT_INTENT_TOKEN, verifyCompactIntent, type CompactIntentChange, type CompactIntentItem, type DecodedCompactIntent } from "./compact-intent.js";
import { archivedCriteriaPointers, closedCriteriaItems, closedCriteriaSource, CRITERIA_LOST_SUFFIX, planCriteriaMove, type PlannedCriteriaMove } from "./criteria-source.js";
import { closeNotesPreserved, closeNoteProtectedLines, hasCloseNoteSignatures } from "./close-note-protection.js";
import { freedIdList, freedIds, freedIdsNote, locateSection, movesFreeNothing, planBlockDrop, planSectionDrop, uniqueSectionHeading } from "./drop.js";
import { expungedDestination, inventoryExpungeTo, setExpungeTo } from "./expunge-to.js";
import { expungeConservationProblem, planExpunge, prepareExpungeTarget, publishExpungeTarget, resolveExpungeDestination, SPLIT_ID_LIMIT, targetTailDiff } from "./expunge.js";
import { operationDigest } from "./preview-operation.js";
import { applyEvidencePlans, applySectionRun, classifyLabel, closeNoteMoveProblem, planCloseNoteArchive, type CloseNoteMove, comparable, compareRoundOrder, conservationProblem, evidenceSwaps, isPointerLabel, planEvidenceMove, planEvidenceRestore, planSectionMove, planSectionRestore, reuseEvidenceRuns, reuseSectionRun, REVIEW_HEAD_WITHOUT_ORDER, roundBlocks, sectionArgument, sectionPointerSwaps, sectionPointers, sectionSwaps, type EvidencePlan, type EvidenceSelect, type PlannedRun, type RoundBlock, type RoundOrder } from "./compaction.js";
import { appendixIntroEnd } from "./stray-appendix.js";
import { appendixBlankLines, collapseBlankRuns, removeAppendixBlock } from "./blank-lines.js";
import { APPENDIX_AUTO, archivedPointers, hasPointerLabel, inPlaceMarkers, parseArchivedMarker, structuralView, archiveInventory as discoverArchives, archivePayloadRange, archivePayloadSnapshot, archiveFramingSnapshot, hiddenArchiveRefusal, hiddenAppendixHeadings, hiddenAppendixReason, locateArchivePayload, validateSerializedArchive, bodyBlocks, countSuffix, DEFAULT_LIMITS, effectiveLimits, allocatedMax, setIdMarker, expungedIds, formatIdRanges, skippedIds as skippedMarker, highWaterRecords, HIGH_WATER_MARKER, htmlBlockLines, LIMITS_MARKER, limitsRecords, parseLedger, prunableArchive, sectionOwners, CORE_SECTIONS, isTableSection, MISSING_ARCHIVE_ADVICE, type Diagnostic, type LedgerRow, type TableKind } from "./ledger.js";
import { checkLedger, checkParsedLedger, claimedFrameIdentities, measureBody, missingIdsNotes, PRIORITIES, registeredRemovedIds, STATUS_CLASSES, STRICT_EXEMPT_WARNINGS, summaryKey } from "./ledger-check.js";
import { findOutputChunks, renderFindOutput } from "./find-output.js";
import { archivedCitations, findLedgerText, findLedgerTextOf, findScope, missingProseReferences, referenceBounds, referenceCeiling, reservedProseReferences, type SearchMatch } from "./ledger-search.js";
import { criteriaCellFingerprint, criteriaItemsFromCell, provenCellParts, unprovenCutOffsets, unprovenCriteriaItemsRecords, criteriaItemsRecordFor, criteriaItemsRecordProblem, inventoryCriteriaItemsRecords, serializeCriteriaItemsRecord, type CriteriaItemsRecord } from "./criteria-items-record.js";
import { buildMoveEvidence, validateMoveEvidence } from "./move-evidence.js";
import {
  bodySkeleton,
  bodyVisibility,
  escapeCell,
  missingCriteriaHint,
  relabelAdvice,
  bareLabelHint,
  criteriaAliasRepair,
  criteriaOccurrences,
  criteriaTextFromOccurrences,
  criteriaBoundaryHints,
  criteriaCandidates,
  labelBlock,
  blockHasListItems,
  isCriteriaLabel,
  isSentenceLikeLabel,
  extractCriteria,
  editOpenCriteria,
  mergeNearbyCriteria,
  type NearbyMerge,
  bodyLabels,
  criteriaItemsFromBlock,
  criteriaItemsFromOccurrences,
  criteriaOccurrencesFromLabelBlocks,
  labelBlocksIn,
  unescapeCell,
  formatRow,
  guideBlockLines,
  archiveHeading,
  serializeKeptBodyV3,
  ARCHIVE_HEADING,
  insertBlock,
  insertLines,
  labelName,
  markerPair,
  removeLines,
  removeArchivedPointer,
  setArchivedPointer,
  endsInFence,
  fencedLines,
  replaceCell,
  relabelLine,
  rewriteBlock,
  statusBlockLines,
  tableRange,
  closingCriteriaMismatch,
  closingCriteriaAdvice,
  normalizedCriteriaItems,
} from "./ledger-edit.js";
import {
  filterRows,
  splitFilter,
  findLabel,
  findRow,
  expandIssues,
  formatListedIssue,
  labelsIn,
  openStatusCounts,
  rowIds,
  spanText,
  ledgerSize,
  summaryLine,
  toListedIssue,
  type ListedIssue,
  viewIssue,
  withJsonBody,
  withBody,
  indexWithBody,
  listedBodyScans,
  bodyContentLines,
  criteriaViewText,
  SIZE_HINT_MIN_BYTES,
  SIZE_HINT_MIN_SHARE,
} from "./ledger-read.js";
import { unifiedDiff } from "./write.js";
import { readLedgerDocument, snapshotOf, type LedgerDocument } from "./ledger-document.js";
import { inspectLedger, issueReadDiagnostics } from "./ledger-read-use-cases.js";
import { withArchiveFacts, type CheckFrameSource } from "./archive-check-facts.js";

export { snapshotOf } from "./ledger-document.js";
import { adopt, type Decision } from "./adopt.js";
import { youngDeadHolderWaitMs, describeLock, describeSentinel, lockContent, lockPath, readLock, reclaimStaleLock, removeCheckedLock, unlockChecks, legacyUnlockChecks, LEGACY_UNLOCK_MIN_AGE_MS } from "./lock.js";

/** The skipped marker holds at most this many ids (E133); `new --id N` records a jump only within it (W282 skips a range past 100,000 anyway). */
const MAX_JUMPED_IDS = 100_000;

/** Exit codes, shared by the global and per-command help. */
const EXIT_CODES =
  "Exit codes: 0 ok, 1 no such issue / empty result, 2 usage or I/O error, 3 ledger validation error,\n" +
  "            4 ledger content changed (E130), or the preview token, file or inputs no longer match (E132)\n" +
  "              — re-read or re-run the dry-run, and retry.";

/**
 * Every command, its usage line and the options it accepts. `run` refuses any
 * other option (exit 2) instead of silently ignoring it (dogfood #13/#14):
 * `list --title x` or `new --json` used to "work" and do nothing.
 */
export const COMMANDS = {
  check: { usage: "issuemd check   FILE [--json] [--strict] [--verify-commits]", options: ["json", "strict", "verify-commits"] },
  list: { usage: "issuemd list    FILE [--status S] [--priority P] [--closed | --all] [--expand] [--json [--with-body [--fields LIST|all]]]", options: ["status", "priority", "closed", "all", "expand", "json", "ids-only", "with-body", "fields"] },
  show: { usage: "issuemd show    FILE ID [--body-only | --archived | [--json] [--label NAME [--occurrence N] [--archived]]]", options: ["json", "label", "occurrence", "archived", "body-only"] },
  counts: { usage: "issuemd counts  FILE [--json | --markdown]", options: ["json", "markdown"] },
  find: { usage: "issuemd find    FILE PATTERN [--json] [--positions]  (a pattern with a leading dash goes after '--': issuemd find FILE -- '-x')", options: ["json", "positions"] },
  limits: {
    usage: "issuemd limits  FILE [--body-bytes N] [--body-lines N] [--clear] [--json]\n" +
      "                or: issuemd limits FILE --id ID [--json]",
    options: ["id", "body-bytes", "body-lines", "clear", "dry-run", "if-unchanged", "json"],
  },
  read: { usage: "issuemd read    FILE <H2 heading> | FILE \"TITLE\"|\"### TITLE\" --archived [--occurrence N]", options: ["archived", "occurrence"] },
  new: { usage: "issuemd new     FILE --title T [--id N] [--status S] [--priority P] [--body-file PATH|-] [--allow-duplicate-title] [--json]", options: ["title", "id", "status", "priority", "body-file", "allow-duplicate-title", "dry-run", "if-unchanged", "json"] },
  close: { usage: "issuemd close   FILE ID [--status S] [--criteria TEXT | --criteria-file PATH|- [--replace-archived-criteria] | --criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|-] [--supersedes KEY] [--if-plan TOKEN] [--json]\n" +
    "                or: issuemd close FILE ID ID… [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|-] (--dry-run | --if-unchanged S[-I]) [--json]\n" +
    "                or: issuemd close FILE ID --criteria-to-archive [--summary TEXT | --summary auto] (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd close FILE --criteria-manifest PATH (--dry-run | --if-plan TOKEN) [--json]\n" +
    "                or: issuemd close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S) [--json]",
  options: ["status", "criteria", "criteria-file", "replace-archived-criteria", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file", "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "notes-to-archive", "keep-latest", "if-plan", "dry-run", "archive-patch", "if-unchanged", "json"] },
  reopen: { usage: "issuemd reopen  FILE ID [--status S] [--allow-duplicate-title] [--skeleton] [--json]", options: ["status", "allow-duplicate-title", "skeleton", "dry-run", "if-unchanged", "json"] },
  status: { usage: "issuemd status  FILE ID [ID…] NEW_STATUS [--json]", options: ["dry-run", "if-unchanged", "json"] },
  rename: { usage: "issuemd rename  FILE ID \"NEW TITLE\" [--allow-duplicate-title] [--json]", options: ["allow-duplicate-title", "dry-run", "if-unchanged", "json"] },
  body: { usage: "issuemd body    FILE ID (--body-file PATH|- [--append [--before LABEL [--occurrence N]]] | --move-evidence LABEL [--occurrence N]) [--drop-criteria] [--allow-archived-drop] [--json]\n" +
    "                or: issuemd body FILE ID --drop-block LABEL [--occurrence N] (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd body FILE ID --relabel \"OLD\" --to \"NEW\" [--occurrence K] (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd body FILE --from-manifest PATH (--dry-run | --if-plan TOKEN) [--json]\n" +
    "                or: issuemd body FILE ID --to-archive (--keep-latest N [--keep LABEL …] | --block LABEL … [--occurrence N]) (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd body FILE --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd body FILE ID --from-archive (--dry-run | --if-unchanged S) [--json]",
  options: ["body-file", "from-manifest", "append", "before", "move-evidence", "drop-block", "relabel", "to", "occurrence", "drop-criteria", "allow-archived-drop", "to-archive", "from-archive", "all-open", "keep-latest", "keep", "block", "dry-run", "if-unchanged", "if-plan", "json"] },
  criteria: { usage: "issuemd criteria FILE ID (--criteria TEXT | --criteria-file PATH|-) [--json]", options: ["criteria", "criteria-file", "dry-run", "if-unchanged", "json"] },
  narrow: { usage: "issuemd narrow  FILE ID (--criteria TEXT | --criteria-file PATH|-) [--status S] [--note TEXT | --note-file PATH] [--json]", options: ["criteria", "criteria-file", "status", "note", "note-file", "dry-run", "if-unchanged", "json"] },
  priority: { usage: "issuemd priority FILE ID [ID…] P0|P1|P2|P3|\"\" [--json]", options: ["dry-run", "if-unchanged", "json"] },
  split: { usage: "issuemd split   FILE ID [--json]", options: ["dry-run", "if-unchanged", "json"] },
  prune: { usage: "issuemd prune   FILE ID [--to-archive] (--dry-run | --confirm --if-unchanged SNAPSHOT) [--json]", options: ["to-archive", "confirm", "dry-run", "if-unchanged", "json"] },
  expunge: { usage: "issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S) [--json] (records ledger-relative PATH)", options: ["to", "dry-run", "if-unchanged", "json"] },
  sync: { usage: "issuemd sync    FILE [--guide | --fix-tables | --titles [--prefer body|table] [--move-progress | --drop-progress] | --criteria-labels [--force] | --merge-nearby | --criteria-items [--drop-record ID] [--confirm] | --fix-hashes [--require-complete] | --blank-lines (--dry-run | --if-unchanged S) | --archive-lost (--dry-run | --if-unchanged S) | --expunged (--dry-run | --if-unchanged S)] [--json]", options: ["guide", "fix-tables", "expunged", "archive-lost", "blank-lines", "titles", "criteria-labels", "force", "merge-nearby", "criteria-items", "drop-record", "confirm", "fix-hashes", "require-complete", "prefer", "move-progress", "drop-progress", "dry-run", "if-unchanged", "json"] },
  section: { usage: "issuemd section FILE \"TITLE\"|\"### TITLE\" (--drop | --to-archive | --from-archive) [--occurrence N] (--dry-run | --if-unchanged SNAPSHOT) [--json]", options: ["drop", "to-archive", "from-archive", "occurrence", "dry-run", "if-unchanged", "json"] },
  compact: {
    usage: "issuemd compact FILE [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest PATH] [--close-notes keep-latest=N] (--dry-run | --if-plan TOKEN) [--json]",
    options: ["bodies", "keep", "section", "criteria-manifest", "close-notes", "dry-run", "if-plan", "json"],
  },
  adopt: { usage: "issuemd adopt   FILE [--dry-run] [--report PATH] [--json]", options: ["dry-run", "report", "if-unchanged", "json"] },
  unlock: { usage: "issuemd unlock  FILE (--dry-run | --confirm) [--legacy] [--json]", options: ["dry-run", "confirm", "legacy", "json"] },
} as const satisfies Record<string, { usage: string; options: readonly string[] }>;
type Command = keyof typeof COMMANDS;

function acceptsJson(command: string): boolean {
  if (!Object.hasOwn(COMMANDS, command)) return false;
  const options: readonly string[] = COMMANDS[command as Command].options;
  return options.includes("json");
}

const statusesOf = (kind: "open" | "closed") => Object.entries(STATUS_CLASSES).filter(([, k]) => k === kind).map(([status]) => status);

/** Option help, one entry per flag; continuation lines start with spaces. */
const OPTION_HELP: Record<string, string> = {
  json: "--json                    machine-readable JSON: read views, and a one-line receipt envelope for write commands",
  positions: "--positions               find: include source column numbers in text output",
  version: "--version                 print the installed package version and the running build directory",
  // Built from the one advisory set so help cannot drift from check (dogfood #207).
  strict: `--strict                  check: fail on warnings except the advisory set (${[...STRICT_EXEMPT_WARNINGS].sort().join(", ")})`,
  "verify-commits": "--verify-commits          check: verify commit references in the ledger directory (W240)",
  // Built from the one status table so the open set cannot drift (#232).
  status:
    "--status <S>              list: filter by status (closed statuses alone read the closed table; mixed open+closed needs --all); new/reopen/narrow: any open status; close: a closed status\n" +
    `                            open: ${statusesOf("open").join(" / ")} (new/reopen default 未决, narrow keeps the current one)\n` +
    `                            closed: ${statusesOf("closed").join(" / ")} (default 已修)`,
  priority:
    "--priority <P>            list: filter; new/priority: P0–P3 or \"\" (default P2). issuemd stores the value\n" +
    "                            and defines no tiers; a P1 that no longer matches the issue is yours to change",
  "body-bytes": "--body-bytes <N>          limits: W201 byte limit for one issue body (UTF-8; default 20480)",
  "body-lines": "--body-lines <N>          limits: W201 line limit for one issue body (default 300)",
  clear: "--clear                   limits: remove the marker and use the defaults",
  closed: "--closed                  list: show the closed table instead of the index",
  all: "--all                     list: both tables from one parse (open first, then closed; --json table:\"all\", each issue has table); a closed-category --status alone reads the closed table",
  markdown: "--markdown                counts: print one Markdown bullet with the same counts",
  expand: "--expand                  list: one entry per id (a `20, 24` or `7–20` row becomes several)",
  "ids-only": "--ids-only                list --json: return file, snapshot and row ids (excludes --with-body, --fields and --expand)",
  "with-body":
    "--with-body               list --json: add each issue's body.content and criteriaItems from one parse\n" +
    "                            (instead of one `show --json` call per issue)",
  fields:
    "--fields <list>           list --json --with-body: also include labels, labelBlocks, criteriaBlocks,\n" +
    "                            preamble and/or bodyText (comma-separated), or 'all' for every show --json view",
  label: "--label <NAME>            show: print only the **NAME** block",
  archived:
    "--archived                show --label: read the archived body of a closed issue instead\n" +
    "                            of its table criteria (the table cell is authoritative by default);\n" +
    "                            show FILE ID --archived: the body with moved evidence expanded in place;\n" +
    "                            read FILE \"TITLE\" --archived: the moved content of a section, frame by frame in marker order",
  "body-only": "--body-only               show: print only this issue’s body, ready for --body-file",
  before: "--before <LABEL>          body --append: insert before the unique **LABEL** block",
  note: "--note <TEXT>             close/narrow: one-line review note; close on an open issue needs --status",
  "note-file": "--note-file <path|->      close/narrow: read the review note from a file or stdin",
  supersedes: "--supersedes <KEY>        close: the note corrects this earlier note of the same id (ID.N); the old\n" +
    "                            frame stays, show marks it superseded. One id, one key, needs --note/--note-file",
  "criteria-to-archive": "--criteria-to-archive     close: move a closed row's criteria cell (and its criteria items record) into\n" +
    "                            <stem>.archive.md; the cell becomes a short summary ending in （全文已外移） and a\n" +
    "                            kind=criteria pointer joins 附录. criteriaItems, show --archived and reopen keep\n" +
    "                            reading the original. Closed single-id rows only; needs --dry-run or --if-unchanged",
  "replace-archived-criteria": "--replace-archived-criteria\n" +
    "                            close --criteria/--criteria-file on a closed id whose criteria moved to <stem>.archive.md:\n" +
    "                            write the new cell and drop the criteria pointer (the frame stays; check reports it as\n" +
    "                            W279 until the text is restored or moved again). Without it such a rewrite exits 2;\n" +
    "                            show FILE ID --archived reads the archived text, reopen puts it back into the body",
  summary: "--summary <TEXT|auto>     close --criteria-to-archive: the short cell text (one line; '|' is escaped);\n" +
    "                            auto (the default) writes 「N 条判据」; a summary longer than the cell warns",
  "criteria-manifest": "--criteria-manifest <path> close: move several closed criteria cells in one commit; the manifest is\n" +
    "                            [{\"id\": \"191\", \"summary\": \"TEXT\" | null}] (null = auto), or {\"version\": 1, \"items\": [...]};\n" +
    "                            any bad item writes nothing; preview with --dry-run, apply with --if-plan;\n" +
    "                            compact: the criteria part of a compaction",
  "if-plan": "--if-plan <TOKEN>         close: apply the reviewed note plan or --criteria-manifest preview; body --from-manifest,\n" +
    "                            compact: apply the reviewed intent (v3; unaffected by unrelated edits).\n" +
    "                            Requires the same inputs and ledger file. Compact v3 accepts today or yesterday;\n" +
    "                            changed selections exit 4. Intents over 16 KiB fall back to a v2 whole-file token.\n" +
    "                            Other plans and legacy compact v2:DATE:HASH bind the whole snapshot and write\n" +
    "                            frames with the preview date; v1:HASH still works on the same day",
  title: "--title <T>               new: summary/body title (starts with '-'? write --title=\"-…\")",
  id: "--id <ID>                 limits: read one open body's budget; new: set the issue id explicitly\n" +
    "                            new records jumped ids in the skipped marker (still fileable with --id).\n" +
    "                            new --json: skipped: [{id, cited: [{line}]}] lists the\n" +
    "                            ids this write records as skipped (cited: [] for a jumped id)",
  "allow-duplicate-title":
    "--allow-duplicate-title   write it even though another open issue has the same summary",
  "body-file": "--body-file <path|->      new/body: use bold labels inside the body; no #, ##, or leading ### Issue heading\n" +
    "                            Pass '-' to read from stdin. W201 is advisory; the write still applies",
  "from-manifest":
    "--from-manifest <path>    body: replace several bodies from {\"version\":1,\"items\":[{id,file}]} in one\n" +
    "                            commit; preview with --dry-run, apply with --if-plan <token> from the preview;\n" +
    "                            an item drops **外移记录** pointer blocks only with \"allowRemove\": [\"(archived)\"]",
  append: "--append                  body: add text at the end of the existing issue body",
  "drop-criteria":
    "--drop-criteria           body --body-file: allow the replacement to delete every criteria item (without it\n" +
    "                            that exits 2; to keep them, include the original **验收判据** block in the new body;\n" +
    "                            losing some items is written and named as W276; --append never needs it)",
  "allow-archived-drop":
    "--allow-archived-drop     body --body-file: allow the replacement to delete **外移记录** pointer blocks (their frames in\n" +
    "                            <stem>.archive.md become orphans; without it such a rewrite exits 2; --from-archive first keeps the text)",
  "move-evidence": "--move-evidence <LABEL>   body: move one visible evidence block into 附录 and link it from the body",
  "drop-block": "--drop-block <LABEL>      body: delete one visible non-criteria label block from an open body\n" +
    "                            preview with --dry-run, apply with --if-unchanged",
  drop: "--drop                    section: delete a custom H2 section, or with \"### TITLE\" one H3 subsection inside ## 附录\n" +
    "                            (not frames issuemd manages); preview with --dry-run, apply with --if-unchanged",
  criteria: "--criteria <TEXT>         criteria/narrow/close: one Markdown line, no newline\n" +
    "                            use --criteria-file when the criteria are a list (one item per line)\n" +
    "                            close: table-cell text; on an open id, requires --status; a prose body is backed up to <stem>.archive.md unless --keep-body/--drop-body\n" +
    "                            close: on a closed id, correct the criteria cell only; \\| spells a literal pipe",
  "criteria-file": "--criteria-file <path|->  criteria/narrow: read a criteria block (list lines stay items)\n" +
    "                            Pass '-' to read from stdin; refuses empty input or a label/heading line",
  "archive-patch": "--archive-patch           close: include the full archive diff instead of a frame summary in a body backup preview",
  "criteria-from-body":
    "--criteria-from-body      close: lift the **验收判据** block into the column (the default\n" +
    "                            when the body has one); refuses if it is missing or empty",
  "no-criteria": "--no-criteria             close: leave the criteria cell empty and delete the body (unless kept)",
  "keep-body": "--keep-body               close: keep the body in 附录 instead of backing it up to <stem>.archive.md (W250;\n" +
    "                            reopen restores it; prune --to-archive moves it out later)",
  "to-archive": "--to-archive              prune: move the kept body from 附录 into <stem>.archive.md (a frame + a pointer;\n" +
    "                            reopen still restores it) instead of deleting it\n" +
    "                            body: move old review-round blocks of an open body into <stem>.archive.md (one frame\n" +
    "                            and one **外移记录** pointer block per run); needs --dry-run or --if-unchanged\n" +
    "                            section: move a custom H2 (with its H3/H4) or a 附录 \"### TITLE\" into <stem>.archive.md;\n" +
    "                            the heading stays, followed by one **外移记录** pointer block; a later run moves only\n" +
    "                            what follows the last pointer block (**外移记录 k**)",
  to: "--to <PATH>               expunge: the plain Markdown file the closed rows move to (created with\n" +
    "                            '# Expunged rows from <ledger>' and the closed table's header, else rows join its table;\n" +
    "                            not the ledger, not *.archive.md, not another ledger). Each id's pointers, close notes,\n" +
    "                            criteria items record and kept body follow under '## Attachments of #ID' (verbatim, fenced);\n" +
    "                            archive-file frames stay. The ledger records the ids in its expunged marker and the\n" +
    "                            destination in an issuemd:expunged-to preamble record, relative to the ledger's directory.\n" +
    "                            body --relabel: the new name of the label line (no '**', one line)",
  "from-archive": "--from-archive            body: put every evidence pointer block of an open body back from <stem>.archive.md\n" +
    "                            (the frames stay there); needs --dry-run or --if-unchanged\n" +
    "                            section: put every pointer block of the section back in place",
  "all-open": "--all-open                body --to-archive: every open issue, with --keep-latest N and no ID; ids whose rounds\n" +
    "                            cannot be ordered are skipped and named",
  "keep-latest": "--keep-latest <N>         body --to-archive: keep the newest N review rounds (by date, then round number); N ≥ 1\n" +
    "                            close --notes-to-archive: keep the newest N close notes of the id in 附录; N ≥ 1, required",
  "notes-to-archive": "--notes-to-archive        close: move the id's older close-note frames into <stem>.archive.md (verbatim; one\n" +
    "                            **外移记录** pointer block per id; show still reads them); needs --keep-latest N and\n" +
    "                            --dry-run or --if-unchanged",
  "close-notes": "--close-notes keep-latest=N\n" +
    "                            compact: run close --notes-to-archive --keep-latest N for every id (N ≥ 1, required)\n" +
    "                            as the last part",
  keep: "--keep <LABEL>            body --to-archive --keep-latest, compact --bodies: also keep this round head (repeatable; not counted in N)",
  bodies: "--bodies keep-latest=N    compact: run body --all-open --to-archive --keep-latest N (N ≥ 1) as the last part",
  section: "--section <TITLE>         compact: move this section's text out, as section --to-archive (repeatable; in order)",
  block: "--block <LABEL>           body --to-archive: move exactly this block (repeatable; --occurrence needs a single --block)",
  skeleton: "--skeleton                reopen: rebuild a skeleton body when the archive-file frame the pointer names is\n" +
    "                            missing or unreadable (the pointer is removed; the archive file is left as it is),\n" +
    "                            or when sync --archive-lost recorded the body as lost (a skeleton either way)",
  "drop-body": "--drop-body               close: delete a body that holds prose with no backup and no pointer (git history keeps it);\n" +
    "                            a no-op when nothing would be deleted. Without either flag, close backs a prose body\n" +
    "                            up to <stem>.archive.md first (commit that file with the ledger)",
  guide: "--guide                   sync: rewrite the controlled guide and status blocks",
  "fix-tables": "--fix-tables              sync: add missing table separator rows",
  titles: "--titles                  sync: align body headings with index summaries",
  "criteria-labels": "--criteria-labels         sync: rename one unambiguous nearby criteria label per issue",
  "merge-nearby":
    "--merge-nearby            sync: fold nearby criteria blocks into **验收判据** (pointer/duplicate\n" +
    "                            blocks are removed, new items appended; prose blocks are refused)",
  "criteria-items":
    "--criteria-items          sync: preview the item boundaries a flattened closed cell would be\n" +
    "                            recorded with. Apply with --confirm --if-unchanged S-I from the preview.",
  "drop-record":
    "--drop-record <ID>        sync --criteria-items: remove ID's criteria items record (e.g. a wrong split\n" +
    "                            W274 names). Preview first, then apply with --confirm --if-unchanged S-I.",
  force: "--force                   sync --criteria-labels: rename even when the block has no list items",
  expunged:
    "--expunged                sync: record every id W282 reports as missing in the expunged marker\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  "archive-lost":
    "--archive-lost            sync: when <stem>.archive.md is missing for good, turn every pointer into it into a\n" +
    "                            visible '> 外移内容已丢失：…' line (lost criteria cells end in （全文已丢失）); irreversible.\n" +
    "                            Refused when the file exists or a sibling *.archive.md holds the frames (copy that).\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  "blank-lines":
    "--blank-lines             sync: collapse W286 blank runs in ## 附录 to one (plain prose or complete close-note frames);\n" +
    "                            skips protected Markdown and managed content, and never adds a blank.\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  "fix-hashes": "--fix-hashes              sync: wrap W202 literal hashes in safe body/appendix prose spans",
  "require-complete": "--require-complete        sync --fix-hashes: refuse if any W202 warning would remain",
  confirm: "--confirm                 prune: delete the reviewed archive; sync --criteria-items: apply the preview\n" +
    "                            (both apply with --if-unchanged and the preview's S-I token).\n" +
    "                            unlock: remove a leftover lock after every check passes",
  relabel: "--relabel <OLD>           body: rename one label line to --to NEW (colon, trailing text and round stamp kept;\n" +
    "                            refuses a name already in use and criteria <-> plain; --occurrence K picks the copy)",
  occurrence: "--occurrence <N>          show --label, body --before/--drop-block/--move-evidence/--block/--relabel: pick the Nth copy\n" +
    "                            (1-based) of a label that occurs more than once; section/read --archived: the Nth heading with that title",
  legacy: "--legacy                  unlock: remove a pid-only lock from an older issuemd when its pid is not\n" +
    "                            running on this host and its mtime is at least 10 min old (it records no host)",
  prefer: "--prefer <body|table>     sync --titles: which side wins (default body)",
  "move-progress": "--move-progress           sync --titles: move progress text into the body",
  "drop-progress": "--drop-progress           sync --titles: discard progress text",
  report: "--report <path>           adopt: write the decision list to a new file (or over an earlier report)",
  "dry-run": "--dry-run                 write: print a unified diff, don't modify the file; stderr gives its snapshot",
  "if-unchanged":
    "--if-unchanged <S|S-I>    write: apply a preview with its ifUnchanged token (S-I) or run its nextCommand.\n" +
    "                            S-I binds the file, operation, target and inputs. A mismatch or an older token\n" +
    "                            exits 4 (E132). Re-run --dry-run.\n" +
    "                            snapshot is the file as the command leaves it, a content baseline.\n" +
    "                            A bare S from snapshot checks ledger content only (E130).\n" +
    "                            snapshotBefore (applied writes, --json) is what the write read.",
};

const READ_COMMANDS: Command[] = ["check", "list", "show", "find", "counts", "read"];
const BUILD_DIR = dirname(fileURLToPath(import.meta.url));
const VERSION = (() => {
  for (const path of [resolve(BUILD_DIR, "../package.json"), resolve(BUILD_DIR, "../../package.json")]) {
    try {
      const pkg = JSON.parse(readFileSync(path, "utf8")) as { name?: string; version?: string };
      if (pkg.name === "@blrbiran/issuemd" && pkg.version) return pkg.version;
    } catch {
      // Try the package root relative to the other supported runtime layout.
    }
  }
  return "unknown";
})();
const HELP = [
  "issuemd — read and maintain a single-file Markdown issue ledger",
  "",
  "Usage:",
  ...READ_COMMANDS.map((name) => `  ${COMMANDS[name].usage}`),
  "  issuemd --version",
  "",
  "  [write — atomic, keeps BOM/line endings/mode; --dry-run prints a diff]:",
  ...(Object.keys(COMMANDS) as Command[]).filter((name) => !READ_COMMANDS.includes(name))
    .map((name) => `  ${COMMANDS[name].usage}`),
  "",
  "  issuemd <command> --help   that command's usage and options",
  "",
  "Options:",
  ...Object.values(OPTION_HELP).map((text) => `  ${text}`),
  "",
  EXIT_CODES,
  "",
].join("\n");

/** Option lines that read differently in one command's own --help. */
const COMMAND_OPTION_HELP: Partial<Record<Command, Partial<Record<keyof typeof OPTION_HELP, string>>>> = {
  close: {
    note: "--note <TEXT>             close: a review note; on an open issue it closes it (requires --status), on a closed issue it appends a note",
  },
};

function commandHelp(name: Command): string {
  const { usage, options } = COMMANDS[name];
  // Advertise the new list mode here while preserving the usage printed on errors.
  const helpUsage = name === "list" ? usage.replace("[--with-body", "[--ids-only | --with-body") : usage;
  const lines = [`usage: ${helpUsage}`, ""];
  const own = COMMAND_OPTION_HELP[name] ?? {};
  if (options.length > 0) lines.push("Options:", ...options.map((option) => `  ${own[option as keyof typeof OPTION_HELP] ?? OPTION_HELP[option as keyof typeof OPTION_HELP]}`), "");
  lines.push(EXIT_CODES, "");
  return lines.join("\n");
}

export type WriteMeta = {
  id?: string;
  /** Several ids changed by one write (priority/status batches, dogfood #198). */
  ids?: string[];
  /** An open row that prevented a second new with an equivalent title. */
  existing?: { ids: string[]; summary: string };
  /** Extra envelope fields a verb adds (section summary, dropped blocks). */
  extra?: Record<string, unknown>;
  /** What a refused close would have deleted (round 35 D1). */
  prose?: { lines: number; bytes: number; labels: string[] } | { id: string; lines: number; bytes: number; labels: string[] }[];
  dryRun: boolean;
  /** The ledger's content hash as the command leaves it. */
  snapshot: string;
  /**
   * The content this write read (#268). Set on an applied write only, never on
   * --dry-run; equal to `snapshot` when the write changed nothing.
   */
  snapshotBefore?: string;
  diff?: string;
  receipt?: string;
  report?: string;
  plan?: string;
  /** The trailing batch summary, printed after the preview's apply command. */
  batchLine?: string;
  /** The one command that applies a reviewed preview (dogfood #212). */
  nextCommand?: string;
  /** The 16-hex input digest for a dry run that read input files (#251). */
  inputs?: string;
  /** The full `S-I` (identity + inputs) that applies this preview (round 42, #213). */
  ifUnchanged?: string;
  /** Why `--keep-latest` refused an id (round 38): the order source and its reason. */
  order?: string;
  orderReason?: string;
  warnings: Diagnostic[];
};
type RetryReason = "ledger-changed" | "plan-changed" | "wrong-file" | "inputs-changed" | "lock-held" | "lock-lost" | "input-unstable";
type RetryDetail = {
  snapshot?: string | null;
  inputs?: { expected: string; actual: string; read: { flag: string; path: string }[] };
  lock?: { path: string; pid?: number; host?: string; ageSeconds?: number };
  changed?: { id: string; label: string; why: "changed" | "gone" | "added" }[];
};
type RetryMeta = RetryDetail & { reason: RetryReason; snapshot: string | null };
type ResultMeta = Partial<WriteMeta> & { retry?: RetryMeta };
export type CliResult = { code: number; stdout: string; stderr: string; rawStdout?: true; meta?: ResultMeta; expungedTo?: string; prePublishLedgerRace?: true };

function ok(s: string): CliResult {
  return { code: 0, stdout: s, stderr: "" };
}
function noMatch(s: string): CliResult {
  return { code: 1, stdout: s, stderr: "" };
}
/** A write verb's "no such issue": stderr, so it never mixes into a --dry-run diff on stdout. */
function missingIssue(verb: string, id: string): CliResult {
  const bad = badIdText(verb, id);
  if (bad) return bad;
  return { code: 1, stdout: "", stderr: `issuemd ${verb}: no such issue: ${id}\n` };
}
/** `4-x` is not "absent", it is not an id at all: a usage error (exit 2). */
function badIdText(verb: string, id: string): CliResult | undefined {
  if (parseId(id)) return undefined;
  // A cell like `30, 31` is what `list` prints for one row; passing it back is
  // the natural script mistake. Name the ids and the way forward instead of
  // only "not an issue id" (dogfood #71).
  const spans = parseIds(id);
  if (spans && spans.length > 1) {
    const spelled = spans.map(spanText).join(", ");
    const hint = verb === "show"
      ? "pass one id, or use 'issuemd list FILE --expand'"
      : verb === "priority" || verb === "status"
        ? `pass ids as separate arguments (issuemd ${verb} FILE ${spans.map(spanText).join(" ")} VALUE), or split the row first if one row holds them`
        : `pass one id, or split that row first with 'issuemd split FILE ${spanText(spans[0]!)}'`;
    return err(
      `issuemd ${verb}: '${id}' looks like one row holding ${spans.length} ids (${spelled}), not a single issue; ${hint}\n`,
      2,
    );
  }
  return err(`issuemd ${verb}: '${id}' is not an issue id (expected something like 42 or 393b)\n`, 2);
}
function err(s: string, code = 1): CliResult {
  return { code, stdout: "", stderr: s };
}

/** Hash the bytes on disk at refusal time, including bytes a parser would reject. */
function currentSnapshot(file: string | undefined): string | null {
  if (file == null || file === "-") return null;
  try {
    const current = readBytesNoFollow(realpathSync(file));
    return current ? snapshotOf(current.raw) : null;
  } catch {
    return null;
  }
}

function retry(message: string, reason: RetryReason, detail: RetryDetail = {}): CliResult {
  const snapshot = detail.snapshot === undefined ? currentSnapshot(runInputs.file) : detail.snapshot;
  return { code: 4, stdout: "", stderr: message, meta: { retry: { ...detail, reason, snapshot } } };
}

function withRetrySnapshot(result: CliResult): CliResult {
  const detail = result.meta?.retry;
  if (!detail || detail.reason === "lock-held" || detail.reason === "lock-lost") return result;
  const separator = result.stderr.endsWith("\n") ? "" : "\n";
  return { ...result, stderr: `${result.stderr}${separator}snapshot: ${detail.snapshot} (current; re-run the preview)\n` };
}

const OPTIONS = {
  json: { type: "boolean" },
  positions: { type: "boolean" },
  "help": { type: "boolean", short: "h" },
  version: { type: "boolean" },
  strict: { type: "boolean" },
  "verify-commits": { type: "boolean" },
  markdown: { type: "boolean" },
  // limits
  "body-bytes": { type: "string" },
  "body-lines": { type: "string" },
  clear: { type: "boolean" },
  confirm: { type: "boolean" },
  legacy: { type: "boolean" },
  // list
  status: { type: "string" },
  priority: { type: "string" },
  closed: { type: "boolean" },
  all: { type: "boolean" },
  // show
  label: { type: "string" },
  occurrence: { type: "string" },
  archived: { type: "boolean" },
  "body-only": { type: "boolean" },
  // shared write options
  "dry-run": { type: "boolean" },
  "if-unchanged": { type: "string" },
  "if-plan": { type: "string" },
  // new
  title: { type: "string" },
  id: { type: "string" },
  "allow-duplicate-title": { type: "boolean" },
  "body-file": { type: "string" },
  "from-manifest": { type: "string" },
  "drop-criteria": { type: "boolean" },
  "allow-archived-drop": { type: "boolean" },
  append: { type: "boolean" },
  before: { type: "string" },
  "move-evidence": { type: "string" },
  "drop-block": { type: "string" },
  relabel: { type: "string" },
  drop: { type: "boolean" },
  // close
  criteria: { type: "string" },
  "criteria-file": { type: "string" },
  note: { type: "string" },
  "note-file": { type: "string" },
  supersedes: { type: "string", multiple: true },
  "archive-patch": { type: "boolean" },
  "criteria-from-body": { type: "boolean" },
  "no-criteria": { type: "boolean" },
  "keep-body": { type: "boolean" },
  "drop-body": { type: "boolean" },
  skeleton: { type: "boolean" },
  "to-archive": { type: "boolean" },
  to: { type: "string" },
  "criteria-to-archive": { type: "boolean" },
  "replace-archived-criteria": { type: "boolean" },
  summary: { type: "string" },
  "criteria-manifest": { type: "string" },
  "from-archive": { type: "boolean" },
  "all-open": { type: "boolean" },
  "keep-latest": { type: "string" },
  "notes-to-archive": { type: "boolean" },
  "close-notes": { type: "string" },
  bodies: { type: "string" },
  section: { type: "string", multiple: true },
  keep: { type: "string", multiple: true },
  block: { type: "string", multiple: true },
  // sync
  guide: { type: "boolean" },
  "fix-tables": { type: "boolean" },
  titles: { type: "boolean" },
  "criteria-labels": { type: "boolean" },
  "merge-nearby": { type: "boolean" },
  "criteria-items": { type: "boolean" },
  "drop-record": { type: "string" },
  force: { type: "boolean" },
  "fix-hashes": { type: "boolean" },
  expunged: { type: "boolean" },
  "archive-lost": { type: "boolean" },
  "blank-lines": { type: "boolean" },
  "require-complete": { type: "boolean" },
  prefer: { type: "string" },
  "move-progress": { type: "boolean" },
  "drop-progress": { type: "boolean" },
  // adopt
  report: { type: "string" },
  // list
  expand: { type: "boolean" },
  "ids-only": { type: "boolean" },
  "with-body": { type: "boolean" },
  fields: { type: "string" },
} satisfies NonNullable<ParseArgsConfig["options"]>;

/** Commands that change the ledger; the only ones that accept `--json` receipts. */
const WRITE_COMMANDS = new Set<string>([
  "new", "close", "reopen", "status", "rename", "body", "criteria", "narrow",
  "priority", "split", "prune", "expunge", "sync", "adopt", "limits", "section", "compact",
]);
/** Write commands whose second positional (after FILE) is one issue id. */
const PER_ID_WRITES = new Set<string>(["close", "reopen", "status", "rename", "body", "criteria", "narrow", "priority", "split", "prune"]);

function jsonReadFailure(command: string, result: CliResult): CliResult {
  const { code, stderr, meta } = result;
  if (code === 0 || result.stdout !== "") return result;
  // `show` id misses already include the requested id and ledger snapshot.
  const body = { ok: false, code, command, id: meta?.id, error: stderr.trimEnd(), snapshot: meta?.snapshot };
  return { code, stdout: JSON.stringify(body) + "\n", stderr };
}

/**
 * One JSON object per write, so a script can read `snapshot`, `warnings` and
 * the failure code without scraping stderr (dogfood #164). Text mode never
 * reaches this function. On failure stdout still carries the envelope and
 * stderr keeps the human text; the exit code is unchanged.
 */
function jsonWriteResult(command: string, result: CliResult): CliResult {
  if (result.code !== 0) {
    const body: Record<string, unknown> = { ok: false, code: result.code, command, error: result.stderr.trimEnd() };
    if (result.meta?.id) body.id = result.meta.id;
    if (result.meta?.ids) body.ids = result.meta.ids;
    if (result.meta?.prose) body.prose = result.meta.prose;
    if (result.meta?.existing) {
      const { ids, summary } = result.meta.existing;
      if (ids.length === 1 && parseId(ids[0]!)) body.existingId = ids[0];
      else body.existingIds = ids;
      body.existingSummary = summary;
    }
    if (result.meta?.snapshot) body.snapshot = result.meta.snapshot;
    if (result.meta?.dryRun != null) body.dryRun = result.meta.dryRun;
    if (result.meta?.report) body.report = result.meta.report;
    if (result.meta?.nextCommand) body.nextCommand = result.meta.nextCommand;
    if (result.meta?.order) body.order = result.meta.order;
    if (result.meta?.orderReason) body.orderReason = result.meta.orderReason;
    if (result.expungedTo !== undefined) body.expungedTo = result.expungedTo;
    if (result.code === 4) Object.assign(body, result.meta?.retry);
    return { code: result.code, stdout: JSON.stringify(body) + "\n", stderr: result.stderr };
  }
  const meta = result.meta;
  const body: Record<string, unknown> = { ok: true, code: 0, command };
  if (meta?.id) body.id = meta.id;
  if (meta?.ids) body.ids = meta.ids;
  body.dryRun = meta?.dryRun ?? false;
  if (meta?.snapshot) body.snapshot = meta.snapshot;
  if (meta?.snapshotBefore) body.snapshotBefore = meta.snapshotBefore;
  if (meta?.inputs) body.inputs = meta.inputs;
  if (meta?.ifUnchanged) body.ifUnchanged = meta.ifUnchanged;
  if (meta?.receipt) body.receipt = meta.receipt;
  // Text mode carries notices on stderr (W250, skip notes, drop receipts,
  // W201 hints). A --json caller must still see them; fold every non-receipt
  // line into `report` so nothing a text user learns is lost (review finding 2).
  // `commit` prints meta.report on stderr too; subtract it line by line (as a
  // multiset) so each notice appears once in `report` (dogfood #204).
  const reported = new Map<string, number>();
  for (const line of (meta?.report ?? "").split("\n")) if (line) reported.set(line, (reported.get(line) ?? 0) + 1);
  const stray = result.stderr.split("\n")
    .filter((line) => {
      if (line === "" || line.startsWith("wrote ") || line.startsWith("snapshot: ") || line.startsWith("next: ")) return false;
      const left = reported.get(line) ?? 0;
      if (left === 0) return true;
      reported.set(line, left - 1);
      return false;
    })
    .join("\n");
  const report = [meta?.report?.trimEnd(), stray].filter(Boolean).join("\n");
  if (report) body.report = report + "\n";
  if (meta?.plan) body.plan = meta.plan;
  if (meta?.nextCommand) body.nextCommand = meta.nextCommand;
  if (meta?.diff) body.diff = meta.diff;
  if (meta?.extra) Object.assign(body, meta.extra);
  body.warnings = meta?.warnings ?? [];
  // `new` prints only the id on stdout; keep it reachable for scripts.
  const printed = result.stdout.trim();
  // A dry run prints the diff on stdout; `diff` already carries it (dogfood #212).
  if (printed && printed !== "(no changes)" && printed !== meta?.diff?.trim()) body.stdout = printed;
  if (printed === "(no changes)") body.noChanges = true;
  return { code: 0, stdout: JSON.stringify(body) + "\n", stderr: "" };
}

/**
 * `list` is the only verb where a filter names a set (dogfood #200). Node's
 * parseArgs keeps only the last value of a repeated option, so
 * `--priority P0 --priority P1` silently dropped P0. Fold repeats and commas
 * into one comma string before parsing; every other command keeps the
 * last-value rule.
 */
function mergeListFilters(argv: string[]): string[] {
  if (argv[0] !== "list") return argv;
  const out: string[] = [];
  const seen = new Map<string, { index: number; values: string[] }>();
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    let consumed = false;
    for (const name of ["--priority", "--status"] as const) {
      if (token === name && index + 1 < argv.length) {
        const entry = seen.get(name);
        if (entry) {
          entry.values.push(argv[index + 1]!);
          out[entry.index] = `${name}=${entry.values.join(",")}`;
        } else {
          seen.set(name, { index: out.push(`${name}=${argv[index + 1]}`) - 1, values: [argv[index + 1]!] });
        }
        index++;
        consumed = true;
        break;
      }
      if (token.startsWith(`${name}=`)) {
        const value = token.slice(name.length + 1);
        const entry = seen.get(name);
        if (entry) {
          entry.values.push(value);
          out[entry.index] = `${name}=${entry.values.join(",")}`;
        } else {
          seen.set(name, { index: out.push(token) - 1, values: [value] });
        }
        consumed = true;
        break;
      }
    }
    // A lone `--priority` (no value) falls through so parseArgs still reports
    // the missing argument; everything not merged passes through untouched.
    if (!consumed) out.push(token);
  }
  return out;
}

/** The archive file a default close would write for `file`, for hints. */
function archiveNameHint(file: string): string {
  try {
    return archiveNameOf(lstatSync(file).isSymbolicLink() ? realpathSync(file) : file) ?? "<stem>.archive.md";
  } catch {
    return "<stem>.archive.md";
  }
}

/** Shell-state safety: wrap an argument in single quotes so it pastes back as one word. */
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** How a reviewed preview is applied (#242). */
export type ApplyMode = { kind: "if-unchanged" } | { kind: "confirm" } | { kind: "if-plan"; token: string };

/** The flags that gate an apply: they are replaced, never carried over from the preview's argv. */
const APPLY_GATE_VALUES = new Set(["--if-unchanged", "--if-plan", "--report"]);
const APPLY_GATE_SWITCHES = new Set(["--dry-run", "--json", "--confirm", "--archive-patch"]);

/**
 * A word that pastes back unchanged in sh, bash and zsh stays bare; anything
 * else is single-quoted. A leading `=` is quoted too: zsh expands `=cmd` to a path.
 */
const shellWord = (value: string) => /^[A-Za-z0-9_@%+:,./-][A-Za-z0-9_@%+=:,./-]*$/.test(value) ? value : shellQuote(value);

/**
 * The command that applies exactly this preview (#242): the preview's argv
 * without `--dry-run`/`--json` (and without any gate it already carried),
 * plus the apply flags. `token` is the `--if-unchanged` value, `S` or `S-I`.
 * `adopt --report` is dropped too: the preview already wrote that new file.
 */
export function nextCommandFor(argv: string[], apply: ApplyMode, token: string): string {
  const kept: string[] = [];
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index]!;
    if (!positional) {
      if (word === "--") positional = true;
      else if (APPLY_GATE_SWITCHES.has(word)) continue;
      else if (APPLY_GATE_VALUES.has(word)) { index++; continue; }
      else if ([...APPLY_GATE_VALUES].some((flag) => word.startsWith(`${flag}=`))) continue;
    }
    kept.push(word);
  }
  const gate = apply.kind === "if-plan" ? ["--if-plan", apply.token]
    : apply.kind === "confirm" ? ["--confirm", "--if-unchanged", token]
    : ["--if-unchanged", token];
  // After `--` every word is positional, so the gate goes before it.
  const end = kept.indexOf("--");
  const words = end < 0 ? [...kept, ...gate] : [...kept.slice(0, end), ...gate, ...kept.slice(end)];
  return ["issuemd", ...words].map(shellWord).join(" ");
}

/**
 * The user's own command with some flags dropped and `extra` added (before
 * `--`, after which every word is positional), quoted to paste back as is.
 * `extra` is our own shell-safe text and is not quoted (`--status 已修`).
 * Refusals use it to print the command that would have worked (#265).
 */
function replayCommand(argv: string[], drop: ReadonlySet<string>, extra: string): string {
  const kept: string[] = [];
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index]!;
    if (!positional) {
      if (word === "--") positional = true;
      else if (drop.has(word)) { index++; continue; }
      else if ([...drop].some((flag) => word.startsWith(`${flag}=`))) continue;
    }
    kept.push(word);
  }
  const end = kept.indexOf("--");
  const quoted = (words: string[]) => words.map(shellWord);
  const words = end < 0 ? [...quoted(kept), extra] : [...quoted(kept.slice(0, end)), extra, ...quoted(kept.slice(end))];
  return ["issuemd", ...words].join(" ");
}

/**
 * When `find FILE PATTERN` gets a `-`-prefixed pattern, parseArgs reports it as
 * an unknown option and its suggested snippet cannot be run (dogfood #197).
 * Recover the pattern and the FILE from argv and print the working command.
 */
function findDashPatternHint(argv: string[], error: Error): string | undefined {
  if (argv[0] !== "find") return undefined;
  if ((error as NodeJS.ErrnoException).code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION") return undefined;
  // Node reports `-f`; Bun's parseArgs reports `f`. Either way the raw argv
  // word below is the authority.
  const reported = /Unknown option '(.+?)'/.exec(error.message)?.[1];
  if (!reported) return undefined;
  const positionals = argv.slice(1).filter((arg) => !arg.startsWith("-"));
  const file = positionals[0];
  if (!file) return undefined;
  // Node splits `-file` into short options and reports only `-f` (dogfood
  // #208); the pattern is the raw argv word that no known option explains.
  const known = (arg: string) => arg.startsWith("--")
    ? Object.hasOwn(OPTIONS, arg.slice(2).split("=")[0]!)
    : arg.length === 2 && Object.values(OPTIONS).some((option) => "short" in option && option.short === arg[1]);
  const raw = argv.slice(1).filter((arg) => arg.startsWith("-") && arg !== "--" && arg !== "-" && !known(arg));
  if (raw.length !== 1) {
    return `issuemd: Unknown option '${reported}'.\n` +
      `To search for a pattern starting with '-', put it after FILE and '--': issuemd find ${shellQuote(file)} -- 'PATTERN'\n` +
      "Try 'issuemd --help'.\n";
  }
  const token = raw[0]!;
  return `issuemd: Unknown option '${token}'.\n` +
    "To search for a pattern starting with '-', put it after FILE and '--':\n" +
    `  issuemd find ${shellQuote(file)} -- ${shellQuote(token)}\n` +
    `If '${token}' was meant as an option, run 'issuemd find --help'.\n` +
    "Try 'issuemd --help'.\n";
}

type BinResult = CliResult & { stdoutChunks?: Iterable<string> };

export async function run(argv: string[]): Promise<CliResult> {
  return runCommand(argv, false);
}

/** The bin can stream results without changing the materialized run() API. */
export async function runForBin(argv: string[]): Promise<BinResult> {
  return runCommand(argv, true);
}

function runCommand(argv: string[], streamOutput: boolean): BinResult {
  const rawArgv = argv;
  argv = mergeListFilters(argv);
  runArgv = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (e) {
    const error = e as Error;
    // Stop before `--` so permissive parsing cannot consume it as a value.
    const delimiter = rawArgv.indexOf("--");
    const optionEnd = delimiter < 0 ? rawArgv.length : delimiter;
    const { values: flags, positionals } = parseArgs({
      args: rawArgv.slice(0, optionEnd),
      options: OPTIONS,
      allowPositionals: true,
      strict: false,
    });
    const word = positionals[0] ?? rawArgv[optionEnd + 1];
    // Keep the copyable `find` hint and the `body`/`new` input hint when
    // formatting the same parse failure for JSON callers (#197, #226).
    const dash = findDashPatternHint(argv, error);
    const inline = /Unknown option '(--(?:body|body-text|text|content))'/.exec(error.message)?.[1];
    const hint = /ambiguous/.test(error.message)
      ? "A value that starts with '-' must be attached with '=', e.g. --title=\"--body-file is confusing\".\n"
      : "";
    let message = dash ?? `issuemd: ${error.message}\n${hint}Try 'issuemd --help'.\n`;
    if (inline && (word === "body" || word === "new")) {
      message = `issuemd ${word}: there is no ${inline} option; body text comes from a file or stdin with --body-file PATH|-, e.g.\n` +
        `  printf '%s\\n' 'text' | issuemd ${word === "body" ? "body FILE ID --append" : "new FILE --title T"} --body-file -\n`;
    }
    const refusal = err(message, 2);
    if (word == null || !acceptsJson(word) || flags.json !== true) return refusal;
    // `--help` / `--version` suppress the envelope only for read commands; a
    // write command that produced one before round 42 still does (#282 fix wave).
    const write = WRITE_COMMANDS.has(word) && !(word === "limits" && flags.id !== undefined);
    if ((flags.help !== undefined || flags.version !== undefined) && !write) return refusal;
    return jsonReadFailure(word, refusal);
  }

  const { values, positionals } = parsed;
  const head = positionals[0];
  if (head == null) {
    if (values.version) return ok(`${VERSION} (build: ${BUILD_DIR})\n`);
    return values.help ? ok(HELP) : err("issuemd: missing command. Try 'issuemd list FILE' or 'issuemd --help'\n", 2);
  }
  if (Object.hasOwn(COMMANDS, head)) {
    const command = head as Command;
    if (values.help) return ok(commandHelp(command));
    const allowed: readonly string[] = COMMANDS[command].options;
    const stray = Object.keys(values).filter((name) => !allowed.includes(name));
    if (stray.length > 0) {
      const refusal = err(
        `issuemd ${command}: ${stray.map((name) => `--${name}`).join(", ")} ${stray.length > 1 ? "are" : "is"} ` +
          `not supported by '${command}'\nusage: ${COMMANDS[command].usage}\n`,
        2,
      );
      return values.json && allowed.includes("json") ? jsonReadFailure(command, refusal) : refusal;
    }
  }
  const limitsRead = head === "limits" && values.id != null;
  const isWrite = WRITE_COMMANDS.has(head) && !limitsRead;
  // Hex is case-insensitive; snapshots are printed (and compared) in lower case.
  if (typeof values["if-unchanged"] === "string") values["if-unchanged"] = values["if-unchanged"].toLowerCase();
  // The read mode rejects the flag itself, regardless of its value.
  const expected = limitsRead ? undefined : values["if-unchanged"];
  const gate = expected == null ? undefined : parseIfUnchanged(expected);
  if (expected != null && !gate) {
    const refusal = err(
      `issuemd: --if-unchanged expects a 16-hex-digit content snapshot or the S-I token printed by the preview, got '${expected}'\n`,
      2,
    );
    return isWrite && values.json ? jsonWriteResult(head, refusal) : refusal;
  }
  // Keep the snapshot available for verbs that require a gate. The full
  // token is checked when the target ledger is opened (round 42 B3, #213).
  if (gate) values["if-unchanged"] = gate.ledger;
  const expungeDestination = head === "expunge" && typeof values.to === "string" ? resolveExpungeDestination(values.to) : undefined;
  const destination = expungeDestination && !("refusal" in expungeDestination) ? expungeDestination : undefined;
  const canonicalTo = destination && expungeOperationDestination(destination.path, destination.dirStat);
  runInputs = { reads: [], gate, file: positionals[1], destination: canonicalTo,
    operation: isWrite ? operationDigest(head, positionals.slice(2), canonicalTo === undefined ? values : { ...values, to: canonicalTo }) : undefined,
    rejectOperation: gate?.operation && (values["if-plan"] != null || (head === "adopt" && !values["dry-run"] && values.report != null))
      ? "use a single preview gate and do not add a report to an apply command" : undefined,
  };
  runPreview = undefined;
  runPreviewToken = undefined;

  const dispatch = (): BinResult => {
  switch (head) {
    case "check":
      return cmdCheck(positionals.slice(1), values);
    case "find":
      return cmdFind(positionals.slice(1), values, streamOutput);
    case "list":
      return cmdList(positionals.slice(1), values);
    case "show":
      return cmdShow(positionals.slice(1), values);
    case "counts":
      return cmdCounts(positionals.slice(1), values);
    case "limits":
      return cmdLimits(positionals.slice(1), values);
    case "read":
      return cmdRead(positionals.slice(1), values);
    case "new":
      return cmdNew(positionals.slice(1), values);
    case "close":
      return cmdClose(positionals.slice(1), values);
    case "reopen":
      return cmdReopen(positionals.slice(1), values);
    case "status":
      return cmdStatus(positionals.slice(1), values);
    case "rename":
      return cmdRename(positionals.slice(1), values);
    case "body":
      return cmdBody(positionals.slice(1), values);
    case "criteria":
      return cmdCriteria(positionals.slice(1), values);
    case "narrow":
      return cmdNarrow(positionals.slice(1), values);
    case "priority":
      return cmdPriority(positionals.slice(1), values);
    case "split":
      return cmdSplit(positionals.slice(1), values);
    case "prune":
      return cmdPrune(positionals.slice(1), values);
    case "expunge":
      return cmdExpunge(positionals.slice(1), values);
    case "section":
      return cmdSection(positionals.slice(1), values);
    case "sync":
      return cmdSync(positionals.slice(1), values);
    case "compact":
      return cmdCompact(positionals.slice(1), values);
    case "adopt":
      return cmdAdopt(positionals.slice(1), values);
    case "unlock":
      return cmdUnlock(positionals.slice(1), values);
    default:
      return err(
        `issuemd: unknown command '${head}'. Try 'issuemd list FILE' or 'issuemd --help'\n`,
        2,
      );
  }
  };
  const dispatched = withInputSnapshot(dispatch());
  const batchLine = dispatched.meta?.batchLine;
  const reported = batchLine ? { ...dispatched, stderr: dispatched.stderr + batchLine } : dispatched;
  const result = isWrite ? withNextCommand(argv, reported) : reported;
  if (!values.json) return withRetrySnapshot(result);
  if (!isWrite) return acceptsJson(head) ? jsonReadFailure(head, result) : result;
  // Every per-id write names its id in the envelope, even when the verb did
  // not set meta.id itself (reopen did not, dogfood #204).
  const id = PER_ID_WRITES.has(head) ? positionals[2] : undefined;
  const tagged = id != null && /^[0-9]+[a-z]?$/i.test(id) && !result.meta?.id && !result.meta?.ids
    ? { ...result, meta: { ...(result.meta ?? {}), id } } as CliResult
    : result;
  return jsonWriteResult(head, tagged);
}

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

// ---- shared helpers ----------------------------------------------------

/**
 * Read `file` from disk or stdin. Returns a CliResult on failure so callers
 * can just forward it — no raw ENOENT stack traces reach the user.
 */
function loadFile(file: string): LedgerDocument | CliResult {
  try {
    const document = readLedgerDocument(file);
    // Stdin has no directory and no archive file (spec §1); only a named file is checked.
    const archived = file === "-" ? undefined : archiveFileRefusal(file, document.src);
    return archived ?? document;
  } catch (e) {
    const msg = (e as NodeJS.ErrnoException).code === "ENOENT"
      ? `issuemd: cannot open '${file}': not found\n`
      : `issuemd: cannot open '${file}': ${(e as Error).message}\n`;
    return err(msg, 2);
  }
}

/**
 * An archive file passed where a ledger belongs (round 36 spec §1). Parsing it
 * as a ledger would report a pile of missing sections, and a write would try
 * to turn it into one; name the ledger instead.
 */
function archiveFileRefusal(file: string, text: string): CliResult | undefined {
  const ledger = archiveHeaderLedger(text);
  if (ledger === undefined) return undefined;
  return err(`issuemd: '${file}' is the archive file of '${join(dirname(file), ledger)}'; pass the ledger\n`, 2);
}

/** `parseLedger` returns diagnostics instead of throwing; views need them up front. */
function unusableLedger(ledger: ReturnType<typeof parseLedger>): CliResult | null {
  const missing = ledger.errors.filter(({ code }) => code === "E120");
  if (missing.length === 0) return null;
  return err(missing.map(({ code, message }) => `${code}: ${message}`).join("\n") + "\n", 3);
}

function formatDiagnostics(diagnostics: Diagnostic[]): string {
  return diagnostics
    .map(({ code, line, id, message }) => `  L${line}${id ? ` #${id}` : ""} ${code}: ${message}`)
    .join("\n");
}


/** Drop leading and trailing blank lines; internal ones are content. */
function trimBlank(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  return lines.slice(start, end);
}

// ---- read commands -----------------------------------------------------

/**
 * The archive file for `check`, resolved like a write resolves the ledger (a
 * symlinked ledger's archive sits beside its target). Absent and pointer-free
 * is the common case and reports nothing.
 */
/** `archiveForCheck`, read at most once (a batch plans many ids on one archive). */
function onceArchive(file: string): () => ArchiveRead | undefined {
  let read: { value: ArchiveRead | undefined } | undefined;
  return () => (read ??= { value: archiveForCheck(file) }).value;
}

function ledgerFilePath(file: string): string {
  return lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
}

function archiveForCheck(file: string, siblings = true): ArchiveRead | undefined {
  try {
    const path = ledgerFilePath(file);
    // Siblings are read only when the archive is missing (#258 hint).
    return readArchiveFor(path, { siblings });
  } catch (error) {
    return archiveReadThrew(error);
  }
}

/** Round 40 §4: archive-file frames per kind, with payload bytes (lines joined by LF, as hashed). */
function framesByKind(frames: readonly { kind: string; payload: readonly string[] }[]): Record<string, { frames: number; bytes: number }> {
  const out: Record<string, { frames: number; bytes: number }> = {};
  for (const { kind, payload } of frames) {
    const entry = out[kind] ??= { frames: 0, bytes: 0 };
    entry.frames++;
    entry.bytes += Buffer.byteLength(payload.join("\n"));
  }
  return out;
}

/** `readArchiveFor` that reports a throw (an unlistable directory, say) as a problem instead (parked item 5). */
function readArchiveOrProblem(path: string): ArchiveRead {
  try {
    return readArchiveFor(path);
  } catch (error) {
    return archiveReadThrew(error);
  }
}
const archiveReadThrew = (error: unknown): ArchiveRead => ({ problem: `cannot read the archive file: ${(error as Error).message}` });

function cmdCheck(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.check.usage}\n`, 2);
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  try {
    let archiveMeta: { name: string; bytes: number; frames: number; byKind: Record<string, { frames: number; bytes: number }>; duplicates?: number } | undefined;
    const { ledger, archive, siblings: siblingScan, report, notes } = inspectLedger(loaded, file, {
      strict: v.strict,
      readArchive: () => {
        try { return readArchiveForCheck(ledgerFilePath(file)); }
        catch (error) { return archiveReadThrew(error); }
      },
      withSource: file === "-" ? undefined : (consume) => {
        try {
          return withArchiveFacts(ledgerFilePath(file), loaded.parsed(), (source) => {
            archiveMeta = archiveMetaOf(source, archiveNameHint(file));
            return consume(source);
          });
        } catch (error) {
          const failure = archiveReadThrew(error);
          return { problem: failure.problem };
        }
      },
      bodySizeAdvice: (ledger, raw, siblings) => checkBodyAdvice(file, ledger, raw, siblings),
      verifyCommits: v["verify-commits"],
    });
    const code = report.ok ? 0 : 3;
    // Cache the completed probe, including a successful (undefined) result.
    let archiveProbe: { blocked: ReturnType<typeof archiveWriteBlocked> } | undefined;
    const probe = () => (archiveProbe ??= { blocked: archiveWriteBlocked(file, ledger, siblingScan) }).blocked;
    const archiveFile = archiveMeta ?? (archive?.parsed && archive.name
      ? { name: archive.name, bytes: archive.bytes ?? 0, frames: archive.parsed.frames.length, byKind: framesByKind(archive.parsed.frames), ...(archive.parsed.duplicates > 0 ? { duplicates: archive.parsed.duplicates } : {}) }
      : undefined);
    if (v.json) {
      const size = { ...ledgerSize(ledger, loaded.src, loaded.raw), ...(archiveFile ? { archiveFile } : {}) };
      const compaction = compactionReport(ledger, file, probe);
      return {
        code,
        stdout: JSON.stringify({ ...report, ...citedRowsField(ledger), limits: effectiveLimits(ledger), references: referenceBounds(ledger), size, snapshot: loaded.textSnapshot(), compaction, ...(notes.length ? { notes } : {}), ...diagnosticsField(report.errors, report.warnings) }, null, 2) + "\n",
        stderr: "",
      };
    }
    const lines = [`file: ${file}`, summaryLine(report.counts, openStatusCounts(ledger.rows.open))];
    for (const [severity, diagnostics] of [["error", report.errors], ["warning", report.warnings]] as const) {
      const groups = new Map<string, Diagnostic[]>();
      for (const diagnostic of diagnostics) {
        const group = groups.get(diagnostic.code) ?? [];
        group.push(diagnostic);
        groups.set(diagnostic.code, group);
      }
      for (const [groupCode, all] of groups) {
        lines.push(`${severity} ${groupCode} x${all.length}`);
        // A missing archive file makes every pointer into it a W278 with the
        // same advice: one line here, every entry in --json (#258).
        const rolled = groupCode === "W278" && archive?.name ? all.filter((diagnostic) => diagnostic[MISSING_ARCHIVE_ADVICE] !== undefined) : [];
        if (rolled.length > 0) {
          const advice = rolled[0]![MISSING_ARCHIVE_ADVICE]!;
          lines.push(`  L${Math.min(...rolled.map(({ line }) => line))}: ${rolled.length} archive pointer(s)/marker(s) lead into ${archive!.name}, which is missing; ${advice}`);
        }
        const group = rolled.length > 0 ? all.filter((diagnostic) => !rolled.includes(diagnostic)) : all;
        const displayed = groupCode === "W202" ? group : group.slice(0, 3);
        for (const { line, column, id, message, expected, actual } of displayed) {
          const details = expected === undefined
            ? ""
            : ` (expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)})`;
          lines.push(`  L${line}${column == null ? "" : `:${column}`}${id ? ` #${id}` : ""}: ${message}${details}`);
        }
        if (groupCode !== "W202" && group.length > 3) lines.push(`  … (${group.length - 3} more, use --json for all)`);
      }
    }
    const size = ledgerSize(ledger, loaded.src);
    const archived = (size.archivedBlocks > 0 ? ` · archived ${size.archivedLines} in ${size.archivedBlocks} block(s)` : "") +
      (size.strayAppendixBytes > 0 ? ` · stray 附录 text ${size.strayAppendixBytes} bytes` : "");
    const warningGroups = [
      ["format", report.warnings.filter(({ code }) => code === "W202").length],
      // W272 (archive volume) is an artifact count like W250, not "other" (dogfood #193).
      ["artifacts", report.warnings.filter(({ code }) => code === "W201" || code === "W250" || code === "W272").length],
      // `strict` counts the warnings that fail --strict; `other` is advisory
      // only, so the summary says what actually blocks (dogfood #115).
      ["strict", report.warnings.filter(({ code }) => !STRICT_EXEMPT_WARNINGS.has(code)).length],
      ["other", report.warnings.filter(({ code }) => STRICT_EXEMPT_WARNINGS.has(code) && code !== "W202" && code !== "W201" && code !== "W250" && code !== "W272").length],
    ].filter(([, count]) => Number(count) > 0).map(([name, count]) => `${String(name)} ${Number(count)}`).join(", ");
    if (v.strict && report.errors.length === 0 && !report.ok) {
      const blocking = new Map<string, number>();
      for (const { code: blocker } of report.warnings) {
        if (!STRICT_EXEMPT_WARNINGS.has(blocker)) blocking.set(blocker, (blocking.get(blocker) ?? 0) + 1);
      }
      lines.push(`--strict fails on: ${[...blocking].map(([name, count]) => `${name} x${count}`).join(", ")} (advisory warnings do not count)`);
    }
    if (archiveFile?.duplicates) {
      lines.push(`note: ${archiveFile.name} has ${archiveFile.duplicates} duplicate frame(s) (identical copies, e.g. from a git merge); each counts once`);
    }
    lines.push(
      `${report.errors.length} errors, ${report.warnings.length} warnings${warningGroups ? ` · ${warningGroups}` : ""} · ${(size.bytes / 1024).toFixed(1)} KiB / ${size.lines} lines · body ${size.bodyLines}${archived}`,
    );
    for (const note of notes) lines.push(`note: ${note}`);
    // Round 38 §4.4: at most one advisory line, never a warning.
    const compaction = compactionReport(ledger, file, probe);
    if (compaction.candidates.length > 0) {
      const held = `compaction: ${compaction.candidates.length} issue(s) hold ${(compaction.bytes / 1024).toFixed(1)} KiB of older rounds`;
      lines.push(compaction.blocked
        ? `${held}, but archive writes are blocked: ${compaction.blocked}`
        // Stdin has no file to move rounds into: no command to suggest.
        : file === "-" ? held : `${held} — issuemd body ${shellQuote(file)} --all-open --to-archive --keep-latest 1 --dry-run`);
    }
    // Round 41 B2: a big ledger mostly made of open bodies says where the bytes are.
    if (size.bytes >= SIZE_HINT_MIN_BYTES && size.openBodies.share >= SIZE_HINT_MIN_SHARE) {
      const blocked = file === "-" ? undefined : probe();
      const head = `size: open bodies hold ${(size.openBodies.bytes / 1024).toFixed(1)} KiB (${Math.round(size.openBodies.share * 100)}%); largest ${size.openBodies.largest.map(({ id, bytes }) => `#${id} ${(bytes / 1024).toFixed(1)} KiB`).join(", ")}`;
      if (blocked && compaction.candidates.length > 0 && compaction.blocked) {
        // Final review Minor 2: the compaction line already gave the reason and the way out.
        lines.push(`${head}; archive writes are blocked (see the compaction line above), so closing issues will not shrink it`);
      } else if (blocked) {
        // A missing archive's reason already says restore / --archive-lost (or
        // reopen a kept body) once; give it the real file instead of repeating it.
        const reason = blocked.archiveMissing
          ? blocked.reason.replace(/issuemd (sync|reopen) FILE /gu, (_, verb: string) => `issuemd ${verb} ${shellQuote(file)} `)
          : blocked.reason;
        lines.push(`${head}; archive writes are blocked (${reason}), so closing issues will not shrink it`);
      } else {
        const name = archiveNameHint(file);
        lines.push(`${head}; closing a finished issue moves its body to ${name}${file === "-" ? "" : ` (issuemd close ${shellQuote(file)} ID --dry-run)`}`);
      }
    }
    return { code, stdout: lines.join("\n") + "\n", stderr: "" };
  } catch (error) {
    return err(`issuemd check: ${(error as Error).message}\n`, 2);
  }
}

function cmdFind(rest: string[], v: Values, streamOutput: boolean): BinResult {
  const [file, pattern] = rest;
  if (!file || !pattern || /[\r\n]/.test(pattern) || rest.length !== 2) {
    return err(`usage: ${COMMANDS.find.usage}\nProvide a non-empty single-line literal pattern. For a leading dash, put -- before the pattern.\n`, 2);
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const { errors, warnings } = checkParsedLedger(ledger, file);
  // Bodies a default close backed up live in the archive file (#219). A file
  // that exists but cannot be used (unreadable, another ledger's) is skipped
  // and makes the scope incomplete; a missing one is simply not there.
  let matches: SearchMatch[];
  let scope: ReturnType<typeof findScope>;
  if (file === "-") {
    matches = findLedgerText(ledger, pattern, !!v.json || !!v.positions, undefined);
    scope = findScope(ledger, { frames: 0, skipped: false });
  } else {
    const read = withArchiveManifest(ledgerFilePath(file), (manifest, loadPayload) => {
      const usable = { name: manifest.name ?? archiveNameHint(file), frames: manifest.frames };
      const hits = findLedgerTextOf(ledger, pattern, !!v.json || !!v.positions, usable, loadPayload);
      return { hits, frames: manifest.frames.length };
    });
    if ("value" in read) {
      matches = read.value.hits;
      scope = findScope(ledger, { frames: read.value.frames, skipped: false });
    } else {
      const skipped = read.missing !== true && (read.name != null || read.problem != null);
      matches = findLedgerText(ledger, pattern, !!v.json || !!v.positions, undefined);
      scope = findScope(ledger, { frames: 0, skipped });
    }
  }
  const output = { file, snapshot: loaded.textSnapshot(), diagnostics: { errors, warnings }, scope, matches };
  const stderr = structureNote(errors);
  const chunks = streamOutput ? findOutputChunks(output, !!v.json, !!v.positions) : undefined;
  return chunks
    ? { code: 0, stdout: "", stderr, stdoutChunks: chunks }
    : { code: 0, stdout: renderFindOutput(output, !!v.json, !!v.positions), stderr };
}

function cmdList(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.list.usage}\n`, 2);
  }
  if (v["ids-only"]) {
    if (!v.json) return err("issuemd list: --ids-only requires --json\n", 2);
    if (v["with-body"] || v.fields != null || v.expand) {
      return err("issuemd list: --ids-only cannot be combined with --with-body, --fields or --expand\n", 2);
    }
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  if (v.fields != null && !v["with-body"]) return err("issuemd list: --fields applies to --json --with-body\n", 2);
  const extraFields = v.fields == null ? new Set<string>() : new Set(v.fields.split(",").map((field) => field.trim()).filter(Boolean));
  const knownFields = ["labels", "labelBlocks", "criteriaBlocks", "preamble", "bodyText", "all"];
  const unknownField = [...extraFields].find((field) => !knownFields.includes(field));
  if (unknownField) return err(`issuemd list: unknown --fields entry '${unknownField}'; choose from ${knownFields.join(", ")}\n`, 2);
  if (v["with-body"] && !v.json) {
    return err("issuemd list: --with-body applies to --json output; add --json\n", 2);
  }
  if (v.all && v.closed) return err("issuemd list: --all lists both tables; drop --closed\n", 2);

  // A typo'd filter used to look exactly like an empty result (dogfood #33).
  // A word that really occurs in the ledger is always allowed: that is how
  // rows with an undeclared status (W220) are found. Multiple values (repeat
  // or comma, dogfood #200) are a union: every value must be valid on its own.
  const everyRow = [...ledger.rows.open, ...ledger.rows.closed];
  // `P2,` is a typo, not "P2 or unset"; only a bare "" keeps its old meaning.
  for (const [name, value] of [["status", v.status], ["priority", v.priority]] as const) {
    if (value != null && value.includes(",") && value.split(",").some((item) => item.trim() === "")) {
      return err(`issuemd list: empty value in --${name} list '${value}'${name === "priority" ? "; unset priority is queried on its own with --priority \"\"" : ""}\n`, 2);
    }
  }
  const statuses = splitFilter(v.status);
  // `--priority ""` alone is the unset bucket (it used to be ignored and list
  // every row).
  const priorities = v.priority === "" ? [""] : splitFilter(v.priority);
  for (const status of statuses) {
    if (!statusCategory(status) && !everyRow.some((row) => row.status === status)) {
      return err(`issuemd list: unknown status '${status}'; statuses: ${Object.keys(STATUS_CLASSES).join(" / ")}\n`, 2);
    }
  }
  for (const priority of priorities) {
    if (!PRIORITIES.includes(priority) && !everyRow.some((row) => row.priority === priority)) {
      return err(`issuemd list: unknown priority '${priority}'; priorities: ${PRIORITIES.filter(Boolean).join(" / ")}\n`, 2);
    }
  }
  const declaredKinds = [...new Set(statuses.map((status) => statusCategory(status)).filter((kind) => kind != null))];
  // Round 40 #263: a closed-category --status reads the closed table by itself;
  // a mix of open and closed ones (or one undeclared word beside a closed one)
  // cannot pick a table, so it asks for --all. An explicit --closed keeps the
  // old union behaviour for a mix.
  const onlyClosed = declaredKinds.length === 1 && declaredKinds[0] === "closed" &&
    statuses.every((status) => statusCategory(status) === "closed");
  if (!v.all && !v.closed && statuses.length > 1 && !onlyClosed && declaredKinds.includes("closed")) {
    return err(`issuemd list: --status '${statuses.join(",")}' spans the open and closed tables; add --all to list both\n`, 2);
  }
  const table: TableKind | "all" = v.all ? "all" : v.closed || onlyClosed ? "closed" : "open";
  const closedRows = table === "all" ? new Set(ledger.rows.closed) : undefined;
  const tableOf = (row: LedgerRow): TableKind => closedRows?.has(row) ? "closed" : "open";
  const rows = table === "all"
    ? [...filterRows(ledger.rows.open, { status: statuses, priority: priorities }),
      ...filterRows(ledger.rows.closed, { status: statuses, priority: priorities })]
    : filterRows(ledger.rows[table], { status: statuses, priority: priorities });
  // An explicit --closed with only open-category statuses is a refusal, not
  // "no matches": exit 2 (R9), so --json gets an error envelope.
  if (table === "closed" && v.closed && statuses.length > 0 && declaredKinds.length > 0 && !declaredKinds.includes("closed")) {
    return err(`issuemd list: '${statuses.join(",")}' is ${declaredKinds.join("/")}; drop --closed to list it\n`, 2);
  }
  const otherTable = table === "open" ? "closed" : "open";
  const wrongPriority = table !== "all" && priorities.length > 0 &&
      !ledger.rows[table].some((row) => priorities.includes(row.priority)) &&
      ledger.rows[otherTable].some((row) => priorities.includes(row.priority))
    ? `'${priorities.join(",")}' only occurs in the ${otherTable} table; ${table === "open" ? "add --closed" : v.closed ? "drop --closed" : "add --all"} to list it\n`
    : "";
  const undeclared = statuses.filter((status) => statusCategory(status) == null && everyRow.some((row) => row.status === status));
  const undeclaredStatus = undeclared.length
    ? `warning W220: status '${undeclared.join("', '")}' is undeclared; this filter matches the existing row as written\n`
    : "";
  let issues = v["ids-only"] ? [] : rows.map((row) => {
    const kind = table === "all" ? tableOf(row) : table;
    return table === "all" ? { ...toListedIssue(row, kind), table: kind } : toListedIssue(row, kind);
  });
  if (v.expand) {
    const expanded = expandIssues(issues);
    if (!expanded) return err("issuemd list: --expand would produce more than 100000 entries\n", 2);
    issues = expanded;
  }
  const archiveFile = archiveBodyResolver(ledger, () => file === "-" ? undefined : archiveForCheck(file));
  const bodyIndex = v["with-body"] ? loaded.index() : undefined;
  const index = bodyIndex && indexWithBody(ledger, issues, [...bodyIndex.bodyBlocks()]);
  const sharedBodyIndex = bodyIndex && mayContainFence(ledger.lines) ? bodyIndex : undefined;
  const scanBody = sharedBodyIndex && index && listedBodyScans(issues, index, sharedBodyIndex);
  const report = issueReadDiagnostics(loaded, file, bodyIndex ? archiveFile.archive : undefined, undefined, scanBody);
  const stderr = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) +
    wrongPriority + undeclaredStatus + unreadableNote(ledger);
  if (v["ids-only"]) {
    const body = { file, snapshot: loaded.textSnapshot(), ids: rows.map(rowIds) };
    return { code: rows.length === 0 ? 1 : 0, stdout: JSON.stringify(body, null, 2) + "\n", stderr };
  }
  let cutNote = "";
  if (bodyIndex && index) {
    issues = issues.map((issue) => compactWithBody(withBody(ledger, issue, index, archiveFile, sharedBodyIndex), extraFields));
    cutNote = criteriaCutNote(report.warnings, new Set(issues.flatMap((issue) => issue.body ? [issue.body.id] : [])));
    // One note per pointer: --expand and multi-id rows reach the same pointer
    // from several entries (round 37 review).
    const noted = new Set<string>();
    for (const issue of issues) {
      const problem = issue.bodyUnavailable && archiveFile.resolved(issue.bodyUnavailable.id);
      if (!problem || !("problem" in problem) || noted.has(problem.id)) continue;
      noted.add(problem.id);
      cutNote += archiveFileProblemNote(problem, file);
    }
    // Round 37 §6.3: a moved criteria cell whose frame cannot be read.
    const unavailable = new Set<string>();
    for (const issue of issues) {
      if (!issue.criteriaUnavailable || unavailable.has(issue.id)) continue;
      unavailable.add(issue.id);
      cutNote += `warning: #${issue.id}'s criteria were moved to the archive file but cannot be read: ${issue.criteriaUnavailable}; ` +
        `criteriaItems is empty (see W278 in: issuemd check ${shellQuote(file)})\n`;
    }
  }
  if (v.json) {
    const unreadableRows = ledger.unreadable
      .filter((row) => table === "all" || row.table === table || row.table === "stray")
      .map(({ line, reason, ids }) => ({ line, reason, ...(ids ? { ids: ids.map(spanText) } : {}) }));
    // IDs reserved by external tables are exposed separately from unreadable rows.
    const body = JSON.stringify(
      {
        file,
        snapshot: loaded.textSnapshot(),
        table,
        rowCount: rows.length,
        issueCount: issues.reduce((sum, issue) => sum + issue.count, 0),
        issues,
        ...(unreadableRows.length ? { unreadableRows } : {}),
        ...citedRowsField(ledger),
        ...diagnosticsField(report.errors, report.warnings),
      },
      null,
      2,
    );
    return { code: rows.length === 0 ? 1 : 0, stdout: body + "\n", stderr: stderr + cutNote };
  }
  if (rows.length === 0) return { code: 1, stdout: "(no issues)\n", stderr: stderr + cutNote };
  const text = (list: ListedIssue[]) => list.map(formatListedIssue).join("\n") + "\n";
  // --all: `## 索引` + the open section, one blank line, `## 已关闭` + the
  // closed section. An empty table prints neither its header nor its rows;
  // stray rows keep their place without a header (round 41 G6).
  const stdout = table === "all"
    ? [["## 索引\n", issues.filter((issue) => issue.table === "open")] as const,
       ["## 已关闭\n", issues.filter((issue) => issue.table === "closed")] as const]
      .filter(([, section]) => section.length > 0).map(([header, section]) => header + text(section)).join("\n")
    : text(issues);
  return { code: 0, stdout, stderr: stderr + cutNote };
}

/** The unreadable row whose first cell names `id`, if any. */
function unreadableHolding(ledger: ReturnType<typeof parseLedger>, id: string, rows = ledger.unreadable) {
  const wanted = parseId(id);
  if (!wanted) return undefined;
  return rows.find((row) => (row.ids ?? []).some((span) => spanCovers(span, wanted)));
}

/** A stderr note for read views when some table rows could not be parsed. */
function unreadableNote(ledger: ReturnType<typeof parseLedger>): string {
  if (ledger.unreadable.length === 0) return "";
  const listed = ledger.unreadable.slice(0, 5).map(({ line, reason }) => `  L${line}: ${reason}`).join("\n");
  return `warning: ${ledger.unreadable.length} table row(s) could not be read; this result is incomplete ` +
    `(run 'issuemd check'):\n${listed}\n`;
}

/**
 * A read view of a ledger whose `check` fails must say so: `list`, `counts`
 * and `show` used to exit 0 with no hint while `check` exited 3, so a caller
 * could not tell it was reading a ledger the tool itself rejects (dogfood
 * #63). Exit codes stay 0/1 — reading a broken ledger to repair it is a
 * legitimate use. Errors already described by `unreadableNote` (same lines)
 * are left out, so one bad row is not reported twice.
 */
function structureNote(errors: Diagnostic[], known: Set<number> = new Set()): string {
  // N is what `check` reports, so the two views agree. Suppressing the note
  // when every error sat on an unreadable row (round 13) left `show` silent
  // on an E108-only ledger; `known` now only picks a readable "first".
  if (errors.length === 0) return "";
  const first = errors.find(({ line }) => !known.has(line)) ?? errors[0]!;
  return `note: 'issuemd check' reports ${errors.length} error(s) (first: ${first.code} L${first.line}` +
    `${first.id ? ` #${first.id}` : ""}); this view may not reflect the ledger\n`;
}

/**
 * A W268 boundary means the criteria a reader sees stop early; the JSON views
 * carry the diagnostic, and the text views say it on stderr (dogfood #124).
 * W281 is the same for a numbered item under the next label (round 39 #241).
 */
function criteriaCutNote(warnings: Diagnostic[], ids: Set<string>): string {
  return warnings.filter(({ code, id }) => (code === "W268" || code === "W281" || code === "W290") && id != null && ids.has(id))
    .map(({ code, id, line, message }) => {
      if (code === "W290") return `note: #${id} has possible criteria at L${line} outside 验收判据 (W290); review before closing — see 'issuemd check FILE'\n`;
      if (code === "W281") {
        return `note: #${id} criteria list continues at L${line} under another label (W281); that item is not criteria — see 'issuemd check FILE'\n`;
      }
      // Each W268 shape gets its own wording: only the bold-line ones have a
      // bold line to point at (round 38 review).
      if (message.includes("code fence after the criteria list")) {
        return `note: #${id} has a code fence after the criteria list at L${line} (W268); review whether the fenced text belongs in the criteria — see 'issuemd check FILE'\n`;
      }
      const after = message.includes("prose between criteria") ? "that prose and any list or fence after it may not be criteria"
        : "the list items after that bold line are not criteria";
      return `note: #${id} criteria end at L${line} (W268); ${after} — see 'issuemd check FILE'\n`;
    })
    .join("");
}

function diagnosticJson(diagnostic: Diagnostic): Record<string, unknown> {
  const { code, line, id, message, expected, actual, lines, candidates } = diagnostic;
  return {
    code, line, ...(id !== undefined ? { id } : {}), message,
    ...(expected !== undefined ? { expected, actual } : {}),
    ...(typeof lines === "number" ? { lines } : {}),
    ...(candidates ? { candidates } : {}),
  };
}

/** Stable machine-readable diagnostics for JSON read views. */
function diagnosticsField(errors: Diagnostic[], warnings: Diagnostic[]) {
  return {
    diagnostics: {
      errors: errors.map(diagnosticJson),
      warnings: warnings.map(diagnosticJson),
    },
  };
}

/** The same cited-row view for every JSON command that exposes ledger data. */
function citedRowsField(ledger: ReturnType<typeof parseLedger>) {
  const citedRows = ledger.cited.map(({ line, reason, ids }) => ({ line, reason, ids: (ids ?? []).map(spanText) }));
  return citedRows.length ? { citedRows } : {};
}

function cmdCounts(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.counts.usage}\n`, 2);
  if (v.markdown && v.json) return err("issuemd counts: choose --markdown or --json\n", 2);
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const report = issueReadDiagnostics(loaded, file);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const stderr = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) +
    unreadableNote(ledger);
  if (v.json) return { code: 0, stdout: JSON.stringify({ file, snapshot: loaded.textSnapshot(), counts: report.counts, ...citedRowsField(ledger), ...diagnosticsField(report.errors, report.warnings) }, null, 2) + "\n", stderr };
  const summary = summaryLine(report.counts, openStatusCounts(ledger.rows.open));
  // `summaryLine` separates the halves with several spaces; any run works.
  return { code: 0, stdout: (v.markdown ? `- ${summary.replace(/\s{2,}/, " · ")}` : summary) + "\n", stderr };
}

function cmdShow(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const id = rest[1];
  if (file == null || id == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.show.usage}\n`, 2);
  }
  if (v["body-only"] && (v.json || v.label != null)) {
    return err("issuemd show: cannot combine --body-only with --json or --label\n", 2);
  }
  if (v.archived && v["body-only"]) return err("issuemd show: cannot combine --body-only with --archived\n", 2);
  const occurrence = parseOccurrence(v, "show");
  if (typeof occurrence === "object") return occurrence;
  if (occurrence != null && v.label == null) return err("issuemd show: --occurrence needs --label NAME\n", 2);
  // Round 37 §7: without --label, --archived prints the body with every
  // moved-evidence pointer expanded in place (open) or the backed-up body
  // (closed). JSON names the frames instead: show --json → archivedEvidence.
  const archivedBody = v.archived === true && v.label == null;
  if (archivedBody && v.json) {
    return err("issuemd show: --archived without --label prints the body as text; show --json lists moved evidence in archivedEvidence\n", 2);
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const archiveFile = archiveBodyResolver(ledger, () => file === "-" ? undefined : archiveForCheck(file));
  const index = loaded.index();
  const found = index.findRow(id);
  const block = found && index.bodyFor(found);
  const scanBody = block && index.scansFor([block]);
  const report = issueReadDiagnostics(loaded, file, archiveFile.archive, id, scanBody);
  const view = viewIssue(ledger, id, archiveFile, index);
  if (!view) {
    const bad = unreadableHolding(ledger, id);
    if (bad) {
      return err(`issuemd show: #${id} is in an unreadable table row (L${bad.line}: ${bad.reason}); fix it, then re-run\n`, 3);
    }
    // Round 40: an expunged id left the tables on purpose; say so instead of
    // "no such issue" (spec §3.2).
    if (isExpunged(ledger, id)) {
      const { path, suffix, notes } = expungedDestination(ledger, Number(id));
      const error = `issuemd show: #${id} was expunged${suffix}`;
      const gone = expungedRefusal(error, 1, path, notes);
      return v.json
        ? { ...gone, stdout: JSON.stringify({ ok: false, code: 1, command: "show", id, error, snapshot: loaded.textSnapshot(), expungedTo: path, ...(notes.length ? { notes } : {}) }) + "\n" }
        : gone;
    }
    // Cited by a W225 table: not tracked, but say where the number is used.
    const cited = unreadableHolding(ledger, id, ledger.cited);
    // Round 39 #248: or by a table in a moved round (an evidence frame).
    const wanted = cited ? undefined : parseId(id);
    const framed = wanted ? archivedCitations(archiveForReservations(file).archive).find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
    const citedNote = cited ? `issuemd show: #${id} is not tracked, but is cited at L${cited.line} (${cited.reason})\n`
      : framed ? `issuemd show: #${id} is not tracked, but is cited by a table in archived ${framed.archived.kind} frame ${framed.archived.key}\n` : "";
    const missing = badIdText("show", id) ??
      (v.json || v["body-only"] ? missingIssue("show", id) : noMatch(`(no such issue: ${id})\n`));
    // A miss on a ledger whose check fails is worth a note too (review 13).
    const missNote = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line)));
    const withCited = citedNote && missing.code === 1 ? { ...missing, stderr: citedNote + missing.stderr } : missing;
    const result = missNote === "" ? withCited : { ...withCited, stderr: missNote + withCited.stderr };
    return v.json ? { ...result, meta: { id, snapshot: loaded.textSnapshot() } } : result;
  }
  // The same id may also sit in a row show cannot read (an old 待处理 table,
  // E124): this view is then only one of two conflicting records.
  const twin = unreadableHolding(ledger, id);
  const twinNote = twin
    ? `warning: #${id} also appears in an unreadable table row (L${twin.line}: ${twin.reason}); ` +
      "this view may be out of date (run 'issuemd check')\n"
    : "";
  // A multi-id row may keep one body under a sibling id; say whose it is
  // instead of presenting it as this issue's own (dogfood #69).
  const inheritedNote = view.body?.inherited
    ? `note: the body shown belongs to #${view.body.id} (same row; #${view.id} has no body block of its own)\n`
    : "";
  // Round 37 A1: a body read from the archive file says so; a pointer that
  // leads nowhere is named, never reported as "no body".
  const externalId = view.body?.source === "archive-file" ? view.body.id : view.bodyUnavailable?.id;
  const external = externalId === undefined ? undefined : archiveFile.resolved(externalId);
  const externalBody = external && !("problem" in external) ? external : undefined;
  // A kept body wins over a pointer for the same id (reopen refuses the pair
  // with exit 3); say so instead of hiding the pointer.
  const strayPointers = view.body?.archived && view.body.source !== "archive-file"
    ? archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === view.body!.id)
    : [];
  const externalNote = (!external ? "" : "problem" in external ? archiveFileProblemNote(external, file) : archiveFileBodyNote(external, view.id)) +
    (strayPointers.length
      ? `note: showing #${view.body!.id}'s kept body in 附录; #${view.body!.id} also has an archive pointer (L${strayPointers.map(({ line }) => line).join(", L")}), ` +
        "which 'issuemd check' reports as W278 — remove the stale one by hand\n"
      : "");
  // Round 37 §6.3: a moved criteria cell whose frame cannot be read leaves
  // criteriaItems empty; say why instead of letting [] look like "no criteria".
  const criteriaNote = view.criteriaUnavailable
    ? `warning: #${view.id}'s criteria were moved to the archive file but cannot be read: ${view.criteriaUnavailable}; ` +
      `criteriaItems is empty (see W278 in: issuemd check ${shellQuote(file)})\n`
    : "";
  // Round 41 E3: what sync --archive-lost recorded as lost for this id, verbatim.
  const lostNote = lostRecordsFor(ledger, view.id).map(({ line, text }) => `note: L${line} ${text}\n`).join("");
  const baseNote = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) + inheritedNote +
    criteriaCutNote(report.warnings, new Set([view.id])) + externalNote + criteriaNote + lostNote;
  const withNote = (result: CliResult): CliResult =>
    baseNote === "" && twinNote === "" ? result : { ...result, stderr: baseNote + twinNote + result.stderr };

  // Label scans address lines by number. An archive-file payload is scanned
  // as its own array (1-based); `lineOffset` turns those numbers into
  // archive-file lines for every L-number reported.
  const sourceLines = externalBody ? externalBody.payload : ledger.lines;
  const lineOffset = externalBody ? externalBody.payloadLine - 1 : 0;

  // `show --archived` on a closed id (§7): the body frame plus the original
  // criteria of a moved cell, as one `**判据（外移原文）**` line after the body.
  const movedCriteria = archivedBody && view.table === "closed" && (view.criteriaArchived || view.criteriaUnavailable)
    ? closedCriteriaSource(ledger, () => archiveFile.archive(), view.id, view.criteria ?? "")
    : undefined;
  if (movedCriteria?.unavailable) {
    return withNote(err(`issuemd show: #${id}'s original criteria cannot be printed (see the warning above)\n`, 3));
  }
  const criteriaTail = movedCriteria?.archived ? [`**判据（外移原文）**：${movedCriteria.cell}`] : [];
  const criteriaFrameNote = movedCriteria?.archived
    ? `note: #${view.id} criteria read from ${movedCriteria.archived.file} (frame L${movedCriteria.archived.frameLine}, sha256 ${movedCriteria.archived.sha256.slice(0, 16)})\n`
    : "";
  const withCriteria = (result: CliResult): CliResult => criteriaFrameNote === "" ? result : { ...result, stderr: result.stderr + criteriaFrameNote };
  if (criteriaTail.length > 0 && (!view.body || view.body.inherited || !view.body.archived) && !view.bodyUnavailable) {
    // No body of its own: the original criteria are the whole archived view.
    const eol = loaded.src.includes("\r\n") ? "\r\n" : "\n";
    return withCriteria(withNote({ ...ok(criteriaTail.join(eol) + eol), rawStdout: true }));
  }
  if (v["body-only"] || archivedBody) {
    if (view.bodyUnavailable) {
      return withNote(err(`issuemd show: #${id}'s backed-up body cannot be printed (see the warning above)\n`));
    }
    if (view.table === "closed" && (!view.body?.archived || view.body.id !== view.id)) {
      const hidden = hiddenArchiveNote(discoverArchives(ledger), view.id, ledger);
      if (hidden) return withNote(err(`issuemd show: ${hidden}\n`));
    }
    if (!view.body || view.body.inherited || (view.table === "closed" && !view.body.archived)) {
      return withNote(err(`issuemd show: #${id} has no body of its own\n`));
    }
    const eol = loaded.src.includes("\r\n") ? "\r\n" : "\n";
    // `--archived` on an open body reads the bytes `body --from-archive` would
    // restore; every pointer block lies inside this body, so its end moves by
    // the length difference alone.
    let openLines = ledger.lines;
    let evidenceNote = "";
    if (archivedBody && !view.body.archived) {
      const archive = file === "-" ? undefined : archiveForCheck(file);
      const expanded = expandEvidence(ledger, archive, view.body.id);
      if ("problem" in expanded) {
        return withNote(err(`issuemd show: ${expanded.problem}; see W278 in: issuemd check ${shellQuote(file)}\n`, 3));
      }
      openLines = expanded.lines;
      evidenceNote = expanded.sources.map(({ pointerLine, frameLine }) => `note: L${pointerLine} expanded from ${archive!.name} frame L${frameLine}\n`).join("");
    }
    const openEnd = view.body.end + openLines.length - ledger.lines.length;
    // One read-view rule for both states (dogfood #144): trim leading/trailing
    // blank lines, then exactly one trailing EOL. The archived branch no longer
    // prints the raw payload, which keeps framing blanks reopen depends on.
    const slice = view.body.archived
      ? sourceLines.slice(view.body.line - 1 - lineOffset, view.body.end - lineOffset)
      : openLines.slice(view.body.line, bodyContentEnd(openLines, view.body.line, openEnd));
    const body = bodyContentLines(slice);
    const withEvidence = (result: CliResult): CliResult => evidenceNote === "" ? result : { ...result, stderr: result.stderr + evidenceNote };
    const shown = criteriaTail.length > 0 ? [...body, ...(body.length > 0 ? [""] : []), ...criteriaTail] : body;
    if (shown.length === 0) return withEvidence(withNote(ok("")));
    return withCriteria(withEvidence(withNote({ ...ok(shown.join(eol) + eol), rawStdout: true })));
  }

  if (v.label != null) {
    const range = view.body
      ? { line: view.body.line - lineOffset, end: view.body.end - lineOffset }
      : { line: view.line, end: view.line };
    // `--before` accepts `**LABEL**`, but `--label` used to hand the raw text
    // to findLabel, so the starred form the docs teach failed here (dogfood
    // #194). Normalize both to the same bare name.
    const wantedLabel = labelName(v.label.trim().replace(/^\*+|\*+$/g, "").trim());
    // A closed issue has two criteria views: the table cell (authoritative,
    // `show --json .criteria`) and the archived pre-close body. `--label
    // 验收判据` used to read only the archive and silently disagree with
    // `show` (dogfood #157); read the table by default, the archive on
    // explicit --archived, and say so for every other archived label.
    const closedCriteriaLabel = view.table === "closed" && ["验收判据", "判据"].includes(wantedLabel);
    const archivedNote = view.table === "closed" && !closedCriteriaLabel || (closedCriteriaLabel && v.archived)
      ? `note: reading the archived body of #${view.id} (closed); the table criteria is authoritative\n`
      : "";
    // A --json label failure carries the same envelope a failed write does,
    // so a script reads candidates instead of scraping stderr (dogfood #192).
    const labelMiss = (head: string, detail: string, extra: Record<string, unknown> = {}): CliResult => withNote(v.json
      ? {
        code: 1,
        stdout: JSON.stringify({ ok: false, code: 1, command: "show", id: view.id, label: v.label, error: (head + detail).trimEnd(), ...extra, snapshot: loaded.textSnapshot() }) + "\n",
        stderr: head + detail,
      }
      : { code: 1, stdout: head, stderr: detail });
    if (closedCriteriaLabel && !v.archived) {
      const cell = view.criteria ?? "";
      if (cell.trim() === "") {
        return labelMiss(`(no label: ${v.label})\n`, `closed row #${view.id} records no criteria\n`, { candidates: [] });
      }
      // One line equal to the cell, so `--label` minus the label line is
      // byte-identical to `.criteria` (spec §4 acceptance 2).
      const paragraphLines = [`**验收判据**：`, cell];
      if (v.json) return withNote(ok(JSON.stringify({ ...withJsonBody(view), paragraph: cell, paragraphLines, snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, null, 2)));
      return withNote(ok(paragraphLines.join("\n")));
    }
    const copyLines = [...bodyLabels(sourceLines, range.line, range.end)].filter(({ label }) => label === wantedLabel).map(({ line }) => line);
    const copies = copyLines.map((line) => line + lineOffset);
    if (occurrence != null && occurrence > Math.max(copies.length, 1)) {
      return withNote(err(`issuemd show: **${wantedLabel}** occurs ${copies.length} time${copies.length === 1 ? "" : "s"} in #${view.id}${copies.length ? ` (L${copies.join(", L")})` : ""}; --occurrence ${occurrence} is out of range\n`, 2));
    }
    const found = findLabel(sourceLines, occurrence != null && copyLines.length > 0 ? copyLines[occurrence - 1]! : range.line, range.end, wantedLabel);
    if (!found) {
      const known = labelsIn(sourceLines, range.line, range.end);
      // One label per line, each ready to copy (dogfood #192): names with a
      // comma or parenthesis were cut in half by a `, `-joined list.
      // Same near-miss rule as `body --before` (a prefix or edit distance ≤ 2);
      // with a suggestion only point at the full list (round 38 #199).
      const suggestion = /\*\*(.+)\*\*\?$/.exec(suggestLabel(wantedLabel, known))?.[1];
      const knownNote = !known.length ? ""
        : suggestion ? `all ${known.length} labels (the labels field): issuemd show ${shellQuote(file)} ${view.id} --json\n`
        : `labels in #${view.id}:\n${known.map((name) => `  **${name}**`).join("\n")}\n`;
      const suggestNote = suggestion ? `did you mean **${suggestion}**?\n` : "";
      return labelMiss(`(no label: ${v.label})\n`, suggestNote + knownNote, { candidates: known, ...(suggestion ? { suggestion } : {}) });
    }
    if (found.text === "") {
      // An empty label is not a successful read: `close --criteria-from-body`
      // would promote it as an empty cell.
      const why = `label ${v.label} in #${view.id} exists but is empty (L${found.line + lineOffset})\n`;
      return labelMiss(`(empty label: ${v.label})\n`, why, { line: found.line + lineOffset });
    }
    // A repeated label is ambiguous; say which copy this is instead of
    // silently returning the first (dogfood #216).
    const duplicateNote = copies.length > 1
      ? occurrence != null
        ? `note: **${wantedLabel}** occurs ${copies.length} times in #${view.id} (L${copies.join(", L")}); showing occurrence ${occurrence} (L${found.line + lineOffset})\n`
        : `note: **${wantedLabel}** occurs ${copies.length} times in #${view.id} (L${copies.join(", L")}); showing the first (L${found.line + lineOffset}). Pick another with --occurrence N, or ${renameCopyHint(file, view.id, wantedLabel)}\n`
      : "";
    // A stamped sentence label is a review head, not a sentence (round 39 #155).
    const sentenceNote = visibleStamp(sourceLines[found.line - 1] ?? "") ? "" : sentenceAnchorNote(wantedLabel, "--label");
    const archivedResult = (result: CliResult): CliResult =>
      archivedNote === "" && duplicateNote === "" && sentenceNote === "" ? result : { ...result, stderr: archivedNote + duplicateNote + sentenceNote + result.stderr };
    if (v.json) return archivedResult(withNote(ok(JSON.stringify({ ...withJsonBody(view), paragraph: found.text, paragraphLines: found.lines, ...(copies.length > 1 ? { labelOccurrences: copies } : {}), snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, null, 2))));
    return archivedResult(withNote(ok(found.lines.join("\n"))));
  }

  if (v.json) {
    // Moved evidence of an open body (§7): where each frame is, never its text.
    const evidence = view.table === "open" && view.body && !view.body.inherited && loaded.src.includes("<!-- issuemd:archived kind=evidence ")
      ? archivedEvidence(ledger, file === "-" ? undefined : archiveForCheck(file), view.body.id)
      : [];
    return withNote(ok(JSON.stringify({ ...withJsonBody(view), ...(evidence.length ? { archivedEvidence: evidence } : {}), snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, null, 2)));
  }

  const lines = [`#${view.id}  ${view.status}  ${view.priority || "-"}  ${view.summary}`];
  lines.push(view.body?.source === "archive-file"
    ? `L${view.line}-${view.end}; body ${view.body.archiveFile} L${view.body.line}-${view.body.end}`
    : `L${view.body?.line ?? view.line}-${view.body?.end ?? view.end}`);
  if (view.body?.inherited) lines.push(`正文属于 #${view.body.id}（同一行；本号没有自己的正文块）`);
  if (view.criteria) lines.push(`判据: ${view.criteria}`);
  // The close note explains why the row is closed; put it before the body so a
  // long archived payload cannot push it off-screen (dogfood #194).
  for (const note of view.closeNotes) {
    const marks = `${note.beforeReopen ? "，重开前" : ""}${note.supersedes ? `，取代 ${note.supersedes}` : ""}${note.supersededBy ? `，已被 ${note.supersededBy} 取代` : ""}`;
    lines.push("", `关闭复核记录 ${note.key}（${note.date}，L${note.line}${marks}）`, note.text);
  }
  if (!view.closeNotesComplete) lines.push("", "关闭复核记录不完整；请运行 check");
  lines.push("");
  if (view.body) {
    lines.push(view.body.text);
  } else if (view.bodyUnavailable) {
    const { archiveFile: where } = view.bodyUnavailable;
    lines.push(file === "-"
      ? "(已关闭，正文已备份到外置归档文件；台账从 stdin 读取，无法定位它，改传台账路径)"
      : where
      ? `(已关闭，正文备份在 ${where}，但无法读取；见 stderr 与 issuemd check 的 W277/W278)`
      : "(已关闭，正文已备份到外置归档文件，但无法定位它；见 stderr 与 issuemd check 的 W278)");
  } else if (view.table === "closed") {
    lines.push("(已关闭，无保留正文)");
  } else {
    lines.push("(无正文块)");
  }
  return withNote(ok(lines.join("\n")));
}

/**
 * Read one top-level section by its exact H2 title. No selectors: the ledger
 * only ever needs "give me `## 附录`" or "give me this named section".
 */
function cmdRead(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const title = rest[1];
  if (file == null || title == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.read.usage}\n`, 2);
  }
  if (v.occurrence != null && !v.archived) return err("issuemd read: --occurrence applies to --archived\n", 2);
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const { src } = loaded;
  if (v.archived) return readArchivedSection(file, loaded, title, v);
  const sections = buildSections(scan(src), countLines(src));
  const h2s = sections.filter((section) => section.level === 2);
  const matches = h2s.filter((section) => section.title === title);
  const candidates = h2s.map(({ line_start, title: name }) => `  L${line_start}  ## ${name}`).join("\n");
  if (matches.length === 0) {
    return err(`issuemd read: no H2 heading '${title}' in '${file}'\n${candidates}\n`, 2);
  }
  if (matches.length > 1) {
    const listed = matches.map(({ line_start }) => `  L${line_start}  ## ${title}`).join("\n");
    const code = title === "附录" ? "W266 " : "";
    return err(`issuemd read: ${code}'${title}' matches ${matches.length} headings; nothing printed\n${listed}\n`, 2);
  }
  const section = matches[0]!;
  const lines = src.replace(/^﻿/, "").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return ok(lines.slice(section.line_start - 1, section.line_end).join("\n"));
}

/**
 * `read FILE "TITLE" --archived` (round 37 §6.1): the section's moved content,
 * each frame's payload in marker order, one blank line between frames. stderr
 * names the frame each part comes from.
 */
function readArchivedSection(file: string, document: LedgerDocument, title: string, v: Values): CliResult {
  const verb = "issuemd read --archived";
  if (file === "-") return err(`${verb}: the archive file sits next to the ledger; pass the ledger path, not stdin\n`, 2);
  const occurrence = parseOccurrence(v, "read");
  if (typeof occurrence === "object") return occurrence;
  const ledger = document.parsed();
  const located = locateSection(ledger, title, occurrence, "read");
  if ("error" in located) {
    const more = located.candidates?.length ? `\nsections: ${located.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    return err(`${verb}: ${located.error}${more}\n`, located.code === 1 ? 2 : located.code);
  }
  const pointers = sectionPointers(ledger, located);
  if (pointers.length === 0) return err(`${verb}: section "${located.title}" (L${located.from}) has no **外移记录** pointer block; read it without --archived\n`, 1);
  try {
    const archive = withArchiveManifest(ledgerFilePath(file), (manifest, loadPayload) => {
      const found = sectionPointerSwaps(pointers, manifest.frames, verb);
      if ("error" in found) return found;
      return { parts: found.swaps.map((swap) => ({ swap, payload: loadPayload(swap.frame) })) };
    });
    if ("value" in archive) {
      if ("error" in archive.value) return err(`${archive.value.error}\n`, archive.value.code);
      const { parts } = archive.value;
      const notes = parts.map(({ swap, payload }) => `${archive.name}:L${swap.frame.line} section ${swap.frame.key} sha256 ${swap.sha16} (pointer L${swap.marker + 1}, ${payload.length} lines)`);
      return { code: 0, stdout: parts.map(({ payload }) => payload.join("\n")).join("\n\n") + "\n", stderr: notes.join("\n") + "\n" };
    }
    if (archive.missing) {
      return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but the archive file ${archive.name ? `'${archive.name}' ` : ""}is missing; restore it (for example from git) (see 'issuemd check' W278)\n`, 3);
    }
    return err(`${verb}: ${archive.problem ?? "the archive file cannot be read"} (see 'issuemd check' W278)\n`, 3);
  } catch (error) {
    return err(`${verb}: ${archiveReadThrew(error).problem} (see 'issuemd check' W278)\n`, 3);
  }
}

// ---- shared write plumbing --------------------------------------------

/**
 * `path` is where the bytes really live: a symlinked ledger is read and
 * written through to its target, so the link itself survives the atomic
 * rename (dogfood #19). `links` > 1 means other hard links exist; they keep
 * the old inode after a rename, which callers are warned about.
 */
type Loaded = { doc: Document; lines: string[]; path: string; links: number; snapshot: string };

/** Bare S binds only content; the reviewed token adds identity, inputs and operation. */
const IF_UNCHANGED = /^([0-9a-f]{16})(?:-([0-9a-f]{48}))?$/;
const IF_UNCHANGED_LEGACY = /^([0-9a-f]{16})-(?:[0-9a-f]{16}|[0-9a-f]{32})$/;

type ParsedIfUnchanged = { ledger: string; identity?: string; inputs?: string; operation?: string; legacy?: true };

/** Both older token layouts are recognized solely to ask for another preview. */
export function parseIfUnchanged(value: string): ParsedIfUnchanged | undefined {
  const legacy = IF_UNCHANGED_LEGACY.exec(value);
  if (legacy) return { ledger: legacy[1]!, legacy: true };
  const match = IF_UNCHANGED.exec(value);
  if (!match) return undefined;
  return match[2]
    ? { ledger: match[1]!, identity: match[2].slice(0, 16), inputs: match[2].slice(16, 32), operation: match[2].slice(32) }
    : { ledger: match[1]! };
}

/**
 * The 16-hex digest of the input bytes a write read (#251). Each part is
 * hashed as `flag\0len\0bytes`, so a byte cannot move between two inputs, or
 * from one flag to another, without changing the digest.
 */
export function inputDigest(parts: { flag: string; bytes: Buffer }[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(`${part.flag}\0${part.bytes.length}\0`, "utf8");
    hash.update(part.bytes);
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * The external inputs (`--body-file`, `--criteria-file`, `--note-file`,
 * files or stdin) one `run` read, and the I it was asked to match. `run` is
 * synchronous from parsing to its result, so one module-level record per run
 * cannot interleave with another.
 */
type InputFlag = "body-file" | "criteria-file" | "note-file";
type InputRead = { flag: string; spec: string; bytes: Buffer };
let runInputs: { reads: InputRead[]; gate?: ParsedIfUnchanged; file?: string; operation?: string; destination?: string;
  rejectOperation?: string; target?: { file: string; path: string } } = { reads: [] };

/** Reuse the byte stream captured for the gate, including when the input was stdin. */
function readInputBytes(flag: InputFlag, spec: string, verb: string): Buffer | CliResult {
  const option = `--${flag}`;
  const captured = runInputs.reads.find((entry) => entry.flag === option && entry.spec === spec);
  if (captured) return captured.bytes;
  try {
    const bytes = readFileSync(spec === "-" ? 0 : spec);
    runInputs.reads.push({ flag: option, spec, bytes });
    return bytes;
  } catch (error) {
    if (flag === "note-file" && verb === "close") return err("issuemd close: cannot read --note-file as UTF-8\n", 2);
    const prefix = flag === "criteria-file" ? `issuemd ${verb}:` : "issuemd:";
    return err(`${prefix} cannot read ${option}: ${(error as Error).message}\n`, 2);
  }
}

/**
 * The inputs sorted by flag name (stable for a repeated flag), so the same
 * bytes give the same I however the flags are ordered on the command line.
 */
function orderedInputs(): InputRead[] {
  return [...runInputs.reads].sort((a, b) => (a.flag < b.flag ? -1 : a.flag > b.flag ? 1 : 0));
}

/** The input digest for this run, or undefined when it read no inputs. */
function currentInputs(): string | undefined {
  return runInputs.reads.length === 0 ? undefined : inputDigest(orderedInputs());
}

/** S-I binds the file, its inputs, and the operation in separate segments. */
function ifUnchangedToken(snapshot: string, file: string, inputs: string | undefined): string {
  const operation = runInputs.operation ?? operationDigest("internal", [], {});
  return `${snapshot}-${ledgerIdentityDigest(file)}${inputs ?? inputDigest([])}${operation}`;
}

/** Reconstruct the S-I token a preview of this ledger and these inputs would print. */
function applyToken(loaded: Loaded): string {
  return ifUnchangedToken(loaded.snapshot, loaded.path, currentInputs());
}

function previewIdentityRefusal(file: string, path: string): CliResult | undefined {
  const gate = runInputs.gate;
  if (gate?.legacy) {
    return retry("issuemd: E132 this preview came from an older build; re-run --dry-run\n", "plan-changed");
  }
  if (gate?.identity != null && ledgerIdentityDigest(path) !== gate.identity) {
    return retry(`issuemd: E132 this preview was made for another file (${file}); re-run with --dry-run\n`, "wrong-file");
  }
  return undefined;
}

function operationRefusal(): CliResult | undefined {
  const gate = runInputs.gate;
  if (gate?.operation == null) return;
  if (runInputs.rejectOperation) return retry(`issuemd: E132 ${runInputs.rejectOperation}; re-run --dry-run\n`, "plan-changed");
  if (gate.operation !== runInputs.operation) {
    return retry("issuemd: E132 operation or target changed since the preview; re-run --dry-run\n", "plan-changed");
  }
}

function inputDigestRefusal(): CliResult | undefined {
  const gate = runInputs.gate;
  if (gate?.inputs == null) return undefined;
  const actual = currentInputs() ?? inputDigest([]);
  if (actual === gate.inputs) return undefined;
  const read = orderedInputs().map(({ flag, spec }) => ({ flag, path: spec }));
  const named = read.map(({ flag, path }) => `${flag} ${path}`).join(", ") || "no input files were read";
  return retry(
    `issuemd: E132 inputs changed since the preview (${named}) (expected ${gate.inputs}, now ${actual}); re-run with --dry-run\n`,
    "inputs-changed",
    { inputs: { expected: gate.inputs, actual, read } },
  );
}

/** Check the non-content parts of a preview token before comparing the snapshot. */
function inputsRefusal(file: string, path: string): CliResult | undefined {
  return previewIdentityRefusal(file, path) ?? operationRefusal() ?? inputDigestRefusal();
}

/** Capture every input in reader order before validating any of their contents. */
function checkPreviewInputs(file: string, verb: string, v: Values, ...flags: InputFlag[]): CliResult | undefined {
  const gate = runInputs.gate;
  if (file === "-" || (gate?.identity == null && !gate?.legacy)) return undefined;
  const mismatch = previewIdentityRefusal(file, file) ?? operationRefusal();
  if (mismatch) return mismatch;
  for (const flag of flags) {
    const spec = v[flag];
    if (spec == null) continue;
    const read = readInputBytes(flag, spec, verb);
    if (!Buffer.isBuffer(read)) return read;
  }
  return inputDigestRefusal();
}

function withInputSnapshot(result: CliResult): CliResult {
  if (result.code !== 0) return result;
  const inputs = currentInputs();
  const target = runInputs.target;
  if (result.meta?.dryRun) {
    // Close with --note-file also accepts --if-unchanged, while its text and
    // nextCommand recommend --if-plan. Other plan modes have no input digest.
    const snapshot = result.meta.snapshot;
    const token = runPreviewToken ?? (target && inputs != null && snapshot != null ? ifUnchangedToken(snapshot, target.path, inputs) : undefined);
    return token == null ? result : { ...result, meta: { ...result.meta, inputs, ifUnchanged: token } };
  }
  if (target && result.stdout.startsWith("(no changes)")) {
    const refusal = inputsRefusal(target.file, target.path);
    if (refusal) return refusal;
  }
  const gate = runInputs.gate;
  if (inputs == null || gate == null || gate.identity != null || gate.legacy) return result;
  const note = `note: --if-unchanged ${gate.ledger} checks the ledger only; inputs were not compared (use S-I from the preview)\n`;
  return { ...result, stderr: result.stderr + note };
}

/**
 * How this run's preview is applied, as the last `snapshotNote` named it.
 * `run` resets it and renders `nextCommand` from it (#242); like `runInputs`,
 * one record per synchronous run.
 */
let runPreview: ApplyMode | undefined;
let runPreviewToken: string | undefined;
/** This run's argv, for refusals that print the command that would work (#265). */
let runArgv: string[] = [];

function snapshotNote(loaded: Loaded, apply: ApplyMode = { kind: "if-unchanged" }): string {
  runPreview = apply;
  // A plan-gated verb (compact, close --note, close --criteria-manifest) applies with --if-plan, not --if-unchanged.
  if (apply.kind === "if-plan") return `snapshot: ${loaded.snapshot} (apply exactly this preview: add --if-plan ${apply.token})\n`;
  const token = ifUnchangedToken(loaded.snapshot, loaded.path, currentInputs());
  runPreviewToken = token;
  const gate = apply.kind === "confirm" ? `--confirm --if-unchanged ${token}` : `--if-unchanged ${token}`;
  return `snapshot: ${loaded.snapshot} (apply this reviewed operation: add ${gate})\n`;
}

/**
 * Every successful preview of a write ends with the one command that applies
 * it (#242): `--json` carries it as `nextCommand` and text prints
 * `next: <command>` after the batch summary, if any. A command that reads stdin needs the
 * same bytes piped again; the input digest in `S-I` checks them.
 */
function withNextCommand(argv: string[], result: CliResult): CliResult {
  const meta = result.meta;
  // A preview whose apply would print "(no changes)" has nothing to apply:
  // the snapshot line says so instead of asking to apply it (round 41 A13).
  if (result.code === 0 && result.stdout.startsWith("(no changes)\n")) {
    if (!meta?.dryRun) return result;
    const token = meta.ifUnchanged ?? meta.snapshot;
    const line = `snapshot: ${token} (no changes to apply)`;
    const applyHint = /^snapshot: [0-9a-f]{16}(?:-[0-9a-f]{48})? \(apply (?:exactly this preview|this reviewed operation): [^)\n]*\)$/m;
    if (applyHint.test(result.stderr)) return { ...result, stderr: result.stderr.replace(applyHint, line) };
    return meta.ifUnchanged == null ? result : { ...result, stderr: result.stderr + line + "\n" };
  }
  if (result.code !== 0 || !meta?.dryRun || meta.snapshot == null) return result;
  const apply: ApplyMode = runPreview ?? (meta.plan ? { kind: "if-plan", token: meta.plan } : { kind: "if-unchanged" });
  const nextCommand = nextCommandFor(argv, apply, meta.ifUnchanged ?? meta.snapshot);
  const end = argv.indexOf("--");
  const options = end < 0 ? argv : argv.slice(0, end);
  const stdin = options.some((word, index) => /^--(?:body|criteria|note)-file=-$/.test(word) ||
    (word === "-" && /^--(?:body|criteria|note)-file$/.test(options[index - 1] ?? "")));
  const pipeNote = stdin ? "note: the command reads stdin again; pipe the same bytes\n" : "";
  return { ...result, stderr: result.stderr + pipeNote + `next: ${nextCommand}\n`, meta: { ...meta, nextCommand } };
}

/** Load a file for writing. Stdin is refused: there is nothing to write back. */
/**
 * The read path decodes UTF-8 with replacement, which is harmless for `check`
 * but destructive on write: every invalid byte would be replaced by U+FFFD in
 * the file. `readDocument` also normalises to a single EOL, so a file with one
 * CRLF line would come back with every line converted to CRLF. Refuse both
 * rather than silently rewriting bytes the user did not ask to touch.
 */
function writeBlockReason(raw: Buffer): "utf8" | "eol" | undefined {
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

function loadWritable(file: string, expected?: string): Loaded | CliResult {
  if (file === "-") return err("issuemd: write commands do not support stdin ('-')\n", 2);
  try {
    const path = ledgerFilePath(file);
    runInputs.target = { file, path };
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
    const snapshot = snapshotOf(joinDocument(lines, doc));
    const refusal = expected == null ? undefined : inputsRefusal(file, path);
    if (refusal) return refusal;
    if (expected != null && expected !== snapshot) {
      return retry(
        `issuemd: E130 '${file}' changed since snapshot ${expected} (now ${snapshot}); ` +
          "re-read or re-run the dry-run, review again, then retry\n",
        "ledger-changed",
      );
    }
    return { doc, lines, path, links, snapshot };
  } catch (e) {
    return openFailure(file, e);
  }
}

/**
 * A write command could not read its ledger. io's "E130 file changed while
 * being read" means another writer replaced the file mid-read: that is the
 * concurrency case, retryable like every other E130 (exit 4), not an I/O error.
 */
export function openFailure(file: string, e: unknown): CliResult {
  const message = (e as Error).message;
  if (message.startsWith("E130")) {
    return retry(`issuemd: E130 '${file}' changed while it was being read; re-read and retry\n`, "ledger-changed", { snapshot: currentSnapshot(file) });
  }
  return err(`issuemd: cannot open '${file}': ${message}\n`, 2);
}

/**
 * A document with no final newline must not end in a newline after a write.
 * An appended block usually ends in a blank line, and `join("\n")` would turn
 * that blank into a trailing newline — so drop trailing blank lines whenever
 * the source had none.
 */
function terminate(
  lines: string[],
  doc: Document,
  original: string[] = [],
  preserveTrailingBlanks = false,
): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  if (!doc.finalNewline) return end === lines.length ? lines : lines.slice(0, end);
  if (preserveTrailingBlanks) return lines;
  // A write never adds blank lines at the end of the file: removing the last
  // body of 正文 used to leave its separating blank line dangling at EOF.
  let kept = 0;
  while (kept < original.length && original[original.length - 1 - kept] === "") kept++;
  const allowed = Math.min(lines.length - end, kept);
  return end + allowed === lines.length ? lines : lines.slice(0, end + allowed);
}

/** `code|id|message` — the identity used to decide whether a diagnostic is new. */
const diagnosticKey = (d: Diagnostic) => `${d.code}|${d.id ?? ""}|${d.message}`;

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
      "or remove it, then re-run 'issuemd check FILE'.\n"
    : "\n";
  return err(
    "issuemd: refusing to write; close note history would change or its boundaries are ambiguous" +
      (detail ? `:\n${detail}${more}` : "") + hint,
    3,
  );
}

/** An evidence or section marker a candidate no longer holds (spec §15.6). */
export type LostMarker = { kind: "evidence" | "section"; id: string; sha16: string; line: number };

/**
 * What the marker guard lets through (spec §15.6). `intoFrames` are the
 * payload lines this write publishes as archive frames: a marker found there
 * moved, it was not lost. `allowDrop` is an explicit opt-in (`close
 * --drop-body`, `body --allow-archived-drop`, manifest `"(archived)"`), or a
 * predicate for the markers a verb removes on purpose (`--from-archive`).
 */
export type MarkerAllowance = {
  intoFrames?: string[][];
  allowDrop?: boolean | ((marker: LostMarker) => boolean);
};

const markerIdentity = (marker: { kind: string; id: string; sha16: string }) => `${marker.kind}\u0000${marker.id}\u0000${marker.sha16}`;
const trackedMarker = (kind: string): kind is LostMarker["kind"] => kind === "evidence" || kind === "section";

/**
 * Where a live marker sits, for the marker guard: an evidence marker's
 * owning body (its own id while the body covers that id, so a merge or
 * split keeps it), a section marker's owning section. A marker in a kept
 * body's payload has no owner here: it moves with the body.
 */
function markerOwners(ledger: ReturnType<typeof parseLedger>): (marker: { kind: string; id: string; line: number; inKeptBody: boolean }) => string | undefined {
  const bodies = bodyBlocks(ledger);
  let sections: ReturnType<typeof sectionOwners> | undefined;
  return (marker) => {
    if (marker.inKeptBody) return undefined;
    if (marker.kind === "section") {
      const heading = (sections ??= sectionOwners(ledger))(marker.line);
      return heading ? `${heading.level} ${heading.title}` : "";
    }
    const body = bodies.find(({ line, end }) => marker.line > line && marker.line <= end);
    if (!body) return "";
    const own = parseId(marker.id);
    return own && spanCovers(body.id, own) ? marker.id : spanText(body.id);
  };
}

/**
 * Evidence and section markers of `before` that `after` (plus `intoFrames`)
 * no longer holds, compared as a `(owner, kind, key, sha16)` multiset: one
 * copy buys one copy, so losing one of two identical pointers is still a
 * loss, and a pointer block moved into another body or section is lost to
 * the one it left (its reads and restores look only at their own). Markers
 * inside a kept body's payload, and in the payloads this write publishes as
 * frames, count for any owner; they still rely on the frame.
 *
 * A live marker is half of a pointer block: one that keeps its line but
 * loses the `**外移记录[ k]**` label above it can no longer be read or
 * restored, so it counts as lost. A marker that had no label to begin with
 * (already W278) is held to nothing more than surviving.
 */
export function lostArchiveMarkers(
  before: ReturnType<typeof parseLedger>,
  after: ReturnType<typeof parseLedger>,
  intoFrames: string[][] = [],
): LostMarker[] {
  type Credit = { identity: string; owner?: string; whole: boolean; used?: true };
  const tracked = (ledger: ReturnType<typeof parseLedger>) => {
    const owner = markerOwners(ledger);
    return inPlaceMarkers(ledger)
      .filter((marker): marker is typeof marker & { kind: LostMarker["kind"] } => trackedMarker(marker.kind))
      .map((marker) => {
        const where = owner(marker);
        return { ...marker, identity: markerIdentity(marker), whole: marker.inKeptBody || hasPointerLabel(ledger.lines, marker.line), ...(where !== undefined ? { owner: where } : {}) };
      });
  };
  const old = tracked(before);
  if (old.length === 0) return [];
  const credits: Credit[] = tracked(after).map(({ identity, owner, whole }) => ({ identity, ...(owner !== undefined ? { owner } : {}), whole }));
  for (const payload of intoFrames) {
    for (const line of payload) {
      const marker = parseArchivedMarker(line);
      if (marker && trackedMarker(marker.kind)) credits.push({ identity: markerIdentity(marker), whole: true });
    }
  }
  const byIdentity = new Map<string, Credit[]>();
  for (const credit of credits) byIdentity.set(credit.identity, [...(byIdentity.get(credit.identity) ?? []), credit]);
  /** Use one unused credit that `fits`, preferring the marker's own owner over an owner-free one. */
  const take = (marker: (typeof old)[number], fits: (credit: Credit) => boolean) => {
    const pool = (byIdentity.get(marker.identity) ?? []).filter((credit) => !credit.used && fits(credit));
    const found = marker.owner === undefined ? pool[0] : pool.find((credit) => credit.owner === marker.owner) ?? pool.find((credit) => credit.owner === undefined);
    if (found) found.used = true;
    return found !== undefined;
  };
  const lost = new Set<(typeof old)[number]>();
  // Strictest first, so a looser marker never takes the credit a stricter one needs.
  for (const marker of old) if (marker.owner !== undefined && marker.whole && !take(marker, (credit) => credit.whole)) lost.add(marker);
  for (const marker of old) if (marker.owner !== undefined && !marker.whole && !take(marker, () => true)) lost.add(marker);
  for (const marker of old) if (marker.owner === undefined && !take(marker, () => true)) lost.add(marker);
  return old.filter((marker) => lost.has(marker)).map(({ kind, id, sha16, line }) => ({ kind, id, sha16, line }));
}

/** `L62 #2 evidence 53adff4de1f7c3eb` (a section key is printed as is). */
function describeMarker(marker: LostMarker): string {
  return `L${marker.line} ${marker.kind === "section" ? marker.id : `#${marker.id}`} ${marker.kind} ${marker.sha16}`;
}

/** One indented line per marker, for a refusal. */
const markerList = (markers: LostMarker[]) => markers.map((marker) => `  ${describeMarker(marker)}`).join("\n");

/** The lost markers `allowDrop` does not excuse. */
function unexcusedMarkers(lost: LostMarker[], allowDrop: MarkerAllowance["allowDrop"]): LostMarker[] {
  if (allowDrop === true) return [];
  return typeof allowDrop === "function" ? lost.filter((marker) => !allowDrop(marker)) : lost;
}

/**
 * The marker guard's verdict (spec §15.6): undefined when nothing is lost
 * beyond what `allowed` excuses, else the lost markers, one per line.
 */
export function markerLossProblem(
  before: ReturnType<typeof parseLedger>,
  after: ReturnType<typeof parseLedger>,
  allowed: MarkerAllowance = {},
): string | undefined {
  if (allowed.allowDrop === true) return undefined;
  const lost = unexcusedMarkers(lostArchiveMarkers(before, after, allowed.intoFrames), allowed.allowDrop);
  return lost.length === 0 ? undefined : markerList(lost);
}

/** The manifest `allowRemove` token that lets an item drop evidence pointers. */
const ARCHIVED_REMOVE = "(archived)";

/**
 * The exits a marker refusal names, `--from-archive` first (spec §15.6). A
 * lost section marker names its section, found by position in `before`.
 */
function archivedDropExits(file: string, lost: LostMarker[], before?: ReturnType<typeof parseLedger>): string {
  const owner = before && lost.some((marker) => marker.kind === "section") ? sectionOwners(before) : undefined;
  const sections = [...new Set(lost.filter((marker) => marker.kind === "section").map((marker) => {
    const heading = owner?.(marker.line);
    // A marker under a ledger section (e.g. in an issue body) is misplaced; its section is unknown here.
    const ledgerSection = heading?.level === 2 && (CORE_SECTIONS.has(heading.title) || isTableSection(heading.title));
    return heading && !ledgerSection ? (heading.level === 3 ? `### ${heading.title}` : heading.title) : "TITLE";
  }))];
  const sectionExit = sections.length === 0 ? "" :
    `Put the moved section text back first with ${sections.map((title) => `'issuemd section ${file} ${shellQuoteTitle(title)} --from-archive'`).join(", ")} (then edit it)` +
    (lost.some((marker) => marker.kind === "evidence") ? "; " : "\n");
  if (!lost.some((marker) => marker.kind === "evidence")) return sectionExit;
  const id = lost.find((marker) => marker.kind === "evidence")?.id ?? "ID";
  return sectionExit + `Put the archived text back first with 'issuemd body ${file} ${id} --from-archive' (then edit it), ` +
    `or drop the pointer on purpose: 'issuemd body ${file} ${id} --body-file PATH --allow-archived-drop', ` +
    "or a manifest item's allowRemove: [\"(archived)\"]\n";
}

/** The gate's refusal: exit 2, each lost marker named, then the exits. */
/** A title in double quotes, as a person types it on the command line. */
const shellQuoteTitle = (title: string) => `"${title.replace(/(["\\$`])/g, "\\$1")}"`;

/** `before` (the ledger as read) lets the default hint name each lost section marker's section. */
function markerLossRefusal(file: string, lost: LostMarker[], hint?: string, before?: ReturnType<typeof parseLedger>): CliResult {
  hint ??= archivedDropExits(file, lost, before);
  return err(
    `issuemd: refusing to write; the change would drop ${lost.length} archive marker(s), and the archived text they point at ` +
      `would become unreachable:\n${markerList(lost)}\n${hint}`,
    2,
  );
}

/** `warning: …` naming the frames an allowed drop leaves without a pointer. */
function orphanWarning(lost: LostMarker[], why: string): string {
  if (lost.length === 0) return "";
  return `warning: ${why} drops ${lost.length} archive pointer(s); these frames are now orphans (W279): ` +
    `${lost.map(describeMarker).join(", ")}\n`;
}

type CommitOptions = {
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
    /** How the preview is applied (#242); default `--if-unchanged S[-I]`. */
    apply?: ApplyMode;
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
    /** Write-time findings check cannot recompute (W276, W280); added to the --json warnings. */
    writeWarnings?: Diagnostic[];
    /** Extra top-level --json fields (e.g. `criteriaChanged`). */
    extra?: Record<string, unknown>;
    /**
     * The marker guard (spec §15.6): what this write may do with evidence and
     * section markers. `warn` names the opt-in in the orphan warning an
     * allowed drop prints; `hint` replaces the refusal's list of exits.
     * commitWithArchive adds its frame payloads to `intoFrames` itself.
     */
    archivedMarkers?: MarkerAllowance & { warn?: string; hint?: string };
    /** `expunge` (round 40 Task 2): the ids whose close notes and note pointers this write may remove, and no others. */
    expunged?: ReadonlySet<string>;
    /** `sync --archive-lost` (round 41 E3): the close-note pointer keys this write turns into lost-record lines. */
    lostNotes?: ReadonlySet<string>;
};

const toArray = <T,>(value: T | T[] | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];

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
type EditPlan = {
  unchanged: boolean;
  newLines: string[];
  content: string;
  parsed: ReturnType<typeof parseLedger>;
  errors: Diagnostic[];
  /** The report, plus any note the gate added (existing W273 left unchanged). */
  report?: string;
  introducedWarnings: Diagnostic[];
};

type ParsedText = { content: string; parsed: ReturnType<typeof parseLedger> };

// The exact serialized view is not necessarily equivalent to doc.text (for
// example, when removing the encoding BOM reveals a second literal BOM).
const serializedSourceParses = new WeakMap<Document, ParsedText>();

function serializedSource(doc: Document, content: string): ReturnType<typeof parseLedger> {
  const previous = serializedSourceParses.get(doc);
  if (previous?.content === content) return previous.parsed;
  const parsed = parseLedger(content);
  serializedSourceParses.set(doc, { content, parsed });
  return parsed;
}

// A normalized write snapshot is owned by one Document, never carried over
// to the next batch step through a spread of Loaded. A literal leading BOM
// or residual CRLF in doc.text is meaningful: the reconstructed bytes still
// have an encoding BOM / one more CR, so their parse need not be equal.
const writeSourceParses = new WeakMap<Document, ReturnType<typeof parseLedger>>();
function rememberWriteSource(doc: Document, parsed: ReturnType<typeof parseLedger>) {
  if ((!doc.bom || !doc.text.startsWith("﻿")) && !doc.text.includes("\r\n")) writeSourceParses.set(doc, parsed);
}
function writeSource(doc: Document): ReturnType<typeof parseLedger> {
  let parsed = writeSourceParses.get(doc);
  if (!parsed) {
    parsed = parseLedger(doc.text);
    writeSourceParses.set(doc, parsed);
  }
  return parsed;
}

/**
 * Every check `commit` runs before it touches the disk, split out so a write
 * that also publishes archive frames (round 36) passes the exact same gate.
 * Returns the bytes to write, or the refusal.
 */
function gateCandidate(
  file: string,
  loaded: Pick<Loaded, "doc" | "lines">,
  before: Diagnostic[],
  candidate: string[],
  { tolerate, allowLost, observeCheck, validateCandidate, candidateParse, baselineWarnings, preserveTrailingBlanks, report, appendedNote, appendedItems, archivedMarkers, expunged, lostNotes }: CommitOptions = {},
): EditPlan | CliResult {
  const newLines = terminate(candidate, loaded.doc, loaded.lines, preserveTrailingBlanks);
  if (newLines.some((line) => line.includes("\r"))) return err("issuemd: refusing a candidate containing a bare CR\n", 2);
  const content = joinDocument(newLines, loaded.doc);
  if (/\r(?!\n)/.test(content)) return err("issuemd: refusing to write a candidate containing a bare CR\n", 2);
  const parsed = candidateParse?.content === content ? candidateParse.parsed : parseLedger(content);
  const source = writeSource(loaded.doc);
  // The marker guard (spec §15.6): a write that loses an evidence or section
  // marker leaves its frames unreachable while check stays green. Every verb
  // passes here; only an explicit allowance lets one through.
  if (loaded.doc.text.includes("<!-- issuemd:archived ")) {
    const lost = lostArchiveMarkers(source, parsed, archivedMarkers?.intoFrames);
    const refused = unexcusedMarkers(lost, archivedMarkers?.allowDrop);
    if (refused.length > 0) return markerLossRefusal(file, refused, archivedMarkers?.hint, source);
    const warning = archivedMarkers?.warn ? orphanWarning(lost, archivedMarkers.warn) : "";
    if (warning) report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${warning}` : warning;
  }
  const unchangedCandidate = newLines.length === loaded.lines.length && newLines.every((line, index) => line === loaded.lines[index]);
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
    const stripped = parseLedger(joinDocument(withoutAdded, loaded.doc));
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
        return parseLedger(joinDocument(out, loaded.doc));
      };
      const restored = [strip(1), strip(0)].find((candidate) => closeNotesPreserved(source, candidate)) ?? strip(1);
      if (added.length !== 1 || next.problems.length !== old.problems.length ||
          JSON.stringify(candidateLines.slice(added[0]!.start - 1, added[0]!.end)) !== JSON.stringify(appendedNote.lines) ||
          JSON.stringify(frames(source, old.notes)) !== JSON.stringify(frames(candidateParsed, next.notes.filter((note) => note.key !== appendedNote.key))) ||
          !closeNotesPreserved(source, restored)) {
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
      const line = `note: existing W273 left unchanged (${at}); fix it by hand or see 'issuemd check FILE'\n`;
      report = report ? `${report.endsWith("\n") ? report : `${report}\n`}${line}` : line;
    }
  }
  const checked = checkParsedLedger(parsed, file);
  if (checked.notes) {
    const prior = report && !report.endsWith("\n") ? `${report}\n` : report ?? "";
    report = prior + checked.notes.map((note) => `note: ${note}\n`).join("");
  }
  const after = checked.errors;
  observeCheck?.(checked, parsed);
  // Count, don't set: several codes (E110, E108, E122, …) carry no id, so a
  // second copy of an error that already exists must still be refused. One
  // baseline error buys exactly one identical candidate error, no more.
  const budget = new Map<string, number>();
  for (const diagnostic of before) {
    const key = diagnosticKey(diagnostic);
    budget.set(key, (budget.get(key) ?? 0) + 1);
  }
  const introduced = after.filter((diagnostic) => {
    const key = diagnosticKey(diagnostic);
    const remaining = budget.get(key) ?? 0;
    if (remaining === 0) return true;
    budget.set(key, remaining - 1);
    return false;
  });
  const refused = tolerate ? introduced.filter((diagnostic) => !tolerate(diagnostic)) : introduced;
  // Warnings the candidate adds, for the --json receipt: existing noise (W274
  // on every write, W202 on old text) must not be re-reported each time. The
  // baseline is the same ledger re-checked before the change, counted like
  // errors so one pre-existing copy buys exactly one identical candidate copy.
  const warnBudget = new Map<string, number>();
  const sourceWarnings = baselineWarnings?.parsed === source ? baselineWarnings.warnings : checkParsedLedger(source, file).warnings;
  for (const diagnostic of sourceWarnings) {
    const key = diagnosticKey(diagnostic);
    warnBudget.set(key, (warnBudget.get(key) ?? 0) + 1);
  }
  const introducedWarnings = checked.warnings.filter((diagnostic) => {
    // W289 is reported by the next check, even when this edit drops the last link.
    if (diagnostic.code === "W289") return false;
    const key = diagnosticKey(diagnostic);
    const remaining = warnBudget.get(key) ?? 0;
    if (remaining === 0) return true;
    warnBudget.set(key, remaining - 1);
    return false;
  });
  if (refused.length > 0) {
    return err(
      `issuemd: refusing to write; the change would introduce ${refused.length} error(s):\n` +
        formatDiagnostics(refused) + "\n",
      3,
    );
  }
  if (allowLost) {
    const remaining = new Map<string, number>();
    for (const diagnostic of after) {
      const key = diagnosticKey(diagnostic);
      remaining.set(key, (remaining.get(key) ?? 0) + 1);
    }
    const lost = before.filter((diagnostic) => {
      const key = diagnosticKey(diagnostic);
      const count = remaining.get(key) ?? 0;
      if (count > 0) {
        remaining.set(key, count - 1);
        return false;
      }
      return !allowLost(diagnostic);
    });
    if (lost.length > 0) {
      const detail = lost.map((diagnostic) => {
        const fix = diagnostic.code === "E106" && diagnostic.id
          ? `; align its title with 'issuemd rename ${file} ${diagnostic.id} \"…\"' or 'issuemd sync ${file} --titles'`
          : "; repair the existing error before closing (run 'issuemd check')";
        return `  L${diagnostic.line}${diagnostic.id ? ` #${diagnostic.id}` : ""} ${diagnostic.code}: ${diagnostic.message}${fix}`;
      }).join("\n");
      return err(`issuemd close: refusing to make ${lost.length} existing error(s) disappear:\n${detail}\n`, 3);
    }
  }
  const candidateRefusal = validateCandidate?.(parsed);
  if (candidateRefusal) return candidateRefusal;
  return { unchanged: unchangedCandidate, newLines, content, parsed, errors: after, report, introducedWarnings };
}

/** A preview's receipt is marked as one (#253); the real write keeps the plain receipt. */
function previewReceipt(receipt: string | undefined): string | undefined {
  return receipt ? `preview: ${receipt}` : receipt;
}

function commit(
  file: string,
  loaded: Loaded,
  before: Diagnostic[],
  candidate: string[],
  dryRun: boolean,
  options: CommitOptions = {},
): CliResult {
  const changedInputs = inputsRefusal(file, loaded.path);
  if (changedInputs) return changedInputs;
  const gated = gateCandidate(file, loaded, before, candidate, options);
  if ("code" in gated) return gated;
  const { newLines, content, report, introducedWarnings, unchanged } = gated;
  const { receipt, writeWarnings = [] } = options;
  const extra = options.extra ? { extra: options.extra } : {};
  if (dryRun) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    return {
      code: 0, stdout: diff || "(no changes)\n", stderr: (report ?? "") + snapshotNote(loaded, options.apply),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", receipt: previewReceipt(receipt), report, warnings: [...introducedWarnings, ...writeWarnings], ...extra },
    };
  }
  // A verb that asked for the state the ledger is already in changed nothing;
  // say that on stdout (the same words `--dry-run` uses) instead of exiting 0
  // with empty output, which a retrying caller could not tell from a write
  // (dogfood #66).
  if (unchanged) {
    return {
      ...ok("(no changes)\n"),
      meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, receipt, report, warnings: [] },
    };
  }
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  let releaseWarning = "";
  try {
    const written = lockedWrite(loaded.path, content, loaded.doc.stat);
    if ("locked" in written) return written.locked;
    releaseWarning = written.durabilityNote + written.releaseWarning;
    if (!written.result.ok) {
      return retry(`issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    }
  } catch (error) {
    return writeFailure(file, error);
  }
  // The caller learns what landed and which bytes to feed the next
  // --if-unchanged, without a second `show` (dogfood #122).
  const receiptLine = receipt ? writeReceipt(file, receipt, content) : "";
  return {
    code: 0, stdout: "", stderr: (report ?? "") + receiptLine + hardLinkNote(file, loaded) + releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report, warnings: [...introducedWarnings, ...writeWarnings], ...extra },
  };
}

type ArchiveRefusalText = Pick<CliResult, "stderr" | "meta">;

/** Render the refusal after lock cleanup so a retry snapshot never extends the write lock. */
type LockedRefusal = { refusal: () => CliResult };

function lockedLedgerChange(file: string, path: string, sourceSha: string, expected?: Document["stat"]): LockedRefusal | undefined {
  let raw: Buffer, stat: Document["stat"];
  try {
    ({ raw, stat } = readRaw(path));
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "E130 file changed while being read") throw error;
    return { refusal: () => retry(`issuemd: cannot write '${file}': ${error.message}\nRe-read and retry\n`, "ledger-changed") };
  }
  if ((!expected || (stat.ino === expected.ino && stat.dev === expected.dev && stat.mtimeMs === expected.mtimeMs && stat.ctimeMs === expected.ctimeMs)) &&
      createHash("sha256").update(raw).digest("hex") === sourceSha) return undefined;
  return { refusal: () => retry(`issuemd: E130 '${file}' changed after it was read; nothing written. Re-read and retry\n`, "ledger-changed") };
}

type CommitWithArchiveOptions = CommitOptions & {
  /** Format the verb's own message for an archive-file refusal. */
  archiveRefusal?: (reason: string, code: number) => ArchiveRefusalText;
  /**
   * Last check before anything is published (round 37 spec §9): runs under the
   * lock once the ledger bytes are proven unchanged, with those ledger lines,
   * the archive as read (re-proven by `publishFrames`) and the final candidate
   * lines. A returned string is the reason to refuse: exit 3, nothing written;
   * `{ stale }` says an input changed since the preview: exit 4.
   * `--dry-run` runs it too, so a preview never promises a write it refuses.
   */
  beforePublish?: (lockedLines: string[], lockedArchive: ParsedArchive | undefined, finalLines: string[]) => string | StalePlan | undefined;
  /** Prove the final gated bytes without extending the duration of the lock. */
  beforeLock?: (finalLines: string[]) => string | undefined;
  /** For a compact v3 attempt, detect an inode-only change before publishing. */
  allowPrePublishReplan?: true;
  /**
   * `--dry-run` shows each new frame's heading and size instead of the
   * archive payload diff (round 37 spec §5.5): the payload is already the
   * ledger diff's removed lines.
   */
  archiveSummary?: boolean;
  /** The archive bytes used to select and verify the frames being reused. */
  reuseSnapshot?: PreparedArchive;
};

function gateArchiveCandidate(file: string, loaded: Pick<Loaded, "doc" | "lines">, before: Diagnostic[], candidate: string[], frames: FrameInput[], options: CommitOptions = {}) {
  return gateCandidate(file, loaded, before, candidate, {
    ...options,
    archivedMarkers: { ...options.archivedMarkers, intoFrames: [...(options.archivedMarkers?.intoFrames ?? []), ...frames.map((frame) => frame.payload)] },
  });
}

function archivePointersAfterPublishing(ledger: ReturnType<typeof parseLedger>, frames: FrameInput[]) {
  // A body or criteria pointer can be replaced in the same write. For
  // evidence, sections and close notes, only the exact publishing hash can
  // be excused: an older archive copy may lack earlier frames of that key.
  const publishes = (pointer: { kind: string; id: string; sha16: string }) => frames.some((frame) =>
    frame.kind === pointer.kind && frame.key === pointer.id &&
    (pointer.kind !== "evidence" && pointer.kind !== "section" && pointer.kind !== "close-note" || payloadSha(frame.payload).startsWith(pointer.sha16)));
  return reliedPointers(ledger).filter((pointer) => !publishes(pointer));
}

function prepareArchiveForFrames(path: string, ledger: ReturnType<typeof parseLedger>, frames: FrameInput[], siblings?: SiblingScan, selected?: PreparedArchive) {
  return prepareArchive(path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings, selected });
}

/**
 * `commit` for a write that also publishes frames to the archive file
 * (round 36 spec §4). The ledger passes the same gate; then, under one lock:
 * re-read the ledger bytes (B4), publish and verify the frames, and only then
 * replace the ledger. A crash anywhere leaves either nothing, or frames the
 * next run of the same command finds and reuses.
 */
function commitWithArchive(
  file: string,
  loaded: Loaded,
  before: Diagnostic[],
  candidate: string[],
  dryRun: boolean,
  frames: FrameInput[],
  options: CommitWithArchiveOptions = {},
): { result: CliResult; archive?: PublishedArchive; preview?: { name: string; created: boolean; frames: PublishedFrame[] } } {
  const refuse = (reason: string, code: number) => publicationRefusal(file, loaded.snapshot, code,
    options.archiveRefusal?.(reason, code) ?? { stderr: `issuemd: ${reason}\n` });
  const changedInputs = inputsRefusal(file, loaded.path);
  if (changedInputs) return { result: changedInputs };
  if (!archiveWritesSupported()) {
    return { result: refuse("archive file writes are not supported on this platform; use --keep-body or --drop-body", 2) };
  }
  const gated = gateArchiveCandidate(file, loaded, before, candidate, frames, options);
  if ("code" in gated) return { result: gated };
  const { newLines, content, report, introducedWarnings } = gated;
  const problem = options.beforeLock?.(newLines);
  if (problem) return { result: publishRefusal(file, loaded.snapshot, problem) };
  const { receipt, writeWarnings = [] } = options;
  const source = joinDocument(loaded.lines, loaded.doc);
  let prepared: ReturnType<typeof prepareArchive>;
  try {
    if (options.reuseSnapshot) testStage("archive-reuse-selected");
    prepared = prepareArchiveForFrames(loaded.path, serializedSource(loaded.doc, source), frames, undefined, options.reuseSnapshot);
  } catch (error) {
    return { result: writeFailure(file, error) };
  }
  if ("refusal" in prepared) return { result: refuse(prepared.refusal, prepared.code) };
  const notes = prepared.notes.join("");
  const archiveSnapshot = `archive: ${prepared.name} ${prepared.sha === "absent" ? "absent" : `sha256 ${prepared.sha.slice(0, 16)}`}\n`;
  const unchangedLedger = gated.unchanged;
  const append = planArchiveAppend(prepared, frames);

  if (dryRun) {
    const refusal = options.beforePublish?.(loaded.lines, prepared.current?.parsed, newLines);
    if (refusal) return { result: publishRefusal(file, loaded.snapshot, refusal) };
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    const tail = options.archiveSummary ? archiveFrameSummary(prepared, frames, append.described) : archiveTailDiff(prepared, append);
    const shown = (diff + tail) || "(no changes)\n";
    return {
      result: {
        code: 0, stdout: shown, stderr: (report ?? "") + notes + archiveSnapshot + snapshotNote(loaded, options.apply),
        meta: { dryRun: true, snapshot: loaded.snapshot, diff: shown, receipt: previewReceipt(receipt), report, warnings: [...introducedWarnings, ...writeWarnings] },
      },
      preview: { name: prepared.name, created: !prepared.current, frames: append.described },
    };
  }
  if (unchangedLedger && append.text === "") {
    return { result: { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, receipt, report, warnings: [] } } };
  }
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return { result: readOnly };

  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { archive: PublishedArchive; ledgerNote: string }>>;
  // Set once the frames are on disk: a ledger write that throws after that
  // point must not claim "nothing written" (review #7).
  let landed: PublishedArchive | undefined;
  try {
    locked = withLedgerLock(loaded.path, (ownsLock) => {
      testStage("ledger-locked");
      // Bytes, not stat (B4): equal bytes prove the gate above judged exactly
      // what is on disk now, so it need not run again under the lock.
      const changed = lockedLedgerChange(file, loaded.path, sourceSha, options.allowPrePublishReplan ? loaded.doc.stat : undefined);
      if (changed) return options.allowPrePublishReplan ? { refusal: () => ({ ...changed.refusal(), prePublishLedgerRace: true as const }) } : changed;
      // Equal bytes: `loaded.lines` is exactly the ledger under the lock.
      const refusal = options.beforePublish?.(loaded.lines, prepared.current?.parsed, newLines);
      if (refusal) return { refusal: () => publishRefusal(file, loaded.snapshot, refusal) };
      if (!ownsLock()) return { refusal: () => lockLost(file, "nothing written") };
      const published = publishFrames(prepared, frames, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(file, "nothing written") };
      if ("refusal" in published) return { refusal: () => refuse(published.refusal, published.code) };
      landed = published;
      if (unchangedLedger) return { archive: published, ledgerNote: "" };
      testStage("ledger-write");
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        return { refusal: () => lockLost(file, `the ledger was not changed; ${frameState}`) };
      }
      if (!written.ok) {
        const frameState = published.appended ? `the backup frame was written to '${published.name}' (a retry reuses an identical frame)` : `'${published.name}' was not changed`;
        return { refusal: () => retry(`issuemd: E130 '${file}' changed after it was read; ${frameState}. Re-read and retry\n`, "ledger-changed") };
      }
      faultPoint("ledger-renamed");
      return { archive: published, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return {
        result: err(`issuemd: backup frame written to ${landed.name} (a retry reuses an identical frame); the ledger was not changed: ${code ? `${code}: ` : ""}${message}\n`, 2),
      };
    }
    return { result: writeFailure(file, error) };
  }
  if ("locked" in locked) return { result: locked.locked };
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { result: { ...refusal, stderr: refusal.stderr + locked.releaseWarning } };
  }
  const archive = value.archive;
  const archiveNote = archive.durable ? "" : `note: written; durability not confirmed (directory fsync: ${archive.code ?? "unknown"})\n`;
  const finalContent = unchangedLedger ? source : content;
  const receiptLine = receipt && !unchangedLedger ? writeReceipt(file, receipt, finalContent) : "";
  return {
    result: {
      code: 0, stdout: "",
      stderr: (report ?? "") + notes + receiptLine + archiveNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
      meta: { dryRun: false, snapshot: snapshotOf(finalContent), snapshotBefore: loaded.snapshot, receipt, report, warnings: [...introducedWarnings, ...writeWarnings] },
    },
    archive,
  };
}

/**
 * Say to commit the archive file. Created now: say so. Holding only frames
 * this run reused: it may be new (a crashed run of the same command created
 * it) or long committed (close → commit → reopen → close), so the note is
 * conditional (Task 11 review).
 */
function createdNote(written: PublishedArchive | undefined): string {
  if (!written) return "";
  if (written.created) return `note: created ${written.name} — commit it together with the ledger\n`;
  return written.newFile ? `note: ${written.name} holds only frames this command wrote; if it is not committed yet, commit it together with the ledger\n` : "";
}

/** Report a ledger change when the snapshot confirms it, or retain the known cause. */
function publicationRetry(file: string, before: string, message: string, reason: RetryReason = "plan-changed"): CliResult {
  const snapshot = currentSnapshot(file);
  return retry(message, snapshot !== null && snapshot !== before ? "ledger-changed" : reason, { snapshot });
}

function publicationRefusal(file: string, before: string, code: number, { stderr, meta }: ArchiveRefusalText): CliResult {
  if (code !== 4) return { ...err(stderr, code), ...(meta ? { meta } : {}) };
  const result = publicationRetry(file, before, stderr);
  return { ...result, meta: { ...meta, ...result.meta } };
}

type StalePlan = { stale: string; reason?: "ledger-changed" | "input-unstable" };

function manifestRetryReason(error: unknown): StalePlan["reason"] {
  if (!(error instanceof ManifestError) || error.code !== 4) return undefined;
  return error.source === "ledger" ? "ledger-changed" : "input-unstable";
}

/** A failed proof is exit 3; staleness since the preview is exit 4. */
function publishRefusal(file: string, before: string, refusal: string | StalePlan): CliResult {
  return typeof refusal === "string"
    ? err(`issuemd: refusing to write; ${refusal}; nothing written\n`, 3)
    : publicationRetry(file, before, `issuemd: ${refusal.stale}; nothing written\n`, refusal.reason);
}

/** Test-only entry to commitWithArchive (round 36 T5; options since round 37 T4). */
export async function __commitWithArchiveForTest(
  file: string,
  build: (ledger: ReturnType<typeof parseLedger>, lines: string[]) => { candidate: string[]; frames: FrameInput[] },
  dryRun: boolean,
  options: CommitWithArchiveOptions = {},
): Promise<{ result: CliResult; archive?: PublishedArchive }> {
  // A fresh run, as `run` starts one: no input reads or S-I left over from
  // an earlier call in the same process (round 39 Task 3 review).
  runInputs = { reads: [], file };
  runPreview = undefined;
  runPreviewToken = undefined;
  const opened = openLedger(file);
  if ("code" in opened) return { result: opened };
  const { candidate, frames } = build(opened.ledger, opened.loaded.lines);
  return commitWithArchive(file, opened.loaded, opened.errors, candidate, dryRun, frames, options);
}

/** §5.5: the archive part of a preview — each new frame's heading and size, no payload. */
function archiveFrameSummary(prepared: PreparedArchive, frames: FrameInput[], planned: PublishedFrame[]): string {
  const shownFrames = planned.flatMap((shown, at) => shown.appended ? [{ frame: frames[at]!, shown }] : []);
  if (shownFrames.length === 0) return "";
  const lines = [`archive ${prepared.name}${prepared.current ? "" : " (new file)"}: append ${shownFrames.length} frame(s); review the source text and frame hashes`];
  for (const { frame, shown } of shownFrames) {
    lines.push(`  ${archiveFrameHeading(frame.kind, frame.key, frame)} — ${shown.lines} lines, ${shown.bytes.toLocaleString("en-US")} bytes, sha256 ${shown.sha256.slice(0, 16)}`);
  }
  return lines.join("\n") + "\n";
}

function writeReceipt(file: string, description: string, content: string): string {
  const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]/g, (character) => JSON.stringify(character).slice(1, -1).replace(/[\u2028\u2029]/g, " "));
  return `wrote ${oneLine(file)} ${oneLine(description)} (snapshot ${snapshotOf(content)})\n`;
}

const LOCK_WAIT_MS = 2000;

/** Exit 4 when a writer finds its own lock gone or replaced right before committing. */
function lockLost(file: string, what: string): CliResult {
  return retry(`issuemd: the write lost its lock on '${file}' (removed or replaced by another process); ${what}. Re-read and retry\n`, "lock-lost");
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
function withLedgerLock<T>(path: string, fn: (ownsLock: () => boolean) => T): { value: T; releaseWarning: string } | { locked: CliResult } {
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
      locked: retry(
        (reclaimed ?? "") +
        `issuemd: another issuemd write is in progress (lock '${lock}'); nothing written. Retry` +
          (holder ? `.\n${holder}` : "; before manually clearing a leftover lock, stop all writers and confirm its owner exited\n"),
        "lock-held",
        { lock: detail },
      ),
    };
  };
  for (;;) {
    if (performance.now() >= deadline) return timeout();
    let fd: number | undefined;
    try {
      fd = openSync(lock, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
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
    if (performance.now() >= deadline) return timeout();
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
function syncDirectoryAfterWrite(path: string): { durable: boolean; code?: string } {
  try {
    return fsyncDir(dirname(path));
  } catch (error) {
    return { durable: false, code: (error as NodeJS.ErrnoException).code ?? "unknown" };
  }
}

function durabilityNote(sync: { durable: boolean; code?: string }): string {
  return sync.durable ? "" : `note: written; durability not confirmed (directory fsync: ${sync.code ?? "unknown"})\n`;
}

/** The single-file write: atomic replace plus directory fsync, under the ledger lock. */
function lockedWrite(
  path: string,
  content: string,
  expected: Document["stat"],
): { result: ReturnType<typeof writeAtomically>; releaseWarning: string; durabilityNote: string } | { locked: CliResult } {
  const locked = withLedgerLock(path, (ownsLock) => {
    const result = writeAtomically(path, content, expected, ownsLock);
    return { result, note: result.ok ? durabilityNote(syncDirectoryAfterWrite(path)) : "" };
  });
  if ("locked" in locked) return locked;
  if (!locked.value.result.ok && "lockLost" in locked.value.result) {
    const refusal = lockLost(path, "nothing written");
    return { locked: { ...refusal, stderr: refusal.stderr + locked.releaseWarning } };
  }
  return { result: locked.value.result, releaseWarning: locked.releaseWarning, durabilityNote: locked.value.note };
}

function writeFailure(file: string, error: unknown, target: "file" | "directory" = "directory"): CliResult {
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

/** Honor read-only files even when the parent directory permits replacement. */
function readOnlyRefusal(file: string, loaded: Loaded): CliResult | undefined {
  try {
    accessSync(loaded.path, fsConstants.W_OK);
    return undefined;
  } catch (error) {
    return writeFailure(file, error, "file");
  }
}

/** The atomic rename gives the ledger a new inode; other hard links keep the old one. */
function hardLinkNote(file: string, loaded: Loaded): string {
  if (loaded.links <= 1) return "";
  return `warning: '${file}' had ${loaded.links - 1} other hard link(s); they still show the old content ` +
    "(an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\n";
}

/**
 * The sibling archive's frames, for id reservation (round 37 §15.2). An absent
 * archive is normal; one that exists but cannot be used warns and allocates
 * anyway (conservative, like W271), counting whatever frames did parse.
 */
function archiveForReservations(file: string, ledger?: ReturnType<typeof parseLedger>): { archive?: ParsedArchive; warning: string } {
  let read: ArchiveRead;
  try {
    read = readArchiveFor(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { warning: `warning: the archive file next to '${file}' could not be read${code ? ` (${code})` : ""}; ids cited only inside it are not reserved\n` };
  }
  // A missing archive is normal, unless the ledger points into one (`new`
  // passes `ledger`): then the ids it reserves are unknown, as when unreadable.
  const markers = read.missing && read.name && ledger ? archivedPointers(ledger).length + inPlaceMarkers(ledger).length + inventoryCloseNotes(ledger).pointers.length : 0;
  const warning = read.problem && !read.missing && read.name
    ? `warning: archive file ${read.name} is not usable (${read.problem}); ids cited only inside it are not reserved\n`
    : markers > 0
      ? `warning: archive file ${read.name} is missing but the ledger has ${markers} archive marker(s) pointing into it; ids cited only inside it are not reserved\n`
      : "";
  return { ...(read.parsed ? { archive: read.parsed } : {}), warning };
}

/** Ledger view plus the exact bytes it came from, for write verbs. */
function openLedger(
  file: string,
  expected?: string,
): { loaded: Loaded; ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[]; warnings: Diagnostic[] } | CliResult {
  const loaded = loadWritable(file, expected);
  if ("code" in loaded) return loaded;
  const ledger = serializedSource(loaded.doc, joinDocument(loaded.lines, loaded.doc));
  rememberWriteSource(loaded.doc, ledger);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  // Baseline diagnostics must be the checker's full set, not just the parser's:
  // the write gate only refuses *new* errors, so a pre-existing E112 in the
  // input must not look new after the edit.
  const { errors, warnings } = checkParsedLedger(ledger, file);
  return { loaded, ledger, errors, warnings };
}

// ---- write commands ---------------------------------------------------

/**
 * Where a new body block for `id` belongs: before the first body whose id is
 * larger, else just past the last body. Bodies must stay strictly ascending
 * (E105), so appending blindly would fail for an explicitly low `--id`.
 */
function bodyInsertAt(
  ledger: ReturnType<typeof parseLedger>,
  id: IdSpan,
  bodySectionEnd: number,
): number {
  const blocks = [...bodyBlocks(ledger)].sort((a, b) => compareIds(a.id, b.id));
  const later = blocks.find((block) => compareIds(block.id, id) > 0);
  if (later) return later.line;
  const last = blocks.at(-1);
  return last ? last.end + 1 : bodySectionEnd + 1;
}

/** The line a body write for `found` touches last: its insertion point minus one when it has no block yet. */
function bodyInsertLine(ledger: ReturnType<typeof parseLedger>, found: NonNullable<ReturnType<typeof findRow>>): number {
  const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
  return section ? bodyInsertAt(ledger, found.span, section.line_end) - 1 : ledger.lines.length;
}

/**
 * Where an unclosed fence (W270, in an open body or in 附录) opens at or
 * before `limit`, named for a refusal; undefined when none does. A fence that
 * opens after the write cannot move it (dogfood #228).
 */
function unclosedFenceBefore(warnings: readonly Diagnostic[], limit: number): string | undefined {
  const fence = warnings.find(({ code, line }) => code === "W270" && line <= limit);
  return fence ? `L${fence.line} (${fence.id ? `in the body of #${fence.id}` : "in 附录"})` : undefined;
}

/**
 * A row holding several ids, or a range, cannot be changed for one id. Every
 * per-id verb refuses it the same way and names the command that fixes it.
 */
function perIdRefusal(verb: string, idText: string, found: NonNullable<ReturnType<typeof findRow>>): CliResult | null {
  if (!found.inRange && found.row.ids.length === 1) return null;
  const ids = found.row.ids.map(spanText).join(", ");
  const what = found.row.ids.length > 1 ? `shares a row with other ids (${ids})` : `is inside the range ${ids}`;
  return err(`issuemd ${verb}: #${idText} ${what}; split the row first: issuemd split FILE ${idText}\n`, 2);
}

function hiddenArchiveNote(inventory: ReturnType<typeof discoverArchives>, id: string, ledger: ReturnType<typeof parseLedger>): string | undefined {
  const visible = inventory.archives.filter((archive) => archive.id === id);
  const malformed = visible
    .map(({ section }) => locateArchivePayload(ledger, section, inventory.masks).refusal)
    .find((refusal) => refusal?.recognized);
  if (malformed) return `#${id}: ${malformed.reason} (L${malformed.line})`;
  if (visible.length > 0) return undefined;
  const refusal = hiddenArchiveRefusal(inventory, id);
  if (refusal) return `#${id}: ${refusal.reason} (${refusal.lines.map((line) => `L${line}`).join(", ")})`;
}

/** Rows in `status`'s category, used by close/reopen/status decisions. */
function statusCategory(status: string): "open" | "closed" | undefined {
  return Object.hasOwn(STATUS_CLASSES, status)
    ? STATUS_CLASSES[status as keyof typeof STATUS_CLASSES]
    : undefined;
}

/**
 * A title ending in a whitespace-separated `#` cannot round-trip through a
 * heading: CommonMark strips the trailing `#` as a closing sequence, so the
 * body title the tool just wrote would no longer match the table summary
 * (E106). Refuse before writing, with a message that says why.
 */
/** Why a summary cannot become a body heading, or null. */
function titleProblem(title: string): string | null {
  // Raw comment delimiters in a generated Markdown heading can hide the rest
  // of the document even though they look like ordinary title text.
  if (title.includes("<!--") || title.includes("-->")) {
    return "the title contains a raw HTML comment delimiter; write it as '< !--' or '&lt;!--' instead.";
  }
  // new/rename refuse an empty title up front; reopen of an empty summary
  // would otherwise write `### Issue N: ` (round-twelve probe).
  if (title.trim() === "") return "the title is empty.";
  // A heading ending in a count is E121 (spec §2.2); say it before the gate does.
  if (countSuffix(title)) {
    return "the title ends with a count like '（2）'; headings must not carry counts (E121). Drop or reword it.";
  }
  return titleEndsWithHash(title);
}

function titleEndsWithHash(title: string): string | null {
  const hashes = /#+\s*$/.exec(title);
  if (!hashes) return null;
  const before = title.slice(0, hashes.index);
  // The heading template inserts `: ` before the title, so a title that is
  // *only* hashes is also followed by a space in the rendered heading.
  if (before !== "" && !/\s$/.test(before)) return null; // `C#` is fine
  const stem = before.trim();
  return "the title ends with '#'; Markdown strips a trailing '#' as a heading's closing marker, " +
    `so the body title would not match the summary. Rephrase it (e.g. '${stem ? `${stem} ` : ""}hash #').`;
}

/**
 * `--body-file PATH|-` wins over the default skeleton; a bare `-` is stdin.
 * `narrow --note-file` reads through here too, so `flag` names the input.
 */
function readBodyFile(spec: string, verb = "new", flag: InputFlag = "body-file"): { lines: string[] } | CliResult {
  const bytes = readInputBytes(flag, spec, verb);
  return Buffer.isBuffer(bytes) ? normaliseBody(bytes.toString("utf8"), verb) : bytes;
}

const CRITERIA_ONE_LINE_HINT = "pass the criteria as a list with --criteria-file PATH|-";

/**
 * Turn a body file's bytes into trimmed lines, refusing the shapes that would
 * silently break the ledger (bare CR, unclosed fence, a heading where a label
 * belongs). Shared by `--body-file` and `--from-manifest` so both apply the
 * same rules (dogfood #159).
 */
/**
 * `where` names the input in errors: `--body-file` for one body, or the
 * manifest item for a batch (dogfood #209: the batch used to print its own
 * prefix twice and blame a --body-file the caller never passed).
 */
function normaliseBody(raw: string, verb: string, where = "--body-file"): { lines: string[] } | CliResult {
  // A UTF-8 BOM is an encoding marker, not body text. Left in place it ends
  // up mid-document and breaks label matching on the first line.
  const src = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (/\r(?!\n)/.test(src)) return err(`issuemd ${verb}: ${where} contains a bare CR\n`, 2);
  const lines = src.replaceAll("\r\n", "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  // The heading is followed by exactly one blank line; leading blanks in the
  // input (`show --json` body.text minus its heading starts with one) would
  // otherwise pile up on every edit.
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift();
  // An unclosed fence would swallow every heading after the body — including
  // `## 附录` — and `check` would still pass, so refuse it up front.
  if (endsInFence(lines)) {
    return err(`issuemd ${verb}: ${where} ends inside an unclosed code fence\n`, 2);
  }
  // The most common slip: piping `show --json` body.text (which includes the
  // heading) straight back. The gate would only say E105/E106.
  if (lines.length > 0 && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(lines[0]!)) {
    return err(
      `issuemd ${verb}: ${where} starts with an issue heading ('${lines[0]!.trim()}'); ` +
        "the body is the text below the heading, which issuemd writes itself. " +
        "Use show --body-only or extract body.content from show --json (body.text includes the heading)\n",
      2,
    );
  }
  // A top-level heading inside a body ends the issue block early: `show` stops
  // at it and `close` leaves it behind as orphaned content, all while `check`
  // stays green.
  const fenced = fencedLines(lines, true);
  const heading = lines.findIndex((line, index) => !fenced[index] && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line));
  if (heading !== -1) {
    return err(
      `issuemd ${verb}: ${where} may not contain a top-level heading (## or #): '${lines[heading]!.trim()}'.\n` +
        "Use **bold labels** inside an issue body.\n",
      2,
    );
  }
  // An issue heading further down would start another issue's block; the
  // ledger gate then reports E101 or a byte-outside-body refusal that does
  // not say why (dogfood #209).
  const inner = lines.findIndex((line, index) => index > 0 && !fenced[index] && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(line));
  if (inner !== -1) {
    return err(`issuemd ${verb}: ${where} contains an issue heading at input L${inner + 1} ('${lines[inner]!.trim()}'); one body holds one issue\n`, 2);
  }
  return { lines };
}

/**
 * Read a criteria block from a file or stdin: the body-write entry point
 * (`criteria`, `narrow`) accepts a list, one item per line (dogfood #168).
 * A table cell cannot hold a newline, so `close` re-checks the line count.
 */
function readCriteriaFile(spec: string, verb: string): { lines: string[] } | CliResult {
  const bytes = readInputBytes("criteria-file", spec, verb);
  if (!Buffer.isBuffer(bytes)) return bytes;
  let raw = bytes.toString("utf8");
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  if (/\r(?!\n)/.test(raw)) return err(`issuemd ${verb}: --criteria-file contains a bare CR\n`, 2);
  if (Buffer.byteLength(raw) > 64 * 1024) return err(`issuemd ${verb}: --criteria-file exceeds 64 KiB\n`, 2);
  const lines = trimBlank(raw.replaceAll("\r\n", "\n").split("\n"));
  if (lines.length === 0) return err(`issuemd ${verb}: --criteria-file is empty; write at least one criterion\n`, 2);
  if (lines.length > 300) return err(`issuemd ${verb}: --criteria-file exceeds 300 lines\n`, 2);
  return { lines };
}

/**
 * Validate a criteria block written into a body (open issue). The block is
 * either one line of inline text or a list with one item per line; anything
 * else is refused rather than merged into an ambiguous shape. HTML comments
 * and headings would break the label block, so they are refused too.
 */
function criteriaBlockProblem(lines: string[]): string | undefined {
  if (lines.some((line) => /<!--|-->/.test(line))) return "it contains an HTML comment delimiter";
  // Interior blank lines change how the block reads as a list and would be
  // filtered out on the way in; refuse rather than silently drop them
  // (independent review of #169).
  const interiorBlank = lines.findIndex((line, index) =>
    line.trim() === "" && lines.slice(0, index).some((prior) => prior.trim() !== "") &&
    lines.slice(index).some((later) => later.trim() !== ""));
  if (interiorBlank >= 0) return "blank lines are not allowed inside the criteria block; write one item per line with no separators";
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.some((line) => /^ {0,3}#{1,6}(?:\s|$)/.test(line))) return "it contains a top-level heading";
  // A single line that is itself a list item must stay a list: writing it
  // inline (`**验收判据**：1. only`) changes how the item is read.
  if (nonEmpty.length === 1) {
    const only = nonEmpty[0]!;
    if (parseLabelLineSafe(only)) return "it looks like a bold label line, not criteria text";
    return undefined;
  }
  // Multiple lines: every line must be a list item or an indented continuation
  // of one, and the first line must open a list.
  if (!LIST_ITEM_ANY.test(nonEmpty[0]!)) return "the first line of a multi-line block must be a list item (`1. …` or `- …`)";
  for (const line of nonEmpty) {
    if (parseLabelLineSafe(line)) return `'${line.trim()}' is a bold label line, not a list item`;
    if (LIST_ITEM_ANY.test(line) || /^[ \t]+\S/.test(line)) continue;
    return `'${line.trim()}' is plain prose; write one item per line (a line that is not a list item ends the block)`;
  }
  return undefined;
}

/** Resolve one criteria input for a body-write verb (`criteria`, `narrow`). */
function criteriaInput(v: Values, verb: "criteria" | "narrow"): { lines: string[]; note?: string } | CliResult {
  if (v.criteria != null && v["criteria-file"] != null) {
    return err(`issuemd ${verb}: choose --criteria or --criteria-file\n`, 2);
  }
  let lines: string[];
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(v["criteria-file"], verb);
    if ("code" in read) return read;
    lines = read.lines;
  } else if (v.criteria != null) {
    if (v.criteria.trim() === "") {
      return err(`issuemd ${verb}: --criteria is empty; write the criteria text, or use --criteria-file\n`, 2);
    }
    if (/[\r\n\u2028\u2029]/.test(v.criteria)) {
      return err(`issuemd ${verb}: --criteria must be one line; ${CRITERIA_ONE_LINE_HINT}\n`, 2);
    }
    lines = [v.criteria];
  } else {
    return err(`issuemd ${verb}: pass --criteria TEXT or --criteria-file PATH|-\n`, 2);
  }
  // The flat `；`-joined form that show/find print is not a list, but when the
  // #211 rule proves its boundaries (same splitter as sync --criteria-items),
  // write it back as the list it came from instead of collapsing it into one
  // item (round 37 B1, dogfood #220 criterion 3). Unprovable text stays one item.
  let note: string | undefined;
  if (v.criteria != null) {
    const parts = provenCellParts(v.criteria);
    if (parts && criteriaBlockProblem(parts) === undefined) {
      lines = parts;
      note = `note: split flat criteria into ${parts.length} items\n`;
    }
  }
  const problem = criteriaBlockProblem(lines);
  if (problem) return err(`issuemd ${verb}: --criteria cannot be used here because ${problem}\n`, 2);
  return { lines, ...(note ? { note } : {}) };
}

const LIST_ITEM_ANY = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;
function parseLabelLineSafe(line: string): boolean {
  // Mirrors the reader's label grammar closely enough to refuse a label line
  // that would split the criteria block; `bodyLabels` is the authority. Read
  // it under a criteria label: a colon-less `**X**（…）` there is content
  // (round 39 §12 item 6), not a split.
  return [...bodyLabels(["**验收判据**：", line], 1, 2)].some((found) => found.line === 2);
}

/** A plain numeric id named by the expunged marker (suffixed ids are never expunged). */
function isExpunged(ledger: ReturnType<typeof parseLedger>, id: string): boolean {
  return /^[1-9]\d*$/.test(id) && expungedIds(ledger).ids.has(Number(id));
}

/** A failure can carry the decoded destination alongside its human-readable message. */
function expungedRefusal(message: string, code: number, expungedTo?: string, notes: string[] = []): CliResult {
  return { ...err(`${message}\n${notes.map((note) => `note: ${note}\n`).join("")}`, code), ...(expungedTo === undefined ? {} : { expungedTo }) };
}

function writeHighWaterMark(lines: string[], ledger: ReturnType<typeof parseLedger>, value: number): string[] {
  const marker = `${HIGH_WATER_MARKER} ${value} -->`;
  const records = highWaterRecords(ledger);
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const at = firstH2 > 1 && lines[firstH2 - 2]?.trim() === "" ? firstH2 - 1 : firstH2;
  return insertLines(lines, at, [marker]);
}

function writeLimitsMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, values: { bodyBytes: number; bodyLines: number } | null): string[] {
  const records = limitsRecords(ledger);
  if (values == null) {
    let updated = [...lines];
    for (const record of [...records].reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const marker = `${LIMITS_MARKER} body-bytes=${values.bodyBytes} body-lines=${values.bodyLines} -->`;
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const at = firstH2 > 1 && lines[firstH2 - 2]?.trim() === "" ? firstH2 - 1 : firstH2;
  return insertLines(lines, at, [marker]);
}

function cmdLimitsForId(file: string, id: string, v: Values): CliResult {
  const conflicting = (["body-bytes", "body-lines", "clear", "dry-run", "if-unchanged"] as const)
    .filter((name) => v[name] != null).map((name) => `--${name}`);
  if (conflicting.length > 0) return err(`issuemd limits: --id cannot be combined with ${conflicting.join(", ")}\n`, 2);
  const bad = badIdText("limits", id);
  if (bad) return bad;
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const found = findRow(ledger, id);
  const block = found?.table === "open" ? bodyBlocks(ledger).find((entry) => spanText(entry.id) === id) : undefined;
  if (!block) {
    const reason = found ? `#${id} has no open body` : `no such issue: ${id}`;
    return { ...err(`issuemd limits: ${reason}\n`, 3), meta: { id } };
  }
  const { bodyBytes, bodyLines } = measureBody(ledger.lines, block.line, block.end);
  const { bodyBytes: maxBytes, bodyLines: maxLines } = effectiveLimits(ledger);
  const limits = { bodyBytes: maxBytes, bodyLines: maxLines };
  const remaining = { bodyBytes: maxBytes - bodyBytes, bodyLines: maxLines - bodyLines };
  if (v.json) return ok(JSON.stringify({ file, snapshot: loaded.byteSnapshot(), id, bodyBytes, bodyLines, limits, remaining }, null, 2) + "\n");
  return ok(`#${id} body: ${bodyBytes} bytes / limit ${maxBytes} (${remaining.bodyBytes} remaining), ` +
    `${bodyLines} lines / limit ${maxLines} (${remaining.bodyLines} remaining)\n`);
}

/** Read one body's budget, or set or clear the ledger limits in the preamble. */
function cmdLimits(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.limits.usage}\n`, 2);
  }
  if (v.id != null) return cmdLimitsForId(file, v.id, v);
  const bytes = v["body-bytes"];
  const linesOption = v["body-lines"];
  if (v.clear && (bytes != null || linesOption != null)) {
    return err("issuemd limits: --clear removes the marker; do not combine it with --body-bytes or --body-lines\n", 2);
  }
  if (!v.clear && bytes == null && linesOption == null) {
    return err(`issuemd limits: nothing to do; pass ${"`"}--body-bytes N${"`"}, ${"`"}--body-lines N${"`"} or ${"`"}--clear${"`"}\nusage: ${COMMANDS.limits.usage}\n`, 2);
  }
  const positive = (raw: string, flag: string): number | CliResult => {
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      return err(`issuemd limits: ${flag} expects a positive whole number, got '${raw}'\n`, 2);
    }
    return Number(raw);
  };
  const values: { bodyBytes: number; bodyLines: number } = { ...DEFAULT_LIMITS };
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const unsafe = limitsRecords(ledger).filter(({ unsafeToRewrite }) => unsafeToRewrite);
  if (unsafe.length > 0) {
    const locations = unsafe.map(({ line }) => `L${line}`).join(", ");
    return err(`issuemd limits: W267 the limits marker must be a standalone comment (${locations}); repair it without removing neighboring text\n`, 2);
  }
  const current = effectiveLimits(ledger);
  values.bodyBytes = current.bodyBytes;
  values.bodyLines = current.bodyLines;
  if (bytes != null) {
    const parsed = positive(bytes, "--body-bytes");
    if (typeof parsed !== "number") return parsed;
    values.bodyBytes = parsed;
  }
  if (linesOption != null) {
    const parsed = positive(linesOption, "--body-lines");
    if (typeof parsed !== "number") return parsed;
    values.bodyLines = parsed;
  }
  const lines = writeLimitsMarker(loaded.lines, ledger, v.clear ? null : values);
  const change: string[] = [];
  if (values.bodyBytes !== current.bodyBytes) change.push(`body-bytes ${current.bodyBytes} → ${values.bodyBytes}`);
  if (values.bodyLines !== current.bodyLines) change.push(`body-lines ${current.bodyLines} → ${values.bodyLines}`);
  const receipt = v.clear ? "limits cleared" : `limits ${change.join(", ") || "marker updated"}`;
  return commit(file, loaded, errors, lines, !!v["dry-run"], { receipt });
}

/**
 * The duplicate-label warnings this write introduced, one stderr line each,
 * the same ones `--json` carries in `warnings` (round 41 A11).
 */
function introducedDuplicateNote(warnings: Diagnostic[] | undefined, id: string): string {
  return (warnings ?? []).filter((warning) => warning.code === "W206" && warning.id === id)
    .map((warning) => `warning: W206 L${warning.line}: ${warning.message}\n`).join("");
}

function criteriaAliasWriteHint(file: string, lines: string[], id: string): string {
  const candidate = parseLedger(lines.join("\n"));
  const block = bodyBlocks(candidate).find((entry) => `${entry.id.start}${entry.id.suffix}` === id);
  if (!block) return "";
  const bodyLines = candidate.lines.slice(block.line - 1, block.end);
  // A generated body that forgot the bold markers is the most common way to
  // write an issue that cannot be closed (dogfood #185). Name that line first.
  const bare = bareLabelHint(bodyLines, block.line - 1);
  const bareText = bare ? `L${bare.line}: '${bare.label}' is plain text; write **${bare.label}** (bold) so close can promote it` : "";
  // Share the checker's verdict: same code set, same id, same line. A
  // duplicate/pointer block that `check` calls covered must be silent here
  // too (dogfood #178).
  const occurrences = criteriaOccurrences(bodyLines, block.line - 1);
  const promoted = criteriaTextFromOccurrences(occurrences);
  if (promoted == null) {
    if (bare) return `W261: #${id} has no non-empty **验收判据** at L${bare.line}: ${bareText}\n`;
    const hint = missingCriteriaHint(bodyLines, block.line - 1, undefined, undefined, { file, id });
    if (!hint) return "";
    const repair = criteriaAliasRepair(bodyLines, block.line - 1);
    const mapping = "闭表判据列只从正文 **验收判据** 标签提升";
    const base = `W261: #${id} has no non-empty **验收判据** at L${hint.line}; ${mapping}`;
    // Same line and same unreadable-line hint as `check` (round 39 #239).
    const also = hint.unreadable ? `; also ${hint.unreadable.message}` : "";
    if (!repair?.eligible) {
      if (repair?.qualified) return `${base}. ${hint.message}\n`;
      if (hint.unreadable) return `${base}. ${hint.unreadable.message}\n`;
      // Do not recommend a rename the verb would refuse (a canonical label
      // already exists, or several candidates compete).
      return `${base}; automatic label repair is unavailable because ${repair?.reason ?? "the body needs review"}; review or edit the body manually\n`;
    }
    const quotedFile = `'${file.replace(/'/g, "'\\''")}'`;
    const aliasBlock = labelBlock(bodyLines, repair.eligible.line - block.line + 1, bodyLines.length, repair.eligible.label);
    // Prose under **判据** is not criteria: `--criteria-labels --force` would
    // promote it as-is (dogfood #104), so ask for a real list instead.
    if (!blockHasListItems(aliasBlock)) {
      return `${base}. The **${repair.eligible.label}** block at L${repair.eligible.line} is prose, not a list of checks; ` +
        `write real criteria with issuemd criteria ${quotedFile} ${id} --criteria-file - (one item per line)${also}\n`;
    }
    return `${base}. Rename it with issuemd sync ${quotedFile} --criteria-labels${also}\n`;
  }
  const uncovered = criteriaOccurrencesFromLabelBlocks(
    labelBlocksIn(bodyLines, 1, bodyLines.length), block.line - 1,
  ).filter((occurrence) => occurrence.kind === "supplement" && !occurrence.alreadyCovered);
  if (uncovered.length === 0) return "";
  const locations = uncovered.map(({ label, line }) => `L${line} **${label}**`).join(", ");
  return `W264: #${id} has nearby criteria labels at ${locations}; ` +
    "闭表判据列只从正文 **验收判据** 标签提升; merge it with 'issuemd sync FILE --merge-nearby', " +
    "close with --keep-body, or pass reviewed --criteria TEXT\n";
}

function cmdNew(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (rest.length > 1) return extraArguments("new", rest.slice(1));
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.new.usage}\n`, 2);
  }
  if (v.title == null || v.title.trim() === "") return err("issuemd new: --title is required\n", 2);
  const title = unescapeCell(v.title.trim().replace(/\s+/g, " "));
  const badTitle = titleProblem(title);
  if (badTitle) return err(`issuemd new: ${badTitle}\n`, 2);
  const status = v.status ?? "未决";
  const priority = v.priority ?? "P2";
  if (!PRIORITIES.includes(priority)) {
    return err(`issuemd new: --priority expects one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${priority}'\n`, 2);
  }
  const category = statusCategory(status);
  if (!category) return err(`issuemd new: unknown status '${status}'\n`, 2);
  if (category === "closed") {
    return err(
      `issuemd new: '${status}' is a closed status; create the issue open, then run ` +
        `'issuemd close FILE ID --status ${status} --criteria "…"'\n`,
      2,
    );
  }

  const bodyFile = v["body-file"];
  const inputRefusal = checkPreviewInputs(file, "new", v, "body-file");
  if (inputRefusal) return inputRefusal;
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;

  // A retried `new` (the first call landed, its reply was lost) is the usual
  // way a ledger grows a duplicate. Refuse and name the existing issue so the
  // caller can treat it as filed (dogfood #34); closed rows never block.
  const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(title));
  if (twin && !v["allow-duplicate-title"]) {
    const ids = twin.ids.map(spanText);
    const showId = `${twin.ids[0]!.start}${twin.ids[0]!.suffix}`;
    return {
      ...err(`issuemd new: open issue #${ids.join(", ")} already has this summary ('${twin.summary}'); nothing written. ` +
        "Use --allow-duplicate-title only to create a separate issue.\n" +
        `Inspect the existing issue: issuemd show ${shellQuote(file)} ${showId}\n`, 2),
      meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [], existing: { ids, summary: twin.summary } },
    };
  }

  const records = highWaterRecords(ledger);
  if (records.some((record) => record.value == null)) {
    return err("issuemd new: the allocation high-water mark is malformed; repair its preamble marker before allocating another id\n", 3);
  }
  // Round 40 (spec §11 B2): expunged ids are never handed out again, so a
  // marker this run cannot read stops allocation like a bad high-water mark.
  const badMarker = [...expungedIds(ledger).problems, ...skippedMarker(ledger).problems][0];
  if (badMarker) {
    return err(`issuemd new: E133 at L${badMarker.line}: ${badMarker.message}; repair it before allocating another id\n`, 3);
  }
  const noteInventory = inventoryCloseNotes(ledger);
  const unknownNote = noteInventory.problems.find((problem) => !problem.id);
  if (unknownNote) return err(`issuemd new: W273 at L${unknownNote.line} has an unknown close note owner; repair it before allocating an id\n`, 3);
  const noteReservations = new Set(noteInventory.reservedIds);
  const max = allocatedMax(ledger);
  // Ids cited by W225 tables are reserved but not issues: skip them one by
  // one instead of jumping past the largest (an error-code table citing 500
  // must not move the next issue to 501).
  const { archive: reservingArchive, warning: archiveWarning } = archiveForReservations(file, ledger);
  // Round 40 §11 S2: moved close-note frames keep their id reserved.
  for (const { kind, key } of reservingArchive?.frames ?? []) if (kind === "close-note") noteReservations.add(key.split(".")[0]!);
  const proseReservations = new Map(reservedProseReferences(ledger, reservingArchive).reverse().map((reference) => [reference.id, reference]));
  let next = max + 1;
  // Ids allocation stepped over, for one explanatory note. A prose reference is
  // named with its line; a cited span is reported once, never per id (dogfood
  // #171: `new` silently filed #22 over `见本台账 #21`).
  const skippedIds: { id: string; line?: number; cited?: true; archived?: { kind: string; key: string } }[] = [];
  // Round 39 #248: a moved round's numbered table still reserves its ids.
  const framedCitations = archivedCitations(reservingArchive);
  const framedHolding = (id: string) => {
    const wanted = parseId(id);
    return wanted ? framedCitations.find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
  };
  // Round 40 §11 S3: ids an earlier `new` stepped over stay taken even if the
  // prose that cited them is gone.
  const skippedMarked = skippedMarker(ledger).ids;
  if (v.id == null) while (Number.isSafeInteger(next)) {
    if (skippedMarked.has(next)) { next++; continue; }
    const cited = unreadableHolding(ledger, String(next), ledger.cited) ?? framedHolding(String(next));
    const prose = proseReservations.get(String(next));
    if (!cited && !prose && !noteReservations.has(String(next))) break;
    if (prose) skippedIds.push({ id: String(next), line: prose.line, ...(prose.archived ? { archived: prose.archived } : {}) });
    // Step over the whole cited span at once (`1–900000000` must not loop).
    const span = cited?.ids?.find((s) => s.suffix === "" && s.start <= next && next <= s.end);
    if (cited && !prose) skippedIds.push({ id: span && span.end > next ? `${next}–${span.end}` : String(next), cited: true, ...("archived" in cited ? { archived: cited.archived } : {}) });
    next = span ? span.end + 1 : next + 1;
  }
  let idText = String(next);
  if (v.id == null && !Number.isSafeInteger(next)) {
    return err(
      `issuemd new: the next id after ${max} is outside the supported integer range; pass --id explicitly\n`,
      2,
    );
  }
  // Ids are never recycled (spec §4.4). An explicit `--id` at or below the
  // historical maximum is the only place a "new number" can be a reused one,
  // so W211 is raised here rather than by the history-free `check`.
  let reusedNumber = false;
  let registersNote = "";
  let claimsSkipped = false;
  if (v.id != null) {
    // Ids are `\d+[a-z]?` (the real ledgers contain `393b`), not plain ints.
    if (!/^[1-9]\d*[a-z]?$/.test(v.id) || parseId(v.id) == null) {
      return err(`issuemd new: --id expects a positive id like 42 or 393b, got '${v.id}'\n`, 2);
    }
    idText = v.id;
    // `2` and `2a` are distinct issues, so a suffixed id is always genuinely
    // new; only a bare number at or below the current max can be a reuse.
    claimsSkipped = /^\d+$/.test(idText) && skippedMarked.has(Number.parseInt(idText, 10));
    reusedNumber = /^\d+$/.test(idText) && Number.parseInt(idText, 10) <= max && !claimsSkipped;
    if (findRow(ledger, idText)) return err(`issuemd new: id ${idText} already exists\n`, 2);
    if (isExpunged(ledger, idText)) {
      const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
      return expungedRefusal(`issuemd new: id ${idText} was expunged${suffix}; expunged ids are never reused, pick another id`, 2, path, notes);
    }
    if (noteReservations.has(idText)) return err(`issuemd new: id ${idText} is reserved by close note history\n`, 2);
    const bad = unreadableHolding(ledger, idText);
    if (bad) return err(`issuemd new: id ${idText} already exists in an unreadable row (L${bad.line}: ${bad.reason})\n`, 2);
    // A number reserved only by prose (`见 #21`, W271) is what W271 asks the
    // user to register; an explicit --id does exactly that and says so
    // (dogfood #171). Rows, notes and cited tables still refuse.
    const reference = proseReservations.get(idText);
    if (reference?.archived) {
      registersNote = `note: registers #${idText} referenced in archived ${reference.archived.kind} frame ${reference.archived.key}\n`;
    } else if (reference) {
      registersNote = `note: registers #${idText} referenced at L${reference.line} ('${ledger.lines[reference.line - 1]!.trim()}')\n`;
    }
    const cited = unreadableHolding(ledger, idText, ledger.cited);
    if (cited) {
      return err(
        `issuemd new: id ${idText} is reserved: L${cited.line} is ${cited.reason}; ` +
          "pick another id, or rename that table's '#' column if its numbers are not issues\n",
        2,
      );
    }
    const framed = framedHolding(idText);
    if (framed) {
      return err(
        `issuemd new: id ${idText} is reserved: a table in archived ${framed.archived.kind} frame ${framed.archived.key} cites it; ` +
          (rowHolding(ledger.rows.open, framed.archived.key.replace(/\.\d+$/, ""))
            ? `to put that round back first: issuemd body ${shellQuote(file)} ${framed.archived.key.replace(/\.\d+$/, "")} --from-archive --dry-run (then --if-unchanged S), then edit the table or pick another id\n`
            : "pick another id\n"),
        2,
      );
    }
  }
  const span = parseId(idText);
  if (!span) return err(`issuemd new: '${idText}' is not a valid issue id\n`, 2);
  // Round 40 fix wave: ids an explicit --id jumps over (past the next free
  // one) go into the skipped marker in this write, so W282 does not report
  // them and `sync --expunged` cannot burn them; `new --id` still files them.
  // This extends spec §7 (prose-only skips). Ids held otherwise (a cited
  // table, a close note, the expunged marker) keep their own reservation.
  let jumped: number[] = [];
  const jumpsTooFar = v.id != null && span.start - max - 1 > MAX_JUMPED_IDS;
  if (v.id != null && !jumpsTooFar) {
    for (let id = max + 1; id < span.start; id++) {
      const text = String(id);
      if (skippedMarked.has(id) || isExpunged(ledger, text) || noteReservations.has(text)) continue;
      if (unreadableHolding(ledger, text, ledger.cited) || framedHolding(text)) continue;
      jumped.push(id);
    }
  }

  let body: string[];
  let stampCounts: StampCounts | undefined;
  if (bodyFile != null) {
    const read = readBodyFile(bodyFile);
    if ("code" in read) return read;
    // An initial body is not a review round and has no stamps to keep: a
    // copied stamp is foreign and goes, as in a create-by-replace (§8 R7).
    const reconciled = reconcileStamps([], read.lines);
    stampCounts = reconciled;
    body = [`### Issue ${idText}: ${title}`, "", ...reconciled.lines, ""];
  } else {
    body = bodySkeleton(idText, title);
  }

  const index = tableRange(ledger, "open");
  if (!index) return err("issuemd new: the 索引 table is missing\n", 3);

  // Keep the index ascending: insert before the first row with a larger id.
  const insertAt = (() => {
    for (const row of ledger.rows.open) {
      if (compareIds(row.ids[0]!, span) > 0) return row.line;
    }
    return index.end + 1;
  })();

  let lines = insertLines(loaded.lines, insertAt, [formatRow([idText, status, priority, title])]);
  // The body position is computed after the index edit, which sits above 正文
  // and therefore shifts every later line by one.
  const afterIndex = parseLedger(lines.join("\n"));
  const shiftedBody = afterIndex.sections.find((section) => section.level === 2 && section.title === "正文");
  if (!shiftedBody) return err("issuemd new: the 正文 section is missing\n", 3);
  lines = insertBlock(lines, bodyInsertAt(afterIndex, span, shiftedBody.line_end), body);
  // Ids stepped over for a prose reference go into the skipped marker in the
  // same write; filing a skipped id with --id N takes it out.
  const proseSkipped = skippedIds.filter(({ line, archived }) => line != null && !archived).map(({ id, line }) => ({ id: Number(id), line: line! }));
  // The marker holds at most 100,000 ids (E133); past that the jump is not recorded.
  const jumpOverflow = skippedMarked.size + proseSkipped.length + jumped.length > MAX_JUMPED_IDS;
  if (jumpOverflow) jumped = [];
  const wantSkipped = new Set([...skippedMarked, ...proseSkipped.map(({ id }) => id), ...jumped]);
  if (claimsSkipped) wantSkipped.delete(Number.parseInt(idText, 10));
  const markerChanged = wantSkipped.size !== skippedMarked.size || [...wantSkipped].some((id) => !skippedMarked.has(id));
  if (markerChanged) lines = setIdMarker(lines, ledger, "skipped", [...wantSkipped]);
  lines = writeHighWaterMark(lines, markerChanged ? parseLedger(lines.join("\n")) : ledger, Math.max(max, span.start));

  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const committed = commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt: `#${idText} new`,
    observeCheck(report, candidate) {
      if (bodyFile != null && report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
    },
    validateCandidate(candidate) {
      // A body citing its own new id is not a collision, with or without
      // --id (dogfood #171); only a table citation in the candidate reserves.
      // W225 table citations are still checked here: an inserted body cannot
      // create one, and the candidate is where the row now lives.
      const cited = unreadableHolding(candidate, idText, candidate.cited);
      if (!cited) return;
      return err(
        `issuemd new: id ${idText} is reserved by a table in the proposed ledger ` +
          `(L${cited.line}, IDs ${(cited.ids ?? []).map(spanText).join(", ")}); ` +
          "nothing written. Pick another --id or edit the incoming reference table.\n",
        2,
      );
    },
  });
  // A caller that let `new` pick the id must learn it from this reply:
  // re-listing to guess "the newest row" races with other writers.
  const result = committed.code === 0 && !v["dry-run"] ? { ...committed, stdout: `${idText}\n` } : committed;
  // The citing line as `check` reports it after this write (the new row,
  // body and markers shift it), not the line it had before.
  const written = proseSkipped.length > 0 ? new Map(reservedProseReferences(parseLedger(lines.join("\n")), reservingArchive).reverse().map((reference) => [reference.id, reference.line])) : new Map<string, number>();
  const cites = proseSkipped.map(({ id, line }) => ({ id, line: written.get(String(id)) ?? line }));
  const skippedJson = [...cites.map(({ id, line }) => ({ id, cited: [{ line }] })), ...jumped.map((id) => ({ id, cited: [] }))].sort((a, b) => a.id - b.id);
  if (result.meta) result.meta = { ...result.meta, id: idText, extra: { ...result.meta.extra, skipped: skippedJson } };
  const warnings: string[] = archiveWarning ? [archiveWarning] : [];
  if (committed.code === 0) {
    // Ids that went into the marker get one note each (below); the summary
    // names only the ones reserved elsewhere (a cited table, an archive frame).
    const parts = skippedIds.filter(({ line, archived }) => line == null || archived).map(({ id, cited, archived }) =>
      cited ? `#${id} (reserved by a cited table${archived ? ` in archived ${archived.kind} frame ${archived.key}` : ""})` : archived ? `#${id} (reserved by a reference in archived ${archived.kind} frame ${archived.key})` : `#${id}`);
    if (parts.length > 0) warnings.push(`note: skipped ${parts.join(", ")}; filed #${idText}\n`);
    for (const { id, line } of cites) {
      const candidate = String(id);
      if (!v["dry-run"]) {
        warnings.push(`note: skipped #${id} (cited at L${line}); filed #${idText}\n`);
      } else {
        const sourceLine = proseReservations.get(candidate)?.line ?? line;
        const blocked = noteReservations.has(candidate) || isExpunged(ledger, candidate) ||
          findRow(ledger, candidate) || unreadableHolding(ledger, candidate) ||
          unreadableHolding(ledger, candidate, ledger.cited) || framedHolding(candidate);
        const action = blocked ? "; it also has another reservation" : bodyFile === "-"
          ? `; if this is the intended id, pipe the same body bytes into a fresh preview with --id ${id}`
          : `; if this is the intended id, re-run the preview: ${replayCommand(runArgv, new Set(["--if-unchanged"]), `--id ${id}`)}`;
        warnings.push(`note: would skip #${id} (cited at L${sourceLine}) and file #${idText}${action}\n`);
      }
    }
    if (jumpsTooFar || jumpOverflow) warnings.push(`note: --id ${idText} jumps over too many ids for the skipped marker (at most ${MAX_JUMPED_IDS}); they are not recorded\n`);
    if (jumped.length > 0) warnings.push(`note: skipped ${formatIdRanges(jumped).replaceAll("-", "–").replaceAll(",", ", ").replace(/(^|, )/g, "$1#")} (jumped over by --id ${idText}); file one later with issuemd new FILE --id N\n`);
  }
  if (result.code === 0 && registersNote) warnings.push(registersNote);
  if (reusedNumber) {
    warnings.push(`W211: id ${idText} is at or below the highest existing id ${max}; numbers are not recycled\n`);
  }
  if (title.includes("|")) {
    warnings.push("W205: the title contains a pipe; it was escaped in the table cell\n");
  }
  if (result.code === 0) {
    const aliasHint = criteriaAliasWriteHint(file, lines, idText);
    if (aliasHint) warnings.push(aliasHint);
    const duplicate = introducedDuplicateNote(committed.meta?.warnings, idText);
    if (duplicate) warnings.push(duplicate);
  }
  const withWarnings = result.code === 0 && warnings.length > 0 ? { ...result, stderr: result.stderr + warnings.join("") } : result;
  return withStampCounts(withBodyBudget(withWarnings, file, loaded, idText, budgetCandidate), stampCounts);
}

/**
 * What a body-deleting close would lose (round 35 D1): every non-blank raw
 * payload line — fences, comments and rules included — minus empty skeleton
 * label lines and, when the criteria come from the body, the canonical
 * `**验收判据**` blocks being promoted (identical repeats included).
 */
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
    if (promotes && block.label === "验收判据") for (const at of span) if (!visibility.hidden[at - 1]) skip.add(at);
  }
  const first = blocks[0]?.line ?? payload.length + 1;
  const counted = payload.map((line, index) => ({ line, at: index + 1 })).filter(({ line, at }) => line.trim() !== "" && !skip.has(at));
  const labels = [...new Set(counted.map(({ at }) => owner.get(at) ?? (at < first ? "preamble" : "unlabelled")))];
  return { lines: counted.length, bytes: Buffer.byteLength(counted.map(({ line }) => line).join("\n"), "utf8"), labels };
}

/** True when a `**验收判据**` line exists only as fenced example text (dogfood #104). */
function fencedCriteriaLabel(body: string[]): boolean {
  const fenced = fencedLines(body, true);
  return body.some((line, index) => fenced[index] && /\*\*验收判据\*\*/u.test(line));
}

/**
 * Where a new close-review frame goes: right after the last valid note of the
 * same id, so one issue's notes read oldest first (dogfood #204); otherwise at
 * the top of 附录 as before. `ledger` must be the parse of `lines`.
 */
function insertNoteFrames(lines: string[], ledger: ReturnType<typeof parseLedger>, appendixLine: number, idText: string, frames: string[]): string[] {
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
  const intro = inventory.problems.length === 0 ? appendixIntroEnd(ledger) : undefined;
  return insertBlock(lines, (intro ?? appendixLine) + 1, frames);
}

function duplicateAppendixRefusal(verb: string, appendices: { line_start: number }[], code = 2): CliResult | undefined {
  if (appendices.length <= 1) return;
  const locations = appendices.map(({ line_start }) => `L${line_start}`).join(", ");
  return err(`issuemd ${verb}: W266 multiple ## 附录 sections (${locations}); resolve the duplicate headings before writing archives\n`, code);
}

/**
 * Refuse an archive/note write when a `## 附录`-shaped line is hidden by a
 * block that does not close inside its own unit (round 41 E1). The judgement
 * is made on `planned`, the in-memory ledger the write will extend (moving a
 * body out can remove the block that hid the heading); the line number is
 * taken from `source`, the ledger as the user has it, when it shows one too.
 */
function hiddenAppendixGuard(source: ReturnType<typeof parseLedger>, planned: ReturnType<typeof parseLedger> = source): CliResult | undefined {
  const hidden = hiddenAppendixHeadings(planned);
  if (hidden.length === 0) return;
  const fromSource = hiddenAppendixHeadings(source)[0];
  const [ledger, line] = fromSource != null ? [source, fromSource] : [planned, hidden[0]!];
  if (discoverArchives(ledger).appendices.length === 0) {
    return err(`issuemd close: ${hiddenAppendixReason(ledger, line)}; move it out or remove it, then retry\n`, 3);
  }
  return err(`issuemd close: ## 附录 at L${line} is hidden inside a fence/comment/HTML block outside any issue body; move it out or remove it, then retry\n`, 3);
}

/**
 * `criteria`/`narrow` write criteria items into the body, where `\|` is fine;
 * `close --criteria-from-body` later refuses it because a table cell cannot
 * store a backslash before a pipe (dogfood #111). Say so at write time and
 * name the way out, without refusing the write.
 */
function withBackslashPipeNote<T extends { report?: string }>(id: string, items: string[], result: T): T {
  const notes = items.flatMap((item, index) => unescapeCell(escapeCell(item)) === item ? [] : [
    `warning: #${id} criteria item ${index + 1} contains '\\|' (a backslash directly before a pipe); a later ` +
      "'close --criteria-from-body' will refuse it because a table cell cannot store it. Write the pipe without the backslash, " +
      "or close with --status S --criteria TEXT (or --no-criteria, which backs the body up verbatim)\n",
  ]);
  return notes.length ? { ...result, report: (result.report ?? "") + notes.join("") } : result;
}

function criteriaPipeNote(criteria: string, raw: string): string {
  const pipe = criteria.includes("|")
    ? "W205: pipes in --criteria are escaped in the Markdown cell; input \\| denotes a literal pipe\n"
    : "";
  const rewritten = unescapeCell(raw) !== raw
    ? `--criteria was read as table-cell text; stored value is ${JSON.stringify(criteria)} (write \\\\| for a literal backslash before a pipe)\n`
    : "";
  return pipe + rewritten;
}

/** Keep a one-line receipt short: a 900-character old criterion used to push `wrote` off screen. */
function shortenNote(value: string, byteLimit = 120): string {
  if (Buffer.byteLength(value) <= byteLimit) return JSON.stringify(value);
  let bytes = 0;
  let kept = "";
  for (const char of value) {
    const width = Buffer.byteLength(char);
    if (bytes + width > byteLimit - 3) break; // leave room for the ellipsis
    bytes += width;
    kept += char;
  }
  return `${JSON.stringify(kept + "…")} (${Array.from(value).length} chars)`;
}

/**
 * One id's whole note history, for the next key and for `--supersedes`: the
 * ledger's frames plus the moved ones read back (round 40 §4, §11 S2). A
 * pointer whose frame cannot be read still holds its key (an empty stub), so
 * a key is never handed out twice.
 */
function noteHistory(loaded: Loaded, ledger: ReturnType<typeof parseLedger>, inventory: ReturnType<typeof inventoryCloseNotes>, idText: string): CloseNote[] {
  const own = inventory.notes.filter((note) => note.id === idText);
  if (!inventory.pointers.some((pointer) => pointer.id === idText)) return own;
  const read = loaded.path ? readArchiveOrProblem(loaded.path) : undefined;
  const full = inventoryCloseNotes(ledger, read?.parsed && !read.problem ? read.parsed : { frames: [] });
  const stubs: CloseNote[] = full.unreadable.filter((note) => note.id === idText)
    .map(({ id, key, line }) => ({ id, key, date: "", line, start: line, end: line, lines: [], archived: true }));
  return [...full.archived.filter((note) => note.id === idText), ...stubs, ...own];
}

/** The sequence part of a close-note key (`2` in `14.2`). */
const noteSequence = (key: string) => Number(key.split(".").at(-1)) || 0;

function closeNoteInput(v: Values): { lines: string[]; digest: string } | CliResult | undefined {
  if (v.note != null && v["note-file"] != null) return err("issuemd close: choose --note or --note-file\n", 2);
  if (v.note == null && v["note-file"] == null) return undefined;
  let text: string;
  if (v.note != null) {
    text = v.note;
    if (/[\r\n]/.test(text) || Array.from(text).some((char) => char.codePointAt(0) === 0x2028 || char.codePointAt(0) === 0x2029)) return err("issuemd close: --note must be one line\n", 2);
  } else {
    const raw = readInputBytes("note-file", v["note-file"]!, "close");
    if (!Buffer.isBuffer(raw)) return raw;
    if (raw.length > 16 * 1024 + 3) return err("issuemd close: note exceeds 16 KiB\n", 2);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return err("issuemd close: cannot read --note-file as UTF-8\n", 2);
    }
    if (/\r(?!\n)/.test(text)) return err("issuemd close: note contains a bare CR\n", 2);
    text = text.replaceAll("\r\n", "\n");
  }
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return err("issuemd close: note contains a control character\n", 2);
  text = text.trim();
  const lines = text.split("\n");
  if (!text || lines.length > 300 || Buffer.byteLength(text) > 16 * 1024) return err("issuemd close: note must be nonempty and at most 300 lines / 16 KiB\n", 2);
  return { lines, digest: createHash("sha256").update(text).digest("hex") };
}

/**
 * Round 40 §6 (dogfood #264): the key --supersedes names must be a note of
 * this id that no other note supersedes yet; the refusal names the keys
 * that can be superseded.
 */
function supersedesRefusal(idText: string, key: string, own: CloseNote[]): CliResult | undefined {
  // A moved note that cannot be read back (noteHistory's key-only stub: no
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
  options: CommitOptions;
  escapedNote: string;
  keepBody: boolean;
  /** The kept body's payload lines in 附录 (`--keep-body`). */
  keptPayload?: string[];
  status: string;
  /** W201 for this id as the commit's check saw it (set by `options.observeCheck`). */
  overLimit: () => Diagnostic | undefined;
};

/**
 * Plan closing one open row (round 40 §5): the criteria inference, body
 * backup, W264/W268/W281 refusals, note frame and criteria items record of
 * `close FILE ID`, without writing anything. The single-id close commits the
 * result; a batch plans each id on the previous id's candidate. `loaded` is
 * the document the candidate starts from (`loaded.lines`), `ledger` its parse.
 * `withPlan` computes the --if-plan token for a note (single id only).
 */
function planOpenClose(input: {
  file: string;
  v: Values;
  idText: string;
  found: NonNullable<ReturnType<typeof findRow>>;
  ledger: ReturnType<typeof parseLedger>;
  loaded: Loaded;
  baselineWarnings: Diagnostic[];
  note: { lines: string[]; digest: string } | undefined;
  cellCriteria: string | undefined;
  closeDate: string;
  supersedes: string | undefined;
  withPlan: boolean;
}): CliResult | OpenClosePlan {
  const { file, v, idText, found, ledger, loaded, baselineWarnings, note, cellCriteria, closeDate, supersedes, withPlan } = input;
  if (cellCriteria != null && v.status == null) {
    // Lead with the command that does what the caller asked for: close WITH
    // criteria, which needs an explicit status. Only then mention the
    // criteria-only verb (dogfood #188).
    return err(
      `issuemd close: #${idText} is open; to close it with supplied criteria pass --status S explicitly ` +
        `(e.g. --status 已修); a body with prose is backed up to ${archiveNameHint(file)} by default (reopen restores it), ` +
        `--keep-body keeps it inline in 附录 instead, --drop-body deletes it without a backup. ` +
        `To edit its criteria without closing, use 'issuemd criteria FILE ID --criteria TEXT'.\n`,
      2,
    );
  }
  const status = v.status ?? "已修";
  if (statusCategory(status) !== "closed") {
    return err(`issuemd close: '${status}' is not a closed status\n`, 2);
  }

  // Match the full id: `2` and `2a` are distinct issues with distinct bodies.
  const block = bodyBlocks(ledger).find(
    (candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText,
  );
  const bodyText = block ? ledger.lines.slice(block.line - 1, block.end) : [];
  const keepBody = !!v["keep-body"] && block != null;
  const h2Sections = ledger.sections.filter((section) => section.level === 2);
  const bodySection = h2Sections.find((section) => section.title === "正文");
  const preserveTrailingBlanks = keepBody && bodySection != null && h2Sections.at(-1) === bodySection &&
    block?.end === bodySection.line_end;
  if (keepBody) {
    const archiveIndex = discoverArchives(ledger);
    const appendices = archiveIndex.appendices;
    const ambiguity = duplicateAppendixRefusal("close", appendices);
    if (ambiguity) return ambiguity;
    const existing = archiveIndex.archives.find(({ id }) => id === idText)?.section;
    if (existing) {
      return err(
        `issuemd close: 附录 already has an archive for #${idText} (L${existing.line_start}); ` +
          "merge or remove it first, then close --keep-body\n",
        3,
      );
    }
    const hidden = hiddenArchiveNote(archiveIndex, idText, ledger);
    if (hidden) return err(`issuemd close: ${hidden}\n`, 3);
  }
  // Criteria are stored once and must not vanish silently (spec §7.2): the
  // body is deleted by close, so whatever it says has to land somewhere.
  // Several canonical blocks are numbered like the read view's `.criteria`, so
  // a --keep-body cell does not read `1. A；2. B；1. C` (round 41 A11).
  const bodyCriteria = criteriaOccurrences(bodyText, block ? block.line - 1 : 0);
  const fromBody = criteriaViewText(bodyCriteria);
  const labelHint = block ? missingCriteriaHint(bodyText, block.line - 1, undefined, undefined, { file, id: idText }) : undefined;
  const hintText = labelHint ? `${labelHint.message}; ` : "";
  const multipleCanonical = block && bodyCriteria.filter((occurrence) => occurrence.kind === "canonical" && occurrence.text.trim() !== "").length > 1;
  const criteriaRisks = baselineWarnings.filter((warning) => warning.id === idText &&
    (warning.code === "W268" || warning.code === "W264" || warning.code === "W281" || warning.code === "W290" ||
      (multipleCanonical && warning.code === "W206" && warning.message.startsWith("Duplicate body label: 验收判据;"))));
  // Round 41 H1/I1: the body's last **关闭时判据** (reopen's record of the
  // criteria it was closed with) differs from 验收判据, so a close that takes
  // its criteria from the body would silently put the old ones back (#237).
  // Its own refusal, whatever --keep-body says; --criteria TEXT and
  // --no-criteria are explicit and pass.
  const closingMismatch = block && cellCriteria == null && !v["no-criteria"]
    ? closingCriteriaMismatch(bodyText, block.line - 1)
    : undefined;
  if (closingMismatch) {
    return err(`issuemd close: #${idText}: L${closingMismatch.line}: ${closingCriteriaAdvice(shellQuote(file), idText)}; nothing written\n`, 2);
  }
  const bare = block ? bareLabelHint(bodyText, block.line - 1) : undefined;
  const bareText = bare ? `L${bare.line}: make '${bare.label}' bold (**验收判据**) so close can promote it; ` : "";
  // A numbered criteria item under another label (W281, #241) is missing from
  // the promoted criteria whether or not the body is kept, so --keep-body
  // does not get past it; refused at the same place as W268.
  const continuation = criteriaRisks.some(({ code }) => code === "W281" || code === "W290");
  if (block && criteriaRisks.length > 0 && (!keepBody || continuation) && cellCriteria == null && !v["no-criteria"]) {
    // With a W281 in the list the sentence below says --keep-body does not
    // help; the embedded W268 and W264 must not recommend it too (round 41
    // A12, final review Minor 3).
    const details = [...new Set(criteriaRisks.map(({ code, message }) =>
      `${code} ${continuation ? message.replace(/, or use --keep-body$/, "").replace(/, close with --keep-body,/, ",") : message}`))].join("; ");
    const extracted = criteriaRisks.some(({ code }) => code === "W290")
      ? `the closed cell would use only ${criteriaItemsFromOccurrences(bodyCriteria)?.length ?? 0} extracted item(s); ` : "";
    return err(
      `issuemd close: #${idText} has ambiguous criteria boundaries (${details}); ${extracted}` +
        (continuation
          ? "fix the body first, or close with reviewed --status S --criteria TEXT or --no-criteria (--keep-body does not help: the cell would still miss the item)\n"
          : "review and merge with --status S --criteria TEXT, use --no-criteria intentionally, or preserve the body with --keep-body " +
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
      if (v["if-plan"]) return retry("issuemd close: --if-plan no longer matches the candidate\n", "plan-changed");
      return err(
        `issuemd close: #${idText} has no non-empty **验收判据** in its body; ` +
          (bareText || hintText || (fencedCriteriaLabel(bodyText) ? "a label line inside a code fence is an example and does not count; " : "")) +
          "pass --status S --criteria TEXT or --no-criteria (the default close then backs the body up to the archive file)\n",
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
        "pass --status S --criteria TEXT, or --no-criteria to close it without criteria on purpose\n",
      2,
    );
  } else {
    if (v["if-plan"]) return retry("issuemd close: --if-plan no longer matches the candidate\n", "plan-changed");
    return err(
      `issuemd close: #${idText} has no criteria to record (no --criteria and no non-empty **验收判据** in the body). ` +
        (bareText || (labelHint ? `${labelHint.message}. ` : "")) +
        "Pass --status S --criteria TEXT to record a conclusion, or --no-criteria to leave the cell empty " +
        `(the body is backed up to ${archiveNameHint(file)}, and reopen restores it; add --drop-body to delete it without a backup (the file shrinks), ` +
        "or --keep-body to keep it inline in 附录 (the file grows; prune later when reopen is no longer needed))\n",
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
        "pass --status S --criteria with the text as it should read in the table, or close with --no-criteria: the body, criteria included, " +
        `is then backed up verbatim to ${archiveNameHint(file)} (add --keep-body to keep it inline in 附录 instead)\n`,
      2,
    );
  }

  // Round 36 (spec §6, revising round 35 D1): a body that holds prose is
  // backed up to the archive file before it is deleted, unless --keep-body or
  // --drop-body says otherwise. When the archive file cannot take it, the
  // close is refused with both exits — never a silent fallback to deleting.
  let backup: OpenClosePlan["backup"];
  if (block && !keepBody && !v["drop-body"]) {
    const promotes = fromBody != null && criteria === fromBody;
    const prose = proseOf(bodyText.slice(1), promotes);
    if (prose.lines > 0) {
      const what = promotes ? "besides the criteria it promotes"
        : v["no-criteria"] ? "(the whole body: the criteria cell is left empty)" : "(the whole body: the criteria come from the command line, not the body)";
      const refusal = (reason: string, code: number): ArchiveRefusalText => code === 4 ? {
        // A race is not a reason to delete without a backup: offering
        // --drop-body here would turn a transient conflict into data loss.
        stderr: `issuemd close: #${idText}: the archive file changed while closing; nothing was deleted — retry the same command (${reason})\n`,
        meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [] },
      } : {
        stderr: `issuemd close: #${idText} body has ${prose.lines} line(s), ${prose.bytes} bytes ${what} (labels: ${prose.labels.slice(0, 6).join(", ")}${prose.labels.length > 6 ? `, … ${prose.labels.length - 6} more` : ""}); it cannot be backed up: ${reason}.\n` +
          "Choose: --keep-body (archive the body in 附录; reopen restores it) or --drop-body (delete it; git history keeps it)\n",
        meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [], prose },
      };
      if (!archiveWritesSupported()) return { code: 2, stdout: "", ...refusal("archive file writes are not supported on this platform", 2) };
      backup = { payload: bodyText.slice(1), refusal, prose, what };
    }
  }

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
      archive = serializeKeptBodyV3(idText, found.row.summary, kept);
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
      return err(`issuemd close: duplicate ## 附录 headings (W266); resolve them before archiving\n`, 3);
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
    // check and reopen would never see it (the body is gone for good).
    if (endsInFence(lines.slice(0, insertAt - 1))) {
      return err(
        `issuemd close: 附录 ends inside an unclosed code fence; close the fence first, ` +
          "or the kept body would be swallowed by it\n",
        3,
      );
    }
    if (target) {
      lines = insertLines(lines, insertAt, ["", ...archive]);
      archiveLine = insertAt + 1;
    } else {
      lines = insertLines(lines, insertAt, ["", "## 附录", APPENDIX_AUTO, "", ...archive]);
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
  if (!closedAt) return err("issuemd close: the 已关闭 table is missing\n", 3);
  lines = insertLines(lines, closedAt.end + 1, [
    formatRow([idText, status, found.row.priority, found.row.summary, criteria]),
  ]);

  let noteKey: string | undefined;
  let noteFrame: string[] | undefined;
  let noteCandidate: { content: string; parsed: ReturnType<typeof parseLedger>; lines: string[] } | undefined;
  let itemsFrame: string[] | undefined;
  let plan: string | undefined;
  // Items the body carried before this close; >1 means the cell alone cannot
  // prove the boundaries (see the record below).
  // `--keep-body` writes the record too: W274 reads only the cell and its
  // record, so a kept body alone left a fresh close flagged (round 38).
  const criteriaItems = block && fromBody != null && criteria === fromBody
    ? criteriaItemsFromOccurrences(criteriaOccurrences(bodyText, block.line - 1))
    : undefined;
  // Body criteria promoted as a `；`-joined cell lose their item boundaries in
  // a way no reader can prove (dogfood #169). Record the exact items beside
  // the row, keyed by a fingerprint of the cell, so reopen/read can restore
  // them and a later criteria correction invalidates the record. A single
  // item is recorded too: `1. 甲；2. 乙` reads as two items to the fallback,
  // and the body is gone by then (independent review of #169).
  if (criteriaItems && criteriaItems.length > 0) {
    const records = inventoryCriteriaItemsRecords(ledger);
    if (records.problems.some((problem) => !problem.id || problem.id === idText)) {
      return err("issuemd close: criteria items history is ambiguous for this ID; repair it first\n", 3);
    }
    const existing = records.records.find((record) => record.id === idText);
    if (existing) {
      return err(`issuemd close: 附录 already has a criteria items record for #${idText} (L${existing.start}); remove it before closing again\n`, 3);
    }
    // The record format has hard limits; exceeding them must be a named
    // refusal, not an exception that kills the CLI (second independent review
    // of #169).
    const problem = criteriaItemsRecordProblem(criteriaItems);
    if (problem) return err(`issuemd close: #${idText} cannot record its ${criteriaItems.length} criteria items: ${problem}; nothing written\n`, 3);
    itemsFrame = serializeCriteriaItemsRecord(idText, closeDate, criteria, criteriaItems);
  }
  if (note || itemsFrame) {
    const sourceNotes = inventoryCloseNotes(ledger);
    if (sourceNotes.problems.some((problem) => !problem.id || problem.id === idText)) return err("issuemd close: W273 close note history is ambiguous for this ID; repair it first\n", 3);
    const ownNotes = noteHistory(loaded, ledger, sourceNotes, idText);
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
    noteFrame = note ? serializeCloseNote(idText, date, sequence, note.lines, supersedes) : undefined;
    const beforeNote = structuralView(lines, loaded.doc.finalNewline);
    const index = discoverArchives(beforeNote);
    const appendixProblem = hiddenAppendixGuard(ledger, beforeNote) ??
      duplicateAppendixRefusal("close", index.appendices.length > 1 ? discoverArchives(ledger).appendices : [], 3) ??
      duplicateAppendixRefusal("close", index.appendices, 3);
    if (appendixProblem) return appendixProblem;
    const appendix = index.appendices[0];
    if (appendix && endsInFence(lines.slice(0, appendix.line_end), true)) return err("issuemd close: 附录 ends inside an unclosed fence\n", 3);
    const frames = [...(itemsFrame ?? []), ...(noteFrame ?? [])];
    if (appendix) {
      lines = insertNoteFrames(lines, beforeNote, appendix.line_start, idText, frames);
    } else {
      if (endsInFence(lines, true)) return err("issuemd close: ledger ends inside an unclosed fence\n", 3);
      lines = [...lines, "", "## 附录", "", ...frames, "", APPENDIX_AUTO];
    }
    const finalLines = terminate(lines, loaded.doc, loaded.lines, preserveTrailingBlanks);
    const candidateText = joinDocument(finalLines, loaded.doc);
    const candidate = parseLedger(candidateText);
    noteCandidate = { content: candidateText, parsed: candidate, lines: finalLines };
    if (archivePayloadSnapshot(ledger, keepBody ? idText : undefined) !== archivePayloadSnapshot(candidate, keepBody ? idText : undefined) ||
        archiveFramingSnapshot(ledger, keepBody ? idText : undefined) !== archiveFramingSnapshot(candidate, keepBody ? idText : undefined)) {
      return err("issuemd close: existing archive payload or framing would change\n", 3);
    }
    if (note && withPlan) {
      plan = planTokenFor({ snapshot: loaded.snapshot, ledger: ledgerIdentity(file), id: idText, status, criteria, keepBody, options: { status: v.status ?? null, criteria: cellCriteria ?? null, criteriaFile: v["criteria-file"] ?? null, keepBody: !!v["keep-body"], dropBody: !!v["drop-body"], criteriaFromBody: !!v["criteria-from-body"], noCriteria: !!v["no-criteria"], noteSource: v.note != null ? "note" : "note-file" }, digest: note.digest, date, key: noteKey, ...(supersedes != null ? { supersedes } : {}), candidate: candidateText }, date, givenPlan(v));
      if (v["if-plan"] != null && v["if-plan"] !== plan) return retry(`issuemd close: --if-plan no longer matches the candidate ${planBound(file)}\n`, "plan-changed");
    }
  }

  // The pointer block opens 附录, so it goes in after any note or criteria
  // frame inserted at the top. Every close path drops a stale pointer for
  // this id first (spec §17 N1): one left behind by an older client would
  // make a later reopen restore an old frame after --drop-body.
  let frame: FrameInput | undefined;
  try {
    if (backup) {
      frame = { kind: "body", key: idText, date: closeDate, payload: backup.payload };
      lines = setArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, payloadSha(backup.payload).slice(0, 16));
    } else {
      lines = removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText);
    }
  } catch (error) {
    return err(`issuemd close: cannot update the archive pointer in 附录: ${(error as Error).message}\n`, 3);
  }

  if (archive && archivedPayloadLines) {
    const candidate = parseLedger(joinDocument(lines, loaded.doc));
    const invalid = validateSerializedArchive(candidate, idText, archivedPayloadLines);
    if (invalid) return err(`issuemd close: refusing to write v3 archive for #${idText}: ${invalid}\n`, 3);
  }

  const overrideNote = cellCriteria != null && fromBody != null && criteria !== fromBody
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
    ? `kept ${removedLines} body line(s), ${removedBytes} bytes in 附录${archiveLine ? ` at L${archiveLine}` : ""}\n`
    : backup
    ? v["dry-run"]
      ? `#${idText} body would be backed up to ${archiveName} (${removedLines} lines, ${removedBytes} bytes, sha256 ${payloadSha(removedPayload).slice(0, 8)}); reopen would restore it\n`
      : `#${idText} body backed up to ${archiveName} (${removedLines} lines, ${removedBytes} bytes, sha256 ${payloadSha(removedPayload).slice(0, 8)}); reopen restores it\n`
    : `removed ${removedLines} body line(s), ${removedBytes} bytes from #${idText} (${v["no-criteria"] ? "closed with an empty criteria cell" : "criteria promoted into the table"})` +
      (v["drop-body"] ? "\n" : "; use --keep-body to keep the body in 附录\n");
  // Prose references (#N) in the body kept those ids reserved for `new`;
  // with the body moved out they are free again. Closing deletes the body
  // anyway, so this is a note, not a refusal (spec §6).
  const candidateParse = backup ? (() => {
    // The gate terminates the candidate the same way. When the pointer
    // rewrite changed nothing, the note path's parse is the gate's parse;
    // otherwise parse the terminated candidate once and hand it to the gate.
    const finalLines = terminate(lines, loaded.doc, loaded.lines, preserveTrailingBlanks);
    const content = joinDocument(finalLines, loaded.doc);
    if (noteCandidate && noteCandidate.content === content) return { content, parsed: noteCandidate.parsed };
    return { content, parsed: parseLedger(content) };
  })() : undefined;
  const freed = candidateParse ? freedIdsNote(ledger, candidateParse.parsed, archiveForReservations(file).archive) : "";
  const freedNote = freed ? `note: no longer reserved after the body moved out: ${freed}\n` : "";
  let overLimit: Diagnostic | undefined;
  const options: CommitOptions = {
    report: (overrideNote ?? "") + bodyNotice + (noteKey ? `note: ${noteKey}\nnote-sha256: ${note!.digest}\n${v["dry-run"] && plan ? `plan: ${plan}\n` : ""}` : ""),
    // A criteria items record (or no note) uses the generic close-note
    // preservation check; only an actual note needs the appended-frame proof.
    ...(noteKey && noteFrame ? { appendedNote: { key: noteKey, lines: noteFrame } } : {}),
    ...(itemsFrame ? { appendedItems: { id: idText, lines: itemsFrame } } : {}),
    candidateParse,
    observeCheck(report) { overLimit = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
    allowLost: (diagnostic) => diagnostic.code === "E102" && diagnostic.id === idText,
    preserveTrailingBlanks,
    receipt: `#${idText} closed as ${status}`,
    ...(plan ? { apply: { kind: "if-plan", token: plan } as const } : {}),
    // A backed-up or kept body carries its pointers along (the gate finds
    // them in the frame or the kept payload); --drop-body is the user's
    // explicit delete, so it passes with the orphaned frames named.
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  // The single-id write appends the freed-ids note after the report; the
  // batch keeps it per id, in the same place.
  if (backup && frame) options.report = (options.report ?? "") + freedNote;
  return { lines, frame, backup, options, escapedNote, keepBody, keptPayload: archivedPayloadLines, status, overLimit: () => overLimit };
}

/**
 * `close FILE ID ID…` (round 40 §5, §12 R2–R7; dogfood #261): plan each id
 * in command-line order on the previous id's candidate, with the same
 * planning and the same write gate as `close FILE ID`, then write the ledger
 * once and every body backup frame in one archive append. A refused id is
 * listed and skipped so the rest are still judged; any refusal writes
 * nothing. The apply needs the preview's `--if-unchanged S[-I]`.
 */
function closeBatch(rest: string[], v: Values): CliResult {
  const file = rest[0]!;
  const ids = rest.slice(1);
  const several = ids.join(" ");
  if (v.criteria != null || v["criteria-file"] != null) {
    const flag = v.criteria != null ? "--criteria" : "--criteria-file";
    return err(`issuemd close: ${flag} records one conclusion for one id; close ${several} with --criteria-from-body or --no-criteria, or one at a time with ${flag}\n`, 2);
  }
  if (v["if-plan"] != null) {
    return err("issuemd close: --if-plan does not apply to several ids; preview with --dry-run and apply with the --if-unchanged it prints\n", 2);
  }
  const repeated = ids.find((id, at) => ids.indexOf(id) !== at);
  if (repeated != null) return err(`issuemd close: #${repeated} is repeated in ${several}\n`, 2);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const criteriaFlags = [!!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  const status = v.status ?? "已修";
  if (statusCategory(status) !== "closed") return err(`issuemd close: '${status}' is not a closed status\n`, 2);
  const ungated = !v["dry-run"] && v["if-unchanged"] == null;
  const inputRefusal = checkPreviewInputs(file, "close", v, "note-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(v);
  if (note && "code" in note) return note;
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  // §3/§12 R11: --note on open issues closes them, so the status is named;
  // the refusal names the first open id and replays the whole batch. It comes
  // before the gate check (fix wave) so one retry fixes both: with no gate the
  // replay also adds --dry-run.
  if (note && v.status == null) {
    const first = ids.find((id) => findRow(ledger, id)?.table === "open");
    if (first != null) {
      return err(
        `issuemd close: #${first} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
          `  to close it:            ${replayCommand(runArgv, new Set(["--if-plan"]), ungated ? "--status 已修 --dry-run" : "--status 已修")}\n` +
          `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${localDate()}）**：…`)} | ` +
          `issuemd body ${shellWord(file)} ${shellWord(first)} --append --body-file -\n`,
        2,
      );
    }
  }
  // A batch is never applied blind: the preview shows every id's diff.
  if (ungated) {
    return err(`issuemd close: closing several ids needs a reviewed preview; run it with --dry-run, then apply with the --if-unchanged it prints\n`, 2);
  }
  // §12 N1: an --if-unchanged apply dates its frames with today.
  const closeDate = localDate();

  type Step = { idText: string; plan: Pick<OpenClosePlan, "backup" | "frame" | "keptPayload" | "keepBody"> & {
    options: Pick<CommitOptions, "appendedNote" | "appendedItems" | "report">;
  } };
  const steps: Step[] = [];
  const refused: { idText: string; result: CliResult }[] = [];
  // Each step starts from the previous step's gated candidate, as the next
  // single-id close would start from the file the previous one wrote.
  let current: Loaded = loaded;
  let currentLedger = ledger;
  let currentErrors = errors;
  for (const idText of ids) {
    const refuse = (result: CliResult) => { refused.push({ idText, result }); };
    const found = findRow(currentLedger, idText);
    if (!found) { refuse(missingIssue("close", idText)); continue; }
    const shape = perIdRefusal("close", idText, found);
    if (shape) { refuse(shape); continue; }
    if (found.table === "closed") {
      refuse(err(`issuemd close: #${idText} is already closed; several ids close open issues only (a note on a closed issue: 'issuemd close FILE ${idText} --note …')\n`, 2));
      continue;
    }
    const plan = planOpenClose({
      file, v, idText, found, ledger: currentLedger, loaded: current, baselineWarnings,
      note: note ?? undefined, cellCriteria: undefined, closeDate, supersedes: undefined, withPlan: false,
    });
    if ("code" in plan) { refuse(plan); continue; }
    // §12 R5: this id's frames are proved on its own step by the same gate a
    // single-id close passes (padding, history, markers, new errors).
    const gated = gateCandidate(file, current, currentErrors, plan.lines, {
      ...plan.options,
      archivedMarkers: { ...plan.options.archivedMarkers, intoFrames: [...(plan.options.archivedMarkers?.intoFrames ?? []), ...(plan.frame ? [plan.frame.payload] : [])] },
    });
    if ("code" in gated) { refuse(gated); continue; }
    // Keep the accumulated effects, not every intermediate ledger and parse.
    const { backup, frame, keptPayload, keepBody, options: { appendedNote, appendedItems, report } } = plan;
    steps.push({ idText, plan: { backup, frame, keptPayload, keepBody, options: { appendedNote, appendedItems, report } } });
    const text = gated.newLines.join("\n") + (loaded.doc.finalNewline && gated.newLines.length > 0 ? "\n" : "");
    current = { ...loaded, lines: gated.newLines, doc: { ...loaded.doc, text } };
    currentLedger = gated.parsed;
    rememberWriteSource(current.doc, currentLedger);
    currentErrors = gated.errors;
  }
  const meta = { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, warnings: [] as Diagnostic[], ids };
  if (refused.length > 0) {
    // §12 R6, as `status`/`priority` batches list theirs: every refused id
    // with its own message, then one summary line; nothing is written.
    const listed = refused.map(({ idText, result }) => `#${idText}: ${result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`}`).join("");
    return {
      code: Math.max(...refused.map(({ result }) => result.code)), stdout: "",
      stderr: listed + `issuemd close: nothing written (${refused.length} of ${ids.length} refused)\n`,
      meta,
    };
  }

  const frames = steps.flatMap(({ plan }) => plan.frame ? [plan.frame] : []);
  const planned = new Set(ids);
  const kept = steps.filter(({ plan }) => plan.keepBody);
  const notes = steps.flatMap(({ plan }) => toArray(plan.options.appendedNote));
  const items = steps.flatMap(({ plan }) => toArray(plan.options.appendedItems));
  let overLimit: Diagnostic[] = [];
  const keys = notes.map(({ key }) => ({ id: key.slice(0, key.lastIndexOf(".")), key }));
  const options: CommitOptions = {
    report: steps.map(({ plan }) => plan.options.report ?? "").join(""),
    appendedNote: notes,
    appendedItems: items,
    observeCheck(report) { overLimit = report.warnings.filter(({ code, id }) => code === "W201" && id != null && kept.some((step) => step.idText === id)); },
    // §12 R4: the E102 of every id in the batch may go; kept archives are
    // checked again on the final candidate.
    allowLost: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && planned.has(diagnostic.id),
    validateCandidate(candidate) {
      for (const { idText, plan } of kept) {
        const invalid = plan.keptPayload && validateSerializedArchive(candidate, idText, plan.keptPayload);
        if (invalid) return err(`issuemd close: refusing to write v3 archive for #${idText}: ${invalid}\n`, 3);
      }
      return undefined;
    },
    // Every step already applied its own trailing-blank rule (R4), so the
    // final candidate is taken as is.
    preserveTrailingBlanks: true,
    receipt: `${ids.map((id) => `#${id}`).join(", ")} closed as ${status}`,
    extra: { closed: ids, ...(keys.length > 0 ? { notes: keys } : {}) },
    ...(v["drop-body"] ? { archivedMarkers: { allowDrop: true, warn: "--drop-body" } } : {}),
  };
  const keptNotes = (): string => kept.map(({ idText }) =>
    `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n`).join("") +
    overLimit.map(({ id, message }) => `W201: #${id} ${message}\n`).join("");
  const withIds = (result: CliResult): CliResult => ({ ...result, meta: { ...(result.meta ?? meta), ids } });
  // §12 R7: no backup frame, no archive file: a plain commit.
  if (frames.length === 0) {
    const result = commit(file, loaded, errors, current.lines, !!v["dry-run"], options);
    return withIds(result.code === 0 && kept.length > 0 ? { ...result, stderr: result.stderr + keptNotes() } : result);
  }
  const backedUp = steps.filter(({ plan }) => plan.backup);
  const named = ids.map((id) => `#${id}`).join(", ");
  // §12 R3: one refusal for the batch. A race never suggests --drop-body.
  const archiveRefusal = (reason: string, code: number): ArchiveRefusalText => code === 4 ? {
    meta,
    stderr: `issuemd close: the archive file changed while closing ${named}; nothing was deleted — retry the same command (${reason})\n`,
  } : {
    meta: { ...meta, prose: backedUp.map(({ idText, plan }) => ({ id: idText, ...plan.backup!.prose })) },
    stderr: `issuemd close: the bodies of ${backedUp.map(({ idText }) => `#${idText}`).join(", ")} cannot be backed up: ${reason}.\n` +
      backedUp.map(({ idText, plan }) => `  #${idText}: ${plan.backup!.prose.lines} line(s), ${plan.backup!.prose.bytes} bytes ${plan.backup!.what}\n`).join("") +
      "Choose: --keep-body (archive the bodies in 附录; reopen restores them) or --drop-body (delete them; git history keeps them)\n",
  };
  const published = commitWithArchive(file, loaded, errors, current.lines, !!v["dry-run"], frames, { ...options, archiveRefusal, archiveSummary: !v["archive-patch"] });
  const { result, archive: written, preview } = published;
  const shape = (name: string, created: boolean, list: PublishedFrame[]) => ({
    file: name, created, frames: list.map(({ key, sha256, lines, bytes, appended }) => ({ key, sha256, lines, bytes, appended })),
  });
  if (result.code !== 0 || !result.meta) return withIds(result);
  if (preview) {
    return withIds({ ...result, meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(preview.name, preview.created, preview.frames) } } });
  }
  if (!written) return withIds(result);
  return withIds({
    ...result,
    stderr: result.stderr + createdNote(written) + keptNotes(),
    meta: { ...result.meta, extra: { ...result.meta.extra, ...options.extra, archive: shape(written.name, written.created, written.frames) } },
  });
}

function cmdClose(rest: string[], v: Values): CliResult {
  const result = closeCommand(rest, v);
  // Several ids (round 40 §12 R6): the envelope names them all in `ids`, on
  // every refusal too, never the first one as `id`.
  if (rest.length <= 2) return result;
  const { id: _single, ...meta } = result.meta ?? { dryRun: !!v["dry-run"], snapshot: "", warnings: [] };
  return { ...result, meta: { ...meta, ids: rest.slice(1) } };
}

function closeCommand(rest: string[], v: Values): CliResult {
  // Round 40 §5 (#249): the flag only qualifies a closed id's --criteria rewrite.
  if (v["replace-archived-criteria"] && v.criteria == null && v["criteria-file"] == null) {
    return err("issuemd close: --replace-archived-criteria qualifies --criteria or --criteria-file on a closed id; pass one of them\n", 2);
  }
  if (v["notes-to-archive"]) return closeNotesToArchive(rest, v);
  if (v["keep-latest"] != null) return err("issuemd close: --keep-latest applies to --notes-to-archive\n", 2);
  if ((v.supersedes?.length ?? 0) > 1) return err("issuemd close: --supersedes takes one key\n", 2);
  const supersedes = v.supersedes?.[0];
  if (supersedes != null) {
    if (v["criteria-to-archive"] || v["criteria-manifest"] != null) {
      return err("issuemd close: --supersedes marks a close note; it does not apply to --criteria-to-archive or --criteria-manifest\n", 2);
    }
    if (v.note == null && v["note-file"] == null) {
      return err("issuemd close: --supersedes needs --note or --note-file: the new note is the correction\n", 2);
    }
    if (rest.length > 2) return err("issuemd close: --supersedes applies to one id; close the others separately\n", 2);
    if (!/^[1-9]\d*[a-z]?\.[1-9]\d*$/.test(supersedes)) {
      return err(`issuemd close: --supersedes takes a close note key (ID.N, for example ${rest[1] ?? "14"}.1); 'show FILE ID' lists them\n`, 2);
    }
  }
  // Several ids (round 40 §5): every flag that names one id's content is refused.
  if (rest.length > 2) {
    for (const flag of ["criteria-to-archive", "criteria-manifest"] as const) {
      if (v[flag] === true || typeof v[flag] === "string") {
        return err(`issuemd close: --${flag} does not apply to several ids; run it for one id at a time\n`, 2);
      }
    }
  }
  if (v["criteria-to-archive"] || v["criteria-manifest"] != null) return closeCriteriaArchive(rest, v);
  if (v.summary != null) return err("issuemd close: --summary applies to --criteria-to-archive\n", 2);
  if (rest.length > 2) return closeBatch(rest, v);
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  }
  if (v["if-plan"] != null && (v.note == null && v["note-file"] == null || !parsePlanToken(v["if-plan"]))) {
    return err("issuemd close: --if-plan requires a note and a valid token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  if (v["if-plan"] != null && v["dry-run"]) return err("issuemd close: --if-plan cannot be combined with --dry-run\n", 2);
  // One date for every frame this run writes (note, criteria items record,
  // archive frame): the v2 token's preview date when applying one.
  const closeDate = planDate(v);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const inputRefusal = checkPreviewInputs(file, "close", v, "note-file", "criteria-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(v);
  if (note && "code" in note) return note;
  if (v.criteria != null && v["criteria-file"] != null) {
    return err("issuemd close: choose --criteria or --criteria-file\n", 2);
  }
  // `--criteria "$CRIT"` with CRIT unset is the usual way to pass nothing;
  // that is --no-criteria by accident, so say so instead of writing it.
  if (v.criteria != null && v.criteria.trim() === "") {
    return err("issuemd close: --criteria is empty; pass the criteria text, or --no-criteria to close without any\n", 2);
  }
  // A table cell cannot hold a newline. Folding it to spaces silently joined
  // items (`1. 甲 2. 乙 3. 丙`, dogfood #174); refuse and name the ways out.
  if (v.criteria != null && /[\r\n\u2028\u2029]/.test(v.criteria)) {
    return err(
      "issuemd close: --criteria must be one line for a table cell (a cell cannot hold a newline). " +
        "Use --criteria-from-body (default, keeps the items), --keep-body, a one-line --criteria-file, " +
        "or join the items with '；' on one line\n",
      2,
    );
  }
  // The cell write path takes exactly one line; `--criteria-file` is accepted
  // for a symmetric CLI, but a multi-line file is refused for the same reason
  // once the ledger is open, so the refusal can look at the body (round 40 §9).
  let cellCriteria: string | undefined = v.criteria ?? undefined;
  let criteriaFile: { lines: string[] } | undefined;
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(v["criteria-file"], "close");
    if ("code" in read) return read;
    criteriaFile = read;
    if (read.lines.length === 1) cellCriteria = read.lines[0]!;
  }
  const criteriaFlags = [cellCriteria != null || criteriaFile != null, !!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) {
    return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings: baselineWarnings } = opened;
  if (criteriaFile && criteriaFile.lines.length !== 1) {
    const owned = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
    const hasBodyCriteria = !!owned &&
      criteriaTextFromOccurrences(criteriaOccurrences(ledger.lines.slice(owned.line - 1, owned.end))) != null;
    return err(
      `issuemd close: --criteria-file has ${criteriaFile.lines.length} lines and a table cell holds one. ` +
        (hasBodyCriteria
          ? "Use --criteria-from-body (the body's **验收判据** has the items), or join them with '；' into one --criteria line. "
          : "Join them with '；' into one --criteria line, or close with --keep-body to keep the body. ") +
        "A multi-line criteria file works with 'issuemd criteria' and 'issuemd narrow', which edit the body.\n",
      2,
    );
  }

  // A usage refusal, not a stale plan: kept at exit 2 under --if-plan too.
  let openNoteRefusal: CliResult | undefined;
  const execute = (): CliResult => {
  const found = findRow(ledger, idText);
  if (!found) return v["if-plan"] ? retry("issuemd close: --if-plan no longer matches the ledger\n", "plan-changed") : missingIssue("close", idText);
  // Same row, same diagnosis for every per-id verb: check the row shape
  // before "already closed", or a multi-id closed row reads as a state error.
  const refused = perIdRefusal("close", idText, found);
  if (refused) return refused;
  // A review note on an already closed issue: the record is an appendix frame
  // independent of the row and criteria, so no reopen (and its body-restoring
  // delete-on-reclose hazard, dogfood #183) is needed. Only --note/--note-file
  // apply; every other write flag would mean "change the row" and is refused.
  const appendClosedNote = (): CliResult => {
    if (v["criteria"] != null || v["criteria-file"] != null || v["criteria-from-body"] || v["no-criteria"] || v["keep-body"]) {
      return err(`issuemd close: #${idText} is already closed; only --note may be added to it (do not combine it with criteria flags)\n`, 2);
    }
    if (v.status != null && v.status !== found.row.status) {
      return err(`issuemd close: #${idText} is already closed as '${found.row.status}'; --status '${v.status}' would change the closed state, which close cannot do\n`, 2);
    }
    // The note must have exactly one owner row: two closed rows that both
    // spell `1` would record history `show` cannot attribute (review finding 4).
    const owners = ledger.rows.closed.filter((row) => row.ids.some((span) => spanText(span) === idText));
    if (owners.length > 1) {
      return err(`issuemd close: #${idText} is owned by ${owners.length} closed rows (L${owners.map((row) => row.line).join(", L")}); merge or split them before adding a note\n`, 3);
    }
    const inventory = inventoryCloseNotes(ledger);
    if (inventory.problems.some((problem) => !problem.id || problem.id === idText)) {
      return err(`issuemd close: W273 close note history is ambiguous for #${idText}; repair it first\n`, 3);
    }
    const own = noteHistory(loaded, ledger, inventory, idText);
    // Replaying the note this id's latest frame already holds records
    // nothing (#234; §12 item 4: only here, where the row cannot change, and
    // only against the latest frame, so A, B, A still writes the second A).
    // An --if-plan apply is judged by its plan alone: a token replayed after
    // it landed stays exit 4 (dogfood #221), and a duplicate's preview has no
    // plan to replay.
    const latest = own.reduce<CloseNote | undefined>((best, entry) =>
      !best || noteSequence(entry.key) > noteSequence(best.key) ? entry : best, undefined);
    // With --supersedes the call is a marking and always writes, except a
    // replay: the latest frame already supersedes the same key with the same
    // text (§12 R8: checked before "already superseded").
    if (v["if-plan"] == null && latest && latest.lines.join("\n") === note!.lines.join("\n") &&
        (supersedes == null || latest.supersedes === supersedes)) {
      const already = `note: already recorded as ${latest.key}\n`;
      return { code: 0, stdout: "(no changes)\n", stderr: already,
        meta: { dryRun: !!v["dry-run"], snapshot: loaded.snapshot, ...(v["dry-run"] ? {} : { snapshotBefore: loaded.snapshot }), report: already, extra: { duplicate: true, noteKey: latest.key }, warnings: [] } };
    }
    if (supersedes != null) {
      const refused = supersedesRefusal(idText, supersedes, own);
      if (refused) return refused;
    }
    // A key recorded as lost (round 41 E3) stays taken.
    const used = new Set([...own.map((entry) => entry.key), ...inventory.lost.filter((record) => record.id === idText).map((record) => record.key)]);
    // max + 1, not the first gap: file order must equal key order (D3).
    let sequence = 1 + Math.max(0, ...[...used].map(noteSequence));
    while (used.has(`${idText}.${sequence}`)) sequence++;
    const date = closeDate;
    const key = `${idText}.${sequence}`;
    const frame = serializeCloseNote(idText, date, sequence, note!.lines, supersedes);
    const before = parseLedger(joinDocument(loaded.lines, loaded.doc));
    const index = discoverArchives(before);
    // An earlier note, a kept body or an issue body may quote a literal
    // `## 附录` inside its own closed fence; that is payload, not a second
    // heading (review finding 4, round 41 E1).
    const appendixProblem = hiddenAppendixGuard(before) ?? duplicateAppendixRefusal("close", index.appendices, 3);
    if (appendixProblem) return appendixProblem;
    const appendix = index.appendices[0];
    if (appendix && endsInFence(loaded.lines.slice(0, appendix.line_end), true)) return err("issuemd close: 附录 ends inside an unclosed fence\n", 3);
    let lines = loaded.lines;
    if (appendix) {
      lines = insertNoteFrames(lines, before, appendix.line_start, idText, frame);
    } else {
      if (endsInFence(lines, true)) return err("issuemd close: ledger ends inside an unclosed fence\n", 3);
      lines = [...lines, "", "## 附录", "", ...frame, "", APPENDIX_AUTO];
    }
    // A closed-row note has its own plan (dogfood #221), bound to this
    // snapshot and candidate. A token from the earlier open-row close was
    // computed on another snapshot, so a retry of it still exits 4 and never
    // turns into a second note; neither does reapplying this token after it
    // landed, because the snapshot moved.
    const candidateText = joinDocument(lines, loaded.doc);
    const plan = planTokenFor({ snapshot: loaded.snapshot, ledger: ledgerIdentity(file), id: idText, mode: "closed-note", digest: note!.digest, date, key, ...(supersedes != null ? { supersedes } : {}),
      noteSource: v.note != null ? "note" : "note-file", candidate: createHash("sha256").update(candidateText, "utf8").digest("hex") }, date, givenPlan(v));
    if (v["if-plan"] != null && v["if-plan"] !== plan) {
      return retry(`issuemd close: --if-plan no longer matches the candidate for the note on closed #${idText} ${planBound(file)}\n`, "plan-changed");
    }
    return commit(file, loaded, errors, lines, !!v["dry-run"], {
      report: `note: ${key}\nnote-sha256: ${note!.digest}\n${v["dry-run"] ? `plan: ${plan}\n` : ""}`,
      appendedNote: { key, lines: frame },
      receipt: `#${idText} note ${key}`,
      apply: { kind: "if-plan", token: plan },
    });
  };
  // Round 40 §3/§12 R11 (dogfood #265): on an open issue --note closes it.
  // Reaching for it to record a review closed the issue as 已修 by default,
  // so the closed status must be named; print both commands that work.
  // Both are fresh commands (the replay drops --if-plan), so the date is today.
  if (found.table !== "closed" && note && v.status == null) {
    return openNoteRefusal = err(
      `issuemd close: #${idText} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
        `  to close it:            ${replayCommand(runArgv, new Set(["--if-plan"]), "--status 已修")}\n` +
        `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${localDate()}）**：…`)} | ` +
        `issuemd body ${shellWord(file)} ${shellWord(idText)} --append --body-file -\n`,
      2,
    );
  }
  if (found.table === "closed") {
    if (note) return appendClosedNote();
    // A retried close must be a no-op when it asks for the state the row is
    // already in (dogfood #156). Check that before the "only --criteria"
    // guard, or the retry path depended on whether --status was passed.
    const requested = cellCriteria == null ? undefined : unescapeCell(cellCriteria);
    // Re-running the exact close that already landed is how an interrupted
    // close resumes (spec §4 B2/S9), and the default close carries
    // --criteria-from-body: the body is gone now, so the row's own cell is
    // the answer. --no-criteria is the same state only when the cell is empty.
    // Only a backed-up close resumes that way: the id has an archive pointer.
    // Without one, "#N is already closed" (exit 2) stays the signal that
    // someone else closed it first (SKILL: racing agents).
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    const resumable = own.length > 0;
    const sameState = (v.status == null || v.status === found.row.status) &&
      (requested == null || requested === (found.row.criteria ?? "")) &&
      !v["keep-body"] &&
      (!v["criteria-from-body"] || resumable) &&
      (!v["no-criteria"] || (resumable && (found.row.criteria ?? "") === ""));
    if (sameState) {
      // "Already done" for a default close means the row is closed AND its
      // backup frame exists (spec §4 B2); a pointer to a frame that is gone
      // is the W278 failure, not a no-op.
      if (own.length > 1) {
        return err(`issuemd close: #${idText} has ${own.length} archive pointers (${own.map(({ line }) => `L${line}`).join(", ")}); keep one by hand (W278)\n`, 3);
      }
      if (own.length === 1) {
        const frame = readArchivedFrame(loaded.path, "body", idText, own[0]!.sha16);
        if ("problem" in frame) {
          return err(`issuemd close: #${idText} is closed, but its backed-up body cannot be found: ${frame.problem} (W278); restore the archive file (for example from git)\n`, 3);
        }
      }
      // Keep the lossy-input notice on the retry too: a caller that only sees
      // this output must still learn the pipe was escaped (review #9).
      const note = requested == null ? "" : criteriaPipeNote(requested, cellCriteria!);
      const result = commit(file, loaded, errors, loaded.lines, !!v["dry-run"]);
      return note === "" ? result : { ...result, stderr: note + result.stderr };
    }
    if (cellCriteria == null) return err(`issuemd close: #${idText} is already closed\n`, 2);
    if (v.status != null || v["keep-body"] || v["criteria-from-body"] || v["no-criteria"]) {
      return err("issuemd close: on an already closed issue, only --criteria may update the recorded criteria\n", 2);
    }
    const criteria = requested!;
    if (unescapeCell(escapeCell(criteria)) !== criteria) {
      return err("issuemd close: the criteria contain '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it\n", 2);
    }
    if (criteria === found.row.criteria) return commit(file, loaded, errors, loaded.lines, !!v["dry-run"]);
    // A correction invalidates the item record it used to match. Deleting it
    // here makes the invalidation permanent: without this, writing A -> B -> A
    // makes the fingerprint match again and revives boundaries the correction
    // withdrew (independent review of #169). The record is the only thing
    // removed; the row edit is the same line.
    const record = inventoryCriteriaItemsRecords(ledger).records.find((candidate) => candidate.id === idText);
    let lines = [...loaded.lines];
    lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 4, criteria);
    if (record) lines = removeAppendixBlock(structuralView(lines, loaded.doc.finalNewline), record.start, record.end);
    // A moved cell (round 37 §6.3, round 40 §5): the new text replaces the
    // short summary, so the criteria pointer goes and the frame becomes an
    // orphan W279 reports. That is never silent: it needs
    // --replace-archived-criteria (dogfood #249).
    const pointer = archivedPointers(ledger).find((candidate) => candidate.kind === "criteria" && candidate.id === idText);
    const moved = pointer != null;
    if (pointer && !v["replace-archived-criteria"]) {
      const quoted = shellQuote(file);
      return err(
        `issuemd close: #${idText}'s criteria are in the archive file (pointer L${pointer.line}, frame ${pointer.sha16}); ` +
          "rewriting the cell would drop the pointer and leave the frame an orphan. Nothing written. " +
          `Read the archived text with 'issuemd show ${quoted} ${idText} --archived'; 'issuemd reopen ${quoted} ${idText}' puts it back into the body. ` +
          "To replace the cell anyway, add --replace-archived-criteria (the frame stays; check reports it as W279)\n",
        2,
      );
    }
    if (moved) lines = reclaimEmptyAutoAppendix(removeArchivedPointer(lines, structuralView(lines, loaded.doc.finalNewline), idText, "criteria"));
    return commit(file, loaded, errors, lines, !!v["dry-run"], {
      report: `updated #${idText} criteria: ${shortenNote(found.row.criteria ?? "")} → ${shortenNote(criteria)}\n` + criteriaPipeNote(criteria, cellCriteria!) +
        (record ? `removed the stale criteria items record at L${record.start}; item boundaries are now unknown\n` : "") +
        (pointer ? `note: #${idText} criteria were archived; the new cell replaces the short summary, the archived frame ${pointer.sha16} stays and is now an orphan (W279)\n` : ""),
      receipt: `#${idText} criteria`,
    });
  }
  if (v["replace-archived-criteria"]) {
    return err(`issuemd close: --replace-archived-criteria applies to an already closed id; #${idText} is open\n`, 2);
  }
  const planned = planOpenClose({ file, v, idText, found, ledger, loaded, baselineWarnings, note, cellCriteria, closeDate, supersedes, withPlan: true });
  if ("code" in planned) return planned;
  const { lines, frame, backup, options: closeOptions, escapedNote, keepBody, overLimit: overLimitOf } = planned;
  if (backup && frame) {
    const published = commitWithArchive(file, loaded, errors, lines, !!v["dry-run"], [frame], { ...closeOptions, archiveRefusal: backup.refusal, archiveSummary: !v["archive-patch"] });
    const { result: backedUp, archive: written, preview } = published;
    if (backedUp.code === 0 && preview && backedUp.meta) {
      const planned = preview.frames[0]!;
      return {
        ...backedUp,
        meta: { ...backedUp.meta, extra: { ...backedUp.meta.extra, archive: {
          file: preview.name, kind: planned.kind, key: planned.key, sha256: planned.sha256, lines: planned.lines,
          bytes: planned.bytes, appended: planned.appended, created: preview.created,
        } } },
      };
    }
    if (backedUp.code !== 0 || !written) return backedUp;
    const described = written.frames[0]!;
    const created = createdNote(written);
    return {
      ...backedUp,
      stderr: backedUp.stderr + created + escapedNote,
      meta: {
        ...backedUp.meta!,
        extra: {
          ...backedUp.meta?.extra,
          archive: {
            file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
            bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
          },
        },
      },
    };
  }
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], closeOptions);
  if (keepBody && result.code === 0) {
    const overLimit = overLimitOf();
    const hint = overLimit ? `W201: #${idText} ${overLimit.message}\n` : "";
    return {
      ...result,
      code: 0, stdout: result.stdout,
      stderr: result.stderr + `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n` + escapedNote + hint,
    };
  }
  return result.code === 0 && escapedNote ? { ...result, stderr: result.stderr + escapedNote } : result;
  };
  const result = execute();
  if (result.meta) {
    // `plan` is printed on stderr in text mode; a --json caller needs it on
    // stdout or it cannot drive --if-plan at all.
    // Only --dry-run prints `plan:`; a real --if-plan run already had it.
    const planField = /^plan: (v1:[0-9a-f]{64}|v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})$/m.exec(result.stderr)?.[1];
    result.meta = { ...result.meta, id: idText, ...(planField ? { plan: planField } : {}) };
  }
  if (!v["if-plan"] || result.code === 0 || result.code === 1 || result === openNoteRefusal) return result;
  const lead = "issuemd close: --if-plan no longer matches a safe candidate\n";
  const message = result.stderr.startsWith(lead) || / --if-plan no longer matches/.test(result.stderr) ? result.stderr : lead + result.stderr;
  const detail = result.meta?.retry;
  return retry(message, detail?.reason ?? "plan-changed", detail);
}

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
 * A table-only close criterion stays history separate from the payload: it
 * is appended as `**关闭时判据**` unless the payload already states it. The
 * line is derived at reopen time, never part of an archived payload; so when
 * the payload already holds a one-line `**关闭时判据**` (an earlier reopen
 * wrote it), the last one is updated in place instead of adding a second
 * (round 41 I3). `replaced` is the payload index of that line.
 */
function restoreArchivedBody(criteria: string, payload: string[], criterionEvidence: string): { lines: string[]; replaced?: number } {
  const restored = [...payload];
  const archivedCriteria = extractCriteria(restored);
  if (criteria === "") return { lines: restored };
  const history = labelBlocksIn(restored).filter(({ label }) => label === "关闭时判据").at(-1);
  const wanted = JSON.stringify(normalizedCriteriaItems(criteria));
  if (history) {
    if (JSON.stringify(normalizedCriteriaItems([history.inline, ...history.lines.slice(1)].join("\n"))) === wanted) return { lines: restored };
    // Only the one-line form is rewritten; a hand-written block with more
    // lines stays, and the new line goes after it (the last one counts).
    if (history.lines.slice(1).every((line) => line.trim() === "")) {
      const at = history.line - 1;
      if (/^\*\*关闭时判据\*\*[:：]/.test(restored[at]!)) {
        restored[at] = `**关闭时判据**：${criterionEvidence}`;
        return { lines: restored, replaced: at };
      }
    }
  } else if (archivedCriteria === criteria) {
    return { lines: restored };
  }
  // Insert before the payload's trailing blank lines, so the line keeps one
  // blank before it and the next heading keeps its separator (a push after
  // the trailing blank left a double blank above and none below).
  let end = restored.length;
  while (end > 0 && restored[end - 1]!.trim() === "") end--;
  restored.splice(end, 0, "", `**关闭时判据**：${criterionEvidence}`);
  return { lines: restored };
}

/**
 * The label reopen gives a restored body's old criteria once the table's
 * criteria replace them (round 39 §12-2, #237). It must not read as a
 * criteria label or alias, a review/round head, or a sentence label: it holds
 * history, so `close --criteria-from-body` and `criteriaItems` skip it.
 */
export const REOPEN_HISTORY_LABEL = "重开前的验收条件";

const LEADING_BOLD_LABEL = /^( {0,3})\*\*([^*]+?)([:：]?)\*\*/;
/** Trailing `（…）` / `(…)` qualifiers of a label name, kept when it is renamed. */
const LABEL_QUALIFIERS = /(?:[ \t]*[（(][^（）()]*[）)])+$/u;

/**
 * Rewrite the bold label span of one body line. The parser reads labels from
 * the rendered text (HTML comments removed), so the span is found there and
 * then located in the raw line outside any comment: `<!-- n -->**验收判据**`
 * renames the label, not the comment. Undefined when it cannot be located.
 */
function rewriteLabelSpan(
  raw: string,
  visible: string,
  rewrite: (name: string, colon: string) => string,
): string | undefined {
  const match = LEADING_BOLD_LABEL.exec(visible);
  if (!match) return undefined;
  const span = match[0].slice(match[1]!.length);
  const opens = raw.indexOf("<!--");
  const closes = raw.indexOf("-->");
  // The line continues a comment opened earlier when the rendered text lost
  // a prefix that ends in `-->` before any `<!--` of its own.
  let inComment = visible !== raw && closes >= 0 && (opens < 0 || closes < opens);
  for (let at = 0; at < raw.length;) {
    if (inComment) {
      const end = raw.indexOf("-->", at);
      if (end < 0) return undefined;
      inComment = false;
      at = end + 3;
    } else if (raw.startsWith("<!--", at)) {
      inComment = true;
      at += 4;
    } else if (raw.startsWith(span, at)) {
      return raw.slice(0, at) + rewrite(match[2]!, match[3]!) + raw.slice(at + span.length);
    } else {
      at++;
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
function promoteTableCriteria(restored: string[], items: string[]): string[] | undefined {
  const fenced = fencedLines(restored, true);
  const visibility = bodyVisibility(restored, fenced);
  const blocks = labelBlocksIn(restored, 1, restored.length, fenced, visibility).filter(({ label }) => isCriteriaLabel(label));
  const first = blocks[0];
  if (!first || items.length === 0) return undefined;
  const lines = [...restored];
  const renamed = rewriteLabelSpan(restored[first.line - 1]!, visibility.text[first.line - 1]!, (name, colon) =>
    `**${REOPEN_HISTORY_LABEL}${LABEL_QUALIFIERS.exec(name.trim())?.[0] ?? ""}${colon}**`);
  if (renamed === undefined) return undefined;
  const history = [renamed, ...first.lines.slice(1)];
  for (const block of blocks.slice(1)) {
    const plain = rewriteLabelSpan(restored[block.line - 1]!, visibility.text[block.line - 1]!, (name, colon) => name + colon);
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
  // Items go in verbatim (no hash wrapping): §4.2 requires criteriaItems to
  // read the same before and after reopen, or the next close drifts the cell.
  const canonical = items.length > 1
    ? ["**验收判据**：", ...items.map((item, index) => `${index + 1}. ${item}`)]
    : [`**验收判据**：${items[0]!}`];
  lines.splice(first.line - 1, first.lines.length, ...canonical, "", ...history);
  // Post-condition: the parser must see one criteria block with these items.
  const after = labelBlocksIn(lines).filter(({ label }) => isCriteriaLabel(label));
  const readBack = criteriaItemsFromOccurrences(criteriaOccurrences(lines)) ?? [];
  if (after.length !== 1 || after[0]!.label !== "验收判据" || JSON.stringify(readBack) !== JSON.stringify(items)) return undefined;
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
): CliResult | undefined {
  const candidateLines = terminate(lines, loaded.doc, loaded.lines, restoreAtEof);
  const candidateLedger = structuralView(candidateLines, loaded.doc.finalNewline);
  const restoredBlock = bodyBlocks(candidateLedger).find((candidate) =>
    `${candidate.id.start}${candidate.id.suffix}` === idText);
  const actual = restoredBlock
    ? candidateLedger.lines.slice(restoredBlock.line, restoredBlock.line + payload.length)
    : [];
  if (!restoredBlock || actual.length !== payload.length || actual.some((line, index) => line !== payload[index])) {
    return err(`issuemd reopen: refusing to write; restored ${what} for #${idText} would change line records\n`, 3);
  }
  if (archivePayloadSnapshot(candidateLedger, idText) !== archivePayloadSnapshot(ledger, idText)) {
    return err(`issuemd reopen: refusing to write; reopening #${idText} would hide or alter another archive\n`, 3);
  }
  return undefined;
}

/**
 * Drop a 附录 that issuemd created (it holds APPENDIX_AUTO) once nothing but
 * that marker and blank lines is left in it, with the blank line before it.
 * A user's own 附录, or one with any other line, stays.
 */
function reclaimEmptyAutoAppendix(lines: string[]): string[] {
  // The historical parse joined without a final newline, so the appendix
  // extent stopped one line short and one trailing blank survived; keep that
  // byte behavior while locating structure without a full parse.
  const appendices = discoverArchives(structuralView(lines, false)).appendices;
  const appendix = appendices[0];
  if (appendices.length !== 1 || !appendix) return lines;
  const inside = lines.slice(appendix.line_start, appendix.line_end);
  if (!inside.includes(APPENDIX_AUTO) || !inside.every((line) => line === APPENDIX_AUTO || line.trim() === "")) return lines;
  const start = lines[appendix.line_start - 2] === "" ? appendix.line_start - 1 : appendix.line_start;
  return removeLines(lines, start, appendix.line_end - start + 1);
}

// ---- close --criteria-to-archive / --criteria-manifest (round 37 spec §6.2, §6.3) ----

/**
 * `close FILE ID --criteria-to-archive [--summary TEXT|auto]` and
 * `close FILE --criteria-manifest PATH`: move closed criteria cells (with
 * their criteria-items record) into `kind=criteria` frames. The status, the
 * body pointer and every other row stay as they are.
 */
function closeCriteriaArchive(rest: string[], v: Values): CliResult {
  const manifest = v["criteria-manifest"];
  const verb = manifest != null ? "issuemd close --criteria-manifest" : "issuemd close --criteria-to-archive";
  if (manifest != null && v["criteria-to-archive"]) return err("issuemd close: --criteria-to-archive moves one id; --criteria-manifest moves a batch. Choose one\n", 2);
  const mixed = ([
    ["status", v.status != null], ["criteria", v.criteria != null], ["criteria-file", v["criteria-file"] != null],
    ["criteria-from-body", !!v["criteria-from-body"]], ["no-criteria", !!v["no-criteria"]], ["keep-body", !!v["keep-body"]],
    ["drop-body", !!v["drop-body"]], ["note", v.note != null], ["note-file", v["note-file"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`${verb}: moves criteria only; do not combine it with ${mixed.join(", ")}\n`, 2);
  const file = rest[0];
  const dry = !!v["dry-run"];
  if (manifest != null) {
    if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
    if (v.summary != null) return err(`${verb}: each item carries its own "summary"; --summary applies to --criteria-to-archive\n`, 2);
    if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger and the manifest\n`, 2);
    const plan = v["if-plan"];
    if (dry === (plan != null)) return err(`${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n`, 2);
    if (plan != null && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n`, 2);
    return closeCriteriaManifest(file, manifest, plan, v);
  }
  if (file == null || rest.length !== 2) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  if (v["if-plan"] != null) return err(`${verb}: one id is gated by --if-unchanged SNAPSHOT; --if-plan applies to --criteria-manifest\n`, 2);
  if (!dry && v["if-unchanged"] == null) {
    return err(`${verb}: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const idText = rest[1]!;
  const summary = v.summary == null || v.summary === "auto" ? null : v.summary;
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const planned = planCriteriaMove(opened.ledger, idText, summary, localDate(), shellQuote(file), onceArchive(opened.loaded.path));
  if ("error" in planned) return err(`${verb}: ${planned.error}; nothing written\n`, planned.code);
  if ("unchanged" in planned) {
    const note = `note: #${idText}'s criteria are already in the archive file\n`;
    return { code: 0, stdout: "(no changes)\n", stderr: note + (dry ? snapshotNote(opened.loaded) : ""), meta: { dryRun: dry, snapshot: opened.loaded.snapshot, ...(dry ? {} : { snapshotBefore: opened.loaded.snapshot }), warnings: [] } };
  }
  return commitCriteriaMoves(file, opened, [planned], planned.candidate, dry, verb);
}

function closeCriteriaManifest(file: string, manifestPath: string, plan: string | undefined, v: Values): CliResult {
  const verb = "issuemd close --criteria-manifest";
  const dry = !!v["dry-run"];
  let captured: CapturedJson;
  let items: CriteriaManifestItem[];
  try {
    captured = captureJsonManifest(manifestPath, file);
    items = criteriaManifestItems(captured.parsed);
  } catch (error) {
    const message = `${verb}: ${(error as Error).message}; nothing written\n`;
    const reason = manifestRetryReason(error);
    return reason ? retry(message, reason) : err(message, 2);
  }
  const opened = openLedger(file);
  if ("code" in opened) return opened;
  const { loaded } = opened;
  const date = planDate(v);
  const batch = planCriteriaBatch(opened.ledger, loaded, items, date, file);
  const { moves, refusals, unchanged } = batch;
  const candidate = batch.candidate ?? loaded.lines;
  if (refusals.length > 0) {
    const code = refusals.some((refusal) => refusal.code === 2) ? 2 : 3;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const token = planTokenFor({
    version: 1,
    mode: "criteria-manifest",
    snapshot: loaded.snapshot,
    ledger: ledgerIdentity(file),
    manifest: { path: captured.manifest.path, parent: captured.manifest.parentIdentity, hash: manifestHash(captured.manifest.bytes) },
    items,
    candidate: createHash("sha256").update(joinDocument(terminate(candidate, loaded.doc, loaded.lines), loaded.doc), "utf8").digest("hex"),
  }, date, givenPlan(v));
  const already = criteriaAlreadyNote(unchanged);
  if (plan != null && plan !== token) {
    return retry(`${verb}: the ledger or the manifest changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (moves.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), diff: "(no changes)", plan: token, warnings: [] };
    return { code: 0, stdout: "(no changes)\n", stderr: already + (dry ? snapshotNote(loaded, { kind: "if-plan", token }) : ""), meta };
  }
  // Under the lock the ledger bytes are re-proven by commitWithArchive; the
  // manifest is re-captured here, so an edit after the preview is exit 4.
  const recheck = () => {
    try {
      const again = captureJsonManifest(manifestPath, file);
      return manifestHash(again.manifest.bytes) === manifestHash(captured.manifest.bytes) && again.manifest.path === captured.manifest.path &&
        again.manifest.parentIdentity === captured.manifest.parentIdentity
        ? undefined
        : { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
    } catch (error) {
      return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
    }
  };
  return commitCriteriaMoves(file, opened, moves, candidate, dry, verb, { plan: token, already, recheck });
}

const manifestHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** The clause every `--if-plan` mismatch ends its first line with (round 40 §4, dogfood #259). */
const planBound = (file: string) =>
  `(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on ${shellWord(file)})`;

/**
 * The manifest items applied in order on one in-memory ledger (shared by
 * `close --criteria-manifest` and `compact`). Every refused item is listed;
 * ids already moved are `unchanged`. `candidate` is the last move's lines.
 */
function planCriteriaBatch(ledger: ReturnType<typeof parseLedger>, loaded: Loaded, items: CriteriaManifestItem[], date: string, file: string, archiveSnapshot?: ArchiveRead) {
  const moves: PlannedCriteriaMove[] = [];
  const refusals: { line: string; code: number }[] = [];
  const unchanged: string[] = [];
  // Each move plans on the previous move's candidate, so its record lines are
  // in that intermediate text. Report the lines of the ledger the user is
  // reviewing instead (#236).
  const original = inventoryCriteriaItemsRecords(ledger).records;
  const archive = archiveSnapshot ? () => archiveSnapshot : onceArchive(loaded.path);
  for (const item of items) {
    let planned = planCriteriaMove(ledger, item.id, item.summary, date, shellQuote(file), archive);
    if ("error" in planned) {
      refusals.push({ line: planned.error, code: planned.code });
      continue;
    }
    if ("unchanged" in planned) {
      unchanged.push(item.id);
      continue;
    }
    const at = planned.record && original.find((record) => record.id === item.id);
    if (at) planned = { ...planned, record: { start: at.start, end: at.end } };
    moves.push(planned);
    ledger = parseLedger(joinDocument(planned.candidate, loaded.doc));
  }
  return { moves, refusals, unchanged, ledger, candidate: moves.at(-1)?.candidate };
}

const criteriaAlreadyNote = (unchanged: string[]) =>
  unchanged.length > 0 ? `note: already in the archive file: ${unchanged.map((id) => `#${id}`).join(", ")}\n` : "";

/** Each criteria move's preview line (and its warnings), as `close` and `compact` print them. */
function criteriaMoveLines(moves: PlannedCriteriaMove[], path: string): string[] {
  return moves.flatMap((move) => [
    `#${move.frame.key} criteria → ${archiveNameOf(path) ?? "the archive file"}: cell ${shortenNote(move.summary)} (was ${[...move.original].length} characters` +
      `${move.record ? `; the criteria items record at L${move.record.start}-L${move.record.end} moves with it` : ""})` +
      (move.claimed ? `; reuses archived frame ${move.claimed} (same items; its pointer was lost), no new frame; the cell's bytes are replaced by the archived frame's (item-equal) text` : ""),
    ...move.warnings.map((warning) => `warning: ${warning}`),
  ]);
}

/** Each criteria move's `--json` item. */
const criteriaMoveItems = (moves: PlannedCriteriaMove[]) => moves.map((move) => ({
  id: move.frame.key, summary: move.summary, original: move.original, record: move.record != null,
  ...(move.claimed ? { claimed: move.claimed } : {}),
  ...(move.record ? { recordLines: [move.record.start, move.record.end] } : {}),
  sha256: payloadSha(move.frame.payload), ...(move.warnings.length ? { warnings: move.warnings } : {}),
}));

/** Each frame serialises, or the refusal naming the first that does not. */
function unserialisableCriteria(moves: PlannedCriteriaMove[]): string | undefined {
  for (const move of moves) {
    try {
      serializeArchiveFrame(move.frame);
    } catch (error) {
      return `#${move.frame.key} cannot become an archive frame: ${(error as Error).message}`;
    }
  }
  return undefined;
}

/** The shared write of `--criteria-to-archive` and `--criteria-manifest`: one commit, one frame per id. */
function commitCriteriaMoves(
  file: string,
  opened: { loaded: Loaded; ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] },
  moves: PlannedCriteriaMove[],
  candidate: string[],
  dry: boolean,
  verb: string,
  batch?: { plan: string; already: string; recheck: () => StalePlan | undefined },
): CliResult {
  const { loaded, errors } = opened;
  const frames = moves.map((move) => move.frame);
  const unserialisable = unserialisableCriteria(moves);
  if (unserialisable) return err(`${verb}: ${unserialisable}; nothing written\n`, 3);
  const lines = criteriaMoveLines(moves, loaded.path);
  const report = `${lines.join("\n")}\n${batch?.already ?? ""}${dry && batch ? `plan: ${batch.plan}\n` : ""}`;
  const ids = moves.map((move) => `#${move.frame.key}`).join(", ");
  const { result, archive: written, preview } = commitWithArchive(file, loaded, errors, candidate, dry, frames, {
    report,
    receipt: `${ids}: criteria moved to ${archiveNameOf(loaded.path) ?? "the archive file"}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    archiveSummary: true,
    ...(batch ? { beforePublish: () => batch.recheck(), apply: { kind: "if-plan", token: batch.plan } as const } : {}),
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  const items = criteriaMoveItems(moves);
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, ...(batch ? { plan: batch.plan } : {}), extra: { ...result.meta.extra, items, ...(archive ? { archive } : {}) } },
  };
}

function cmdReopen(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.reopen.usage}\n`, 2);
  }
  const reopenStatus = v.status ?? "未决";
  if (statusCategory(reopenStatus) !== "open") {
    return err(`issuemd reopen: --status expects an open status (未决 / 部分解决 / 观察), got '${reopenStatus}'\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;

  const found = findRow(ledger, idText);
  if (!found && isExpunged(ledger, idText)) {
    const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
    return expungedRefusal(`issuemd reopen: no such issue: ${idText}; #${idText} was expunged${suffix} and cannot be reopened`, 2, path, notes);
  }
  if (!found) return missingIssue("reopen", idText);
  const refused = perIdRefusal("reopen", idText, found);
  if (refused) return refused;
  if (found.table === "open") {
    // Already open. Without --status there is nothing to do: the default
    // target is 未决, but silently turning 观察 into 未决 is a change nobody
    // asked for (round 14 review). An explicit, different open status is a
    // plain status update. Neither can create a second open row, so the
    // duplicate-summary guard below does not apply to this branch.
    const wanted = v.status;
    if (wanted == null || wanted === found.row.status) {
      return v["dry-run"]
        ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(loaded), meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } }
        : { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
    }
    const lines = [...loaded.lines];
    lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 1, wanted);
    return commit(file, loaded, errors, lines, !!v["dry-run"], { receipt: `#${idText} status ${found.row.status} → ${wanted}` });
  }
  // Closed rows may carry summaries that cannot be a body heading (older
  // ledgers); reopening needs one, so name the fix instead of failing the gate.
  const badSummary = titleProblem(found.row.summary);
  if (badSummary) {
    return err(
      `issuemd reopen: #${idText}'s summary cannot be a body heading: ${badSummary}\n` +
        `rename it first: issuemd rename ${file} ${idText} "…"\n`,
      2,
    );
  }
  // Reopening is the third way two open rows end up with one summary (a
  // duplicate closed as 并入, then reopened); refuse it like new/rename.
  if (!v["allow-duplicate-title"]) {
    const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(found.row.summary));
    if (twin) {
      return err(
        `issuemd reopen: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          `nothing written. Rename one of them (issuemd rename ${file} ${idText} "…") or add --allow-duplicate-title\n`,
        2,
      );
    }
  }

  // "" is a legal priority (most open rows in real ledgers have none).
  const priority = found.row.priority;
  // One source for closed criteria (round 37 §6.3): a moved cell reopens with
  // its original text and record, read from the criteria frame.
  const criteriaSource = closedCriteriaSource(ledger, () => archiveForCheck(loaded.path), idText, found.row.criteria);
  if (criteriaSource.unavailable) {
    return err(`issuemd reopen: #${idText}'s criteria were moved to the archive file but cannot be read: ${criteriaSource.unavailable}. ` +
      "Restore the archive file (for example from git) and retry; reopening now would replace the criteria with the short summary. " +
      `If the frame is lost for good, rewrite the cell first: issuemd close ${shellQuote(file)} ${idText} --criteria "TEXT" --replace-archived-criteria, then reopen ` +
      "(--skeleton does not cover criteria; it only replaces a lost body)\n", 3);
  }
  if (criteriaSource.lost) {
    // Round 41 E3: the summary is all that is left; it must not become the criteria.
    return err(`issuemd reopen: #${idText}'s criteria were lost with the archive file (the cell ends with ${CRITERIA_LOST_SUFFIX}); ` +
      `the summary is not the criteria. Write them first: issuemd close ${shellQuote(file)} ${idText} --criteria "TEXT", then reopen\n`, 2);
  }
  const closedCell = criteriaSource.cell;
  const criteria = closedCell.trim();
  const criterionEvidence = inlineCodeCommitHashes(criteria);
  // `close --keep-body` archived the body in 附录 precisely so it could be
  // recovered. Restore it instead of leaving an empty skeleton and a W250
  // heading that claims the (now open) issue still has a kept body.
  const archiveIndex = discoverArchives(ledger);
  const appendices = archiveIndex.appendices;
  const ambiguity = duplicateAppendixRefusal("reopen", appendices);
  if (ambiguity) return ambiguity;
  const archivedCandidates = archiveIndex.archives.filter(({ id }) => id === idText);
  if (archivedCandidates.length > 1) {
    const locations = archivedCandidates.map(({ section }) => `L${section.line_start}`).join(", ");
    return err(
      `issuemd reopen: multiple archives for #${idText} in 附录 (${locations}); merge or remove duplicates first\n`,
      3,
    );
  }
  const archived = archivedCandidates[0]?.section;
  if (!archived) {
    const hidden = hiddenArchiveNote(archiveIndex, idText, ledger);
    if (hidden) return err(`issuemd reopen: ${hidden}\n`, 3);
  }
  // Round 36 spec §7: a body backed up to the archive file is named by one
  // pointer in 附录. A kept body and a pointer together only come from hand
  // edits or an older client; neither is preferred silently.
  // Only the body pointer restores the body; a criteria pointer beside it is
  // a different kind, not a duplicate (round 37 spec §4.0).
  const pointers = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
  if (archived && pointers.length > 0) {
    return err(
      `issuemd reopen: #${idText} has both a kept-body archive in 附录 (L${archived.line_start}) and an archive pointer ` +
        `(L${pointers[0]!.line}); remove the one that is stale by hand, then retry\n`,
      3,
    );
  }
  if (pointers.length > 1) {
    return err(`issuemd reopen: #${idText} has ${pointers.length} archive pointers (${pointers.map(({ line }) => `L${line}`).join(", ")}); keep one by hand, then retry\n`, 3);
  }
  const pointer = pointers[0];
  let framePayload: string[] | undefined;
  let skeletonReason: string | undefined;
  if (pointer) {
    const frame = readArchivedFrame(loaded.path, "body", idText, pointer.sha16);
    if ("problem" in frame && frame.foreign) {
      // The archive file is there; only its header names another ledger
      // (a rename). A skeleton would throw away a body that is one edit away.
      return err(`issuemd reopen: #${idText}'s backed-up body is in ${frame.name ? `'${frame.name}'` : "the archive file"}, but ${frame.problem}\n`, 3);
    }
    if ("problem" in frame) {
      if (!v.skeleton) {
        return err(
          `issuemd reopen: #${idText}'s body was backed up${frame.name ? ` to '${frame.name}'` : ""} but cannot be restored: ${frame.problem}. ` +
            `Restore the file (for example from git) and retry, or reopen with a skeleton body: issuemd reopen ${file} ${idText} --skeleton\n`,
          3,
        );
      }
      skeletonReason = frame.problem;
    } else if (v.skeleton) {
      return err(`issuemd reopen: #${idText}'s backed-up body is available in '${frame.name}'; --skeleton would discard it. Reopen without --skeleton\n`, 2);
    } else {
      framePayload = frame.frame.payload;
    }
  } else if (v.skeleton && (archived || !hasLostBody(ledger, idText))) {
    // Round 41 E3: a body recorded as lost by sync --archive-lost reopens as a skeleton either way.
    return err(`issuemd reopen: --skeleton applies only when #${idText}'s archive pointer names a frame that cannot be read; #${idText} has no archive pointer\n`, 2);
  }
  // The archive spans heading → end marker. Archives written before the
  // marker existed fall back to the H3's extent, minus trailing blank lines
  // (those separate it from whatever follows and must stay).
  let archiveSpan: { start: number; end: number } | undefined;
  let restored: string[] | undefined;
  let archivedPayloadLines: string[] | undefined;
  if (archived) {
    const located = locateArchivePayload(ledger, archived, archiveIndex.masks);
    if (!located.range) {
      const reason = located.refusal?.reason ?? "the payload boundary is invalid";
      return err(`issuemd reopen: archive for #${idText} cannot be restored: ${reason}; repair it first\n`, 3);
    }
    const range = located.range;
    if (range.version === "v2" || range.version === "v3") {
      restored = loaded.lines.slice(range.start - 1, range.end);
      archivedPayloadLines = [...restored];
    } else {
      const overlapping = archiveIndex.hiddenArchives.filter(({ line }) => line >= range.start && line <= range.framingEnd);
      if (overlapping.length > 0) {
        const locations = overlapping.map(({ id, line }) => `#${id} at L${line}`).join(", ");
        return err(`issuemd reopen: legacy archive for #${idText} overlaps a hidden kept-body archive (${locations}). Review the boundaries before retrying\n`, 3);
      }
      // Legacy keeps its original H3 and provenance note as restored body text.
      restored = loaded.lines.slice(archived.line_start, range.end);
    }
    const rebuilt = restoreArchivedBody(criteria, restored, criterionEvidence);
    if (rebuilt.replaced != null && archivedPayloadLines) archivedPayloadLines[rebuilt.replaced] = rebuilt.lines[rebuilt.replaced]!;
    restored = rebuilt.lines;
    const leadingBlank = loaded.lines[archived.line_start - 2] === "" && appendixBlankLines(ledger)[archived.line_start - 2];
    archiveSpan = { start: leadingBlank ? archived.line_start - 1 : archived.line_start, end: range.framingEnd };
  } else if (framePayload) {
    const rebuilt = restoreArchivedBody(criteria, framePayload, criterionEvidence);
    restored = rebuilt.lines;
    archivedPayloadLines = [...framePayload];
    // The in-place update of the derived **关闭时判据** line is the one
    // change to the payload; the restore check expects it (round 41 I3).
    if (rebuilt.replaced != null) archivedPayloadLines[rebuilt.replaced] = rebuilt.lines[rebuilt.replaced]!;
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
    return err(`issuemd reopen: criteria items history for #${idText} is ambiguous or malformed; repair it before reopening\n`, 3);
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
  if (!index) return err("issuemd reopen: the 索引 table is missing\n", 3);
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
    (section) => section.level === 2 && section.title === "正文",
  );
  if (!bodySection) return err("issuemd reopen: the 正文 section is missing\n", 3);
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
    bodyLines = bodySkeleton(spanText(found.span), found.row.summary);
    // The record written at close time is authoritative: it was produced from
    // the body items, not guessed from the flattened cell (dogfood #169).
    // Cells with no record (closed before the record shipped, or corrected
    // through `close --criteria`) fall back to the marker heuristic until the
    // compatibility path is removed.
    // Only the record proves boundaries. Without one, the compatibility
    // heuristic may *report* a split in the read view, but rebuilding a list
    // from it would write a guess into the body as fact (independent review of
    // #169); the cell is restored verbatim instead.
    // Items go in verbatim (no hash wrapping): §4.2 requires criteriaItems to
    // read the same before and after reopen, or the next close drifts the cell.
    const items = criteriaSource.record ?? [];
    const label = found.row.status === "已修" ? "验收判据" : "关闭理由";
    const criteriaAt = bodyLines.findIndex((line) => /^\*\*验收判据\*\*/.test(line));
    if (criteriaAt >= 0 && closedCell.trim() !== "") {
      bodyLines.splice(criteriaAt, 1, ...(items.length > 1
        ? [`**${label}**：`, ...items.map((item, index) => `${index + 1}. ${item}`)]
        : [`**${label}**：${closedCell}`]));
    }
  }
  const restoreAtEof = appendToEnd;
  const beforeBody = lines[bodyAt - 2];
  const restoredBlock = hasRestoredBody && beforeBody !== undefined && beforeBody.trim() !== ""
    ? ["", ...bodyLines]
    : bodyLines;
  lines = hasRestoredBody
    ? insertLines(lines, bodyAt, restoredBlock)
    : insertBlock(lines, bodyAt, bodyLines);

  if (archivedPayloadLines) {
    const refusal = verifyRestoredPayload(loaded, ledger, lines, restoreAtEof, idText, archivedPayloadLines, framePayload ? "archive frame" : "v2/v3 payload");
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
  if (hasRestoredBody && criteria !== "" && found.row.status === "已修") {
    const occurrences = criteriaOccurrences(restored!);
    const bodyItems = criteriaItemsFromOccurrences(occurrences) ?? [];
    const tableItems = closedCriteriaItems(criteriaSource, occurrences).criteriaItems ?? [];
    const promoted = JSON.stringify(tableItems) === JSON.stringify(bodyItems)
      ? undefined
      : promoteTableCriteria(restored!, tableItems);
    if (promoted) {
      const headingAt = bodyAt - 1 + (restoredBlock.length - bodyLines.length);
      lines = [...lines.slice(0, headingAt + 1), ...promoted, ...lines.slice(headingAt + 1 + restored!.length)];
      bodyLines = [bodyLines[0]!, ...promoted];
      criteriaPromoted = { from: bodyItems, to: tableItems };
    }
  }

  const committed = commit(file, loaded, errors, lines, !!v["dry-run"], {
    preserveTrailingBlanks: restoreAtEof,
    receipt: `#${idText} reopened as ${reopenStatus}`,
    ...(criteriaPromoted ? { extra: { criteriaPromoted } } : {}),
  });
  if (committed.code !== 0) return committed;
  const promotedNote = criteriaPromoted
    ? `note: #${idText} criteria in the table differ from the body; the table's ${criteriaPromoted.to.length} item${criteriaPromoted.to.length === 1 ? "" : "s"} ` +
      `${v["dry-run"] ? "would become" : "are now"} 验收判据, the old block is kept as **${REOPEN_HISTORY_LABEL}**\n`
    : "";
  const result = promotedNote ? { ...committed, stderr: committed.stderr + promotedNote } : committed;
  // With no kept-body archive the reopened body is a skeleton rebuilt from the
  // row, not the text that was there before close. Say so instead of letting an
  // empty `**现象**：` look like the real (now-deleted) body (dogfood #191).
  const skeletonNote = skeletonReason !== undefined
    ? `note: #${idText} was reopened with a skeleton body because its backed-up body cannot be restored (${skeletonReason}); ` +
      `the archive pointer was removed and the archive file left as it is\n`
    : archived == null && framePayload == null
    ? `note: #${idText} had no kept-body archive, so this reopened body is a skeleton rebuilt from the table row; ` +
      `its acceptance criteria (and closure reason, if any) were restored, but the previous free-form body is not available here. ` +
      `Recover it from git (git log -p -- ${file}). A default close backs a prose body up to ${archiveNameHint(file)} so reopen can restore it; ` +
      `'close --note' records evidence without reopening.\n`
    : "";
  if (extractCriteria(bodyLines.slice(1)) != null) {
    return skeletonNote ? { ...result, stderr: result.stderr + skeletonNote } : result;
  }
  return {
    ...result,
    stderr: result.stderr + skeletonNote + `issuemd reopen: #${idText} has no acceptance criteria; add **验收判据** before closing (W261)\n`,
  };
}

function cmdStatus(rest: string[], v: Values): CliResult {
  if (rest.length > 3) return cmdCellBatch("status", rest, v);
  const file = rest[0];
  const idText = rest[1];
  const next = rest[2];
  if (file == null || idText == null || next == null || rest.length !== 3) {
    return err(`usage: ${COMMANDS.status.usage}\n`, 2);
  }
  if (!statusCategory(next)) return err(`issuemd status: unknown status '${next}'\n`, 2);
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings } = opened;

  const found = findRow(ledger, idText);
  if (!found) return missingIssue("status", idText);
  const refused = perIdRefusal("status", idText, found);
  if (refused) return refused;
  // `status` is also the repair verb for a typo'd word: an undeclared status
  // has no category, so fall back to the table the row actually lives in.
  const from = statusCategory(found.row.status);
  const to = statusCategory(next)!;
  const current = from ?? found.table;
  if (current !== to) {
    const verb = to === "closed" ? "issuemd close" : "issuemd reopen";
    return err(
      `issuemd status: #${idText} is ${found.row.status} (${current}); ` +
        `${next} is ${to} — use '${verb}'\n`,
      2,
    );
  }

  const lines = [...loaded.lines];
  lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 1, next);
  return commit(file, loaded, errors, lines, !!v["dry-run"], {
    baselineWarnings: { parsed: ledger, warnings },
    receipt: `#${idText} status ${found.row.status} → ${next}`,
  });
}

function cmdRename(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  const title = rest[2];
  if (rest.length > 3 && rest.slice(1, -1).every((value) => parseId(value) != null)) {
    return err("issuemd rename: rename changes one issue per write; titles differ per issue, so run it once per id\n", 2);
  }
  if (file == null || idText == null || title == null || rest.length !== 3) {
    return err(`usage: ${COMMANDS.rename.usage}\n`, 2);
  }
  const next = unescapeCell(title.trim().replace(/\s+/g, " "));
  if (next === "") return err("issuemd rename: title must not be empty\n", 2);
  const badTitle = titleProblem(next);
  if (badTitle) return err(`issuemd rename: ${badTitle}\n`, 2);
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings } = opened;

  const found = findRow(ledger, idText);
  if (!found) return missingIssue("rename", idText);
  const refused = perIdRefusal("rename", idText, found);
  if (refused) return refused;
  // The table summary may already match while the body or kept-body archive
  // has drifted. Only bypass duplicate detection here; let the full candidate
  // reach commit(), whose byte comparison decides whether this is a no-op.
  const sameSummary = next === found.row.summary;
  // Renaming is the other way two open rows end up with one summary; refuse
  // it like `new` does (dogfood #34).
  if (!sameSummary && found.table === "open" && !v["allow-duplicate-title"]) {
    const twin = ledger.rows.open.find(
      (row) => row.line !== found.row.line && summaryKey(row.summary) === summaryKey(next),
    );
    if (twin) {
      return err(
        `issuemd rename: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          "nothing written. To use it anyway, add --allow-duplicate-title\n",
        2,
      );
    }
  }

  const lines = [...loaded.lines];
  const changes: string[] = [];
  const reportTitle = (copy: string, old: string) =>
    changes.push(`updated #${idText} ${copy}: ${JSON.stringify(old)} → ${JSON.stringify(next)}\n`);
  if (!sameSummary) {
    lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 3, next);
    reportTitle("table summary", found.row.summary);
  }
  const block = bodyBlocks(ledger).find(
    (candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText,
  );
  if (block && unescapeCell(block.title) !== next) {
    lines[block.line - 1] = `### Issue ${idText}: ${next}`;
    reportTitle("body title", unescapeCell(block.title));
  }
  // A kept-body archive heading is a third copy of the summary; keep it in
  // step, or it silently disagrees with the table forever (dogfood #40).
  // Only archives inside a canonical 附录 section are managed; multiple
  // appendix sections form one logical archive area.
  const archiveIndex = discoverArchives(ledger);
  for (const { section, id } of archiveIndex.archives) {
    if (id !== idText) continue;
    const index = section.line_start - 1;
    const match = ARCHIVE_HEADING.exec(lines[index]!);
    if (match && unescapeCell(match[2]!) !== next) {
      lines[index] = archiveHeading(idText, next);
      reportTitle("archive title", unescapeCell(match[2]!));
    }
  }
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], { baselineWarnings: { parsed: ledger, warnings }, receipt: `#${idText} renamed` });
  if (result.code !== 0) return result;
  if (next.includes("|")) {
    changes.push("W205: the new title contains a pipe; it was escaped in the table cell\n");
  }
  return { ...result, stderr: result.stderr + changes.join("") };
}

/** Last nonblank body line, or the heading line for an empty body. */
function bodyContentEnd(lines: string[], heading: number, end: number): number {
  while (end > heading && lines[end - 1]!.trim() === "") end--;
  return end;
}

/** Replace or append text under an open issue's heading (dogfood #16/#24/#97). */
/** Normalise a label for near-match comparison: NFKC, no spaces, lower case. */
const labelKey = (value: string) => labelName(value).normalize("NFKC").replace(/\s+/gu, "").toLowerCase();

/** Levenshtein distance, bounded: callers only care about 0/1/2. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = next;
  }
  return prev[b.length]!;
}

/**
 * The closest existing label to a misspelled one, or "" when nothing is close
 * (dogfood #199: `**验收标准**` got "no visible label" with no hint).
 */
function suggestLabel(wanted: string, available: string[]): string {
  const key = labelKey(wanted);
  // A suggestion hides the candidate list (round 38 #199), so it must be a
  // real near miss: two edits on a two-character name (缘由 → 现象) is not.
  const limit = Math.min(2, Math.max(1, Math.floor([...key].length / 2)));
  let best: { label: string; score: number } | undefined;
  for (const label of available) {
    const other = labelKey(label);
    if (other === key) continue;
    const score = other.includes(key) || key.includes(other) ? 1 : editDistance(key, other);
    if (score <= limit && (!best || score < best.score)) best = { label, score };
  }
  return best && best.score <= 2 ? `; did you mean **${best.label}**?` : "";
}

/**
 * The non-empty visible label blocks of a body, each with its raw lines. A
 * whole-body rewrite compares these to name what it added or removed
 * (dogfood #196); same-label repeats stay as separate entries so a multiset
 * pairing sees one dropped copy of a duplicated block.
 */
function visibleBlocks(body: string[]): { label: string; lines: string[] }[] {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  return labelBlocksIn(body, 1, body.length, fenced, visibility)
    .filter((block) => block.lines.some((line) => line.trim() !== ""))
    .map((block) => ({ label: block.label, lines: block.lines }));
}

/**
 * An append must not turn a unique label into a duplicate: `--before` then
 * refuses to target a label that occurs twice, so one "successful" write would
 * make it permanently unaddressable (dogfood #201). Compare occurrence counts
 * before and after; a label already present may not gain a second copy. A
 * brand-new label (count 0→1) is fine, and Q/A dialogue is exempt exactly as
 * W206 exempts it. Returns the refusal text, or "" when the append is safe.
 */
function appendedDuplicate(before: string[], after: string[], idText: string, offset = 0): string {
  const count = (body: string[]) => {
    const map = new Map<string, number[]>();
    for (const { label, line } of bodyLabels(body, 1, body.length)) {
      if (label === "Q" || label === "A") continue;
      const lines = map.get(label) ?? [];
      lines.push(line);
      map.set(label, lines);
    }
    return map;
  };
  const old = count(before);
  for (const [label, lines] of count(after)) {
    const was = old.get(label)?.length ?? 0;
    if (lines.length > Math.max(1, was)) {
      const existing = old.get(label)?.map((line) => `L${line + offset}`).join(", ");
      const added = lines.slice(was).map((line) => `L${line + offset}`).join(", ");
      // A label new in both appended copies has no "existing" part (round 37).
      const where = [existing ? `existing at ${existing}` : "", added ? `new at ${added}` : ""].filter(Boolean).join(", ");
      return `issuemd body: append would create duplicate label **${label}** in #${idText}` +
        `${where ? ` (${where})` : ""}; ` +
        "rename it (e.g. a new label), insert before the existing block with --before **LABEL** (only when the appended text uses a different label), " +
        "or replace the whole body with --body-file\n";
    }
  }
  return "";
}

/**
 * Labels one per line, quoted so a name with a comma, parenthesis, backtick or
 * hash can be copied whole; long lists truncate instead of flooding stderr
 * (dogfood #199/#192). `more` is the command that prints the full list.
 */
function formatLabelChoices(available: string[], more: string, detail?: Map<string, string>): string {
  if (available.length === 0) return "no labels";
  const shown = available.slice(0, 6);
  const lines = [`available (${available.length}):`, ...shown.map((label) => `  **${label}**${detail?.get(label) ?? ""}`)];
  if (available.length > shown.length) lines.push(`  … ${available.length - shown.length} more; all of them (the labels field): ${more}`);
  return lines.join("\n");
}

/**
 * What follows a label miss: with a did-you-mean suggestion only the pointer
 * to the full list (round 38 #199: the error, the hint and this line, at most
 * three lines); without one, the candidates one per line (#192).
 */
function labelMissChoices(suggestion: string, available: string[], more: string, detail?: Map<string, string>): string {
  // The command ends the line and is never wrapped in quotes, so it pastes
  // back into a shell as is (the path is shell-quoted, as describeLock does).
  return suggestion ? `all ${available.length} labels (the labels field): ${more}` : formatLabelChoices(available, more, detail);
}

/**
 * Extra words after the arguments are usually body text typed inline
 * (`body FILE ID --append -- 'note'`); say so instead of printing usage
 * (dogfood #226).
 */
function extraArguments(verb: "body" | "new", extra: string[]): CliResult {
  const shown = extra.slice(0, 3).map((word) => shellQuote(shortenNote(word, 40))).join(" ") + (extra.length > 3 ? " …" : "");
  return err(`issuemd ${verb}: unexpected argument(s) ${shown}; ${verb} takes no inline text. ` +
    "Pass the text with --body-file PATH, or --body-file - to read stdin\n", 2);
}

// ---- body --to-archive / --all-open / --from-archive (round 37 spec §5) ----

/** `**根因**`, `根因：` and `根因` name one label, as for --move-evidence. */
const labelArgument = (raw: string) => labelName(raw.trim().replace(/^\*+|\*+$/g, "").trim());
const thousands = (value: number) => value.toLocaleString("en-US");
const orderText = (order: RoundOrder) => [order.round != null ? `round ${order.round}` : undefined, order.date].filter(Boolean).join(", ");

function cmdBodyArchive(rest: string[], v: Values): CliResult {
  const toArchive = !!v["to-archive"];
  const fromArchive = !!v["from-archive"];
  if (toArchive && fromArchive) return err("issuemd body: --to-archive and --from-archive are mutually exclusive\n", 2);
  if (!toArchive && !fromArchive) return err("issuemd body: --all-open, --keep-latest, --keep and --block apply to --to-archive\n", 2);
  const mode = toArchive ? "--to-archive" : "--from-archive";
  const mixed = ([
    ["body-file", v["body-file"] != null], ["append", !!v.append], ["before", v.before != null],
    ["move-evidence", v["move-evidence"] != null], ["drop-block", v["drop-block"] != null],
    ["from-manifest", v["from-manifest"] != null], ["drop-criteria", !!v["drop-criteria"]], ["allow-archived-drop", !!v["allow-archived-drop"]],
    ["if-plan", v["if-plan"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`issuemd body: ${mode} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`issuemd body: ${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const file = rest[0];
  if (file == null) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;

  if (fromArchive) {
    if (v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null || occurrence != null) {
      return err("issuemd body: --from-archive restores every evidence pointer block of one issue; it takes no --all-open, --keep-latest, --keep, --block or --occurrence\n", 2);
    }
    if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    return bodyFromArchive(file, rest[1]!, v);
  }

  const keep = (v.keep ?? []).map(labelArgument);
  const block = (v.block ?? []).map(labelArgument);
  const allOpen = !!v["all-open"];
  if (allOpen) {
    if (rest.length !== 1) return err("issuemd body: --all-open takes no ID; it runs --keep-latest on every open issue\n", 2);
    if (v["keep-latest"] == null) return err("issuemd body: --all-open needs --keep-latest N\n", 2);
    if (block.length > 0 || occurrence != null) return err("issuemd body: --block and --occurrence name blocks of one issue; they do not combine with --all-open\n", 2);
  } else {
    if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    if ((v["keep-latest"] != null) === (block.length > 0)) {
      return err("issuemd body: --to-archive needs exactly one of --keep-latest N or --block LABEL (repeatable)\n", 2);
    }
  }
  if (keep.length > 0 && v["keep-latest"] == null) return err("issuemd body: --keep applies to --keep-latest\n", 2);
  if (occurrence != null && block.length !== 1) return err("issuemd body: --occurrence applies to a single --block\n", 2);
  let select: EvidenceSelect;
  if (v["keep-latest"] != null) {
    if (!/^\d{1,6}$/.test(v["keep-latest"])) return err(`issuemd body: --keep-latest expects a whole number, got '${v["keep-latest"]}'\n`, 2);
    select = { keepLatest: Number(v["keep-latest"]), keep };
  } else {
    select = { block, ...(occurrence != null ? { occurrence } : {}) };
  }
  return bodyToArchive(file, allOpen ? undefined : rest[1]!, select, v);
}

/**
 * Why the unstamped round blocks of `id` cannot be ordered, described for a
 * message: a pair for each direction when the evidence conflicts (round 38
 * §4.3 rule 2d), else a pair that cannot be compared (spec §15.4).
 */
function unorderedPair(plan: EvidencePlan): string {
  // Only the blocks the ranking had to order (round 38 rule 4): kept
  // may-be-newer blocks and stamped rounds play no part in the failure.
  const blocks = [...(plan.unorderedBlocks ?? [])].sort((a, b) => a.from - b.from);
  const shown = (block: RoundBlock) => `**${block.label}** (L${block.line}, ${orderText(block.order) || "no date or round number"})`;
  const pairs: { forward?: string; reverse?: string; apart?: string } = {};
  for (let a = 0; a < blocks.length; a++) {
    for (let b = a + 1; b < blocks.length; b++) {
      const [x, y] = [blocks[a]!, blocks[b]!];
      if (!comparable(x.order, y.order)) pairs.apart ??= `${shown(x)} and ${shown(y)} cannot be compared`;
      else if (compareRoundOrder(x.order, y.order) < 0) pairs.forward ??= `${shown(x)} before ${shown(y)}`;
      else if (compareRoundOrder(x.order, y.order) > 0) pairs.reverse ??= `${shown(x)} before ${shown(y)}`;
    }
  }
  if (pairs.forward && pairs.reverse) return `${pairs.forward} is in document order but ${pairs.reverse} is reversed`;
  return pairs.apart ?? "its round blocks cannot be ordered";
}

/** Round 38 §4.3: the dry-run's `order:` value for a plan. */
function orderLine(plan: EvidencePlan): string {
  switch (plan.order) {
    case "inferred-forward": return "inferred (document order)";
    case "inferred-reverse": return "inferred (reverse document order)";
    case "unordered": return `unordered (${plan.orderReason ?? "no evidence"})`;
    default: return plan.order ?? "";
  }
}

/** Spec §5.5: one id's preview lines (moves with excerpts, keeps, skips, total). */
function evidencePreview(ledger: ReturnType<typeof parseLedger>, plan: EvidencePlan): string[] {
  const { id } = plan;
  const { blocks, stops, unorderedHeads } = roundBlocks(ledger, id);
  // Round 39 §4.5: with no round block, only review heads that carry no order, there is nothing "parsed".
  const orderShown = blocks.length === 0 && unorderedHeads.length > 0 ? "unordered review heads" : orderLine(plan);
  const out: string[] = plan.order ? [`#${id} order: ${orderShown}`] : [];
  for (const run of plan.runs) {
    for (const block of run.blocks) {
      const text = ledger.lines.slice(block.from, block.to);
      const bytes = Buffer.byteLength(text.join("\n"));
      const order = orderText(block.order);
      out.push(`#${id} move L${block.from + 1}-L${block.to} (${text.length} lines, ${thousands(bytes)} bytes) **${block.label}**${order ? ` [${order}]` : ""}`);
      // First non-blank prose: the text after the label, else the next non-blank line.
      let at = 0;
      let excerpt = text[0]!.replace(/^\s*\*\*.*?\*\*\s*[：:]?\s*/u, "").trim();
      if (excerpt === "") {
        at = text.findIndex((line, index) => index > 0 && line.trim() !== "");
        excerpt = at > 0 ? text[at]!.trim() : "";
      }
      if (excerpt !== "") out.push(`     | ${clip(excerpt, 120)}`);
      const more = at < 0 ? 0 : text.length - at - 1;
      const tail = [
        more > 0 ? `… ${more} more lines` : "",
        block.riding.length > 0 ? `riding labels: ${block.riding.map((label) => `**${label}**`).join(", ")}` : "",
      ].filter(Boolean).join("; ");
      if (tail) out.push(`     | ${tail}`);
    }
  }
  const usedBlocks = new Set<RoundBlock>();
  const usedStops = new Set<number>();
  const where = (label: string, reason: string) => {
    const single = reason === "stop label" ? stops : reason === REVIEW_HEAD_WITHOUT_ORDER ? unorderedHeads : undefined;
    if (single) {
      const found = single.find((candidate) => candidate.label === label && !usedStops.has(candidate.line));
      if (found) {
        usedStops.add(found.line);
        return `L${found.line}`;
      }
    }
    const found = blocks.find((candidate) => candidate.label === label && !usedBlocks.has(candidate));
    if (!found) return "";
    usedBlocks.add(found);
    return found.to - found.from > 1 ? `L${found.from + 1}-L${found.to}` : `L${found.from + 1}`;
  };
  for (const { label, reason } of plan.kept) out.push(`#${id} keep ${where(label, reason)} **${label}** [${reason}]`);
  for (const { label, reason } of plan.skipped) out.push(`#${id} skip ${where(label, reason)} **${label}** [${reason}]`);
  const moving = plan.runs.reduce((count, run) => count + run.blocks.length, 0);
  const bytes = plan.runs.reduce((sum, run) => sum + Buffer.byteLength(run.payload.join("\n")), 0);
  out.push(`#${id} total: move ${moving} blocks in ${plan.runs.length} runs, ${thousands(bytes)} bytes; keep ${plan.kept.length}; skip ${plan.skipped.length}`);
  return out;
}

/** Spec §5.5 `--json` item: runs with each block's full text. */
function evidenceItem(ledger: ReturnType<typeof parseLedger>, plan: EvidencePlan) {
  return {
    id: plan.id,
    runs: plan.runs.map((run: PlannedRun) => ({
      from: run.from + 1, to: run.to, lines: run.payload.length, bytes: Buffer.byteLength(run.payload.join("\n")), sha256: run.sha256,
      blocks: run.blocks.map((block) => ({ label: block.label, order: block.order, riding: block.riding, lines: ledger.lines.slice(block.from, block.to) })),
    })),
    kept: plan.kept,
    skipped: plan.skipped,
    ...(plan.order ? { order: plan.order } : {}),
    ...(plan.orderReason ? { orderReason: plan.orderReason } : {}),
    ...(plan.unordered ? { unordered: true } : {}),
    ...(plan.freed ? { skip: { reason: FREED_REASON, ids: plan.freed } } : {}),
  };
}

/** Aggregate the same items the JSON receipt exposes. */
function evidenceBatch(items: ReturnType<typeof evidenceItem>[]) {
  const totals = { ids: [] as string[], runs: 0, bytes: 0, skipped: 0 };
  let kept = 0;
  for (const item of items) {
    if (item.runs.length > 0) {
      totals.ids.push(item.id);
      totals.runs += item.runs.length;
      for (const run of item.runs) totals.bytes += run.bytes;
    } else if (!item.unordered && !item.skip && item.skipped.length === 0) {
      kept++;
    }
    totals.skipped += item.skipped.length + Number(!!(item.unordered || item.skip));
  }
  const ids = totals.ids.length > 0 ? totals.ids.map((id) => `#${id}`).join(", ") : "no ids";
  const line = `batch: move ${thousands(totals.bytes)} bytes in ${totals.runs} runs from ${ids}; kept ${kept} ids unchanged; skipped ${totals.skipped}\n`;
  return { totals, line };
}

/** The `--json` reason for an id skipped because its move would free reserved ids. */
const FREED_REASON = "would free referenced ids";

/** 1-based marker line of each run's pointer block in the applied candidate, with the payload it replaced. */
function pointerPositions(plans: EvidencePlan[], frames: Map<PlannedRun, FrameInput>): { pointerLine: number; payload: string[] }[] {
  let shift = 0;
  return plans.flatMap((plan) => plan.runs).sort((a, b) => a.from - b.from).map((run) => {
    const pointerLine = run.from + shift + run.pointer.length;
    shift += run.pointer.length - (run.to - run.from);
    return { pointerLine, payload: frames.get(run)!.payload };
  });
}

/**
 * `--keep-latest N` over every open issue (shared by `body --all-open`,
 * `compact --bodies` and `check`'s compaction report): merged rows, unordered
 * ids and ids whose move would free reserved ids (round 37 §15.2) are skipped
 * and named in `notes`; an unordered or freeing id's plan stays in `plans`,
 * with no runs, for its `--json` item. The freed-id check is incremental, in
 * plan order, so the accepted runs together never free an id. `pending`:
 * frames an earlier part of the same run (compact) will publish.
 */
function planAllOpenEvidence(ledger: ReturnType<typeof parseLedger>, file: string, keepLatest: number, keep: string[], pending: FrameInput[] = [], selected?: ReadonlySet<string>):
  { plans: EvidencePlan[]; notes: string[] } | { error: string; code: number } {
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  const bodies = bodyBlocks(ledger);
  for (const row of ledger.rows.open) {
    const single = row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;
    if (!single) {
      if (selected) continue;
      // Only a row with rounds to move has anything to skip (parked item 3).
      const hasRounds = bodies
        .filter((body) => row.ids.some((span) => spanCovers(span, body.id)))
        .some((body) => roundBlocks(ledger, `${body.id.start}${body.id.suffix}`).blocks.length > 0);
      if (hasRounds) notes.push(`#${row.ids.map(spanText).join(", ")} skip: the ids share open row L${row.line}; split it first (issuemd split ${shellQuote(file)} ID)`);
      continue;
    }
    const id = spanText(row.ids[0]!);
    if (selected && !selected.has(id)) continue;
    if (!bodies.some((body) => `${body.id.start}${body.id.suffix}` === id)) continue;
    // Only --keep needs the heads; without it, planEvidenceMove's own scan is enough.
    const heads = new Set(keep.length > 0 ? roundBlocks(ledger, id).blocks.map((block) => block.label) : []);
    for (const label of keep.filter((label) => !heads.has(label))) notes.push(`#${id} note: --keep **${label}** is not a round head here; ignored`);
    const planned = planEvidenceMove(ledger, id, { keepLatest, keep: keep.filter((label) => heads.has(label)) });
    if ("error" in planned) return planned;
    if (planned.unordered) {
      notes.push(`#${id} order: ${orderLine(planned)}`);
      notes.push(`#${id} skip: unordered — ${unorderedPair(planned)}; move its rounds by name: issuemd body ${file} ${id} --to-archive --block LABEL`);
      plans.push(planned);
      continue;
    }
    if (planned.runs.length > 0 || planned.skipped.length > 0 || planned.kept.some(({ reason }) => reason !== "stop label")) plans.push(planned);
  }
  for (const [index, freed] of freeingPlans(ledger, file, plans, pending)) {
    const plan = plans[index]!;
    notes.push(`#${plan.id} skip: moving its older rounds would free ids they reserve by reference (${freed.join(", ")}); ` +
      `they stay in place (issuemd body ${shellQuote(file)} ${plan.id} --to-archive --block LABEL moves the others by name)`);
    plans[index] = { ...plan, runs: [], freed };
  }
  return { plans, notes };
}

/**
 * Which plans (by index) would free reserved ids (round 37 §15.2), with the
 * ids, such that the rest together free none. The common case (nothing is
 * freed) is proved without parsing the candidate when every run stands alone
 * (movesFreeNothing, round 38 §4.4); else one whole-batch check; otherwise the plans whose moved text
 * mentions a freed id are re-checked one by one, in order, on top of the
 * others (all of them, if the others alone still free an id).
 */
function freeingPlans(ledger: ReturnType<typeof parseLedger>, file: string, plans: EvidencePlan[], pending: FrameInput[]): Map<number, string[]> {
  const result = new Map<number, string[]>();
  const moving = plans.flatMap((plan, index) => plan.runs.length > 0 ? [index] : []);
  if (moving.length === 0) return result;
  // The common case, proved without parsing the candidate (§4.4 speed).
  if (movesFreeNothing(ledger, moving.flatMap((index) => plans[index]!.runs.map((run) => ({ ...run, key: plans[index]!.id }))))) return result;
  const base = { frames: [...(archiveForReservations(file).archive?.frames ?? []), ...pending] };
  const state = (indexes: number[]) => ({
    ledger: parseLedger(applyEvidencePlans(ledger.lines, indexes.map((index) => plans[index]!)).join("\n")),
    archive: { frames: [...base.frames, ...indexes.flatMap((index) => plans[index]!.runs.map((run) => ({ kind: "evidence", key: plans[index]!.id, payload: run.payload })))] },
  });
  const all = state(moving);
  const freedAll = freedIdList(ledger, all.ledger, base, all.archive);
  if (freedAll.length === 0) return result;
  const numbers = freedAll.map((entry) => /^#(\S+)$/.exec(entry)?.[1]);
  const mentions = (index: number) => numbers.some((number) => number === undefined ||
    plans[index]!.runs.some((run) => run.payload.some((line) => line.includes(number))));
  let suspects = moving.filter(mentions);
  let accepted = moving.filter((index) => !suspects.includes(index));
  let current = state(accepted);
  if (freedIdList(ledger, current.ledger, base, current.archive).length > 0) {
    suspects = moving;
    accepted = [];
    current = { ledger, archive: base };
  }
  for (const index of suspects) {
    const next = state([...accepted, index]);
    const freed = freedIdList(current.ledger, next.ledger, current.archive, next.archive);
    if (freed.length > 0) {
      result.set(index, freed);
      continue;
    }
    accepted.push(index);
    current = next;
  }
  return result;
}

/**
 * Round 38 §4.4: what `body FILE --all-open --to-archive --keep-latest 1
 * --dry-run` would move, from the same planner, for `check` (CLI path only,
 * spec §8 R10; never a warning). A ledger the planner refuses, or one too
 * broken to plan, reports no candidates.
 */
function compactionReport(ledger: ReturnType<typeof parseLedger>, file: string, probe: () => ReturnType<typeof archiveWriteBlocked>) {
  const report: {
    keepLatest: number; candidates: { id: string; blocks: number; bytes: number; order?: string }[];
    unordered: { id: string; reason: string }[]; skipped: { id: string; reason: string; ids: string[] }[]; bytes: number; blocked?: string;
  } = { keepLatest: 1, candidates: [], unordered: [], skipped: [], bytes: 0 };
  if (unusableLedger(ledger)) return report;
  const all = planAllOpenEvidence(ledger, file, 1, []);
  if ("error" in all) return report;
  for (const plan of all.plans) {
    if (plan.unordered) {
      report.unordered.push({ id: plan.id, reason: plan.orderReason ?? "no evidence" });
      continue;
    }
    // Round 39 §4.5: review heads no ranking can place stay put; name the id.
    if (plan.skipped.some(({ reason }) => reason === REVIEW_HEAD_WITHOUT_ORDER)) {
      report.unordered.push({ id: plan.id, reason: REVIEW_HEAD_WITHOUT_ORDER });
    }
    if (plan.freed) {
      report.skipped.push({ id: plan.id, reason: FREED_REASON, ids: plan.freed });
      continue;
    }
    if (plan.runs.length === 0) continue;
    const bytes = plan.runs.reduce((sum, run) => sum + Buffer.byteLength(run.payload.join("\n")), 0);
    const blocks = plan.runs.reduce((sum, run) => sum + run.blocks.length, 0);
    report.candidates.push({ id: plan.id, blocks, bytes, ...(plan.order ? { order: plan.order } : {}) });
    report.bytes += bytes;
  }
  if (report.candidates.length > 0 && file !== "-") {
    const blocked = probe();
    if (blocked) report.blocked = blocked.reason;
  }
  return report;
}

/**
 * Why an archive write next to `file` would be refused before any planning
 * (the file-level checks commitWithArchive runs: platform, hard links, a
 * missing archive the ledger points into, a damaged or foreign archive), or
 * undefined. Read-only.
 */
function archiveWriteBlocked(file: string, ledger: ReturnType<typeof parseLedger>, siblings?: SiblingScan): { reason: string; archiveMissing: boolean } | undefined {
  if (!archiveWritesSupported()) return { reason: "archive file writes are not supported on this platform", archiveMissing: false };
  try {
    const refused = probeArchive(file, { pointers: reliedPointers(ledger), siblings });
    return refused && { reason: refused.refusal, archiveMissing: refused.archiveMissing === true };
  } catch (error) {
    return { reason: (error as Error).message, archiveMissing: false };
  }
}

/**
 * Every pointer and marker that relies on the archive file, in the shape
 * `prepareArchive` takes: 附录 body/criteria pointers, in-place markers (kept
 * bodies included) and moved close notes (keyed `ID.N`).
 */
function reliedPointers(ledger: ReturnType<typeof parseLedger>): { kind: string; id: string; sha16: string }[] {
  const notePointers = ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=close-note "))
    ? inventoryCloseNotes(ledger).pointers.map(({ key, sha16 }) => ({ kind: "close-note", id: key, sha16 }))
    : [];
  return [...archivedPointers(ledger), ...inPlaceMarkers(ledger), ...notePointers];
}

type ReuseSnapshot = { prepared: PreparedArchive; frames: ParsedArchive["frames"]; claimed: Set<string> };

function reuseSnapshot(path: string, ledger: ReturnType<typeof parseLedger>, includeAll = false): ReuseSnapshot | undefined {
  try {
    // The final prepare still validates all relied-on pointers. Only use this
    // early snapshot for choosing possible reuse and proving the split.
    const prepared = prepareArchive(path);
    if ("refusal" in prepared) return;
    const frames = prepared.current?.parsed.frames ?? [];
    if (!includeAll && !frames.some(({ kind }) => kind === "evidence" || kind === "section")) return;
    return { prepared, frames, claimed: claimedFrameIdentities(ledger, frames) };
  } catch { /* the final prepare reports the original archive failure */ }
  return undefined;
}

function reuseAfter(snapshot: ReuseSnapshot, frames: FrameInput[]): ParsedArchive["frames"] {
  const next = archiveBytesAfter(snapshot.prepared, frames);
  return next ? parseArchive(next).frames : snapshot.frames;
}

function uniqueArchiveClaims(ledger: ReturnType<typeof parseLedger>): boolean {
  const seen = new Set<string>();
  for (const { kind, id, sha16 } of reliedPointers(ledger)) {
    const key = `${kind}\0${id}\0${sha16}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function reuseReport(shas: readonly string[]): string {
  return shas.map(sha => `reused unclaimed frame sha256 ${sha}\n`).join("");
}

type EvidenceCandidate = {
  frames: FrameInput[];
  candidate: string[];
  restored: { pointerLine: number; payload: string[] }[];
  report?: string;
  items: ReturnType<typeof evidenceItem>[];
  reused?: string[];
};

/**
 * Evidence plans applied to `lines` (shared by `body --to-archive` and
 * `compact`): one frame per run, the candidate, where each pointer block
 * lands (for the conservation proof), the preview and the `--json` items.
 */
function planEvidenceCandidate(ledger: ReturnType<typeof parseLedger>, lines: string[], plans: EvidencePlan[], notes: string[], date: string, snapshot?: ReuseSnapshot, allowSplit = true):
  EvidenceCandidate | { error: string; code: number } {
  const logical = plans;
  const fallbackOrRefuse = (problem: string) => allowSplit && plans !== logical
    ? planEvidenceCandidate(ledger, lines, logical, notes, date, snapshot, false)
    : { error: problem, code: 3 as const };
  if (snapshot && allowSplit) plans = reuseEvidenceRuns(ledger, plans, snapshot.frames, snapshot.claimed);
  const frameOf = new Map<PlannedRun, FrameInput>();
  for (const plan of plans) {
    for (const run of plan.runs) {
      const frame: FrameInput = { kind: "evidence", key: plan.id, date, payload: run.payload, label: run.blocks[0]!.label, blocks: run.blocks.length };
      try {
        serializeArchiveFrame(frame);
      } catch (error) {
        return fallbackOrRefuse(`#${plan.id} **${frame.label}** cannot become an archive frame: ${(error as Error).message}`);
      }
      frameOf.set(run, frame);
    }
  }
  const preview = [...plans.flatMap((plan) => plan.unordered || plan.freed ? [] : evidencePreview(ledger, plan)), ...notes];
  const frames = [...frameOf.values()];
  const items = plans.map((plan) => evidenceItem(ledger, plan));
  const reused = [...frameOf.keys()].filter(run => run.reused).map(run => run.sha256);
  const report = (preview.length > 0 ? preview.join("\n") + "\n" : "") + reuseReport(reused) || undefined;
  if (frames.length === 0) return { frames, candidate: lines, restored: [], report, items };
  const candidate = applyEvidencePlans(lines, plans);
  let restored = pointerPositions(plans, frameOf);
  const parsed = structuralView(candidate, ledger.finalNewline);
  const found = new Set(inPlaceMarkers(parsed).filter(({ kind }) => kind === "evidence").map(({ line }) => line));
  if (restored.some(({ pointerLine }) => !found.has(pointerLine))) return fallbackOrRefuse("an evidence pointer would not be readable; nothing moved");
  if (snapshot) {
    const afterFrames = reuseAfter(snapshot, frames);
    const wanted = new Set(restored.map(({ pointerLine }) => pointerLine));
    const readBack: typeof restored = [];
    for (const plan of plans) {
      if (!plan.runs.length) continue;
      const swaps = evidenceSwaps(parsed, plan.id, afterFrames, "compact");
      if ("error" in swaps) return fallbackOrRefuse(swaps.error);
      for (const swap of swaps.swaps) if (wanted.has(swap.marker + 1)) readBack.push({ pointerLine: swap.marker + 1, payload: swap.frame.payload });
    }
    if (readBack.length !== wanted.size || !uniqueArchiveClaims(parsed) || conservationProblem(lines, candidate, readBack)) {
      return fallbackOrRefuse("the proposed evidence pointers do not restore the original bytes");
    }
    restored = readBack;
  }
  return { frames, candidate, restored, report, items, ...(reused.length ? { reused } : {}) };
}

/** Prove the proposed move preserves its source text and reserved IDs. */
function validateEvidenceMove(file: string, loaded: Pick<Loaded, "doc" | "lines">, ledger: ReturnType<typeof parseLedger>, evidence: EvidenceCandidate) {
  const { candidate, restored, frames } = evidence;
  const early = conservationProblem(loaded.lines, candidate, restored);
  if (early) return err(`issuemd body --to-archive: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const reservations = archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`issuemd body --to-archive: moving these rounds out would free ids they reserve by reference (${freed}); nothing written\n`, 3);
  return reservations;
}

type ArchiveAdviceSource = { loaded: Pick<Loaded, "doc" | "lines" | "path">; errors: Diagnostic[] };

/** Bound full-ledger proofs by the number of W201s shown in text and by ledger size. */
function checkBodyAdvice(file: string, ledger: ReturnType<typeof parseLedger>, raw: Buffer, siblings?: SiblingScan) {
  const byteBudget = 3 * 1024 * 1024;
  let remaining = Math.min(3, Math.floor(byteBudget / Math.max(1, raw.length)));
  let source: ArchiveAdviceSource | undefined;
  return (id: string): string => {
    if (remaining <= 0) return trimmedBodyAdvice(file, id);
    remaining--;
    return archiveBodyAdvice(file, id, ledger, () => {
      if (source) return source;
      if (writeBlockReason(raw)) return;
      const path = ledgerFilePath(file);
      const stat = statSync(path);
      if (!stat.isFile()) return;
      const doc = { ...decodeDocument(raw), stat };
      const loaded = { doc, path, lines: ledger.lines };
      source = { loaded, errors: checkParsedLedger(ledger, file).errors };
      return source;
    }, siblings) ?? trimmedBodyAdvice(file, id);
  };
}

function archiveBodyAdvice(
  file: string, id: string, ledger: ReturnType<typeof parseLedger>,
  loadSource: () => ArchiveAdviceSource | undefined, siblings?: SiblingScan,
): string | undefined {
  if (!archiveWritesSupported()) return;
  try {
    // Rank this body's rounds and find its runs before building or checking a replacement ledger.
    const plan = planEvidenceMove(ledger, id, { keepLatest: 1, keep: [] });
    if ("error" in plan || plan.runs.length === 0) return;
    const source = loadSource();
    if (!source) return;
    const { loaded, errors } = source;
    const evidence = planEvidenceCandidate(ledger, loaded.lines, [plan], [], localDate());
    if ("error" in evidence || "code" in validateEvidenceMove(file, loaded, ledger, evidence)) return;
    const { candidate, frames, restored } = evidence;
    const gated = gateArchiveCandidate(file, loaded, errors, candidate, frames);
    if ("code" in gated || conservationProblem(loaded.lines, gated.newLines, restored)) return;
    if (probeArchive(loaded.path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings })) return;
    return `move older rounds out with: issuemd body ${bodyFileArgument(file)} ${id} --to-archive --keep-latest 1 --dry-run`;
  } catch {
    // An advisory must not turn a read or a successful write into a refusal.
    return undefined;
  }
}

/** A relative path beginning with '-' must also survive argument parsing. */
const bodyFileArgument = (file: string) => shellQuote(file.startsWith("-") ? `./${file}` : file);

function trimmedBodyAdvice(file: string, id: string): string {
  return `save the original evidence, then review a trimmed copy with: issuemd body ${bodyFileArgument(file)} ${id} --body-file REVIEWED.md --dry-run`;
}

function withBodyBudget(
  result: CliResult, file: string, before: Loaded, id: string,
  budget: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined,
): CliResult {
  if (result.code !== 0 || !budget || !result.meta) return result;
  const { ledger: candidate, errors } = budget;
  const block = bodyBlocks(candidate).find((entry) => spanText(entry.id) === id);
  if (!block) return result;
  const after = measureBody(candidate.lines, block.line, block.end);
  const { bodyBytes, bodyLines } = effectiveLimits(candidate);
  const limit = { bodyBytes, bodyLines };
  const over = { bodyBytes: Math.max(0, after.bodyBytes - bodyBytes), bodyLines: Math.max(0, after.bodyLines - bodyLines) };
  const dimensions: string[] = [];
  if (over.bodyBytes > 0) dimensions.push(`after ${after.bodyBytes} bytes / limit ${bodyBytes}, over by ${over.bodyBytes}`);
  if (over.bodyLines > 0) dimensions.push(`after ${after.bodyLines} lines / limit ${bodyLines}, over by ${over.bodyLines}`);
  if (dimensions.length === 0) return result;
  const advice = archiveBodyAdvice(file, id, candidate, () => {
    const lines = candidate.lines;
    const text = lines.join("\n") + (candidate.finalNewline ? "\n" : "");
    const doc = { ...before.doc, text, finalNewline: candidate.finalNewline };
    return { loaded: { doc, lines, path: before.path }, errors };
  }) ?? trimmedBodyAdvice(file, id);
  const message = `Issue body exceeds limits: ${dimensions.join("; ")}; ${advice}`;
  return {
    ...result,
    stderr: result.stderr + `W201: #${id} ${message}\n`,
    meta: { ...result.meta, extra: { ...result.meta.extra, wouldExceed: true, after, limit, over } },
  };
}

/** A receipt's id list: the first 10, then `… and N more`; `--json` keeps every id. */
function receiptIds(ids: string[], json: boolean): string {
  if (json || ids.length <= 10) return ids.join(", ");
  return `${ids.slice(0, 10).join(", ")} … and ${ids.length - 10} more`;
}

/**
 * Round 39 §4.5: why `(no changes)` when review heads were skipped for want
 * of order, one line per id, with the by-name command that still moves them.
 */
function reviewHeadsNote(plans: EvidencePlan[], file: string): string {
  return plans.flatMap((plan) => {
    const labels = plan.skipped.filter(({ reason }) => reason === REVIEW_HEAD_WITHOUT_ORDER).map(({ label }) => label);
    const count = labels.length;
    if (count === 0) return [];
    const repeated = new Set(labels).size < count ? " (add --occurrence N for a label that appears more than once)" : "";
    const heads = count === 1 ? "1 review head carries" : `${count} review heads carry`;
    return [`#${plan.id} note: ${heads} no stamp, date or round number, so --keep-latest cannot rank ${count === 1 ? "it" : "them"} and ` +
      `${count === 1 ? "it stays" : "they stay"} in place; move one by name: issuemd body ${shellQuote(file)} ${plan.id} --to-archive --block LABEL${repeated}\n`];
  }).join("");
}

function bodyToArchive(file: string, idText: string | undefined, select: EvidenceSelect, v: Values): CliResult {
  const verb = "issuemd body --to-archive";
  const dry = !!v["dry-run"];
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  if (idText !== undefined) {
    const found = findRow(ledger, idText);
    if (!found) return missingIssue("body", idText);
    if (found.table === "closed") {
      return err(`${verb}: #${idText} is closed; old rounds move out of open bodies only (a closed body is already in ${archiveNameHint(file)} or 附录)\n`, 2);
    }
    const planned = planEvidenceMove(ledger, idText, select);
    if ("error" in planned) return err(`${planned.error}\n`, planned.code);
    if (planned.unordered) {
      const refused = err(`${verb}: #${idText}: order: ${orderLine(planned)} — ${unorderedPair(planned)}; ` +
        `--keep-latest cannot pick the newest. Name the blocks to move instead: issuemd body ${file} ${idText} --to-archive --block LABEL (repeatable)\n`, 3);
      return { ...refused, meta: { id: idText, dryRun: dry, snapshot: loaded.snapshot, warnings: [], order: planned.order!, orderReason: planned.orderReason! } };
    }
    plans.push(planned);
  } else {
    const { keepLatest, keep } = select as { keepLatest: number; keep: string[] };
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep);
    if ("error" in all) return err(`${all.error}; nothing written\n`, all.code);
    plans.push(...all.plans);
    notes.push(...all.notes);
  }

  const snapshot = reuseSnapshot(loaded.path, ledger);
  const evidence = planEvidenceCandidate(ledger, loaded.lines, plans, notes, localDate(), snapshot);
  if ("error" in evidence) return err(`${verb}: ${evidence.error}; nothing written\n`, evidence.code);
  const { frames, report, candidate, restored, items } = evidence;
  const batch = idText === undefined ? evidenceBatch(items) : undefined;
  const batchLine = batch?.line;
  const extra = { items, ...(batch ? { batch: batch.totals } : {}) };
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report, warnings: [], extra, batchLine };
    return { code: 0, stdout: "(no changes)\n", stderr: (report ?? "") + reviewHeadsNote(plans, file) + (dry ? snapshotNote(loaded) : ""), meta };
  }

  const reservations = validateEvidenceMove(file, loaded, ledger, evidence);
  if ("code" in reservations) return reservations;

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const ids = receiptIds(plans.filter((plan) => plan.runs.length > 0).map((plan) => `#${plan.id}`), !!v.json);
  const { result, archive: written, preview: planned } = commitWithArchive(file, loaded, errors, candidate, dry, frames, {
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    report: (report ?? "") + reservations.warning,
    receipt: `${ids}: ${frames.length} evidence run(s) moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `issuemd body: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, _archive, finalLines) => {
      const problem = conservationProblem(lockedLines, finalLines, restored);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, ...(batchLine ? { batchLine } : {}), extra: { ...result.meta.extra, ...extra, ...(archive ? { archive } : {}) } },
  };
}

/**
 * `close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged
 * S)` (round 40 §4, dogfood #235): the id's close-note frames except the
 * newest N move verbatim into `<stem>.archive.md`; one pointer block stays in
 * 附录 and `show` reads them back. N is required (spec §9 item 4).
 */
function closeNotesToArchive(rest: string[], v: Values): CliResult {
  const verb = "issuemd close --notes-to-archive";
  const mixed = ([
    "status", "criteria", "criteria-file", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file",
    "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "if-plan",
  ] as const).filter((name) => v[name] != null && v[name] !== false).map((name) => `--${name}`);
  if (mixed.length > 0) return err(`${verb} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (rest.length > 2) return err(`${verb} takes one ID; for every id use: issuemd compact FILE --close-notes keep-latest=N\n`, 2);
  const file = rest[0];
  const idArg = rest[1];
  if (file == null || idArg == null) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  const keepLatest = closeNotesKeepLatest(v["keep-latest"], `${verb}: needs --keep-latest N`);
  if (typeof keepLatest !== "number") return keepLatest;
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const bad = badIdText("close", idArg);
  if (bad) return bad;
  const dry = !!v["dry-run"];
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idArg);
  if (!found) return missingIssue("close", idArg);
  const plan = planCloseNoteArchive(ledger, [found.id], keepLatest, localDate(), verb);
  if ("error" in plan) return err(`${plan.error}; nothing written\n`, plan.code);
  return commitCloseNoteMoves(file, loaded, errors, ledger, plan, dry, verb, v);
}

/** `--keep-latest N` / `keep-latest=N` for close-note moves: required, a whole number, N ≥ 1. */
function closeNotesKeepLatest(value: string | undefined, missing: string): number | CliResult {
  if (value == null) return err(`${missing} (N ≥ 1): the newest N close notes of each id stay in 附录; there is no default\n`, 2);
  if (!/^\d{1,6}$/.test(value)) return err(`issuemd: --keep-latest expects a whole number, got '${value}'\n`, 2);
  const keepLatest = Number(value);
  if (keepLatest < 1) return err("issuemd: keep-latest 0 would move every close note; N must be at least 1, so the newest note stays in 附录\n", 2);
  return keepLatest;
}

/** Receipt lines for close-note moves: `#1 close notes 1.1, 1.2 → x.archive.md (kept 1.3)`. */
function closeNoteMoveLines(moves: readonly CloseNoteMove[], archiveName: string, dry: boolean): string[] {
  return moves.map(({ id, keys, kept }) => `#${id} close note${keys.length === 1 ? "" : "s"} ${keys.join(", ")} ${dry ? "would move" : "moved"} to ${archiveName} (kept in 附录: ${kept.join(", ")})`);
}

function commitCloseNoteMoves(
  file: string, loaded: Loaded, errors: Diagnostic[], ledger: ReturnType<typeof parseLedger>,
  plan: { candidate: string[]; frames: FrameInput[]; moves: CloseNoteMove[] }, dry: boolean, verb: string, v: Values,
): CliResult {
  const { candidate, frames, moves } = plan;
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), warnings: [], extra: { moved: [] } };
    return { code: 0, stdout: "(no changes)\n", stderr: dry ? snapshotNote(loaded) : "", meta };
  }
  const early = closeNoteMoveProblem(loaded.lines, candidate, frames);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const reservations = archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this move would free ids the notes reserve (${freed}); nothing written\n`, 3);
  const report = closeNoteMoveLines(moves, archiveName, dry).join("\n") + "\n";
  const ids = receiptIds(moves.map(({ id }) => `#${id}`), !!v.json);
  const { result, archive: written, preview } = commitWithArchive(file, loaded, errors, candidate, dry, frames, {
    report: report + reservations.warning,
    receipt: `${ids}: ${frames.length} close note frame(s) moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, _archive, finalLines) => {
      const problem = closeNoteMoveProblem(lockedLines, finalLines, frames);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  return {
    ...result,
    stderr: result.stderr + createdNote(written),
    meta: { ...result.meta, extra: { ...result.meta.extra, moved: moves, ...(archive ? { archive } : {}) } },
  };
}

function bodyFromArchive(file: string, idText: string, v: Values): CliResult {
  const verb = "issuemd body --from-archive";
  const dry = !!v["dry-run"];
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  if (found.table === "closed") {
    return err(`${verb}: #${idText} is closed; its body, pointer blocks included, is in its body frame. ` +
      `Reopen it first (issuemd reopen ${file} ${idText}), then run --from-archive\n`, 2);
  }
  const pointers = inPlaceMarkers(ledger).filter((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody);
  if (pointers.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), warnings: [] };
    return { code: 0, stdout: "(no changes)\n", stderr: dry ? snapshotNote(loaded) : "", meta };
  }
  const read = readArchiveOrProblem(loaded.path);
  if (!read.parsed || read.problem) {
    return err(`${verb}: #${idText} has ${pointers.length} evidence pointer block(s) but ${read.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planEvidenceRestore(ledger, idText, read.parsed.frames);
  if ("error" in restored) return err(`${restored.error}; nothing restored\n`, restored.code);
  return commit(file, loaded, errors, restored.lines, dry, {
    report: `#${idText} restore ${pointers.length} evidence pointer block(s) from ${read.name} (the frames stay there)\n`,
    receipt: `#${idText} evidence restored from ${read.name}`,
    // The restored pointers go; their frames stay and now match ledger text.
    archivedMarkers: { allowDrop: (marker) => marker.kind === "evidence" && marker.id === idText },
  });
}

function cmdBody(rest: string[], v: Values): CliResult {
  if (v["to-archive"] || v["from-archive"] || v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null) {
    return cmdBodyArchive(rest, v);
  }
  if (v["from-manifest"] != null) return cmdBodyFromManifest(rest, v);
  if (v.relabel != null || v.to != null) return bodyRelabel(rest, v);
  if (rest.length > 2) return extraArguments("body", rest.slice(2));
  const file = rest[0];
  const idText = rest[1];
  const moving = v["move-evidence"] != null;
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  if (occurrence != null && v.before == null && v["drop-block"] == null && !moving) {
    return err("issuemd body: --occurrence needs --before, --drop-block or --move-evidence\n", 2);
  }
  if (v["drop-block"] != null) {
    if (moving || v["body-file"] != null || v.append || v.before != null || v["drop-criteria"] || v["allow-archived-drop"]) {
      return err("issuemd body: --drop-block is its own mode; do not combine it with --body-file, --append, --move-evidence, --drop-criteria or --allow-archived-drop\n", 2);
    }
    if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    return bodyDropBlock(file, idText, v);
  }
  // `body FILE ID --append` lacks only its input: name it, as `criteria`
  // and `narrow` do, instead of the five-form usage (#255).
  if (file != null && idText != null && rest.length === 2 && !moving && v.append && v["body-file"] == null) {
    return err("issuemd body: pass --body-file PATH (stdin: --body-file -)\n", 2);
  }
  if (file == null || idText == null || rest.length !== 2 ||
      (moving ? (v.append || v["body-file"] != null) : v["body-file"] == null)) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v.before != null && !v.append) return err("issuemd body: --before applies to --append\n", 2);
  if (v["drop-criteria"] && (v.append || moving)) {
    return err("issuemd body: --drop-criteria only applies to a body replacement (--body-file without --append)\n", 2);
  }
  if (v["allow-archived-drop"] && (v.append || moving)) {
    return err("issuemd body: --allow-archived-drop only applies to a body replacement (--body-file without --append)\n", 2);
  }
  const inputRefusal = checkPreviewInputs(file, "body", v, "body-file");
  if (inputRefusal) return inputRefusal;
  let incoming: string[] = [];
  let originalIncoming: string[] = [];
  if (!moving) {
    const read = readBodyFile(v["body-file"]!, "body");
    if ("code" in read) return read;
    originalIncoming = read.lines;
    incoming = trimBlank(read.lines);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body: #${idText} is closed; a closed issue has no body. ` +
      `To record a review or retest, append a note without reopening: issuemd close ${file} ${idText} --note TEXT (or --note-file PATH|-). ` +
      `To edit the body itself: issuemd reopen ${file} ${idText}, edit, then close again; the default close backs the body up to ${archiveNameHint(file)} ` +
      `(reopen restores it; --keep-body only if you want it inline in 附录)\n`, 2);
  }
  if (moving) {
    // Same label spelling rules as show --label / --before: `**根因**`, `根因：`
    // and `根因` name one label (dogfood #194).
    const requested = labelName(v["move-evidence"]!.trim().replace(/^\*+|\*+$/g, "").trim());
    const pointer = pointerBlockRefusal(ledger, file, idText, requested, "--move-evidence", occurrence);
    if (pointer) return pointer;
    const built = buildMoveEvidence(ledger, idText, requested, occurrence);
    if ("error" in built) {
      const owned = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
      const available = owned ? [...new Set(visibleBlocks(trimBlank(ledger.lines.slice(owned.line, owned.end))).map((block) => block.label))] : [];
      const miss = built.error.startsWith("no visible ") && available.length > 0
        ? `${suggestLabel(requested, available)}\n${labelMissChoices(suggestLabel(requested, available), available, `issuemd show ${shellQuote(file)} ${idText} --json`)}`
        : "";
      return err(`issuemd body --move-evidence: ${built.error}${miss}\n`, built.code);
    }
    const hadW201 = checkParsedLedger(ledger, file).warnings.some(({ code, id }) => code === "W201" && id === idText);
    let remaining: Diagnostic | undefined;
    const result = commit(file, loaded, errors, built.move.lines, !!v["dry-run"], {
      receipt: `#${idText} evidence moved to ${built.move.anchor}`,
      observeCheck(report) { remaining = report.warnings.find(({ code, id }) => code === "W201" && id === idText); },
      validateCandidate(candidate) {
        const refusal = validateMoveEvidence(ledger, candidate, built.move);
        return refusal ? err(`issuemd body --move-evidence: ${refusal}; nothing written\n`, 3) : undefined;
      },
    });
    if (result.code !== 0) return result;
    // Only report W201 when the issue had it: "cleared" on a body that was
    // never over the limit reads as a fix that did not happen (dogfood #194).
    const state = remaining ? `W201 remains active for #${idText}: ${remaining.message}\n` : hadW201 ? `W201 cleared for #${idText}\n` : "";
    return { ...result, stderr: `${result.stderr}${state}` };
  }
  const block = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
  // A hand-written unclosed fence at or before the write hides every heading
  // after it: the body "ends" at EOF, so text lands after `## 附录`, and a
  // hidden `### Issue N:` gets a second one (dogfood #228). Refuse like close.
  const openFence = unclosedFenceBefore(checkParsedLedger(ledger, file).warnings, block ? block.end : bodyInsertLine(ledger, found));
  if (openFence) {
    return err(`issuemd body: an unclosed code fence opens at ${openFence}; everything after it reads as code, so #${idText}'s body ` +
      "cannot be located safely; close the fence first; nothing written\n", 3);
  }
  let lines = loaded.lines;
  let dropReceipt = "";
  let duplicateNotice = "";
  let changedNotice = "";
  let criteriaChanged: { id: string; from: string; to: string }[] = [];
  const bodyWarnings: Diagnostic[] = [];
  let blockDelta = "";
  let blockChange: ReturnType<typeof blockReport>["changes"];
  let stampNote: string | undefined;
  let stampCounts: StampCounts | undefined;
  let relabeled: { from: string; to: string } | undefined;
  if (incoming.length === 0) {
    return commit(file, loaded, errors, lines, !!v["dry-run"]);
  }
  if (block) {
    if (v.append) {
      const currentBody = lines.slice(block.line - 1, block.end);
      const incomingLabels = [...bodyLabels(incoming, 1, incoming.length)];
      // A block that opens with its own bold heading needs no empty parent
      // label: fold that heading into the injected label instead, so the text
      // stays inside a block the reader can address (dogfood #172).
      const firstContent = incoming.findIndex((line) => line.trim() !== "");
      const boldOpen = firstContent >= 0 ? /^ {0,3}\*\*(.+?)\*\*(.*)$/u.exec(incoming[firstContent]!) : null;
      const incomingCriteria = incomingLabels.find(({ label }) => isCriteriaLabel(label));
      if (incomingCriteria) {
        return err(`issuemd body: append contains criteria label **${incomingCriteria.label}** at input L${incomingCriteria.line}; ` +
          "put quoted criteria inside a code fence or replace the body with reviewed criteria\n", 2);
      }
      const currentLabels = [...bodyLabels(currentBody, 1, currentBody.length)];
      const lastLabel = currentLabels.at(-1)?.label;
      const underCriteria = !!lastLabel && isCriteriaLabel(lastLabel);
      // Appended under a criteria block, a colon-less `**X**（…）` is content
      // there (round 39 §12 item 6), so it is folded into the injected label
      // like any other bold heading the reader does not split on.
      const placedLabels = underCriteria
        ? [...bodyLabels(["**验收判据**：", ...incoming], 1, incoming.length + 1)].filter(({ line }) => line > 1).map(({ label, line }) => ({ label, line: line - 1 }))
        : incomingLabels;
      const opensWithLabel = boldOpen != null && placedLabels[0]?.line === firstContent + 1;
      let addition = incoming;
      if (underCriteria && placedLabels[0]?.line !== 1 && !opensWithLabel) {
        const reserved = new Set([...currentLabels, ...incomingLabels].map(({ label }) => label));
        // Dated (round 38 §8 R8): without its stamp the label still reads as
        // a round head, so a lost stamp only weakens the order.
        const dated = `复测记录（${localDate()}）`;
        const reviewLabel = unusedReviewLabel(dated, reserved);
        if (boldOpen) {
          const heading = incoming[firstContent]!.trim();
          addition = [`**${reviewLabel}**：${heading}`, ...incoming.slice(firstContent + 1)];
        } else {
          addition = [`**${reviewLabel}**：`, "", ...incoming];
        }
      }
      // A repeated dated review label is renamed to the next free serial
      // before stamping and the duplicate check (round 41 A3); any other
      // repeated label still falls through to the refusal.
      const firstLabel = [...bodyLabels(addition, 1, addition.length)][0];
      const family = firstLabel ? REVIEW_FAMILY_LABEL.exec(firstLabel.label) : null;
      if (firstLabel && family && currentLabels.some(({ label }) => label === firstLabel.label)) {
        const used = new Set([...currentLabels, ...[...bodyLabels(addition, 1, addition.length)].slice(1)].map(({ label }) => label));
        const renamed = unusedReviewLabel(family[1]!, used);
        const rawLine = addition[firstLabel.line - 1]!;
        if (rawLine.includes(`**${firstLabel.label}**`)) {
          addition = addition.map((line, index) => index === firstLabel.line - 1 ? line.replace(`**${firstLabel.label}**`, `**${renamed}**`) : line);
          relabeled = { from: firstLabel.label, to: renamed };
        }
      }
      const end = bodyContentEnd(lines, block.line, block.end);
      if (v.before != null) {
        const wanted = labelName(v.before.trim().replace(/^\*+|\*+$/g, "").trim());
        const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
        const anchor = ({ label, line }: { label: string; line: number }) =>
          !isSentenceLikeLabel(label) || !!visibleStamp(currentBody[line - 1] ?? "");
        const matches = labels.filter(({ label }) => label === wanted);
        if (matches.length === 0) {
          const available = [...new Set(labels.filter(anchor).map(({ label }) => label))];
          const suggestion = suggestLabel(wanted, available);
          // One line per distinct label in body order: where it is, and which
          // copy to pick when it repeats (round 40 §9, #260).
          const detail = labelListingDetail(labels, block.line, available);
          for (const name of available.filter(isSentenceLikeLabel)) {
            const copies = labels.filter(({ label }) => label === name);
            const choices = copies.flatMap((entry, index) => anchor(entry)
              ? [`L${block.line + entry.line - 1}${copies.length > 1 ? `; --occurrence ${index + 1}` : ""}`] : []);
            detail.set(name, ` (${choices.join(", ")})`);
          }
          const near = available.find((name) => suggestion.includes(`**${name}**`));
          const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, detail);
          const hint = "--before LABEL inserts the new text just before that label" +
            (near && isSentenceLikeLabel(near) ? detail.get(near) : "");
          return err(`issuemd body: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
        }
        if (occurrence != null && occurrence > matches.length) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
        }
        if (matches.length > 1 && occurrence == null) {
          return err(`issuemd body: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => `L${block.line + line - 1}`).join(", ")}); ${occurrenceHint(matches.length)}${renameCopyHint(file, idText, wanted)}\n`, 2);
        }
        const chosen = matches[(occurrence ?? 1) - 1]!;
        // Round 39 #155 (§12 item 1): an unstamped sentence bold is content,
        // not a label, in the read views; inserting before it would split a
        // block mid-prose. A stamped one is a review head and still anchors.
        if (!anchor(chosen)) {
          return err(`issuemd body: '${wanted}' is a sentence, not a label; --before needs a label\n` +
            `labels of #${idText} (the labels field): issuemd show ${shellQuote(file)} ${idText} --json\n`, 2);
        }
        const at = block.line - 1 + chosen.line;
        const candidate = insertBlock(lines, at, addition);
        const candidateLedger = parseLedger(candidate.join("\n"));
        const candidateBlock = bodyBlocks(candidateLedger).find((entry) => `${entry.id.start}${entry.id.suffix}` === idText);
        if (!candidateBlock) return err("issuemd body: could not locate the body after inserting\n", 3);
        const candidateBody = candidate.slice(candidateBlock.line - 1, candidateBlock.end);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the inserted text as its own round.
        const stamped = stampWrittenRound(candidate, { from: candidateBlock.line - 1, to: candidateBlock.end },
          { from: at - 1, to: at - 1 + candidate.length - lines.length }, () => nextStampSeq(ledger, idText, file));
        const stampedBody = stamped.lines.slice(candidateBlock.line - 1, candidateBlock.end);
        const beforeOccurrences = criteriaOccurrences(currentBody);
        const afterOccurrences = criteriaOccurrences(stampedBody);
        const normalized = (occurrences: typeof beforeOccurrences) => occurrences.map(({ label, kind, lines }) => ({ label, kind, lines }));
        const sameCriteria = criteriaTextFromOccurrences(beforeOccurrences) === criteriaTextFromOccurrences(afterOccurrences) &&
          JSON.stringify(normalized(beforeOccurrences)) === JSON.stringify(normalized(afterOccurrences));
        const hints = (body: string[]) => [
          criteriaBoundaryHints(body).map(({ detail }) => detail).sort(),
          criteriaCandidates(body).map(({ line, firstItemLine, reason }) => [reason, body[line - 1], body[firstItemLine - 1]]),
        ];
        if (!sameCriteria || JSON.stringify(hints(currentBody)) !== JSON.stringify(hints(stampedBody))) {
          return err(`issuemd body: --before **${wanted}** would change or obscure criteria for #${idText}; choose another label\n`, 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      } else {
        const candidate = insertBlock(lines, end + 1, addition);
        const candidateBody = candidate.slice(block.line - 1, block.end + candidate.length - lines.length);
        const duplicate = appendedDuplicate(currentBody, candidateBody, idText, block.line - 1);
        if (duplicate) return err(duplicate, 2);
        // Judge the body as it will be written, stamps included (round 41
        // E2): the stamp is what marks the appended text as its own round.
        const stamped = stampWrittenRound(candidate, { from: block.line - 1, to: block.end + candidate.length - lines.length },
          { from: end, to: end + candidate.length - lines.length }, () => nextStampSeq(ledger, idText, file));
        const stampedBody = stamped.lines.slice(block.line - 1, block.end + candidate.length - lines.length);
        const before = criteriaOccurrences(currentBody);
        const after = criteriaOccurrences(stampedBody);
        const previousHints = new Set(criteriaBoundaryHints(currentBody).map(({ line, detail }) => `${line}:${detail}`));
        const newHint = criteriaBoundaryHints(stampedBody).find(({ line, detail }) => !previousHints.has(`${line}:${detail}`));
        if (JSON.stringify(before) !== JSON.stringify(after) || newHint) {
          const where = newHint ? ` at L${block.line + newHint.line - 1}` : "";
          // The first line decides the advice: a sentence-form bold is not a
          // label, so the list after it can continue the criteria (#262).
          const openLabel = boldOpen ? labelName(boldOpen[1]!.trim()) : "";
          const sentence = boldOpen && isSentenceLikeLabel(openLabel)
            ? `the first line '**${openLabel}**' reads as a sentence, not a label, so the list after it could continue the criteria; `
            : "";
          // Already opening with a plain label, "any label" is no way out
          // (round 41 B1 §2): only a review label or --before helps.
          const way = opensWithLabel && !sentence
            ? "start the text with a review label ('**复核记录（YYYY-MM-DD）**：…') "
            : "start the text with a label line ('**复核记录（YYYY-MM-DD）**：…' or any '**名称**：…'), ";
          return err(`issuemd body: append would change or obscure criteria for #${idText}${where}: ${sentence}` +
            way + "or insert it before the criteria with --before 验收判据\n", 2);
        }
        stampNote = stamped.note;
        if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
        lines = stamped.lines;
      }
    } else {
      const current = trimBlank(lines.slice(block.line, block.end));
      // Stamps first (round 38 §8 R7): criteriaLoss, the marker guard and the
      // W280 comparison must see the stamps the tool will write, so a
      // restored stamp is never reported as an edit.
      const reconciled = reconcileStamps(current, incoming);
      incoming = reconciled.lines;
      stampCounts = reconciled;
      // A body-only round trip should preserve the ledger's original spacing.
      if (current.length === incoming.length && current.every((line, index) => line === incoming[index])) {
        return withStampCounts(commit(file, loaded, errors, lines, !!v["dry-run"]), stampCounts);
      }
      // A whole-body rewrite is the only way to edit prose, and it can drop
      // criteria without any structural error: W261 is advisory and does not
      // say whether the criteria were deleted or never written (dogfood #182).
      // Refuse a loss unless the caller opts in with --drop-criteria.
      const loss = criteriaLoss(lines.slice(block.line - 1, block.end), [`### Issue ${idText}: x`, "", ...incoming]);
      const { before, after, lost } = loss;
      // Deleting every criterion turns "closed by criteria" into "never had
      // any": W261 is advisory and cannot tell the two apart (dogfood #182),
      // so the full wipe is a hard refusal. A partial loss is named on stderr
      // and written, as the issue asks; --drop-criteria is the explicit opt-in
      // for the wipe.
      // Only a real loss is refused: a fixture body that never had a criteria
      // block is not "all criteria deleted". A body with an empty label line
      // (`**验收判据**：` with nothing) counts as having none.
      if (lost.length > 0 && before.length > 0 && after.length === 0 && !v["drop-criteria"]) {
        return err(
          `issuemd body: would remove all ${before.length} criteria items for #${idText}: ${shownItems(lost)}. ` +
            "To keep them, include the original **验收判据** block in the new body (issuemd show FILE ID --body-only prints it), " +
            "or edit only the criteria with 'issuemd criteria FILE ID --criteria TEXT'; to delete them on purpose, pass --drop-criteria\n",
          2,
        );
      }
      const heading = lines[block.line - 1]!;
      // Name the visible blocks this rewrite adds, drops or shrinks: a
      // whole-body replacement can delete or cut a `**根因**` block with no
      // structural error and `check` stays green (dogfood #196, #215). Report
      // only (W280); a deliberate trim keeps working, but it is visible.
      // A --drop-criteria wipe names the criteria block in its own receipt
      // (W276), not a second time as a removed block (#257).
      const wiped = lost.length > 0 && after.length === 0;
      const report = blockReport(idText, block.line, [heading, "", ...trimBlank(lines.slice(block.line, block.end))], [heading, "", ...incoming],
        { criteriaWiped: wiped });
      if (lost.length > 0) {
        const blocks = report.wipedCriteria.map((entry) => `**${entry.label}** (${entry.lines} lines, ${entry.bytes} bytes)`).join(", ");
        dropReceipt = wiped
          ? `removed ${lost.length} of ${before.length} criteria items${blocks ? ` with ${blocks}` : ""}`
          : criteriaLossLine(idText, loss).trimEnd();
        bodyWarnings.push(criteriaLossDiagnostic(idText, block.line, loss, wiped));
      }
      changedNotice = criteriaChangedLine(idText, loss);
      criteriaChanged = criteriaChangedJson(idText, loss);
      duplicateNotice = duplicateLabelNotice(idText, [lines[block.line - 1]!, "", ...incoming], block.line - 1);
      lines = removeLines(lines, block.line, block.end - block.line + 1);
      lines = insertBlock(lines, block.line, [heading, "", ...incoming]);
      blockDelta = report.delta + removedTextNotice(idText, report.lost) + report.shrinkNotice;
      blockChange = report.changes;
      bodyWarnings.push(...report.warnings);
    }
  } else {
    const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
    if (!section) return err("issuemd body: the 正文 section is missing\n", 3);
    const at = bodyInsertAt(ledger, found.span, section.line_end);
    // A new body has no stamps to keep: any stamp in it is foreign (§8 R7).
    if (!v.append) {
      const reconciled = reconcileStamps([], originalIncoming);
      originalIncoming = reconciled.lines;
      incoming = trimBlank(originalIncoming);
      stampCounts = reconciled;
    }
    lines = insertBlock(lines, at, [`### Issue ${idText}: ${found.row.summary}`, "", ...originalIncoming]);
    if (v.append) {
      // An append that creates the body writes a round like any append
      // (round 38 §8 R5/R6): copied stamps go, then the tool stamps it.
      const created = bodyBlocks(parseLedger(lines.join("\n"))).find((entry) => spanText(entry.id) === idText);
      if (!created) return err("issuemd body: could not locate the body after inserting\n", 3);
      const stamped = stampWrittenRound(lines, { from: created.line - 1, to: created.end },
        { from: created.line + 1, to: created.end }, () => nextStampSeq(ledger, idText, file));
      stampNote = stamped.note;
      if (stamped.stripped > 0) stampCounts = { restored: 0, dropped: 0, stripped: stamped.stripped };
      lines = stamped.lines;
    }
  }
  const bytes = Buffer.byteLength(incoming.join("\n"));
  const receipt = v.append ? `#${idText} body appended, ${bytes} bytes` : `#${idText} body replaced, ${bytes} bytes`;
  let budgetCandidate: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined;
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt,
    writeWarnings: bodyWarnings,
    archivedMarkers: { allowDrop: !!v["allow-archived-drop"], warn: "--allow-archived-drop" },
    observeCheck(report, candidate) {
      if (report.warnings.some(({ code, id }) => code === "W201" && id === idText)) budgetCandidate = { ledger: candidate, errors: report.errors };
    },
  });
  if (result.code !== 0) return result;
  const aliasHint = criteriaAliasWriteHint(file, lines, idText);
  const roundNote = stampNote ? `note: #${idText} round not stamped: ${stampNote}; its order falls back to the label\n` : "";
  // A preview says what the write would say (round 40 §8, #262).
  const continuation = criteriaCutNote((result.meta?.warnings ?? []).filter(({ code }) => code === "W281"), new Set([idText]));
  const relabelNote = relabeled ? `note: renamed **${relabeled.from}** to **${relabeled.to}** (already used in #${idText})\n` : "";
  const notes = `${relabelNote}${aliasHint}${continuation}${introducedDuplicateNote(result.meta?.warnings, idText)}${blockDelta}${changedNotice}${dropReceipt ? `${dropReceipt}\n` : ""}${duplicateNotice}${roundNote}`;
  const extra = {
    ...(blockChange ? { blocks: blockChange } : {}),
    ...(criteriaChanged.length > 0 ? { criteriaChanged } : {}),
    ...(relabeled ? { relabeled } : {}),
  };
  const tagged = result.meta
    ? { ...result, meta: { ...result.meta, id: idText, ...(Object.keys(extra).length > 0 ? { extra } : {}) } }
    : result;
  const withNotes = notes ? { ...tagged, stderr: tagged.stderr + notes } : tagged;
  return withStampCounts(withBodyBudget(withNotes, file, loaded, idText, budgetCandidate), stampCounts);
}

/**
 * Report a replacement's stamp counts (round 38 §8 R9): `stamps` in --json
 * and one stderr line, only when some count is non-zero; never a warning.
 */
function withStampCounts(result: CliResult, counts: StampCounts | undefined): CliResult {
  const line = counts ? stampCountsLine(counts) : "";
  if (!line || result.code !== 0) return result;
  const stamps = { restored: counts!.restored, dropped: counts!.dropped, stripped: counts!.stripped };
  return {
    ...result,
    stderr: result.stderr + line,
    ...(result.meta ? { meta: { ...result.meta, extra: { ...result.meta.extra, stamps } } } : {}),
  };
}

/**
 * The one executable way to make a repeated label unique (dogfood #216): no
 * verb renames a label, so name the round trip instead of "rename one".
 */
export function renameCopyHint(file: string, id: string, name = "NAME"): string {
  return `rename one with issuemd body ${shellQuote(file)} ${id} --relabel "${name}" --to "NEW" --occurrence N`;
}

/** The duplicate-label exit that needs no rewrite (#201/#216, round 37). */
function occurrenceHint(count: number): string {
  return `pick one copy with --occurrence N (1–${count}), or `;
}

/**
 * `--occurrence N` (round 37, #201/#216): a separate flag rather than a
 * `LABEL#2` suffix, because label text may itself end in `#12` (an issue
 * reference), and a flag never changes how an existing label string parses.
 */
function parseOccurrence(v: Values, verb: string): number | undefined | CliResult {
  if (v.occurrence == null) return undefined;
  if (!/^[1-9]\d{0,5}$/.test(v.occurrence)) return err(`issuemd ${verb}: --occurrence expects a positive integer, got '${v.occurrence}'\n`, 2);
  return Number(v.occurrence);
}

/** stderr note for an anchor whose label key reads as a sentence (round 37 B4). */
function sentenceAnchorNote(label: string, flag: string): string {
  return isSentenceLikeLabel(label)
    ? `note: **${label}** is a sentence, not a label (sentenceLabels); ${flag} still anchors on it\n`
    : "";
}

/** Text a block carries besides its own label line. */
function blockContent(block: { label: string; lines: string[] }): string {
  const [first = "", ...rest] = block.lines;
  const inline = first.replace(/^\s{0,3}\*\*[^*]+\*\*[ \t]*[:：]?/u, "");
  return [inline, ...rest].join("\n").trim();
}

/**
 * The visible blocks plus the unlabelled prose before the first label as a
 * pseudo-block `(preamble)`, so a rewrite that drops the opening paragraph is
 * named like any other block (round 36 review of #215).
 */
const PREAMBLE_BLOCK = "(preamble)";
function contentBlocks(block: string[]): { label: string; lines: string[] }[] {
  const body = block.slice(1);
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const labelled = labelBlocksIn(body, 1, body.length, fenced, visibility);
  const firstLabel = labelled[0]?.line ?? body.length + 1;
  const preamble = body.slice(0, firstLabel - 1);
  const head = preamble.some((line) => line.trim() !== "") ? [{ label: PREAMBLE_BLOCK, lines: preamble }] : [];
  return [...head, ...visibleBlocks(block)];
}

/** One rule for both body paths: which non-empty text a rewrite removes or empties. */
function removedTextNotice(id: string, removed: { label: string; emptied?: true }[]): string {
  const extra = removed.filter((block) => block.emptied || block.label === PREAMBLE_BLOCK);
  return extra.length === 0 ? "" :
    `warning: #${id} loses text in ${extra.map((block) => block.label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${block.label}** (emptied)`).join(", ")}\n`;
}

type TextBlock = { label: string; lines: string[] };
type BlockPair = { before: TextBlock; after: TextBlock; occurrence?: number };
type BlockComparison = { pairs: BlockPair[]; removed: (TextBlock & { occurrence?: number })[]; added: TextBlock[] };

const nonEmptyLines = (block: TextBlock) => block.lines.filter((line) => line.trim() !== "").length;
const trimmedBytes = (block: TextBlock) => Buffer.byteLength(trimBlank(block.lines).join("\n"), "utf8");

/**
 * The one pairing of a body's blocks before and after a rewrite (round 38
 * #215), shared by `body --body-file` and `body --from-manifest`. Blocks pair
 * by label and occurrence: same-label copies with identical text first, then
 * the rest in order. A left-over copy of a *duplicated* label pairs with an
 * unpaired new label that carries the same text, or that numbers it
 * (`复核记录` → `复核记录 2`): renaming one copy of a duplicate is not a
 * removal while another copy remains. A unique label that disappears is
 * still a removal (the manifest's allowRemove gate is unchanged). The
 * `(preamble)` pseudo-block only pairs with itself.
 */
function compareBlocks(before: TextBlock[], after: TextBlock[]): BlockComparison {
  const counts = new Map<string, number>();
  for (const block of before) counts.set(block.label, (counts.get(block.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const occurrences = before.map((block) => {
    const nth = (seen.get(block.label) ?? 0) + 1;
    seen.set(block.label, nth);
    return (counts.get(block.label) ?? 0) > 1 ? nth : undefined;
  });
  const partner: (number | undefined)[] = before.map(() => undefined);
  const taken = new Set<number>();
  const labelsBefore = new Set(before.map((block) => block.label));
  const pass = (accept: (b: TextBlock, a: TextBlock) => boolean) => {
    before.forEach((block, index) => {
      if (partner[index] != null) return;
      const match = after.findIndex((candidate, at) => !taken.has(at) && accept(block, candidate));
      if (match >= 0) { partner[index] = match; taken.add(match); }
    });
  };
  pass((b, a) => a.label === b.label && blockContent(a) === blockContent(b));
  pass((b, a) => a.label === b.label);
  const renamable = (b: TextBlock, a: TextBlock) => (counts.get(b.label) ?? 0) > 1 && b.label !== PREAMBLE_BLOCK &&
    a.label !== PREAMBLE_BLOCK && !labelsBefore.has(a.label);
  pass((b, a) => renamable(b, a) && blockContent(b) !== "" && blockContent(a) === blockContent(b));
  // A numbered rename (`X` -> `X 3`) needs a content tie too (round 38
  // review): the same content, or the before block's first non-empty content
  // line kept as a line. Unrelated content under `X N` is a removal.
  const contentTie = (b: TextBlock, a: TextBlock) => {
    const was = blockContent(b);
    const now = blockContent(a);
    if (was === now) return true;
    const first = was.split("\n").map((text) => text.trim()).find((text) => text !== "");
    return first != null && now.split("\n").some((text) => text.trim() === first);
  };
  pass((b, a) => {
    const key = labelKey(b.label);
    const other = labelKey(a.label);
    return renamable(b, a) && other.startsWith(key) && /^[\s_-]*\d+$/u.test(other.slice(key.length)) && contentTie(b, a);
  });
  const pairs: BlockPair[] = [];
  const removed: BlockComparison["removed"] = [];
  before.forEach((block, index) => {
    const occurrence = occurrences[index];
    const at = partner[index];
    if (at == null) removed.push({ ...block, ...(occurrence != null ? { occurrence } : {}) });
    else pairs.push({ before: block, after: after[at]!, ...(occurrence != null ? { occurrence } : {}) });
  });
  return { pairs, removed, added: after.filter((_, at) => !taken.has(at)) };
}

/**
 * Everything a whole-body rewrite reports about its blocks, from one
 * comparison: the `body blocks: +a -b` line and the `removed non-empty
 * block(s)` line (#196), the `--json` `blocks` field, the non-empty text it
 * removes or empties (the manifest's allowRemove gate, #215 round 36), and one
 * W280 record per block that was removed, emptied or lost non-empty lines
 * (round 38 #215). W280 is reported, never gated.
 */
function blockReport(id: string, line: number, beforeBody: string[], afterBody: string[], { criteriaWiped = false } = {}) {
  const comparison = compareBlocks(contentBlocks(beforeBody), contentBlocks(afterBody));
  const labelled = <T extends TextBlock>(blocks: T[]) => blocks.filter((block) => block.label !== PREAMBLE_BLOCK);
  const removed = labelled(comparison.removed);
  // `body --drop-criteria` reports the wiped criteria blocks in its one
  // criteria receipt and W276 (#257): no second `removed non-empty block` or W280.
  const wipedBlock = (block: TextBlock) => criteriaWiped && block.label !== PREAMBLE_BLOCK && isCriteriaLabel(block.label);
  const added = labelled(comparison.added);
  const renamed = comparison.pairs.filter(({ before, after }) => before.label !== after.label)
    .map(({ before, after }) => ({ from: before.label, to: after.label }));
  const size = (block: TextBlock) => ({ label: block.label, lines: block.lines.length, bytes: Buffer.byteLength(block.lines.join("\n"), "utf8") });
  // The text gate keeps its round-36 meaning: a block whose content is gone.
  const lost: { label: string; lines: number; bytes: number; emptied?: true }[] = [];
  for (const block of comparison.removed) if (blockContent(block) !== "") lost.push(size(block));
  for (const { before, after } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") lost.push({ ...size(before), emptied: true });
  }
  const warnings: Diagnostic[] = [];
  const name = (label: string, occurrence?: number) =>
    `${label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**`}${occurrence != null ? ` (occurrence ${occurrence})` : ""}`;
  const record = (change: "removed" | "emptied" | "shrunk", before: TextBlock, after: TextBlock | undefined, occurrence?: number) => {
    const lines = { before: nonEmptyLines(before), after: after ? nonEmptyLines(after) : 0 };
    const bytes = { before: trimmedBytes(before), after: after ? trimmedBytes(after) : 0 };
    const verb = change === "shrunk" ? "shrank" : change;
    warnings.push({
      code: "W280", id, line,
      message: `${verb} block ${name(before.label, occurrence)}: ${lines.before} → ${lines.after} non-empty lines, ${bytes.before} → ${bytes.after} bytes`,
      label: before.label, ...(occurrence != null ? { occurrence } : {}), change, lines, bytes,
    });
  };
  for (const block of comparison.removed) if (nonEmptyLines(block) > 0 && !wipedBlock(block)) record("removed", block, undefined, block.occurrence);
  const shrunk: string[] = [];
  for (const { before, after, occurrence } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") record("emptied", before, after, occurrence);
    else if (nonEmptyLines(after) < nonEmptyLines(before)) {
      record("shrunk", before, after, occurrence);
      shrunk.push(`${name(before.label, occurrence)} ${nonEmptyLines(before)} → ${nonEmptyLines(after)}`);
    }
  }
  let delta = "";
  if (removed.length > 0 || added.length > 0 || renamed.length > 0) {
    const labels = [...new Set([...removed, ...added].map((block) => block.label))];
    const renames = renamed.map(({ from, to }) => `${from} → ${to}`).join(", ");
    delta = `body blocks: +${added.length} -${removed.length}${labels.length ? ` (${labels.join(", ")})` : ""}${renames ? `; renamed ${renames}` : ""}\n`;
    const named = removed.filter((block) => !wipedBlock(block));
    if (named.length > 0) {
      const names = named.map((block) => `${block.label} (${block.lines.length} lines, ${Buffer.byteLength(block.lines.join("\n"), "utf8")} bytes)`).join("; ");
      delta += `removed non-empty block(s) from this body: ${names}; use --append or edit only that block if this was accidental\n`;
    }
  }
  const shrinkNotice = shrunk.length === 0 ? "" :
    `warning: W280 #${id} blocks shrank (non-empty lines): ${shrunk.slice(0, 3).join(", ")}${shrunk.length > 3 ? `, … ${shrunk.length - 3} more` : ""}\n`;
  const changes = removed.length > 0 || added.length > 0 || renamed.length > 0
    ? { added: added.map((block) => block.label), removed: removed.map(size), ...(renamed.length > 0 ? { renamed } : {}) }
    : undefined;
  const wipedCriteria = removed.filter(wipedBlock).map(size);
  return { delta, changes, added: added.map((block) => block.label), renamed, lost, warnings, shrinkNotice, wipedCriteria };
}

/** Labels that occur more than once among a body's visible blocks. */
function duplicateLabelNotice(id: string, body: string[], offset: number): string {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const seen = new Map<string, number[]>();
  for (const block of labelBlocksIn(body, 1, body.length, fenced, visibility)) {
    seen.set(block.label, [...(seen.get(block.label) ?? []), offset + block.line]);
  }
  return [...seen].filter(([, at]) => at.length > 1).map(([label, at]) =>
    `warning: duplicate label **${label}** in #${id} (${at.map((line) => `L${line}`).join(", ")}); ` +
    "--before, --drop-block and --move-evidence refuse it until one copy is renamed in a body rewrite\n").join("");
}

/**
 * The report lines and W276 for a criteria replacement (criteria, narrow):
 * narrowing is allowed (#140), so a loss is named, never refused (#220).
 */
function criteriaLossReport(id: string, line: number, loss: CriteriaLoss): { report?: string; writeWarnings: Diagnostic[]; extra?: Record<string, unknown> } {
  const counts = loss.before.length !== loss.after.length ? `criteria items: ${loss.before.length} → ${loss.after.length}\n` : "";
  const changed = criteriaChangedLine(id, loss);
  const extra = loss.changed.length > 0 ? { extra: { criteriaChanged: criteriaChangedJson(id, loss) } } : {};
  if (loss.lost.length === 0) return { ...(counts + changed ? { report: counts + changed } : {}), writeWarnings: [], ...extra };
  return { report: counts + changed + criteriaLossLine(id, loss), writeWarnings: [criteriaLossDiagnostic(id, line, loss)], ...extra };
}

type CriteriaLoss = { before: string[]; after: string[]; lost: string[]; changed: { from: string; to: string }[] };

/**
 * Criteria items an edit removes (dogfood #182/#217/#220/#225). Both bodies are
 * full issue blocks (heading first); offsets only shift reported line numbers.
 * Every verb that replaces criteria uses this one comparison.
 *
 * `lost` is only the items with no counterpart (round 37 A2): an item whose
 * text changed while another took its place is a reword, paired with the most
 * similar new item and reported in `changed`, never as a W276 removal. So
 * `lost.length` is exactly how many items the count dropped by.
 */
function criteriaLoss(beforeBlock: string[], afterBlock: string[]): CriteriaLoss {
  const before = criteriaItemsFromOccurrences(criteriaOccurrences(beforeBlock, 0)) ?? [];
  const after = criteriaItemsFromOccurrences(criteriaOccurrences(afterBlock, 0)) ?? [];
  const gone = multisetDifference(before, after);
  const added = multisetDifference(after, before);
  const changed: { from: string; to: string }[] = [];
  // Best pairs first across all candidates, and only above a floor: an
  // unrelated replacement is a removal plus an addition, not a reword.
  const candidates: { from: number; to: number; score: number }[] = [];
  gone.forEach((from, i) => added.forEach((to, j) => {
    const score = textSimilarity(from, to);
    if (score >= REWORD_MIN_SIMILARITY) candidates.push({ from: i, to: j, score });
  }));
  candidates.sort((a, b) => b.score - a.score || a.from - b.from || a.to - b.to);
  const paired = new Set<number>();
  const used = new Set<number>();
  const pairs: { from: number; to: number }[] = [];
  for (const candidate of candidates) {
    if (paired.has(candidate.from) || used.has(candidate.to)) continue;
    paired.add(candidate.from);
    used.add(candidate.to);
    pairs.push(candidate);
  }
  // Keep document order for the reworded pairs.
  pairs.sort((a, b) => a.from - b.from);
  for (const { from, to } of pairs) changed.push({ from: gone[from]!, to: added[to]! });
  return { before, after, lost: gone.filter((_, index) => !paired.has(index)), changed };
}

/** Below this bigram similarity a removed and an added item are not a reword. */
const REWORD_MIN_SIMILARITY = 0.3;

/** Dice coefficient over padded character bigrams; 0 for no overlap, 1 for equal. */
function textSimilarity(a: string, b: string): number {
  const grams = (text: string) => {
    // Pad with start/end markers so one- and two-character CJK items
    // (`乙` → `乙改`) still share a bigram; unrelated text shares none.
    const chars = ["\u0002", ...text.replace(/\s+/g, " ").trim(), "\u0003"];
    const out = new Map<string, number>();
    for (let index = 0; index + 1 < chars.length; index++) {
      const gram = chars[index]! + chars[index + 1]!;
      out.set(gram, (out.get(gram) ?? 0) + 1);
    }
    return { out, total: Math.max(chars.length - 1, 0) };
  };
  const left = grams(a);
  const right = grams(b);
  if (left.total + right.total === 0) return a === b ? 1 : 0;
  let shared = 0;
  for (const [gram, count] of left.out) shared += Math.min(count, right.out.get(gram) ?? 0);
  return (2 * shared) / (left.total + right.total);
}

/** An informational line for reworded items (not a loss; round 37 A2). */
function criteriaChangedLine(id: string, loss: CriteriaLoss): string {
  if (loss.changed.length === 0) return "";
  const shown = loss.changed.slice(0, 3).map(({ from, to }) => `'${clip(from, 60)}' → '${clip(to, 60)}'`).join(", ");
  const n = loss.changed.length;
  return `note: reworded ${n} criteria item${n === 1 ? "" : "s"} for #${id}: ${shown}${n > 3 ? ", …" : ""}\n`;
}

/** The --json form of reworded items: `criteriaChanged: [{id, from, to}]`. */
function criteriaChangedJson(id: string, loss: CriteriaLoss): { id: string; from: string; to: string }[] {
  return loss.changed.map(({ from, to }) => ({ id, from, to }));
}

function shownItems(items: string[]): string {
  return items.slice(0, 3).map((item) => `'${shortenNote(item, 80)}'`).join(", ") + (items.length > 3 ? ", …" : "");
}

function criteriaLossLine(id: string, loss: CriteriaLoss): string {
  return `warning: removed ${loss.lost.length} of ${loss.before.length} criteria items for #${id}: ${shownItems(loss.lost)}\n`;
}

/**
 * The structured form of a criteria loss for the --json `warnings` channel.
 * `check` cannot report this later (it sees one file, not its history), so the
 * write that removes items is the only place to say so (dogfood #225).
 */
function criteriaLossDiagnostic(id: string, line: number, loss: CriteriaLoss, acknowledged = false, optIn = "--drop-criteria"): Diagnostic {
  return {
    code: "W276", id, line,
    message: acknowledged
      ? `removed all ${loss.before.length} criteria items on purpose (${optIn})`
      : `removed ${loss.lost.length} of ${loss.before.length} criteria items (${loss.before.length} → ${loss.after.length})`,
    removed: loss.lost, from: loss.before.length, to: loss.after.length,
  };
}

/**
 * `--move-evidence` / `--drop-block` naming an evidence pointer block (spec
 * §8): the block is a pointer, not evidence; moving or deleting it would
 * strand its frame. Exit 2 and point at --from-archive. With `--occurrence N`
 * only the chosen copy of the label decides (parked item 8): a hand-written
 * block that shares the label is ordinary text.
 */
function pointerBlockRefusal(ledger: ReturnType<typeof parseLedger>, file: string, idText: string, label: string, flag: string, occurrence?: number): CliResult | undefined {
  if (!isPointerLabel(label)) return undefined;
  let chosen: number | undefined;
  if (occurrence !== undefined) {
    const body = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
    if (!body) return undefined;
    const payload = ledger.lines.slice(body.line, body.end);
    const fenced = fencedLines(payload, true);
    const copy = labelBlocksIn(payload, 1, payload.length, fenced, bodyVisibility(payload, fenced)).filter((entry) => entry.label === label)[occurrence - 1];
    // Out of range: the verb itself names the valid range.
    if (!copy) return undefined;
    chosen = body.line + copy.line;
  }
  const pointer = inPlaceMarkers(ledger).find((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody &&
    (chosen === undefined ? (ledger.lines[marker.line - 2] ?? "").startsWith(`**${label}**`) : marker.line - 1 === chosen));
  if (!pointer) return undefined;
  return err(`issuemd body ${flag}: **${label}** at L${pointer.line - 1} is an archive pointer (#${idText} evidence ${pointer.sha16}), not evidence; ` +
    `这是外移指针，用 \`--from-archive\`: put the archived rounds back with 'issuemd body ${file} ${idText} --from-archive', then edit them\n`, 2);
}

/**
 * One line per distinct label for a miss listing: where it is, which are
 * criteria, and `×N, add --occurrence N` when it repeats (round 40 §9, #260).
 */
function labelListingDetail(labels: { label: string; line: number }[], blockLine: number, available: string[]): Map<string, string> {
  const detail = new Map<string, string>();
  for (const name of available) {
    const at = labels.filter(({ label }) => label === name).map(({ line }) => `L${blockLine + line - 1}`);
    detail.set(name, ` (${at.join(", ")})${isCriteriaLabel(name) ? " (criteria)" : ""}` +
      (at.length > 1 ? ` — ×${at.length}, add --occurrence N` : ""));
  }
  return detail;
}

/**
 * `body FILE ID --relabel OLD --to NEW [--occurrence K]` (round 40 §8, #216):
 * rename one label line; every other byte of the ledger is unchanged.
 */
function bodyRelabel(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (v.relabel == null || v.to == null) return err("issuemd body: --relabel OLD and --to NEW go together\n", 2);
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-block"] != null ||
      v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --relabel: it is its own mode; do not combine it with --body-file, --append, --before, --move-evidence, --drop-block, --drop-criteria or --allow-archived-drop\n", 2);
  }
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd body --relabel: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  const wanted = labelArgument(v.relabel);
  const next = v.to.trim();
  if (wanted === "") return err("issuemd body --relabel: OLD is empty\n", 2);
  if (next === "" || next.includes("**") || /[\r\n]/.test(v.to)) {
    return err("issuemd body --relabel: --to NEW must be a single line of text, not empty and without '**'\n", 2);
  }
  if (labelName(next) !== next) {
    return err(`issuemd body --relabel: --to '${next}' ends with a colon; give the name only, the line keeps its own colon\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body --relabel: #${idText} is closed; a closed issue has no body. Reopen it first: issuemd reopen ${file} ${idText}\n`, 2);
  }
  const block = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
  if (!block) return err(`issuemd body --relabel: #${idText} has no body block\n`, 2);
  const pointer = pointerBlockRefusal(ledger, file, idText, wanted, "--relabel", occurrence);
  if (pointer) return pointer;
  const lines = loaded.lines;
  const currentBody = lines.slice(block.line - 1, block.end);
  const labels = [...bodyLabels(currentBody, 1, currentBody.length)];
  const matches = labels.filter(({ label }) => label === wanted);
  const at = (line: number) => `L${block.line + line - 1}`;
  if (matches.length === 0) {
    const available = [...new Set(labels.map(({ label }) => label))];
    const suggestion = suggestLabel(wanted, available);
    const choices = labelMissChoices(suggestion, available, `issuemd show ${shellQuote(file)} ${idText} --json`, labelListingDetail(labels, block.line, available));
    const hint = "--relabel OLD renames one existing label line";
    return err(`issuemd body --relabel: no visible label **${wanted}** in #${idText}${suggestion}\n${suggestion ? `${hint}\n${choices}` : `${choices}\n${hint}`}\n`, 2);
  }
  if (occurrence != null && occurrence > matches.length) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} time${matches.length === 1 ? "" : "s"} in #${idText}; --occurrence ${occurrence} is out of range\n`, 2);
  }
  if (matches.length > 1 && occurrence == null) {
    return err(`issuemd body --relabel: **${wanted}** occurs ${matches.length} times in #${idText} (${matches.map(({ line }) => at(line)).join(", ")}); ${occurrenceHint(matches.length).replace(/, or $/, "")}\n`, 2);
  }
  if (next === wanted) return err(`issuemd body --relabel: **${wanted}** is already named that; nothing to rename\n`, 2);
  const clash = labels.find(({ label }) => label === next);
  if (clash) {
    return err(`issuemd body --relabel: **${next}** is already a label of #${idText} (${at(clash.line)}); pick a name that is not in use\n`, 2);
  }
  if (isCriteriaLabel(wanted) !== isCriteriaLabel(next)) {
    return err(`issuemd body --relabel: **${wanted}** → **${next}** would ${isCriteriaLabel(wanted) ? "turn criteria into plain text" : "make plain text criteria"}; ` +
      `changing which block is the criteria goes through issuemd body ${shellQuote(file)} ${idText} --body-file PATH (review it there)\n`, 2);
  }
  const chosen = matches[(occurrence ?? 1) - 1]!;
  const index = block.line - 1 + chosen.line - 1;
  const changed = relabelLine(lines[index]!, wanted, next);
  if (changed === undefined) {
    return err(`issuemd body --relabel: ${at(chosen.line)} is not a line this verb can rename; use issuemd body ${shellQuote(file)} ${idText} --body-file PATH\n`, 3);
  }
  const candidate = [...lines.slice(0, index), changed, ...lines.slice(index + 1)];
  // The renamed line must read back as exactly this one label with the new name.
  const after = candidate.slice(block.line - 1, block.end);
  const expected = labels.map(({ label, line }) => (line === chosen.line ? { label: next, line } : { label, line }));
  if (JSON.stringify([...bodyLabels(after, 1, after.length)]) !== JSON.stringify(expected)) {
    return err(`issuemd body --relabel: **${next}** would not read back as a label on ${at(chosen.line)}; nothing written\n`, 2);
  }
  return commit(file, loaded, errors, candidate, !!v["dry-run"], {
    receipt: `#${idText} ${at(chosen.line)} relabeled **${wanted}** → **${next}**`,
  });
}

/** `body FILE ID --drop-block LABEL` (round 35, dogfood #196). */
function bodyDropBlock(file: string, idText: string, v: Values): CliResult {
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd body: --drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n" +
      `${replayCommand(runArgv, new Set(), "--dry-run")}\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") return err(`issuemd body: #${idText} is closed; a closed issue has no body\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  const pointer = pointerBlockRefusal(ledger, file, idText, labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim()), "--drop-block", occurrence);
  if (pointer) return pointer;
  const plan = planBlockDrop(ledger, idText, v["drop-block"]!, occurrence, archiveForReservations(file).archive);
  if ("error" in plan) {
    const wanted = labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim());
    const suggestion = plan.candidates?.length ? suggestLabel(wanted, plan.candidates) : "";
    const miss = plan.candidates?.length ? `${suggestion}\n${labelMissChoices(suggestion, plan.candidates, `issuemd show ${shellQuote(file)} ${idText} --json`)}` : "";
    return err(`issuemd body --drop-block: ${plan.error}; nothing written${miss}\n`, plan.code);
  }
  const label = labelName(v["drop-block"]!.trim().replace(/^\*+|\*+$/g, "").trim());
  const kept = plan.removed.filter((line) => line.trim() !== "");
  const bytes = Buffer.byteLength(kept.join("\n"), "utf8");
  const result = commit(file, loaded, errors, plan.lines, !!v["dry-run"], {
    receipt: `dropped **${label}** (${kept.length} lines, ${bytes} bytes) from #${idText}`,
  });
  if (!result.meta) return result;
  return { ...result, meta: {
    ...result.meta, id: idText,
    extra: { blocks: { removed: [{ label, lines: kept.length, bytes }] } },
  } };
}

/**
 * `body FILE --from-manifest MANIFEST (--dry-run | --if-plan TOKEN)`: replace
 * several bodies in one commit (dogfood #159/#161). Every input is captured
 * once, the whole batch is proved against the same snapshot, and a plan token
 * binds the exact bytes that were reviewed. Any failure leaves the file
 * byte-identical.
 */
function cmdBodyFromManifest(rest: string[], v: Values): CliResult {
  const file = rest[0];
  const manifest = v["from-manifest"]!;
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --from-manifest: use the manifest alone (no ID, --body-file, --append, --before, --move-evidence, --drop-criteria, --allow-archived-drop); " +
      "opt in per item with \"dropCriteria\": true or \"allowRemove\": [labels, \"(archived)\"]\n", 2);
  }
  // The plan token binds the ledger bytes, path and every input, which is
  // stronger than a snapshot; accepting --if-unchanged and ignoring it would
  // promise a guard that is not there (dogfood #218).
  if (v["if-unchanged"] != null) {
    return err("issuemd body --from-manifest: --if-unchanged does not apply here; the --if-plan token from --dry-run already binds the reviewed ledger\n", 2);
  }
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (dry === (plan != null)) {
    return err("issuemd body --from-manifest: choose exactly one of --dry-run or --if-plan TOKEN\n", 2);
  }
  if (plan != null && !parsePlanToken(plan)) {
    return err("issuemd body --from-manifest: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  let captured;
  try {
    captured = captureManifest(manifest, file);
  } catch (error) {
    const message = `issuemd body --from-manifest: ${(error as Error).message}\n`;
    const reason = manifestRetryReason(error);
    return reason ? retry(message, reason) : err(message, 2);
  }
  const blocked = writeBlockReason(captured.ledger.bytes);
  // writeBlockReason only treats a bare CR as a line-ending problem when close
  // notes are present; the manifest path refuses it unconditionally.
  if (blocked === "utf8" || blocked === "eol" || captured.ledger.bytes.toString("latin1").includes("\r") && !captured.ledger.bytes.toString("latin1").includes("\r\n")) {
    return err("issuemd body --from-manifest: the ledger is not clean UTF-8 with one line-ending style; normalise it first\n", 2);
  }
  const doc: Document = { ...decodeDocument(captured.ledger.bytes), stat: captured.ledger.stat };
  const lines = doc.text === "" ? [] : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
  const loaded: Loaded = { doc, lines, path: captured.ledger.path, links: 1, snapshot: snapshotOf(joinDocument(lines, doc)) };
  const ledger = parseLedger(joinDocument(lines, doc));
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const { errors, warnings: checked } = checkParsedLedger(ledger, file);

  // Resolve each manifest item to one open, uniquely-owned body block.
  const blocks = bodyBlocks(ledger);
  type Target = { id: string; incoming: string[]; block: (typeof blocks)[number]; dropCriteria: boolean; allowRemove: string[] };
  const targets: Target[] = [];
  const itemStamps = new Map<string, StampCounts>();
  const unchangedViews: Record<string, unknown>[] = [];
  for (const item of captured.items) {
    const ownerRows = [
      ...ledger.rows.open.map((row) => ({ table: "open" as const, row })),
      ...ledger.rows.closed.map((row) => ({ table: "closed" as const, row })),
    ].filter(({ row }) => row.ids.some((span) => spanText(span) === item.id));
    const unreadable = ledger.unreadable.filter((row) => (row.ids ?? []).some((span) => spanText(span) === item.id));
    const owners = ownerRows.length + unreadable.length;
    if (owners !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owners} owners; each id must appear exactly once\n`, 2);
    if (unreadable.length > 0 || ownerRows[0]!.table !== "open") {
      return err(`issuemd body --from-manifest: #${item.id} is not an open issue\n`, 2);
    }
    const owned = blocks.filter((block) => spanText(block.id) === item.id);
    if (owned.length !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owned.length} body blocks; expected exactly one\n`, 2);
    // Same rule as one `body` write (dogfood #228): a block an unclosed fence
    // runs on from ends at EOF, and replacing it would swallow what follows.
    const openFence = unclosedFenceBefore(checked, owned[0]!.end);
    if (openFence) {
      return err(`issuemd body --from-manifest: an unclosed code fence opens at ${openFence}; #${item.id}'s body cannot be located safely; ` +
        "close the fence first; nothing written\n", 3);
    }
    const normalised = normaliseBody(item.bytes.toString("utf8"), "body --from-manifest", `#${item.id}: item file '${basename(item.path)}'`);
    if ("code" in normalised) return normalised;
    // Identical bodies are a no-op; skipping them keeps the original spacing
    // instead of re-normalising it through insertBlock.
    const current = trimBlank(lines.slice(owned[0]!.line, owned[0]!.end));
    // Stamps first (round 38 §8 R7): every check below, and the --if-plan
    // digest of the candidate, sees the reconciled lines.
    const reconciled = reconcileStamps(current, normalised.lines);
    const counts = { restored: reconciled.restored, dropped: reconciled.dropped, stripped: reconciled.stripped };
    if (stampCountsLine(counts)) itemStamps.set(item.id, counts);
    // An item the reconciled text leaves unchanged writes nothing; like a
    // single restore-only replace it still reports its stamp counts, in an
    // items[] entry marked noChanges, so the total stays the items' sum.
    // Round 41 G3: trailing blank lines alone are no change (middle lines stay byte-exact).
    const wanted = trimBlank(reconciled.lines);
    if (current.length === wanted.length && current.every((line, index) => line === wanted[index])) {
      if (itemStamps.has(item.id)) unchangedViews.push({ id: item.id, noChanges: true, stamps: counts });
      continue;
    }
    targets.push({ id: item.id, incoming: reconciled.lines, block: owned[0]!, dropCriteria: !!item.dropCriteria, allowRemove: item.allowRemove ?? [] });
  }
  const totalStamps: StampCounts = { restored: 0, dropped: 0, stripped: 0 };
  for (const counts of itemStamps.values()) {
    totalStamps.restored += counts.restored;
    totalStamps.dropped += counts.dropped;
    totalStamps.stripped += counts.stripped;
  }
  // Overlapping payloads would make the reverse-order splice ambiguous.
  const spans = targets.map((target) => [target.block.line, target.block.end] as const).sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < spans.length; index++) {
    if (spans[index]![0] <= spans[index - 1]![1]) {
      return err("issuemd body --from-manifest: two selected bodies overlap; split the row first\n", 2);
    }
  }

  // Build the candidate by replacing each block's content in reverse order.
  let candidate = [...lines];
  const criteriaReports: string[] = [];
  const blockReports: string[] = [];
  const batchWarnings: Diagnostic[] = [];
  const itemViews: Record<string, unknown>[] = [];
  const refusals: string[] = [];
  for (const target of [...targets].sort((a, b) => b.block.line - a.block.line)) {
    const { block, incoming } = target;
    const heading = candidate[block.line - 1]!;
    const beforeBody = candidate.slice(block.line, block.end);
    // The same criteria rule as one `body --body-file` (dogfood #217): a wipe
    // needs the item's own "dropCriteria": true; a partial loss is named.
    const loss = criteriaLoss([heading, "", ...beforeBody], [heading, "", ...incoming]);
    if (loss.lost.length > 0 && loss.before.length > 0 && loss.after.length === 0 && !target.dropCriteria) {
      refusals.push(`#${target.id} would remove all ${loss.before.length} criteria items for #${target.id}: ${shownItems(loss.lost)}; ` +
        "keep them, or set \"dropCriteria\": true on that item");
    }
    if (loss.before.length !== loss.after.length) criteriaReports.push(`#${target.id} criteria: ${loss.before.length} → ${loss.after.length}`);
    if (loss.lost.length > 0) {
      if (loss.after.length > 0) criteriaReports.push(criteriaLossLine(target.id, loss).trimEnd());
      batchWarnings.push(criteriaLossDiagnostic(target.id, block.line, loss, loss.after.length === 0, "\"dropCriteria\": true"));
    }
    const reworded = criteriaChangedLine(target.id, loss).trimEnd();
    if (reworded) criteriaReports.push(reworded);
    // A batch can drop the newest review round with no structural error
    // (dogfood #215); every removed or emptied non-empty block must be named
    // in the item's "allowRemove". Criteria blocks follow the criteria rule.
    // Shrinks and removals are W280 records as in a single `body --body-file`
    // (round 38): one comparison, reported, never gated beyond allowRemove.
    const blocksReport = blockReport(target.id, block.line, [heading, "", ...beforeBody], [heading, "", ...incoming]);
    const removed = blocksReport.lost;
    batchWarnings.push(...blocksReport.warnings);
    // A pointer block's removal is governed by the marker rule below:
    // "(archived)" covers both the marker and its **外移记录** label.
    const archivedOk = target.allowRemove.includes(ARCHIVED_REMOVE);
    const unlisted = removed.filter(({ label }) => !isCriteriaLabel(label) && !target.allowRemove.includes(label) &&
      !(archivedOk && isPointerLabel(label)));
    if (unlisted.length > 0) {
      refusals.push(`#${target.id} would remove non-empty block(s) ${unlisted.map(({ label, emptied }) => label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**${emptied ? " (emptied)" : ""}`).join(", ")}; ` +
        `list them in that item's "allowRemove" to delete them on purpose`);
    }
    const duplicate = duplicateLabelNotice(target.id, [heading, "", ...incoming], block.line - 1);
    if (duplicate) blockReports.push(duplicate.trimEnd());
    // Name the item on every block line: a batch report mixes several ids.
    const delta = blocksReport.delta.trimEnd();
    if (delta) blockReports.push(delta.split("\n").map((line) => `#${target.id} ${line}`).join("\n"));
    const emptied = removedTextNotice(target.id, removed).trimEnd();
    if (emptied) blockReports.push(emptied);
    if (blocksReport.shrinkNotice) blockReports.push(blocksReport.shrinkNotice.trimEnd());
    itemViews.unshift({
      id: target.id,
      bytes: Buffer.byteLength(incoming.join("\n"), "utf8"),
      blocks: { added: blocksReport.added, removed, ...(blocksReport.renamed.length > 0 ? { renamed: blocksReport.renamed } : {}) },
      criteria: { from: loss.before.length, to: loss.after.length, removed: loss.lost, ...(loss.changed.length > 0 ? { changed: loss.changed } : {}) },
      ...(itemStamps.has(target.id) ? { stamps: itemStamps.get(target.id) } : {}),
    });
    // Same splice as a single `body --body-file`, so a batch and the
    // equivalent serial writes leave identical bytes (separator blank line
    // before the next heading included).
    candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, "", ...incoming]);
  }
  const candidateDoc = parseLedger(joinDocument(candidate, doc));
  // The marker guard (spec §15.6), per item: a dropped evidence pointer needs
  // that item's allowRemove: ["(archived)"]. Checked here as well as in the
  // gate because --dry-run never reaches the gate.
  const archivedAllowed = (marker: LostMarker) => targets.some((target) => target.allowRemove.includes(ARCHIVED_REMOVE) &&
    marker.line > target.block.line && marker.line <= target.block.end);
  const lostMarkers = lostArchiveMarkers(ledger, candidateDoc);
  const unexcused = unexcusedMarkers(lostMarkers, archivedAllowed);
  if (unexcused.length > 0) {
    const refusal = markerLossRefusal(file, unexcused, undefined, ledger);
    return { ...refusal, stderr: refusal.stderr.replace(/^issuemd:/, "issuemd body --from-manifest:") };
  }
  const orphaned = orphanWarning(lostMarkers, 'allowRemove: ["(archived)"]');
  if (orphaned) blockReports.push(orphaned.trimEnd());
  if (refusals.length > 0) {
    return err(`issuemd body --from-manifest: nothing written:\n${refusals.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }

  // Proof 1: everything outside the selected bodies is byte-identical. Remove
  // the selected blocks from both sides and compare what is left.
  const strip = (source: string[], selected: (typeof targets)[number]["block"][]) => {
    const sorted = [...selected].sort((a, b) => b.line - a.line);
    let out = [...source];
    for (const block of sorted) out = [...out.slice(0, block.line - 1), ...out.slice(block.end)];
    return out;
  };
  const oldSelected = targets.map((target) => target.block);
  const newBlocks = bodyBlocks(candidateDoc);
  const newSelected = targets.map((target) => {
    const found = newBlocks.find((block) => spanText(block.id) === target.id);
    if (!found) return undefined;
    return found;
  });
  if (newSelected.some((block) => block == null)) {
    return err("issuemd body --from-manifest: a selected body vanished from the candidate; nothing written\n", 3);
  }
  const oldRemainder = strip(lines, oldSelected);
  const newRemainder = strip(candidate, newSelected as (typeof targets)[number]["block"][]);
  if (JSON.stringify(oldRemainder) !== JSON.stringify(newRemainder)) {
    return err("issuemd body --from-manifest: the batch would change bytes outside the selected bodies; nothing written\n", 3);
  }
  // Proof 2: a selected body must not (re)define a link reference that already
// exists elsewhere in the ledger with a different target — an untouched
// `[x][ref]` elsewhere would then silently follow the new definition. The body
// being replaced does not carry that definition away, so comparing the whole
// document's old/new maps misses it; compare selected-body definitions against
// everything outside the selected bodies.
  const refDefs = (source: string[]) => {
    const map = new Map<string, string>();
    for (const line of source) {
      const match = /^\s{0,3}\[([^\]]+)\]:\s*(\S.*)$/.exec(line);
      if (match) map.set(match[1]!.trim().toLowerCase(), match[2]!.trim());
    }
    return map;
  };
  const outsideRefs = refDefs(oldRemainder);
  for (const target of targets) {
    for (const [name, targetUrl] of refDefs([`### Issue ${target.id}: x`, "", ...target.incoming])) {
      const existing = outsideRefs.get(name);
      if (existing != null && existing !== targetUrl) {
        return err(`issuemd body --from-manifest: #${target.id} retargets link reference [${name}] (already ${existing}); nothing written\n`, 3);
      }
    }
  }
  // Proof 3: no archive (visible, hidden or malformed) changes its framing or payload.
  if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidateDoc) ||
      archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(candidateDoc)) {
    return err("issuemd body --from-manifest: the batch would change a kept-body archive; nothing written\n", 3);
  }

  const token = planTokenFor({
    version: 1,
    ledger: { ...ledgerIdentity(captured.ledger.path), hash: createHash("sha256").update(captured.ledger.bytes).digest("hex") },
    manifest: { path: captured.manifestPath, parent: captured.manifestParentIdentity, hash: createHash("sha256").update(captured.manifestBytes).digest("hex") },
    items: captured.items.map((item) => ({ id: item.id, path: item.path, parent: item.parentIdentity, hash: createHash("sha256").update(item.bytes).digest("hex") })),
    candidate: createHash("sha256").update(joinDocument(terminate(candidate, doc, lines), doc), "utf8").digest("hex"),
    options: { apply: true },
  }, planDate(v), givenPlan(v));
  const report = [
    ...targets.map((target) => `#${target.id} body replaced, ${Buffer.byteLength(target.incoming.join("\n"), "utf8")} bytes`),
    ...criteriaReports,
    ...blockReports.filter(Boolean),
  ].join("\n");

  const unchangedExtra = unchangedViews.length > 0 ? { extra: { items: unchangedViews } } : {};
  if (dry) {
    if (targets.length === 0) {
      return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: loaded.snapshot, diff: "(no changes)", plan: token, warnings: [], ...unchangedExtra } }, totalStamps);
    }
    const diff = unifiedDiff(lines, candidate, file, doc.finalNewline, doc.eol, doc.bom ? "﻿" : "");
    return withStampCounts({
      code: 0,
      stdout: diff || "(no changes)\n",
      stderr: `${report}\nplan: ${token}\nsnapshot: ${loaded.snapshot}\n`,
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", plan: token, report, warnings: batchWarnings, extra: { items: [...itemViews, ...unchangedViews] } },
    }, totalStamps);
  }
  // The plan binds the exact inputs; a mismatch means something changed after
  // review, so refuse with exit 4 (retryable), never write half a batch.
  if (token !== plan) {
    return retry(`issuemd body --from-manifest: the ledger, manifest or a body changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (targets.length === 0) {
    return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [], ...unchangedExtra } }, totalStamps);
  }
  const result = commit(file, loaded, errors, candidate, false, {
    receipt: `body --from-manifest (${targets.length} bodies)`, writeWarnings: batchWarnings, archivedMarkers: { allowDrop: archivedAllowed },
  });
  if (result.code !== 0) return result;
  const tagged = result.meta ? { ...result, meta: { ...result.meta, report, extra: { items: [...itemViews, ...unchangedViews] } } } : result;
  return withStampCounts({ ...tagged, stderr: result.stderr + (report ? `${report}\n` : "") }, totalStamps);
}

function cmdCriteria(rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file != null && idText != null && rest.length === 2) {
    const inputRefusal = checkPreviewInputs(file, "criteria", v, "criteria-file");
    if (inputRefusal) return inputRefusal;
  }
  const input = criteriaInput(v, "criteria");
  if ("code" in input) return input;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.criteria.usage}\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("criteria", idText);
  const refused = perIdRefusal("criteria", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd criteria: #${idText} is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell\n`, 2);
  }
  const bodies = bodyBlocks(ledger).filter(({ id }) => spanText(id) === idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd criteria: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }
  const block = bodies[0]!;
  const edit = editOpenCriteria(loaded.lines.slice(block.line - 1, block.end), input.lines, block.line - 1);
  if ("error" in edit) return err(`issuemd criteria: #${idText} ${edit.error}\n`, 2);
  const lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
  const loss = criteriaLoss(loaded.lines.slice(block.line - 1, block.end), edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const report = (input.note ?? "") + (lossReport.report ?? "");
  return commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt: `#${idText} acceptance criteria updated`,
    preserveTrailingBlanks: true,
    ...lossReport,
    ...(report ? { report } : {}),
  });
}

/** The --if-plan token being applied, parsed (each plan verb refuses a malformed one first). */
function givenPlan(v: Values): ParsedPlanToken | undefined {
  return v["if-plan"] != null ? parsePlanToken(v["if-plan"]) : undefined;
}

/**
 * The date a plan verb writes into the frames it writes itself (round 39
 * §5.1, §12 item 7): the preview's date carried by a v2 --if-plan token, so
 * the candidate (and its hash) is the one that was reviewed; today
 * otherwise. --if-unchanged paths never call this: they date with today.
 */
function planDate(v: Values): string {
  const given = givenPlan(v);
  return given?.version === 2 ? given.date : localDate();
}

function localDate(): string {
  // Test hook (round 36 T10): pin the date so crash-and-retry runs compare
  // byte for byte. Inert unless ISSUEMD_TEST_HOOKS=1.
  const pinned = process.env.ISSUEMD_TEST_HOOKS === "1" ? process.env.ISSUEMD_TEST_DATE : undefined;
  if (pinned && /^\d{4}-\d{2}-\d{2}$/.test(pinned)) return pinned;
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The next round-stamp number for `id` (round 38 spec §8 R3, §9 Q6): one more
 * than every stamp on a rendered line of the open body, of the in-ledger
 * evidence frames `--move-evidence` wrote (`### Evidence from Issue #ID` in
 * 附录), and — only when the id has an archive pointer — of the archive
 * file's body and evidence frames for the id. A missing archive file adds
 * nothing; one that exists but cannot be read or parsed means the number
 * cannot be proven not to repeat, so the round is not stamped (`skip`).
 */
export function nextStampSeq(ledger: ReturnType<typeof parseLedger>, id: string, file: string): { seq: number } | { skip: string } {
  const lines = ledger.lines;
  let max = 0;
  for (const block of bodyBlocks(ledger).filter((candidate) => spanText(candidate.id) === id)) {
    max = Math.max(max, maxStampSeq(lines.slice(block.line - 1, block.end)));
  }
  const appendices = discoverArchives(ledger).appendices;
  const inAppendix = (line: number) => appendices.some(({ line_start, line_end }) => line > line_start && line <= line_end);
  for (const section of ledger.sections) {
    if (section.level !== 3 || section.title !== `Evidence from Issue #${id}` || !inAppendix(section.line_start)) continue;
    const own = lines.slice(section.line_start, section.line_end);
    const open = own.findIndex((line) => /^(?:~{3,}|`{3,})[ \t]*$/u.test(line));
    if (open < 0) continue;
    const fence = own[open]!.trim();
    const close = own.findIndex((line, at) => at > open && line.trim() === fence);
    max = Math.max(max, maxStampSeq(own.slice(open + 1, close < 0 ? own.length : close)));
  }
  const pointed = archivedPointers(ledger).some((marker) => marker.kind === "body" && marker.id === id) ||
    inPlaceMarkers(ledger).some((marker) => marker.kind === "evidence" && marker.id === id && !marker.inKeptBody);
  if (!pointed) return { seq: max + 1 };
  const archive = readArchiveFor(file);
  if (archive.missing) return { seq: max + 1 };
  const name = archive.name ? `'${archive.name}'` : "the archive file";
  if (archive.problem || !archive.parsed) return { skip: `${name}: ${archive.problem ?? "unreadable"}` };
  if (archive.parsed.problems.length > 0 || archive.parsed.tornTail != null) {
    const first = archive.parsed.problems[0];
    return { skip: `${name} does not parse${first ? ` (L${first.line}: ${first.message})` : archive.parsed.tornTail != null ? ` (incomplete tail at L${archive.parsed.tornTail})` : ""}` };
  }
  for (const frame of archive.parsed.frames) {
    if (frame.key === id && (frame.kind === "body" || frame.kind === "evidence")) max = Math.max(max, maxStampSeq(frame.payload));
  }
  return { seq: max + 1 };
}

/**
 * Stamp the round an append or note wrote (round 38 spec §8 R5/R6, §9 Q1):
 * every visible stamp the written text brought is stripped first (only the
 * tool writes stamps). Then the written labels on candidate lines [from, to)
 * (0-based) are read in order, skipping stop labels: if the first other label
 * is a continuation, the write continues the current round and nothing is
 * stamped; otherwise that label gets the stamp, and so does every later
 * round-class label of the same write. Labels are read with the fence and
 * comment masks of the candidate body. A line `stampLine` refuses keeps its
 * bytes and is named in `note`. `next` is asked only when there is a line to
 * stamp, so a plain continuation never reads the archive file.
 */
function stampWrittenRound(
  candidate: string[],
  body: { from: number; to: number },
  written: { from: number; to: number },
  next: () => { seq: number } | { skip: string },
): { lines: string[]; note?: string; stripped: number } {
  const cleaned = stripVisibleStamps(candidate.slice(body.from, body.to), written.from - body.from, written.to - body.from);
  const stripped = cleaned.stripped;
  const bodyLines = cleaned.lines;
  const unstamped = [...candidate.slice(0, body.from), ...bodyLines, ...candidate.slice(body.to)];
  const fenced = fencedLines(bodyLines, true);
  const visibility = bodyVisibility(bodyLines, fenced);
  const targets: number[] = [];
  let opened = false;
  for (const { label, line } of bodyLabels(bodyLines, 1, bodyLines.length, fenced, visibility)) {
    const at = body.from + line - 1;
    if (at < written.from || at >= written.to) continue;
    const base = classifyLabel(label, false);
    if (base === "stop") continue;
    if (!opened) {
      opened = true;
      if (base === "continue") break;
      targets.push(at);
    } else if (base === "round") {
      targets.push(at);
    }
  }
  if (targets.length === 0) return { lines: unstamped, stripped };
  const seq = next();
  if ("skip" in seq) return { lines: unstamped, note: seq.skip, stripped };
  const date = localDate();
  const lines = [...unstamped];
  let note: string | undefined;
  for (const at of targets) {
    const stamp = { seq: seq.seq, date };
    const refused = stampRefusal(lines[at]!, stamp);
    if (refused) {
      note ??= stamp.seq > MAX_STAMP_SEQ ? refused : `the label line ${refused}`;
      continue;
    }
    lines[at] = stampLine(lines[at]!, stamp)!;
  }
  return { lines, stripped, ...(note ? { note } : {}) };
}

/** `**复核记录（date）**`, with ` 2`, ` 3` on a clash (round 38 §9 Q5). */
function unusedReviewLabel(base: string, used: ReadonlySet<string>): string {
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
  return name;
}

/** A dated review-family label, optionally with its ` N` serial (round 41 A3). */
const REVIEW_FAMILY_LABEL = /^((?:复核|复测|复跑)记录（\d{4}-\d{2}-\d{2}）)(?: \d+)?$/u;

/**
 * One atomic semantic edit for an open issue: narrow the criteria, optionally
 * move it to another open status, and leave a dated review note before the
 * criteria block (dogfood #140).
 */
function cmdNarrow(rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.narrow.usage}\n`, 2);
  }
  if (v.note != null && v["note-file"] != null) return err("issuemd narrow: choose --note or --note-file\n", 2);
  const inputRefusal = checkPreviewInputs(file, "narrow", v, "criteria-file", "note-file");
  if (inputRefusal) return inputRefusal;
  const input = criteriaInput(v, "narrow");
  if ("code" in input) return input;
  let noteLines: string[] = [];
  if (v.note != null) {
    if (/[\r\n]/.test(v.note)) return err("issuemd narrow: --note must be one line; use --note-file for more\n", 2);
    if (v.note.trim() !== "") noteLines = [v.note.trim()];
  } else if (v["note-file"] != null) {
    const read = readBodyFile(v["note-file"], "narrow", "note-file");
    if ("code" in read) return read;
    noteLines = trimBlank(read.lines);
  }
  // A note is a paragraph; a leading `**复核记录**：` label is allowed (SKILL
  // recommends it), but an inner label or a heading would split the block
  // (dogfood #170). Only line 1 may be a label, and it must be a review label.
  // A heading or comment delimiter is refused anywhere; an inner label only
  // after line 1. Name the offending line: "may not contain labels" without a
  // line made authors bisect the file (dogfood #184).
  for (let index = 0; index < noteLines.length; index++) {
    const line = noteLines[index]!;
    const label = index > 0 ? [...bodyLabels([line], 1, 1)][0]?.label : undefined;
    const kind = label ? `a **${label}** label` : /^ {0,3}#{1,2}(?:\s|$)/.test(line) ? "a heading" : /<!--|-->/.test(line) ? "an HTML comment delimiter" : undefined;
    if (kind) {
      const snippet = line.trim().slice(0, 40);
      return err(`issuemd narrow: --note has ${kind} at input L${index + 1}: '${snippet}'; only its first line may be a **label**\n`, 2);
    }
  }
  // A criteria-shaped label would create a competing criteria block; only a
  // review-style label may open a note.
  const firstNoteLabel = noteLines.length > 0 ? [...bodyLabels([noteLines[0]!], 1, 1)][0] : undefined;
  if (firstNoteLabel && isCriteriaLabel(firstNoteLabel.label)) {
    return err(`issuemd narrow: --note may not open with the criteria label **${firstNoteLabel.label}**; use a review label such as **复核记录**\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("narrow", idText);
  const refused = perIdRefusal("narrow", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd narrow: #${idText} is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell\n`, 2);
  }
  if (v.status != null && statusCategory(v.status) !== "open") {
    return err("issuemd narrow: --status must be an open status; use close for a closed status\n", 2);
  }
  const bodies = bodyBlocks(ledger).filter(({ id }) => spanText(id) === idText);
  const owners = [...ledger.rows.open, ...ledger.rows.closed].filter(({ ids }) => ids.some((span) =>
    span.suffix === found.span.suffix && span.start <= found.span.start && found.span.start <= span.end));
  if (bodies.length !== 1 || owners.length !== 1 || unreadableHolding(ledger, idText)) {
    return err(`issuemd narrow: #${idText} needs one unambiguous open row and its own body\n`, 2);
  }

  const block = bodies[0]!;
  const edit = editOpenCriteria(loaded.lines.slice(block.line - 1, block.end), input.lines, block.line - 1);
  if ("error" in edit) return err(`issuemd narrow: #${idText} ${edit.error}\n`, 2);
  let lines = [...loaded.lines.slice(0, block.line - 1), ...edit.body, ...loaded.lines.slice(block.end)];
  const loss = criteriaLoss(loaded.lines.slice(block.line - 1, block.end), edit.body);
  const lossReport = withBackslashPipeNote(idText, loss.after, criteriaLossReport(idText, block.line, loss));
  const editedLedger = parseLedger(lines.join("\n"));
  const editedBlock = bodyBlocks(editedLedger).find(({ id }) => spanText(id) === idText);
  const editedBody = editedBlock ? lines.slice(editedBlock.line - 1, editedBlock.end) : [];
  const criteriaLine = editedBlock
    ? [...bodyLabels(editedBody, 1, editedBody.length)].find(({ label }) => label === "验收判据")?.line
    : undefined;
  const changes = [criteriaLine ? `criteria replaced at L${editedBlock!.line - 1 + criteriaLine}` : "criteria replaced"];

  let stampNote = "";
  if (noteLines.length > 0) {
    const intermediate = parseLedger(lines.join("\n"));
    const bodyBlock = bodyBlocks(intermediate).find(({ id }) => spanText(id) === idText);
    if (!bodyBlock) return err("issuemd narrow: could not locate the body after the criteria edit\n", 3);
    const bodyLines = lines.slice(bodyBlock.line - 1, bodyBlock.end);
    const labels = [...bodyLabels(bodyLines, 1, bodyLines.length)];
    const canonical = labels.find(({ label }) => label === "验收判据");
    if (!canonical) return err("issuemd narrow: the criteria edit produced no **验收判据** block\n", 3);
    const used = labels.map((entry) => entry.label);
    let label: string;
    let note: string[];
    const authorLabel = firstNoteLabel?.label;
    if (authorLabel) {
      // Keep the author's label; rename only when it collides with an
      // existing one, and never add a second date (dogfood #170).
      label = used.includes(authorLabel) ? unusedReviewLabel(`复核记录（${localDate()}）`, new Set(used)) : authorLabel;
      note = [`**${label}**：${noteLines[0]!.replace(/^ {0,3}\*\*[^*]+\*\*[ \t]*[:：]?[ \t]*/u, "")}`, ...noteLines.slice(1)];
    } else {
      // The label carries the date now; the note text stays as written.
      label = unusedReviewLabel(`复核记录（${localDate()}）`, new Set(used));
      note = [`**${label}**：${noteLines[0]}`, ...noteLines.slice(1)];
    }
    const at = bodyBlock.line - 1 + canonical.line;
    const inserted = insertBlock(lines, at, note);
    const grown = inserted.length - lines.length;
    const stamped = stampWrittenRound(inserted, { from: bodyBlock.line - 1, to: bodyBlock.end + grown },
      { from: at - 1, to: at - 1 + grown }, () => nextStampSeq(ledger, idText, file));
    if (stamped.note) stampNote = `note: #${idText} round not stamped: ${stamped.note}; its order falls back to the label\n`;
    lines = stamped.lines;
    changes.push(`note inserted at L${at} as **${label}**${authorLabel ? " (author label)" : ""}`);
  }

  if (v.status != null && v.status !== found.row.status) {
    const intermediate = parseLedger(lines.join("\n"));
    const row = findRow(intermediate, idText);
    if (!row) return err("issuemd narrow: could not locate the row after editing\n", 3);
    lines[row.row.line - 1] = replaceCell(lines[row.row.line - 1]!, 1, v.status);
    changes.push(`status ${found.row.status} → ${v.status}`);
  }

  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt: `#${idText} narrowed`,
    report: `${input.note ?? ""}${changes.join("\n")}\n${lossReport.report ?? ""}`,
    writeWarnings: lossReport.writeWarnings,
    ...(lossReport.extra ? { extra: lossReport.extra } : {}),
    validateCandidate(candidate) {
      const view = viewIssue(candidate, idText);
      if (!view) return err(`issuemd narrow: the edited ledger no longer has #${idText}\n`, 3);
      // The read view reports the promoted criteria; compare item by item so a
      // list block is checked as a list, not as one folded line.
      const expected = criteriaItemsFromBlock(["**验收判据**", ...input.lines]);
      const landed = view.criteriaItems ?? (view.criteria == null ? [] : [view.criteria]);
      const normalize = (items: string[]) => items.map((item) => item.replace(/\s+/g, " ").trim());
      if (JSON.stringify(normalize(landed)) !== JSON.stringify(normalize(expected))) {
        return err(`issuemd narrow: the edit did not land as the criteria items given; nothing written\n`, 3);
      }
      const baseline = checkParsedLedger(ledger, file);
      const after = checkParsedLedger(candidate, file);
      // Compare counts per code: a second W264 beside a pre-existing one is
      // still new damage even though the code was already present.
      const keys = ["W268", "W264", "W206", "W261", "W275"];
      const count = (report: typeof baseline, code: string) =>
        report.warnings.filter((warning) => warning.id === idText && warning.code === code).length;
      const introduced = keys.filter((code) => count(after, code) > count(baseline, code));
      if (introduced.length > 0) {
        return err(`issuemd narrow: refusing to write; the edit introduces ${introduced.join(", ")} for #${idText}\n`, 2);
      }
      return undefined;
    },
  });
  return result.code === 0 && stampNote ? { ...result, stderr: result.stderr + stampNote } : result;
}

/** Change one row's priority; the only row field that had no verb (dogfood #30). */
function cmdPriority(rest: string[], v: Values): CliResult {
  if (rest.length > 3) return cmdCellBatch("priority", rest, v);
  const [file, idText, next] = rest;
  if (file == null || idText == null || next == null || rest.length !== 3) {
    return err(`usage: ${COMMANDS.priority.usage}\n`, 2);
  }
  if (!PRIORITIES.includes(next)) {
    const hint = parseId(next) ? " (the last argument is the value)" : "";
    return err(`issuemd priority: expected one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${next}'${hint}\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors, warnings } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("priority", idText);
  const refused = perIdRefusal("priority", idText, found);
  if (refused) return refused;
  const lines = [...loaded.lines];
  lines[found.row.line - 1] = replaceCell(lines[found.row.line - 1]!, 2, next);
  return commit(file, loaded, errors, lines, !!v["dry-run"], {
    baselineWarnings: { parsed: ledger, warnings },
    receipt: `#${idText} priority ${found.row.priority || "(none)"} → ${next || "(none)"}`,
  });
}

/**
 * `list --json --with-body` returns what a batch reader needs: body.content
 * (ready for `body --body-file -`) and criteriaItems. The other show --json
 * views repeat the same Markdown up to four times (dogfood #223: 3.6–4× the
 * ledger), so they are opt-in with --fields.
 */
function compactWithBody(listed: ListedIssue, fields: Set<string>): ListedIssue {
  const issue = withJsonBody(listed);
  if (fields.has("all")) return issue;
  const out = { ...issue } as ListedIssue & Record<string, unknown>;
  if (!fields.has("labels")) delete out.labels;
  if (!fields.has("labelBlocks")) delete out.labelBlocks;
  if (!fields.has("labels") && !fields.has("labelBlocks")) delete out.sentenceLabels;
  if (!fields.has("criteriaBlocks")) delete out.criteriaBlocks;
  if (!fields.has("preamble")) { delete out.preamble; delete out.preambleLines; }
  if (out.body && !fields.has("bodyText")) {
    const { text: _text, ...rest } = out.body as { text?: string } & Record<string, unknown>;
    out.body = rest as ListedIssue["body"];
  }
  return out;
}

/**
 * `unlock FILE (--dry-run | --confirm)`: clear a leftover writer lock only
 * when it is a regular file written on this host, its pid is gone, it is old
 * enough, and its bytes are unchanged right before removal (dogfood #222).
 * A waiting writer reclaims a lock that passes these same checks by itself
 * (round 38 #222, `reclaimStaleLock`); `unlock` remains for the rest.
 */
function cmdUnlock(rest: string[], v: Values): CliResult {
  const [file] = rest;
  if (file == null || rest.length !== 1 || !!v["dry-run"] === !!v.confirm) return err(`usage: ${COMMANDS.unlock.usage}\n`, 2);
  // A mistyped FILE must not read as "nothing to unlock".
  if (!existsSync(file)) return err(`issuemd unlock: no such ledger '${file}'\n`, 1);
  const info = readLock(file);
  const legacy = !!v.legacy;
  if (legacy && info.kind === "file" && !info.legacy) {
    return err("issuemd unlock: --legacy only applies to a pid-only lock (this one records a host); run unlock without --legacy\n", 2);
  }
  const checks = legacy ? legacyUnlockChecks(info) : unlockChecks(info);
  const passed = checks.every((check) => check.ok);
  const lines = info.kind === "missing" ? [`no lock for ${file}`] : [
    `lock ${info.path}`,
    ...(info.raw != null ? info.raw.trimEnd().split("\n").map((line) => `  | ${line}`) : []),
    ...checks.map((check) => `${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}`),
  ];
  const envelope = (code: number, removed: boolean, detail?: RetryMeta) => v.json
    ? {
      code,
      stdout: JSON.stringify({
        ok: code === 0, code, command: "unlock", lock: { ...info, raw: undefined }, checks, removed,
        dryRun: !!v["dry-run"], ...(legacy ? { legacy: true } : {}),
        ...(code === 0 ? { receipt: unlockReceipt(file, info.kind !== "missing", !!v["dry-run"]) } : {}),
        ...(detail ? { reason: detail.reason, snapshot: detail.snapshot } : {}),
      }) + "\n",
      stderr: code === 0 ? "" : lines.join("\n") + "\n",
    }
    : undefined;
  const retryUnlock = (message: string) => {
    const refusal = retry(message, "lock-lost");
    return envelope(refusal.code, false, refusal.meta?.retry) ?? refusal;
  };
  if (info.kind === "missing") return envelope(0, false) ?? ok("(no changes)\n");
  if (!passed) {
    // A pid-only lock (older build) has its own opt-in; name it and its
    // conditions instead of sending the user to `rm` (round 37 B3).
    const legacyHint = !legacy && info.legacy
      ? "This is a pid-only lock from an older issuemd: it records no host, so a writer on another machine sharing this disk cannot be ruled out. " +
        `If no writer runs anywhere, 'issuemd unlock FILE --confirm --legacy' removes it when its pid is not running on this host and its mtime is at least ${LEGACY_UNLOCK_MIN_AGE_MS / 60_000} min old (preview with --dry-run --legacy)\n`
      : "If you are sure no writer is running anywhere, remove the lock by hand\n";
    const waitMs = legacy ? undefined : youngDeadHolderWaitMs(info);
    if (waitMs != null) {
      const young = `issuemd unlock: not removed: the lock is only ${Math.round(Math.max(0, info.ageMs ?? 0) / 1000)} s old; retry in about ${Math.ceil(waitMs / 1000)} s (or let the next write reclaim it)\n`;
      return envelope(3, false) ?? err(lines.join("\n") + "\n" + young, 3);
    }
    const reason = `issuemd unlock: not removed; ${checks.filter((check) => !check.ok).map((check) => check.name).join(", ")} failed. ` + legacyHint;
    return envelope(3, false) ?? err(lines.join("\n") + "\n" + reason, 3);
  }
  if (v["dry-run"]) return envelope(0, false) ?? { code: 0, stdout: "", stderr: lines.join("\n") + "\nwould remove the lock; re-run with --confirm\n" };
  // Test-only seam (inert unless ISSUEMD_TEST_HOOKS=1): a lock rewritten
  // after the checks must be kept, exit 4.
  testStage("unlock-checked");
  const removal = removeCheckedLock(file, info);
  if (removal === "busy") {
    let sentinel = "";
    try { sentinel = describeSentinel(file); } catch { /* keep the plain refusal */ }
    return retryUnlock("issuemd unlock: another process is removing this lock right now; nothing removed. Re-run --dry-run\n" + sentinel);
  }
  if (removal === "changed") {
    return retryUnlock("issuemd unlock: the lock changed while it was checked; nothing removed. Re-run --dry-run\n");
  }
  return envelope(0, true) ?? { code: 0, stdout: "", stderr: lines.join("\n") + `\nremoved ${info.path}\n` };
}

/**
 * `unlock`'s receipt (#253): the plain verb sentence on apply, and — like
 * every other write verb — a `preview: `-prefixed one on --dry-run. With no
 * lock to remove either way, it says so instead of previewing a removal.
 */
function unlockReceipt(file: string, present: boolean, dryRun: boolean): string {
  if (!present) return dryRun ? `preview: no lock for ${file}` : `no lock for ${file}`;
  return dryRun ? `preview: would remove the lock for ${file}` : `removed the lock for ${file}`;
}

/**
 * `section FILE "TITLE"|"### TITLE" (--drop | --to-archive | --from-archive)
 * [--occurrence N] (--dry-run | --if-unchanged S)`. `--drop` (round 35,
 * dogfood #159; 附录 H3s since round 36) deletes a custom H2 or one 附录 H3
 * in place. `--to-archive` / `--from-archive` (round 37 §6.1) move its content
 * into <stem>.archive.md behind a pointer block and back (`sectionArchive`).
 */
function cmdSection(rest: string[], v: Values): CliResult {
  const [file, title] = rest;
  const modes = (["drop", "to-archive", "from-archive"] as const).filter((mode) => !!v[mode]);
  if (modes.length > 1) return err(`issuemd section: ${modes.map((mode) => `--${mode}`).join(", ")} are mutually exclusive\n`, 2);
  if (file == null || title == null || rest.length !== 2 || modes.length === 0) return err(`usage: ${COMMANDS.section.usage}\n`, 2);
  if (v["to-archive"] || v["from-archive"]) return sectionArchive(file, title, v);
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd section: --drop deletes a section; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n", 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const occurrence = parseOccurrence(v, "section");
  if (typeof occurrence === "object") return occurrence;
  const plan = planSectionDrop(ledger, title, occurrence, archiveForReservations(file).archive);
  if ("error" in plan) {
    const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    return err(`issuemd section: ${plan.error}; nothing written${more}\n`, plan.code);
  }
  const bytes = Buffer.byteLength(plan.removed.join("\n"), "utf8");
  const wanted = title.trim().replace(/^#{2,3}[ \t]+/, "");
  // Name only the guide references W203 will newly report once the heading is
  // gone (dogfood #214: a same-named 附录 H3 is not a reference). Lines after
  // the range are mapped back to their current numbers.
  const guideWarnings = (report: ReturnType<typeof checkParsedLedger>, shift = (line: number) => line) =>
    report.warnings.filter(({ code }) => code === "W203").map(({ line, message }) => ({ at: shift(line), key: `${shift(line)} ${message}` }));
  const existing = new Set(guideWarnings(checkParsedLedger(ledger, file)).map(({ key }) => key));
  const references = guideWarnings(checkLedger(plan.lines.join("\n"), file), (line) => line >= plan.from ? line + plan.removed.length : line)
    .filter(({ key }) => !existing.has(key))
    .map(({ at }) => `L${at}`);
  const report = `section "${wanted}": L${plan.from}–L${plan.to - 1}, ${plan.removed.length} lines, ${bytes} bytes\n` +
    (references.length ? `note: ${references.join(", ")} refer to "${wanted}"; W203 will report them as guide references to a missing heading after the drop (edit them by hand)\n` : "");
  const result = commit(file, loaded, errors, plan.lines, !!v["dry-run"], {
    report,
    receipt: `dropped section "${wanted}" (${plan.removed.length} lines, ${bytes} bytes)`,
  });
  return result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: wanted, lines: plan.removed.length, bytes } } } } : result;
}

// ---- section --to-archive / --from-archive (round 37 spec §4.2, §6.1, §15.7) ----

type SectionCandidateResult =
  | { error: string; code: number; candidates?: string[]; none?: undefined }
  | { none: string }
  | {
    none?: undefined;
    section: Extract<ReturnType<typeof planSectionMove>, { section: unknown }>["section"];
    run: NonNullable<Extract<ReturnType<typeof planSectionMove>, { section: unknown }>["run"]>;
    frames: FrameInput[];
    candidate: string[];
    restoredAt: { pointerLine: number; payload: string[] }[];
    report: string;
    item: { level: number; [key: string]: unknown };
    sourcePointers: { key: string; sha16: string }[];
    reused: string[];
  };

/**
 * One section move on `lines` (shared by `section --to-archive` and
 * `compact`): the frame, the candidate, where its pointer block lands (for
 * the conservation proof), the preview text and the `--json` item. `none`
 * says there is nothing after the section's pointer blocks to move.
 */
function planSectionCandidate(ledger: ReturnType<typeof parseLedger>, lines: string[], title: string, occurrence: number | undefined, date: string, snapshot?: ReuseSnapshot, allowSplit = true): SectionCandidateResult {
  const plan = planSectionMove(ledger, title, occurrence);
  if ("error" in plan) return plan;
  const { section, run, refs } = plan;
  if (plan.identical) {
    return { none: `section "${section.title}": nothing moved: the text after its pointer blocks is ${plan.identical}; delete the copy by hand, or leave it\n` };
  }
  if (!run) return { none: `section "${section.title}": nothing after its pointer blocks to move\n` };
  if (snapshot && !plan.pointers.length && !uniqueSectionHeading(ledger, section) &&
      snapshot.frames.some(frame => frame.kind === "section" && frame.key === run.key && frame.sha256 === run.sha256)) {
    return { error: `section "${section.title}": cannot attribute the identical archive frame to one of the duplicate headings; distinguish their titles and preview again`, code: 3 };
  }
  const label = run.k === 1 ? "外移记录" : `外移记录 ${run.k}`;
  const bytes = Buffer.byteLength(run.payload.join("\n"), "utf8");
  const report = `section "${section.title}": move L${run.from + 1}–L${run.to} (${run.payload.length} lines, ${thousands(bytes)} bytes) as **${label}**\n` +
    (refs.issues.length ? `issue references in it: ${refs.issues.map((id) => `#${id}`).join(", ")}\n` : "") +
    (refs.guide.length ? `guide references: ${refs.guide.map((line) => `L${line}`).join(", ")} (the heading stays, so they still resolve)\n` : "");
  const runs = snapshot && allowSplit ? reuseSectionRun(ledger, plan, snapshot.frames, snapshot.claimed) : [run];
  const frames: FrameInput[] = runs.map(({ key, payload }) => ({ kind: "section", key, date, payload, title: section.title }));
  try {
    frames.forEach(serializeArchiveFrame);
  } catch (error) {
    return { error: `section "${section.title}" (L${section.from}) cannot become an archive frame: ${(error as Error).message}`, code: 2 as const };
  }
  let candidate = lines;
  for (const part of [...runs].reverse()) candidate = applySectionRun(candidate, part);
  let shift = 0;
  let restoredAt = runs.map(part => {
    const pointerLine = part.from + part.pointer.length + shift;
    shift += part.pointer.length - part.payload.length;
    return { pointerLine, payload: part.payload };
  });
  const reused = runs.filter(part => part.reused).map(part => part.sha256);
  const parsed = parseLedger(candidate.join("\n"));
  const fallbackOrRefuse = () => reused.length
    ? planSectionCandidate(ledger, lines, title, occurrence, date, snapshot, false)
    : { error: `section "${section.title}" cannot name unique, readable archive frames`, code: 3 as const };
  if (!uniqueArchiveClaims(parsed)) return fallbackOrRefuse();
  if (snapshot) {
    const next = reuseAfter(snapshot, frames);
    const swaps = sectionSwaps(parsed, `${"#".repeat(section.level)} ${section.title}`, occurrence, next, "section --to-archive");
    const selected = new Set(restoredAt.map(({ pointerLine }) => pointerLine));
    if ("error" in swaps) return fallbackOrRefuse();
    const proven = swaps.swaps.filter(swap => selected.has(swap.marker + 1))
      .map(swap => ({ pointerLine: swap.marker + 1, payload: swap.frame.payload }));
    if (proven.length !== selected.size || conservationProblem(lines, candidate, proven, "section")) return fallbackOrRefuse();
    restoredAt = proven;
  }
  const item = { title: section.title, level: section.level, key: runs[0]!.key, from: run.from + 1, to: run.to, lines: run.payload.length, bytes, sha256: run.sha256, k: run.k, refs,
    ...(reused.length ? { runs: runs.map(({ from, to, sha256, reused }) => ({ from: from + 1, to, sha256, reused: !!reused })) } : {}) };
  return { section, run, frames, candidate, restoredAt, report: report + reuseReport(reused), item, reused,
    sourcePointers: plan.pointers.map(({ key, sha16 }) => ({ key, sha16 })) };
}

function sectionArchive(file: string, title: string, v: Values): CliResult {
  const mode = v["to-archive"] ? "--to-archive" : "--from-archive";
  const verb = `issuemd section ${mode}`;
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(`issuemd section: ${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const occurrence = parseOccurrence(v, "section");
  if (typeof occurrence === "object") return occurrence;
  const dry = !!v["dry-run"];
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const refusal = (plan: { error: string; code: number; candidates?: string[] }) => {
    const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    const message = plan.error.startsWith("issuemd ") ? plan.error : `${verb}: ${plan.error}`;
    return err(`${message}; nothing written${more}\n`, plan.code);
  };
  const noChanges = (report = "") => ({
    code: 0, stdout: "(no changes)\n", stderr: report + (dry ? snapshotNote(loaded) : ""),
    meta: { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report: report || undefined, warnings: [] },
  });

  if (mode === "--from-archive") {
    const located = locateSection(ledger, title, occurrence, "restore");
    if ("error" in located) return refusal(located);
    const pointers = sectionPointers(ledger, located);
    if (pointers.length === 0) return noChanges();
    const archive = readArchiveOrProblem(loaded.path);
    if (!archive.parsed || archive.problem) {
      return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but ${archive.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
    }
    const restored = planSectionRestore(ledger, title, occurrence, archive.parsed.frames);
    if ("error" in restored) return refusal(restored);
    const own = new Set(pointers.map((pointer) => pointer.marker + 1));
    const result = commit(file, loaded, errors, restored.lines, dry, {
      report: `section "${located.title}": restore ${restored.restored} pointer block(s) from ${archive.name} (the frames stay there)\n`,
      receipt: `section "${located.title}" restored from ${archive.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      archivedMarkers: { allowDrop: (marker) => marker.kind === "section" && own.has(marker.line) },
    });
    return result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: located.title, restored: restored.restored } } } } : result;
  }

  const snapshot = reuseSnapshot(loaded.path, ledger);
  const move = planSectionCandidate(ledger, loaded.lines, title, occurrence, localDate(), snapshot);
  if ("error" in move) return refusal(move);
  if (move.none !== undefined) return noChanges(move.none);
  const { section, run, frames, candidate, restoredAt, report, item } = move;
  const conservation = (original: string[], final: string[]) => conservationProblem(original, final, restoredAt, "section");
  const early = conservation(loaded.lines, candidate);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  // Ids cited only in the moved text stay reserved by the new frame (spec §15.2).
  const reservations = archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: moving this section out would free ids it reserves by reference (${freed}); nothing written\n`, 3);

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const { result, archive: written, preview: planned } = commitWithArchive(file, loaded, errors, candidate, dry, frames, {
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    report: report + reservations.warning,
    receipt: `section "${section.title}": ${run.payload.length} lines moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `issuemd section: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, _archive, finalLines) => {
      const problem = conservation(lockedLines, finalLines);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    // Nothing is dropped: the section's earlier pointer blocks stay in place.
    archivedMarkers: { allowDrop: false },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, extra: { ...result.meta.extra, section: item, ...(archive ? { archive } : {}) } },
  };
}

// ---- compact (round 37 spec §10) ----

/** One part of a compaction, kept for the whole-run proof under the lock. */
type CompactStep =
  | { kind: "criteria"; before: string[]; after: string[] }
  | { kind: "section" | "evidence"; before: string[]; after: string[]; restored: { pointerLine: number; payload: string[] }[] }
  | { kind: "close-note"; before: string[]; after: string[]; frames: FrameInput[] };

/**
 * `compact FILE [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …]
 * [--criteria-manifest PATH] (--dry-run | --if-plan TOKEN)`: the criteria,
 * section and body-evidence moves, planned in that fixed order on one
 * in-memory ledger (each part re-plans on what the previous part produced),
 * previewed together and written by one commitWithArchive.
 */
function cmdCompact(rest: string[], v: Values): CliResult {
  const token = v["if-plan"];
  const intent = token?.startsWith("v3:") ? decodeCompactIntent(token) : undefined;
  const first = () => compactAttempt(rest, v, intent);
  let result = first();
  for (let attempt = 1; intent && result.prePublishLedgerRace && attempt < 3; attempt++) result = first();
  return result;
}

const sectionSelector = (title: string) => {
  const text = title.trim();
  const prefix = /^(#{2,3})[ \t]+/.exec(text);
  return `${prefix?.[1] ?? "##"} ${text.slice(prefix?.[0].length ?? 0).trim()}`;
};

function changedCompactPlan(changed: CompactIntentChange[]): CliResult {
  const summary = changed.slice(0, 5).map(({ id, label, why }) => `${id.startsWith("#") ? id : `#${id}`} ${label}: ${why}`).join("; ");
  const more = changed.length > 5 ? `; ${changed.length - 5} more` : "";
  return retry(`issuemd compact: the reviewed move changed (${summary}${more}); re-run --dry-run\n`, "plan-changed", { changed });
}

function compactAttempt(rest: string[], v: Values, intent: DecodedCompactIntent | undefined): CliResult {
  const verb = "issuemd compact";
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.compact.usage}\n`, 2);
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger, the options and the manifest\n`, 2);
  if (dry === (plan != null)) return err(`${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n`, 2);
  if (plan != null && !intent && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects a v3, v2 or v1 token from the preview\n`, 2);
  if (intent && !intentDateCurrent(intent.date, localDate())) return retry(`${verb}: the preview date is outside the accepted window; re-run --dry-run\n`, "plan-changed");
  let keepLatest: number | undefined;
  if (v.bodies != null) {
    const match = /^keep-latest=(\d{1,6})$/.exec(v.bodies);
    if (!match) return err(`${verb}: --bodies expects keep-latest=N, got '${v.bodies}'\n`, 2);
    keepLatest = Number(match[1]);
    if (keepLatest < 1) return err(`${verb}: --bodies keep-latest=0 would move every round; N must be at least 1\n`, 2);
  }
  const keep = [...new Set((v.keep ?? []).map(labelArgument))];
  if (keep.length > 0 && keepLatest === undefined) return err(`${verb}: --keep applies to --bodies keep-latest=N\n`, 2);
  // Round 40 §4: older close-note frames of every id, keep-latest required.
  let noteKeep: number | undefined;
  if (v["close-notes"] != null) {
    const match = /^keep-latest=(.*)$/.exec(v["close-notes"]);
    if (!match) return err(`${verb}: --close-notes expects keep-latest=N, got '${v["close-notes"]}'\n`, 2);
    const parsed = closeNotesKeepLatest(match[1], `${verb}: --close-notes needs keep-latest=N`);
    if (typeof parsed !== "number") return parsed;
    noteKeep = parsed;
  }
  const sections = v.section ?? [];
  const manifestPath = v["criteria-manifest"];
  // The plan binds what the run does, not how it was spelled. `closeNotes`
  // joins only when given, so a token from before round 40 still matches.
  const options = { bodies: keepLatest ?? null, keep: [...keep].sort(), sections, criteriaManifest: manifestPath != null, ...(noteKeep !== undefined ? { closeNotes: noteKeep } : {}) };

  const refusals: { line: string; code: number }[] = [];
  let captured: CapturedJson | undefined;
  let items: CriteriaManifestItem[] = [];
  const digestOf = (manifest: CapturedJson["manifest"]) =>
    manifestPlanToken({ path: manifest.path, parent: manifest.parentIdentity, hash: manifestHash(manifest.bytes) });
  if (manifestPath != null) {
    try {
      captured = captureJsonManifest(manifestPath, file);
      items = criteriaManifestItems(captured.parsed);
    } catch (error) {
      const line = `--criteria-manifest: ${(error as Error).message}`;
      const reason = manifestRetryReason(error);
      if (reason) return retry(`${verb}: nothing written:\n  ${line}\n`, reason);
      refusals.push({ line, code: 2 });
    }
  }
  const opened = openLedger(file);
  if ("code" in opened) return opened;
  const { loaded, errors } = opened;
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const date = intent?.date ?? planDate(v);
  const binding = {
    ledger: ledgerIdentity(loaded.path),
    options: { ...options, sections: sections.map(sectionSelector) },
    manifest: captured ? digestOf(captured.manifest) : undefined,
  };
  if (intent && !verifyCompactIntent(intent, binding)) {
    return retry(`${verb}: the file, options or manifest differ from the preview ${planBound(file)}\n`, "plan-changed");
  }
  const selected = (kind: CompactIntentItem["kind"]) => intent && new Set(intent.items.filter(item => item.kind === kind).map(item => item.selector));
  const sectionTargets = selected("section"), evidenceTargets = selected("evidence"), criteriaTargets = selected("criteria"), notesTargets = selected("close-note");
  const selectedNotes = notesTargets && [...new Set([...notesTargets].map(key => key.split(".")[0]!))];
  if (criteriaTargets) items = items.filter(item => criteriaTargets.has(item.id));
  const logical: CompactIntentItem[] = [];
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  let ledger = opened.ledger;
  let lines = loaded.lines;
  const snapshot = reuseSnapshot(loaded.path, ledger, true);
  const archiveSnapshot: ArchiveRead | undefined = snapshot && { parsed: snapshot.prepared.current?.parsed, ...(snapshot.prepared.current ? {} : { missing: true }) };
  const steps: CompactStep[] = [];
  const frames: FrameInput[] = [];
  const report: string[] = [];
  const jsonItems: Record<string, unknown>[] = [];

  // 1. criteria
  let unchanged: string[] = [];
  if (items.length > 0) {
    const batch = planCriteriaBatch(ledger, loaded, items, date, file, archiveSnapshot);
    unchanged = batch.unchanged;
    refusals.push(...batch.refusals);
    const unserialisable = unserialisableCriteria(batch.moves);
    if (unserialisable) refusals.push({ line: unserialisable, code: 3 });
    if (!unserialisable) {
      const pointers = archivedCriteriaPointers(ledger);
      logical.push(...batch.moves.map((move): CompactIntentItem => ({
        kind: "criteria", selector: move.frame.key, labels: [],
        sha256: createHash("sha256").update(JSON.stringify([move.sourcePayload, move.summary, move.frame.payload])).digest("hex"),
        pointers: (pointers.get(move.frame.key) ?? []).map(({ sha16 }) => ({ key: move.frame.key, sha16 })),
      })));
    }
    if (batch.refusals.length === 0 && !unserialisable && batch.candidate) {
      steps.push({ kind: "criteria", before: lines, after: batch.candidate });
      frames.push(...batch.moves.map((move) => move.frame));
      report.push(...criteriaMoveLines(batch.moves, loaded.path));
      jsonItems.push(...criteriaMoveItems(batch.moves).map((item) => ({ kind: "criteria", ...item })));
      lines = batch.candidate;
      ledger = batch.ledger;
    }
  }
  const already = criteriaAlreadyNote(unchanged);

  // 2. sections, in the order given
  for (const title of sections) {
    const selector = sectionSelector(title);
    if (sectionTargets && !sectionTargets.has(selector)) continue;
    const move = planSectionCandidate(ledger, lines, intent ? selector : title, undefined, date, snapshot);
    if ("error" in move) {
      let message = move.error.replace(/^issuemd section --to-archive: /, "");
      // compact takes no --occurrence: name the single-section route instead.
      message = message.replace(/; pick one with --occurrence N \(1-based, in document order\)$/,
        `; move that section first with: issuemd section ${shellQuote(file)} ${shellQuoteTitle(title)} --to-archive --occurrence N (then --if-unchanged)`);
      const more = move.candidates?.length ? ` (sections: ${move.candidates.map((name) => `'${name}'`).join(", ")})` : "";
      refusals.push({ line: `section "${title}": ${message}${more}`, code: move.code });
      continue;
    }
    if (move.none !== undefined) {
      report.push(move.none.trimEnd());
      continue;
    }
    const problem = conservationProblem(lines, move.candidate, move.restoredAt, "section");
    if (problem) {
      refusals.push({ line: `section "${title}": conservation check failed: ${problem}`, code: 3 });
      continue;
    }
    steps.push({ kind: "section", before: lines, after: move.candidate, restored: move.restoredAt });
    frames.push(...move.frames);
    logical.push({ kind: "section", selector: sectionSelector(title), labels: [], sha256: move.run.sha256, pointers: move.sourcePointers });
    report.push(move.report.trimEnd());
    jsonItems.push({ kind: "section", ...move.item });
    lines = move.candidate;
    ledger = asLedger(lines);
  }

  // 3. bodies (body --all-open --to-archive --keep-latest N)
  if (keepLatest !== undefined) {
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep, frames, evidenceTargets);
    if ("error" in all) refusals.push({ line: all.error, code: all.code });
    else {
      const markers = inPlaceMarkers(ledger);
      for (const plan of all.plans) {
        if (!plan.runs.length) continue;
        const pointers = markers.filter(marker => marker.kind === "evidence" && marker.id === plan.id && !marker.inKeptBody)
          .map(({ id, sha16 }) => ({ key: id, sha16 }));
        for (const run of plan.runs) logical.push({ kind: "evidence", selector: plan.id, labels: run.blocks.map(block => block.label), sha256: run.sha256, pointers });
      }
      const evidence = planEvidenceCandidate(ledger, lines, all.plans, all.notes, date, snapshot);
      if ("error" in evidence) refusals.push({ line: evidence.error, code: evidence.code });
      else {
        const problem = evidence.frames.length > 0 ? conservationProblem(lines, evidence.candidate, evidence.restored) : undefined;
        if (problem) refusals.push({ line: `bodies: conservation check failed: ${problem}`, code: 3 });
        else {
          if (evidence.report) report.push(evidence.report.trimEnd());
          jsonItems.push(...evidence.items.map((item) => ({ kind: "evidence", ...item })));
          if (evidence.frames.length > 0) {
            steps.push({ kind: "evidence", before: lines, after: evidence.candidate, restored: evidence.restored });
            frames.push(...evidence.frames);
            lines = evidence.candidate;
          }
        }
      }
    }
  }

  // 4. close notes (close --notes-to-archive --keep-latest N, every id)
  if (noteKeep !== undefined && (!selectedNotes || selectedNotes.length > 0)) {
    const noteLedger = asLedger(lines);
    const notes = planCloseNoteArchive(noteLedger, selectedNotes, noteKeep, date, `${verb} --close-notes`);
    if ("error" in notes) refusals.push({ line: notes.error.replace(/^issuemd compact --close-notes: /, "close notes: "), code: notes.code });
    else if (notes.frames.length > 0) {
      const problem = closeNoteMoveProblem(lines, notes.candidate, notes.frames);
      if (problem) refusals.push({ line: `close notes: conservation check failed: ${problem}`, code: 3 });
      else {
        const inventory = inventoryCloseNotes(noteLedger);
        for (const frame of notes.frames) {
          const owner = frame.key.split(".")[0]!;
          logical.push({ kind: "close-note", selector: frame.key, labels: [], sha256: payloadSha(frame.payload),
            pointers: inventory.pointers.filter(({ id }) => id === owner).map(({ key, sha16 }) => ({ key, sha16 })) });
        }
        steps.push({ kind: "close-note", before: lines, after: notes.candidate, frames: notes.frames });
        frames.push(...notes.frames);
        report.push(...closeNoteMoveLines(notes.moves, archiveName, dry));
        jsonItems.push(...notes.moves.map((move) => ({ kind: "close-note", ...move })));
        lines = notes.candidate;
      }
    }
  }

  if (intent) {
    const changed = compareCompactIntent(intent.items, logical);
    if (changed.length) return changedCompactPlan(changed);
  }
  if (refusals.length > 0) {
    // Any structural refusal (exit 3) wins; everything else is input (exit 2).
    const code = refusals.some((refusal) => refusal.code === 3) ? 3 : 2;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const legacy = compactPlanToken(loaded.snapshot, options, binding.manifest, binding.ledger, date, givenPlan(v));
  if (plan != null && !intent && plan !== legacy) {
    return retry(`${verb}: the ledger, the options or the manifest changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  const encoded = dry ? encodeCompactIntent(date, { snapshot: loaded.snapshot, items: logical }, binding) : undefined;
  const oversized = encoded !== undefined && encoded.length > MAX_COMPACT_INTENT_TOKEN;
  const token = intent ? plan! : encoded && !oversized ? encoded : legacy;
  if (oversized) report.push("note: the reviewed intent exceeds 16 KiB; this preview uses a v2 whole-ledger token");
  if (intent && intent.snapshot !== loaded.snapshot) report.push(`applied on newer bytes (preview snapshot ${intent.snapshot} → ${loaded.snapshot})`);
  const shown = report.length > 0 ? report.join("\n") + "\n" : "";
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report: shown || undefined, plan: token, warnings: [], extra: { items: jsonItems } };
    return { code: 0, stdout: "(no changes)\n", stderr: shown + already + (dry ? snapshotNote(loaded, { kind: "if-plan", token }) : ""), meta };
  }

  // Ids cited only in the moved text stay reserved by the new frames (spec §15.2).
  const reservations = snapshot ? { archive: archiveSnapshot?.parsed, warning: "" } : archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(opened.ledger, asLedger(lines), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this compaction would free ids the moved text reserves by reference (${freed}); nothing written\n`, 3);

  // Do the inverse proof outside the lock. Under it, recheck only the
  // identity and stable raw bytes captured by the successful plan attempt.
  const proof = (first: string[], final: string[]) => compactConservation(steps, first, final, (target) => {
    const batch = planCriteriaBatch(asLedger(target), loaded, items, date, file, archiveSnapshot);
    return batch.refusals.length === 0 ? batch.candidate : undefined;
  });
  const beforePublish = () => {
    const current = ledgerIdentity(file);
    if (current.real !== binding.ledger.real || current.parent !== binding.ledger.parent) {
      return { stale: `${verb}: the ledger's identity changed since planning; re-run --dry-run` };
    }
    if (manifestPath != null) {
      try {
        const again = capturePlanManifestBytes(manifestPath);
        const first = captured!.manifest;
        if (again.path !== first.path || again.parentIdentity !== first.parentIdentity ||
            (intent && (again.stat.ino !== first.stat.ino || again.stat.dev !== first.stat.dev)) || !again.bytes.equals(first.bytes)) {
          return { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
        }
      } catch (error) {
        return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
      }
    }
    return undefined;
  };

  // Only ids that move: criteria items, and evidence items with at least one run (skipped/unordered ids stay out).
  const ids = jsonItems.filter((item) => item.kind === "criteria" || item.kind === "close-note" || (item.kind === "evidence" && (item.runs as unknown[]).length > 0))
    .map((item) => `#${item.id}`);
  const { result, archive: written, preview } = commitWithArchive(file, loaded, errors, lines, dry, frames, {
    report: shown + already + reservations.warning + (dry ? `plan: ${token}\n` : ""),
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    receipt: `compact: ${frames.length} frame(s) moved to ${archiveName}${ids.length ? ` (${receiptIds([...new Set(ids)], !!v.json)})` : ""}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    beforeLock: (finalLines) => proof(loaded.lines, finalLines),
    ...(intent ? { allowPrePublishReplan: true } : {}),
    beforePublish,
    // The same allowance as the three verbs: nothing is dropped.
    archivedMarkers: { allowDrop: false },
    archiveSummary: true,
    apply: { kind: "if-plan", token },
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, plan: token, extra: { ...result.meta.extra, items: jsonItems, ...(archive ? { archive } : {}) } },
  };
}

/**
 * The whole-run proof (round 37 §10): undo the parts in reverse order — each
 * pointer block put back by position, the criteria part re-planned from its
 * input — and require every intermediate ledger, and finally the original,
 * byte for byte.
 */
function compactConservation(
  steps: CompactStep[],
  original: string[],
  final: string[],
  criteriaFrom: (lines: string[]) => string[] | undefined,
): string | undefined {
  let current = final;
  for (let at = steps.length - 1; at >= 0; at--) {
    const step = steps[at]!;
    const target = at === 0 ? original : step.before;
    if (step.kind === "criteria") {
      const replanned = criteriaFrom(target);
      if (!replanned || replanned.length !== current.length || replanned.some((line, index) => line !== current[index])) {
        return "conservation check failed: the criteria part no longer reproduces from the ledger";
      }
    } else if (step.kind === "close-note") {
      const problem = closeNoteMoveProblem(target, current, step.frames);
      if (problem) return `conservation check failed (close notes): ${problem}`;
    } else {
      const problem = conservationProblem(target, current, step.restored, step.kind);
      if (problem) return `conservation check failed (${step.kind}): ${problem}`;
    }
    current = target;
  }
  return undefined;
}

/**
 * `priority FILE ID ID… VALUE` / `status FILE ID ID… STATUS`: change several
 * rows in one candidate and one commit, so a batch has one snapshot and either
 * every id changes or none does (dogfood #198). Each id gets the same checks as
 * the single-id verb; ids already at the value are skipped and named.
 */
function cmdCellBatch(verb: "priority" | "status", rest: string[], v: Values): CliResult {
  const file = rest[0]!;
  const ids = rest.slice(1, -1);
  const next = rest.at(-1)!;
  if (new Set(ids).size !== ids.length) return err(`issuemd ${verb}: an id is repeated in ${ids.join(" ")}\n`, 2);
  if (verb === "priority" && !PRIORITIES.includes(next)) {
    return err(`issuemd priority: expected one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${next}' (the last argument is the value)\n`, 2);
  }
  if (verb === "status" && !statusCategory(next)) return err(`issuemd status: unknown status '${next}' (the last argument is the value)\n`, 2);
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const problems: CliResult[] = [];
  const changes: { idText: string; line: number; from: string }[] = [];
  const skipped: string[] = [];
  for (const idText of ids) {
    const found = findRow(ledger, idText);
    if (!found) { problems.push(missingIssue(verb, idText)); continue; }
    const refused = perIdRefusal(verb, idText, found);
    if (refused) { problems.push(refused); continue; }
    if (verb === "status") {
      const current = statusCategory(found.row.status) ?? found.table;
      const to = statusCategory(next)!;
      if (current !== to) {
        problems.push(err(`issuemd status: #${idText} is ${found.row.status} (${current}); ${next} is ${to} — use '${to === "closed" ? "issuemd close" : "issuemd reopen"}'\n`, 2));
        continue;
      }
    }
    const from = verb === "priority" ? found.row.priority : found.row.status;
    if (from === next) { skipped.push(`#${idText} already ${next || "(none)"}`); continue; }
    changes.push({ idText, line: found.row.line, from });
  }
  if (problems.length > 0) {
    const code = problems.some((problem) => problem.code === 2) ? 2 : 1;
    return {
      code, stdout: "", stderr: problems.map((problem) => problem.stderr).join("") + `issuemd ${verb}: nothing written (${problems.length} of ${ids.length} id(s) refused)\n`,
      meta: { dryRun: !!v["dry-run"], snapshot: "", warnings: [], ids },
    };
  }
  const lines = [...loaded.lines];
  for (const change of changes) lines[change.line - 1] = replaceCell(lines[change.line - 1]!, verb === "priority" ? 2 : 1, next);
  const describe = (value: string) => verb === "priority" ? value || "(none)" : value;
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    ...(skipped.length ? { report: `${skipped.join("; ")}\n` } : {}),
    receipt: changes.map((change) => `#${change.idText} ${verb} ${describe(change.from)} → ${describe(next)}`).join(", "),
  });
  return result.meta ? { ...result, meta: { ...result.meta, ids } } : result;
}

/**
 * Split a multi-id (`20, 24, 29`) or range (`7–9`) row into one row per id,
 * copying every field, so the per-id verbs can act on each (dogfood #44).
 * Open ids that end up without a body get the label skeleton.
 */
function cmdSplit(rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.split.usage}\n`, 2);
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("split", idText);
  if (!found.inRange && found.row.ids.length === 1) {
    return err(`issuemd split: #${idText} already has a row of its own\n`, 2);
  }
  const total = found.row.ids.reduce((sum, span) => sum + (span.end - span.start + 1), 0);
  if (total > SPLIT_ID_LIMIT) {
    return err(`issuemd split: the row holds ${total} ids; splitting more than ${SPLIT_ID_LIMIT} is refused (split it by hand in parts)\n`, 2);
  }
  const spans: IdSpan[] = found.row.ids
    .flatMap((span) => Array.from({ length: span.end - span.start + 1 }, (_, at): IdSpan => (
      span.start === span.end ? span : { start: span.start + at, end: span.start + at, suffix: "" })))
    .sort(compareIds);
  const { row, table } = found;
  const cells = (id: string) => table === "open"
    ? [id, row.status, row.priority, row.summary]
    : [id, row.status, row.priority, row.summary, row.criteria];
  // A split used to write an empty skeleton body for every id that had none.
  // That turned the row's E102 ("index ID has no body") into silence or a
  // W212 duplicate: one legal write made `check` less honest (dogfood #64).
  // Bodies stay as they are; ids without one keep their E102 and are named.
  const bodyIds = new Set(bodyBlocks(ledger).map((block) => `${block.id.start}${block.id.suffix}`));
  let lines = removeLines(loaded.lines, row.line, 1);
  lines = insertLines(lines, row.line, spans.map((span) => formatRow(cells(spanText(span)))));
  const missing = table === "open"
    ? spans.filter((span) => !bodyIds.has(`${span.start}${span.suffix}`)).map(spanText)
    : [];
  const rowIds = new Set(spans.map(spanText));
  const priorW212 = checkParsedLedger(ledger, file).warnings.filter(({ code }) => code === "W212");
  const priorCounts = new Map<string, number>();
  for (const diagnostic of priorW212) {
    const key = diagnosticKey(diagnostic);
    priorCounts.set(key, (priorCounts.get(key) ?? 0) + 1);
  }
  const addedW212: Diagnostic[] = [];
  // The ids this row covers are the only E102s split may multiply: they were
  // already reported (once, for the first missing one) before the split.
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt: `#${idText} split into ${rowIds.size} rows`,
    tolerate: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && rowIds.has(diagnostic.id),
    observeCheck: (report) => {
      const remaining = new Map(priorCounts);
      for (const diagnostic of report.warnings.filter(({ code }) => code === "W212")) {
        const key = diagnosticKey(diagnostic);
        const count = remaining.get(key) ?? 0;
        if (count > 0) remaining.set(key, count - 1);
        else addedW212.push(diagnostic);
      }
    },
  });
  if (result.code !== 0) return result;
  const duplicateIds = [...new Set(addedW212.flatMap(({ id, message }) => [
    ...(id == null ? [] : [id]),
    ...[...message.matchAll(/#(\d+[a-z]?)/g)].map((match) => match[1]!),
  ]))];
  const namedIds = duplicateIds.length <= 3
    ? duplicateIds.map((id) => `#${id}`).join(", ")
    : `#${duplicateIds[0]} … #${duplicateIds.at(-1)} (${duplicateIds.length} ids)`;
  const duplicateNote = addedW212.length > 0
    ? `issuemd split: introduced ${addedW212.length} W212 duplicate-summary warning(s) for ${namedIds}; ` +
      "run 'issuemd rename FILE ID \"…\"' to distinguish them; details: 'issuemd check FILE --json'\n"
    : "";
  if (missing.length === 0) return duplicateNote ? { ...result, stderr: result.stderr + duplicateNote } : result;
  const ids = missing.length <= 3
    ? missing.map((id) => `#${id}`).join(", ")
    : `${missing.length} ids (#${missing[0]}, … (${missing.length - 2} more), #${missing.at(-1)})`;
  const note = `issuemd split: no body block for ${ids}; ` +
    "nothing was invented — write one with 'issuemd body FILE ID --body-file -'\n";
  return { ...result, stderr: result.stderr + duplicateNote + note };
}

function cmdAdopt(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.adopt.usage}\n`, 2);
  }
  const loaded = loadWritable(file, v["if-unchanged"]);
  if ("code" in loaded) return loaded;
  const sourceLedger = parseLedger(loaded.doc.text);
  const sourceNotes = inventoryCloseNotes(sourceLedger);
  if ((sourceNotes.notes.length > 0 || sourceNotes.problems.length > 0 || sourceNotes.reservedIds.length > 0) && checkParsedLedger(sourceLedger, file).errors.length > 0) {
    return err("issuemd adopt: 源台账存在结构错误；请先修复结构，再迁移关闭复核记录\n", 3);
  }
  if (v.report != null) {
    const refused = reportTargetProblem(file, v.report);
    if (refused) return err(`issuemd adopt: refusing --report '${v.report}': ${refused}\n`, 2);
  }

  let result;
  try {
    result = adopt(loaded.doc.text);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "no-rows" || code === "lost-content") {
      return err(`issuemd adopt: ${(error as Error).message}\n`, 3);
    }
    throw error;
  }
  if (result.lines.some((line) => line.includes("\r"))) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const target = joinDocument(result.lines, loaded.doc);
  if (/\r(?!\n)/.test(target)) return err("issuemd adopt: refusing a candidate containing a bare CR\n", 2);
  const convertedLedger = parseLedger(target);
  if (target !== joinDocument(loaded.lines, loaded.doc) && !closeNotesPreserved(sourceLedger, convertedLedger)) {
    return err("issuemd adopt: refusing to write; close note history would change or its boundaries are ambiguous\n", 3);
  }
  for (const id of target === joinDocument(loaded.lines, loaded.doc) ? [] : inventoryCloseNotes(sourceLedger).reservedIds) {
    const span = parseId(id)!;
    const owners = (ledger: ReturnType<typeof parseLedger>) => (["open", "closed"] as const).flatMap((table) =>
      ledger.rows[table].flatMap((row) => row.ids
        .filter((candidate) => candidate.suffix === span.suffix && candidate.start <= span.start && span.end <= candidate.end)
        .map(() => ({ row, table }))));
    const sourceOwners = owners(sourceLedger);
    const targetOwners = owners(convertedLedger);
    const unknown = sourceLedger.unreadable.some((row) => !row.ids || row.ids.some((candidate) => candidate.suffix === span.suffix && candidate.start <= span.start && span.end <= candidate.end));
    const identity = ({ row, table }: typeof sourceOwners[number]) => JSON.stringify([table, row.ids, row.status, row.priority, row.summary]);
    if (unknown || sourceOwners.length !== 1 || targetOwners.length !== 1 || identity(sourceOwners[0]!) !== identity(targetOwners[0]!)) {
      return err(`issuemd adopt: refusing ambiguous or changed close note owner #${id}\n`, 3);
    }
  }
  for (const { id, lines: payloadLines } of result.archivePayloads ?? []) {
    const invalid = validateSerializedArchive(convertedLedger, id, payloadLines);
    if (invalid) return err(`issuemd adopt: refusing v3 archive for #${id}: ${invalid}\n`, 3);
  }
  // adopt writes without gateCandidate, so it runs the marker guard itself
  // (spec §15.6; parked item 6): no evidence or section marker may be lost.
  const lostMarkers = lostArchiveMarkers(sourceLedger, convertedLedger);
  if (lostMarkers.length > 0) return markerLossRefusal(file, lostMarkers, undefined, sourceLedger);
  const checked = checkLedger(target, file);
  const after = checked.errors;
  // Tables adopt keeps as text although they look like issue tables (W225):
  // say so, even when nothing else changes (#56/#57).
  const citedTables: Decision[] = checked.warnings
    .filter(({ code }) => code === "W225")
    .map(({ line }) => ({
      kind: "cited-table",
      line,
      message: "这张表看起来像 issue 表，但不在台账表小节下：不迁移、原样保留（W225）；表里的编号已被占用，new 不会再发",
    }));
  const report = renderAdoptReport(file, result.changes, [...result.decisions, ...citedTables], !!v["dry-run"]);
  if (after.length > 0) {
    // The converted text was never written, so its line numbers point at
    // nothing the user can open. Most lines are copied verbatim, so look each
    // one up in the source; say so plainly when it cannot be found.
    const located = after.map((diagnostic) => {
      const converted = result.lines[diagnostic.line - 1];
      const source = converted == null ? -1 : loaded.lines.indexOf(converted);
      const where = source >= 0 ? `source L${source + 1}` : "source line unknown";
      return `  ${where} (converted L${diagnostic.line})${diagnostic.id ? ` #${diagnostic.id}` : ""} ` +
        `${diagnostic.code}: ${diagnostic.message}`;
    });
    return err(
      `issuemd adopt: the converted ledger still has ${after.length} error(s); nothing written\n` +
        located.join("\n") + "\n" + report,
      3,
    );
  }
  const writeReport = (): CliResult | null => {
    if (v.report == null) return null;
    try {
      writeFileSync(v.report, report, { flag: "wx" });
      return null;
    } catch (error) {
      return err(`issuemd adopt: cannot write --report: ${(error as Error).message}\n`, 2);
    }
  };
  if (v["dry-run"]) {
    // The report is the point of a dry run (review the decisions first); it
    // is never the ledger and never someone else's file (checked above).
    const failed = writeReport();
    if (failed) return failed;
    const diff = unifiedDiff(loaded.lines, result.lines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "\uFEFF" : "");
    return {
      code: 0, stdout: (diff || "(no changes)\n") + "\n" + report, stderr: snapshotNote(loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", receipt: previewReceipt("adopted ledger"), report, warnings: [] },
    };
  }
  const unchanged = result.lines.length === loaded.lines.length &&
    result.lines.every((line, index) => line === loaded.lines[index]);
  let releaseWarning = "";
  if (!unchanged) {
    const changedInputs = inputsRefusal(file, loaded.path);
    if (changedInputs) return changedInputs;
    const readOnly = readOnlyRefusal(file, loaded);
    if (readOnly) return readOnly;
    try {
      const written = lockedWrite(loaded.path, target, loaded.doc.stat);
      if ("locked" in written) return written.locked;
      releaseWarning = written.durabilityNote + written.releaseWarning;
      if (!written.result.ok) return retry(`issuemd: E130 '${file}' changed after it was read; re-read and retry\n` + written.releaseWarning, "ledger-changed");
    } catch (error) {
      return writeFailure(file, error);
    }
  }
  // Written after the ledger so a failed conversion never leaves a report
  // that describes a write that did not happen.
  const receipt = "adopted ledger";
  const receiptLine = unchanged ? "" : writeReceipt(file, receipt, target) + hardLinkNote(file, loaded) + releaseWarning;
  const failed = writeReport();
  if (failed) return { ...failed, stderr: receiptLine + failed.stderr };
  // Same words as every other no-op write, and as this command's --dry-run:
  // a retrying caller can tell "already converted" from "just converted".
  return {
    code: 0,
    stdout: (unchanged ? "(no changes)\n\n" : "") + report,
    stderr: receiptLine,
    meta: { dryRun: false, snapshot: snapshotOf(target), snapshotBefore: loaded.snapshot, receipt, report, warnings: [] },
  };
}

/** Reports are new files: never overwrite an existing path or a lock name. */
function reportTargetProblem(ledgerPath: string, reportPath: string): string | null {
  const base = basename(reportPath).toLowerCase();
  if (base.startsWith(".") && base.endsWith(".issuemd-lock")) return "the path is reserved for an issuemd lock";
  const real = (path: string) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  if (real(reportPath) === real(ledgerPath)) return "it is the ledger being adopted";
  try {
    lstatSync(reportPath);
    return "the file exists; choose a new report path";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return `cannot inspect the report path: ${(error as Error).message}`;
  }
}

/** Decisions that only record where unrecognised text was kept verbatim. */
const KEPT_KINDS = new Set<Decision["kind"]>(["cited-table", "kept-row", "foreign-section", "preamble", "orphan-body", "section-prose", "kept-section-text"]);

/**
 * Three parts (dogfood #17): what changed mechanically, what was kept
 * verbatim, and the semantic defaults adopt applied — those are written too
 * (a dry run says "would be"), each naming the side it chose; review them.
 */
function renderAdoptReport(file: string, changes: string[], decisions: Decision[], dryRun = false): string {
  const out = [`adopt: ${file}`, ""];
  out.push("机械改动：");
  out.push(...(changes.length ? changes.map((change) => `  - ${change}`) : ["  （无）"]));
  const kept = decisions.filter((decision) => KEPT_KINDS.has(decision.kind));
  const defaults = decisions.filter((decision) => !KEPT_KINDS.has(decision.kind));
  const section = (title: string, list: Decision[]) => {
    out.push("", `${title}（${list.length}）：`);
    if (list.length === 0) out.push("  （无）");
    const group = new Map<string, Decision[]>();
    for (const decision of list) {
      const entries = group.get(decision.kind) ?? [];
      entries.push(decision);
      group.set(decision.kind, entries);
    }
    for (const [kind, entries] of group) {
      out.push(`  ${kind} x${entries.length}`);
      for (const decision of entries) {
        const id = decision.id ? ` #${decision.id}` : "";
        const pair = decision.table != null
          ? `\n      表: ${decision.table}\n      文: ${decision.body ?? ""}`
          : "";
        // `L` is the output file; a decision with nothing left to point at in
        // the output falls back to the input coordinate, never a fake `L0`.
        const where = decision.line > 0
          ? `L${decision.line}`
          : decision.sourceLine != null ? `源 L${decision.sourceLine}` : "L?";
        out.push(`    ${where}${id} ${decision.message}${pair}`);
      }
    }
  };
  section("原样保留的内容", kept);
  section(dryRun ? "将按默认处理、请复核的决定（真实运行时会写入）" : "已按默认处理、请复核的决定（已写入）", defaults);
  return out.join("\n") + "\n";
}

function syncFixHashes(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  warnings: Diagnostic[],
  v: Values,
): CliResult {
  const problem = hasCloseNoteSignatures(ledger.lines) ? inventoryCloseNotes(ledger).problems[0] : undefined;
  if (problem) return err(`issuemd sync --fix-hashes: W273 at L${problem.line}; repair close note history first\n`, 3);
  const lines = [...loaded.lines];
  const hashWarnings = warnings.filter(({ code }) => code === "W202");
  const fenced = fencedLines(lines, true);
  const visibility = bodyVisibility(lines, fenced);
  const rawHtml = htmlBlockLines(lines, fenced);
  const repairRanges = hashRepairRanges(lines, fenced);
  const tableLines = new Set<number>();
  for (const block of ledger.blocks) {
    for (let offset = 0; offset < block.rows.length; offset++) tableLines.add(block.line + offset);
  }
  const openIds = new IdSet(ledger.rows.open.flatMap((row) => row.ids));
  const closedIds = new IdSet(ledger.rows.closed.flatMap((row) => row.ids));
  const allBodyLines = new Set<number>();
  const editableBodyLines = new Set<number>();
  const headings = new Set<number>(ledger.sections.map(({ line_start }) => line_start));
  for (const block of bodyBlocks(ledger)) {
    for (let line = block.line; line <= block.end; line++) allBodyLines.add(line);
    if (!openIds.has(block.id) || closedIds.has(block.id)) continue;
    for (let line = block.line + 1; line <= block.end; line++) editableBodyLines.add(line);
  }
  const appendixLines = new Set<number>();
  const archivePayloadLines = new Set<number>();
  const malformedArchiveLines = new Set<number>();
  const noteLines = closeNoteProtectedLines(ledger);
  const archiveIndex = discoverArchives(ledger);
  for (const appendix of archiveIndex.appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) appendixLines.add(line);
  }
  for (const { section: archive } of archiveIndex.archives) {
    headings.add(archive.line_start);
    const range = archivePayloadRange(ledger, archive, fenced);
    if (!range) {
      for (let line = archive.line_start; line <= archive.line_end; line++) malformedArchiveLines.add(line);
    } else {
      for (let line = range.start; line <= range.end; line++) archivePayloadLines.add(line);
    }
  }

  const edits: { line: number; column: number; hash: string; id?: string; start: number; end: number }[] = [];
  const skipped: { line: number; column?: number; reason: string }[] = [];
  for (const warning of hashWarnings) {
    const line = lines[warning.line - 1] ?? "";
    const hash = /Possible pinned commit hash: ([0-9a-f]{7,40})/.exec(warning.message)?.[1];
    const span = hashSpans(line).find((candidate) => candidate.hash === hash &&
      Array.from(line.slice(0, candidate.start)).length + 1 === warning.column);
    if (!span) {
      skipped.push({ line: warning.line, column: warning.column, reason: "source span could not be resolved" });
      continue;
    }
    let reason: string | undefined;
    if (tableLines.has(warning.line)) reason = "parsed table cell; preserve table ids and syntax";
    else if (headings.has(warning.line)) reason = "managed or structural heading";
    else if (noteLines.has(warning.line) || hasCloseNoteSignatures([line])) reason = "frozen close note history";
    else if (malformedArchiveLines.has(warning.line)) reason = "malformed archive subtree is read-only";
    else if (archivePayloadLines.has(warning.line)) reason = "frozen archive payload";
    else if (hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) != null) {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges);
    }
    else if (rawHtml[warning.line - 1]) reason = "raw HTML block";
    else if (fenced[warning.line - 1]) reason = "fenced code";
    else if (visibility.hidden[warning.line - 1] || inCommentSpan(line, span.start + 1)) reason = "HTML comment text";
    else if (!editableBodyLines.has(warning.line) && !appendixLines.has(warning.line)) {
      reason = allBodyLines.has(warning.line) ? "body is not open" : "outside open bodies and appendix prose";
    } else {
      reason = hashRepairContextSkipReason(line, warning.line - 1, span, repairRanges) ?? hashRepairSkipReason(line, span);
    }    if (reason) skipped.push({ line: warning.line, column: warning.column, reason });
    else edits.push({ line: warning.line, column: warning.column!, hash: span.hash, ...(warning.id ? { id: warning.id } : {}), start: span.start, end: span.end });
  }

  const editsByLine = new Map<number, typeof edits>();
  for (const edit of edits) {
    const group = editsByLine.get(edit.line) ?? [];
    group.push(edit);
    editsByLine.set(edit.line, group);
  }
  for (const [lineNo, group] of editsByLine) {
    let text = lines[lineNo - 1]!;
    for (const edit of group.sort((a, b) => b.start - a.start)) {
      text = `${text.slice(0, edit.start)}\`${text.slice(edit.start, edit.end)}\`${text.slice(edit.end)}`;
    }
    lines[lineNo - 1] = text;
  }
  let remaining = 0;
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    ...(edits.length ? { receipt: "sync --fix-hashes" } : {}),
    observeCheck(report) {
      remaining = report.warnings.filter(({ code }) => code === "W202").length;
    },
    validateCandidate() {
      if (v["require-complete"] && remaining > 0) {
        return err(`issuemd sync --fix-hashes: --require-complete found ${remaining} remaining W202 warning(s); nothing written\n`, 3);
      }
      return undefined;
    },
  });
  const wrapVerb = result.code === 0 ? "wrapped" : "would wrap";
  const notes = [
    ...edits.map(({ line, column, id, hash }) => `${wrapVerb} W202${id ? ` #${id}` : ""} at L${line}:${column}: ${hash}`),
    ...skipped.map(({ line, column, reason }) => `skipped W202 at L${line}${column == null ? "" : `:${column}`}: ${reason}`),
  ];
  const summary = `W202: wrapped ${edits.length}, skipped ${skipped.length}, remaining ${remaining}\n`;
  return { ...result, stderr: `${result.stderr}${summary}${notes.length ? `${notes.join("\n")}\n` : ""}` };
}

/**
 * `sync --criteria-items`: record the item boundaries of closed cells that an
 * older close flattened. Only cells whose `；`-parts all carry a list marker
 * are recorded; anything else is listed as unprovable rather than guessed.
 * Rows that already have a record are left alone (reopen reclaimed them).
 */
function syncCriteriaItems(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  // Heuristic splits describe what the cell *could* have been, not what it
  // was; a frame written from them would turn a guess into record truth
  // (independent review of #169). Preview lists the proposed items and the
  // snapshot; applying needs --confirm --if-unchanged, so the operator has
  // seen and accepted these exact boundaries.
  const inventory = inventoryCriteriaItemsRecords(ledger);
  if (v["drop-record"] != null) return syncDropCriteriaRecord(file, loaded, ledger, errors, inventory, v["drop-record"], v);
  // A record the pre-#211 splitter wrote is fingerprint-valid, so nothing
  // here would replace it. Name it in the preview, and refuse --confirm while
  // it exists: applying other boundaries would look like "the ledger's items
  // are now verified" while a wrong split is still record truth (#211
  // criterion 3). The exit is --drop-record ID.
  const wrong = unprovenCriteriaItemsRecords(ledger).map(({ id, line, cell }) => {
    const offsets = unprovenCutOffsets(cell);
    return `wrong-split record #${id} (L${line}): cut at offset ${offsets.join(", ")} of '${clip(cell)}' is not a provable boundary; ` +
      `remove it with --drop-record ${id}`;
  });
  const recorded = new Map(inventory.records.map((record) => [record.id, record]));
  const replace: CriteriaItemsRecord[] = [];
  const create: { id: string; row: (typeof ledger.rows.closed)[number]; items: string[] }[] = [];
  const skipped: string[] = [];
  // A cell moved to the archive file is a short summary; its items are in
  // the frame (round 37 §6.3), so it never gets a record of its own.
  const moved = archivedCriteriaPointers(ledger);
  for (const row of ledger.rows.closed) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = `${row.ids[0]!.start}${row.ids[0]!.suffix}`;
    if (moved.has(id)) continue;
    const cell = criteriaItemsFromCell(row.criteria);
    const existing = recorded.get(id);
    if (existing) {
      if (criteriaCellFingerprint(row.criteria) !== existing.cell) {
        if (cell.items.length > 1) replace.push(existing);
        else skipped.push(`#${id} (L${row.line}): stale record, and the corrected cell has no provable split; remove it with --drop-record ${id}`);
      }
      continue;
    }
    if (cell.items.length > 1) create.push({ id, row, items: cell.items });
    else if (cell.joined) skipped.push(`#${id} (L${row.line}): cannot prove item boundaries in '${shortenNote(row.criteria)}'`);
  }
  const candidates = [
    ...replace.map((record) => ({ id: record.id, record: record as CriteriaItemsRecord | undefined, items: [] as string[] })),
    ...create.map(({ id, items }) => ({ id, record: undefined as CriteriaItemsRecord | undefined, items })),
  ];
  if (candidates.length === 0) {
    const notes = [...(skipped.length ? [`skipped ${skipped.join("; ")}`] : []), ...wrong];
    if (v.confirm && wrong.length > 0) {
      return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
    }
    // Nothing to record: a preview still says so with the snapshot (no next command: nothing to apply).
    const previewing = !!v["dry-run"] || !v.confirm;
    return {
      code: 0, stdout: "(no changes)\n",
      stderr: notes.map((line) => `issuemd sync --criteria-items: ${line}\n`).join("") + (previewing ? snapshotNote(loaded, { kind: "confirm" }) : ""),
      meta: { dryRun: previewing, snapshot: loaded.snapshot, ...(previewing ? {} : { snapshotBefore: loaded.snapshot }), warnings: [] },
    };
  }
  // The operator confirms these exact boundaries, so show the text, not a
  // count: a heuristic split must be read before it becomes record truth.
  const preview = [
    ...candidates.map(({ id, record, items }) => {
      const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
      const proposed = record ? criteriaItemsFromCell(row.criteria).items : items;
      return [`${record ? "replace" : "record"} #${id} from cell '${shortenNote(row.criteria, 80)}':`,
        ...proposed.map((item, index) => `  ${index + 1}. ${item}`)].join("\n");
    }),
    ...skipped.map((entry) => `skip ${entry}`),
    ...wrong,
  ].join("\n") + "\n";
  // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
  const previewOnly = !!v["dry-run"] || !v.confirm;
  if (!previewOnly && v["if-unchanged"] !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items: --confirm needs --if-unchanged ${applyToken(loaded)} (the previewed state's S-I token)\n`, 2);
  }
  if (!previewOnly && wrong.length > 0) {
    return err(`issuemd sync --criteria-items: refusing --confirm while a wrong-split record exists; nothing written:\n${wrong.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }
  // Round 42 A4: records are joined by one blank; the edges' blanks are the
  // insertion point's job (insertBlock), so none is doubled.
  const frames = candidates.flatMap(({ id, record, items: proposed }, index) => {
    const row = ledger.rows.closed.find((candidate) => `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === id)!;
    const items = record ? criteriaItemsFromCell(row.criteria).items : proposed;
    return [...(index === 0 ? [] : [""]), ...serializeCriteriaItemsRecord(id, localDate(), row.criteria, items)];
  });
  const priorRecords = candidates.flatMap(({ record }) => record ? [record] : []);
  const appendix = discoverArchives(ledger).appendices[0];
  let lines = loaded.lines;
  for (const record of [...priorRecords].sort((a, b) => b.start - a.start)) {
    lines = removeAppendixBlock(parseLedger(joinDocument(lines, loaded.doc)), record.start, record.end);
  }
  const fresh = parseLedger(lines.join("\n"));
  const target = discoverArchives(fresh).appendices[0];
  const at = target ? appendixIntroEnd(fresh) ?? target.line_start : appendix?.line_start;
  if (at != null) {
    lines = insertBlock(lines, at + 1, frames);
  } else {
    if (endsInFence(lines, true)) return err("issuemd sync --criteria-items: ledger ends inside an unclosed fence\n", 3);
    lines = [...lines, "", "## 附录", "", ...frames, "", APPENDIX_AUTO];
  }
  const result = commit(file, loaded, errors, lines, previewOnly, {
    report: preview,
    receipt: `recorded criteria items for ${candidates.length} closed row(s)`,
    apply: { kind: "confirm" },
    validateCandidate(candidate) {
      if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidate)) {
        return err("issuemd sync --criteria-items: refusing to write; existing archive framing would change\n", 3);
      }
      return undefined;
    },
  });
  return result;
}

/**
 * `sync --criteria-items --drop-record ID` (round 37 B2): remove one id's
 * criteria items record, with the blank separators the writer owns (the same
 * range reopen reclaims). After it the read falls back to the cell itself.
 * Same protocol as recording: preview (bare or --dry-run, exit 0), then
 * --confirm --if-unchanged S-I from the preview.
 */
function syncDropCriteriaRecord(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  inventory: ReturnType<typeof inventoryCriteriaItemsRecords>,
  idText: string,
  v: Values,
): CliResult {
  const ownProblems = inventory.problems.filter((problem) => problem.id === idText);
  if (ownProblems.length > 0) {
    return err(`issuemd sync --criteria-items --drop-record: #${idText}'s record is malformed (${ownProblems.map((p) => `L${p.line}: ${p.message}`).join("; ")}); nothing written\n`, 3);
  }
  // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
  const previewOnly = !!v["dry-run"] || !v.confirm;
  const record = inventory.records.find((candidate) => candidate.id === idText);
  // A retry of an applied drop, guarded by the current snapshot, asks for the
  // state the ledger is already in: same answer as every other write verb.
  if (!record && v.confirm && v["if-unchanged"] === loaded.snapshot) {
    return {
      ...ok("(no changes)\n"),
      stderr: previewOnly ? snapshotNote(loaded, { kind: "confirm" }) : "",
      meta: { dryRun: previewOnly, snapshot: loaded.snapshot, ...(previewOnly ? {} : { snapshotBefore: loaded.snapshot }), warnings: [], id: idText },
    };
  }
  if (!record) return err(`issuemd sync --criteria-items --drop-record: no criteria items record for #${idText}; nothing written\n`, 2);
  const row = ledger.rows.closed.find((candidate) => candidate.ids.length === 1 && `${candidate.ids[0]!.start}${candidate.ids[0]!.suffix}` === idText);
  const fallback = row ? criteriaItemsFromCell(row.criteria).items : [];
  const preview = [
    `drop record #${idText} (L${record.start}-L${record.end}) with ${record.items.length} item(s):`,
    ...record.items.map((item, index) => `  ${index + 1}. ${item}`),
    row
      ? `after: #${idText} reads its cell '${clip(row.criteria)}' as ${fallback.length} item(s)`
      : `after: no closed row #${idText} uses this record`,
  ].join("\n") + "\n";
  if (!previewOnly && v["if-unchanged"] !== loaded.snapshot) {
    return err(`issuemd sync --criteria-items --drop-record: --confirm needs --if-unchanged ${applyToken(loaded)} (the previewed state's S-I token)\n`, 2);
  }
  const lines = removeAppendixBlock(ledger, record.start, record.end);
  const result = commit(file, loaded, errors, lines, previewOnly, {
    report: preview,
    receipt: `#${idText} criteria items record dropped`,
    apply: { kind: "confirm" },
    validateCandidate(candidate) {
      const others = (inv: ReturnType<typeof inventoryCriteriaItemsRecords>) =>
        JSON.stringify(inv.records.filter((r) => r.id !== idText).map(({ id, cell, items }) => ({ id, cell, items })));
      const after = inventoryCriteriaItemsRecords(candidate);
      if (others(after) !== others(inventory) || after.records.some((r) => r.id === idText)) {
        return err("issuemd sync --criteria-items --drop-record: refusing to write; another record would change\n", 3);
      }
      return undefined;
    },
  });
  return result.meta ? { ...result, meta: { ...result.meta, id: idText } } : result;
}

/** Quote a one-line cell verbatim (no JSON escaping), clipped for a message. */
function clip(text: string, max = 100): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/** Items in `before` that `after` no longer has, by normalized text (order-free). */
function multisetDifference(before: string[], after: string[]): string[] {
  const remaining = new Map<string, { text: string; count: number }>();
  for (const item of after) {
    const key = item.replace(/\s+/g, " ").trim();
    const entry = remaining.get(key) ?? { text: item, count: 0 };
    entry.count++;
    remaining.set(key, entry);
  }
  const lost: string[] = [];
  for (const item of before) {
    const key = item.replace(/\s+/g, " ").trim();
    const entry = remaining.get(key);
    if (entry && entry.count > 0) entry.count--;
    else lost.push(item);
  }
  return lost;
}

const errorIdentity = (diagnostics: Diagnostic[]) => diagnostics
  .map(({ code, id, message, expected, actual }) => `${code}|${id ?? ""}|${message}|${expected ?? ""}|${actual ?? ""}`)
  .sort()
  .join("\n");

/** Delete one explicitly confirmed kept-body archive; the closed row stays. */
function cmdPrune(rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.prune.usage}\n`, 2);
  const dry = !!v["dry-run"];
  const confirm = !!v.confirm;
  if (dry === confirm) return err("issuemd prune: choose exactly one of --dry-run or --confirm\n", 2);
  if (confirm && v["if-unchanged"] == null) {
    return err("issuemd prune: --confirm requires --if-unchanged SNAPSHOT from the preview\n", 2);
  }
  if (!confirm && v["if-unchanged"] != null) {
    return err("issuemd prune: --if-unchanged belongs with --confirm\n", 2);
  }
  const opened = openLedger(file, confirm ? v["if-unchanged"] : undefined);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const toArchive = !!v["to-archive"];
  const found = prunableArchive(ledger, idText);
  if (found.refusal) {
    // A body already moved to the archive file has a pointer instead of a
    // kept-body archive (round 36 spec §8). Frames are never deleted in v1;
    // re-running --to-archive is a no-op once the frame is proven present.
    const own = archivedPointers(ledger).filter((pointer) => pointer.kind === "body" && pointer.id === idText);
    if (found.refusal.code === 1 && own.length === 1) {
      const frame = readArchivedFrame(loaded.path, "body", idText, own[0]!.sha16);
      if (!toArchive) {
        return err(`issuemd prune: #${idText}'s kept body is in ${frame.name ?? "the archive file"}; frames there are never pruned (v1)\n`, 2);
      }
      if ("problem" in frame) return err(`issuemd prune: #${idText}'s pointer leads nowhere: ${frame.problem} (W278); nothing written\n`, 3);
      return dry ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(loaded, { kind: "confirm" }), meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } } : { ...ok("(no changes)\n"), meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
    }
    const locations = found.refusal.lines.map((line) => `L${line}`).join(", ");
    const where = locations ? ` (${locations})` : "";
    return err(`issuemd prune: #${idText}: ${found.refusal.reason}${where}; nothing written\n`, found.refusal.code);
  }
  const { start, end } = found.target;
  const candidate = removeAppendixBlock(ledger, start, end);
  const candidateLines = terminate(candidate, loaded.doc, loaded.lines);
  const candidateDoc = parseLedger(joinDocument(candidateLines, loaded.doc));
  const afterErrors = checkParsedLedger(candidateDoc, file).errors;
  if (errorIdentity(errors) !== errorIdentity(afterErrors)) {
    return err("issuemd prune: refusing to write; the deletion would change existing check errors\n", 3);
  }
  if (JSON.stringify(archivePayloadSnapshot(candidateDoc, idText)) !== JSON.stringify(archivePayloadSnapshot(ledger, idText)) ||
      JSON.stringify(archiveFramingSnapshot(candidateDoc, idText)) !== JSON.stringify(archiveFramingSnapshot(ledger, idText))) {
    return err("issuemd prune: refusing to write; another archive's payload or framing would change\n", 3);
  }
  if (!toArchive) {
    return commit(file, loaded, errors, candidateLines, dry, {
      report: `pruned #${idText} archive at L${start}-L${end}\n`,
      receipt: `#${idText} archive pruned`,
      apply: { kind: "confirm" },
      archivedMarkers: { hint: `Move the kept body into a frame instead, pointers included: issuemd prune ${file} ${idText} --to-archive\n` },
    });
  }
  // --to-archive: the frame payload is exactly what reopen would restore from
  // this archive (spec §2): the v2/v3 payload, or for legacy the lines after
  // the heading, original H3 and provenance included.
  const inventory = discoverArchives(ledger);
  const located = locateArchivePayload(ledger, found.target.section, inventory.masks).range!;
  const payload = located.version === "legacy"
    ? loaded.lines.slice(found.target.section.line_start, located.end)
    : loaded.lines.slice(located.start - 1, located.end);
  let frame: FrameInput;
  let moved: string[];
  try {
    frame = { kind: "body", key: idText, date: localDate(), payload };
    serializeArchiveFrame(frame);
    moved = setArchivedPointer(candidateLines, parseLedger(candidateLines.join("\n")), idText, payloadSha(payload).slice(0, 16));
  } catch (error) {
    return err(`issuemd prune: #${idText}'s kept body cannot become an archive frame: ${(error as Error).message}; nothing written\n`, 3);
  }
  // Unlike close, moving a kept body is optional: refuse rather than let
  // `new` reuse ids that only its prose kept reserved (same rule as section --drop).
  const freed = freedIds(ledger, parseLedger(joinDocument(moved, loaded.doc)), archiveForReservations(file).archive);
  if (freed) {
    return err(`issuemd prune: moving #${idText}'s kept body out would free ids it reserves by reference (${freed}); nothing written\n`, 3);
  }
  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const { result, archive: written } = commitWithArchive(file, loaded, errors, moved, dry, [frame], {
    report: `moved #${idText} kept body (L${start}-L${end}, ${payload.length} lines) to ${archiveName}\n`,
    receipt: `#${idText} kept body moved to ${archiveName}`,
    apply: { kind: "confirm" },
    archiveRefusal: (reason) => ({ stderr: `issuemd prune: ${reason}; nothing written\n` }),
  });
  if (result.code !== 0 || !written || !result.meta) return result;
  // Same `archive` envelope as a backing-up close, so scripts read one shape.
  const described = written.frames[0]!;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, extra: { ...result.meta.extra, archive: {
      file: written.name, kind: described.kind, key: described.key, sha256: described.sha256, lines: described.lines,
      bytes: described.bytes, appended: described.appended, created: written.created, durable: written.durable,
    } } },
  };
}

/**
 * `expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S)` (round 40
 * spec §3.2, §11 B1/B2/S1; dogfood #246): closed single-id rows move byte for
 * byte into a plain Markdown file and their ids into the expunged marker.
 * Order (§11 B1, as for the archive file): read and gate outside the lock →
 * lock → re-read the ledger bytes (changed: exit 4) → write the target whole,
 * atomically → read it back → replace the ledger. A crash after the target
 * landed leaves rows there that a rerun recognises and does not append again.
 */
function expungeOperationDestination(path: string, parent: { dev: number; ino: number }): string {
  return JSON.stringify([path, parent.dev, parent.ino]);
}

function cmdExpunge(rest: string[], v: Values): CliResult {
  const verb = "issuemd expunge";
  const [file, ...ids] = rest;
  if (file == null || ids.length === 0) return err(`usage: ${COMMANDS.expunge.usage}\n`, 2);
  const to = v.to;
  if (to == null || to === "") return err(`${verb}: needs --to PATH, the plain Markdown file the rows move to\n`, 2);
  const dry = !!v["dry-run"];
  if (!dry && v["if-unchanged"] == null) {
    return err(`${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const plan = planExpunge(ledger, file, ids);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  let prepared: ReturnType<typeof prepareExpungeTarget>;
  try {
    prepared = prepareExpungeTarget(loaded.path, to, plan.header, plan.rows, plan.attachments);
  } catch (error) {
    return writeFailure(to, error);
  }
  if ("refusal" in prepared) return err(`${verb}: ${prepared.refusal}; nothing written\n`, prepared.code);
  if ((dry || runInputs.gate?.operation != null) && expungeOperationDestination(prepared.path, prepared.parent) !== runInputs.destination) {
    return retry(`${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const destination = { ids: plan.ids.map(Number), path: prepared.recordedPath };
  const destinations = inventoryExpungeTo(parseLedger(joinDocument(plan.lines, loaded.doc)));
  const lines = setExpungeTo(plan.lines, destinations, destination);
  const after = parseLedger(joinDocument(lines, loaded.doc));
  const expungedSet = new Set(plan.ids);
  // The expunged ids themselves stay reserved by the marker; anything else freed is refused.
  const freed = freedIdList(ledger, after, archiveForReservations(file).archive).filter((entry) => !expungedSet.has(entry.replace(/^#/, "")));
  if (freed.length > 0) return err(`${verb}: removing the row(s) and their attachments would free ids they reserve by reference (${freed.join(", ")}); nothing written\n`, 3);
  const conservation = expungeConservationProblem(ledger, after, plan);
  if (conservation) return err(`${verb}: refusing to write; ${conservation}; nothing written\n`, 3);
  const named = plan.ids.map((id) => `#${id}`);
  const receipt = `expunged ${receiptIds(named, !!v.json)} → ${to} (destination recorded in issuemd:expunged-to)`;
  const how = !prepared.current ? "creates the file" : prepared.appendedRows === plan.rows.length ? "appends" : `appends ${prepared.appendedRows}; ${plan.rows.length - prepared.appendedRows} already there`;
  const carried = plan.attachments.map(({ id, chunks }) => `  #${id} attachments: ${chunks.reduce((total, chunk) => total + chunk.length, 0)} line(s) in ${chunks.length} block(s) → '## Attachments of #${id}'\n`).join("");
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, !!v.json)}: ${plan.rows.length} row(s) → ${to} (+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the ledger's directory\n`;
  const removedLine = (line: number) => plan.removed.some(({ start, end }) => line >= start && line <= end);
  const gated = gateCandidate(file, loaded, errors, lines, {
    report,
    expunged: expungedSet,
    // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
    archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
  });
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const extra = {
    expunged: plan.ids,
    attachments: plan.attachments.map(({ id, chunks }) => ({ id, blocks: chunks.length, lines: chunks.reduce((total, chunk) => total + chunk.length, 0) })),
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current },
  };
  if (dry) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "﻿" : "") + targetTailDiff(prepared);
    return {
      code: 0, stdout: diff, stderr: (gated.report ?? "") + snapshotNote(loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: previewReceipt(receipt), report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
    };
  }
  const changedInputs = inputsRefusal(file, loaded.path);
  if (changedInputs) return changedInputs;
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  const target = prepared;
  const source = joinDocument(loaded.lines, loaded.doc);
  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  let landed = false;
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { targetNote: string; ledgerNote: string }>>;
  try {
    locked = withLedgerLock(loaded.path, (ownsLock) => {
      testStage("expunge-locked");
      const changed = lockedLedgerChange(file, loaded.path, sourceSha);
      if (changed) return changed;
      if (!ownsLock()) return { refusal: () => lockLost(file, "nothing written") };
      const published = publishExpungeTarget(target, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(file, "nothing written") };
      if ("refusal" in published) return { refusal: () => publicationRefusal(file, loaded.snapshot, published.code, { stderr: `${verb}: ${published.refusal}\n` }) };
      landed = true;
      const targetNote = published.durable ? "" : `note: ${to} written; durability not confirmed (directory fsync: ${published.code ?? "unknown"})\n`;
      testStage("ledger-write");
      const kept = `the rows are in '${to}' (harmless; a rerun finds them and does not append them again)`;
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) return { refusal: () => lockLost(file, `the ledger was not changed; ${kept}`) };
      if (!written.ok) return { refusal: () => retry(`issuemd: E130 '${file}' changed after it was read; the ledger was not changed; ${kept}. Re-read and retry\n`, "ledger-changed") };
      return { targetNote, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${code ? `${code}: ` : ""}${message}\n`, 2);
    }
    return writeFailure(file, error);
  }
  if ("locked" in locked) return locked.locked;
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { ...refusal, stderr: refusal.stderr + locked.releaseWarning };
  }
  const created = target.current ? "" : `note: created ${to} — commit it together with the ledger\n`;
  return {
    code: 0, stdout: "",
    stderr: (gated.report ?? "") + writeReceipt(file, receipt, content) + created + value.targetNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
  };
}

function cmdSync(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.sync.usage}\n`, 2);
  }
  if (v["drop-record"] != null && !v["criteria-items"]) {
    return err("issuemd sync: --drop-record requires --criteria-items\n", 2);
  }
  if (v["require-complete"] && !v["fix-hashes"]) {
    return err("issuemd sync: --require-complete requires --fix-hashes\n", 2);
  }
  const modes = [!!v.guide, !!v["fix-tables"], !!v.titles, !!v["criteria-labels"], !!v["merge-nearby"], !!v["criteria-items"], !!v["fix-hashes"], !!v.expunged, !!v["archive-lost"], !!v["blank-lines"]].filter(Boolean).length;
  if (modes === 0) return err("issuemd sync: choose --guide, --fix-tables, --titles, --criteria-labels, --merge-nearby, --criteria-items, --fix-hashes, --expunged or --archive-lost\n" +
    "  --blank-lines is also available for appendix blank runs (W286)\n", 2);
  if (modes > 1) return err("issuemd sync: run one mode at a time\n", 2);
  if ((v["move-progress"] || v["drop-progress"]) && !v.titles) {
    return err("issuemd sync: --move-progress/--drop-progress require --titles\n", 2);
  }
  if (v.prefer != null && !v.titles) {
    return err("issuemd sync: --prefer only applies to --titles\n", 2);
  }
  if ((v["move-progress"] || v["drop-progress"]) && v.prefer === "table") {
    return err("issuemd sync: --move-progress/--drop-progress apply to --prefer body (the table summary is replaced)\n", 2);
  }
  if (v["move-progress"] && v["drop-progress"]) {
    return err("issuemd sync: choose --move-progress or --drop-progress, not both\n", 2);
  }
  const prefer = v.prefer ?? "body";
  if (prefer !== "body" && prefer !== "table") {
    return err(`issuemd sync: --prefer expects body or table, got '${prefer}'\n`, 2);
  }

  const opened = openLedger(file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  if (v["fix-hashes"]) return syncFixHashes(file, loaded, ledger, errors, opened.warnings, v);
  if (v["criteria-items"]) return syncCriteriaItems(file, loaded, ledger, errors, v);
  if (v.expunged) return syncExpunged(file, loaded, ledger, errors, v);
  if (v["archive-lost"]) return syncArchiveLost(file, loaded, ledger, errors, v);
  if (v["blank-lines"]) return syncBlankLines(file, loaded, ledger, errors, v);
  let lines = loaded.lines;

  if (v.guide) {
    // Only the owning section counts. A lookalike marker indented under a
    // list in 附录 used to make the rewrite silently do nothing ("(no
    // changes)", exit 0) while check kept failing. Each block is rewritten
    // against a fresh parse because the first rewrite shifts every later line.
    const blocks = [
      { title: "怎么用", begin: "<!-- issuemd:guide:begin -->", end: "<!-- issuemd:guide:end -->", content: guideBlockLines() },
      { title: "状态口径", begin: "<!-- issuemd:statuses:begin -->", end: "<!-- issuemd:statuses:end -->", content: statusBlockLines() },
    ];
    for (const block of blocks) {
      const section = parseLedger(lines.join("\n")).sections
        .find((candidate) => candidate.level === 2 && candidate.title === block.title);
      if (!section) return err(`issuemd sync --guide: the ${block.title} section is missing\n`, 3);
      const range = { start: section.line_start, end: section.line_end };
      if (!markerPair(lines, block.begin, block.end, range)) {
        return err(
          `issuemd sync --guide: 「${block.title}」 must contain exactly one ordered ${block.begin} / ${block.end} pair\n`,
          3,
        );
      }
      lines = rewriteBlock(lines, block.begin, block.end, block.content, range);
    }
    let remaining: Diagnostic[] = [];
    const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
      receipt: "sync --guide",
      observeCheck(report) { remaining = report.warnings.filter(({ code }) => code === "W203"); },
    });
    if (result.code !== 0 || remaining.length === 0) return result;
    const heading = `issuemd sync --guide: ${v["dry-run"] ? "candidate " : ""}W203 references need manual review (correct or remove the reference, or restore the section):\n`;
    return { ...result, stderr: result.stderr + heading + formatDiagnostics(remaining) + "\n" };
  }

  if (v["fix-tables"]) {
    lines = fixTables(lines, ledger);
    return commit(file, loaded, errors, lines, !!v["dry-run"], { receipt: "sync --fix-tables" });
  }

  if (v["criteria-labels"]) return syncCriteriaLabels(file, loaded, ledger, errors, v);
  if (v["merge-nearby"]) return syncMergeNearby(file, loaded, ledger, errors, v);
  return syncTitles(file, loaded, ledger, errors, prefer, v);
}

/**
 * `sync --expunged` (round 40 Task 3, dogfood #245): fold every id W282 reports
 * as missing (read with the sibling archive, like `check`) into the expunged
 * marker, so existing gaps are recorded once. Nothing missing: `(no changes)`.
 */
function syncExpunged(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  const archive = archiveForCheck(file);
  const report = checkParsedLedger(ledger, file, archive ? { archive } : {});
  // Round 41 A9: ids W271 calls "registered, row removed" are retired too;
  // the same helper words them in check, so the two cannot disagree.
  const framed = archivedCitations(archive?.parsed).flatMap(({ ids }) => ids);
  const removed = registeredRemovedIds(ledger, missingProseReferences(ledger, framed));
  const missing = [...new Set([...(report.warnings.find(({ code }) => code === "W282")?.missingIds ?? []), ...removed])].sort((a, b) => a - b);
  const notes = missingIdsNotes(ledger).map((note) => `note: ${note}\n`).join("");
  if (missing.length === 0) {
    const result = commit(file, loaded, errors, loaded.lines, !!v["dry-run"], { receipt: "sync --expunged" });
    return notes && result.stdout === "(no changes)\n" ? { ...result, stdout: notes + result.stdout } : result;
  }
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd sync --expunged needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const lines = setIdMarker(loaded.lines, ledger, "expunged", [...expungedIds(ledger).ids, ...missing]);
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], { receipt: "sync --expunged" });
  return v["dry-run"] && result.code === 0
    ? { ...result, stderr: result.stderr + "note: if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good\n" }
    : result;
}

/**
 * `sync --archive-lost` (round 41 B3/E3): the archive file is gone for good,
 * so every pointer into it becomes a visible lost-record line. Only when the
 * file is missing (not unreadable, foreign or ambiguous: exit 3) and no
 * sibling `*.archive.md` holds the frames (a copied ledger: exit 2). No
 * pointer: `(no changes)`.
 */
function syncArchiveLost(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  const relied = reliedPointers(ledger);
  if (relied.length === 0) return commit(file, loaded, errors, loaded.lines, !!v["dry-run"], { receipt: "sync --archive-lost" });
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err("issuemd sync --archive-lost needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  let prepared: ReturnType<typeof prepareArchive>;
  try {
    prepared = prepareArchive(loaded.path, { pointers: relied });
  } catch (error) {
    return err(`issuemd sync --archive-lost: ${(error as Error).message}\n`, 2);
  }
  if (!("refusal" in prepared)) {
    return err(`issuemd sync --archive-lost: '${prepared.name}' is there; --archive-lost only records pointers into a missing archive file. ` +
      "Nothing written; see 'issuemd check' W278 for the pointers' state\n", 3);
  }
  if (!prepared.archiveMissing) {
    // The refusal is worded for close; --keep-body/--drop-body mean nothing here.
    const reason = prepared.refusal.replace(/;? ?(?:nothing written; )?use --keep-body or --drop-body$/, "");
    return err(`issuemd sync --archive-lost: ${reason}; --archive-lost only applies when the archive file is missing (see 'issuemd check' W278). Nothing written\n`, 3);
  }
  const name = prepared.archiveName!;
  const holders = archiveHolders(prepared.siblings ?? [], relied);
  if (holders.length > 0) {
    const named = holders.slice(0, 3).map(({ name: sibling }) => `'${sibling}'`).join(", ");
    return err(`issuemd sync --archive-lost: ${named} beside the ledger ${holders.length === 1 ? "holds" : "each hold"} every frame it points to, so nothing is lost: ` +
      `${archiveCopyFix(holders.length === 1 ? named : "the one it came from", name, basename(loaded.path))} (see 'issuemd check' W278). Nothing written\n`, 2);
  }
  const plan = planArchiveLost(ledger, loaded.lines, name, localDate(), shellQuote(file));
  // Final review C1: recording a loss must never change how an open issue's criteria read.
  const moved = criteriaProjectionChanges(ledger, plan.lines);
  if (moved.length > 0) {
    return err(`issuemd sync --archive-lost: the rewrite would change how the criteria of ${moved.map((id) => `#${id}`).join(", ")} read ` +
      `(criteriaItems, boundaries or W206/W261/W264/W268/W281/W285); nothing written. Review those bodies (issuemd check ${shellQuote(file)}) and report this\n`, 3);
  }
  const dryRun = !!v["dry-run"];
  const leftLines = plan.left.map((entry) => `left: ${entry.reason}: L${entry.line} ${describeLostPointer(entry)}\n`).join("");
  const extra = { lost: plan.lost, left: plan.left };
  if (plan.lost.length === 0) {
    const result = commit(file, loaded, errors, loaded.lines, dryRun, { receipt: "sync --archive-lost", ...(leftLines ? { report: leftLines } : {}), extra });
    // Round 41 J1: only kept bodies hold what is left; reopening one is the way on.
    const kept = plan.left.length > 0 && plan.left.every(({ keptId }) => keptId !== undefined) ? plan.left[0]!.keptId! : undefined;
    if (result.code !== 0 || kept === undefined) return result;
    const nextCommand = `issuemd reopen ${shellQuote(file)} ${kept}`;
    return { ...result, stderr: result.stderr + `next: ${nextCommand}\n`, meta: { ...result.meta!, nextCommand } };
  }
  const receipt = `sync --archive-lost: ${plan.lost.length} pointer(s) into ${name} recorded as lost`;
  const report = (dryRun ? `preview: ${receipt}\n` : "") +
    plan.lost.map((entry) => `${describeLostPointer(entry)} → recorded as lost\n`).join("") + leftLines +
    `note: irreversible — if ${name} is found later, put it back with git instead of reusing it; its frames would be orphans (W279)\n`;
  return commit(file, loaded, errors, plan.lines, dryRun, {
    receipt, report, extra,
    archivedMarkers: { allowDrop: plan.allowDrop },
    lostNotes: plan.lostNotes,
  });
}

/**
 * `sync --blank-lines` (round 42 A4, #271): collapse every blank run W286
 * reports inside `## 附录` to one line. The same predicate decides what W286
 * reports, so `(no changes)` means check has nothing left to report. Never
 * adds a blank line and never touches an excluded region.
 */
function syncBlankLines(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  const dryRun = !!v["dry-run"];
  if (!dryRun && v["if-unchanged"] == null) {
    return err("issuemd sync --blank-lines needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n", 2);
  }
  const { lines, changed } = collapseBlankRuns(ledger);
  if (changed.length === 0) {
    return commit(file, loaded, errors, loaded.lines, dryRun, { receipt: "sync --blank-lines" });
  }
  const perRun = changed.map((run) => `L${run.start}–L${run.end}: ${run.lines} → 1`).join("\n");
  const report = `${dryRun ? "preview: " : ""}collapse ${changed.length} blank run(s) in ## 附录 to 1 line each\n${perRun}\n`;
  const extra = { blankRuns: changed };
  return commit(file, loaded, errors, lines, dryRun, { receipt: `sync --blank-lines: collapsed ${changed.length} run(s)`, report, extra });
}

function syncMergeNearby(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  const blocks = bodyBlocks(ledger);
  const edits: { block: ReturnType<typeof bodyBlocks>[number]; edit: NearbyMerge }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const block = blocks.find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === id);
    if (!block) continue;
    const bodyLines = loaded.lines.slice(block.line - 1, block.end);
    const merged = mergeNearbyCriteria(bodyLines, block.line - 1);
    // One prose-shaped supplement must not block every other issue in the
    // ledger; name it and keep going, like `--criteria-labels` does.
    if ("error" in merged) {
      skipped.push(`#${id} ${merged.error}`);
      continue;
    }
    if (merged.edit && (merged.edit.removals.length > 0 || merged.edit.canonical)) edits.push({ block, edit: merged.edit });
  }
  const skippedNote = skipped.length ? `issuemd sync --merge-nearby: skipped ${skipped.join("; ")}\n` : "";
  if (edits.length === 0) {
    const result = commit(file, loaded, errors, loaded.lines, !!v["dry-run"]);
    return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
  }

  let lines = [...loaded.lines];
  const receipts: string[] = [];
  // Apply from the bottom up so earlier line numbers stay valid.
  for (const { block, edit } of edits.sort((a, b) => b.block.line - a.block.line)) {
    const body = lines.slice(block.line - 1, block.end);
    // Remove from the bottom up first, then replace the canonical block, so
    // the canonical line numbers (computed before removal) stay valid.
    for (const { line, count } of [...edit.removals].sort((a, b) => b.line - a.line)) {
      body.splice(line - 1, count);
      // Collapse the separator the removed block left behind.
      if (body[line - 2]?.trim() === "" && body[line - 1]?.trim() === "") body.splice(line - 2, 1);
    }
    if (edit.canonical) body.splice(edit.canonical.line - 1, edit.canonical.count, ...edit.canonical.lines);
    lines = [...lines.slice(0, block.line - 1), ...body, ...lines.slice(block.end)];
    const id = `${block.id.start}${block.id.suffix}`;
    for (const { line, label, reason } of edit.removals) {
      const verb = reason === "merged" ? "merged" : reason === "pointer" ? "dropped pointer" : "dropped duplicate";
      // Report the absolute ledger line, like every other verb.
      receipts.push(`#${id} L${block.line + line - 1}: ${verb} **${label}**`);
    }
  }
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], {
    receipt: "sync --merge-nearby",
    report: `${receipts.join("\n")}\n`,
  });
  return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
}

function syncCriteriaLabels(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  v: Values,
): CliResult {
  const bodies = new Map(bodyBlocks(ledger).map((block) => [`${block.id.start}${block.id.suffix}`, block]));
  const changes: { id: string; line: number; oldLabel: string; newLine: string }[] = [];
  const skipped: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) continue;
    const id = spanText(row.ids[0]!);
    const body = bodies.get(id);
    if (!body) continue;
    const bodyLines = loaded.lines.slice(body.line - 1, body.end);
    const repair = criteriaAliasRepair(bodyLines, body.line - 1);
    if (!repair) continue;
    if (!repair.eligible) {
      // With a canonical label present, the nearby block is merged, not renamed (dogfood #104).
      const merge = repair.reason?.startsWith("a canonical") ? `; merge it with issuemd sync ${shellQuote(file)} --merge-nearby` : "";
      const relabel = repair.qualified ? `; ${relabelAdvice(file, id, repair.qualified.label)}` : "";
      skipped.push(`#${id}: ${repair.reason ?? "nearby criteria labels need review"}${merge}${relabel}`);
      continue;
    }
    const candidate = repair.eligible;
    // Renaming prose that is not criteria-shaped would erase W261 and
    // promote a status sentence into the acceptance criteria (dogfood #104).
    const aliasBlock = labelBlock(bodyLines, candidate.line - body.line + 1, bodyLines.length, candidate.label);
    if (!blockHasListItems(aliasBlock) && !v.force) {
      skipped.push(`#${id}: the **${candidate.label}** block has no list items (prose is not criteria); write real criteria with ` +
        `issuemd criteria ${shellQuote(file)} ${id} --criteria-file - (--force renames the prose anyway)`);
      continue;
    }
    const source = loaded.lines[candidate.line - 1]!;
    const parsed = /^([ \t]{0,3})\*\*([^*]+)\*\*(.*)$/.exec(source);
    if (!parsed) continue;
    const colonInside = /[:：]\s*$/.test(parsed[2]!);
    const newLine = `${parsed[1]}**验收判据${colonInside ? "：" : ""}**${parsed[3]}`;
    changes.push({ id, line: candidate.line, oldLabel: candidate.label, newLine });
  }
  const skippedNote = skipped.length ? `issuemd sync --criteria-labels: skipped ${skipped.join("; ")}\n` : "";
  if (changes.length === 0) {
    const result = commit(file, loaded, errors, loaded.lines, !!v["dry-run"]);
    return skippedNote ? { ...result, stderr: result.stderr + skippedNote } : result;
  }
  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.line - a.line)) lines[change.line - 1] = change.newLine;
  const result = commit(file, loaded, errors, lines, !!v["dry-run"], { receipt: "sync --criteria-labels" });
  if (result.code !== 0) return result;
  const receipt = changes.map(({ id, line, oldLabel }) =>
    `updated #${id} criteria label at L${line}: ${JSON.stringify(oldLabel)} → "验收判据"`).join("\n");
  return { ...result, stderr: `${result.stderr}${receipt}\n${skippedNote}` };
}

function syncTitles(
  file: string,
  loaded: Loaded,
  ledger: ReturnType<typeof parseLedger>,
  errors: Diagnostic[],
  prefer: "body" | "table",
  v: Values,
): CliResult {
  // Keyed by the full id: `21` and `21a` are different issues and must not
  // resolve to the same body block.
  const blocks = bodyBlocks(ledger);
  const byId = new Map(blocks.map((block) => [`${block.id.start}${block.id.suffix}`, block]));
  const index = tableRange(ledger, "open");
  if (!index) return err("issuemd sync: the 索引 table is missing\n", 3);

  type Change = { id: string; oldSummary: string; title: string; rowLine: number; bodyLine?: number };
  const changes: Change[] = [];
  // Rows sync cannot touch (several ids share one summary) are reported, so
  // "nothing drifted" and "drifted but skipped" no longer look identical.
  const skipped: string[] = [];
  const unmoved: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
      const drifted = row.ids
        .map((span) => byId.get(spanText(span)))
        .some((block) => block != null && foldWhitespace(unescapeCell(block.title)) !== foldWhitespace(row.summary));
      if (drifted) skipped.push(row.ids.map(spanText).join(", "));
      continue;
    }
    const id = spanText(row.ids[0]!);
    const block = byId.get(id);
    if (!block) continue;
    // `\|` in a heading renders as `|`: not drift (E106 compares the same way).
    const title = unescapeCell(block.title);
    if (foldWhitespace(title) === foldWhitespace(row.summary)) {
      const progress = v["move-progress"] ? matchProgressCue(row.summary) : undefined;
      if (progress) unmoved.push(
        `issuemd sync --titles --move-progress: #${id} still has W260 progress text ` +
        `${JSON.stringify(progress.cue)} at summary column ${progress.column}. ` +
        "Review the issue, use 'issuemd rename FILE ID <title>', then preserve the progress note with 'issuemd body FILE ID --append --body-file -'.\n",
      );
      continue;
    }
    changes.push({ id, oldSummary: row.summary, title, rowLine: row.line, bodyLine: block.line });
  }
  const skippedNote = skipped.length === 0
    ? ""
    : `issuemd sync --titles: skipped ${skipped.length} multi-id row(s) whose summary differs from a body title ` +
      `(split the row first, then re-run): ${skipped.map((ids) => `#${ids}`).join("; ")}\n`;
  const notes = skippedNote + unmoved.join("");
  if (changes.length === 0) {
    // Same contract as every other dry-run: say "(no changes)", give the snapshot.
    return v["dry-run"]
      ? { code: 0, stdout: "(no changes)\n", stderr: snapshotNote(loaded) + notes, meta: { dryRun: true, snapshot: loaded.snapshot, warnings: [] } }
      : { code: 0, stdout: "(no changes)\n", stderr: notes, meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [] } };
  }

  // Only --prefer body loses the table wording; --prefer table copies it into
  // the heading, so there only real progress words are refused (review 11).
  const progress = changes.filter((change) => prefer === "body" || matchProgressCue(change.oldSummary) != null);
  if (prefer === "body" && progress.length > 0 &&
      (v.prefer !== "body" || (!v["move-progress"] && !v["drop-progress"]))) {
    const listed = progress.map(({ id, oldSummary, title }) => `  #${id}  摘要: ${oldSummary}；正文标题: ${title}`).join("\n");
    return err(
      `issuemd sync --titles: ${progress.length} summary(ies) differ from body titles; choosing the body would replace table text, nothing written\n` +
        `${listed}\n` +
        "choose --prefer body --move-progress to preserve the summary in the body, --prefer body --drop-progress to discard it, " +
        "or --prefer table to keep the summary\n",
      3,
    );
  }

  // --prefer table would copy the progress text into the body heading,
  // spreading exactly the drift W260 is about.
  if (prefer === "table" && progress.length > 0) {
    const listed = progress.map(({ id, oldSummary }) => `  #${id}  ${oldSummary}`).join("\n");
    return err(
      `issuemd sync --titles --prefer table: ${progress.length} table summary(ies) carry progress text; nothing written\n` +
        `${listed}\n` +
        "use --prefer body with --move-progress (keep it in the body) or --drop-progress, or rename those issues first\n",
      3,
    );
  }

  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.rowLine - a.rowLine)) {
    if (prefer === "body") {
      lines[change.rowLine - 1] = replaceCell(lines[change.rowLine - 1]!, 3, change.title);
    } else if (change.bodyLine != null) {
      lines[change.bodyLine - 1] = `### Issue ${change.id}: ${change.oldSummary}`;
    }
  }

  if (prefer === "body" && v["move-progress"]) {
    // Insert from the bottom up so earlier line numbers remain valid.
    const note = (summary: string) => `> **进展（来自旧表）**：${summary}`;
    for (const change of progress.sort((a, b) => (b.bodyLine ?? 0) - (a.bodyLine ?? 0))) {
      if (change.bodyLine == null) continue;
      // Anchor to the heading, not to "heading + 2": a body written with no
      // blank line after its heading would put the note in the next issue.
      const after = lines[change.bodyLine];
      lines = after !== undefined && after.trim() === ""
        ? insertLines(lines, change.bodyLine + 2, [note(change.oldSummary), ""])
        : insertLines(lines, change.bodyLine + 1, ["", note(change.oldSummary), ""]);
    }
  }

  const result = commit(file, loaded, errors, lines, !!v["dry-run"], { receipt: "sync --titles" });
  if (result.code !== 0) return notes ? { ...result, stderr: result.stderr + notes } : result;
  const changesNote = changes.map((change) => prefer === "body"
    ? `updated #${change.id} summary: ${JSON.stringify(change.oldSummary)} → ${JSON.stringify(change.title)}`
    : `updated #${change.id} body title: ${JSON.stringify(change.title)} → ${JSON.stringify(change.oldSummary)}`
  ).join("\n");
  const note = changesNote ? `${changesNote}\n` : "";
  return { ...result, stderr: result.stderr + note + notes };
}

/** Add a separator row after any pipe block that lacks one. */
function fixTables(lines: string[], ledger: ReturnType<typeof parseLedger>): string[] {
  const missing = ledger.blocks.filter((block) => !block.separator);
  let result = [...lines];
  for (const block of [...missing].sort((a, b) => b.line - a.line)) {
    const width = block.rows[0]!.length;
    const separator = `|${"---|".repeat(width)}`;
    const inLedgerTable = ledger.sections.some(
      (section) =>
        (section.title === "索引" || section.title === "已关闭") &&
        block.line > section.line_start &&
        block.line <= section.line_end,
    );
    // A short separator (the right number of `---` cells, wrong count) is the
    // case the parser flags as "missing separator". Replacing that row is the
    // only fix that does not leave a malformed data row behind.
    const second = block.rows[1];
    const isShortSeparator =
      second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    const needsHeader = inLedgerTable && block.rows[0]!.join(" | ") !== COLUMN_HEADERS[width];
    if (isShortSeparator) {
      result = insertLines(removeLines(result, block.line + 1, 1), block.line + 1, [separator]);
    } else if (needsHeader) {
      result = insertLines(result, block.line, [canonicalHeaderLine(width), separator]);
    } else {
      result = insertLines(result, block.line + 1, [separator]);
    }
  }
  return result;
}

function canonicalHeaderLine(width: number): string {
  return width === 4 ? formatRow(["#", "状态", "P", "摘要"]) : formatRow(["#", "状态", "P", "摘要", "判据"]);
}

const COLUMN_HEADERS: Record<number, string> = {
  4: "# | 状态 | P | 摘要",
  5: "# | 状态 | P | 摘要 | 判据",
};

const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

/** archiveFile metadata from a streamed source: decoded byte counts, not payloads. */
function archiveMetaOf(source: CheckFrameSource, name: string): { name: string; bytes: number; frames: number; byKind: Record<string, { frames: number; bytes: number }>; duplicates?: number } {
  const byKind: Record<string, { frames: number; bytes: number }> = {};
  for (const frame of source.frames) {
    const entry = byKind[frame.kind] ??= { frames: 0, bytes: 0 };
    entry.frames++;
    entry.bytes += source.bytesByIdentity?.get(`${frame.kind}\0${frame.key}\0${frame.sha256}`) ?? Buffer.byteLength((source.load(frame) ?? []).join("\n"));
  }
  return { name, bytes: source.bytes ?? 0, frames: source.frames.length, byKind, ...(source.duplicates > 0 ? { duplicates: source.duplicates } : {}) };
}

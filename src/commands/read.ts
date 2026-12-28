/**
 * The read verbs: `check`, `find`, `list`, `show`, `counts` and `read`.
 *
 * They are split out of `cli.ts` (round 62, #288) so that a read command never
 * loads the write transaction: this module may import the shared CLI helpers,
 * the domain modules and their renderers, but never `cli.ts`, `adopt.ts`,
 * `expunge.ts`, `compact-workflow.ts`, `close-workflow.ts` or
 * `reopen-workflow.ts`. `tests/layering.test.ts` pins that on the emitted
 * JavaScript.
 *
 * Every verb here takes its already-parsed `values` and the remaining
 * positionals; `cli.ts` owns argument parsing, dispatch and the envelope.
 */

// A test can prove this module did not load for `--version`/`--help` without
// changing any normal output (the marker is opt-in and goes to stderr).
if (process.env.ISSUEMD_TEST_TRACE_IMPORTS === "1") process.stderr.write("commands/read\n");
import { numberedCopiesHint, occurrenceOutOfRange } from "../label-selection.js";
import { isCriteriaLabelName, labelLine, ledgerVocabulary, sectionRoleOf } from "../vocabulary.js";
import { realpathSync } from "node:fs";
import { relationView } from "../issue-relations.js";
import { absentNote, absentProblem, companionCode, companionRemedy } from "../absent-companion.js";
import { companionRestoreCommand, companionTrackingNotes } from "../companion-tracking.js";
import { scannedSource, unusableArchiveSource, withArchiveFacts, type CheckFrameSource } from "../archive-check-facts.js";
import { archiveNameOf, readArchiveForCheck, frameIdentityKey, indexFrameLookup, withArchivePhysicalFacts, withArchiveManifest, archiveWritesSupported, probeArchive, type SiblingScan } from "../archive-file.js";
import { archiveForReservations } from "../archive-reservations.js";
import { archivedEvidence, archiveBodyResolver, archiveFileBodyNote, archiveFileProblemNote, hasMovedEvidence, originText, unmovedBody, type ArchiveBodyResolver, type BodyLineOrigin, type BodySource, type UnmovedBody } from "../archive-body.js";
import { lostRecordsFor } from "../archive-lost.js";
import { citedRowsField, criteriaCutNote, diagnosticsField, diagnosticText, framesByKind, structureNote, unreadableHolding, unreadableNote } from "../cli-format.js";
import { jsonPayload } from "../cli-envelope.js";
import { COMMANDS, LIST_BODY_FIELDS } from "../cli-help.js";
import { badIdText, err, missingIssue, noMatch, ok, type CliResult } from "../cli-result.js";
import {
  archiveForCheck, archiveNameHint, archiveReadThrew, isExpunged,
  isFindPattern, loadFile, nearestMatch, parseOccurrence, renameCopyHint, suggestLabel, unusableLedger, type Values,
} from "../cli-shared.js";
import { LEDGER, shellQuote } from "../cli-text.js";
import { sectionPointerSwaps, sectionPointers, REVIEW_HEAD_WITHOUT_ORDER } from "../compaction.js";
import { reliedPointers } from "../archive-edit-plans.js";
import { closedCriteriaSource } from "../criteria-source.js";
import { hasMovedSuffix } from "../criteria-items-record.js";
import { locateSection } from "../drop.js";
import { evidencePayloadBytes, FREED_REASON, planAllOpenEvidence } from "../evidence-workflow.js";
import { findOutputChunks, renderFindOutput } from "../find-output.js";
import { exportsByPath } from "../legacy-exports.js";
import { expungedIssue } from "../write/refusals.js";
import { IdSet, parseId, spanCovers } from "../issue-id.js";
import { issueArchiveWarnings, withIssueArchive, type IssueArchive, type IssueArchiveProblem } from "../issue-archive-view.js";
import {
  AppendixRefusal, archivedPointers, effectiveLimits, hiddenArchiveNote, archiveInventory as discoverArchives, parseLedger,
  type Diagnostic, type LedgerRow, type TableKind,
  sectionName,
} from "../ledger.js";
import { type CheckScope, checkLedgerWithIndex, checkParsedLedger, findArchiveCoverage, PRIORITIES, isAdvisoryWarning } from "../ledger-check.js";
import { bodyLabels, isSentenceLikeLabel, labelName } from "../ledger-edit.js";
import { evidencePointers } from "../frame-dependencies.js";
import { findFrame } from "../archive-file.js";
import {
  bodyContentLines, expandIssues, filterRows, findLabel, formatListedIssue, indexWithBody, labelsIn, ledgerSize,
  listedBodyScans, openStatusCounts, rowIds, SIZE_HINT_MIN_BYTES, SIZE_HINT_MIN_SHARE, spanText, splitFilter,
  payloadPosition, projectIssueLines, summaryLine, toListedIssue, viewIssue, withBody, withJsonBody, displaysClosedCriteriaInBody, bodyCriteriaReplaced,
  type ListedIssue, closeNoteScope,
} from "../ledger-read.js";
import { inspectLedger, issueReadDiagnostics } from "../ledger-read-use-cases.js";
import { findMovedRow, movedRows, putRowsBack } from "../archived-row.js";
import { archivedRows } from "../archived-rows-marker.js";
import { archivedCitations, archiveLineColumns, findLedgerText, findScope, ownerResolver, referenceBounds, sectionHitOwner, type SearchMatch } from "../ledger-search.js";
import { ledgerDocument, type LedgerDocument } from "../ledger-document.js";
import { ledgerFilePath } from "../ledger-target.js";
import { closedRowSavings, expandRecordsForRead, mergeBlocker, mixedRecordAdvice, recordMembers, recordsWithLegacyAttachments } from "../closed-record.js";
import type { RecordMember } from "../frame-dependencies.js";
import { mayContainFence } from "../scan.js";
import { visibleStamp } from "../round-stamps.js";

/** The bin can stream output without changing the materialized `run` API. */
type BinResult = CliResult & { stdoutChunks?: Iterable<string> };

type Ledger = ReturnType<typeof parseLedger>;

/** The W201 advice factory: built by the write path, injected so this module never imports it. */
type BodySizeAdviceFactory = (file: string, ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => (id: string, baseline: import("../ledger-check.js").AdviceBaseline) => string | undefined;

function issueArchiveRead(ledger: Ledger, archive: IssueArchive, records: RecordRead | undefined, selected?: IdSet): ArchiveBodyResolver {
  return archiveBodyResolver(ledger, archive.read, records?.positions, selected);
}

function cmdCheck(rest: string[], v: Values, advice: BodySizeAdviceFactory): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.check.usage}\n`, 2);
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  try {
    const ledgerPath = file === "-" ? undefined : realpathSync(file);
    let archiveMeta: { name: string; bytes: number; frames: number; byKind: Record<string, { frames: number; bytes: number }>; duplicates?: number } | undefined;
    const { ledger, archive, siblings: siblingScan, report, notes } = inspectLedger(loaded, file, {
      strict: v.strict,
      readArchive: () => {
        try { return ledgerPath === undefined ? undefined : readArchiveForCheck(ledgerPath); }
        catch (error) { return archiveReadThrew(error); }
      },
      withSource: ledgerPath === undefined ? undefined : (consume) => {
        try {
          return withArchiveFacts(ledgerPath, (source) => {
            archiveMeta = archiveMetaOf(source, archiveNameHint(file));
            return consume(source);
          });
        } catch (error) {
          const failure = archiveReadThrew(error);
          return { problem: failure.problem };
        }
      },
      bodySizeAdviceWithBaseline: (ledger, raw, siblings) => advice(file, ledger, raw, siblings),
      verifyCommits: v["verify-commits"],
      ...(ledgerPath === undefined ? {} : { companionInGit: () => companionRestoreCommand(ledgerPath) }),
    });
    const code = report.ok ? 0 : 3;
    if (ledgerPath !== undefined) notes.push(...companionTrackingNotes(ledgerPath));
    const moved = movedRows(ledger).size;
    if (moved > 0 && !report.counts.closedUnreadable) notes.push(`${moved} of the closed rows ${moved === 1 ? "is" : "are"} in ${archiveNameHint(file)}, not in the table`);
    // Cache the completed probe, including a successful (undefined) result.
    let archiveProbe: { blocked: ReturnType<typeof archiveWriteBlocked> } | undefined;
    const probe = () => ledgerPath === undefined ? undefined : (archiveProbe ??= { blocked: archiveWriteBlocked(ledgerPath, ledger, siblingScan) }).blocked;
    const archiveFile = archiveMeta ?? (archive?.parsed && archive.name
      ? { name: archive.name, bytes: archive.bytes ?? 0, frames: archive.parsed.frames.length, byKind: framesByKind(archive.parsed.frames), ...(archive.parsed.duplicates > 0 ? { duplicates: archive.parsed.duplicates } : {}) }
      : undefined);
    const strictWarnings = report.warnings.filter(({ code }) => !isAdvisoryWarning(code));
    if (v.json) {
      const { errors, warnings, gap: _gap, ...facts } = report;
      const failures = strictWarnings.map(({ code, id, line, file: about, ids }) => ({ code, line, ...(id != null ? { id } : {}), ...(about != null ? { file: about } : {}), ...(ids ? { ids } : {}) }));
      const strict = { ok: report.errors.length === 0 && failures.length === 0, failures };
      const size = { ...ledgerSize(ledger, loaded.src, loaded.raw), ...(archiveFile ? { archiveFile } : {}) };
      const compaction = compactionReport(ledger, file, probe);
      return {
        code,
        stdout: jsonPayload({ ...facts, strict, ...citedRowsField(ledger), limits: effectiveLimits(ledger), references: referenceBounds(ledger), size, snapshot: loaded.byteSnapshot(), compaction, ...(notes.length ? { notes } : {}), ...diagnosticsField(errors, warnings) }, "pretty"),
        stderr: "",
      };
    }
    const lines = [`file: ${file}`, summaryLine(report.counts, openStatusCounts(ledger.rows.open), ledger.statuses)];
    for (const [severity, diagnostics] of [["error", report.errors], ["warning", report.warnings]] as const) {
      const groups = new Map<string, Diagnostic[]>();
      for (const diagnostic of diagnostics) {
        const group = groups.get(diagnostic.code) ?? [];
        group.push(diagnostic);
        groups.set(diagnostic.code, group);
      }
      for (const [groupCode, all] of groups) {
        lines.push(`${severity} ${groupCode} x${all.length}`);
        // A cause several issues share, or a missing companion, comes first and is never cut off.
        const isShared = ({ code, file: about, ids }: Diagnostic) => (ids?.length ?? 0) > 1 || ((code === "W278" || code === "W294") && about !== undefined);
        const shared = all.filter(isShared);
        const group = all.filter((diagnostic) => !isShared(diagnostic));
        const displayed = groupCode === "W202" ? group : [...shared, ...group.slice(0, 3)];
        for (const { line, column, id, message, next, expected, actual } of displayed) {
          const details = expected === undefined
            ? ""
            : ` (expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)})`;
          lines.push(`  L${line}${column == null ? "" : `:${column}`}${id ? ` #${id}` : ""}: ${diagnosticText({ message, next })}${details}`);
        }
        if (groupCode !== "W202" && group.length > 3) lines.push(`  … (${group.length - 3} more, use --json for all)`);
      }
    }
    const size = ledgerSize(ledger, loaded.src);
    const archived = (size.archivedBlocks > 0 ? ` · archived ${size.archivedLines} in ${size.archivedBlocks} block(s)` : "") +
      (size.strayAppendixBytes > 0 ? ` · stray ${sectionName(ledger, "appendix")} text ${size.strayAppendixBytes} bytes` : "");
    const warningGroups = [
      ["format", report.warnings.filter(({ code }) => code === "W202").length],
      // W272 (archive volume) is an artifact count like W250, not "other" (dogfood #193).
      ["artifacts", report.warnings.filter(({ code }) => code === "W201" || code === "W250" || code === "W272").length],
      // `strict` counts the warnings that fail --strict; `other` is advisory
      // only, so the summary says what actually blocks (dogfood #115).
      ["strict", strictWarnings.length],
      ["other", report.warnings.filter(({ code }) => isAdvisoryWarning(code) && code !== "W202" && code !== "W201" && code !== "W250" && code !== "W272").length],
    ].filter(([, count]) => Number(count) > 0).map(([name, count]) => `${String(name)} ${Number(count)}`).join(", ");
    if (v.strict && report.errors.length === 0 && !report.ok) {
      const blocking = new Map<string, number>();
      for (const { code: blocker } of strictWarnings) {
        blocking.set(blocker, (blocking.get(blocker) ?? 0) + 1);
      }
      lines.push(`--strict fails on: ${[...blocking].map(([name, count]) => `${name} x${count}`).join(", ")} (advisory warnings do not count)`);
    }
    if (archiveFile?.duplicates) {
      lines.push(`note: ${archiveFile.name} has ${archiveFile.duplicates} duplicate frame(s) (identical copies, e.g. from a git merge); each counts once`);
    }
    for (const note of notes) lines.push(`note: ${note}`);
    // Round 38 §4.4: at most one advisory line, never a warning.
    const compaction = compactionReport(ledger, file, probe);
    if (compaction.candidates.length > 0) {
      const held = `compaction: ${compaction.candidates.length} issue(s) hold ${(compaction.bytes / 1024).toFixed(1)} KiB of older rounds`;
      lines.push(compaction.blocked
        ? `${held}, but archive writes are blocked: ${compaction.blocked}`
        // Stdin has no file to move rounds into: no command to suggest.
        : file === "-" ? held : `${held} — issuemd body ${LEDGER} --all-open --to-archive --keep-latest 1 --dry-run`);
    }
    if (compaction.closedRowBytes !== undefined && file !== "-" && !compaction.blocked) {
      lines.push(`closed rows: an older format holds ${(compaction.closedRowBytes / 1024).toFixed(1)} KiB that belongs in ${archiveNameHint(file)} — issuemd compact ${LEDGER} --closed-records --dry-run`);
    }
    // Round 41 B2: a big ledger mostly made of open bodies says where the bytes are.
    if (size.bytes >= SIZE_HINT_MIN_BYTES && size.openBodies.share >= SIZE_HINT_MIN_SHARE) {
      const blocked = file === "-" ? undefined : probe();
      const head = `size: open bodies hold ${(size.openBodies.bytes / 1024).toFixed(1)} KiB (${Math.round(size.openBodies.share * 100)}%); largest ${size.openBodies.largest.map(({ id, bytes }) => `#${id} ${(bytes / 1024).toFixed(1)} KiB`).join(", ")}`;
      if (blocked && compaction.candidates.length > 0 && compaction.blocked) {
        // Final review Minor 2: the compaction line already gave the reason and the way out.
        lines.push(`${head}; archive writes are blocked (see the compaction line above), so closing issues will not shrink it`);
      } else if (blocked) {
        lines.push(`${head}; archive writes are blocked (${blocked.reason}), so closing issues will not shrink it`);
      } else {
        const name = archiveNameHint(file);
        lines.push(`${head}; closing a finished issue moves its body to ${name}${file === "-" ? "" : ` (issuemd close ${LEDGER} ID --dry-run)`}`);
      }
    }
    lines.push(
      `${report.errors.length} errors, ${report.warnings.length} warnings${warningGroups ? ` · ${warningGroups}` : ""} · ${(size.bytes / 1024).toFixed(1)} KiB / ${size.lines} lines · body ${size.bodyLines}${archived}`,
    );
    return { code, stdout: lines.join("\n") + "\n", stderr: "" };
  } catch (error) {
    return err(`issuemd check: ${(error as Error).message}\n`, 2);
  }
}

/** Below this, `check` does not suggest migrating closed rows an older build wrote. */
const CLOSED_ROW_HINT_BYTES = 4096;

/** What a read view reports: everything but W282, since which ids are missing takes the whole archive file to answer, and `check` does. */
const viewDiagnostics = (errors: Diagnostic[], warnings: Diagnostic[]) =>
  diagnosticsField(errors, warnings.filter(({ code }) => code !== "W282"));

function cmdFind(rest: string[], v: Values, streamOutput: boolean): BinResult {
  const [file, pattern] = rest;
  if (!file || !isFindPattern(pattern) || rest.length !== 2) {
    return err(`usage: ${COMMANDS.find.usage}\nProvide a non-empty single-line literal pattern. For a leading dash, put -- before the pattern.\n`, 2);
  }
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  // Archive matches and coverage are published only after the descriptor's
  // final check, alongside the ledger text that can always be searched.
  let matches: SearchMatch[];
  let frames = 0;
  let coverage: ReturnType<typeof findArchiveCoverage>;
  if (file === "-") {
    matches = findLedgerText(ledger, pattern, !!v.json || !!v.positions, undefined);
    coverage = findArchiveCoverage(ledger, { missing: true }, undefined, true);
  } else {
    // One pass: ledger hits come first, then the verification scan reports every
    // validated payload line and `find` appends the matching archive hits from
    // it instead of re-reading payloads. Non-section frames resolve their owner
    // during the scan; section frames have no heading until the manifest exists.
    const resolve = ownerResolver(ledger);
    const allPositions = !!v.json || !!v.positions;
    matches = findLedgerText(ledger, pattern, allPositions);
    const seen = new Set<string>();
    const late: ({ key: string; sha256: string; line: number; index: number; text: string; columns: number[] } | { hit: SearchMatch })[] = [];
    const read = withArchivePhysicalFacts(ledgerFilePath(file), (facts) => {
      const { manifest } = facts;
      const headings = new Map<string, string | undefined>();
      for (const frame of manifest.frames) if (frame.kind === "section") headings.set(frameIdentityKey(frame), frame.heading);
      const coverage = findArchiveCoverage(ledger, { name: manifest.name ?? archiveNameHint(file) }, scannedSource(facts));
      return { frames: manifest.frames.length, headings, coverage };
    }, { observe: {
      line(frame, text, index) {
        const columns = archiveLineColumns(frame.kind, text, pattern, allPositions);
        if (!columns.length) return;
        const identity = frameIdentityKey(frame);
        // The manifest keeps only a frame's first occurrence; mirror that.
        if (seen.has(identity)) return;
        if (frame.kind === "section") {
          late.push({ key: frame.key, sha256: frame.sha256, line: frame.line, index, text, columns });
          return;
        }
        late.push({ hit: { ...resolve(frame), line: frame.line + 3 + index, where: "archive-file", kind: frame.kind, file: "",
          text, column: columns[0]!, columns } });
      },
      frame(frame) { seen.add(frameIdentityKey(frame)); },
    } });
    if ("value" in read) {
      ({ frames, coverage } = read.value);
      for (const entry of late) {
        if ("hit" in entry) { entry.hit.file = read.name; matches.push(entry.hit); continue; }
        matches.push({ ...sectionHitOwner(read.value.headings.get(`section\0${entry.key}\0${entry.sha256}`), entry.key),
          line: entry.line + 3 + entry.index, where: "archive-file", kind: "section", file: read.name,
          text: entry.text, column: entry.columns[0]!, columns: entry.columns });
      }
    } else {
      coverage = findArchiveCoverage(ledger, read, read.manifest ? unusableArchiveSource({ ...read, manifest: read.manifest }) : undefined);
    }
  }
  const { errors, warnings } = v.json ? checkParsedLedger(ledger, file) : checkLedgerWithIndex(ledger, file, {}, undefined, "errors");
  const scope = findScope(ledger, errors, { frames, ...coverage });
  const diagnosticKey = ({ code, line, message }: Diagnostic) => `${code}\0${line}\0${message}`;
  if (v.json && coverage.warnings.length) {
    const existing = new Set(warnings.map(diagnosticKey));
    for (const warning of coverage.warnings) if (!existing.has(diagnosticKey(warning))) warnings.push(warning);
  }
  const output = { file, snapshot: loaded.byteSnapshot(), ...(v.json ? viewDiagnostics(errors, warnings) : { diagnostics: { errors, warnings } }), scope, matches };
  let stderr = structureNote(errors);
  if (!v.json) {
    if (coverage.incomplete) {
      const first = coverage.warnings[0];
      stderr += `note: archive search incomplete${first ? ` (${first.code} at L${first.line}): ${first.message}` : ""}` +
        `${coverage.warnings.length > 1 ? ` (${coverage.warnings.length - 1} more; use --json)` : ""}\n`;
    }
    if (scope.expungedTargetsNotSearched) {
      stderr += `note: ${scope.expungedTargetsNotSearched} old export file(s) not searched: ${exportsByPath(ledger).map(({ path }) => path).join(", ")}; they are plain Markdown\n`;
    }
  }
  const chunks = streamOutput ? findOutputChunks(output, !!v.json, !!v.positions) : undefined;
  return chunks
    ? { code: 0, stdout: "", stderr, stdoutChunks: chunks }
    : { code: 0, stdout: renderFindOutput(output, !!v.json, !!v.positions), stderr };
}

const listedBaseFields = new Set(["id", "ids", "count", "summary", "title", "status", "priority"]);
const isBodyField = (field: string) => (LIST_BODY_FIELDS as readonly string[]).includes(field);

function listFieldProblem(fields: Set<string>, options: Values): CliResult | undefined {
  const unknown = [...fields].find((field) => !isBodyField(field));
  if (unknown && listedBaseFields.has(unknown)) {
    const details = [...fields].filter(isBodyField);
    const base = [...fields].filter((field) => listedBaseFields.has(field));
    const unresolved = fields.size - details.length - base.length;
    const next = unresolved > 0 ? `review the remaining names; body fields are ${LIST_BODY_FIELDS.join(", ")}`
      : details.length ? `keep --fields ${details.join(",")}${options["with-body"] && options.json ? "" : " with --json --with-body"}`
      : "omit --fields";
    return err(`issuemd list: remove ${base.join(", ")} from --fields. Plain list --json already includes id, summary (not title), status and priority; ${next}.\n`, 2);
  }
  if (options.fields != null && !options["with-body"]) return err("issuemd list: --fields applies to --json --with-body\n", 2);
  if (unknown) {
    const match = nearestMatch(unknown, LIST_BODY_FIELDS);
    const choice = match ? `did you mean '${match}'?` : `choose from ${LIST_BODY_FIELDS.join(", ")}`;
    return err(`issuemd list: unknown --fields entry '${unknown}'; ${choice}\n`, 2);
  }
}

function cmdList(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.list.usage}\n`, 2);
  }
  if (v.relations && (!v.json || v["ids-only"])) return err("issuemd list: --relations requires --json and cannot be combined with --ids-only\n", 2);
  if (v["ids-only"]) {
    if (!v.json) return err("issuemd list: --ids-only requires --json\n", 2);
    if (v["with-body"] || v.fields != null || v.expand) {
      return err("issuemd list: --ids-only cannot be combined with --with-body, --fields or --expand\n", 2);
    }
  }
  const opened = loadFile(file);
  if ("code" in opened) return opened;
  const unusable = unusableLedger(opened.parsed());
  if (unusable) return unusable;
  if (v["with-body"]) return withIssueArchive(file, opened.raw, (archive) => listIssues(opened, file, v, archive));
  let memo: { value: ReturnType<typeof archiveForCheck> } | undefined;
  return listIssues(opened, file, v, {
    read: () => (memo ??= { value: file === "-" ? undefined : archiveForCheck(file) }).value,
    observed: () => memo?.value,
  });
}

function listIssues(opened: LedgerDocument, file: string, v: Values, archive: IssueArchive): CliResult {
  const physical = opened.parsed();
  const extraFields = v.fields == null ? new Set<string>() : new Set(v.fields.split(",").map((field) => field.trim()).filter(Boolean));
  const fieldProblem = listFieldProblem(extraFields, v);
  if (fieldProblem) return fieldProblem;
  if (v["with-body"] && !v.json) {
    return err("issuemd list: --with-body applies to --json output; add --json\n", 2);
  }
  if (v.open && (v.all || v.closed)) return err(`issuemd list: --open cannot be combined with ${v.all ? "--all" : "--closed"}\n`, 2);
  if (v.all && v.closed) return err("issuemd list: --all lists both tables; drop --closed\n", 2);

  // `P2,` is a typo, not "P2 or unset"; only a bare "" keeps its old meaning.
  for (const [name, value] of [["status", v.status], ["priority", v.priority]] as const) {
    if (value != null && value.includes(",") && value.split(",").some((item) => item.trim() === "")) {
      return err(`issuemd list: empty value in --${name} list '${value}'${name === "priority" ? "; unset priority is queried on its own with --priority \"\"" : ""}\n`, 2);
    }
  }
  const statuses = splitFilter(v.status);
  const statusCategory = (status: string) => physical.statuses.classOf.get(status);
  // `--priority ""` alone is the unset bucket (it used to be ignored and list
  // every row).
  const priorities = v.priority === "" ? [""] : splitFilter(v.priority);
  // Status names select both tables, even if a misplaced archived row uses a
  // word declared open. An explicit table only needs the other for a hint,
  // validation of an undeclared filter, or dependency endpoint metadata.
  const table: TableKind | "all" = v.all ? "all" : v.closed ? "closed" : v.open || statuses.length === 0 ? "open" : "all";
  const filters = { status: statuses, priority: priorities };
  const original = [...physical.rows.open, ...physical.rows.closed];
  const undeclaredFilter = statuses.some(status => !statusCategory(status) && !original.some(row => row.status === status)) ||
    priorities.some(priority => !PRIORITIES.includes(priority) && !original.some(row => row.priority === priority));
  const coversClosed = table !== "open" || v.relations || undeclaredFilter ||
    (statuses.length + priorities.length > 0 && filterRows(physical.rows.open, filters).length === 0);
  let records = coversClosed ? readWithMoved(opened, file, movedRows(physical), archive.read) : undefined;
  const movedGaps = movedRowGaps(physical, records?.moved, records?.archive);
  let loaded = records?.document ?? opened;
  let ledger = loaded.parsed();
  const everyRow = [...ledger.rows.open, ...ledger.rows.closed];
  for (const status of statuses) {
    if (!statusCategory(status) && !everyRow.some((row) => row.status === status)) {
      return err(`issuemd list: unknown status '${status}'; statuses: ${ledger.statuses.names.join(" / ")}\n${movedGaps.note}`, 2);
    }
  }
  for (const priority of priorities) {
    if (!PRIORITIES.includes(priority) && !everyRow.some((row) => row.priority === priority)) {
      return err(`issuemd list: unknown priority '${priority}'; priorities: ${PRIORITIES.filter(Boolean).join(" / ")}\n${movedGaps.note}`, 2);
    }
  }
  // A status names rows, so it is looked for in both tables; --open and
  // --closed only narrow that (round 35 #506). Which table a status is
  // declared for decides nothing here: a row may stand in the other one, or
  // its status may be undeclared.
  const matching = (kind: TableKind) => filterRows(ledger.rows[kind], filters);
  const closedRows = table === "all" ? new Set(ledger.rows.closed) : undefined;
  const tableOf = (row: LedgerRow): TableKind => closedRows?.has(row) ? "closed" : "open";
  const rows = table === "all" ? [...matching("open"), ...matching("closed")] : matching(table);
  const elsewhere = table === "all" || rows.length > 0 || statuses.length + priorities.length === 0 ? 0 : matching(table === "open" ? "closed" : "open").length;
  const elsewhereNote = elsewhere === 0 ? "" : `note: ${elsewhere} matching row${elsewhere === 1 ? " is" : "s are"} in the ${table === "open" ? "closed" : "open"} table; ` +
    `${table === "closed" ? "drop --closed" : !v.open ? "add --closed" : statuses.length > 0 ? "drop --open" : "use --closed instead of --open"} to list ${elsewhere === 1 ? "it" : "them"}\n`;
  const undeclared = statuses.filter((status) => statusCategory(status) == null && rows.some((row) => row.status === status));
  const undeclaredStatus = undeclared.length
    ? `warning W220: status '${undeclared.join("', '")}' is undeclared; this filter matches the existing row as written\n`
    : "";
  let issues = v["ids-only"] ? [] : rows.map((row) => {
    const kind = table === "all" ? tableOf(row) : table;
    return table === "all" ? { ...toListedIssue(row, kind), table: kind } : toListedIssue(row, kind);
  });
  const selectedRows = v["with-body"] ? new IdSet(rows.flatMap(({ ids }) => ids)) : undefined;
  if (selectedRows) {
    const selectedRecords = new Set(rows.flatMap(({ record }) => record ? [record.id] : []));
    records = withSelectedRecords(loaded, file, records, selectedRecords, archive.read);
    if (records?.document !== loaded && records) {
      loaded = records.document;
      ledger = loaded.parsed();
      const projected = loaded.index();
      issues = issues.map(issue => selectedRecords.has(issue.id) ? {
        ...issue, criteria: projected.findRow(issue.id)?.row.criteria ?? issue.criteria,
      } : issue);
    }
  }
  if (v.expand) {
    const expanded = expandIssues(issues);
    if (!expanded) return err("issuemd list: --expand would produce more than 100000 entries\n", 2);
    issues = expanded;
  }
  const bodyIndex = v["with-body"] ? loaded.index() : undefined;
  const index = bodyIndex && indexWithBody(ledger, issues, [...bodyIndex.bodyBlocks()]);
  const sharedBodyIndex = bodyIndex && mayContainFence(ledger.lines) ? bodyIndex : undefined;
  // Projection inserts records/rows and shifts line coordinates. A scan of
  // that view is never a cache for diagnostics against the original ledger.
  const scanBody = records?.positions ? undefined : sharedBodyIndex && index && listedBodyScans(issues, index, sharedBodyIndex);
  // Plain text list prints only the errors (structureNote); JSON and
  // --with-body also print warnings (round 72).
  const archiveFile = issueArchiveRead(ledger, archive, records, selectedRows);
  const report = records && !selectedRows ? checkParsedLedger(physical, file, { archive: records.archive })
    : issueReadDiagnostics(opened, file, undefined, undefined, scanBody, v.json || bodyIndex ? "full" : "errors");
  const archiveProblems: IssueArchiveProblem[] = [];
  if (selectedRows && table !== "open") for (const { line, ids, reason } of movedGaps.rows) {
    for (const id of ids) archiveProblems.push({ id, line, problem: reason });
  }
  const stderr = structureNote(report.errors, new Set(physical.unreadable.map((row) => row.line))) +
    elsewhereNote + undeclaredStatus + unreadableNote(physical) + (table === "open" ? "" : movedGaps.note);
  if (v["ids-only"]) {
    const body = { file, snapshot: loaded.byteSnapshot(), ids: rows.map(rowIds) };
    return { code: 0, stdout: jsonPayload(body, "pretty"), stderr };
  }
  let cutNote = "";
  if (bodyIndex && index) {
    issues = issues.map((issue) => {
      const detailed = withBody(ledger, issue, index, archiveFile, sharedBodyIndex);
      const unavailable = records?.unreadable.get(issue.id);
      const line = loaded.index().findRow(issue.ids[0] ?? issue.id)?.row.line ?? 1;
      archiveProblems.push(...issueProblems(detailed, records, physical, line), ...bodyEvidenceProblems(detailed, ledger, archiveFile, records, physical, line));
      return compactWithBody(projectIssueLines({ ...detailed, ...unavailableFields(unavailable) }, records?.positions), extraFields);
    });
    cutNote = criteriaCutNote(report.warnings, new Set(issues.flatMap((issue) => issue.body ? [issue.body.id] : [])));
    if (records?.unreadable.size) for (const { id } of issues) cutNote += recordWarning(id, records.unreadable.get(id));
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
      if (!issue.criteriaUnavailable || unavailable.has(issue.id) || records?.unreadable.has(issue.id)) continue;
      unavailable.add(issue.id);
      cutNote += `warning: #${issue.id}'s criteria were moved to the archive file but cannot be read: ${issue.criteriaUnavailable}; ` +
        `criteriaItems is empty (see issuemd check ${LEDGER})\n`;
    }
  }
  const dependencies = v.relations ? relationView(physical) : undefined;
  const brokenGraph = dependencies?.problems.find(({ cause }) => cause === "format" || cause === "cycle");
  if (brokenGraph) return err(`issuemd list: E135 at L${brokenGraph.line}: ${brokenGraph.message}; see 'issuemd check ${LEDGER}'\n`, 3);
  if (v.json) {
    const selected = dependencies ? new IdSet(rows.flatMap(({ ids }) => ids)) : undefined;
    const putBack = new Map(dependencies ? ledger.rows.closed.filter((row) => records?.moved?.rows.has(rowIds(row))).map((row) => [rowIds(row), row]) : []);
    const unreadableRows = [...physical.unreadable
      .filter((row) => table === "all" || row.table === table || row.table === "stray")
      .map(({ line, reason, ids }) => ({ line, reason, ...(ids ? { ids: ids.map(spanText) } : {}) })), ...(table === "open" ? [] : movedGaps.rows)];
    if (records?.moved?.rows.size) issues = issues.map((issue) => records.moved!.rows.has(issue.id) ? { ...issue, archiveFile: records.moved!.archiveFile } : issue);
    // IDs reserved by external tables are exposed separately from unreadable rows.
    const body = jsonPayload(
      {
        file,
        snapshot: loaded.byteSnapshot(),
        table,
        rowCount: rows.length,
        issueCount: issues.reduce((sum, issue) => sum + issue.count, 0),
        issues,
        ...(dependencies ? {
          relations: dependencies.edges.map(({ from, to }) => ({ from, to, kind: "depends-on",
            fromState: dependencies.nodes.get(from)!.state, toState: dependencies.nodes.get(to)!.state })),
          relationNodes: [...dependencies.nodes.values()].map((node) => ({ ...node, row: node.row ?? putBack.get(node.id) })).map(({ id, state, row }) => ({ id, state,
            ...(row ? { status: row.status, priority: row.priority, summary: row.summary, row: rowIds(row) } : {}),
            selected: !!row && selected!.has(parseId(id)!) })),
        } : {}),
        ...(unreadableRows.length ? { unreadableRows } : {}),
        ...citedRowsField(physical),
        ...viewDiagnostics(report.errors, [...report.warnings, ...issueArchiveWarnings(archive.observed(), [...archiveProblems, ...selectedNoteProblems(archiveFile, physical, records)])]),
      },
      "pretty",
    );
    return { code: 0, stdout: body, stderr: stderr + cutNote };
  }
  if (rows.length === 0) return { code: 0, stdout: "(no issues)\n", stderr: stderr + cutNote };
  const words = ledgerVocabulary(ledger.lines);
  const text = (list: ListedIssue[]) => list.map((issue) => formatListedIssue(issue, words)).join("\n") + "\n";
  // --all: `## 索引` + the open section, one blank line, `## 已关闭` + the
  // closed section. An empty table prints neither its header nor its rows;
  // stray rows keep their place without a header (round 41 G6).
  // Without --all the headers tell the tables apart only when both have rows.
  const both = v.all || new Set(issues.map((issue) => issue.table)).size > 1;
  const stdout = table === "all" && both
    ? [[`## ${sectionName(ledger, "index")}\n`, issues.filter((issue) => issue.table === "open")] as const,
       [`## ${sectionName(ledger, "closed")}\n`, issues.filter((issue) => issue.table === "closed")] as const]
      .filter(([, section]) => section.length > 0).map(([header, section]) => header + text(section)).join("\n")
    : text(issues);
  return { code: 0, stdout, stderr: stderr + cutNote };
}

function cmdCounts(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.counts.usage}\n`, 2);
  if (v.markdown && v.json) return err("issuemd counts: choose --markdown or --json\n", 2);
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  // Text counts prints the counts and the errors only (round 72).
  const moved = movedRows(ledger).size > 0 && file !== "-";
  const report = issueReadDiagnostics(loaded, file, moved ? () => archiveForCheck(file) : undefined, undefined, undefined, v.json ? "full" : "errors");
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const stderr = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) +
    unreadableNote(ledger);
  if (v.json) return { code: 0, stdout: jsonPayload({ file, snapshot: loaded.byteSnapshot(), counts: report.counts, ...citedRowsField(ledger), ...viewDiagnostics(report.errors, report.warnings) }, "pretty"), stderr };
  const summary = summaryLine(report.counts, openStatusCounts(ledger.rows.open), ledger.statuses, v.markdown ? " · " : undefined);
  return { code: 0, stdout: `${v.markdown ? "- " : ""}${summary}\n`, stderr };
}

type UnreadableRecord = { reason: string; restoreArchive: boolean; missing?: true };
type RecordRead = {
  document: LedgerDocument;
  archive?: ReturnType<typeof archiveForCheck>;
  positions?: ReturnType<typeof expandRecordsForRead>["positions"];
  unreadable: Map<string, UnreadableRecord>;
  members?: ReadonlyMap<string, readonly RecordMember[]>;
  /** Set when the view covers rows that are only in the archive file. */
  moved?: ReturnType<typeof putRowsBack>;
};

/** The synthetic appendix is only a read view. Diagnostics and snapshots use the original. */
function readRecords(document: LedgerDocument, file: string, ids: ReadonlySet<string>, readArchive: IssueArchive["read"]): RecordRead | undefined {
  if (ids.size === 0) return undefined;
  const ledger = document.parsed();
  const archive = readArchive();
  const members = recordMembers(ledger, archive, ids);
  const unreadable = new Map<string, UnreadableRecord>();
  for (const { record } of ledger.rows.closed) {
    if (!record || !ids.has(record.id) || members.has(record.id)) continue;
    const reason = file === "-" ? "the ledger was read from stdin; pass its path to locate the archive file"
      : archive?.problem ?? (archive?.parsed ? `its record frame ${record.sha16} is missing or damaged` : absentProblem(archiveNameOf(file) ?? "the archive file"));
    unreadable.set(record.id, { reason, restoreArchive: file !== "-", ...(archive?.missing ? { missing: true as const } : {}) });
  }
  const context: RecordRead = { document, archive, unreadable, members };
  if (members.size === 0) return context;
  try {
    const { lines, positions } = expandRecordsForRead(ledger, members);
    return { ...context, positions, document: ledgerDocument(document.raw, lines.join("\n") + (ledger.finalNewline ? "\n" : "")) };
  } catch (error) {
    if (!(error instanceof AppendixRefusal)) throw error;
    for (const id of members.keys()) unreadable.set(id, { reason: error.message.replace(/, then retry$/u, ""), restoreArchive: false });
    return context;
  }
}

/**
 * What a view of closed issues reads: the ledger with the rows of `moved`,
 * which are only in the archive file, back in its closed table, so they read
 * like any other. Every line that stands for such a row is its line in the
 * archive file. `bodies`: also expand the closed records.
 */
function readWithMoved(document: LedgerDocument, file: string, moved: ReadonlyMap<string, string>,
  readArchive: IssueArchive["read"]): RecordRead | undefined {
  if (moved.size === 0) return undefined;
  const ledger = document.parsed();
  const archive = readArchive();
  const back = putRowsBack(ledger, moved, file, archive);
  const whole = back.rows.size === 0 ? document : ledgerDocument(document.raw, back.lines.join("\n") + (ledger.finalNewline ? "\n" : ""));
  return { document: whole, archive, unreadable: new Map(), moved: back,
    positions: { ledgerLine: back.physicalLine, recordPointerLine: () => undefined } };
}

function withSelectedRecords(document: LedgerDocument, file: string, moved: RecordRead | undefined,
  selected: ReadonlySet<string>, readArchive: IssueArchive["read"]): RecordRead | undefined {
  const records = readRecords(document, file, selected, readArchive);
  if (!moved || !records) return records ?? moved;
  const back = moved.moved!;
  const inner = records.positions;
  return {
    ...records, moved: back,
    positions: {
      ledgerLine: (line) => back.physicalLine(inner?.ledgerLine(line) ?? line),
      recordPointerLine: (line) => { const pointer = inner?.recordPointerLine(line); return pointer === undefined ? undefined : back.physicalLine(pointer); },
    },
  };
}

/** Moved rows a listing could not read: the entries beside the ledger's own unreadable rows, and the warning. */
function movedRowGaps(ledger: Ledger, moved: RecordRead["moved"], archive: RecordRead["archive"]): { rows: { line: number; reason: string; ids: string[] }[]; note: string } {
  const reasons = new Map<string, string[]>();
  for (const [id, reason] of moved?.unreadable ?? []) reasons.set(reason, [...reasons.get(reason) ?? [], id]);
  const line = archivedRows(ledger).line ?? 1;
  return {
    rows: [...reasons].map(([reason, ids]) => ({ line, reason, ids })),
    note: [...reasons].map(([reason, ids]) => `warning: the row${ids.length === 1 ? "" : "s"} of ${idSample(ids)} ${ids.length === 1 ? "is" : "are"} in ${moved!.archiveFile} and cannot be read: ` +
      `${reason} (${companionCode(archive)}); ${archive?.missing ? "put that file beside the ledger to read" : `'issuemd check ${LEDGER}' says how to recover`} ${ids.length === 1 ? "it" : "them"}\n`).join(""),
  };
}

const idSample = (ids: readonly string[]) => ids.slice(0, 10).map((id) => `#${id}`).join(", ") + (ids.length > 10 ? `, … ${ids.length - 10} more` : "");

function unavailableFields(unavailable?: UnreadableRecord) {
  return unavailable ? { recordUnavailable: unavailable.reason, closeNotesComplete: false } : {};
}

/** An archived row's ledger anchor is its preamble marker, not its payload line. */
function requestLine(physical: Ledger, records: RecordRead | undefined, id: string, line: number) {
  return records?.moved?.rows.has(id) ? archivedRows(physical).line ?? 1 : records?.positions?.ledgerLine(line) ?? line;
}

function issueProblems(issue: Pick<ListedIssue, "id" | "bodyUnavailable" | "criteriaUnavailable">,
  records: RecordRead | undefined, physical: Ledger, rowLine: number): IssueArchiveProblem[] {
  const { id, bodyUnavailable, criteriaUnavailable } = issue;
  const line = requestLine(physical, records, id, rowLine);
  const root = records?.unreadable.get(id);
  const out: IssueArchiveProblem[] = [];
  if (root?.restoreArchive) out.push({ id, line, problem: root.reason });
  if (bodyUnavailable) out.push({ id: bodyUnavailable.id, line: bodyUnavailable.pointerLine ?? line, problem: bodyUnavailable.problem });
  if (criteriaUnavailable) out.push({ id, line: archivedPointers(physical).find(pointer => pointer.kind === "criteria" && pointer.id === id)?.line ?? line, problem: criteriaUnavailable });
  else if (records?.archive?.parsed && !root) {
    for (const member of records.members?.get(id) ?? []) {
      if (member.kind !== "criteria") continue;
      const found = findFrame(records.archive.parsed, member.kind, member.key, member.sha16);
      if (!("frame" in found)) out.push({ id, line, problem: `record #${id} names a criteria frame (${member.sha16}) that is ${"missing" in found ? "missing or damaged" : "not unique"}` });
    }
  }
  return out;
}

function bodyEvidenceProblems(issue: Pick<ListedIssue, "id" | "body">, ledger: Ledger, archiveFile: ArchiveBodyResolver,
  records: RecordRead | undefined, physical: Ledger, rowLine: number): IssueArchiveProblem[] {
  const body = issue.body;
  if (!body) return [];
  const resolved = body.source === "archive-file" ? archiveFile.resolved(body.id) : undefined;
  const external = resolved && !("problem" in resolved) ? resolved : undefined;
  const lines = external ? external.payload : ledger.lines.slice(body.line - 1, body.end);
  const problems: IssueArchiveProblem[] = [];
  for (const { marker, labelled, claim } of evidencePointers(lines, body.id)) {
    const line = external ? requestLine(physical, records, issue.id, rowLine)
      : records?.positions?.ledgerLine(body.line + marker) ?? body.line + marker;
    if (!labelled) { problems.push({ id: body.id, line, problem: `evidence marker for #${body.id} has no pointer label` }); continue; }
    const archive = archiveFile.archive();
    if (!archive?.parsed || archive.problem) {
      problems.push({ id: body.id, line, problem: archive?.problem ?? "the ledger was read from stdin, so its archive file cannot be located" });
      continue;
    }
    const found = findFrame(archive.parsed, claim.kind, claim.id, claim.sha16);
    if (!("frame" in found)) problems.push({ id: body.id, line,
      problem: `evidence frame for #${body.id} sha256=${claim.sha16} ${"missing" in found ? "is missing or damaged" : "is not unique"}` });
  }
  return problems;
}

function selectedNoteProblems(archiveFile: ArchiveBodyResolver, physical: Ledger, records?: RecordRead): IssueArchiveProblem[] {
  return (archiveFile.noteProblems ?? []).map(({ id, line, problem, code }) => ({ id, problem, code,
    line: id && records?.moved?.rows.has(id) ? archivedRows(physical).line ?? 1
      : records?.positions?.recordPointerLine(line) ?? records?.positions?.ledgerLine(line) ?? line }));
}

function recordWarning(id: string, unavailable?: UnreadableRecord): string {
  if (!unavailable) return "";
  const restore = unavailable.restoreArchive;
  const how = !restore ? "" : unavailable.missing ? " — put that file beside the ledger to read them" : " — restore the archive file (for example from git)";
  return `warning: #${id}'s closed record cannot be read${restore ? ` (${companionCode(unavailable)})` : ""}: ${unavailable.reason}; its body backup, criteria record and close notes are unavailable${how}\n`;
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
  // (closed). It is a text view: --json already carries both.
  const archivedBody = v.archived === true && v.label == null;
  if (archivedBody && v.json) {
    return err("issuemd show: --archived without --label prints text and takes no --json; drop --archived: show --json has a closed issue's backed-up body in body.content and lists moved rounds in archivedEvidence\n", 2);
  }
  const opened = loadFile(file);
  if ("code" in opened) return opened;
  return withIssueArchive(file, opened.raw, (archive) => showIssue(opened, file, id, v, occurrence, archivedBody, archive));
}

function showIssue(opened: LedgerDocument, file: string, id: string, v: Values, occurrence: number | undefined,
  archivedBody: boolean, archive: IssueArchive): CliResult {
  const physical = opened.parsed();
  const readArchive = archive.read;
  const movedRow = findMovedRow(physical, id, readArchive);
  const movedRecord = readWithMoved(opened, file, new Map(movedRow && "sha16" in movedRow ? [[movedRow.id, movedRow.sha16]] : []), readArchive);
  const gap = movedRow && ("problem" in movedRow ? movedRow.problem : movedRecord?.moved?.unreadable.get(movedRow.id));
  if (gap !== undefined) {
    const error = `issuemd show: #${id}'s row is in the archive file and cannot be read: ${gap}${file === "-" ? "" : readArchive()?.missing ? ` (W294). ${companionRemedy({ missing: true })}` : ` (W278); 'issuemd check ${LEDGER}' says how to recover it`}`;
    const warnings = issueArchiveWarnings(archive.observed(), [{ id, line: archivedRows(physical).line ?? 1, problem: gap }]);
    return { ...err(`${error}\n`, 3), stdout: v.json ? jsonPayload({ ok: false, code: 3, command: "show", id, error,
      snapshot: opened.byteSnapshot(), ...viewDiagnostics(physical.errors, warnings) }) : "" };
  }
  const unusable = unusableLedger(physical);
  if (unusable) return unusable;
  const base = movedRecord?.document ?? opened;
  const selected = base.index().findRow(id);
  const pointer = selected?.row.record;
  const records = withSelectedRecords(base, file, movedRecord, new Set(pointer ? [pointer.id] : []), readArchive);
  const loaded = records?.document ?? base;
  const ledger = loaded.parsed();
  const archiveFile = issueArchiveRead(ledger, archive, records, selected ? new IdSet(closeNoteScope(selected)) : undefined);
  const index = loaded.index();
  const positions = records?.positions;
  const snapshot = opened.byteSnapshot;
  const physicalLine = (line: number) => positions?.ledgerLine(line) ?? line;
  // Diagnostic messages may themselves refer to several physical lines.
  const reportFor = (scope: CheckScope) => {
    const original = opened.index();
    const found = original.findRow(id);
    const block = found && original.bodyFor(found);
    return issueReadDiagnostics(opened, file, undefined, id, block && original.scansFor([block]), v.json ? "full" : scope);
  };
  const view = viewIssue(ledger, id, archiveFile, index);
  if (!view) {
    const bad = unreadableHolding(physical, id);
    if (bad) {
      return err(`issuemd show: #${id} is in an unreadable table row (L${bad.line}: ${bad.reason}); fix it, then re-run\n`, 3);
    }
    // Round 40: an expunged id left the tables on purpose; say so instead of
    // "no such issue" (spec §3.2).
    if (isExpunged(ledger, id)) {
      const gone = expungedIssue(ledger, id, 1, (where) => `issuemd show: #${id} was expunged${where}`, readArchive);
      return v.json
        ? { ...gone, stdout: jsonPayload({ ok: false, code: 1, command: "show", id, error: gone.stderr.trimEnd(), snapshot: loaded.byteSnapshot(), ...(gone.expungedTo !== undefined ? { expungedTo: gone.expungedTo } : {}) }) }
        : gone;
    }
    // Cited by a W225 table: not tracked, but say where the number is used.
    const cited = unreadableHolding(physical, id, physical.cited);
    // Round 39 #248: or by a table in a moved round (an evidence frame).
    const wanted = cited ? undefined : parseId(id);
    const frames = wanted ? readArchive()?.parsed : undefined;
    const framed = wanted ? archivedCitations(frames, physical.statuses.classOf).find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
    const citedNote = cited ? `issuemd show: #${id} is not tracked, but is cited at L${cited.line} (${cited.reason})\n`
      : framed ? `issuemd show: #${id} is not tracked, but is cited by a table in archived ${framed.archived.kind} frame ${framed.archived.key}\n` : "";
    const missing = badIdText("show", id) ??
      (v.json || v["body-only"] ? missingIssue("show", id) : noMatch(`(no such issue: ${id})\n`));
    // A miss on a ledger whose check fails is worth a note too (review 13).
    const missNote = structureNote(reportFor("errors").errors, new Set(physical.unreadable.map((row) => row.line)));
    const withCited = citedNote && missing.code === 1 ? { ...missing, stderr: citedNote + missing.stderr } : missing;
    const result = missNote === "" ? withCited : { ...withCited, stderr: missNote + withCited.stderr };
    return v.json ? { ...result, meta: { id, snapshot: loaded.byteSnapshot() } } : result;
  }
  // The same id may also sit in a row show cannot read (an old 待处理 table,
  // E124): this view is then only one of two conflicting records.
  const twin = unreadableHolding(physical, id);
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
      ? `note: showing #${view.body!.id}'s kept body in ${sectionName(ledger, "appendix")}; #${view.body!.id} also has an archive pointer (${strayPointers.map(({ line }) => {
        const recordLine = positions?.recordPointerLine(line);
        return recordLine === undefined ? `L${physicalLine(line)}` : `record pointer L${recordLine}`;
      }).join(", ")}), ` +
        "which 'issuemd check' reports as W278 — remove the stale one by hand\n"
      : "");
  // Round 37 §6.3: a moved criteria cell whose frame cannot be read leaves
  // criteriaItems empty; say why instead of letting [] look like "no criteria".
  const criteriaNote = view.criteriaUnavailable && !(view.table === "closed" && records?.unreadable.has(view.id))
    ? `warning: #${view.id}'s criteria were moved to the archive file but cannot be read: ${view.criteriaUnavailable}; ` +
      `criteriaItems is empty (see issuemd check ${LEDGER})\n`
    : "";
  // Round 41 E3: what sync --archive-lost recorded as lost for this id, verbatim.
  const lostNote = lostRecordsFor(physical, view.id).map(({ line, text }) => `note: L${line} ${text}\n`).join("");
  const report = reportFor({ criteriaFor: new Set([view.id]) });
  const problems = [...issueProblems(view, records, physical, view.line), ...selectedNoteProblems(archiveFile, physical, records),
    ...bodyEvidenceProblems(view, ledger, archiveFile, records, physical, view.line)];
  const diagnostics = () => viewDiagnostics(report.errors, [...report.warnings, ...issueArchiveWarnings(archive.observed(), problems)]);
  const unavailable = view.table === "closed" ? records?.unreadable.get(view.id) : undefined;
  const mixed = positions !== undefined && !unavailable && recordsWithLegacyAttachments(base.parsed()).includes(view.id);
  const members = mixed ? records?.members?.get(view.id) : undefined;
  const find = members && records?.archive?.parsed ? indexFrameLookup(records.archive.parsed) : undefined;
  const complete = find && members?.every(({ kind, key, sha16 }) => "frame" in find(kind, key, sha16));
  const mixedAdvice = complete && members ? mixedRecordAdvice(view.id,
    mergeBlocker(base.parsed().lines, view.id, members, undefined, base.parsed()), LEDGER) : "check for missing or unreadable members before merging";
  const mixedNote = !mixed ? "" : `warning: #${view.id} has a closed record and attachments added by an older issuemd (or a hand edit); ${mixedAdvice}\n` +
    (index.closeNotes().problems.some((problem) => problem.id === view.id) ? "note: some of its close notes are not shown until they are merged\n" : "");
  const shown = { ...projectIssueLines(view, positions), ...(records?.moved ? { archiveFile: records.moved.archiveFile } : {}), ...unavailableFields(unavailable), ...(mixed ? { recordNeedsMerge: true } : {}) };
  const baseNote = recordWarning(view.id, unavailable) + mixedNote + structureNote(report.errors, new Set(physical.unreadable.map((row) => row.line))) + inheritedNote +
    criteriaCutNote(report.warnings, new Set([view.id])) + externalNote + criteriaNote + lostNote;
  const withNote = (result: CliResult): CliResult =>
    baseNote === "" && twinNote === "" ? result : { ...result, stderr: baseNote + twinNote + result.stderr };
  const showJson = (extra: Record<string, unknown> = {}) => withNote(ok(jsonPayload({
    ...withJsonBody(shown), ...extra, snapshot: snapshot(), ...diagnostics(),
  }, unavailable || mixed ? "pretty" : "pretty-fragment")));
  const selectorFailure = (reason: string, code: number, extra: Record<string, unknown> = {}) => withNote({
    code, stderr: reason,
    stdout: v.json ? jsonPayload({ ok: false, code, command: "show", id: view.id, label: v.label, error: reason.trimEnd(), ...extra, snapshot: snapshot(),
      ...(problems.length ? diagnostics() : {}) }) : "",
  });
  const recordFailure = () => selectorFailure(`issuemd show: #${view.id}'s closed record cannot be read: ${unavailable!.reason}\n`, 3, unavailableFields(unavailable));
  const ownBody = view.body?.inherited ? undefined : view.body;

  // The body's own lines, from the ledger or from its frame, and where each
  // is; an open body starts below its heading. `unmoved` is the same body with
  // every moved round put back (round 30): what `--archived` reads.
  const physicalLines = externalBody ? externalBody.payload : physical.lines;
  const lineOffset = externalBody ? externalBody.payloadLine - 1 : 0;
  const bodyStart = shown.body ? shown.body.line - lineOffset - (view.body!.archived ? 1 : 0) : 0;
  const bodySource: BodySource = {
    id: view.body?.id ?? view.id,
    lines: shown.body ? physicalLines.slice(bodyStart, shown.body.end - lineOffset) : [],
    at: (index) => ({ line: bodyStart + index + 1 + lineOffset, ...(externalBody ? { archiveFile: externalBody.archiveFile } : {}) }),
  };
  const moved = hasMovedEvidence(bodySource);
  const unmoved = () => unmovedBody(bodySource, archiveFile.archive(), ledgerVocabulary(ledger.lines).pointer);
  const incompleteText = ({ problem, code }: NonNullable<UnmovedBody["incomplete"]>) =>
    `${problem}${code ? `; see ${code} in: issuemd check ${LEDGER}` : ""}`;

  // `show --archived` on a closed id (§7): the body frame plus the original
  // criteria of a moved cell, as one `**判据（外移原文）**` line after the body.
  if (unavailable && !ownBody && (archivedBody || v["body-only"])) return recordFailure();
  if (archivedBody && (view.criteriaUnavailable || (unavailable && !view.criteriaArchived && hasMovedSuffix(view.criteria ?? "")))) {
    return withNote(err(`issuemd show: #${id}'s original criteria cannot be printed (see the warning above)\n`, 3));
  }
  const movedCriteria = archivedBody && view.table === "closed" && view.criteriaArchived
    ? closedCriteriaSource(ledger, () => archiveFile.archive(), view.id, view.criteria ?? "", { pointerLocation: archiveFile.pointerLocation })
    : undefined;
  const criteriaTail = movedCriteria?.archived ? [labelLine(ledgerVocabulary(ledger.lines), ledgerVocabulary(ledger.lines).movedCriteriaLabel, movedCriteria.cell)] : [];
  const criteriaFrameNote = movedCriteria?.archived
    ? `note: #${view.id} criteria read from ${movedCriteria.archived.file} (frame L${movedCriteria.archived.frameLine}, sha256 ${movedCriteria.archived.sha256.slice(0, 16)})\n`
    : "";
  const withCriteria = (result: CliResult): CliResult => criteriaFrameNote === "" ? result : { ...result, stderr: result.stderr + criteriaFrameNote };
  if (criteriaTail.length > 0 && (!view.body || view.body.inherited || !view.body.archived) && !view.bodyUnavailable) {
    // No body of its own: the original criteria are the whole archived view.
    const eol = opened.src.includes("\r\n") ? "\r\n" : "\n";
    return withCriteria(withNote({ ...ok(criteriaTail.join(eol) + eol), rawStdout: true }));
  }
  if (v["body-only"] || archivedBody) {
    if (view.bodyUnavailable) {
      return withNote(err(`issuemd show: #${id}'s backed-up body cannot be printed (see the warning above)\n`, 3));
    }
    if (view.table === "closed" && (!view.body?.archived || view.body.id !== view.id)) {
      const hidden = hiddenArchiveNote(discoverArchives(ledger), view.id, ledger);
      if (hidden) return withNote(err(`issuemd show: ${hidden}\n`));
    }
    if (!view.body || view.body.inherited || (view.table === "closed" && !view.body.archived)) {
      return withNote(err(`issuemd show: #${id} has no body of its own\n`));
    }
    const eol = opened.src.includes("\r\n") ? "\r\n" : "\n";
    // `--archived` prints the body as if none of its rounds had moved.
    let content = bodySource.lines;
    let evidenceNote = "";
    if (archivedBody && moved) {
      const whole = unmoved();
      if (whole.incomplete) {
        return withNote(err(`issuemd show: ${incompleteText(whole.incomplete)}\n` +
          `the rest of the body: issuemd show ${LEDGER} ${id} --body-only\n` +
          (criteriaTail.length > 0 ? `the original criteria (criteriaItems): issuemd show ${LEDGER} ${id} --json\n` : ""), 3));
      }
      content = whole.lines;
      evidenceNote = whole.sources.map(({ pointer, frameLine }) => `note: ${originText(pointer)} expanded from ${archiveFile.archive()!.name} frame L${frameLine}\n`).join("");
    }
    // One read-view rule for both states (dogfood #144): trim leading/trailing
    // blank lines, then exactly one trailing EOL. The archived branch no longer
    // prints the raw payload, which keeps framing blanks reopen depends on.
    const body = bodyContentLines([...content]);
    const withEvidence = (result: CliResult): CliResult => evidenceNote === "" ? result : { ...result, stderr: result.stderr + evidenceNote };
    const printed = criteriaTail.length > 0 ? [...body, ...(body.length > 0 ? [""] : []), ...criteriaTail] : body;
    if (printed.length === 0) return withEvidence(withNote(ok("")));
    return withCriteria(withEvidence(withNote({ ...ok(printed.join(eol) + eol), rawStdout: true })));
  }

  if (v.label != null) {
    // `--before` accepts `**LABEL**`, but `--label` used to hand the raw text
    // to findLabel, so the starred form the docs teach failed here (dogfood
    // #194). Normalize both to the same bare name.
    const wantedLabel = labelName(v.label.trim().replace(/^\*+|\*+$/g, "").trim());
    // A closed issue has two criteria views: the table cell (authoritative,
    // `show --json .criteria`) and the archived pre-close body. `--label
    // 验收判据` used to read only the archive and silently disagree with
    // `show` (dogfood #157); read the table by default, the archive on
    // explicit --archived, and say so for every other archived label.
    // Round 11 §5 (#427): the criteria label in either spelling, or the column's name.
    const closedCriteriaLabel = view.table === "closed" && isCriteriaLabelName(wantedLabel);
    const archivedNote = view.table === "closed" && !closedCriteriaLabel || (closedCriteriaLabel && v.archived)
      ? `note: reading the archived body of #${view.id} (closed); the table criteria is authoritative\n`
      : "";
    // A --json label failure carries the same envelope a failed write does,
    // so a script reads candidates instead of scraping stderr (dogfood #192).
    const labelMiss = (head: string, detail: string, extra: Record<string, unknown> = {}): CliResult => withNote(v.json
      ? {
        code: 1,
        stdout: jsonPayload({ ok: false, code: 1, command: "show", id: view.id, label: v.label, error: (head + detail).trimEnd(), ...extra, snapshot: loaded.byteSnapshot() }),
        stderr: head + detail,
      }
      : { code: 1, stdout: head, stderr: detail });
    if (closedCriteriaLabel && !v.archived) {
      if (occurrence !== undefined && occurrence > 1) {
        return selectorFailure(`issuemd show: #${view.id} has one authoritative criteria cell; use --occurrence 1 or add --archived to select a label in its archived body\n`, 2);
      }
      const cell = view.criteria ?? "";
      if (cell.trim() === "") {
        return labelMiss(`(no label: ${v.label})\n`, `closed row #${view.id} records no criteria\n`, { candidates: [] });
      }
      // One line equal to the cell, so `--label` minus the label line is
      // byte-identical to `.criteria` (spec §4 acceptance 2).
      const paragraphLines = [labelLine(ledgerVocabulary(ledger.lines), ledgerVocabulary(ledger.lines).criteria), cell];
      if (v.json) return showJson({ paragraph: cell, paragraphLines });
      return withNote(ok(paragraphLines.join("\n")));
    }
    if (!ownBody && unavailable) return recordFailure();
    if (view.bodyUnavailable) {
      return selectorFailure(`issuemd show: #${view.id}'s archived body cannot be read: ${view.bodyUnavailable.problem}\n`,
        3, { bodyUnavailable: view.bodyUnavailable });
    }
    // Labels are looked up by line number in one array: the lines the body is
    // in, or with --archived the body with its moved rounds put back.
    const whole = v.archived && moved ? unmoved() : undefined;
    const labelLines = whole ? whole.lines : physicalLines;
    const range = whole ? { line: 1, end: whole.lines.length }
      : shown.body ? { line: shown.body.line - lineOffset, end: shown.body.end - lineOffset } : { line: shown.line, end: shown.line };
    const origin = (line: number): BodyLineOrigin => whole ? whole.origins[line - 1]!
      : { line: line + lineOffset, ...(externalBody ? { archiveFile: externalBody.archiveFile } : {}) };
    const labelLocation = (line: number) => originText(origin(line));
    const labelCommand = `issuemd show ${LEDGER} ${view.id} --label${wantedLabel.startsWith("-") ? "=" : " "}${shellQuote(wantedLabel)}`;
    // Not where the reader looked: a round that was moved is named as such,
    // never answered with another round's name. `note` says what was not searched.
    const amongMoved = (): { answer?: CliResult; note: string } => {
      if (whole || !moved) return { note: "" };
      const full = unmoved();
      const note = full.incomplete ? `some moved rounds of #${view.id} were not searched: ${incompleteText(full.incomplete)}\n` : "";
      // Copies cannot be numbered while a round is missing; --archived refuses that too.
      if (occurrence != null && full.incomplete) return { note };
      const labels = [...bodyLabels(full.lines, 1, full.lines.length)];
      const copies = labels.filter(({ label }) => label === wantedLabel);
      const location = (line: number) => originText(full.origins[line - 1]!);
      if (occurrence != null && occurrence > copies.length && copies.length > 0) {
        return { answer: selectorFailure(`issuemd show: ${occurrenceOutOfRange(wantedLabel, view.id, occurrence, copies, labels, location)}\n`, 2), note };
      }
      const at = copies[(occurrence ?? 1) - 1];
      if (!at) return { note };
      const isMoved = full.origins[at.line - 1]!.moved === true;
      const what = copies.length === 1 ? `**${wantedLabel}** was moved to the archive file (${location(at.line)})`
        : `**${wantedLabel}** occurs ${copies.length} times in #${view.id} counting its moved rounds (${copies.map(({ line }) => location(line)).join(", ")}); occurrence ${occurrence ?? 1} is at ${location(at.line)}`;
      return { answer: labelMiss(`(no label: ${v.label})\n`, `${what}; read it: ${labelCommand}${occurrence != null ? ` --occurrence ${occurrence}` : ""} --archived\n${note}`, isMoved ? { movedToArchive: true } : {}), note };
    };
    const allLabels = [...bodyLabels(labelLines, range.line, range.end)];
    const matched = allLabels.filter(({ label }) => label === wantedLabel);
    const copyLines = matched.map(({ line }) => line);
    const copies = copyLines.map(labelLocation).join(", ");
    const incomplete = whole?.incomplete && incompleteText(whole.incomplete);
    if (incomplete && (occurrence != null || copyLines.length === 0)) {
      return selectorFailure(`issuemd show: **${wantedLabel}** cannot be looked up in all of #${view.id}'s rounds: ${incomplete}\n`, 3, { archivedIncomplete: incomplete });
    }
    if (occurrence != null && occurrence > Math.max(copyLines.length, 1)) {
      const elsewhere = amongMoved();
      if (elsewhere.answer) return elsewhere.answer;
      return selectorFailure(`issuemd show: ${occurrenceOutOfRange(wantedLabel, view.id, occurrence, matched, allLabels, labelLocation)}\n${elsewhere.note}`, 2);
    }
    const found = findLabel(labelLines, occurrence != null && copyLines.length > 0 ? copyLines[occurrence - 1]! : range.line, range.end, wantedLabel);
    if (!found) {
      const elsewhere = amongMoved();
      if (elsewhere.answer) return elsewhere.answer;
      const known = labelsIn(labelLines, range.line, range.end);
      // One label per line, each ready to copy (dogfood #192): names with a
      // comma or parenthesis were cut in half by a `, `-joined list.
      // Same near-miss rule as `body --before` (a prefix or edit distance ≤ 2);
      // with a suggestion only point at the full list (round 38 #199).
      const suggestion = /\*\*(.+)\*\*\?$/.exec(suggestLabel(wantedLabel, known))?.[1];
      const knownNote = !known.length ? ""
        : suggestion ? whole ? `all ${known.length} labels (the candidates field): ${labelCommand} --archived --json\n`
          : `all ${known.length} labels (the labels field): issuemd show ${LEDGER} ${view.id} --json\n`
        : `labels in #${view.id}:\n${known.map((name) => `  **${name}**`).join("\n")}\n`;
      const suggestNote = suggestion ? `did you mean **${suggestion}**?${numberedCopiesHint(wantedLabel, allLabels, labelLocation)}\n` : "";
      return labelMiss(`(no label: ${v.label})\n`, suggestNote + knownNote + elsewhere.note, { candidates: known, ...(suggestion ? { suggestion } : {}) });
    }
    if (found.text === "") {
      // An empty label is not a successful read: `close --criteria-from-body`
      // would promote it as an empty cell.
      const why = `label ${v.label} in #${view.id} exists but is empty (${labelLocation(found.line)})\n`;
      return labelMiss(`(empty label: ${v.label})\n`, why, payloadPosition(origin(found.line).line, origin(found.line).archiveFile));
    }
    // A repeated label is ambiguous; say which copy this is instead of
    // silently returning the first (dogfood #216).
    const duplicateNote = copyLines.length > 1
      ? occurrence != null
        ? `note: **${wantedLabel}** occurs ${copyLines.length} times in #${view.id} (${copies}); showing occurrence ${occurrence} (${labelLocation(found.line)})\n`
        : `note: **${wantedLabel}** occurs ${copyLines.length} times in #${view.id} (${copies}); showing the first (${labelLocation(found.line)}). Pick another with --occurrence N${whole ? "" : `, or ${renameCopyHint(view.id, wantedLabel)}`}\n`
      : "";
    // A stamped sentence label is a review head, not a sentence (round 39 #155).
    const sentenceNote = visibleStamp(labelLines[found.line - 1] ?? "") ? "" : sentenceAnchorNote(wantedLabel, "--label");
    const place = origin(found.line);
    const movedNote = place.moved ? `note: **${wantedLabel}** was moved to the archive file; read from ${originText(place)}\n` : "";
    const incompleteNote = incomplete ? `warning: some moved rounds of #${view.id} were not searched: ${incomplete}\n` : "";
    const labelNotes = archivedNote + incompleteNote + movedNote + duplicateNote + sentenceNote;
    const archivedResult = (result: CliResult): CliResult => labelNotes === "" ? result : { ...result, stderr: labelNotes + result.stderr };
    if (v.json) {
      const labelOccurrences = copyLines.length < 2 ? undefined : copyLines.map((line) => {
        const at = origin(line);
        return at.archiveFile === undefined ? at.line : payloadPosition(at.line, at.archiveFile);
      });
      return archivedResult(showJson({ paragraph: found.text, paragraphLines: found.lines, labelOccurrences, ...(incomplete ? { archivedIncomplete: incomplete } : {}) }));
    }
    return archivedResult(withNote(ok(found.lines.join("\n"))));
  }

  if (v.json) {
    // Moved rounds of the issue's own body (§7): where each frame is, never its text.
    const evidence = ownBody && moved ? archivedEvidence(bodySource, archiveFile.archive()) : [];
    return showJson(evidence.length ? { archivedEvidence: evidence } : {});
  }

  const lines = [`#${view.id}  ${view.status}  ${view.priority || "-"}  ${view.summary}`];
  const rowAt = records?.moved ? `${records.moved.archiveFile} ` : "";
  lines.push(shown.body?.source === "archive-file"
    ? `${rowAt}L${shown.line}-${shown.end}; body ${shown.body.archiveFile} L${shown.body.line}-${shown.body.end}`
    : `${rowAt}L${shown.body?.line ?? shown.line}-${shown.body?.end ?? shown.end}`);
  const words = ledgerVocabulary(ledger.lines);
  if (view.body?.inherited) lines.push(words.display.inheritedBody(view.body.id));
  // An open issue's own body already displays its source criteria in full.
  const ownOpenBody = view.table === "open" && view.body?.id === view.id && !view.body.archived && !view.body.inherited;
  if (view.criteria && !ownOpenBody && !displaysClosedCriteriaInBody(view)) lines.push(`${words.display.criteria}: ${view.criteria}`);
  // The close note explains why the row is closed; put it before the body so a
  // long archived payload cannot push it off-screen (dogfood #194).
  for (const note of shown.closeNotes) {
    const pointer = note.recordPointerLine;
    const heading = words.display.closeNote(note.key, note.date, note.line ?? pointer!, note);
    lines.push("", pointer === undefined ? heading : `${heading} [record pointer L${pointer}]`, note.text);
  }
  if (!shown.closeNotesComplete) lines.push("", words.display.closeNotesIncomplete);
  lines.push("");
  if (view.body) {
    lines.push(view.body.text);
  } else if (view.bodyUnavailable) {
    const { archiveFile: where } = view.bodyUnavailable;
    lines.push(file === "-" ? words.display.bodyFromStdin : where ? words.display.bodyUnreadable(where) : words.display.bodyUnlocated);
  } else {
    // A record that cannot be read is never shown as "no body kept" (round 15).
    lines.push(view.table !== "closed" ? words.display.noBody : unavailable ? words.display.recordUnreadable : words.display.closedNoBody);
  }
  const shownResult = ok(lines.join("\n"));
  return withNote(!bodyCriteriaReplaced(view) ? shownResult : { ...shownResult,
    stderr: `note: #${view.id}'s criteria are the ones on the '${words.display.criteria}:' line; the body below it still has the text they replaced\n${shownResult.stderr}` });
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
  if (v.archived) return readArchivedSection(file, loaded, title, v);
  const h2s = loaded.sections().filter((section) => section.level === 2);
  const matches = h2s.filter((section) => section.title === title);
  const candidates = h2s.map(({ line_start, title: name }) => `  L${line_start}  ## ${name}`).join("\n");
  if (matches.length === 0) {
    return err(`issuemd read: no H2 heading '${title}' in '${file}'\n${candidates}\n`, 1);
  }
  if (matches.length > 1) {
    const listed = matches.map(({ line_start }) => `  L${line_start}  ## ${title}`).join("\n");
    const code = sectionRoleOf(title) === "appendix" ? "W266 " : "";
    return err(`issuemd read: ${code}'${title}' matches ${matches.length} headings; nothing printed\n${listed}\n`, 2);
  }
  return ok(loaded.sectionText(matches[0]!));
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
  if (pointers.length === 0) return err(`${verb}: section "${located.title}" (L${located.from}) has no **${ledgerVocabulary(ledger.lines).pointer}** pointer block; read it without --archived\n`, 1);
  try {
    const archive = withArchiveManifest(ledgerFilePath(file), (manifest, loadPayload) => {
      const found = sectionPointerSwaps(pointers, manifest.frames, verb, ledgerVocabulary(ledger.lines).pointer);
      if ("error" in found) return found;
      const parts = found.swaps.map((swap) => ({ swap, payload: loadPayload(swap.frame) }));
      return { parts };
    });
    if ("value" in archive) {
      if ("error" in archive.value) return err(`${archive.value.error}\n`, archive.value.code);
      const { parts } = archive.value;
      const notes = parts.map(({ swap, payload }) => `${archive.name}:L${swap.frame.line} section ${swap.frame.key} sha256 ${swap.sha16} (pointer L${swap.marker + 1}, ${payload.length} lines)`);
      return { code: 0, stdout: parts.map(({ payload }) => payload.join("\n")).join("\n\n") + "\n", stderr: notes.join("\n") + "\n" };
    }
    if (archive.missing) {
      return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but ${absentNote(archive.name ?? "the archive file")} (W294)\n`, 3);
    }
    return err(`${verb}: ${archive.problem ?? "the archive file cannot be read"} (see 'issuemd check' W278)\n`, 3);
  } catch (error) {
    return err(`${verb}: ${archiveReadThrew(error).problem} (see 'issuemd check' W278)\n`, 3);
  }
}

/**
 * Why the unstamped round blocks of `id` cannot be ordered, described for a
 * message: a pair for each direction when the evidence conflicts (round 38
 * §4.3 rule 2d), else a pair that cannot be compared (spec §15.4).
 */
/**
 * Round 38 §4.4: what `body FILE --all-open --to-archive --keep-latest 1
 * --dry-run` would move, from the same planner, for `check` (CLI path only,
 * spec §8 R10; never a warning). A ledger the planner refuses, or one too
 * broken to plan, reports no candidates.
 */
function compactionReport(ledger: ReturnType<typeof parseLedger>, file: string, probe: () => ReturnType<typeof archiveWriteBlocked>) {
  const report: {
    keepLatest: number; candidates: { id: string; blocks: number; bytes: number; order?: string }[];
    unordered: { id: string; reason: string }[]; skipped: { id: string; reason: string; ids: string[] }[]; bytes: number; closedRowBytes?: number; blocked?: string;
  } = { keepLatest: 1, candidates: [], unordered: [], skipped: [], bytes: 0 };
  if (unusableLedger(ledger)) return report;
  const closedRowBytes = closedRowSavings(ledger);
  if (closedRowBytes >= CLOSED_ROW_HINT_BYTES) report.closedRowBytes = closedRowBytes;
  const all = planAllOpenEvidence(ledger, 1, [], [], () => archiveForReservations(file).archive?.frames ?? []);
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
    if (plan.roundSplit) {
      const { key, groups } = plan.roundSplit;
      report.skipped.push({ id: plan.id, reason: `${key} spans ${groups} appends that would be split`, ids: [] });
      continue;
    }
    if (plan.freed) {
      report.skipped.push({ id: plan.id, reason: FREED_REASON, ids: plan.freed });
      continue;
    }
    if (plan.runs.length === 0) continue;
    const bytes = evidencePayloadBytes(plan);
    const blocks = plan.runs.reduce((sum, run) => sum + run.blocks.length, 0);
    report.candidates.push({ id: plan.id, blocks, bytes, ...(plan.order ? { order: plan.order } : {}) });
    report.bytes += bytes;
  }
  if ((report.candidates.length > 0 || report.closedRowBytes !== undefined) && file !== "-") {
    const blocked = probe();
    if (blocked) report.blocked = blocked.reason;
  }
  return report;
}

/**
 * Why an archive write next to `file` would be refused before any planning
 * (the file-level checks the executor's frame branch runs: platform, hard links, a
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

/** stderr note for an anchor whose label key reads as a sentence (round 37 B4). */
function sentenceAnchorNote(label: string, flag: string): string {
  return isSentenceLikeLabel(label)
    ? `note: **${label}** is a sentence, not a label (sentenceLabels); ${flag} still anchors on it\n`
    : "";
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

/**
 * Every read verb, keyed by the command name `runCommand` dispatches on.
 * `limits` is not here: without `--id` it is a read, but with an edit it goes
 * through the write gate, so it stays beside the write verbs until S63.
 */
export const readCommands = {
  check: (rest: string[], v: Values, advice: BodySizeAdviceFactory) => cmdCheck(rest, v, advice),
  find: (rest: string[], v: Values, streamOutput: boolean) => cmdFind(rest, v, streamOutput),
  list: (rest: string[], v: Values) => cmdList(rest, v),
  show: (rest: string[], v: Values) => cmdShow(rest, v),
  counts: (rest: string[], v: Values) => cmdCounts(rest, v),
  read: (rest: string[], v: Values) => cmdRead(rest, v),
};

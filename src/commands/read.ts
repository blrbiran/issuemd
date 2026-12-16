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
import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { relationView } from "../issue-relations.js";
import { archiveIndexEnabled } from "../archive-index-config.js";
import { readIndexedBodyFrame } from "../archive-index-bridge.js";
import { indexedCheckSource } from "../archive-index-source.js";
import { catalogFrameDomain, catalogProjection, noteFrameSource, sourceAsCheckRead, withArchiveFacts, type CatalogProjection, type CheckFrameSource, type FrameHeader } from "../archive-check-facts.js";
import { CLOSED_ISSUE_CATALOG_KIND, closedIssueCatalogSource } from "../closed-issue-archive-claims.js";
import { archiveNameOf, readArchiveForCheck, frameIdentityKey, withArchivePhysicalFacts, sectionFrameTitle, validFrameKey, withArchiveManifest, archiveWritesSupported, probeArchive, type PayloadObserver, type SiblingScan } from "../archive-file.js";
import { archiveForReservations } from "../archive-reservations.js";
import { archivedCatalogEvidence, archivedEvidence, archiveBodyResolver, archiveFileBodyNote, archiveFileProblemNote, catalogOwnerReader, expandEvidence, type ArchiveBodyResolver } from "../archive-body.js";
import { lostRecordsFor } from "../archive-lost.js";
import { advisoryWarningJson, citedRowsField, criteriaCutNote, diagnosticsField, framesByKind, structureNote, unreadableHolding, unreadableNote } from "../cli-format.js";
import { jsonPayload } from "../cli-envelope.js";
import { COMMANDS, LIST_BODY_FIELDS } from "../cli-help.js";
import { badIdText, err, missingIssue, noMatch, ok, type CliResult } from "../cli-result.js";
import {
  archiveForCheck, archiveNameHint, archiveReadThrew, bodyContentEnd, expungedRefusal, isExpunged, ledgerFilePath,
  isFindPattern, loadFile, nearestMatch, parseOccurrence, renameCopyHint, suggestLabel, unusableLedger, type Values,
} from "../cli-shared.js";
import { shellQuote } from "../cli-text.js";
import { sectionPointerSwaps, sectionPointers, REVIEW_HEAD_WITHOUT_ORDER } from "../compaction.js";
import { reliedPointers } from "../archive-edit-plans.js";
import { resolveLiveSections, sectionClaimInventory } from "../section-claims.js";
import { locateSection, sectionSelector } from "../drop.js";
import { cmdReadRetired, readRetiredByTitle } from "./section-retirement-read.js";
import { retirementArchiveState, sectionFrameIdentity } from "../section-retirement-claims.js";
import { hasRetirementSyntax } from "../section-retirement-guard.js";
import { isRetirementControl } from "../section-retirement-proof.js";
import { evidencePayloadBytes, FREED_REASON, planAllOpenEvidence } from "../evidence-workflow.js";
import { expungedDestination } from "../expunge-to.js";
import { findOutputChunks, renderFindOutput } from "../find-output.js";
import { frameIssueId, parseId, spanCovers, type IdSpan } from "../issue-id.js";
import {
  archivedPointers, effectiveLimits, hiddenArchiveNote, archiveInventory as discoverArchives, parseLedger,
  MISSING_ARCHIVE_ADVICE, type Diagnostic, type LedgerRow, type TableKind,
} from "../ledger.js";
import { type CheckScope, checkLedgerWithIndex, checkParsedLedger, PRIORITIES, isAdvisoryWarning } from "../ledger-check.js";
import { bodyLabels, isSentenceLikeLabel, labelName } from "../ledger-edit.js";
import {
  bodyContentLines, criteriaForRead, expandIssues, filterRows, findLabel, formatListedIssue, indexWithBody, labelsIn, ledgerSize,
  listedBodyScans, openStatusCounts, rowIds, SIZE_HINT_MIN_BYTES, SIZE_HINT_MIN_SHARE, spanText, splitFilter,
  summaryLine, toListedIssue, viewIssue, withBody, withJsonBody,
  type ListedIssue,
} from "../ledger-read.js";
import { inspectLedger, issueReadDiagnostics } from "../ledger-read-use-cases.js";
import { archivedCitations, findColumns, findExpungeExports, findLedgerText, findScope, ownerResolver, referenceBounds, sectionHitOwner, type SearchMatch } from "../ledger-search.js";
import type { LedgerDocument } from "../ledger-document.js";
import { mayContainFence } from "../scan.js";
import { visibleStamp } from "../round-stamps.js";

/** The bin can stream output without changing the materialized `run` API. */
type BinResult = CliResult & { stdoutChunks?: Iterable<string> };

type Ledger = ReturnType<typeof parseLedger>;

/** The W201 advice factory: built by the write path, injected so this module never imports it. */
type BodySizeAdviceFactory = (file: string, ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => (id: string, baseline: import("../ledger-check.js").AdviceBaseline) => string | undefined;

/**
 * A sparse body reader for one command: consults `<archive>.idx` before the
 * buffered archive read. Undefined for stdin, a disabled index, an underivable
 * archive name, or any stale/unverifiable frame — every one of which leaves
 * the buffered path in charge.
 */
function indexedBodyReader(file: string, lines: readonly string[]) {
  if (file === "-" || !archiveIndexEnabled(lines)) return undefined;
  const ledgerPath = ledgerFilePath(file);
  const archiveName = archiveNameOf(ledgerPath);
  if (archiveName === undefined) return undefined;
  const archivePath = join(dirname(ledgerPath), archiveName);
  return (id: string, sha16: string) => readIndexedBodyFrame(archivePath, archiveName, id, sha16);
}

/**
 * One lazily built index-backed source per command (round 61). Read
 * diagnostics and the close-note display path share it, so the index is read
 * once and every verification failure falls back to the buffered archive read.
 */
function indexedReadSource(file: string, lines: readonly string[]): () => CheckFrameSource | undefined {
  let read = false;
  let source: CheckFrameSource | undefined;
  return () => {
    if (!read) {
      read = true;
      if (file !== "-" && archiveIndexEnabled(lines)) {
        const ledgerPath = ledgerFilePath(file);
        const archiveName = archiveNameOf(ledgerPath);
        if (archiveName !== undefined) {
          source = indexedCheckSource(join(dirname(ledgerPath), archiveName), basename(ledgerPath));
        }
      }
    }
    return source;
  };
}

/** A close-note lookup over the shared index source; `undefined` takes the buffered read. */
function noteSourceFor(readSource: () => CheckFrameSource | undefined): () => ReturnType<typeof noteFrameSource> | undefined {
  return () => {
    const source = readSource();
    return source ? noteFrameSource(source) : undefined;
  };
}

type IssueArchiveRead = { archiveFile: ArchiveBodyResolver; readSource?: () => CheckFrameSource | undefined };

/** Use a descriptor only for catalog-aware views that actually read attachments.
 * Mixed ledgers use the same descriptor for their eligible legacy attachments. */
function withIssueArchiveRead<T>(file: string, ledger: Ledger, attachments: boolean, requested: { id: string; rowIds: readonly IdSpan[] } | undefined,
  consume: (read: IssueArchiveRead) => T): T {
  const slots = attachments ? closedIssueCatalogSource(ledger) : undefined;
  if (!slots || (!slots.roots.length && !slots.witness && !slots.problems.length)) {
    const readSource = indexedReadSource(file, ledger.lines);
    const archiveFile = archiveBodyResolver(ledger, () => file === "-" ? undefined : archiveForCheck(file), indexedBodyReader(file, ledger.lines), noteSourceFor(readSource));
    return consume({ archiveFile, readSource });
  }
  const selected = requested ? new Set([requested.id]) : undefined;
  if (requested && selected) {
    // A legacy body can belong to a row sibling. Keep the legacy fallback
    // available without opening a second descriptor or borrowing a sibling's catalog.
    for (const { id, kind } of archivedPointers(ledger)) {
      const span = kind === "body" ? parseId(id) : undefined;
      if (span && requested.rowIds.some((row) => spanCovers(row, span))) selected.add(id);
    }
  }
  const render = (source?: CheckFrameSource, problem?: string) => {
    const projection = catalogProjection(ledger, source, selected)!;
    const name = source?.name ?? archiveNameHint(file);
    const archiveFile = archiveBodyResolver(ledger, () => {
      if (!source || source.problem) return file === "-" ? undefined : { name, problem: source?.problem ?? problem };
      const read = sourceAsCheckRead(source);
      const frames = new Map();
      for (const { frame, bodyEvidence } of projection.legacy) {
        for (const member of [frame, ...bodyEvidence.map(({ frame }) => frame)]) {
          const key = frameIdentityKey(member);
          if (frames.has(key)) continue;
          const payload = source.load(member);
          if (payload) frames.set(key, { ...member, date: "", payload: [...payload] });
        }
      }
      return { name, parsed: { ...read.parsed!, frames: [...frames.values()] } };
    }, undefined, undefined, { projection, owner: catalogOwnerReader(projection), name, load: (frame) => source?.load(frame), bytesByIdentity: source?.bytesByIdentity });
    return consume({ archiveFile });
  };
  if (file === "-") return render();
  const read = withArchiveFacts(ledgerFilePath(file), (source) => render(source));
  return "value" in read ? read.value : render(undefined, read.problem);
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
    });
    const code = report.ok ? 0 : 3;
    // Cache the completed probe, including a successful (undefined) result.
    let archiveProbe: { blocked: ReturnType<typeof archiveWriteBlocked> } | undefined;
    const probe = () => ledgerPath === undefined ? undefined : (archiveProbe ??= { blocked: archiveWriteBlocked(ledgerPath, ledger, siblingScan) }).blocked;
    const archiveFile = archiveMeta ?? (archive?.parsed && archive.name
      ? { name: archive.name, bytes: archive.bytes ?? 0, frames: archive.parsed.frames.length, byKind: framesByKind(archive.parsed.frames), ...(archive.parsed.duplicates > 0 ? { duplicates: archive.parsed.duplicates } : {}) }
      : undefined);
    const strictWarnings = report.warnings.filter(({ code }) => !isAdvisoryWarning(code));
    if (v.json) {
      const warnings = report.warnings.map(advisoryWarningJson);
      const failures = strictWarnings.map(({ code, id, line }) => ({ code, line, ...(id != null ? { id } : {}) }));
      const strict = { ok: report.errors.length === 0 && failures.length === 0, failures };
      const size = { ...ledgerSize(ledger, loaded.src, loaded.raw), ...(archiveFile ? { archiveFile } : {}) };
      const compaction = compactionReport(ledger, file, probe);
      return {
        code,
        stdout: jsonPayload({ ...report, warnings, strict, ...citedRowsField(ledger), limits: effectiveLimits(ledger), references: referenceBounds(ledger), size, snapshot: loaded.textSnapshot(), compaction, ...(notes.length ? { notes } : {}), diagnostics: { errors: report.errors, warnings } }, "pretty"),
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
        // A missing archive file makes every pointer into it a W278 with the
        // same advice: one line here, every entry in --json (#258).
        const rolled = groupCode === "W278" && archive?.name ? all.filter((diagnostic) => diagnostic[MISSING_ARCHIVE_ADVICE] !== undefined) : [];
        if (rolled.length > 0) {
          const advice = rolled[0]![MISSING_ARCHIVE_ADVICE]!;
          lines.push(`  L${Math.min(...rolled.map(({ line }) => line))}: ${rolled.length} archive pointer(s)/marker(s) lead into ${archive!.name}, which is missing; ${advice}`);
        }
        const group = rolled.length > 0 ? all.filter((diagnostic) => diagnostic[MISSING_ARCHIVE_ADVICE] === undefined) : all;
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
        ? `${held}, but ${compaction.probeDenied ? "write access could not be verified" : "archive writes are blocked"}: ${compaction.blocked}`
        // Stdin has no file to move rounds into: no command to suggest.
        : file === "-" ? held : `${held} — issuemd body ${shellQuote(file)} --all-open --to-archive --keep-latest 1 --dry-run`);
    }
    // Round 41 B2: a big ledger mostly made of open bodies says where the bytes are.
    if (size.bytes >= SIZE_HINT_MIN_BYTES && size.openBodies.share >= SIZE_HINT_MIN_SHARE) {
      const blocked = file === "-" ? undefined : probe();
      const head = `size: open bodies hold ${(size.openBodies.bytes / 1024).toFixed(1)} KiB (${Math.round(size.openBodies.share * 100)}%); largest ${size.openBodies.largest.map(({ id, bytes }) => `#${id} ${(bytes / 1024).toFixed(1)} KiB`).join(", ")}`;
      if (blocked?.probeDenied) {
      lines.push(`${head}; archive write access could not be verified${compaction.blocked ? " (see the compaction line above)" : ` (${blocked.reason})`}`);
    } else if (blocked && compaction.candidates.length > 0 && compaction.blocked) {
        // Final review Minor 2: the compaction line already gave the reason and the way out.
        lines.push(`${head}; archive writes are blocked (see the compaction line above), so closing issues will not shrink it`);
      } else if (blocked) {
        lines.push(`${head}; archive writes are blocked (${blocked.reason}), so closing issues will not shrink it`);
      } else {
        const name = archiveNameHint(file);
        lines.push(`${head}; closing a finished issue moves its body to ${name}${file === "-" ? "" : ` (issuemd close ${shellQuote(file)} ID --dry-run)`}`);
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
  // Text output prints only the errors (structureNote); JSON prints both
  // (round 72). Catalog diagnostics are added after the descriptor scan.
  const slots = closedIssueCatalogSource(ledger);
  const hasCatalog = slots.roots.length > 0 || slots.witness !== undefined || slots.problems.length > 0;
  let catalog: CatalogProjection | undefined;
  // Bodies a default close backed up live in the archive file (#219). A file
  // that exists but cannot be used (unreadable, another ledger's) is skipped
  // and makes the scope incomplete; a missing one is simply not there.
  let matches: SearchMatch[];
  let scope: ReturnType<typeof findScope>;
  const ledgerPath = v["include-expunged"] && file !== "-" ? realpathSync(file) : undefined;
  const exportHits = v["include-expunged"] ? findExpungeExports(ledger,
    ledgerPath === undefined ? undefined : { dir: dirname(ledgerPath), name: basename(ledgerPath) }, pattern, !!v.json || !!v.positions) : undefined;
  let sourceArchiveHits: Set<string> | undefined;
  if (file === "-") {
    catalog = hasCatalog ? catalogProjection(ledger) : undefined;
    matches = findLedgerText(ledger, pattern, !!v.json || !!v.positions, undefined);
    scope = findScope(ledger, { frames: 0, skipped: false, incomplete: !!catalog?.problems.length }, exportHits?.targets);
  } else {
    // One pass: ledger hits come first, then the verification scan reports every
    // validated payload line and `find` appends the matching archive hits from
    // it instead of re-reading payloads. Non-section frames resolve their owner
    // during the scan; section frames have no heading until the manifest exists.
    const resolve = ownerResolver(ledger);
    const allPositions = !!v.json || !!v.positions;
    matches = findLedgerText(ledger, pattern, allPositions);
    const archiveFrom = matches.length;
    const seen = new Set<string>();
    let controlFrames = 0;
    const matchingFrames = exportHits?.frames.size ? new Set<string>() : undefined;
    const late: ({ key: string; sha256: string; line: number; index: number; text: string; columns: number[] } | { hit: SearchMatch; identity: string })[] = [];
    const finish = (name: string, frames: readonly FrameHeader[]) => {
      const headings = new Map<string, string | undefined>();
      const blocked = new Set<string>();
      const inDomain = catalogFrameDomain(catalog);
      for (const frame of frames) {
        if (frame.kind === "section") headings.set(frameIdentityKey(frame), frame.heading);
        if (!catalog || !(inDomain(frame) || (catalog.source.problems.length && frameIssueId(frame.kind, frame.key)))) continue;
        const identity = frameIdentityKey(frame);
        if (!catalog.claimed.has(identity)) blocked.add(identity);
      }
      // Section hits kept their file order in `late`; rebuild the archive tail so
      // frame order still decides output order, resolving each section title.
      const tail = matches.splice(archiveFrom);
      for (const entry of late) {
        if ("hit" in entry) {
          if (!blocked.has(entry.identity)) {
            matchingFrames?.add(entry.identity);
            tail.push(entry.hit);
          }
          continue;
        }
        tail.push({ ...sectionHitOwner(headings.get(`section\0${entry.key}\0${entry.sha256}`), entry.key),
          line: entry.line + 3 + entry.index, where: "archive-file", kind: "section", file: name,
          text: entry.text, column: entry.columns[0]!, columns: entry.columns });
      }
      for (const hit of tail) hit.file = name;
      for (const hit of tail) matches.push(hit); // not a spread: an archive can hold >120k hits
      return { frames: frames.length - controlFrames - blocked.size };
    };
    const observe: PayloadObserver = {
      line(frame, text, index) {
        if (frame.kind === CLOSED_ISSUE_CATALOG_KIND) return;
        const control = index === 0 && frame.kind === "section" && isRetirementControl(frame, [text]);
        if (!control && !text.includes(pattern)) return;
        const identity = frameIdentityKey(frame);
        // The manifest keeps only a frame's first occurrence; mirror that.
        if (seen.has(identity)) return;
        if (control) { controlFrames++; return; }
        const columns = findColumns(text, pattern, text, undefined, allPositions);
        if (!columns.length) return;
        if (frame.kind === "section") {
          matchingFrames?.add(identity);
          late.push({ key: frame.key, sha256: frame.sha256, line: frame.line, index, text, columns });
          return;
        }
        late.push({ identity, hit: { ...resolve(frame), line: frame.line + 3 + index, where: "archive-file", kind: frame.kind, file: "",
          text, column: columns[0]!, columns } });
      },
      frame(frame) {
        const identity = frameIdentityKey(frame);
        if (frame.kind === CLOSED_ISSUE_CATALOG_KIND && !seen.has(identity)) controlFrames++;
        seen.add(identity);
      },
    };
    const path = ledgerFilePath(file);
    const nameHint = archiveNameHint(file);
    const read = hasCatalog ? withArchiveFacts(path, (source) => {
      catalog = catalogProjection(ledger, source);
      return source.problem ? undefined : finish(source.name ?? nameHint, source.frames);
    }, observe) : withArchiveManifest(path, (manifest) => finish(manifest.name ?? nameHint, manifest.frames), observe);
    if ("value" in read && read.value !== undefined) {
      sourceArchiveHits = matchingFrames;
      scope = findScope(ledger, { frames: read.value.frames, skipped: false, incomplete: !!catalog?.problems.length }, exportHits?.targets);
    } else {
      const skipped = !("missing" in read && read.missing) && (read.name != null || ("problem" in read && read.problem != null));
      catalog ??= hasCatalog ? catalogProjection(ledger) : undefined;
      scope = findScope(ledger, { frames: 0, skipped, incomplete: !!catalog?.problems.length }, exportHits?.targets);
    }
  }
  // Recorded exports come last: the ledger, then its archive, then the files
  // the ledger says it retired rows into (dogfood #340).
  if (exportHits) {
    const byPath = sourceArchiveHits?.size ? new Map(exportHits.targets.map((target) => [target.path, target])) : undefined;
    for (const hit of exportHits.matches) {
      const frame = exportHits.frames.get(hit);
      if (frame !== undefined && sourceArchiveHits?.has(frame)) {
        const target = byPath?.get(hit.file!);
        if (target?.matches != null) target.matches--;
      } else matches.push(hit);
    }
  }
  const { errors, warnings } = v.json ? checkParsedLedger(ledger, file, { catalog }) : checkLedgerWithIndex(ledger, file, {}, undefined, "errors");
  const output = { file, snapshot: loaded.textSnapshot(), diagnostics: { errors, warnings: v.json ? warnings.map(advisoryWarningJson) : warnings }, scope, matches };
  let stderr = structureNote(errors);
  if (!v.json) {
    if (exportHits) {
      for (const target of exportHits.targets) {
        const detail = target.status === "searched" ? ` (${target.matches} matches)` : target.reason ? ` (${target.reason})` : "";
        stderr += `note: expunge destination ${JSON.stringify(target.path)}: ${target.status}${detail}\n`;
      }
    } else if (scope.expungedTargetsNotSearched) {
      stderr += `note: ${scope.expungedTargetsNotSearched} recorded expunge destination(s) not searched; pass --include-expunged to search verified exports\n`;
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
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const extraFields = v.fields == null ? new Set<string>() : new Set(v.fields.split(",").map((field) => field.trim()).filter(Boolean));
  const fieldProblem = listFieldProblem(extraFields, v);
  if (fieldProblem) return fieldProblem;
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
  const statusCategory = (status: string) => ledger.statuses.classOf.get(status);
  // `--priority ""` alone is the unset bucket (it used to be ignored and list
  // every row).
  const priorities = v.priority === "" ? [""] : splitFilter(v.priority);
  for (const status of statuses) {
    if (!statusCategory(status) && !everyRow.some((row) => row.status === status)) {
      return err(`issuemd list: unknown status '${status}'; statuses: ${ledger.statuses.names.join(" / ")}\n`, 2);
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
  const bodyIndex = v["with-body"] ? loaded.index() : undefined;
  const index = bodyIndex && indexWithBody(ledger, issues, [...bodyIndex.bodyBlocks()]);
  const sharedBodyIndex = bodyIndex && mayContainFence(ledger.lines) ? bodyIndex : undefined;
  const scanBody = sharedBodyIndex && index && listedBodyScans(issues, index, sharedBodyIndex);
  // Plain text list prints only the errors (structureNote); JSON and
  // --with-body also print warnings (round 72).
  const { report, bodyNotes } = withIssueArchiveRead(file, ledger, bodyIndex !== undefined, undefined, ({ archiveFile, readSource }) => {
    const report = archiveFile.catalog
      ? checkLedgerWithIndex(ledger, file, { catalog: archiveFile.catalog.projection }, scanBody)
      : issueReadDiagnostics(loaded, file, bodyIndex ? archiveFile.archive : undefined, undefined, scanBody, bodyIndex ? readSource : undefined,
        v.json || bodyIndex ? "full" : "errors");
    const bodyNotes = new Map<string, string>();
    if (index) {
      issues = issues.map((issue) => compactWithBody(withBody(ledger, issue, index, archiveFile, sharedBodyIndex), extraFields));
      for (const { bodyUnavailable } of issues) {
        const problem = bodyUnavailable && archiveFile.resolved(bodyUnavailable.id);
        if (problem && "problem" in problem && !bodyNotes.has(problem.id)) bodyNotes.set(problem.id, archiveFileProblemNote(problem, file));
      }
    }
    return { report, bodyNotes };
  });
  const stderr = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) +
    wrongPriority + undeclaredStatus + unreadableNote(ledger);
  if (v["ids-only"]) {
    const body = { file, snapshot: loaded.textSnapshot(), ids: rows.map(rowIds) };
    return { code: rows.length === 0 ? 1 : 0, stdout: jsonPayload(body, "pretty"), stderr };
  }
  let cutNote = "";
  if (bodyIndex && index) {
    cutNote = criteriaCutNote(report.warnings, new Set(issues.flatMap((issue) => issue.body ? [issue.body.id] : [])));
    // One note per pointer: --expand and multi-id rows reach the same pointer
    // from several entries (round 37 review).
    for (const note of bodyNotes.values()) cutNote += note;
    // Round 37 §6.3: a moved criteria cell whose frame cannot be read.
    const unavailable = new Set<string>();
    for (const issue of issues) {
      if (!issue.criteriaUnavailable || unavailable.has(issue.id)) continue;
      unavailable.add(issue.id);
      cutNote += `warning: #${issue.id}'s criteria were moved to the archive file but cannot be read: ${issue.criteriaUnavailable}; ` +
        `criteriaItems is empty (see W278 in: issuemd check ${shellQuote(file)})\n`;
    }
  }
  const dependencies = v.relations ? relationView(ledger) : undefined;
  const brokenGraph = dependencies?.problems.find(({ cause }) => cause === "format" || cause === "cycle");
  if (brokenGraph) return err(`issuemd list: E135 at L${brokenGraph.line}: ${brokenGraph.message}; see 'issuemd check FILE'\n`, 3);
  if (v.json) {
    const selected = dependencies ? new Set(rows) : undefined;
    const unreadableRows = ledger.unreadable
      .filter((row) => table === "all" || row.table === table || row.table === "stray")
      .map(({ line, reason, ids }) => ({ line, reason, ...(ids ? { ids: ids.map(spanText) } : {}) }));
    // IDs reserved by external tables are exposed separately from unreadable rows.
    const body = jsonPayload(
      {
        file,
        snapshot: loaded.textSnapshot(),
        table,
        rowCount: rows.length,
        issueCount: issues.reduce((sum, issue) => sum + issue.count, 0),
        issues,
        ...(dependencies ? {
          relations: dependencies.edges.map(({ from, to }) => ({ from, to, kind: "depends-on",
            fromState: dependencies.nodes.get(from)!.state, toState: dependencies.nodes.get(to)!.state })),
          relationNodes: [...dependencies.nodes.values()].map(({ id, state, row }) => ({ id, state,
            ...(row ? { status: row.status, priority: row.priority, summary: row.summary, row: rowIds(row) } : {}),
            selected: !!row && selected!.has(row) })),
        } : {}),
        ...(unreadableRows.length ? { unreadableRows } : {}),
        ...citedRowsField(ledger),
        ...diagnosticsField(report.errors, report.warnings),
      },
      "pretty",
    );
    return { code: rows.length === 0 && !dependencies ? 1 : 0, stdout: body, stderr: stderr + cutNote };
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

function cmdCounts(rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.counts.usage}\n`, 2);
  if (v.markdown && v.json) return err("issuemd counts: choose --markdown or --json\n", 2);
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  // Text counts prints the counts and the errors only (round 72).
  const report = issueReadDiagnostics(loaded, file, undefined, undefined, undefined, undefined, v.json ? "full" : "errors");
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const stderr = structureNote(report.errors, new Set(ledger.unreadable.map((row) => row.line))) +
    unreadableNote(ledger);
  if (v.json) return { code: 0, stdout: jsonPayload({ file, snapshot: loaded.textSnapshot(), counts: report.counts, ...citedRowsField(ledger), ...diagnosticsField(report.errors, report.warnings) }, "pretty"), stderr };
  const summary = summaryLine(report.counts, openStatusCounts(ledger.rows.open), ledger.statuses, v.markdown ? " · " : undefined);
  return { code: 0, stdout: `${v.markdown ? "- " : ""}${summary}\n`, stderr };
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
  const found = loaded.index().findRow(id);
  const requested = found && parseId(found.id) ? { id: found.id, rowIds: found.row.ids } : undefined;
  return withIssueArchiveRead(file, ledger, found !== undefined, requested,
    (read) => showLoaded(loaded, file, id, v, occurrence, archivedBody, read));
}

function showLoaded(loaded: LedgerDocument, file: string, id: string, v: Values, occurrence: number | undefined, archivedBody: boolean,
  { archiveFile, readSource }: IssueArchiveRead): CliResult {
  const ledger = loaded.parsed();
  const index = loaded.index();
  const found = index.findRow(id);
  const block = found && index.bodyFor(found);
  const scanBody = block && index.scansFor([block]);
  // JSON prints every diagnostic; text prints the errors and, for the issue
  // shown, its criteria notes (W268/W281/W290) only (round 72).
  const reportFor = (scope: CheckScope) => archiveFile.catalog
    ? checkLedgerWithIndex(ledger, file, { catalog: archiveFile.catalog.projection }, scanBody, v.json ? "full" : scope)
    : issueReadDiagnostics(loaded, file, archiveFile.archive, id, scanBody, readSource, v.json ? "full" : scope);
  const view = viewIssue(ledger, id, archiveFile, index);
  if (!view) {
    const bad = unreadableHolding(ledger, id);
    if (bad) {
      return err(`issuemd show: #${id} is in an unreadable table row (L${bad.line}: ${bad.reason}); fix it, then re-run\n`, 3);
    }
    // Round 40: an expunged id left the tables on purpose; say so instead of
    // "no such issue" (spec §3.2).
    if (isExpunged(ledger, id)) {
      const { path, suffix, notes } = expungedDestination(ledger, id);
      const error = `issuemd show: #${id} was expunged${suffix}`;
      const gone = expungedRefusal(error, 1, path, notes);
      return v.json
        ? { ...gone, stdout: jsonPayload({ ok: false, code: 1, command: "show", id, error, snapshot: loaded.textSnapshot(), expungedTo: path, ...(notes.length ? { notes } : {}) }) }
        : gone;
    }
    // Cited by a W225 table: not tracked, but say where the number is used.
    const cited = unreadableHolding(ledger, id, ledger.cited);
    // Round 39 #248: or by a table in a moved round (an evidence frame).
    const wanted = cited ? undefined : parseId(id);
    const framed = wanted ? archivedCitations(archiveForReservations(file).archive, ledger.statuses.classOf).find(({ ids }) => ids.some((span) => spanCovers(span, wanted))) : undefined;
    const citedNote = cited ? `issuemd show: #${id} is not tracked, but is cited at L${cited.line} (${cited.reason})\n`
      : framed ? `issuemd show: #${id} is not tracked, but is cited by a table in archived ${framed.archived.kind} frame ${framed.archived.key}\n` : "";
    const missing = badIdText("show", id) ??
      (v.json || v["body-only"] ? missingIssue("show", id) : noMatch(`(no such issue: ${id})\n`));
    // A miss on a ledger whose check fails is worth a note too (review 13).
    const missNote = structureNote(reportFor("errors").errors, new Set(ledger.unreadable.map((row) => row.line)));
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
  const report = reportFor({ criteriaFor: new Set([view.id]) });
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
    ? criteriaForRead(ledger, archiveFile, view.id, view.criteria ?? "", found?.row.ids ?? [])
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
      const archive = archiveFile.archive();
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
        stdout: jsonPayload({ ok: false, code: 1, command: "show", id: view.id, label: v.label, error: (head + detail).trimEnd(), ...extra, snapshot: loaded.textSnapshot() }),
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
      if (v.json) return withNote(ok(jsonPayload({ ...withJsonBody(view), paragraph: cell, paragraphLines, snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, "pretty-fragment")));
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
    if (v.json) return archivedResult(withNote(ok(jsonPayload({ ...withJsonBody(view), paragraph: found.text, paragraphLines: found.lines, ...(copies.length > 1 ? { labelOccurrences: copies } : {}), snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, "pretty-fragment"))));
    return archivedResult(withNote(ok(found.lines.join("\n"))));
  }

  if (v.json) {
    // Moved evidence of an open body (§7): where each frame is, never its text.
    const evidence = [
      ...archivedCatalogEvidence(archiveFile, view.id),
      ...(view.table === "open" && view.body && !view.body.inherited && loaded.src.includes("<!-- issuemd:archived kind=evidence ")
        ? archivedEvidence(ledger, archiveFile.archive(), view.body.id) : []),
    ];
    return withNote(ok(jsonPayload({ ...withJsonBody(view), ...(evidence.length ? { archivedEvidence: evidence } : {}), snapshot: loaded.textSnapshot(), ...diagnosticsField(report.errors, report.warnings) }, "pretty-fragment")));
  }

  const lines = [`#${view.id}  ${view.status}  ${view.priority || "-"}  ${view.summary}`];
  lines.push(view.body?.source === "archive-file"
    ? `L${view.line}-${view.end}; body ${view.body.archiveFile} L${view.body.line}-${view.body.end}`
    : `L${view.body?.line ?? view.line}-${view.body?.end ?? view.end}`);
  if (view.body?.inherited) lines.push(`正文属于 #${view.body.id}（同一行；本号没有自己的正文块）`);
  // An open issue's own body already displays its source criteria in full.
  const ownOpenBody = view.table === "open" && view.body?.id === view.id && !view.body.archived && !view.body.inherited;
  if (view.criteria && !ownOpenBody) lines.push(`判据: ${view.criteria}`);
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
  if (v["retired-section"]) return cmdReadRetired(rest, v);
  if (v["orphan-section"]) return readOrphanSection(rest, v);
  if (v.json) return err("issuemd read: --json applies to --orphan-section or --retired-section\n", 2);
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
    return err(`issuemd read: no H2 heading '${title}' in '${file}'\n${candidates}\n`, 2);
  }
  if (matches.length > 1) {
    const listed = matches.map(({ line_start }) => `  L${line_start}  ## ${title}`).join("\n");
    const code = title === "附录" ? "W266 " : "";
    return err(`issuemd read: ${code}'${title}' matches ${matches.length} headings; nothing printed\n${listed}\n`, 2);
  }
  return ok(loaded.sectionText(matches[0]!));
}

function readOrphanSection(rest: string[], v: Values): CliResult {
  const verb = "issuemd read --orphan-section";
  const [file, key, sha256] = rest;
  if (!file || file === "-" || !key || !validFrameKey("section", key) || !sha256 || !/^[a-f0-9]{64}$/u.test(sha256) ||
      rest.length !== 3 || v.archived || v.occurrence != null) {
    return err(`${verb}: pass a ledger path, a section key and the full lowercase SHA-256, without --archived or --occurrence\n`, 2);
  }
  const document = loadFile(file);
  if ("code" in document) return document;
  const inventory = sectionClaimInventory(document.parsed());
  try {
    const archive = withArchivePhysicalFacts(ledgerFilePath(file), (facts) => {
      const physical = facts.exact("section", key, sha256);
      const count = physical?.count ?? 0;
      const name = facts.manifest.name;
      if (!physical || count !== 1) {
        return err(`${verb}: ${count === 0 ? "no complete matching frame" : `${count} physical frames share that identity`} in '${name}'\n`, count === 0 ? 1 : 3);
      }
      const claim = resolveLiveSections(inventory, facts).claims.get(frameIdentityKey(physical.meta));
      if (claim) return err(`${verb}: ${key} is claimed by a live section pointer at L${claim.pointer.line}; use read --archived\n`, 3);
      if (hasRetirementSyntax(document.parsed()) || physical.meta.proofTagPrefix) {
        const state = retirementArchiveState(document.parsed(), facts.manifest.frames, facts);
        const exact = sectionFrameIdentity(physical.meta);
        if (state.controls.has(exact)) return err(`${verb}: ${key} is a retirement layout proof; choose an active slot with --retired-section\n`, 3);
        const owner = state.active.find(({ children }) => children.some((child) => sectionFrameIdentity(child) === exact));
        if (owner) return err(`${verb}: ${key} is claimed by a retired section at L${owner.record.line}; use read FILE --retired-section ${owner.record.identity.key} ${owner.record.identity.sha256}\n`, 3);
      }
      const frame = physical.meta;
      const payload = facts.loadPayload(frame);
      const title = sectionFrameTitle(frame.heading);
      if (v.json) return ok(jsonPayload({ archiveFile: name, kind: frame.kind, key, sha256, frameLine: frame.line,
        ...(title === undefined ? {} : { title }), payloadLines: payload }));
      return { code: 0, stdout: payload.join("\n") + "\n", stderr: `${name}:L${frame.line} section ${key} sha256 ${sha256}${title === undefined ? "" : ` (${title})`}\n` };
    });
    return "value" in archive ? archive.value : err(`${verb}: ${archive.problem ?? "archive file unavailable"}\n`, 3);
  } catch (error) {
    return err(`${verb}: ${archiveReadThrew(error).problem}\n`, 3);
  }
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
    const selector = sectionSelector(title);
    if (located.code === 1 && occurrence === undefined && selector.explicit && selector.level === 3 && hasRetirementSyntax(ledger)) {
      const retired = readRetiredByTitle(file, ledger, selector.title);
      if (retired) return retired;
    }
    const more = located.candidates?.length ? `\nsections: ${located.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    return err(`${verb}: ${located.error}${more}\n`, located.code === 1 ? 2 : located.code);
  }
  const pointers = sectionPointers(ledger, located);
  if (pointers.length === 0) return err(`${verb}: section "${located.title}" (L${located.from}) has no **外移记录** pointer block; read it without --archived\n`, 1);
  try {
    const archive = withArchiveManifest(ledgerFilePath(file), (manifest, loadPayload) => {
      const found = sectionPointerSwaps(pointers, manifest.frames, verb);
      if ("error" in found) return found;
      const parts = found.swaps.map((swap) => ({ swap, payload: loadPayload(swap.frame) }));
      if (parts.some(({ swap, payload }) => isRetirementControl(swap.frame, payload))) return { error: `${verb}: a section pointer names a retirement layout proof; use --retired-section`, code: 3 };
      return { parts };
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
    unordered: { id: string; reason: string }[]; skipped: { id: string; reason: string; ids: string[] }[]; bytes: number; blocked?: string; probeDenied?: string;
  } = { keepLatest: 1, candidates: [], unordered: [], skipped: [], bytes: 0 };
  if (unusableLedger(ledger)) return report;
  const all = planAllOpenEvidence(ledger, file, 1, [], [], () => archiveForReservations(file).archive?.frames ?? []);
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
  if (report.candidates.length > 0 && file !== "-") {
    const blocked = probe();
    if (blocked) {
      report.blocked = blocked.reason;
      if (blocked.probeDenied) report.probeDenied = blocked.probeDenied;
    }
  }
  return report;
}

/**
 * Why an archive write next to `file` would be refused before any planning
 * (the file-level checks the executor's frame branch runs: platform, hard links, a
 * missing archive the ledger points into, a damaged or foreign archive), or
 * undefined. Read-only.
 */
function archiveWriteBlocked(file: string, ledger: ReturnType<typeof parseLedger>, siblings?: SiblingScan): { reason: string; archiveMissing: boolean; probeDenied?: string } | undefined {
  if (!archiveWritesSupported()) return { reason: "archive file writes are not supported on this platform", archiveMissing: false };
  const catalog = closedIssueCatalogSource(ledger);
  if (catalog.section || catalog.witness || catalog.problems.length) {
    return { reason: "this build does not write closed-issue archive catalogs", archiveMissing: false };
  }
  try {
    const refused = probeArchive(file, { pointers: reliedPointers(ledger), siblings });
    return refused && { reason: refused.refusal, archiveMissing: refused.archiveMissing === true, ...(refused.probeDenied ? { probeDenied: refused.probeDenied } : {}) };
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

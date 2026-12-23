import { maskRecordPointers } from "./record-pointer.js";
import type { StatusClass } from "./statuses.js";
import { PARSE_FRAME } from "./vocabulary.js";
import { sectionFrameTitle } from "./archive-file.js";
import { exactKey, frameIssueId, singletonSpan, IdSet, idText, parseId, type IdSpan } from "./issue-id.js";
import { closeNoteProtectedLines } from "./close-note-protection.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { contentHidden, allocatedMax, archiveInventory, evidenceHeadingId, expungedIds, retirementId, round22ReferenceScope, bodyBlocks, highWaterRecords, locateArchivePayload, maxIssueId, parseLedger, splitCellsWithOffsets, type TableKind } from "./ledger.js";
import { legacyProseMasks } from "./markdown-blocks.js";
import { exportReadPaths, inventoryExpungeTo, legacyExportRecords, visitExpungeExport } from "./expunge-to.js";
import { inspectVerifiedExport, proofRoutesByPath } from "./expunge-proof.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReasonFromFacts, lineRepairFacts, type LineRepairFacts } from "./hash-scan.js";
import { blankComments, blankHtmlTags, inlineCodeRanges, isEscapedMarkdownChar, multilineInlineCodeRanges } from "./scan.js";
import { noteProjection } from "./ledger-facts.js";
import { testStage } from "./io.js";
import { resolve } from "node:path";

type Ledger = ReturnType<typeof parseLedger>;
type SourceRange = { start: number; end: number; id?: string; table?: TableKind; where: "body" | "archive" | "evidence" | "close-note" };
export type ProseReference = { id: string; line: number; start: number; end: number; external?: string; local?: true; historical?: true; archived?: { kind: string; key: string } };
export type SearchMatch = {
  /** null only for a section frame in the archive file, which belongs to no issue (round 37 §7). */
  /** Absent only for a section frame in the archive file: it belongs to no issue, so to no table. */
  id: string | null; table?: TableKind | "expunged"; line: number;
  where: "id" | "summary" | "criteria" | "body" | "archive" | "evidence" | "close-note" | "reference" | "archive-file" | "expunge";
  text: string; column: number; columns: number[];
  /** archive-file hits only: the frame kind and the archive file name; `line` is a line of that file. */
  kind?: string; file?: string;
  /** archive-file section-frame hits only: the moved section's title, from the frame heading. */
  section?: string;
};

/** The archive file's frames handed to `find` (round 36 §9); lines are the file's own. */
type ArchiveSearch = { name: string; frames: readonly { kind: string; key: string; line: number; payload: readonly string[]; heading?: string }[] };

function coverage(spans: IdSpan[]): (id: IdSpan) => number {
  const endpoints = new Map<string, { starts: number[]; ends: number[] }>();
  for (const { suffix, start, end } of spans) {
    const group = endpoints.get(suffix) ?? { starts: [], ends: [] };
    group.starts.push(start);
    group.ends.push(end);
    endpoints.set(suffix, group);
  }
  for (const { starts, ends } of endpoints.values()) {
    starts.sort((a, b) => a - b);
    ends.sort((a, b) => a - b);
  }
  const before = (values: number[], point: number, includePoint: boolean) => {
    let low = 0;
    let high = values.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (values[mid]! < point || (includePoint && values[mid] === point)) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return ({ suffix, start }) => {
    const group = endpoints.get(suffix);
    return group ? before(group.starts, start, true) - before(group.ends, start, false) : 0;
  };
}

function sourceRanges(ledger: Ledger, legacy?: NonNullable<ReturnType<typeof round22ReferenceScope>>): SourceRange[] {
  const openIds = new IdSet(ledger.rows.open.flatMap(({ ids }) => ids));
  const ranges: SourceRange[] = (legacy?.bodies ?? bodyBlocks(ledger)).map(({ id, line, end }) => ({
    start: line + 1, end, where: "body", ...(openIds.has(id) ? { id: idText(id), table: "open" } : {}),
  }));
  const inventory = legacy?.inventory ?? archiveInventory(ledger);
  const archiveCounts = new Map<string, number>();
  for (const { id } of inventory.archives) archiveCounts.set(id, (archiveCounts.get(id) ?? 0) + 1);
  const countClosed = coverage(ledger.rows.closed.flatMap(({ ids }) => ids));
  const unreadable = new IdSet(ledger.unreadable.flatMap(({ ids }) => ids ?? []));
  let archiveIndex = 0;
  for (const appendix of inventory.appendices) {
    let next = appendix.line_start + 1;
    for (; inventory.archives[archiveIndex]?.appendix === appendix; archiveIndex++) {
      const { section, id } = inventory.archives[archiveIndex]!;
      if (section.line_start > next) ranges.push({ start: next, end: section.line_start - 1, where: "archive" });
      const located = locateArchivePayload(ledger, section, inventory.masks).range;
      const span = parseId(id);
      if (located && span && archiveCounts.get(id) === 1 && countClosed(span) === 1 &&
          !openIds.has(span) && !unreadable.has(span) &&
          !inventory.hiddenArchives.some(({ line }) => line >= located.start && line <= located.end)) {
        ranges.push({ start: located.start, end: located.end, id, table: "closed", where: "archive" });
      }
      // A broken envelope may straddle an apparent H3. Resume at the next
      // independently identified archive or the next appendix.
      const following = inventory.archives[archiveIndex + 1];
      next = located ? located.framingEnd + 1
        : following?.appendix === appendix ? following.section.line_start : appendix.line_end + 1;
    }
    if (next <= appendix.line_end) ranges.push({ start: next, end: appendix.line_end, where: "archive" });
  }
  return [...ranges, ...toolFrames(ledger, ranges).ranges];
}

/**
 * Frames issuemd itself writes into 附录 besides kept-body archives: close
 * notes (`close --note`) and moved evidence (`body --move-evidence`). They are
 * records, not appendix prose, so `find` searches them under their owner id
 * (dogfood #219). A frame whose owner row cannot be resolved is counted as
 * skipped rather than silently ignored.
 */
function toolFrames(ledger: Ledger, ranges: SourceRange[]): { ranges: SourceRange[]; skipped: number } {
  const owner = (id: string): TableKind | undefined => {
    const span = parseId(id);
    if (!span) return undefined;
    const tables = (["open", "closed"] as const).filter((table) =>
      ledger.rows[table].some((row) => row.ids.some((range) => range.suffix === span.suffix && range.start <= span.start && span.start <= range.end)));
    return tables.length === 1 ? tables[0] : undefined;
  };
  const prose = ranges.filter((range) => range.where === "archive" && !range.id);
  const inProse = (line: number) => prose.some(({ start, end }) => line >= start && line <= end);
  const out: SourceRange[] = [];
  const inventory = inventoryCloseNotes(ledger);
  // A damaged note frame is neither searched nor silently ignored (round 36 review).
  let skipped = inventory.problems.filter(({ line }) => inProse(line)).length;
  for (const note of inventory.notes) {
    if (!inProse(note.start)) continue;
    const table = owner(note.id);
    if (table) out.push({ start: note.start, end: note.end, id: note.id, table, where: "close-note" });
    else skipped++;
  }
  const masks = archiveInventory(ledger).masks;
  for (let line = 1; line <= ledger.lines.length; line++) {
    const id = evidenceHeadingId(ledger.lines[line - 1]!);
    if (!id || !inProse(line) || contentHidden(masks, line - 1)) continue;
    // Heading, blank, an opening tilde fence, payload, the same fence.
    let open = line + 1;
    while (open <= ledger.lines.length && ledger.lines[open - 1]!.trim() === "") open++;
    const fence = /^(~{3,})$/.exec(ledger.lines[open - 1] ?? "")?.[1];
    const close = fence ? ledger.lines.findIndex((text, index) => index >= open && text === fence) + 1 : 0;
    const table = owner(id);
    if (close > 0 && table) out.push({ start: line, end: close, id, table, where: "evidence" });
    else skipped++;
  }
  return { ranges: out, skipped };
}

const SELF_LEDGER = /^(?:本|该|这|此|同一|当前|current|本文|本文件|本文档|本份|这份|该份|当前这份|this)$/iu;
/**
 * Leading characters that can only belong to a reference verb or particle
 * (`见本`, `参考本`, `列入本`, `载于本`, `登记在本`, `根据本`, `按照本`).
 * Stripping by *character* handles compounds that a word list would miss —
 * an unrecognized verb would otherwise flip a self-reference to external and
 * silently stop reserving the id. `日本` is not stripped (日 is not listed).
 */
const REFERENCE_PREFIX_CHARS = new Set(Array.from("请另参见详见关于根据依据依照按照基于参考载列入写记录登见据按如在于附外"));
const LEDGER_MENTION = /([\p{L}\p{N}_./-]+)[ \t]*(?:台账|ledger)/giu;
/** Round 72: a line without this (nor `.md`, nor 的) can name no ledger. */
const MENTION_HINT = /台账|ledger/iu;
/** `见本`、`登记在本`、`the current` all name this ledger; `日本` does not. */
function selfLedgerName(name: string): boolean {
  let rest = name;
  while (rest.length > 0 && REFERENCE_PREFIX_CHARS.has(rest[0]!)) rest = rest.slice(1);
  return SELF_LEDGER.test(rest);
}

type LedgerContext = { kind: "external"; name?: string } | { kind: "local" };

type Mention = { kind: "external" | "local"; index: number; name?: string };

/**
 * Cheap, linear scans. Running `LEDGER_FILE` or a possessive regex over a whole
 * line costs O(n²) when they fail on a long token (`**现象**：xxxx…` is one
 * 20 KiB token), which stalled `check`. Tokens are short, and a possessive name
 * is the ASCII run immediately before a `的`, so both are scanned piecewise.
 */
const LEDGER_FILE_TOKEN = /^(?:[\s`]*?)(?:.*?(?:dogfood|ledger|issue-\d{8}).*?\.md)$/iu;
const ASCII_NAME_END = /([A-Za-z][A-Za-z0-9_.-]*)[ \t]*$/;

function fileMentionTokens(text: string): { index: number; name: string }[] {
  if (!text.includes(".md")) return [];
  const mentions: { index: number; name: string }[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    const token = match[0]!;
    if (!/(?:dogfood|ledger|issue-\d{8})/iu.test(token)) continue;
    const trimmed = token.replace(/^[`]+|[`]+$/g, "");
    if (LEDGER_FILE_TOKEN.test(trimmed)) mentions.push({ index: match.index! + token.length, name: trimmed });
  }
  return mentions;
}

/**
 * Common ASCII words that are not a ledger name: `这个 bug 的 #21` and
 * `W271 的 #21` are prose/tooling, not an external source (review #6 nits).
 */
const COMMON_ASCII = new Set(["bug", "bugs", "issue", "issues", "case", "test", "tests", "commit", "line", "row", "step", "the", "this", "that", "it", "w201", "w202", "w250", "w261", "w264", "w268", "w269", "w270", "w271", "w272"]);

function possessiveMentions(text: string): { index: number; name: string }[] {
  const mentions: { index: number; name: string }[] = [];
  for (let at = text.indexOf("的"); at >= 0; at = text.indexOf("的", at + 1)) {
    // The name is the ASCII run directly before the particle; a Chinese
    // possessor (`本台账的`, `上一轮的`) never matches and stays a bare ref.
    const window = text.slice(Math.max(0, at - 40), at);
    const named = ASCII_NAME_END.exec(window);
    const name = named?.[1];
    // A name is a whole word: the `e` of `#646e 的` is the tail of an id
    // (dogfood #320 review), not a ledger called `e`; a word longer than the
    // lookback is no ledger name either.
    if (named) {
      const from = Math.max(0, at - 40);
      const before = text[from + named.index - 1] ?? "";
      if (/[0-9_#]/.test(before) || (named.index === 0 && /[A-Za-z.-]/.test(before))) continue;
    }
    if (!name || /^(?:ledger|issue|file)$/iu.test(name) || COMMON_ASCII.has(name.toLowerCase())) continue;
    mentions.push({ index: at + 1, name });
  }
  return mentions;
}

/** The nearest ledger-ish mention in `before`, at or before its end. */
function nearestMention(before: string): Mention | undefined {
  let last: Mention | undefined;
  const consider = (kind: Mention["kind"], index: number, name?: string) => {
    if (!last || index > last.index) last = { kind, index, name };
  };
  if (/台账|ledger/iu.test(before)) {
    for (const match of before.matchAll(LEDGER_MENTION)) {
      consider(selfLedgerName(match[1]!) ? "local" : "external", match.index! + match[0].length, match[1]);
    }
  }
  for (const { index, name } of fileMentionTokens(before)) consider("external", index, name);
  for (const { index, name } of possessiveMentions(before)) {
    consider(selfLedgerName(name) ? "local" : "external", index, name);
  }
  return last;
}

/**
 * Whether the mention is still in force at `column`. A sentence period ends a
 * *local* declaration (`本台账已关闭。见 #999` is a historical/foreign id), but
 * an external declaration survives its sentence: real evidence names the other
 * ledger once and lists the readings next (`Orca 台账的体积分解如下。` then
 * `- #446 21,970`), where `#446` is not a local dangling id (dogfood #153).
 * The semicolon-and-verb reset and the English sentence break apply to both.
 */
function mentionInScope(kind: "external" | "local", before: string, from: number): boolean {
  const rest = before.slice(from);
  if (/[；;][ \t]*(?:另|其他|另外|参见|见|also|see|cf\.)/iu.test(rest)) return false;
  if (kind === "local" && /[。]/u.test(rest)) return false;
  if (/[.!?](?=\s)/u.test(rest)) return false;
  return true;
}

function contextOf(mention: Mention): LedgerContext {
  return mention.kind === "local" ? { kind: "local" } : { kind: "external", name: mention.name ?? "another ledger" };
}

/** A resolved prefix can also cover the next reference after only an ID and spaces. */
function referenceContext(prose: string, inherited: LedgerContext | undefined) {
  let previous: { column: number; context: ReturnType<typeof contextOf> | undefined } | undefined;
  return (column: number): LedgerContext | undefined => {
    if (previous && /^[ \t]$/.test(prose[column - 1] ?? "") &&
        /^#[1-9]\d*[a-z]?[ \t]+$/.test(prose.slice(previous.column, column))) {
      previous.column = column;
      return previous.context;
    }
    testStage("reference-prefix-scan");
    const before = prose.slice(0, column);
    const last = nearestMention(before);
    const context = last && mentionInScope(last.kind, before, last.index) ? contextOf(last) : inherited;
    // A space before the cut guarantees the preceding file token is complete.
    // An ID and spaces cannot introduce a mention or a scope break. The bare
    // `ledger:` answer applies only at the original cut, so cache `context`
    // before applying that rule.
    previous = /^[ \t]$/.test(prose[column - 1] ?? "") ? { column, context } : undefined;
    if (!last && /(?:^|[ \t])ledger[ \t]*[:：]?[ \t]*$/iu.test(before) &&
        !/(?:this|the current)[ \t]+ledger[ \t]*[:：]?[ \t]*$/iu.test(before)) {
      return { kind: "external", name: "another ledger" };
    }
    return context;
  };
}

/**
 * The default-range prose scan of one ledger, kept per `lines` array: the
 * references, the literal HTML lines, and the lines an HTML tag is still
 * open on (round 38 §4.4: `check` reads them twice, and the compaction fast
 * path needs where the scanners carry state).
 */
type ProseScan = { references: ProseReference[]; historical?: ProseReference[]; literalHtml: boolean[]; tagOpen: Set<number> };
const proseScans = new WeakMap<readonly string[], ProseScan>();

export function proseScan(ledger: Ledger): ProseScan {
  let scan = proseScans.get(ledger.lines);
  if (!scan) {
    noteProjection("proseScan");
    scan = scanProse(ledger, sourceRanges(ledger));
    const legacy = round22ReferenceScope(ledger);
    if (legacy) {
      const old = scanProse(ledger, sourceRanges(ledger, legacy), legacy.inventory.masks, true).references;
      appendReferenceEvidence(scan.references, old);
    }
    proseScans.set(ledger.lines, scan);
  }
  return scan;
}

export function proseReferences(ledger: Ledger, ranges?: SourceRange[]): ProseReference[] {
  return ranges ? scanProse(ledger, ranges).references : proseScan(ledger).references.slice();
}

/** Legacy evidence protects IDs, but never discovers external claims or editing authority. */
function appendReferenceEvidence(references: ProseReference[], old: readonly ProseReference[]): void {
  const key = ({ line, start }: ProseReference) => `${line}:${start}`;
  const positions = new Map(references.map((reference, at) => [key(reference), at]));
  for (const ref of old) {
    if (ref.external) continue;
    const at = positions.get(key(ref));
    if (at === undefined) { positions.set(key(ref), references.length); references.push(ref); }
    else if (references[at]!.external || (ref.local && !references[at]!.local)) references[at] = ref;
  }
  references.sort((a, b) => a.line - b.line || a.start - b.start);
}

function blankCode(text: string, ranges: readonly (readonly [number, number])[]): string {
  let out = "", at = 0;
  for (const [start, end] of ranges) {
    if (end <= at) continue;
    out += text.slice(at, Math.max(at, start)) + " ".repeat(end - Math.max(at, start));
    at = end;
  }
  return at ? out + text.slice(at) : text;
}

type ProseCodeInput = { protectedLines: string[]; inline: ReturnType<typeof multilineInlineCodeRanges> | undefined };

function scanProse(ledger: Ledger, ranges: SourceRange[], inventoryMasks = archiveInventory(ledger).masks, prior?: true | ProseCodeInput): ProseScan {
  const { lines } = ledger;
  const candidates: ProseReference[] = [];
  const noteLines = closeNoteProtectedLines(ledger);
  // A declaration only counts in visible prose: a heading, table row, fenced
  // code, HTML comment or archive text does not name the source of a later
  // sentence (and inheriting from one silently un-reserves ids, review B1).
  const masks = legacyProseMasks(lines, inventoryMasks);
  const literalHtml = masks.rawHtml.map((raw, index) => raw && !masks.inlineTagLines.has(index));
  // A damaged close-note header does not get to release a previously
  // reserved reference on its tail. Verified frame lines are excluded below.
  const dubiousNoteTail = (index: number) => masks.ownCommentStarts.has(index) &&
    /^ {0,3}<!-- issuemd:close-note:/.test(lines[index]!);
  const protectedLine = (index: number) => masks.fenced[index] || masks.comments[index] || (literalHtml[index] && !dubiousNoteTail(index));
  const codeInput = typeof prior === "object" ? prior : (() => {
    const protectedLines = lines.map((text, index) => protectedLine(index) ? "" : text);
    const inline = protectedLines.some((text) => text.includes("`")) ? multilineInlineCodeRanges(protectedLines, masks.fenced) : undefined;
    return { protectedLines, inline };
  })();
  const { protectedLines, inline } = codeInput;
  const corrected = new Map<number, string>();
  // Restrict the new view to lines owned by a cross-line span. Pair their
  // remaining ticks only after consuming that span, then use one projection
  // for both source declarations and actual reference tokens.
  const proseText = protectedLines.map((text, index) => {
    const cross = inline?.get(index);
    if (cross && prior === undefined) {
      const withoutComments = blankComments(blankCode(text, cross), true);
      const prose = blankCode(withoutComments, inlineCodeRanges(blankHtmlTags(withoutComments)));
      corrected.set(index, prose);
      return blankHtmlTags(prose);
    }
    return blankHtmlTags(blankComments(text, true)).replace(/`[^`]*`/g, (code) => " ".repeat(code.length));
  });
  // Any heading line is a heading, in a ledger section or an issue body; only
  // ordinary prose can declare a source (review B1).
  const proseLine = (line: number) => proseText[line - 1]!.trim() !== "" && !/^ {0,3}#{1,6}(?:[ \t]|$)/.test(lines[line - 1]!) &&
    !/^[ \t]*\|/.test(lines[line - 1]!);
  for (const { start, end } of ranges) {
    // A source declaration extends to the end of its paragraph: real evidence
    // names the ledger in one sentence and lists the readings in the next
    // (dogfood #153). An empty line ends the declaration.
    let inherited: LedgerContext | undefined;
    for (let line = start; line <= end; line++) {
      const text = lines[line - 1]!;
      const prose = proseText[line - 1]!;
      if (noteLines.has(line)) { inherited = undefined; continue; }
      if (text.trim() === "") {
        inherited = undefined;
        continue;
      }
      if (!proseLine(line)) continue;
      // Round 72: every mention source needs 台账/ledger, `.md` or 的 in the
      // text it scans, and a prefix holds none the line lacks; so on such a
      // line every hit takes the inherited context and the line declares none.
      if (!MENTION_HINT.test(prose) && !prose.includes(".md") && !prose.includes("的")) {
        if (!text.includes("#")) continue;
        for (const match of text.matchAll(/#[1-9]\d*[a-z]?/g)) {
          const column = match.index!;
          const end = column + match[0].length;
          if (!parseId(match[0].slice(1)) || /[a-zA-Z0-9_#]/.test(text[end] ?? "") ||
              /[a-zA-Z0-9_#]/.test(text[column - 1] ?? "") || isEscapedMarkdownChar(text, column)) continue;
          candidates.push({
            id: match[0].slice(1), line, start: column, end,
            ...(inherited?.kind === "external" ? { external: inherited.name ?? "another ledger" } : inherited?.kind === "local" ? { local: true } : {}),
          });
        }
        continue;
      }
      if (!text.includes("#")) {
        const mention = nearestMention(prose);
        if (mention && mentionInScope(mention.kind, prose, mention.index)) inherited = contextOf(mention);
        continue;
      }
      const contextAt = referenceContext(prose, inherited);
      for (const match of text.matchAll(/#[1-9]\d*[a-z]?/g)) {
        const column = match.index!;
        const end = column + match[0].length;
        if (!parseId(match[0].slice(1)) || /[a-zA-Z0-9_#]/.test(text[end] ?? "") ||
            /[a-zA-Z0-9_#]/.test(text[column - 1] ?? "") || isEscapedMarkdownChar(text, column)) continue;
        const context = contextAt(column);
        candidates.push({
          id: match[0].slice(1), line, start: column, end,
          ...(context?.kind === "external" ? { external: context.name ?? "another ledger" } : context?.kind === "local" ? { local: true } : {}),
        });
      }
      const mention = nearestMention(prose);
      if (mention && mentionInScope(mention.kind, prose, mention.index)) inherited = contextOf(mention);
    }
  }
  const tagOpen = new Set<number>();
  const retainPriorEvidence = (references: ProseReference[]) => {
    if (!corrected.size) return undefined;
    // A source declaration cannot escape its paragraph (or source range).
    // Revisit only paragraphs whose view changed, not every reference again.
    const affected: SourceRange[] = [];
    for (const range of ranges) {
      let start = range.start, changed = false, hasId = false;
      for (let line = start; line <= range.end + 1; line++) {
        if (line > range.end || !lines[line - 1]!.trim() || noteLines.has(line)) {
          if (changed && hasId) affected.push({ ...range, start, end: line - 1 });
          start = line + 1; changed = false; hasId = false;
        } else {
          changed ||= corrected.has(line - 1);
          hasId ||= lines[line - 1]!.includes("#");
        }
      }
    }
    if (!affected.length) return undefined;
    const old = scanProse(ledger, affected, inventoryMasks, codeInput);
    for (const line of old.tagOpen) tagOpen.add(line);
    const visible = new Map(references.map((ref) => [`${ref.line}:${ref.start}`, ref]));
    return old.references.flatMap((ref) => {
      const now = visible.get(`${ref.line}:${ref.start}`);
      return !ref.external && (!now || now.external || (ref.local && !now.local))
        ? [{ ...ref, historical: true as const }] : [];
    });
  };
  if (!candidates.length) return { references: candidates, historical: retainPriorEvidence(candidates), literalHtml, tagOpen };
  const searchable = protectedLines.map((text, index) => {
    const shared = corrected.get(index);
    if (shared !== undefined) return shared;
    // Frozen compatibility: merge the prior two projections in source order.
    const ranges = inlineCodeRanges(text);
    const multiline = inline?.get(index);
    if (multiline) ranges.push(...multiline);
    return blankComments(blankCode(text, ranges.sort((a, b) => a[0] - b[0])), true);
  });
  const context = hashRepairRanges(searchable, masks.fenced, tagOpen);
  // Sort before filtering so repeated references share only the current line's facts.
  let scannedLine = -1;
  let facts: LineRepairFacts | undefined;
  candidates.sort((a, b) => a.line - b.line || a.start - b.start);
  const references = candidates.filter(({ id, line, start, end }) => {
    const index = line - 1;
    const source = searchable[index]!;
    // `searchable` already blanks this line's inline code, so a hash inside a
    // code span fails the "#" test (round 68 removed the second scan).
    if (source[start] !== "#") return false;
    const span = { hash: id, start, end };
    if (hashRepairContextSkipReason(source, index, span, context)) return false;
    if (scannedLine !== index) {
      scannedLine = index;
      facts = lineRepairFacts(source);
    }
    return !hashRepairSkipReasonFromFacts(facts!, span, !corrected.has(index));
  });
  return { references, historical: retainPriorEvidence(references), literalHtml, tagOpen };
}

/** The highest number this ledger can plausibly own: a bare `#N` above it is historical/foreign. */
/** The numbers behind referenceCeiling, for `check --json.references` (dogfood #154/#166). */
export function referenceBounds(ledger: Ledger): { ceiling: number; tableMax: number; highWater: number | null } {
  const records = highWaterRecords(ledger).filter((record) => record.value != null);
  const highWater = records.length ? records.reduce((top, record) => Math.max(top, record.value!), 0) : null;
  return { ceiling: referenceCeiling(ledger), tableMax: maxIssueId(ledger.rows, ledger.unreadable), highWater };
}

export function referenceCeiling(ledger: Ledger): number {
  // Expunged ids count: a bare `#N` naming one is this ledger's own (round 40).
  return allocatedMax(ledger) + 1;
}

/**
 * Prose references that reserve an id: explicit self-ledger mentions always
 * do; a bare `#N` only while it is plausibly local (≤ high-water + 1).
 * Explicit external mentions never do.
 */
export function reservedProseReferences(
  ledger: Ledger,
  archive?: ArchivedFrames,
  ceiling = referenceCeiling(ledger),
): ProseReference[] {
  const reserves = (reference: ProseReference) => reservesProseAt(reference, ceiling);
  return allocationProseReferences(ledger, archive).filter(reserves);
}

/** The ordered evidence, before a consumer chooses its cutoff or an exact candidate. */
export function allocationProseReferences(ledger: Ledger, archive?: ArchivedFrames): ProseReference[] {
  return [...ledgerAllocationReferences(ledger), ...archivedReferences(archive, ledger.statuses.classOf)];
}

/** Visible references and protection-only evidence for callers that allocate or move IDs. */
export function ledgerAllocationReferences(ledger: Ledger): ProseReference[] {
  return allocationEvidence(proseScan(ledger));
}

function allocationEvidence({ references, historical }: ProseScan): ProseReference[] {
  return historical?.length ? [...references, ...historical].sort((a, b) => a.line - b.line || a.start - b.start) : references.slice();
}

export function reservesProseAt(reference: ProseReference, ceiling: number): boolean {
  if (reference.external) return false;
  if (reference.local) return true;
  const parsed = parseId(reference.id);
  return parsed != null && parsed.start <= ceiling;
}

/** Archive frames whose prose still reserves ids once it has left the ledger (round 37 §15.2). */
export type ArchivedFrames = { frames: readonly { kind: string; key: string; payload: readonly string[] }[] };

/**
 * One parse per payload array (round 39 #248): the prose scan and the table
 * scan of a frame read the same pseudo-ledger, and the before/after sides of
 * a freed-ids comparison share their frames. An evidence payload is read as
 * if it still sat under `## 正文`, where it came from, so its free tables
 * reserve ids by the same strayRows rule (spec round 39 §12 item 3);
 * parseLedger reads tables only once the core sections exist.
 */
/** A parsing device (PARSE_FRAME): the payload read as if it sat under its ledger's body. */
const EVIDENCE_PREFIX = ["# evidence", ...PARSE_FRAME.skeleton(["index", "closed", "body"])];
type StatusLookup = ReadonlyMap<string, StatusClass>;
const framePseudos = new WeakMap<readonly string[], { statuses?: StatusLookup; ledger: Ledger; first: number }>();
function framePseudo(kind: string, payload: readonly string[], vocabulary: StatusLookup): { ledger: Ledger; first: number } {
  // Evidence still belongs to its owning ledger. A declaration pasted into a
  // payload is content and cannot change which status words reserve ids.
  const statuses = kind !== "evidence" ? undefined
    : vocabulary;
  let pseudo = framePseudos.get(payload);
  if (!pseudo || pseudo.statuses !== statuses) {
    noteProjection("framePseudo");
    pseudo = statuses
      ? { statuses, ledger: parseLedger([...EVIDENCE_PREFIX, ...payload].join("\n"), statuses, PARSE_FRAME.lang), first: EVIDENCE_PREFIX.length + 1 }
      : { ledger: parseLedger(payload.join("\n")), first: 1 };
    framePseudos.set(payload, pseudo);
  }
  return pseudo;
}

type ArchiveIdentity = { kind: string; key: string; sha256?: string };
type ArchivedCitation = { ids: IdSpan[]; archived: ArchiveIdentity };

function hasArchivedProse(kind: string): boolean {
  return kind === "evidence" || kind === "section" || kind === "criteria";
}

function collectArchivedProse(found: ProseReference[], frame: ArchiveIdentity, payload: readonly string[], statuses: StatusLookup) {
  const { kind, key } = frame;
  const { ledger, first } = framePseudo(kind, payload, statuses);
  for (const reference of allocationEvidence(scanProse(ledger, [{ start: first, end: first + payload.length - 1, where: "archive" }]))) {
    found.push({ ...reference, line: 0, archived: { kind, key } });
  }
}

function collectArchivedCitations(found: ArchivedCitation[], { kind, key }: ArchiveIdentity, payload: readonly string[], statuses: StatusLookup) {
  for (const row of framePseudo(kind, payload, statuses).ledger.cited) {
    if (row.ids?.length) found.push({ ids: row.ids, archived: { kind, key } });
  }
}

function archivedReferences(archive: ArchivedFrames | undefined, statuses: StatusLookup): ProseReference[] {
  const found: ProseReference[] = [];
  for (const frame of archive?.frames ?? []) {
    if (hasArchivedProse(frame.kind)) collectArchivedProse(found, frame, frame.payload, statuses);
  }
  return found;
}

/**
 * Ids cited by free tables in evidence frames (round 39 #248): a moved round
 * keeps the reservations its numbered tables held in the body, as `cited`
 * rows do (no ceiling). Closed-body frames still reserve nothing.
 */
export function archivedCitations(archive: ArchivedFrames | undefined, statuses: ReadonlyMap<string, StatusClass>): { ids: IdSpan[]; archived: { kind: string; key: string } }[] {
  return archivedCitationsOf(archive?.frames ?? [], (frame) => frame.payload, statuses);
}

/**
 * The same citations from a payload-free source: each evidence frame's lines
 * are loaded once, parsed as the same pseudo-ledger, and dropped. The result
 * is identical to `archivedCitations` over the materialized frames.
 */
export function archivedCitationsOf<F extends { kind: string; key: string }>(
  frames: Iterable<F>,
  load: (frame: F) => readonly string[] | undefined,
  statuses: ReadonlyMap<string, StatusClass>,
): { ids: IdSpan[]; archived: { kind: string; key: string } }[] {
  const found: { ids: IdSpan[]; archived: { kind: string; key: string } }[] = [];
  for (const frame of frames) {
    if (frame.kind !== "evidence") continue;
    const payload = load(frame);
    // Every cited row belongs to a pipe block, and EVIDENCE_PREFIX has no pipes.
    if (!payload?.some((line) => line.includes("|"))) continue;
    collectArchivedCitations(found, frame, payload, statuses);
  }
  return found;
}

export type ArchiveReservationFacts = {
  cited: ArchivedCitation[];
  notes: ArchiveIdentity[];
  prose: ProseReference[];
};

/** Ordered facts for a reservation proof, without holding any frame payload. */
export function archiveReservationFactsOf<F extends ArchiveIdentity>(
  frames: Iterable<F>, load: (frame: F) => readonly string[], statuses: ReadonlyMap<string, StatusClass>,
): ArchiveReservationFacts {
  const facts: ArchiveReservationFacts = { cited: [], notes: [], prose: [] };
  for (const frame of frames) {
    const { kind, key } = frame;
    if (kind === "close-note") facts.notes.push({ kind, key });
    if (!hasArchivedProse(kind)) continue;
    const payload = load(frame);
    if (kind === "evidence") collectArchivedCitations(facts.cited, frame, payload, statuses);
    collectArchivedProse(facts.prose, frame, payload, statuses);
  }
  return facts;
}

/** Every span a row, unreadable row, cited table or `alsoKnown` (a moved round's table) holds. */
function heldSpans(ledger: Ledger, alsoKnown: readonly IdSpan[]): IdSpan[] {
  return [
    ...alsoKnown,
    ...ledger.rows.open.flatMap(({ ids }) => ids), ...ledger.rows.closed.flatMap(({ ids }) => ids),
    ...ledger.unreadable.flatMap(({ ids }) => ids ?? []), ...ledger.cited.flatMap(({ ids }) => ids ?? []),
  ];
}

/**
 * Bare numbers whose family holds a suffixed id (`22a`) in a row, an
 * unreadable or cited row, a moved round's table or the expunged marker.
 * Such a family uses suffixes as rows: `22a` never registered 22 (round 41
 * E4), and an unfiled `#22c` is a sibling, not a part of #22 (dogfood #320).
 */
export function suffixedFamilies(ledger: Ledger, alsoKnown: readonly IdSpan[] = []): Set<number> {
  const families = new Set(expungedIds(ledger).suffixedBases);
  for (const span of heldSpans(ledger, alsoKnown)) if (span.suffix !== "") families.add(span.start);
  return families;
}

/**
 * Prose references no row holds (W271, and `sync --expunged`'s registered
 * set). `alsoKnown`: ids held elsewhere, e.g. by tables in evidence frames
 * (round 39 #248). A suffixed `#Ns` with no row of its own names a part of
 * #N when N is held (a row or a bare expunged id) and N's family has no
 * suffixed ids, so it is not untracked either (dogfood #320). An expunged
 * id is never untracked.
 */
export function missingProseReferences(ledger: Ledger, alsoKnown: readonly IdSpan[] = []): ProseReference[] {
  const held = heldSpans(ledger, alsoKnown);
  const known = new IdSet(held);
  let families: Set<number> | undefined;
  const retired = expungedIds(ledger).ids;
  const isPart = (span: IdSpan) => span.suffix !== "" &&
    (known.has({ start: span.start, end: span.start, suffix: "" }) || retired.has(span.start)) &&
    !(families ??= suffixedFamilies(ledger, alsoKnown)).has(span.start);
  const seen = new Set<string>();
  return reservedProseReferences(ledger).filter(({ id, historical }) => {
    if (historical) return false;
    const span = parseId(id)!;
    // An expunged id is accounted for; its wording is never W271's business.
    const exact = retired.has(span.suffix === "" ? span.start : id);
    if (seen.has(id) || exact || known.has(span) || isPart(span)) return false;
    seen.add(id);
    return true;
  });
}

/** Non-overlapping matches mapped to 1-based Unicode code-point columns. */
export function findColumns(text: string, pattern: string, source: string, offsets?: number[], all = true): number[] {
  if (pattern === "") return [];
  const columns: number[] = [];
  let search = 0;
  let sourceAt = 0;
  let column = 1;
  for (;;) {
    const match = text.indexOf(pattern, search);
    if (match < 0) break;
    const target = offsets?.[match] ?? match;
    while (sourceAt < target) {
      const code = source.codePointAt(sourceAt)!;
      sourceAt += code > 0xffff ? 2 : 1;
      column++;
    }
    columns.push(column);
    if (!all) break;
    search = match + pattern.length;
  }
  return columns;
}

export function findLedgerText(ledger: Ledger, pattern: string, allPositions = true, archive?: ArchiveSearch): SearchMatch[] {
  const ranges = sourceRanges(ledger);
  const references = new Map<number, ProseReference[]>();
  // proseScan scans exactly sourceRanges(ledger) and is kept per ledger, so
  // a `check` that already ran in this command is reused (round 72).
  for (const reference of proseReferences(ledger)) {
    const onLine = references.get(reference.line) ?? [];
    onLine.push(reference);
    references.set(reference.line, onLine);
  }
  const hits: SearchMatch[] = [];
  // A pattern that is an issue id (`91`, `#91`, `393b`) also finds the row
  // that holds it, ranges included: searching for an issue by its own number
  // found only the prose that cites it (dogfood #127).
  const asId = /^#?([1-9]\d*)([a-z]?)$/.exec(pattern);
  if (asId) {
    const wanted = Number.parseInt(asId[1]!, 10);
    for (const table of ["open", "closed"] as const) {
      for (const row of ledger.rows[table]) {
        const span = row.ids.find((candidate) => candidate.suffix === asId[2] && candidate.start <= wanted && wanted <= candidate.end);
        if (!span) continue;
        const source = ledger.lines[row.line - 1]!;
        const cell = splitCellsWithOffsets(source)[0];
        const column = cell?.offsets?.[0] != null ? Array.from(source.slice(0, cell.offsets[0])).length + 1 : 1;
        hits.push({ id: `${wanted}${asId[2]}`, table, line: row.line, where: "id", text: source.trim(), column, columns: [column] });
      }
    }
  }
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      const fields: ["summary" | "criteria", string, number][] = [["summary", row.summary, 3]];
      if (table === "closed") fields.push(["criteria", row.criteria, 4]);
      if (!fields.some(([, text]) => text.includes(pattern))) continue;
      const source = ledger.lines[row.line - 1]!;
      const cells = splitCellsWithOffsets(source);
      const id = row.ids.map((span) => span.start === span.end ? idText(span) : `${span.start}–${span.end}`).join(", ");
      for (const [where, text, index] of fields) {
        if (!text.includes(pattern)) continue;
        const columns = findColumns(text, pattern, source, cells[index]?.offsets, allPositions);
        if (columns.length) hits.push({ id, table, line: row.line, where, text, column: columns[0]!, columns });
      }
    }
  }
  for (const { start, end, id, table, where } of ranges) {
    if (!id || !table) continue;
    for (let line = start; line <= end; line++) {
      const text = ledger.lines[line - 1]!;
      const start = text.indexOf(pattern);
      if (start < 0) continue;
      const reference = references.get(line)?.some((token) => text.slice(token.start, token.end).includes(pattern));
      const columns = findColumns(text, pattern, text, undefined, allPositions);
      if (columns.length) hits.push({ id, table, line, where: reference ? "reference" : where, text, column: columns[0]!, columns });
    }
  }
  hits.sort((a, b) => a.line - b.line);
  if (archive?.frames.length) appendArchiveHits(hits, ledger, pattern, allPositions, archive, (frame) => frame.payload);
  return hits;
}

type SearchFrame = { kind: string; key: string; line: number; heading?: string };


/** The owner side of a not-yet-numbered archive hit. */
type ArchiveHitOwner = Pick<SearchMatch, "id" | "section" | "table">;

/** The section frame's owner, once its heading is known. */
export function sectionHitOwner(heading: string | undefined, key: string): ArchiveHitOwner {
  return { id: null, section: sectionFrameTitle(heading) ?? key };
}

/** Owners for one `find` call; the expunged set and open ids are built once. */
export function ownerResolver(ledger: Ledger): (frame: { kind: string; key: string }) => ArchiveHitOwner {
  let open: IdSet | undefined;
  let closed: IdSet | undefined;
  return ({ kind, key }) => {
    const owner = frameIssueId(kind, key);
    if (!owner) return { id: key, table: "closed" };
    const id = exactKey(owner);
    const span = singletonSpan(owner);
    open ??= new IdSet(ledger.rows.open.flatMap((row) => row.ids));
    if (open.has(span)) return { id, table: "open" };
    if (expungedIds(ledger).ids.has(retirementId(owner))) {
      closed ??= new IdSet(ledger.rows.closed.flatMap((row) => row.ids));
      if (!closed.has(span)) return { id, table: "expunged" };
    }
    return { id, table: "closed" };
  };
}

/**
 * Where `pattern` occurs in one archived line. A closed record (#385) holds
 * only pointers to frames searched in their own right, and so does the record
 * pointer in a moved row: neither is text.
 */
export function archiveLineColumns(kind: string, text: string, pattern: string, allPositions: boolean): number[] {
  if (kind === "record") return [];
  const searched = kind === "row" ? maskRecordPointers(text) : text;
  return searched.includes(pattern) ? findColumns(searched, pattern, searched, undefined, allPositions) : [];
}

function appendArchiveHits<F extends SearchFrame>(
  hits: SearchMatch[], ledger: Ledger, pattern: string, allPositions: boolean,
  archive: { name: string; frames: Iterable<F> }, load: (frame: F) => readonly string[] | undefined,
): void {
  // Archive lines belong to another file: preserve frame order after ledger hits.
  const resolveOwner = ownerResolver(ledger);
  for (const frame of archive.frames) {
    if (frame.kind === "record") continue;
    const payload = load(frame);
    if (!payload) continue;
    let owner: Pick<SearchMatch, "id" | "section" | "table"> | undefined;
    payload.forEach((text, index) => {
      const columns = archiveLineColumns(frame.kind, text, pattern, allPositions);
      if (!columns.length) return;
      owner ??= frame.kind === "section" ? sectionHitOwner(frame.heading, frame.key) : resolveOwner(frame);
      // Heading, marker and opening fence precede the payload.
      hits.push({ ...owner, line: frame.line + 3 + index, where: "archive-file", kind: frame.kind, file: archive.name, text, column: columns[0]!, columns });
    });
  }
}

export type FindScope = {
  summaries: number; criteria: number; bodies: number; archives: number; archivesSkipped: number;
  /** Close-note and moved-evidence frames searched, and those whose owner could not be resolved (dogfood #219). */
  frames: number; framesSkipped: number;
  /** Frames searched in the companion; skipped means the whole requested file was inaccessible. */
  archiveFrames: number; archiveFileSkipped: boolean;
  /** The companion search did not cover some expected content, without skipping the whole file. */
  archiveFilePartial?: true;
  /** Per-target outcome when --include-expunged was requested. */
  expungeTargets?: { path: string; status: "searched" | "missing" | "skipped" | "not-searched"; reason?: string; matches?: number }[];
  /** Count of recorded exports outside the search scope, when nonzero. */
  expungedTargetsNotSearched?: number;
  complete: boolean;
};

type ExpungeTargetHits = { targets: NonNullable<FindScope["expungeTargets"]>; matches: SearchMatch[]; frames: ReadonlyMap<SearchMatch, string> };

const V2_SEARCH_BYTES = 8 * 1024 * 1024;
const V2_SEARCH_POSITIONS = 250_000;

/** Charge retained text and positions before a verified export's hits can be emitted. */
function exportSearchBudget(pattern: string, allPositions: boolean, bytes: number, positions: number) {
  const match = (text: string): boolean | "budget" => {
    const first = text.indexOf(pattern);
    if (first < 0) return false;
    bytes -= Buffer.byteLength(text) + 128;
    if (bytes < 0) return "budget";
    for (let at = first; at !== -1;) {
      if (--positions < 0) return "budget";
      at = allPositions && pattern.length ? text.indexOf(pattern, at + pattern.length) : -1;
    }
    return true;
  };
  return { match, remaining: () => ({ bytes, positions }) };
}

/** Scan each distinct recorded path once, withholding hits until the read is verified. */
export function findExpungeExports(ledger: Ledger, location: { dir: string; name: string } | undefined, pattern: string, allPositions: boolean): ExpungeTargetHits {
  const paths = new Map<string, { path: string; ids: Set<string>; aliases: Set<string> }>();
  const unretired = new Set<string>();
  const retired = expungedIds(ledger).ids;
  const inventory = inventoryExpungeTo(ledger);
  const { proofRoutes } = inventory;
  const targets: ExpungeTargetHits["targets"] = [];
  const readPath = proofRoutes.size && location ? exportReadPaths(location.dir) : (path: string) => path;
  const v2 = proofRoutesByPath(proofRoutes.values(), readPath);
  for (const { path, ids } of legacyExportRecords(inventory)) {
    const key = readPath(path);
    const known = paths.get(key) ?? { path, ids: new Set<string>(), aliases: new Set<string>() };
    if (v2.has(key) && location) known.aliases.add(resolve(location.dir, path));
    for (const id of ids) {
      if (typeof id === "string" && !retired.has(id)) unretired.add(key);
      else known.ids.add(String(id));
    }
    paths.set(key, known);
  }
  for (const [key, routes] of v2) {
    const known = paths.get(key) ?? { path: routes[0]!.path, ids: new Set<string>(), aliases: new Set<string>() };
    if (location) for (const route of routes) known.aliases.add(resolve(location.dir, route.path));
    paths.set(key, { ...known, path: routes[0]!.path });
  }
  const matches: SearchMatch[] = [];
  const frames = new Map<SearchMatch, string>();
  let remaining = { bytes: V2_SEARCH_BYTES, positions: V2_SEARCH_POSITIONS };
  const add = (path: string, text: string, line: number, id: string): SearchMatch => {
    const columns = findColumns(text, pattern, text, undefined, allPositions);
    const hit: SearchMatch = { id, table: "expunged", line, where: "expunge", file: path, text, column: columns[0]!, columns };
    matches.push(hit);
    return hit;
  };
  for (const [key, { path, ids, aliases }] of paths) {
    if (!location) {
      targets.push({ path, status: "not-searched", reason: "stdin has no ledger directory" });
      continue;
    }
    if (unretired.has(key)) {
      targets.push({ path, status: "skipped", reason: "a recorded suffix id is not retired" });
      continue;
    }
    const routes = v2.get(key);
    if (routes) {
      const budget = exportSearchBudget(pattern, allPositions, remaining.bytes, remaining.positions);
      const verified = inspectVerifiedExport(key, { owner: location.name, routes, legacy: ids, aliases: [...aliases], match: budget.match });
      for (const { id, line, text, frame } of verified.hits) {
        const hit = add(path, text, line, id);
        if (frame) frames.set(hit, `${frame.kind}\0${frame.key}\0${frame.sha256}`);
      }
      if (verified.hits.length) remaining = budget.remaining();
      const incomplete = verified.proofs.find(({ state }) => state !== "verified" && state !== "legacy-unverified");
      if (verified.budget) targets.push({ path, status: "not-searched", reason: verified.budget });
      else targets.push(incomplete ? { path, status: incomplete.state === "not-checked" ? "not-searched" : incomplete.state === "missing" ? "missing" : "skipped", reason: incomplete.reason, matches: verified.hits.length }
        : { path, status: "searched", matches: verified.hits.length });
      continue;
    }
    const start = matches.length;
    const result = visitExpungeExport(resolve(location.dir, key), location.name, ids, (text, line, id) => {
      if (text.includes(pattern)) add(path, text, line, id);
    });
    if (result.status === "searched") targets.push({ path, ...result, matches: matches.length - start });
    else {
      matches.length = start;
      targets.push({ path, ...result });
    }
  }
  return { targets, matches, frames };
}

/**
 * What `find` searched, so an empty result can be told apart from "the place
 * you meant was never searched" (dogfood #181). `complete` is not "every line
 * of the file": appendix prose, the preamble and the guide sections are out of
 * find's scope by design. It is "every region find intends to search was
 * searched" — an unreadable row, an unowned archive or an unreadable expunge
 * export makes it false.
 *
 * Requested exports must all be verified and searched for the scope to be complete.
 */
export function findScope(
  ledger: Ledger,
  archive: { frames: number; skipped: boolean; incomplete?: boolean } = { frames: 0, skipped: false },
  exports?: FindScope["expungeTargets"],
): FindScope {
  const ranges = sourceRanges(ledger);
  const bodies = ranges.filter((range) => range.where === "body" && range.id).length;
  const archives = ranges.filter((range) => range.where === "archive" && range.id).length;
  const inventory = archiveInventory(ledger);
  // Hidden (fence/comment/raw-HTML covered) archive headings are also archives
  // `find` did not read; `check` calls them W269.
  const archivesSkipped = Math.max(0, inventory.archives.length - archives) + inventory.hiddenArchives.length;
  const frames = ranges.filter((range) => range.where === "evidence" || range.where === "close-note").length;
  const framesSkipped = toolFrames(ledger, ranges.filter((range) => range.where !== "evidence" && range.where !== "close-note")).skipped;
  // A core table with no parsed row means find silently skipped its region:
  // an empty table, a bare `## 索引` heading without a table, or a table that
  // `check` already rejects. `check` names the cause (E112 etc.); find just
  // must not claim `complete` (review finding 6).
  const tableParsed = (table: "open" | "closed") =>
    ledger.sections.some((section) => section.role === (table === "open" ? "index" : "closed"));
  const errors = ledger.errors.filter(({ code }) => code.startsWith("E1")).length;
  const destinations = inventoryExpungeTo(ledger);
  const notSearched = exports === undefined
    ? new Set([...legacyExportRecords(destinations).map(({ path }) => path), ...Array.from(destinations.proofRoutes.values(), ({ path }) => path)]).size
    : exports.filter(({ status }) => status === "not-searched").length;
  return {
    summaries: ledger.rows.open.length,
    criteria: ledger.rows.closed.length,
    bodies,
    archives,
    archivesSkipped,
    frames,
    framesSkipped,
    archiveFrames: archive.frames,
    archiveFileSkipped: archive.skipped,
    ...(archive.incomplete && !archive.skipped ? { archiveFilePartial: true } : {}),
    ...(exports !== undefined ? { expungeTargets: exports } : {}),
    ...(notSearched ? { expungedTargetsNotSearched: notSearched } : {}),
    complete: notSearched === 0 && (exports === undefined || (destinations.proofErrors.length === 0 && exports.every(({ status }) => status === "searched"))) &&
      ledger.unreadable.length === 0 && archivesSkipped === 0 && framesSkipped === 0 && errors === 0 &&
      tableParsed("open") && tableParsed("closed") && !archive.skipped && !archive.incomplete,
  };
}

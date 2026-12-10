import { sectionFrameTitle } from "./archive-file.js";
import { IdSet, idText, parseId, type IdSpan } from "./issue-id.js";
import { closeNoteProtectedLines } from "./close-note-protection.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { allocatedMax, archiveInventory, expungedIds, bodyBlocks, highWaterRecords, htmlBlockLines, locateArchivePayload, maxIssueId, parseLedger, splitCellsWithOffsets, type TableKind } from "./ledger.js";
import { hashRepairContextSkipReason, hashRepairRanges, hashRepairSkipReasonFromFacts, lineRepairFacts, type LineRepairFacts } from "./hash-scan.js";
import { inlineCodeRanges, isEscapedMarkdownChar, multilineInlineCodeRanges } from "./scan.js";
import { noteProjection } from "./ledger-facts.js";

type Ledger = ReturnType<typeof parseLedger>;
type SourceRange = { start: number; end: number; id?: string; table?: TableKind; where: "body" | "archive" | "evidence" | "close-note" };
export type ProseReference = { id: string; line: number; start: number; end: number; external?: string; local?: true; archived?: { kind: string; key: string } };
export type SearchMatch = {
  /** null only for a section frame in the archive file, which belongs to no issue (round 37 §7). */
  /** Absent only for a section frame in the archive file: it belongs to no issue, so to no table. */
  id: string | null; table?: TableKind | "expunged"; line: number;
  where: "id" | "summary" | "criteria" | "body" | "archive" | "evidence" | "close-note" | "reference" | "archive-file";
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

function sourceRanges(ledger: Ledger): SourceRange[] {
  const openIds = new IdSet(ledger.rows.open.flatMap(({ ids }) => ids));
  const ranges: SourceRange[] = bodyBlocks(ledger).map(({ id, line, end }) => ({
    start: line + 1, end, where: "body", ...(openIds.has(id) ? { id: idText(id), table: "open" } : {}),
  }));
  const inventory = archiveInventory(ledger);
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
    const heading = /^### Evidence from Issue #([1-9]\d*[a-z]?)$/.exec(ledger.lines[line - 1]!);
    if (!heading || !inProse(line) || masks.fenced[line - 1] || masks.comments[line - 1] || masks.rawHtml[line - 1]) continue;
    // Heading, blank, an opening tilde fence, payload, the same fence.
    let open = line + 1;
    while (open <= ledger.lines.length && ledger.lines[open - 1]!.trim() === "") open++;
    const fence = /^(~{3,})$/.exec(ledger.lines[open - 1] ?? "")?.[1];
    const close = fence ? ledger.lines.findIndex((text, index) => index >= open && text === fence) + 1 : 0;
    const table = owner(heading[1]!);
    if (close > 0 && table) out.push({ start: line, end: close, id: heading[1]!, table, where: "evidence" });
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
    const name = ASCII_NAME_END.exec(window)?.[1];
    if (!name || /^(?:ledger|issue|file)$/iu.test(name) || COMMON_ASCII.has(name.toLowerCase())) continue;
    mentions.push({ index: at + 1, name });
  }
  return mentions;
}

/**
 * Round 78: one line's mentions and sentence events, computed once. Every
 * reference used to rescan its prefix for `nearestMention` and its suffix for
 * `mentionInScope`, which is O(references × line length) on a dense line.
 *
 * - `mentions` holds what `nearestMention(prefix)` would consider, sorted by
 *   end index with the source order stable, so a binary search finds the
 *   nearest at or before a column (walking back over ties keeps `consider`'s
 *   first-seen rule).
 * - The three `last*` arrays hold, for each column, the greatest start of an
 *   event whose match ends at or before it. `mentionInScope` tests its `rest`
 *   suffix for those events, so an event is inside `rest` exactly when its
 *   start is at or after the mention's index.
 * - `lookalike` marks every column where `before` ends with a bare
 *   `ledger:`/`the current ledger` tail and no name, the no-mention branch's
 *   second test.
 */
type MentionScan = {
  mentions: Mention[];
  lastReset: Int32Array;
  lastPeriod: Int32Array;
  lastDotSpace: Int32Array;
  lookalike: Uint8Array;
};

const RESET_EVENT = /[；;][ \t]*(?:另|其他|另外|参见|见|also|see|cf\.)/giu;
const PERIOD_EVENT = /[。]/gu;
const DOT_SPACE_EVENT = /[.!?](?=\s)/gu;
const LOOKALIKE_LEDGER = /(?:^|[ \t])ledger/giu;
const NOT_SELF_LEDGER = /(?:this|the current)[ \t]+$/iu;

/** Run `matcher` over `text`, recording each event's start at its end column. */
function collectEvents(text: string, matcher: RegExp, record: (start: number, end: number) => void): void {
  for (const match of text.matchAll(matcher)) record(match.index!, match.index! + match[0].length);
}

/** Prefix maxima: at each column, the greatest event start among events ending at or before it. */
function prefixMax(events: Map<number, number>, length: number): Int32Array {
  const out = new Int32Array(length + 1).fill(-1);
  for (let column = 0; column <= length; column++) {
    out[column] = Math.max(column === 0 ? -1 : out[column - 1]!, events.get(column) ?? -1);
  }
  return out;
}

function mentionScan(prose: string): MentionScan {
  const mentions: Mention[] = [];
  if (/台账|ledger/iu.test(prose)) {
    for (const match of prose.matchAll(LEDGER_MENTION)) {
      mentions.push({ kind: selfLedgerName(match[1]!) ? "local" : "external", index: match.index! + match[0].length, name: match[1] });
    }
  }
  for (const { index, name } of fileMentionTokens(prose)) mentions.push({ kind: "external", index, name });
  for (const { index, name } of possessiveMentions(prose)) {
    mentions.push({ kind: selfLedgerName(name) ? "local" : "external", index, name });
  }
  // Stable sort by end index: `consider` keeps the first-seen on a tie, and
  // Array#sort is stable, so equal indexes keep the source order above.
  mentions.sort((left, right) => left.index - right.index);
  const length = prose.length;
  const reset = new Map<number, number>();
  const period = new Map<number, number>();
  const dotSpace = new Map<number, number>();
  collectEvents(prose, RESET_EVENT, (start, end) => reset.set(end, Math.max(start, reset.get(end) ?? -1)));
  collectEvents(prose, PERIOD_EVENT, (start, end) => period.set(end, Math.max(start, period.get(end) ?? -1)));
  collectEvents(prose, DOT_SPACE_EVENT, (start, end) => dotSpace.set(end, Math.max(start, dotSpace.get(end) ?? -1)));
  // The bare-`ledger:` tail: after `ledger`, an optional colon and spaces may
  // all end the prefix. Each is a lookalike unless `this `/`the current `
  // precedes the word. Only a prefix with no mention can reach this test.
  const lookalike = new Uint8Array(length + 1);
  for (const match of prose.matchAll(LOOKALIKE_LEDGER)) {
    const word = match.index! + match[0].length - "ledger".length;
    if (NOT_SELF_LEDGER.test(prose.slice(Math.max(0, word - 16), word))) continue;
    // `ledger`, then spaces, an optional colon, then spaces may each end the
    // prefix: `(?:^|[ \t])ledger[ \t]*[:：]?[ \t]*$`.
    let end = word + "ledger".length;
    while (prose[end] === " " || prose[end] === "\t") end++;
    if (prose[end] === ":" || prose[end] === "：") end++;
    const minimal = end;
    while (prose[end] === " " || prose[end] === "\t") end++;
    for (let column = minimal; column <= end; column++) lookalike[column] = 1;
  }
  return { mentions, lastReset: prefixMax(reset, length), lastPeriod: prefixMax(period, length), lastDotSpace: prefixMax(dotSpace, length), lookalike };
}

/**
 * `nearestMention(prose.slice(0, column))`, from one precomputed scan. A
 * mention found only in its own tail (start before the column, end at it)
 * may have started its `rest` earlier than the column, so its scope is
 * resolved against its end; see `mentionInScopeAt`.
 */
function nearestMentionAt(scan: MentionScan, column: number): Mention | undefined {
  let low = 0;
  let high = scan.mentions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (scan.mentions[mid]!.index <= column) low = mid + 1;
    else high = mid;
  }
  if (low === 0) return undefined;
  let at = low - 1;
  // `consider` keeps the first-seen of equal indexes; the stable sort puts it first.
  while (at > 0 && scan.mentions[at - 1]!.index === scan.mentions[at]!.index) at--;
  return scan.mentions[at];
}

/**
 * `mentionInScope(kind, prose.slice(0, column), from)`, from one precomputed
 * scan. `from` is the mention's end index. Old implementation slices the
 * prefix at `column`; a mention ending exactly at `column` has an empty
 * `rest` there, but a mention that ends past `column` is not found at all.
 * So the events are asked at `column` (non-empty `rest`) and, for a mention
 * ending at `column`, the answer is trivially in scope.
 */
function mentionInScopeAt(scan: MentionScan, kind: "external" | "local", column: number, from: number): boolean {
  if (from === column) return true;
  if (scan.lastReset[column]! >= from) return false;
  if (kind === "local" && scan.lastPeriod[column]! >= from) return false;
  if (scan.lastDotSpace[column]! >= from) return false;
  return true;
}

function contextOf(mention: Mention): LedgerContext {
  return mention.kind === "local" ? { kind: "local" } : { kind: "external", name: mention.name ?? "another ledger" };
}

/** Whether the nearest ledger mention before `column` belongs to another file. */
function externalLedgerContext(scan: MentionScan, column: number, inherited?: LedgerContext): LedgerContext | undefined {
  const last = nearestMentionAt(scan, column);
  if (!last) {
    if (scan.lookalike[column]) return { kind: "external", name: "another ledger" };
    return inherited;
  }
  if (!mentionInScopeAt(scan, last.kind, column, last.index)) return inherited;
  return contextOf(last);
}

/**
 * The default-range prose scan of one ledger, kept per `lines` array: the
 * references, the literal HTML lines, and the lines an HTML tag is still
 * open on (round 38 §4.4: `check` reads them twice, and the compaction fast
 * path needs where the scanners carry state).
 */
type ProseScan = { references: ProseReference[]; literalHtml: boolean[]; tagOpen: Set<number> };
const proseScans = new WeakMap<readonly string[], ProseScan>();

export function proseScan(ledger: Ledger): ProseScan {
  let scan = proseScans.get(ledger.lines);
  if (!scan) {
    noteProjection("proseScan");
    scan = scanProse(ledger, sourceRanges(ledger));
    proseScans.set(ledger.lines, scan);
  }
  return scan;
}

export function proseReferences(ledger: Ledger, ranges?: SourceRange[]): ProseReference[] {
  return ranges ? scanProse(ledger, ranges).references : proseScan(ledger).references.slice();
}

function scanProse(ledger: Ledger, ranges: SourceRange[]): ProseScan {
  const { lines } = ledger;
  const candidates: ProseReference[] = [];
  const noteLines = closeNoteProtectedLines(ledger);
  // A declaration only counts in visible prose: a heading, table row, fenced
  // code, HTML comment or archive text does not name the source of a later
  // sentence (and inheriting from one silently un-reserves ids, review B1).
  const { masks } = archiveInventory(ledger);
  const literalHtml = htmlBlockLines(lines, masks.fenced, masks.comments);
  // The mention scan sees prose only: single-line `<!-- … -->` is not in
  // `masks.comments`, so blank every comment and inline-code span here once.
  const proseText = lines.map((text, index) => masks.fenced[index] || masks.comments[index] || masks.rawHtml[index] || literalHtml[index]
    ? ""
    : text.replace(/<!--(?:.*?-->|.*$)/g, (comment) => " ".repeat(comment.length)).replace(/`[^`]*`/g, (code) => " ".repeat(code.length)));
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
      // Round 78: the line's mentions and sentence events are computed once,
      // then every reference asks the same scan (see `mentionScan`).
      const mentions = mentionScan(prose);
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
        const mention = nearestMentionAt(mentions, prose.length);
        if (mention && mentionInScopeAt(mentions, mention.kind, prose.length, mention.index)) inherited = contextOf(mention);
        continue;
      }
      for (const match of text.matchAll(/#[1-9]\d*[a-z]?/g)) {
        const column = match.index!;
        const end = column + match[0].length;
        if (!parseId(match[0].slice(1)) || /[a-zA-Z0-9_#]/.test(text[end] ?? "") ||
            /[a-zA-Z0-9_#]/.test(text[column - 1] ?? "") || isEscapedMarkdownChar(text, column)) continue;
        const context = externalLedgerContext(mentions, column, inherited);
        candidates.push({
          id: match[0].slice(1), line, start: column, end,
          ...(context?.kind === "external" ? { external: context.name ?? "another ledger" } : context?.kind === "local" ? { local: true } : {}),
        });
      }
      const mention = nearestMentionAt(mentions, prose.length);
      if (mention && mentionInScopeAt(mentions, mention.kind, prose.length, mention.index)) inherited = contextOf(mention);
    }
  }
  const tagOpen = new Set<number>();
  if (!candidates.length) return { references: candidates, literalHtml, tagOpen };
  const protectedLines = lines.map((text, index) => masks.fenced[index] || masks.comments[index] || masks.rawHtml[index] || literalHtml[index]
    ? ""
    : text);
  const inline = multilineInlineCodeRanges(protectedLines, masks.fenced);
  const searchable = protectedLines.map((text, index) => {
    for (const [start, end] of [...inlineCodeRanges(text), ...(inline.get(index) ?? [])]) {
      text = `${text.slice(0, start)}${" ".repeat(end - start)}${text.slice(end)}`;
    }
    return text.replace(/<!--(?:.*?-->|.*$)/g, (comment) => " ".repeat(comment.length));
  });
  const context = hashRepairRanges(searchable, masks.fenced, tagOpen);
  // Round 78: rebuild a line's repair facts only when its text changes, so a
  // dense line pays one line scan, not one per reference. `searchable` is
  // rebuilt per index, so the stored line is the identity check.
  const lineFacts = new Map<number, LineRepairFacts>();
  const references = candidates.filter(({ id, line, start, end }) => {
    const index = line - 1;
    const source = searchable[index]!;
    // `searchable` already blanks this line's inline code, so a hash inside a
    // code span fails the "#" test (round 68 removed the second scan).
    if (source[start] !== "#") return false;
    const span = { hash: id, start, end };
    if (hashRepairContextSkipReason(source, index, span, context)) return false;
    let facts = lineFacts.get(index);
    if (!facts || facts.line !== source) {
      facts = lineRepairFacts(source);
      lineFacts.set(index, facts);
    }
    return !hashRepairSkipReasonFromFacts(facts, span);
  }).sort((a, b) => a.line - b.line || a.start - b.start);
  return { references, literalHtml, tagOpen };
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
  return [...proseReferences(ledger).filter(reserves), ...archivedReferences(archive).filter(reserves)];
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
const EVIDENCE_PREFIX = ["# evidence", "## 索引", "## 已关闭", "## 正文"];
const framePseudos = new WeakMap<readonly string[], { evidence: boolean; ledger: Ledger; first: number }>();
function framePseudo(kind: string, payload: readonly string[]): { ledger: Ledger; first: number } {
  const evidence = kind === "evidence";
  let pseudo = framePseudos.get(payload);
  if (pseudo?.evidence !== evidence) {
    noteProjection("framePseudo");
    pseudo = evidence
      ? { evidence, ledger: parseLedger([...EVIDENCE_PREFIX, ...payload].join("\n")), first: EVIDENCE_PREFIX.length + 1 }
      : { evidence, ledger: parseLedger(payload.join("\n")), first: 1 };
    framePseudos.set(payload, pseudo);
  }
  return pseudo;
}

type ArchiveIdentity = { kind: string; key: string };
type ArchivedCitation = { ids: IdSpan[]; archived: ArchiveIdentity };

function hasArchivedProse(kind: string): boolean {
  return kind === "evidence" || kind === "section" || kind === "criteria";
}

function collectArchivedProse(found: ProseReference[], { kind, key }: ArchiveIdentity, payload: readonly string[]) {
  const { ledger, first } = framePseudo(kind, payload);
  for (const reference of proseReferences(ledger, [{ start: first, end: first + payload.length - 1, where: "archive" }])) {
    found.push({ ...reference, line: 0, archived: { kind, key } });
  }
}

function collectArchivedCitations(found: ArchivedCitation[], { kind, key }: ArchiveIdentity, payload: readonly string[]) {
  for (const row of framePseudo(kind, payload).ledger.cited) {
    if (row.ids?.length) found.push({ ids: row.ids, archived: { kind, key } });
  }
}

function archivedReferences(archive?: ArchivedFrames): ProseReference[] {
  const found: ProseReference[] = [];
  for (const frame of archive?.frames ?? []) {
    if (hasArchivedProse(frame.kind)) collectArchivedProse(found, frame, frame.payload);
  }
  return found;
}

/**
 * Ids cited by free tables in evidence frames (round 39 #248): a moved round
 * keeps the reservations its numbered tables held in the body, as `cited`
 * rows do (no ceiling). Closed-body frames still reserve nothing.
 */
export function archivedCitations(archive?: ArchivedFrames): { ids: IdSpan[]; archived: { kind: string; key: string } }[] {
  return archivedCitationsOf(archive?.frames ?? [], (frame) => frame.payload);
}

/**
 * The same citations from a payload-free source: each evidence frame's lines
 * are loaded once, parsed as the same pseudo-ledger, and dropped. The result
 * is identical to `archivedCitations` over the materialized frames.
 */
export function archivedCitationsOf<F extends { kind: string; key: string }>(
  frames: Iterable<F>,
  load: (frame: F) => readonly string[] | undefined,
): { ids: IdSpan[]; archived: { kind: string; key: string } }[] {
  const found: { ids: IdSpan[]; archived: { kind: string; key: string } }[] = [];
  for (const frame of frames) {
    if (frame.kind !== "evidence") continue;
    const payload = load(frame);
    // Every cited row belongs to a pipe block, and EVIDENCE_PREFIX has no pipes.
    if (!payload?.some((line) => line.includes("|"))) continue;
    collectArchivedCitations(found, frame, payload);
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
  frames: Iterable<F>, load: (frame: F) => readonly string[],
): ArchiveReservationFacts {
  const facts: ArchiveReservationFacts = { cited: [], notes: [], prose: [] };
  for (const frame of frames) {
    const { kind, key } = frame;
    if (kind === "close-note") facts.notes.push({ kind, key });
    if (!hasArchivedProse(kind)) continue;
    const payload = load(frame);
    if (kind === "evidence") collectArchivedCitations(facts.cited, frame, payload);
    collectArchivedProse(facts.prose, frame, payload);
  }
  return facts;
}

/** `alsoKnown`: ids held elsewhere, e.g. by tables in evidence frames (round 39 #248), so not "untracked". */
export function missingProseReferences(ledger: Ledger, alsoKnown: readonly IdSpan[] = []): ProseReference[] {
  const known = new IdSet([
    ...alsoKnown,
    ...ledger.rows.open.flatMap(({ ids }) => ids), ...ledger.rows.closed.flatMap(({ ids }) => ids),
    ...ledger.unreadable.flatMap(({ ids }) => ids ?? []), ...ledger.cited.flatMap(({ ids }) => ids ?? []),
  ]);
  const seen = new Set<string>();
  return reservedProseReferences(ledger).filter(({ id }) => {
    if (seen.has(id) || known.has(parseId(id)!)) return false;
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
  let expunged: ReturnType<typeof expungedIds>["ids"] | undefined;
  let open: IdSet | undefined;
  return (frame) => {
    // Archive close-note keys carry their owning issue as a prefix.
    const id = frame.kind === "close-note" ? frame.key.replace(/\.\d+$/, "") : frame.key;
    const parsed = parseId(id);
    expunged ??= expungedIds(ledger).ids;
    open ??= new IdSet(ledger.rows.open.flatMap((row) => row.ids));
    const table = /^\d+$/.test(id) && expunged.has(Number(id)) ? "expunged" : parsed && open.has(parsed) ? "open" : "closed";
    return { id, table };
  };
}

function appendArchiveHits<F extends SearchFrame>(
  hits: SearchMatch[], ledger: Ledger, pattern: string, allPositions: boolean,
  archive: { name: string; frames: Iterable<F> }, load: (frame: F) => readonly string[] | undefined,
): void {
  // Archive lines belong to another file: preserve frame order after ledger hits.
  let expunged: ReturnType<typeof expungedIds>["ids"] | undefined;
  let open: IdSet | undefined;
  for (const frame of archive.frames) {
    const payload = load(frame);
    if (!payload) continue;
    let owner: Pick<SearchMatch, "id" | "section" | "table"> | undefined;
    payload.forEach((text, index) => {
      if (!text.includes(pattern)) return;
      const columns = findColumns(text, pattern, text, undefined, allPositions);
      if (!columns.length) return;
      if (!owner) {
        if (frame.kind === "section") {
          owner = { id: null, section: sectionFrameTitle(frame.heading) ?? frame.key };
        } else {
          // Archive close-note keys carry their owning issue as a prefix.
          const id = frame.kind === "close-note" ? frame.key.replace(/\.\d+$/, "") : frame.key;
          const parsed = parseId(id);
          expunged ??= expungedIds(ledger).ids;
          open ??= new IdSet(ledger.rows.open.flatMap((row) => row.ids));
          const table = /^\d+$/.test(id) && expunged.has(Number(id)) ? "expunged" : parsed && open.has(parsed) ? "open" : "closed";
          owner = { id, table };
        }
      }
      // Heading, marker and opening fence precede the payload.
      hits.push({ ...owner, line: frame.line + 3 + index, where: "archive-file", kind: frame.kind, file: archive.name, text, column: columns[0]!, columns });
    });
  }
}

export type FindScope = {
  summaries: number; criteria: number; bodies: number; archives: number; archivesSkipped: number;
  /** Close-note and moved-evidence frames searched, and those whose owner could not be resolved (dogfood #219). */
  frames: number; framesSkipped: number;
  /** Frames searched in the archive file; skipped is true when it exists but could not be read. */
  archiveFrames: number; archiveFileSkipped: boolean;
  complete: boolean;
};

/**
 * What `find` searched, so an empty result can be told apart from "the place
 * you meant was never searched" (dogfood #181). `complete` is not "every line
 * of the file": appendix prose, the preamble and the guide sections are out of
 * find's scope by design. It is "every region find intends to search was
 * searched" — an unreadable row or an unowned archive makes it false.
 */
export function findScope(ledger: Ledger, archive: { frames: number; skipped: boolean } = { frames: 0, skipped: false }): FindScope {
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
    ledger.sections.some((section) => section.level === 2 && section.title === (table === "open" ? "索引" : "已关闭"));
  const errors = ledger.errors.filter(({ code }) => code.startsWith("E1")).length;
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
    complete: ledger.unreadable.length === 0 && archivesSkipped === 0 && framesSkipped === 0 && errors === 0 && tableParsed("open") && tableParsed("closed") &&
      !archive.skipped,
  };
}

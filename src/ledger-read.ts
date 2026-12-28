/**
 * Read-only views over a parsed ledger: the rows `list` prints, the single
 * issue `show` renders, and the counted summary `counts` emits.
 *
 * Everything here is pure and derived from `parseLedger`; no command in this
 * module writes to disk.
 */

import { compareIds, idText, IdSet, parseId, parseIds, spanCovers, type IdSpan } from "./issue-id.js";
import { archivedPointers, archiveInventory, archivePayloadRange, inPlaceMarkers, bodyBlocks, bodyBytesOf, parseLedger, type BodyBlock, type LedgerRow, type TableKind } from "./ledger.js";
import { bodyFences, fencedLines, scanDocument } from "./scan.js";
import { type Vocabulary } from "./vocabulary.js";
import { bodyLabels, bodyVisibility, type BodyVisibility, labelBlock, labelBlocksIn, type LabelBlock, criteriaOccurrences, criteriaOccurrencesFromLabelBlocks, criteriaItemsFromOccurrences, criteriaTextFromOccurrences, currentCriteriaOccurrences, isCriteriaLabel, isSentenceLikeLabel, joinClauses } from "./ledger-edit.js";
import { visibleStamp } from "./round-stamps.js";
import { closedCellIsCriteria, type StatusDeclaration } from "./statuses.js";
import { inventoryCloseNotes, type CloseNote, type CloseNoteInventory } from "./close-notes.js";
import { strayAppendixRuns } from "./stray-appendix.js";
import { blankRunLines } from "./blank-lines.js";
import type { ArchiveBodyResolver, ArchiveFileBody } from "./archive-body.js";
import type { RecordReadLines } from "./closed-record.js";
import { archivedCriteriaPointers, inventoryCriteriaItemsRecords, type CriteriaItemsRecord } from "./criteria-items-record.js";
import { closedCriteriaItems, closedCriteriaSource, sameCriteriaItems, type ClosedCriteriaSource } from "./criteria-source.js";
import type { ParseIndex } from "./parse-index.js";

export type ListedIssue = {
  /** The id cell as written: `7`, `20, 24, 29`, `7–20`. */
  id: string;
  /** Each id or range in the cell, spelled as the table spells it. */
  ids: string[];
  /** How many issues the row stands for (`7–20` is 14); `counts` sums these. */
  count: number;
  status: string;
  priority: string;
  summary: string;
  criteria?: string;
  /** `--with-body`: close notes for the ids covered by this entry. */
  closeNotes?: CloseNotesView["closeNotes"];
  closeNotesComplete?: boolean;
  recordUnavailable?: string;
  /** `list --all`: which table the row came from. */
  table?: TableKind;
  /** Item boundaries when they can be recovered from a body/archive block. */
  criteriaItems?: string[];
  /** The criteria came from a flat table cell; `；` item boundaries are lost. */
  criteriaJoined?: true;
  /** `--with-body`: the closed cell moved to the archive file (round 37 §6.3); `criteria` is the short summary. */
  criteriaArchived?: CriteriaArchived;
  /** `--with-body`: the cell moved but its frame cannot be read; `criteriaItems` is then `[]`. */
  criteriaUnavailable?: string;
  /** Round 41 E3: the cell ends with （全文已丢失） (`sync --archive-lost`); `criteriaItems` is then `[]`. */
  criteriaLost?: true;
  /** `--with-body`: where `criteria` came from (open: the body; closed: the column). */
  criteriaSource?: "body" | "table";
  /** `--with-body`: the id whose body supplied labels/criteria when it is a sibling's. */
  bodyFrom?: string;
  /** `--with-body`: every addressable body label, one-line form (same as `show --json`; round 39 #155: unstamped sentences fold into the previous non-criteria block). */
  labels?: Record<string, string>;
  /** `--with-body`: original lines for each label block, including markup. */
  labelBlocks?: Record<string, string[]>;
  /** `--with-body`: names of unstamped sentence-shaped bold lines (round 37 B4); since round 39 #155 most fold into the previous block, some (after a criteria block or before any label) are still keys. */
  sentenceLabels?: string[];
  /** `--with-body`: body text before the first label, heading excluded. */
  preamble?: string;
  preambleLines?: string[];
  /** `--with-body`: source-preserving canonical and later supplement criteria blocks. */
  criteriaBlocks?: ReturnType<typeof criteriaBlockViews>;
  /** `--with-body`: an editable body payload, without its issue heading. */
  body?: { archived?: true; line: number; end: number; lineCount?: number; text: string; content: string; id: string } & ArchiveFileSource;
  /** A closed body backed up to the archive file whose frame cannot be read (round 37 A1). */
  bodyUnavailable?: BodyUnavailable;
};

type CriteriaArchived = { file: string; sha256: string };

/**
 * The items fields of a closed row from its criteria source (round 37 §6.3):
 * a moved cell reads its frame; a frame that cannot be read gives `[]` plus
 * the reason, and the short summary is never split.
 */
function closedCriteriaFields(source: ClosedCriteriaSource): { criteriaArchived?: CriteriaArchived; criteriaUnavailable?: string; criteriaLost?: true } {
  if (source.unavailable) return { criteriaUnavailable: source.unavailable };
  if (source.lost) return { criteriaLost: true };
  return source.archived ? { criteriaArchived: { file: source.archived.file, sha256: source.archived.sha256 } } : {};
}

/**
 * Marks a body read from `<stem>.archive.md` (round 37 A1). `line`/`end` are
 * then lines of that file, not of the ledger. Absent for in-ledger bodies, so
 * kept-body JSON is unchanged.
 */
type ArchiveFileSource = { source?: "archive-file"; archiveFile?: string; frameLine?: number; sha256?: string };
type ArchiveBodyProblem = Extract<ReturnType<ArchiveBodyResolver["forRow"]>, { problem: string }>;
type BodyUnavailable = ArchiveBodyProblem & { source: "archive-file" };
type ReadPosition = { line: number } | { archiveFile: string; payloadLine: number };

export function payloadPosition(line: number, archiveFile?: string): ReadPosition {
  return archiveFile === undefined ? { line } : { archiveFile, payloadLine: line };
}

/** An archive-file frame in the shape of a kept-body payload. */
function archiveFileBodyView(external: ArchiveFileBody) {
  const { payload } = external;
  return {
    archived: true as const,
    id: external.id,
    line: external.payloadLine,
    end: external.payloadLine + payload.length - 1,
    lineCount: payload.length,
    text: payload.join("\n") + "\n",
    content: bodyContentText(payload),
    source: "archive-file" as const,
    archiveFile: external.archiveFile,
    frameLine: external.frameLine,
    sha256: external.sha256,
  };
}

/**
 * The JSON shape of a view's body. An archive-file body's `line`/`end` are
 * archive-file numbers; emitted as-is they would read as ledger lines, so
 * JSON carries them as `payloadLine`/`payloadEnd` (next to `frameLine`) and
 * drops `line`/`end` (round 37 review). In-ledger bodies are unchanged.
 */
export function withJsonBody<T extends { body?: { line: number; end: number } & ArchiveFileSource }>(view: T): T {
  if (view.body?.source !== "archive-file") return view;
  const { line, end, ...rest } = view.body;
  return { ...view, body: { ...rest, payloadLine: line, payloadEnd: end } };
}

/** Project only ledger coordinates. Archive payload coordinates are already physical. */
export function projectIssueLines<T extends IssueView | ListedIssue>(view: T, positions?: RecordReadLines): T {
  if (!positions) return view;
  const range = ({ line, end }: { line: number; end: number }) => ({ line: positions.ledgerLine(line), end: positions.ledgerLine(end) });
  return {
    ...view,
    ...("line" in view ? range(view) : {}),
    ...(view.body && !view.body.source ? { body: { ...view.body, ...range(view.body) } } : {}),
    ...(view.criteriaBlocks ? { criteriaBlocks: view.criteriaBlocks.map((block) => "line" in block ? { ...block, line: positions.ledgerLine(block.line) } : block) } : {}),
    ...(view.closeNotes ? { closeNotes: view.closeNotes.map(({ line, ...note }) => {
      if (line === undefined) return note;
      const recordPointerLine = positions.recordPointerLine(line);
      return recordPointerLine === undefined ? { ...note, line: positions.ledgerLine(line) } : { ...note, recordPointerLine };
    }) } : {}),
  };
}

function bodyUnavailable(problem: ArchiveBodyProblem): BodyUnavailable {
  return { source: "archive-file", ...problem };
}

/** Render a span the way the table spells it: `7`, `393b`, or `7–20`. */
export function spanText(span: IdSpan): string {
  return span.start === span.end ? `${span.start}${span.suffix}` : `${span.start}–${span.end}`;
}

/** True when `id` is one of the numbers a row cell's span covers. */
function covers(span: IdSpan, id: IdSpan): boolean {
  return spanCovers(span, id);
}

/**
 * A body under `candidate` may belong to a multi-id row only when no *other*
 * row spells that id itself: an overlapping id means the body belongs to that
 * row, and presenting it as "same row" would be wrong (E103 is a broken
 * ledger; round 14 review).
 */
function mayBorrow(ledger: ReturnType<typeof parseLedger>, rowLine: number, candidate: BodyBlock): boolean {
  const wanted = idText(candidate.id);
  return ![...ledger.rows.open, ...ledger.rows.closed].some((row) =>
    row.line !== rowLine && row.ids.some((span) => spanText(span) === wanted));
}

type WithBodyIndex = {
  rowsById: Map<string, FoundRow>;
  exactBodiesById: Map<string, BodyBlock>;
  bodiesBySuffix: Map<string, BodyBlock[]>;
  explicitRowsById: Map<string, Set<number>>;
  fallbackBodiesByRowLine: Map<number, BodyBlock | null>;
  archiveBodiesById: Map<string, ArchivedBody | null>;
  /** Shared by the entries in one list operation. */
  closeNotesFor?: ReturnType<typeof closeNoteReader>;
  /** Closed rows: the exact item list recorded at close time, keyed by cell. */
  itemsRecords: CriteriaItemsRecord[];
  /** Closed rows whose cell moved to the archive file (round 37 §4.3); built on first use. */
  criteriaPointers?: ReturnType<typeof archivedCriteriaPointers>;
};

/**
 * One read-view rule for issue bodies (dogfood #144/#108): drop leading and
 * trailing blank lines, keep everything else. `body.content` joins these with
 * "\n" and no trailing newline; `show --body-only` joins with the ledger EOL
 * and exactly one trailing newline. Keeping the raw archive payload for
 * `reopen`/`body.text` untouched is what lets those differ from this view.
 */
export function bodyContentLines(lines: string[]): string[] {
  const content = [...lines];
  while (content[0]?.trim() === "") content.shift();
  while (content.at(-1)?.trim() === "") content.pop();
  return content;
}

function bodyContentText(lines: string[]): string {
  return bodyContentLines(lines).join("\n");
}

function bodyContent(lines: string[], headingLine: number, endLine: number): string {
  return bodyContentText(lines.slice(headingLine, endLine));
}

function criteriaBlockViews(occurrences: ReturnType<typeof criteriaOccurrences>, archiveFile?: string) {
  return occurrences.map(({ line, label, kind, lines }) => ({ ...payloadPosition(line, archiveFile), label, kind, lines }));
}

/**
 * The read views' label fields (round 39 #155, §12 item 1). An unstamped
 * sentence-shaped bold (`isSentenceLikeLabel`) is content, not a key: its
 * lines fold into the non-criteria block before it, and its name is listed
 * in `sentenceLabels`. With no block before it, or after a criteria block
 * (canonical or alias), it keeps its own key as in round 38, so a criteria
 * key always equals what the criteria parser reads. A stamped one is a
 * review head and stays a label (round 38 §9 Q3). The first copy of a
 * repeated label is the key, as before; a sentence after a later copy folds
 * into that unshown copy. `blocks` (the labels kept as keys) feeds
 * `preambleOf`. Structure elsewhere (criteria, compaction, W206/W275) still
 * ends a block at the sentence.
 */
function labelViews(bodyLines: string[], sourceBlocks: LabelBlock[], visibility: BodyVisibility) {
  const labels: Record<string, string> = {};
  const labelBlocks: Record<string, string[]> = {};
  const sentenceLabels: string[] = [];
  const stampedNames = new Set<string>();
  const blocks: LabelBlock[] = [];
  // The key the previous kept block wrote, and where that block starts.
  let target: { key?: string; line: number; criteria: boolean } | undefined;
  for (const block of sourceBlocks) {
    const sentenceShape = isSentenceLikeLabel(block.label);
    const sentence = sentenceShape && !visibleStamp(bodyLines[block.line - 1] ?? "");
    if (sentenceShape && !sentence) stampedNames.add(block.label);
    if (sentence && !sentenceLabels.includes(block.label)) sentenceLabels.push(block.label);
    // Never fold into a criteria block: `labels.验收判据` stays what the
    // criteria parser reads. After one, or with no block before it, the
    // sentence keeps its own key as in round 38.
    if (!sentence || target == null || target.criteria) {
      blocks.push(block);
      const first = !Object.hasOwn(labels, block.label);
      if (first) {
        labels[block.label] = block.text;
        labelBlocks[block.label] = block.lines;
      }
      const criteria = isCriteriaLabel(block.label);
      target = { ...(first ? { key: block.label } : {}), line: block.line, criteria };
      continue;
    }
    if (target.key == null) continue;
    labelBlocks[target.key] = bodyLines.slice(target.line - 1, block.line - 1 + block.lines.length);
    labels[target.key] = joinClauses([labels[target.key]!, sentenceText(block, visibility)].filter((part) => part !== ""));
  }
  return { labels, labelBlocks, sentenceLabels: sentenceLabels.filter((name) => !stampedNames.has(name)), blocks };
}

/** A sentence block as one line, its bold head kept as text. */
function sentenceText(block: LabelBlock, visibility: BodyVisibility): string {
  const head = (visibility.text[block.line - 1] ?? block.lines[0] ?? "").replace(/[ \t]+/g, " ").trim();
  const rest = block.inline.replace(/[ \t]+/g, " ").trim();
  if (rest === "") return joinClauses([head, block.text].filter((part) => part !== ""));
  return block.text.startsWith(rest) ? head + block.text.slice(rest.length) : joinClauses([head, block.text]);
}

/**
 * The open read views' flat `.criteria` (round 39 #123). One canonical block
 * reads as before; several are renumbered from `criteriaItems` so two blocks
 * no longer read `1. A；1. B`. The `close --keep-body` cell takes the same text
 * (round 41 A11).
 */
export function criteriaViewText(occurrences: ReturnType<typeof criteriaOccurrences>): string | undefined {
  const text = criteriaTextFromOccurrences(occurrences);
  const blocks = new Set(occurrences.filter(({ kind, text: own }) => kind === "canonical" && own !== "").map(({ text: own }) => own));
  if (text == null || blocks.size < 2) return text;
  const items = criteriaItemsFromOccurrences(occurrences);
  if (!items) return text;
  return joinClauses(items.map((item, at) => `${at + 1}. ${item.replace(/[ \t]*\n[ \t]*/g, " ")}`));
}

/**
 * The body's lines from after the `### Issue N:` heading up to the first label;
 * leading/trailing blanks trimmed, interior blanks kept. `bodyLines` starts at
 * the heading, hence the slice from 1. Empty → undefined so the field is absent.
 */
function preambleOf(
  bodyLines: string[],
  sourceBlocks: { line: number }[],
  skipHeading = true,
): { preamble: string; preambleLines: string[] } | undefined {
  const first = sourceBlocks[0]?.line ?? bodyLines.length + 1;
  // An open/archived body starts at the `### Issue N:` heading (skip it); an
  // archive payload already starts after the framing, so nothing to skip.
  const raw = bodyLines.slice(skipHeading ? 1 : 0, Math.max(skipHeading ? 1 : 0, first - 1));
  let start = 0;
  while (start < raw.length && raw[start]!.trim() === "") start++;
  let end = raw.length;
  while (end > start && raw[end - 1]!.trim() === "") end--;
  const lines = raw.slice(start, end);
  if (lines.length === 0) return undefined;
  return { preamble: lines.join("\n"), preambleLines: lines };
}

type ArchivedBody = NonNullable<ListedIssue["body"]>;

function archivePayload(
  ledger: ReturnType<typeof parseLedger>,
  section: ReturnType<typeof parseLedger>["sections"][number],
  id: string,
  fenced: boolean[],
): ArchivedBody | undefined {
  const range = archivePayloadRange(ledger, section, fenced);
  if (!range) return undefined;
  const { start, end, finalNewline } = range;
  const payloadLines = ledger.lines.slice(start - 1, end);
  const textFinalNewline = range.version === "v3" ? range.payloadLineCount > 0 : finalNewline;
  const text = payloadLines.length ? payloadLines.join("\n") + (textFinalNewline ? "\n" : "") : "";
  return {
    archived: true,
    id,
    line: start,
    end,
    lineCount: range.payloadLineCount,
    text,
    // Read view is normalized like the open body (dogfood #144); `text` keeps
    // the raw payload for body.text and reopen equivalence (dogfood #108).
    content: bodyContentText(payloadLines),
  };
}

export function archiveBodies(
  ledger: ReturnType<typeof parseLedger>,
  requestedIds: ReadonlySet<string>,
): Map<string, ArchivedBody | null> {
  const result = new Map<string, ArchivedBody | null>();
  if (requestedIds.size === 0) return result;
  const candidates = archiveInventory(ledger).archives.filter(({ id }) => requestedIds.has(id));
  const fenced = fencedLines(ledger.lines, true);
  for (const { section, id } of candidates) {
    if (result.has(id)) {
      result.set(id, null);
      continue;
    }
    result.set(id, archivePayload(ledger, section, id, fenced) ?? null);
  }
  return result;
}

function archivedBodyForRow(
  ledger: ReturnType<typeof parseLedger>,
  row: LedgerRow,
  requestedId: string,
): ArchivedBody | undefined {
  const wanted = new Set<string>();
  const requestedSpan = parseId(requestedId);
  if (requestedSpan && row.ids.some((span) => covers(span, requestedSpan))) wanted.add(requestedId);
  for (const { id } of archiveInventory(ledger).archives) {
    const span = parseId(id);
    if (span && row.ids.some((range) => covers(range, span))) wanted.add(id);
  }
  const candidates = archiveBodies(ledger, wanted);
  if (candidates.has(requestedId)) return candidates.get(requestedId) ?? undefined;
  const usable = [...candidates.values()].filter((body): body is ArchivedBody => body != null);
  return usable.length === 1 ? usable[0] : undefined;
}

/** Build lookups only for IDs the current list view will request. */
export function indexWithBody(
  ledger: ReturnType<typeof parseLedger>,
  issues: ListedIssue[] = [...ledger.rows.open.map((row) => toListedIssue(row, "open")),
    ...ledger.rows.closed.map((row) => toListedIssue(row, "closed"))],
  blocks = bodyBlocks(ledger),
): WithBodyIndex {
  const requested = new Set(issues.map((issue) => issue.ids[0]).filter((id): id is string => id != null));
  const requestedNumbers = [...requested]
    .filter((id) => /^\d+$/.test(id))
    .map(Number)
    .sort((a, b) => a - b);
  const numericIndex = new Map(requestedNumbers.map((id, index) => [String(id), index]));
  const next = Array.from({ length: requestedNumbers.length + 1 }, (_, index) => index);
  const findNext = (at: number): number => {
    let root = at;
    while (next[root] !== root) root = next[root]!;
    while (next[at] !== at) {
      const following = next[at]!;
      next[at] = root;
      at = following;
    }
    return root;
  };
  const rowsById = new Map<string, FoundRow>();
  const explicitRowsById = new Map<string, Set<number>>();
  const claimNextNumber = (index: number, found: FoundRow) => {
    const id = String(requestedNumbers[index]!);
    if (!rowsById.has(id)) rowsById.set(id, { ...found, id, inRange: found.span.start !== found.span.end });
    next[index] = findNext(index + 1);
  };
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      for (const span of row.ids) {
        const written = spanText(span);
        const found: FoundRow = { row, table, span, id: written, inRange: span.start !== span.end };
        if (requested.has(written) && !rowsById.has(written)) rowsById.set(written, found);
        if (span.start === span.end) {
          const lines = explicitRowsById.get(written) ?? new Set<number>();
          lines.add(row.line);
          explicitRowsById.set(written, lines);
          const index = numericIndex.get(written);
          if (index != null && findNext(index) === index) next[index] = findNext(index + 1);
        } else if (span.suffix === "") {
          let low = 0;
          let high = requestedNumbers.length;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (requestedNumbers[middle]! < span.start) low = middle + 1;
            else high = middle;
          }
          for (let index = findNext(low); index < requestedNumbers.length && requestedNumbers[index]! <= span.end;) {
            claimNextNumber(index, found);
            index = findNext(index);
          }
        }
      }
    }
  }
  const exactBodiesById = new Map<string, BodyBlock>();
  const bodiesBySuffix = new Map<string, BodyBlock[]>();
  for (const block of blocks) {
    const key = idText(block.id);
    if (!exactBodiesById.has(key)) exactBodiesById.set(key, block);
    const sameSuffix = bodiesBySuffix.get(block.id.suffix) ?? [];
    sameSuffix.push(block);
    bodiesBySuffix.set(block.id.suffix, sameSuffix);
  }
  for (const sameSuffix of bodiesBySuffix.values()) {
    sameSuffix.sort((a, b) => a.id.start - b.id.start || a.line - b.line);
  }
  const closedRows = issues.filter((issue) => issue.criteria != null)
    .map((issue) => rowsById.get(issue.ids[0] ?? issue.id)?.row)
    .filter((row): row is LedgerRow => row != null);
  const archivedIds = new Set<string>();
  const rangedRows: LedgerRow[] = [];
  for (const row of closedRows) {
    for (const span of row.ids) {
      if (span.start === span.end) archivedIds.add(`${span.start}${span.suffix}`);
      else rangedRows.push(row);
    }
  }
  if (rangedRows.length > 0) {
    for (const { id } of archiveInventory(ledger).archives) {
      const span = parseId(id);
      if (span && rangedRows.some((row) => row.ids.some((range) => covers(range, span)))) archivedIds.add(id);
    }
  }
  const archiveBodiesById = archiveBodies(ledger, archivedIds);
  return {
    rowsById,
    exactBodiesById,
    bodiesBySuffix,
    explicitRowsById,
    fallbackBodiesByRowLine: new Map(),
    archiveBodiesById,
    itemsRecords: inventoryCriteriaItemsRecords(ledger).records,
  };
}

function indexedArchiveForRow(index: WithBodyIndex, row: LedgerRow, requestedId: string): ArchivedBody | undefined {
  if (index.archiveBodiesById.has(requestedId)) return index.archiveBodiesById.get(requestedId) ?? undefined;
  const candidates = [...index.archiveBodiesById.entries()]
    .filter(([id]) => {
      const span = parseId(id);
      return span != null && row.ids.some((range) => covers(range, span));
    })
    .map(([, body]) => body)
    .filter((body): body is ArchivedBody => body != null);
  return candidates.length === 1 ? candidates[0] : undefined;
}

function rangeBodies(index: WithBodyIndex, span: IdSpan): BodyBlock[] {
  const sameSuffix = index.bodiesBySuffix.get(span.suffix) ?? [];
  let low = 0;
  let high = sameSuffix.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sameSuffix[middle]!.id.start < span.start) low = middle + 1;
    else high = middle;
  }
  const found: BodyBlock[] = [];
  for (let at = low; at < sameSuffix.length && sameSuffix[at]!.id.start <= span.end; at++) found.push(sameSuffix[at]!);
  return found;
}

function indexedBody(index: WithBodyIndex, row: FoundRow): BodyBlock | undefined {
  const key = (span: IdSpan) => `${span.start}${span.suffix}`;
  const exact = index.exactBodiesById.get(row.id);
  if (exact) return exact;
  if (index.fallbackBodiesByRowLine.has(row.row.line)) {
    return index.fallbackBodiesByRowLine.get(row.row.line) ?? undefined;
  }
  let earliest: BodyBlock | undefined;
  for (const span of row.row.ids) {
    const candidates = span.start === span.end
      ? [index.exactBodiesById.get(key(span))].filter((block): block is BodyBlock => block != null)
      : rangeBodies(index, span);
    for (const candidate of candidates) {
      const owner = key(candidate.id);
      const explicitRows = index.explicitRowsById.get(owner);
      if (explicitRows && [...explicitRows].some((line) => line !== row.row.line)) continue;
      if (!earliest || candidate.line < earliest.line) earliest = candidate;
    }
  }
  index.fallbackBodiesByRowLine.set(row.row.line, earliest ?? null);
  return earliest;
}

export function filterRows(
  rows: LedgerRow[],
  opts: { status?: string | string[]; priority?: string | string[] },
): LedgerRow[] {
  const asSet = (value: string | string[] | undefined) => {
    if (value == null) return undefined;
    // An explicit array may hold "" (the unset bucket, `--priority ""`); a
    // comma string never does.
    const list = Array.isArray(value) ? value.map((item) => item.trim()) : value.split(",").map((item) => item.trim()).filter((item) => item !== "");
    return list.length ? new Set(list) : undefined;
  };
  const status = asSet(opts.status);
  const priority = asSet(opts.priority);
  return rows.filter(
    (row) =>
      (status == null || status.has(row.status)) &&
      (priority == null || priority.has(row.priority)),
  );
}

/** Split a CLI filter value into its distinct members, preserving order. */
export function splitFilter(value: string | undefined): string[] {
  if (value == null) return [];
  return [...new Set(value.split(",").map((item) => item.trim()).filter((item) => item !== ""))];
}

/** `20, 24, 29` — every id in a row, spelled the way the cell spells them. */
export function rowIds(row: LedgerRow): string {
  return row.ids.map(spanText).join(", ");
}

/** Text form of one `list` entry; closed rows carry their criteria. */
export function formatListedIssue(issue: ListedIssue, vocabulary: Vocabulary): string {
  const cells = [issue.id, issue.status, issue.priority || "-", issue.summary];
  if (issue.count > 1) cells.push(`(${issue.count} ids)`);
  if (issue.criteria) cells.push(`${vocabulary.display.criteria}: ${issue.criteria}`);
  return cells.join("  ");
}

/** `--expand`: one entry per id. Undefined when that would be absurdly long. */
export function expandIssues(issues: ListedIssue[], limit = 100_000): ListedIssue[] | undefined {
  const out: ListedIssue[] = [];
  for (const issue of issues) {
    for (const spelled of issue.ids) {
      const range = /^(\d+)–(\d+)$/.exec(spelled);
      // Size first: building a 900-million-entry array just to count it
      // crashed the process (probe 11).
      if (range && Number(range[2]) - Number(range[1]) + 1 + out.length > limit) return undefined;
      const ids = range
        ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, at) => String(Number(range[1]) + at))
        : [spelled];
      for (const id of ids) {
        out.push({ ...issue, id, ids: [id], count: 1 });
        if (out.length > limit) return undefined;
      }
    }
  }
  return out;
}

export function toListedIssue(row: LedgerRow, table: TableKind): ListedIssue {
  const issue: ListedIssue = {
    id: rowIds(row),
    ids: row.ids.map(spanText),
    count: row.ids.reduce((sum, span) => sum + (span.end - span.start + 1), 0),
    status: row.status,
    priority: row.priority,
    summary: row.summary,
  };
  if (table === "closed") issue.criteria = row.criteria;
  return issue;
}

export function listedBodyScans(issues: readonly ListedIssue[], index: WithBodyIndex, parseIndex: ParseIndex) {
  const selected = new Set<BodyBlock>();
  for (const issue of issues) {
    if (issue.criteria != null || !issue.ids[0]) continue;
    const row = index.rowsById.get(issue.ids[0]);
    if (row?.table !== "open") continue;
    const body = indexedBody(index, row);
    if (body) selected.add(body);
  }
  return parseIndex.scansFor(selected);
}

/**
 * `list --json --with-body`: attach the body facts `show --json` exposes, from
 * one parse of the file. Without it a batch analysis of 60 open issues meant
 * 60 `show` calls and 60 snapshots that could disagree (dogfood #67).
 * Resolution matches `viewIssue`: the row's first addressable id, then any
 * body the row owns; `bodyFrom` says when it is a sibling's.
 */
export function withBody(ledger: ReturnType<typeof parseLedger>, issue: ListedIssue, index?: WithBodyIndex, archiveFile?: ArchiveBodyResolver): ListedIssue;
export function withBody(ledger: ReturnType<typeof parseLedger>, issue: ListedIssue, index: WithBodyIndex, archiveFile: ArchiveBodyResolver | undefined, parseIndex: ParseIndex | undefined): ListedIssue;
export function withBody(
  ledger: ReturnType<typeof parseLedger>,
  issue: ListedIssue,
  index = indexWithBody(ledger),
  archiveFile?: ArchiveBodyResolver,
  parseIndex?: ParseIndex,
): ListedIssue {
  index.closeNotesFor ??= closeNoteReader(ledger, archiveFile, parseIndex);
  const spans = parseIds(issue.id);
  if (spans) issue = { ...issue, ...index.closeNotesFor(spans, issue.criteria == null ? "open" : "closed") };
  if (issue.criteria != null) {
    const first = issue.ids[0] ?? issue.id;
    // One source for closed criteria (round 37 §6.3): a moved cell reads its
    // frame. The record written by close is authoritative (it survived the
    // same snapshot); the cell heuristic is compatibility only (dogfood #169).
    index.criteriaPointers ??= archivedCriteriaPointers(ledger);
    const row = index.rowsById.get(first);
    const source = closedCriteriaSource(ledger, () => archiveFile?.archive(), first, issue.criteria,
      { pointers: index.criteriaPointers, records: index.itemsRecords, pointerLocation: archiveFile?.pointerLocation, recordUnknown: row?.row.record !== undefined });
    const sourceFields = closedCriteriaFields(source);
    const kept = row ? indexedArchiveForRow(index, row.row, first) : index.archiveBodiesById.get(first) ?? undefined;
    const external = kept ? undefined : archiveFile?.forRow(row?.row.ids ?? [], first);
    if (external && "problem" in external) {
      return { ...issue, criteriaSource: "table", ...sourceFields, bodyUnavailable: bodyUnavailable(external), ...closedCriteriaItems(source) };
    }
    const archived = kept ?? (external ? archiveFileBodyView(external) : undefined);
    if (!archived) return { ...issue, criteriaSource: "table", ...sourceFields, ...closedCriteriaItems(source) };
    const payload = external ? external.payload : ledger.lines.slice(archived.line - 1, archived.end);
    const occurrences = criteriaOccurrences(payload, archived.line - 1);
    // Only scan labels when this row will actually expose a preamble; an
    // unconditional scan made the 12,800-row --expand --with-body benchmark
    // cross its 1s budget (all archived rows, no labels).
    // The label views come from the same scan as show's (#397): a closed
    // row answers --fields like an open one.
    // A label can be indented or exposed by stripping a comment. This is
    // only a candidate probe; the body view decides the actual labels.
    const hasLabels = payload.some((line) => line.includes("**"));
    const fenced = hasLabels ? bodyFences(payload) : [];
    const visibility = hasLabels ? bodyVisibility(payload, fenced) : undefined;
    const payloadBlocks = hasLabels ? labelBlocksIn(payload, 1, payload.length, fenced, visibility!) : [];
    const views = labelViews(payload, payloadBlocks, visibility ?? { hidden: [], text: [], html: [] });
    return {
      ...issue,
      criteriaSource: "table",
      body: archived,
      labels: views.labels,
      labelBlocks: views.labelBlocks,
      sentenceLabels: views.sentenceLabels,
      criteriaBlocks: criteriaBlockViews(occurrences, external?.archiveFile),
      ...preambleOf(payload, views.blocks, false),
      ...sourceFields,
      ...closedCriteriaItems(source, occurrences),
    };
  }
  const first = issue.ids[0];
  if (!first) return issue;
  const row = index.rowsById.get(first);
  if (!row || row.table !== "open") return issue;
  // Prefer the first id's exact body, then the earliest body owned by any id
  // in this row. The index keeps overlap checks constant-time and range lookup
  // logarithmic instead of scanning all rows and blocks for every issue.
  const block = indexedBody(index, row);
  if (!block) return issue;
  const local = parseIndex?.localBody(block.line, block.end);
  const bodyLines = local?.lines ?? ledger.lines.slice(block.line - 1, block.end);
  const fenced = bodyFences(bodyLines);
  const visibility = bodyVisibility(bodyLines, fenced);
  const sourceBlocks = labelBlocksIn(bodyLines, 1, bodyLines.length, fenced, visibility);
  const { labels, labelBlocks, sentenceLabels, blocks: keptBlocks } = labelViews(bodyLines, sourceBlocks, visibility);
  const occurrences = criteriaOccurrencesFromLabelBlocks(sourceBlocks, block.line - 1);
  const owner = idText(block.id);
  const out: ListedIssue = {
    ...issue,
    labels,
    labelBlocks,
    sentenceLabels,
    ...preambleOf(bodyLines, keptBlocks),
    criteriaBlocks: criteriaBlockViews(occurrences),
    body: {
      line: block.line,
      end: block.end,
      text: ledger.lines.slice(block.line - 1, block.end).join("\n").replace(/\n+$/, ""),
      content: bodyContent(ledger.lines, block.line, block.end),
      id: owner,
    },
  };
  if (owner !== row.id) out.bodyFrom = owner;
  Object.assign(out, openCriteriaFields(occurrences));
  return out;
}

/** The open criteria projection is identical for list and show. */
function openCriteriaFields(occurrences: ReturnType<typeof criteriaOccurrences>): { criteria: string; criteriaItems?: string[]; criteriaSource?: "body" } {
  const current = currentCriteriaOccurrences(occurrences);
  const criteria = criteriaViewText(current);
  if (!criteria) return { criteria: "", criteriaItems: [] };
  const items = criteriaItemsFromOccurrences(current);
  return { criteria, criteriaSource: "body" as const, ...(items ? { criteriaItems: items } : {}) };
}


/** Round 41 B2 thresholds for the text `size:` hint in `check`. */
export const SIZE_HINT_MIN_BYTES = 131072;
export const SIZE_HINT_MIN_SHARE = 0.5;

type LedgerSize = {
  bytes: number; lines: number; bodyLines: number; archivedLines: number; archivedBlocks: number;
  /** Live markers of content moved to the archive file (round 37 §7); a kept body's frozen copies do not count. */
  archivedOut: { evidence: number; section: number; criteria: number; closeNote: number };
  /**
   * Round 40 §4: the frames issuemd keeps in 附录, by kind — close notes and
   * criteria items records — with their bytes (each line plus its newline).
   */
  appendixFrames: { closeNote: { frames: number; bytes: number }; criteriaItems: { frames: number; bytes: number } };
  /** Round 40 §6 (W284): bytes of 附录 text that follows a managed block and belongs to no heading. */
  strayAppendixBytes: number;
  /** Round 41 B2: bytes of open issue bodies (`### Issue N:` heading to body end, LF-counted), their share of the ledger, and the five largest. */
  openBodies: { bytes: number; share: number; largest: { id: string; bytes: number }[] };
  /** Round 42 A4 (W286): blank lines inside the runs `sync --blank-lines` would collapse. */
  blankRunLines: number;
};
type LedgerSizeReport = LedgerSize & {
  rawBytes: number; preambleBytes: number; unsectionedBytes: number; unattributedBytes: number;
  sectionsComplete: boolean;
  sections: { title: string; lineStart: number; lineEnd: number; bytes: number }[];
};

/** Partition the original bytes at visible H1/H2 line boundaries. */
function sizeSections(src: string, raw: Buffer): Omit<LedgerSizeReport, keyof LedgerSize> {
  const offsets = raw.length ? [0] : [];
  for (let index = 0; index < raw.length; index++) if (raw[index] === 10 && index + 1 < raw.length) offsets.push(index + 1);
  const lines = src === "" ? [] : src.split("\n");
  if (src.endsWith("\n")) lines.pop();
  const physical = lines.map((line) => line.endsWith("\r") ? line.slice(0, -1) : line);
  // The main parse's headings (only a code fence quotes one); an unclosed fence leaves the rest unsectioned.
  const scanned = scanDocument(physical.join("\n"));
  const headings = scanned.headings.filter((heading) => heading.level <= 2);
  const unclosedAt = scanned.unclosedFence;
  const bom = raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf ? 3 : 0;
  const byteAt = (line: number) => line === 1 ? bom : offsets[line - 1] ?? raw.length;
  let end = unclosedAt == null ? raw.length : byteAt(unclosedAt);
  if (unclosedAt != null) {
    const active = headings.filter((heading) => heading.line < unclosedAt).at(-1);
    if (active?.level === 2) end = byteAt(active.line);
  }
  const certain = headings.filter((heading) => byteAt(heading.line) < end);
  const firstH2 = certain.find((heading) => heading.level === 2);
  const preambleBytes = firstH2 ? byteAt(firstH2.line) : end;
  let unsectionedBytes = 0;
  const sections: LedgerSizeReport["sections"] = [];
  for (let index = 0; index < certain.length; index++) {
    const heading = certain[index]!;
    if (byteAt(heading.line) < preambleBytes) continue;
    const next = certain[index + 1];
    const start = byteAt(heading.line);
    const stop = next ? byteAt(next.line) : end;
    if (heading.level === 1) unsectionedBytes += stop - start;
    else sections.push({ title: heading.title, lineStart: heading.line,
      lineEnd: next ? next.line - 1 : (end === raw.length ? physical.length : offsets.indexOf(end)), bytes: stop - start });
  }
  return { rawBytes: raw.length, preambleBytes, unsectionedBytes, unattributedBytes: raw.length - end,
    sectionsComplete: unclosedAt == null, sections };
}

/**
 * How big this ledger is, and how much of it is issue bodies versus frozen
 * archives (`check --json size`, dogfood #115). Without these numbers an agent
 * can only tell "0 errors" from "0 errors": a 300-line ledger and a 12,000-line
 * one look the same.
 */
export function ledgerSize(ledger: ReturnType<typeof parseLedger>, src: string): LedgerSize;
export function ledgerSize(ledger: ReturnType<typeof parseLedger>, src: string, raw: Buffer): LedgerSizeReport;
export function ledgerSize(ledger: ReturnType<typeof parseLedger>, src: string, raw?: Buffer): LedgerSize | LedgerSizeReport {
  const blocks = bodyBlocks(ledger);
  const bodyLines = blocks.reduce((total, block) => total + (block.end - block.line), 0);
  let archivedLines = 0;
  let archivedBlocks = 0;
  const archives = archiveInventory(ledger).archives;
  if (archives.length > 0) {
    const fenced = fencedLines(ledger.lines, true);
    for (const { section } of archives) {
      const range = archivePayloadRange(ledger, section, fenced);
      archivedBlocks++;
      if (range) archivedLines += range.end - range.start + 1;
    }
  }
  const archivedOut = { evidence: 0, section: 0, criteria: 0, closeNote: 0 };
  if (ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived "))) {
    for (const { kind, inKeptBody } of inPlaceMarkers(ledger)) {
      if (!inKeptBody && (kind === "evidence" || kind === "section")) archivedOut[kind]++;
    }
    archivedOut.criteria = archivedPointers(ledger).filter(({ kind }) => kind === "criteria").length;
  }
  const notes = inventoryCloseNotes(ledger);
  archivedOut.closeNote = notes.pointers.length;
  const frameBytes = (frames: readonly { start: number; end: number }[]) => ({
    frames: frames.length,
    bytes: frames.reduce((total, { start, end }) => total + ledger.lines.slice(start - 1, end).reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0), 0),
  });
  const appendixFrames = { closeNote: frameBytes(notes.notes), criteriaItems: frameBytes(inventoryCriteriaItemsRecords(ledger).records) };
  const totalBytes = Buffer.byteLength(src);
  const perBody = blocks.map((block) => ({
    span: block.id,
    bytes: bodyBytesOf(ledger.lines, block.line, block.end),
  }));
  const openBytes = perBody.reduce((sum, { bytes }) => sum + bytes, 0);
  const openBodies = {
    bytes: openBytes,
    share: totalBytes > 0 ? Math.round((openBytes / totalBytes) * 100) / 100 : 0,
    largest: perBody.sort((a, b) => b.bytes - a.bytes || compareIds(a.span, b.span)).slice(0, 5).map(({ span, bytes }) => ({ id: idText(span), bytes })),
  };
  const base = { bytes: totalBytes, lines: ledger.lines.length, bodyLines, archivedLines, archivedBlocks, archivedOut, appendixFrames, strayAppendixBytes: strayAppendixRuns(ledger).reduce((total, run) => total + run.totalBytes, 0), openBodies, blankRunLines: blankRunLines(ledger) };
  return raw ? { ...base, ...sizeSections(src, raw) } : base;
}

export function openStatusCounts(rows: LedgerRow[]): ReadonlyMap<string, number | null> {
  const counts = new Map<string, bigint>();
  for (const row of rows) {
    const rowCount = row.ids.reduce((sum, span) => sum + BigInt(span.end - span.start + 1), 0n);
    counts.set(row.status, (counts.get(row.status) ?? 0n) + rowCount);
  }
  return new Map([...counts].map(([status, count]) => [
    status,
    count <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(count) : null,
  ]));
}

/**
 * The summary line shared by `check` and `counts`. Include raw open-table
 * statuses too: W220 must not make the status breakdown appear smaller than
 * the open total.
 */
export function summaryLine(
  counts: { open: number | null; closed: number | null; closedUnreadable?: number; byStatus: Record<string, number | null> },
  openByStatus: ReadonlyMap<string, number | null>,
  statuses: StatusDeclaration,
  separator = "   ",
): string {
  const ordered = [
    ...statuses.open.filter((status) => openByStatus.has(status)),
    ...[...openByStatus.keys()].filter((status) => statuses.classOf.get(status) !== "open"),
  ];
  const open = ordered.map((status) => `${status} ${openByStatus.get(status) ?? "?"}`);
  const breakdown = open.length ? ` (${open.join(", ")})` : "";
  return `open ${counts.open ?? "?"}${breakdown}${separator}closed ${counts.closed ?? "?"}${counts.closedUnreadable ? ` (${counts.closedUnreadable} unreadable)` : ""}`;
}

export type FoundRow = {
  row: LedgerRow;
  table: TableKind;
  /** The row's own span; for a bare number inside a range this is the range. */
  span: IdSpan;
  /** The id the caller asked for, resolved (`8` for a `7–20` row). */
  id: string;
  /** True when the id is only covered by a range, not a row of its own. */
  inRange: boolean;
};

/** Locate an issue by exact id, or by a bare number covered by a range row. */
/** A row's name as the tables print it: a range however the caller spells it (7-20, 7~20, 7 – 20) reads as 7–20 (#404). */
export function rowName(id: string): string {
  if (!/[–~-]/u.test(id)) return id;
  const spans = parseIds(id);
  return spans?.length === 1 ? spanText(spans[0]!) : id;
}

export function findRow(
  ledger: ReturnType<typeof parseLedger>,
  id: string,
): FoundRow | undefined {
  const bare = /^\d+$/.test(id) ? Number(id) : undefined;
  const wanted = rowName(id);
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      for (const span of row.ids) {
        if (spanText(span) === wanted) {
          return { row, table, span, id: wanted, inRange: span.start !== span.end };
        }
        if (bare !== undefined && span.start !== span.end && span.start <= bare && bare <= span.end) {
          return { row, table, span, id: String(bare), inRange: true };
        }
      }
    }
  }
  return undefined;
}

type LabeledParagraph = LabelBlock;

/**
 * Find a `**label**` block inside `lines[start-1..end]` (1-indexed). The block
 * runs to the next label or heading, so `**验收判据**：` + blank line + list is
 * read in full (see `labelBlock`). A fenced lookalike is an example, not a label.
 */
export function findLabel(
  lines: string[],
  start: number,
  end: number,
  label: string,
): LabeledParagraph | undefined {
  return labelBlock(lines, start, end, label);
}

/** Every distinct `**label**` in a line range, in document order. */
export function labelsIn(
  lines: string[],
  start: number,
  end: number,
  fenced = bodyFences(lines),
  visibility: BodyVisibility = bodyVisibility(lines, fenced),
): string[] {
  const out: string[] = [];
  for (const { label } of bodyLabels(lines, start, end, fenced, visibility)) {
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** Exact ID selections read one owner's notes. Range selections read the row's notes. */
export function closeNoteScope(found: FoundRow): readonly IdSpan[] {
  const owner = parseId(found.id);
  return owner ? [owner] : found.row.ids;
}

type CloseNotesView = {
  /** `id` names the note owner. On open issues, `beforeReopen` marks notes from before the latest reopen. */
  closeNotes: {
    id: string; key: string; date: string; text: string;
    beforeReopen?: true; supersedes?: string; supersededBy?: string;
    archived: boolean;
    /** Archived notes locate their physical appendix pointer or their closed row pointer. */
    line?: number;
    recordPointerLine?: number;
  }[];
  closeNotesComplete: boolean;
};

function noteOwnerIds(entries: readonly { id?: string }[]): IdSet {
  return new IdSet(entries.flatMap(({ id }) => {
    const owner = id != null ? parseId(id) : undefined;
    return owner ? [owner] : [];
  }));
}

function indexCloseNotes(inventory: CloseNoteInventory) {
  const notesByOwner = new Map<string, CloseNote[]>();
  const ownersBySuffix = new Map<string, IdSpan[]>();
  for (const note of [...inventory.notes, ...inventory.archived]) {
    let bucket = notesByOwner.get(note.id);
    if (!bucket) {
      bucket = [];
      notesByOwner.set(note.id, bucket);
      const owner = parseId(note.id)!;
      const owners = ownersBySuffix.get(owner.suffix) ?? [];
      owners.push(owner);
      ownersBySuffix.set(owner.suffix, owners);
    }
    bucket.push(note);
  }
  // Sequence order is chronological within an owner (D3, dogfood #204).
  for (const bucket of notesByOwner.values()) {
    bucket.sort((a, b) => Number(a.key.split(".")[1]) - Number(b.key.split(".")[1]));
  }
  for (const owners of ownersBySuffix.values()) owners.sort(compareIds);
  const incompleteIds = noteOwnerIds([...inventory.problems, ...inventory.unreadable]);
  const unknownProblem = inventory.problems.some(({ id }) => !id);
  return {
    forScope(scope: readonly IdSpan[]): CloseNote[] {
      const selected = new Map<string, IdSpan>();
      for (const span of scope) {
        if (span.start === span.end) {
          const id = idText(span);
          if (notesByOwner.has(id)) selected.set(id, span);
          continue;
        }
        // Visit only owners with notes in the span, even for very wide ranges.
        const owners = ownersBySuffix.get(span.suffix) ?? [];
        let low = 0;
        let high = owners.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (owners[mid]!.start < span.start) low = mid + 1;
          else high = mid;
        }
        for (let at = low; at < owners.length && owners[at]!.start <= span.end; at++) {
          const owner = owners[at]!;
          selected.set(idText(owner), owner);
        }
      }
      return [...selected.values()].sort(compareIds).flatMap((owner) => notesByOwner.get(idText(owner))!);
    },
    complete(scope: readonly IdSpan[]): boolean {
      return !unknownProblem && !scope.some((span) => incompleteIds.has(span));
    },
  };
}

function closeNoteReader(ledger: ReturnType<typeof parseLedger>, archiveFile?: ArchiveBodyResolver): (scope: readonly IdSpan[], table: TableKind) => CloseNotesView;
function closeNoteReader(ledger: ReturnType<typeof parseLedger>, archiveFile: ArchiveBodyResolver | undefined, index: ParseIndex | undefined): (scope: readonly IdSpan[], table: TableKind) => CloseNotesView;
function closeNoteReader(ledger: ReturnType<typeof parseLedger>, archiveFile?: ArchiveBodyResolver, index?: ParseIndex) {
  const inventory = index ? index.closeNotes() : inventoryCloseNotes(ledger);
  const ledgerNotes = indexCloseNotes(inventory);
  const pointerIds = noteOwnerIds(inventory.pointers);
  let archiveNotes: typeof ledgerNotes | undefined;
  const spans = [...ledger.rows.open, ...ledger.rows.closed].flatMap((row) => row.ids).sort(compareIds);
  const uncertain = ledger.unreadable.flatMap((row) => row.ids ?? []);
  const unknownOccupancy = ledger.unreadable.some((row) => !row.ids);
  const rightmost = new Map<string, number>();
  // Record only the intersections between claims. A range can be partly
  // occupied twice even when neither row spells any ID in that overlap.
  for (const span of spans) {
    const end = rightmost.get(span.suffix) ?? 0;
    if (span.start <= end) uncertain.push({ ...span, end: Math.min(span.end, end) });
    rightmost.set(span.suffix, Math.max(end, span.end));
  }
  const uncertainIds = new IdSet(uncertain);
  return (scope: readonly IdSpan[], table: TableKind): CloseNotesView => {
    const movedOut = scope.some((span) => pointerIds.has(span));
    if (movedOut && !archiveNotes) {
      const read = archiveFile?.archive();
      const archive = read?.parsed && !read.problem ? read.parsed : { frames: [] };
      const expanded = inventoryCloseNotes(ledger, archive, archiveFile?.noteSelected);
      const unlabelled = new Set(inventory.pointers.filter(pointer => !pointer.labelled).map(pointer => pointer.key));
      for (const { id, line, key, reason } of expanded.unreadable) {
        if (!unlabelled.has(key)) archiveFile?.noteProblems?.push({ id, line, problem: read?.problem ?? `close note ${key}: ${reason}` });
      }
      if (archiveFile?.noteProblems && archiveFile.noteSelected) {
        const already = new Set(inventory.problems.map(({ line, id, message }) => `${line}\0${id}\0${message}`));
        for (const { id, line, message } of expanded.problems) {
          if (id && archiveFile.noteSelected(id) && !already.has(`${line}\0${id}\0${message}`)) {
            archiveFile.noteProblems.push({ id, line, problem: message, code: "W273" });
          }
        }
      }
      archiveNotes = indexCloseNotes(expanded);
    }
    const notes = movedOut ? archiveNotes! : ledgerNotes;
    const own = notes.forScope(scope);
    const supersededBy = new Map(own.filter((note) => note.supersedes && !note.supersedesInvalid)
      .map((note) => [note.supersedes, note.key] as const));
    return {
      closeNotes: own.map(({ id, key, date, lines, line, supersedes, supersedesInvalid, archived }) => {
        const by = supersededBy.get(key);
        return { id, key, date, text: lines.join("\n"), line, ...(table === "open" ? { beforeReopen: true as const } : {}),
          ...(supersedes && !supersedesInvalid ? { supersedes } : {}), ...(by != null ? { supersededBy: by } : {}), archived: archived === true };
      }),
      closeNotesComplete: !unknownOccupancy && !scope.some((span) => uncertainIds.has(span)) && notes.complete(scope),
    };
  };
}

export type IssueView = CloseNotesView & {
  id: string;
  table: TableKind;
  status: string;
  priority: string;
  summary: string;
  criteria?: string;
  /** Item boundaries when they can be recovered from a body/archive block. */
  criteriaItems?: string[];
  /** The criteria came from a flat table cell; `；` item boundaries are lost. */
  criteriaJoined?: true;
  /** Where `criteria` came from: the closed table's column, or the open body's **验收判据**. */
  criteriaSource?: "table" | "body";
  /** The closed cell moved to the archive file (round 37 §6.3); `criteria` is the short summary. */
  criteriaArchived?: CriteriaArchived;
  /** The cell moved but its frame cannot be read; `criteriaItems` is then `[]` and the summary is not split. */
  criteriaUnavailable?: string;
  /** Round 41 E3: the cell ends with （全文已丢失） (`sync --archive-lost`); `criteriaItems` is then `[]`. */
  criteriaLost?: true;
  /** The id whose body supplied `criteria`, when that body is a row sibling's. */
  criteriaFrom?: string;
  line: number;
  end: number;
  /**
   * The body block shown for this id. `id` names the issue the block belongs
   * to; `archived` marks a payload read from a unique kept-body archive.
   */
  body?: { line: number; end: number; lineCount?: number; text: string; content: string; id: string; inherited?: true; archived?: true } & ArchiveFileSource;
  /** A closed body backed up to the archive file whose frame cannot be read. */
  bodyUnavailable?: BodyUnavailable;
  /**
   * Every addressable `**label**` block in the body, one-line form. Round 39
   * #155: an unstamped sentence block folds into the previous non-criteria
   * block, so such a key can be longer than `--label` prints; criteria keys
   * still read as `close` does.
   */
  labels?: Record<string, string>;
  /** Original lines for each label block, including Markdown fences and blank lines. */
  labelBlocks?: Record<string, string[]>;
  /**
   * Names of unstamped bold lines that read as sentences rather than field
   * names (round 37 B4, dogfood #155). Since round 39 most are not keys of
   * `labels`/`labelBlocks` (their content folds into the previous
   * non-criteria block, `labelViews`); after a criteria block or before any
   * label they still are. A name a stamped label also carries is left out.
   */
  sentenceLabels?: string[];
  /**
   * Body text before the first label, heading excluded, interior blanks kept.
   * `labelBlocks` alone silently dropped it (dogfood #180).
   */
  preamble?: string;
  preambleLines?: string[];
  /** Source-preserving canonical and later supplement criteria blocks. */
  criteriaBlocks?: ReturnType<typeof criteriaBlockViews>;
};

export function bodyForIssue(ledger: ReturnType<typeof parseLedger>, found: FoundRow, blocks: readonly BodyBlock[] = bodyBlocks(ledger)) {
  const exact = blocks.find((candidate) => idText(candidate.id) === found.id);
  // An interior or sibling ID can supply the body of a range or comma row.
  return exact ?? blocks.find((candidate) =>
    found.row.ids.some((span) => covers(span, candidate.id)) && mayBorrow(ledger, found.row.line, candidate));
}

const repeatedClosedCriteria = new WeakSet<IssueView>();
export const displaysClosedCriteriaInBody = (view: IssueView): boolean => repeatedClosedCriteria.has(view);
const replacedClosedCriteria = new WeakSet<IssueView>();
/** The closed issue's kept body states criteria that a close or a later correction replaced. */
export const bodyCriteriaReplaced = (view: IssueView): boolean => replacedClosedCriteria.has(view);

/** The full view `show` renders: table row plus the body block when one exists. */
export function viewIssue(ledger: ReturnType<typeof parseLedger>, id: string, archiveFile?: ArchiveBodyResolver): IssueView | undefined;
export function viewIssue(ledger: ReturnType<typeof parseLedger>, id: string, archiveFile: ArchiveBodyResolver | undefined, index: ParseIndex): IssueView | undefined;
export function viewIssue(
  ledger: ReturnType<typeof parseLedger>,
  id: string,
  archiveFile?: ArchiveBodyResolver,
  index: ParseIndex | undefined = undefined,
): IssueView | undefined {
  const found = index ? index.findRow(id) : findRow(ledger, id);
  if (!found) return undefined;
  const criteriaItemsRecords = inventoryCriteriaItemsRecords(ledger).records;
  const block = index ? index.bodyFor(found) : bodyForIssue(ledger, found);
  const owner = block ? idText(block.id) : undefined;
  const kept = found.table === "closed" && !block
    ? archivedBodyForRow(ledger, found.row, found.id)
    : undefined;
  // Round 37 A1: a default close leaves only a pointer; read its frame.
  const external = found.table === "closed" && !block && !kept ? archiveFile?.forRow(found.row.ids, found.id) : undefined;
  const externalBody = external && !("problem" in external) ? external : undefined;
  const archived = kept ?? (externalBody ? archiveFileBodyView(externalBody) : undefined);
  const view: IssueView = {
    ...closeNoteReader(ledger, archiveFile, index)(closeNoteScope(found), found.table),
    id: found.id,
    table: found.table,
    status: found.row.status,
    priority: found.row.priority,
    summary: found.row.summary,
    line: found.row.line,
    end: found.row.line,
  };
  // One source for closed criteria (round 37 §6.3): a moved cell reads its frame.
  const source = found.table === "closed"
    ? closedCriteriaSource(ledger, () => archiveFile?.archive(), found.id, found.row.criteria,
      { records: criteriaItemsRecords, pointerLocation: archiveFile?.pointerLocation, recordUnknown: found.row.record !== undefined })
    : undefined;
  if (found.table === "closed") {
    view.criteria = found.row.criteria;
    view.criteriaSource = "table";
    Object.assign(view, closedCriteriaFields(source!));
  }
  let closedOccurrences: ReturnType<typeof criteriaOccurrences> | undefined;
  const displayedBody = block ?? archived;
  if (displayedBody) {
    view.body = {
      line: displayedBody.line,
      end: displayedBody.end,
      text: block
        ? ledger.lines.slice(block.line - 1, block.end).join("\n").replace(/\n+$/, "")
        : archived!.text,
      content: block ? bodyContent(ledger.lines, block.line, block.end) : archived!.content,
      id: block ? owner! : archived!.id,
      ...(archived ? { archived: true as const, lineCount: archived.lineCount } : {}),
      ...(externalBody ? { source: "archive-file" as const, archiveFile: externalBody.archiveFile, frameLine: externalBody.frameLine, sha256: externalBody.sha256 } : {}),
    };
    if (view.body.id !== found.id && (block || parseId(found.id))) view.body.inherited = true;
    // Work on the body's own slice: `fencedLines` and the label scan then cost
    // O(body), not O(file) per label (review 13 performance finding).
    const local = block ? index?.localBody(block.line, block.end) : undefined;
    const bodyLines = externalBody ? externalBody.payload : local?.lines ?? ledger.lines.slice(displayedBody.line - 1, displayedBody.end);
    const fenced = bodyFences(bodyLines);
    const visibility = bodyVisibility(bodyLines, fenced);
    const sourceBlocks = labelBlocksIn(bodyLines, 1, bodyLines.length, fenced, visibility);
    const { labels, labelBlocks, sentenceLabels, blocks: keptBlocks } = labelViews(bodyLines, sourceBlocks, visibility);
    const occurrences = criteriaOccurrencesFromLabelBlocks(sourceBlocks, displayedBody.line - 1);
    view.labels = labels;
    view.labelBlocks = labelBlocks;
    view.sentenceLabels = sentenceLabels;
    // A closed body shown from its archive has no heading line in the slice.
    Object.assign(view, preambleOf(bodyLines, keptBlocks, block != null));
    view.criteriaBlocks = criteriaBlockViews(occurrences, externalBody?.archiveFile);
    // Open issues keep their criteria in the body; expose them the same way
    // a closed issue exposes its column, so consumers need not parse Markdown.
    // Same text `close` would promote (every non-empty 验收判据 block), except
    // that several canonical blocks are renumbered here (round 39 #123).
    if (found.table === "open") {
      const { criteria, criteriaSource, criteriaItems } = openCriteriaFields(occurrences);
      view.criteria = criteria;
      if (criteriaSource) view.criteriaSource = criteriaSource;
      if (criteria && owner !== found.id) view.criteriaFrom = owner;
      if (criteriaItems) view.criteriaItems = criteriaItems;
    }
    if (found.table === "closed" && archived) {
      closedOccurrences = occurrences;
      if (view.body.id === view.id && !view.body.inherited && view.criteria &&
          !source?.archived && !source?.unavailable && !source?.lost && criteriaTextFromOccurrences(occurrences) === view.criteria) {
        repeatedClosedCriteria.add(view);
      }
      const bodyItems = criteriaItemsFromOccurrences(occurrences) ?? [];
      if (view.body.id === view.id && !view.body.inherited && view.criteria && !source?.unavailable && !source?.lost && bodyItems.length > 0 &&
          closedCellIsCriteria(ledger.statuses, view.status) && criteriaTextFromOccurrences(occurrences) !== source?.cell &&
          !sameCriteriaItems(bodyItems, closedCriteriaItems(source!).criteriaItems ?? [])) {
        replacedClosedCriteria.add(view);
      }
    }
  }
  if (external && "problem" in external) view.bodyUnavailable = bodyUnavailable(external);
  if (found.table === "closed" && view.criteria != null) {
    Object.assign(view, closedCriteriaItems(source!, closedOccurrences));
  }
  return view;
}
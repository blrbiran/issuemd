import { criteriaItemsFromCell } from "./criteria-items-record.js";
import { bodyVocabulary, bothSpellings, criteriaLabelName, criteriaVocabulary, PARSE_FRAME, isCanonicalCriteriaLabel, isCriteriaAtCloseLabel, isEnglishBodyLabel, isStatusLabel, labelLine, LEXICON, ledgerVocabulary, mixedCriteriaLines, spellingsOf, VOCABULARIES, type Vocabulary, sectionHeading } from "./vocabulary.js";
/**
 * Pure line-level primitives for ledger writes.
 *
 * Nothing here touches the disk: every function takes a line array and
 * returns a new one. The CLI owns the read, the validation gate and the
 * atomic write, so `--dry-run` and a real write share the same computation.
 *
 * Line numbers are 1-indexed, matching `parseLedger`; array indices are not.
 */

import type { TableKind } from "./ledger.js";
import { requireWritableAppendix, bodyBlocks, ledgerTableSection, lineInSection, structuralView, KEPT_BODY_VERSION_V3, KEPT_BODY_START, keptBodyLinesMarker, KEPT_BODY_END, APPENDIX_AUTO, archiveInventory, archivedPointers, LOST_RECORD, type parseLedger } from "./ledger.js";
import { compareIds, idText, parseId, type IdSpan } from "./issue-id.js";
export { statusBlockLines } from "./statuses.js";
import { stripSeqStamp, visibleStamp } from "./round-stamp-syntax.js";
import { hashSpans } from "./hash-scan.js";
import { appendixTopAnchor } from "./stray-appendix.js";
import { spliceLines } from "./splice-lines.js";
import { LEDGER, shellQuote } from "./cli-text.js";
import { bodyFences, bodyVisibility, type BodyVisibility, fencedAfter, fencedLines, mayContainFence, withoutComments } from "./scan.js";
import { CRITERIA_ITEM_MARKER } from "./criteria-list-item.js";
export { bodyFences, endsInFence, fencedAfter, fencedLines } from "./scan.js";
const CRITERIA_AT_CLOSE_SPELLINGS = [...spellingsOf((v) => v.criteriaAtClose)];

// ---- cells -------------------------------------------------------------

/** GFM requires a literal pipe inside a cell to be escaped; a newline breaks the row. */
export function escapeCell(text: string): string {
  // Escape only unescaped pipes: a title that already contains `\|` must not
  // become `\\|`, which would split the cell (E108).
  // A pipe is already escaped only when an *odd* number of backslashes
  // precede it: `\\|` is a literal backslash followed by a cell break.
  return text.replace(/(\\*)\|/g, (_, slashes: string) => slashes.length % 2 === 1 ? `${slashes}|` : `${slashes}\\|`)
    .replace(/[\r\n]+/g, " ");
}

/**
 * Inverse of `escapeCell`, matching how `splitCells` reads a cell: a pipe
 * after an odd number of backslashes loses one of them; `\\|` keeps both.
 */
export function unescapeCell(text: string): string {
  return text.replace(/(\\+)\|/g, (_, slashes: string) => slashes.length % 2 === 1 ? `${slashes.slice(1)}|` : `${slashes}|`);
}

/** Data cell `index` exactly as written (escapes kept), padding trimmed. */
export function rawCellAt(line: string, index: number, preservePadding = false): string {
  const cell = rawCellsEscaped(line)[index + 1] ?? "";
  return preservePadding ? cell : cell.trim();
}

/**
 * Split a table row into raw cells, keeping every character between the
 * unescaped pipes (a `\|` keeps its backslash: the cell's source bytes).
 * `"| a | b |"` → `["", " a ", " b ", ""]`.
 */
/** Replace one cell's source bytes (`index` 0-based, as rawCellAt); the row's other bytes are kept. */
export function replaceRawCell(line: string, index: number, raw: string): string {
  const cells = rawCellsEscaped(line);
  if (index + 1 >= cells.length) return line;
  cells[index + 1] = raw;
  return /^\s*/u.exec(line)![0] + cells.join("|") + /\s*$/u.exec(line)![0];
}

function rawCellsEscaped(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let slashes = 0;
  for (const char of line.trim()) {
    if (char === "|" && slashes % 2 === 0) {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
    slashes = char === "\\" ? slashes + 1 : 0;
  }
  cells.push(cell);
  return cells;
}

/** Offsets of the unescaped `|` characters in `text`. */
function pipeOffsets(text: string): number[] {
  const out: number[] = [];
  let slashes = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "|" && slashes % 2 === 0) out.push(i);
    slashes = char === "\\" ? slashes + 1 : 0;
  }
  return out;
}

/**
 * Replace data cell `index` by splicing the original text, keeping the
 * padding of the cell it overwrites.
 *
 * Splicing rather than re-joining decoded cells is deliberate: an escaped
 * `\|` in a cell that is *not* being replaced must survive untouched, and
 * re-joining the decoded cells would silently un-escape it (turning a 5-cell
 * row into a 6-cell one).
 */
export function replaceCell(line: string, index: number, value: string): string {
  const pipes = pipeOffsets(line);
  if (pipes.length < 2 || index < 0) return line;
  const start = pipes[index];
  // A row without a trailing pipe ends its last cell at end-of-line.
  const end = pipes[index + 1] ?? line.length;
  if (start === undefined) return line;
  const original = line.slice(start + 1, end);
  const lead = /^\s*/.exec(original)![0];
  const trail = /\s*$/.exec(original)![0];
  const escaped = escapeCell(value);
  const trailingSlashes = /\\+$/.exec(escaped)?.[0].length ?? 0;
  const safeTrail = trail || (pipes[index + 1] != null && trailingSlashes % 2 === 1 ? " " : "");
  return `${line.slice(0, start + 1)}${lead}${escaped}${safeTrail}${line.slice(end)}`;
}

export function formatRow(cells: string[]): string {
  return `| ${cells.map(escapeCell).join(" | ")} |`;
}

// ---- lines -------------------------------------------------------------

/** Insert `added` so that the first added line lands on 1-indexed `at`. */
export function insertLines(lines: string[], at: number, added: string[]): string[] {
  return [...lines.slice(0, at - 1), ...added, ...lines.slice(at - 1)];
}

/**
 * Insert a block (a body, an archive) at 1-indexed `at` so that exactly one
 * blank line separates it from non-blank neighbours. `insertLines` alone left
 * `### Issue N:` glued to the previous body when that body was the last thing
 * in 正文 and ended without a blank line (dogfood #48).
 */
export function insertBlock(lines: string[], at: number, block: string[]): string[] {
  return insertLines(lines, at, padBlock(block, lines[at - 2], lines[at - 1]));
}

/** The inserted bytes, without copying either surrounding slice. */
export function padBlock(block: string[], before: string | undefined, after: string | undefined): string[] {
  let start = 0;
  let end = block.length;
  while (start < end && block[start]!.trim() === "") start++;
  while (end > start && block[end - 1]!.trim() === "") end--;
  return [
    ...(before !== undefined && before.trim() !== "" ? [""] : []),
    ...block.slice(start, end),
    ...(after !== undefined && after.trim() !== "" ? [""] : []),
  ];
}

/** Remove `count` lines starting at 1-indexed `at`. */
export function removeLines(lines: string[], at: number, count: number): string[] {
  return [...lines.slice(0, at - 1), ...lines.slice(at - 1 + count)];
}

// ---- tables ------------------------------------------------------------

/** The physical range of a table, header and separator included. */
export function tableRange(
  ledger: ReturnType<typeof import("./ledger.js").parseLedger>,
  kind: TableKind,
): { start: number; end: number } | undefined {
  const section = ledgerTableSection(ledger.sections, kind);
  if (!section) return undefined;
  const block = ledger.blocks.find((candidate) => lineInSection(section, candidate.line));
  if (!block) return undefined;
  return { start: block.line, end: block.line + block.rows.length - 1 };
}

/** Drop leading and trailing blank lines; internal ones are content. */
export function trimBlank(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  return lines.slice(start, end);
}

// ---- bodies ------------------------------------------------------------

/**
 * The one archive format for a closed issue's body kept in 附录, written by
 * `close --keep-body` and by `adopt`, read back by `reopen`, renamed by
 * `rename`, and reported by `check` (W250/W251/W252). It is deliberately not
 * an `Issue N:` heading: 附录 must not hold issue headings (E123).
 */
export const archiveHeading = (id: string, summary: string, vocabulary: Vocabulary) => `### #${id} ${summary}${vocabulary.keptBodySuffix}`;

/** Serialize a counted v3 payload; payload records may contain marker text verbatim. */
export function serializeKeptBodyV3(id: string, summary: string, payloadLines: string[], vocabulary: Vocabulary): string[] {
  return [
    archiveHeading(id, summary, vocabulary),
    KEPT_BODY_VERSION_V3,
    KEPT_BODY_START,
    keptBodyLinesMarker(payloadLines.length),
    ...payloadLines,
    "",
    KEPT_BODY_END,
  ];
}

// ---- archive pointers (round 36 spec §3) --------------------------------

type AppendixPointerKind = "body" | "criteria";
/** Any marker kind; only `body`/`criteria` belong in the appendix pointer block, `evidence`/`section` stay in place. */
export const archivedPointerLine = (id: string, sha16: string, kind: AppendixPointerKind | "evidence" | "section" = "body") => `<!-- issuemd:archived kind=${kind} key=${id} sha256=${sha16} -->`;

/**
 * Rewrite the pointer block at the top of 附录 with `(kind, id)` set to
 * `sha16` (or removed when `sha16` is undefined).
 *
 * The block is the run of pointer lines that starts at the first non-blank
 * line after `## 附录` (and after APPENDIX_AUTO when it directly follows the
 * heading). It is rebuilt sorted by (kind, id), with exactly one blank line
 * on each side; nothing below it moves except by the block's own size. Pointers found anywhere else in 附录 (an older client, a merge, a
 * frame inserted above the block) are gathered into it, and `(kind, id)`
 * keeps exactly one pointer. Only body and criteria pointers live in the
 * block (round 37 spec §4.0): evidence and section markers stay in place.
 */
function rewritePointers(lines: string[], ledger: ReturnType<typeof parseLedger>, kind: AppendixPointerKind, id: string, sha16: string | undefined): string[] {
  const parsed = parseId(id);
  if (!parsed || idText(parsed) !== id) throw new Error(`Invalid issue id for an archive pointer: ${id}`);
  if (sha16 !== undefined && !/^[0-9a-f]{16}$/.test(sha16)) throw new Error(`Invalid archive pointer sha256 prefix: ${sha16}`);
  const pointers = archivedPointers(ledger);
  // Nothing to remove: leave every byte, including odd spacing, alone. No
  // appendix is needed to remove nothing (round 13 N1); a pointer in any
  // structural 附录 is found, so a stale one still meets the gate below.
  const own = (pointer: { kind: string; id: string }) => pointer.kind === kind && pointer.id === id;
  if (sha16 === undefined && !pointers.some(own)) return lines;
  // A second or hidden 附录 makes "the top of 附录" ambiguous: the one gate.
  const appendix = requireWritableAppendix(ledger);
  const appendixHeading = sectionHeading(ledgerVocabulary(lines), "appendix");

  if (!appendix) {
    if (sha16 === undefined) return lines;
    // Same placement as `close --keep-body` creating 附录: after the last
    // non-blank line, keeping the document's trailing blank lines after it.
    let last = lines.length;
    while (last > 0 && lines[last - 1] === "") last--;
    if (fencedAfter(lines.slice(0, last), appendixHeading)) throw new Error(`Ledger ends inside an unclosed fence; a new ${appendixHeading} would be swallowed`);
    return insertLines(lines, last + 1, ["", appendixHeading, APPENDIX_AUTO, "", archivedPointerLine(id, sha16, kind)]);
  }

  // 1-indexed: the block starts after `anchor`, at the first non-blank line.
  // Below the appendix's intro prose (round 40 fix wave): a block put above
  // the intro would leave the intro as stray text after it (W284).
  const anchor = appendixTopAnchor(ledger, appendix.line_start);
  let first = anchor + 1;
  while (first <= appendix.line_end && lines[first - 1]!.trim() === "") first++;
  const pointerLines = new Set(pointers.map(({ line }) => line));
  let after = first;
  while (after <= appendix.line_end && pointerLines.has(after)) after++;
  const block = pointers.filter(({ line }) => line >= first && line < after);
  // Every pointer outside the top block moves into it (spec §3: one sorted
  // block). A note or criteria frame inserted at the top of 附录 can push the
  // block down; the next rewrite gathers it back above that frame.
  const strays = pointers.filter(({ line }) => line < first || line >= after);

  // Strays all sit below the block; dropping them bottom-up keeps the block's
  // line numbers valid. A stray between two blank lines takes one along.
  let out = lines;
  for (const { line } of [...strays].sort((left, right) => right.line - left.line)) {
    const blankBefore = out[line - 2]?.trim() === "";
    const blankAfter = line >= out.length || out[line]?.trim() === "";
    out = removeLines(out, blankBefore && blankAfter ? line - 1 : line, blankBefore && blankAfter ? 2 : 1);
  }

  const entries = [...block, ...strays].filter((pointer) => !own(pointer)).map(({ kind: otherKind, id: other, line }) => ({ kind: otherKind, id: other, text: lines[line - 1]! }));
  if (sha16 !== undefined) entries.push({ kind, id, text: archivedPointerLine(id, sha16, kind) });
  entries.sort((left, right) => left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : compareIds(parseId(left.id)!, parseId(right.id)!));

  let next = after;
  while (next <= out.length && out[next - 1]!.trim() === "") next++;
  const prefix = out.slice(0, anchor);
  if (next > out.length) {
    // Nothing follows: keep the document's trailing blank lines as they were.
    const tail = out.slice(after > first ? after - 1 : anchor);
    return entries.length === 0 ? [...prefix, ...tail] : [...prefix, "", ...entries.map(({ text }) => text), ...tail];
  }
  const rest = out.slice(next - 1);
  return entries.length === 0 ? [...prefix, "", ...rest] : [...prefix, "", ...entries.map(({ text }) => text), "", ...rest];
}

/** Write or replace `id`'s `kind` pointer at the top of 附录, creating 附录 if needed. */
export function setArchivedPointer(lines: string[], ledger: ReturnType<typeof parseLedger>, id: string, sha16: string, kind: AppendixPointerKind = "body"): string[] {
  return rewritePointers(lines, ledger, kind, id, sha16);
}

/** Remove every visible `kind` pointer for `id`; other bytes keep their order. */
export function removeArchivedPointer(lines: string[], ledger: ReturnType<typeof parseLedger>, id: string, kind: AppendixPointerKind = "body"): string[] {
  return rewritePointers(lines, ledger, kind, id, undefined);
}

export function bodySkeleton(id: string, title: string, criteria = "", words = bodyVocabulary(undefined)): string[] {
  return [`### Issue ${id}: ${title}`, "", `**${words.symptom}**${words.colon}`, "",
    `**${words.rootCause}**${words.colon}`, "", `**${words.expected}**${words.colon}`, "",
    `**${words.criteria}**${words.colon}${criteria}`, ""];
}

export { bodyVisibility, type BodyVisibility } from "./scan.js";

/** A bold label is standalone, colon-separated, or has its colon inside bold. */
const LABEL_LINE = /^ {0,3}\*\*(?:([^*]+[:：])\*\*(?:\s*(.*))|([^*]+)\*\*(?:\s*[:：]\s*(.*)|[ \t]*))$/;
const QUALIFIED_LABEL_START = /^ {0,3}\*\*([^*]+)\*\*(?=[（(])/;
/**
 * `**X**（…）：rest`, or with `bare`, a whole line `**X**（…）` (round 39 §4.6,
 * #239). Both give the same name `X（…）`, so criteria classification follows.
 */
function qualifiedLabelLine(line: string, bare = false): { label: string; rest: string } | undefined {
  const start = QUALIFIED_LABEL_START.exec(line);
  if (!start) return;
  const from = start[0].length;
  const closers: string[] = [];
  for (let index = from; index < line.length; index++) {
    const char = line[index];
    if (char === "(" || char === "（") closers.push(char === "(" ? ")" : "）");
    else if (char === ")" || char === "）") {
      if (closers.pop() !== char) return;
      if (closers.length !== 0) continue;
      const after = line.slice(index + 1);
      const rest = /^[ \t]*[:：][ \t]*(.*)$/.exec(after);
      if (rest) return { label: start[1]! + line.slice(from, index + 1), rest: rest[1]! };
      if (bare && /^[ \t]*$/.test(after)) return { label: start[1]! + line.slice(from, index + 1), rest: "" };
      return;
    }
  }
}
/**
 * A label line on its own. `bare` also accepts the colon-less `**X**（…）`,
 * which is a label only outside a criteria block (round 39 §12 item 6): pass
 * it only where that context is known (`bodyLabels`, `labelBlock`).
 */
export function parseLabelLine(raw: string, bare = false): { label: string; rest: string } | undefined {
  // A round stamp at the end of the line is not part of the label or its text
  // (round 38 §4.1); callers may pass raw lines or rendered text.
  const line = stripSeqStamp(raw);
  const emphasis = /^ {0,3}\*\*([^*]+)\*\*[ \t]*$/.exec(line);
  if (emphasis && /^(?:注意|提醒|重要提示|警告)[：:]/.test(emphasis[1]!) && /[。！？.!?]$/.test(emphasis[1]!)) return;
  const match = LABEL_LINE.exec(line);
  if (!match) return qualifiedLabelLine(line, bare);
  return match[1] != null
    ? { label: match[1], rest: match[2] ?? "" }
    : { label: match[3]!, rest: match[4] ?? "" };
}

/**
 * Whether a visible line ends the label block above it: a label line, or a
 * lost-record line (final review C1). `sync --archive-lost` replaces a
 * `**外移记录**` label and its marker with one lost-record line; the label
 * ended the block (criteria included), so the record must end it too, or
 * the record would silently become a criteria item. Every block-end
 * decision goes through here.
 */
function endsLabelBlock(text: string, bare = false): boolean {
  return parseLabelLine(text, bare) != null || LOST_RECORD.test(text);
}

/** `**验收判据：**` and `**验收判据**：` name the same label. */
export const labelName = (raw: string) => raw.trim().replace(/[:：]\s*$/, "").trim();
export function* bodyLabels(lines: string[], start: number, end: number, fenced = bodyFences(lines), visibility = bodyVisibility(lines, fenced)) {
  const last = Math.min(end, lines.length);
  // The open criteria block, if any: a colon-less `**X**（…）` up to its last
  // line is content, not a label (round 39 §12 item 6). Its extent is computed
  // only when such a line shows up.
  let criteria: { line: number; label: string; until?: number } | undefined;
  for (let line = start; line <= last; line++) {
    if (fenced[line - 1] || visibility.hidden[line - 1]) continue;
    const text = visibility.text[line - 1]!;
    let match = parseLabelLine(text);
    if (!match) {
      const bare = parseLabelLine(text, true);
      if (!bare) continue;
      if (criteria) {
        criteria.until ??= criteria.line + labelBlockAt(lines, criteria.line, last, criteria.label, fenced, visibility).lines.length - 1;
        if (line <= criteria.until) continue;
      }
      match = bare;
    }
    const label = labelName(match.label);
    criteria = isCriteriaLabel(label) ? { line, label } : undefined;
    yield { label, line };
  }
}

/** E107 and adopt recognize the same visible status labels, in body coordinates. */
const STATUS_NAMES = [...spellingsOf((v) => v.columns.status)];
export function* bodyStatusLabels(lines: string[], words: Vocabulary) {
  // Most bodies have no status name or comment capable of joining one.
  if (!lines.some((text) => text.includes("**") && (text.includes("<!--") || STATUS_NAMES.some((name) => text.includes(name))))) return;
  for (const entry of bodyLabels(lines, 1, lines.length)) if (isStatusLabel(words, entry.label)) yield entry;
}

/** Suggest a correction without treating a loosely named block as criteria. */
function criteriaLabelHint(lines: string[], offset: number, fenced: boolean[], repair: CriteriaAliasRepair | undefined, target: { file: string; id: string; label?: string }) {
  const blocks = labelBlocksIn(lines, 1, lines.length, fenced);
  const canonical = criteriaLabelName(blocks, target.label);
  const emptyCanonical = blocks.find(({ label, text }) => isCanonicalCriteriaLabel(label) && text === "");
  if (emptyCanonical && blocks.some(({ label, line, text }) => line > emptyCanonical.line && isCriteriaSupplement(label) && text !== "")) {
    const merged = mergeNearbyCriteria(lines, offset);
    const usable = "edit" in merged && merged.edit?.canonical ? merged.edit.removals.find(({ reason }) => reason === "merged") : undefined;
    if (usable) {
      const at = usable.line + offset;
      return { line: at, message: `merge **${usable.label}** into the empty **${canonical}**; preview with issuemd sync ${LEDGER} --merge-nearby --ids ${target.id} --dry-run` };
    }
  }
  const eligible = repair?.eligible;
  if (eligible) {
    const block = blocks.find(({ line }) => line + offset === eligible.line);
    if (block && blockHasListItems(block)) return {
      line: eligible.line,
      message: `rename **${eligible.label}** to **${canonical}** if this block contains acceptance criteria (preview with ${criteriaLabelRepairCommand(target.id)})`,
    };
  }
  if (repair && repair.reason === "multiple nearby criteria labels need review") {
    const locations = repair.candidates.map(({ line, label }) => `L${line} **${label}**`).join(", ");
    return { line: repair.candidates[0]!.line,
      message: `Competing criteria at ${locations}; reconcile these blocks in a body copy, then preview replacing it with issuemd body ${LEDGER} ${target.id} --body-file PATH --dry-run` };
  }
  const likely = blocks.find(({ label }) => !isCanonicalCriteriaLabel(label) && !historicalCriteriaLabel(label) &&
    (label.includes(LEXICON.criteriaWord) || CRITERIA_SYNONYMS.includes(label)) && !sentenceShaped(label));
  if (likely) {
    const at = likely.line + offset;
    return { line: at, message: `review **${likely.label}** and write current **${canonical}** explicitly; no automatic rename was proven` };
  }
  const historical = blocks.find(({ label, text }) => historicalCriteriaLabel(label) && text !== "");
  if (historical) {
    const at = historical.line + offset;
    return { line: at, message: `**${historical.label}** is historical; add current **${canonical}** without renaming the history` };
  }
}

/**
 * A known label word written as plain text on its own line, directly above a
 * list. Authors generate bodies from scripts and forget the bold markers;
 * `close` then refuses with no line to look at (dogfood #185). Shared by the
 * write verbs, W261 and the close refusal so all three name the same line.
 */
const BARE_LABEL_WORDS = new Set(Object.values(VOCABULARIES).flatMap((v) => [v.criteria, v.columns.criteria, v.symptom, v.rootCause, v.expected]));
const BARE_LIST_ITEM = /^[ \t]*(?:\d{1,9}[.)]|[-*+])[ \t]+\S/u;
export function bareLabelHint(lines: string[], offset = 0): { line: number; label: string } | undefined {
  const fenced = bodyFences(lines);
  const visibility = bodyVisibility(lines, fenced);
  for (let index = 0; index < lines.length; index++) {
    if (fenced[index] || visibility.hidden[index]) continue;
    const text = visibility.text[index]!.trim();
    if (!BARE_LABEL_WORDS.has(text)) continue;
    let next = index + 1;
    while (next < lines.length && (visibility.hidden[next] || visibility.text[next]!.trim() === "")) next++;
    if (next < lines.length && !fenced[next] && BARE_LIST_ITEM.test(visibility.text[next]!)) {
      return { line: index + 1 + offset, label: text };
    }
  }
  return undefined;
}

/**
 * A visible line that starts like the criteria label (`**验收判据…`) but is not
 * read as a label, e.g. `**验收判据**（全局）说明文字`. W261 names it instead of
 * only saying the criteria are missing (round 39 §4.6, #239).
 */
const CRITERIA_LABEL_OPEN = new RegExp(String.raw`^ {0,3}\*\*(${bothSpellings((v) => v.criteria)})`, "u");
function unreadableCriteriaLabelHint(
  lines: string[],
  offset = 0,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
): { line: number; message: string } | undefined {
  let blocks: LabelBlock[] | undefined;
  for (let index = 0; index < lines.length; index++) {
    if (fenced[index] || visibility.hidden[index]) continue;
    const text = visibility.text[index]!;
    const opened = CRITERIA_LABEL_OPEN.exec(text);
    if (!opened) continue;
    blocks ??= labelBlocksIn(lines, 1, lines.length, fenced, visibility);
    const line = index + 1;
    // A label, or content of another criteria block (round 39 §12 item 6):
    // either way the reader did read it.
    if (blocks.some((block) => block.line === line ||
      (isCriteriaLabel(block.label) && line > block.line && line < block.line + block.lines.length))) continue;
    const at = line + offset;
    return { line: at, message: `'${text.trim()}' is not read as a label; write ${labelLine(criteriaVocabulary(opened[1]!) ?? ledgerVocabulary(lines), opened[1]!)} and put the text after the colon` };
  }
  return undefined;
}

/**
 * The one W261 hint shared by `check`, the write receipts and the `close`
 * refusal, so all three name the same line (dogfood #178). When an alias
 * block can be renamed mechanically, that hint leads and an unreadable
 * `**验收判据…` line is mentioned second; otherwise the unreadable line leads.
 */
export function missingCriteriaHint(
  lines: string[],
  offset = 0,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
  target: { file: string; id: string; label?: string } = { file: "FILE", id: "ID" },
): { line: number; message: string; unreadable?: { line: number; message: string } } | undefined {
  const unreadable = unreadableCriteriaLabelHint(lines, offset, fenced, visibility);
  // Reuse the alias repair's eligibility rather than offering a command
  // from a substring match (which can be history or prose).
  const repair = criteriaAliasRepair(lines, offset, fenced);
  let label = criteriaLabelHint(lines, offset, fenced, repair, target);
  if (repair?.qualified) {
    label = { line: repair.qualified.line, message: `${relabelAdvice(target.id, repair.qualified.label, target.label ?? ledgerVocabulary(lines).criteria)}` };
  }
  if (!unreadable) return label;
  if (label && (repair?.eligible || repair?.qualified)) {
    return { line: label.line, message: `${label.message}; also L${unreadable.line}: ${unreadable.message}`, unreadable };
  }
  return { ...unreadable, unreadable };
}

/** Preview the repair on the issue that needs it. */
export function criteriaLabelRepairCommand(id: string): string {
  return `issuemd sync ${LEDGER} --criteria-labels --ids ${id} --dry-run`;
}

/** `issuemd body FILE ID --relabel "LABEL" --to 验收判据`, quoted for a shell. */
function relabelCommand(id: string, label: string, to: string): string {
  return `issuemd body ${LEDGER} ${id} --relabel "${label.replace(/(["\\$`])/g, "\\$1")}" --to ${/^[\p{L}\p{N}_-]+$/u.test(to) ? to : shellQuote(to)}`;
}

/** The one sentence `check`, the write receipts and `sync --criteria-labels` share for a qualified criteria label. */
export function relabelAdvice(id: string, label: string, to: string): string {
  const qualifier = label.slice(label.search(/[（(]/));
  return `preview with ${relabelCommand(id, label, to)} --dry-run, then run its next command (the qualifier ${qualifier} is dropped)`;
}

/** Whole-word synonyms authors use for 验收判据; renamed like 判据 aliases (dogfood #104). */
const CRITERIA_SYNONYMS: readonly string[] = LEXICON.criteriaSynonyms;

export const historicalCriteriaLabel = (label: string) => isCriteriaAtCloseLabel(label) || LEXICON.historicalCriteria.test(label);

function isCriteriaAlias(label: string): boolean {
  if (historicalCriteriaLabel(label)) return false;
  return label === LEXICON.criteriaWord || CRITERIA_SYNONYMS.includes(label) || label.endsWith(LEXICON.criteriaAliasSuffix) || LEXICON.criteriaAliasPrefixes.some((prefix) => label.startsWith(prefix));
}

type CriteriaAliasRepair = {
  candidates: { label: string; line: number }[];
  eligible?: { label: string; line: number };
  reason?: string;
  canonical?: string;
  /** The only blocker is a qualifier outside the bold label; `body --relabel` renames it. */
  qualified?: { label: string; line: number };
};

/** Share the exact automatic-rename eligibility used by `sync --criteria-labels`. */
export function criteriaAliasRepair(lines: string[], offset = 0, fenced = bodyFences(lines)): CriteriaAliasRepair | undefined {
  const labels = [...bodyLabels(lines, 1, lines.length, fenced)];
  const canonical = labels.find(({ label }) => isCanonicalCriteriaLabel(label));
  const aliases = labels.filter(({ label }) => !isCanonicalCriteriaLabel(label) && isCriteriaAlias(label));
  const relevant = (canonical ? aliases.filter(({ line }) => line > canonical.line) : aliases)
    .filter(({ label, line }) => {
      // A pure pointer is never a rename candidate: renaming `判据（不变）`
      // would manufacture `同上。` as the acceptance criteria.
      const block = labelBlock(lines, line, lines.length, label, fenced);
      return !(block && isCriteriaPointerBlock(block));
    });
  if (relevant.length === 0) return undefined;
  const candidates = relevant.map(({ label, line }) => ({ label, line: line + offset }));
  if (canonical) return { candidates, canonical: canonical.label, reason: `a canonical **${canonical.label}** label already exists` };
  const nonEmpty = relevant.filter(({ label, line }) => {
    const block = labelBlock(lines, line, lines.length, label, fenced);
    return !!block && blockHasVisibleContent(block.lines) && !!block.text.trim();
  });
  if (nonEmpty.length > 1) return { candidates, reason: "multiple nearby criteria labels need review" };
  if (nonEmpty.length === 0) return { candidates, reason: "all nearby criteria labels are empty" };
  const eligible = nonEmpty[0]!;
  const visibility = bodyVisibility(lines, fenced);
  // The reader can treat a second colonless heading as part of this block.
  // Recognize it before suggesting any spelling's promotion to canonical.
  const own = labelBlock(lines, eligible.line, lines.length, eligible.label, fenced, visibility);
  const competing = own?.lines.slice(1).flatMap((_, index) => {
    const at = eligible.line + index;
    if (fenced[at] || visibility.hidden[at]) return [];
    const head = qualifiedLabelLine(visibility.text[at]!, true);
    return head && isCriteriaLabel(head.label) ? [{ label: head.label, line: at + 1 + offset }] : [];
  }) ?? [];
  if (competing.length > 0) return { candidates: [...candidates, ...competing], reason: "multiple nearby criteria labels need review" };
  if (qualifiedLabelLine(visibility.text[eligible.line - 1]!, true)) {
    if (!blockHasListItems(own)) return { candidates, reason: "the qualified label has no list items" };
    return {
      candidates, reason: "a qualifier outside the bold label needs manual review",
      qualified: { label: eligible.label, line: eligible.line + offset },
    };
  }
  return { candidates, eligible: { label: eligible.label, line: eligible.line + offset } };
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const LIST_ITEM_ANY_EDIT = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;
type ListMarker = { ordered: boolean; number?: bigint };
function listMarker(line: string): ListMarker | undefined {
  const match = /^[ \t]*([-*+]|\d+[.)])[ \t]+\S/.exec(line);
  if (!match) return undefined;
  const token = match[1]!;
  return /^\d/.test(token) ? { ordered: true, number: BigInt(token.slice(0, -1)) } : { ordered: false };
}

/** A review/boundary section heading, not a criteria item that got cut off. */
function isReviewSectionLabel(label: string): boolean {
  const text = labelName(label);
  // A label that can name criteria is a boundary, not a review heading.
  if (/判据|判定标准|完成标准|验收标准|必须满足/.test(text)) return false;
  if (/^(?:注意|提醒|重要提示|警告)[：:]/.test(text) && /[。！？.!?]$/.test(text)) return true;
  let bare = text;
  for (;;) {
    const next = bare.replace(/[ \t]*[（(][^（）()]*[）)][ \t]*$/u, "").trim();
    if (next === bare) break;
    bare = next;
  }
  if (/[？?]$/.test(bare)) return true;
  return /^(?:第[一二三四五六七八九十百千\d]+轮|本轮|下一轮)/.test(text) ||
    /(?:复测|复核|核对|实测|边界|非目标|复测记录|复核记录|追加现场|相邻项|风险点|代码锚点|证据文件)$/.test(bare);
}

/** Whether a later list item continues `earlier` rather than starting a new list. */
function continuesSameList(earlier: ListMarker, later: ListMarker): boolean {
  if (earlier.ordered && later.ordered) return later.number! > earlier.number!;
  return !earlier.ordered && !later.ordered;
}

/** Whether the first list after a boundary continues the list already in the block. */
function continuesCriteriaList(blockLines: string[], blockLine: number, boundaryLine: number, visibility: BodyVisibility, fenced: boolean[]): boolean {
  let earlier: ListMarker | undefined;
  for (let index = 0; index < blockLines.length; index++) {
    const absolute = blockLine + index;
    if (fenced[absolute - 1] || visibility.hidden[absolute - 1]) continue;
    const marker = listMarker(visibility.text[absolute - 1] ?? blockLines[index]!);
    if (marker) earlier = marker;
  }
  if (!earlier) return false;
  for (let line = boundaryLine + 1; line <= visibility.text.length; line++) {
    if (fenced[line - 1] || visibility.hidden[line - 1]) continue;
    const text = visibility.text[line - 1]!;
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(text) || endsLabelBlock(text)) return false;
    const later = listMarker(text);
    if (!later) continue;
    if (earlier.ordered && later.ordered) return later.number! > earlier.number!;    return !earlier.ordered && !later.ordered;
  }
  return false;
}

type ListMargins = { startColumn: number; contentColumn: number };
function advanceColumns(text: string, start = 0): number {
  let column = start;
  for (const char of text) column = char === "\t" ? column + 4 - column % 4 : column + 1;
  return column;
}
function listItemMargins(line: string): ListMargins | undefined {
  const match = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)/.exec(line);
  if (!match) return undefined;
  const startColumn = advanceColumns(match[1]!);
  const afterMarker = advanceColumns(match[2]!, startColumn);
  return { startColumn, contentColumn: advanceColumns(match[3]!, afterMarker) };
}
function isListContinuation(line: string, margins: ListMargins[]): boolean {
  const indent = /^[ \t]+/.exec(line)?.[0];
  if (!indent) return false;
  const column = advanceColumns(indent);
  return margins.some((margin) => column >= margin.contentColumn);
}
const UNORDERED_MARKER = /^\s*[-*+]\s+/;

export type LabelBlock = {
  label: string;
  /** 1-indexed line of the `**label**` line, in the coordinates passed in. */
  line: number;
  /** The label line and everything that belongs to it, verbatim. */
  lines: string[];
  /**
   * One-line form for a table cell or JSON: paragraphs and list items are
   * joined with `；`, soft wraps with a space, unordered markers dropped.
   */
  text: string;
  /** Inline label content before flattening or whitespace normalization. */
  inline: string;
  boundary?: { line: number; sawListItem: boolean };
  ambiguousProse?: number;
  listResumes?: true;
};

/**
 * The block a `**label**` owns inside `lines[start-1..end]` (1-indexed): from
 * the label to the next label line, heading, or the end of the range. Blank
 * lines do not end it — `**验收判据**：` followed by a blank line and a list is
 * the most common way to write criteria, and what `new`'s skeleton invites.
 * Fenced lines are content (never a label or a boundary), minus the fences.
 */
export function labelBlock(
  lines: string[],
  start: number,
  end: number,
  label: string,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
): LabelBlock | undefined {
  const last = Math.min(end, lines.length);
  for (const found of bodyLabels(lines, start, last, fenced, visibility)) {
    if (found.label !== label) continue;
    return labelBlockAt(lines, found.line, last, label, fenced, visibility);
  }
  return undefined;
}

/** The block of the label at `line`, which the caller knows is a label line. */
function labelBlockAt(
  lines: string[],
  line: number,
  last: number,
  label: string,
  fenced: boolean[],
  visibility: BodyVisibility,
): LabelBlock {
  const match = parseLabelLine(visibility.text[line - 1]!, true)!;
  // Outside a criteria block a colon-less `**X**（…）` is a label and ends the
  // block; inside one it is content (round 39 §12 item 6).
  const bare = !isCriteriaLabel(label);
  let stop = line + 1;
  let boundary: LabelBlock["boundary"];
  let ambiguousProse: number | undefined;
  let lastMarker: ListMarker | undefined;
  let topColumn = Number.POSITIVE_INFINITY;
  const listMargins: ListMargins[] = [];
  // A paragraph at `look` after the list: prose, or a raw HTML block (an
  // opaque paragraph, #401). It ends the block unless a later list
  // continues the same list (ordered number increasing, or the same bullet
  // kind); a different list kind / restart is a new section.
  const endsAtParagraph = (look: number, marker: ListMarker): boolean => {
    const first = look <= last ? visibility.text[look - 1]! : undefined;
    if (first === undefined || fenced[look - 1] || LIST_ITEM.test(first) || isListContinuation(first, listMargins)) return false;
    let continues = false;
    for (let next = look + 1; next <= last; next++) {
      if (visibility.hidden[next - 1]) continue;
      const candidate = visibility.text[next - 1]!;
      if (!fenced[next - 1] && (endsLabelBlock(candidate) || /^ {0,3}#{1,6}(?:\s|$)/.test(candidate))) break;
      if (fenced[next - 1] || /^[ \t]*(?:`{3,}|~{3,})/.test(candidate) || isListContinuation(candidate, listMargins)) {
        continues = true;
        break;
      }
      const later = listMarker(candidate);
      if (later) {
        continues = continuesSameList(marker, later);
        break;
      }
    }
    if (!continues) return true;
    ambiguousProse ??= look;
    return false;
  };
  while (stop <= last) {
    const text = visibility.text[stop - 1]!;
    const hidden = visibility.hidden[stop - 1];
    const inFence = fenced[stop - 1];
    if (!inFence && !hidden) {
      if (endsLabelBlock(text, bare)) {
        boundary = { line: stop, sawListItem: listMargins.length > 0 };
        break;
      }
      if (/^ {0,3}#{1,6}(?:\s|$)/.test(text)) break;
    }
    if (isCanonicalCriteriaLabel(label) && lastMarker && !hidden && !inFence && text.trim() === "") {
      let look = stop + 1;
      while (look <= last && ((visibility.hidden[look - 1] && !visibility.html[look - 1]) || visibility.text[look - 1]!.trim() === "")) look++;
      if (look <= last && !fenced[look - 1] && !visibility.html[look - 1] && endsLabelBlock(visibility.text[look - 1]!)) {
        boundary = { line: look, sawListItem: true };
        break;
      }
      if (endsAtParagraph(look, lastMarker)) break;
    } else if (isCanonicalCriteriaLabel(label) && lastMarker && !inFence && visibility.html[stop - 1] &&
      !visibility.html[stop - 2] && visibility.text[stop - 2]!.trim() !== "" && endsAtParagraph(stop, lastMarker)) {
      // A raw HTML block right after an item, without a blank line, interrupts
      // the list too (CommonMark types 1–6).
      break;
    }
    if (!inFence && !hidden) {
      const item = listItemMargins(text);
      if (item) {
        while (listMargins.length > 0) {
          const parent = listMargins.at(-1)!;
          if (item.startColumn > parent.startColumn && item.startColumn >= parent.contentColumn) break;
          listMargins.pop();
        }
        listMargins.push(item);
      }
      const marker = listMarker(text);
      if (marker) {
        // Only the outermost list decides continuation; a nested sub-list
        // must not make the next top-level item look like a new list kind.
        if (item && item.startColumn < topColumn) {
          topColumn = item.startColumn;
          lastMarker = marker;
        } else if (item && item.startColumn === topColumn) {
          lastMarker = marker;
        } else if (!item) {
          lastMarker = marker;
        }
      }
    }
    stop++;
  }
  const own = lines.slice(line - 1, stop - 1);
  while (own.length > 1 && own.at(-1)!.trim() === "") own.pop();

  // A column-0 label proves the body scan's list margin is 0 at the block
  // start, so its fenced slice equals a fresh block scan. An indented label
  // keeps the local scan: the enclosing list's content column changes which
  // indented delimiters open a fence.
  const ownFenced = /^[^\s]/.test(visibility.text[line - 1]!)
    ? fenced.slice(line - 1, stop - 1)
    : bodyFences(own);
  const text = labelBlockText(own, label, match.rest, ownFenced, visibility, line - 1);
  // W268 and the current projection both exempt a fence when the list
  // resumes across a later label boundary.
  const listResumes = isCanonicalCriteriaLabel(label) && boundary != null && mayContainFence(own) &&
    continuesCriteriaList(own, line, boundary.line, visibility, fenced);
  return { label, line, lines: own, text, inline: match.rest, boundary, ambiguousProse, ...(listResumes ? { listResumes: true } : {}) };
}

function labelBlockText(
  lines: string[],
  label: string,
  inline: string,
  fenced: boolean[],
  visibility: BodyVisibility,
  offset = 0,
): string {
  const segments: string[] = [];
  let current: string[] = [];
  let blank = false;
  const flush = () => {
    if (current.length) segments.push(current.join(" "));
    current = [];
  };
  const first = inline.trim();
  if (first) current.push(first);
  for (let index = 1; index < lines.length; index++) {
    const raw = lines[index]!;
    if (visibility.hidden[offset + index]) continue;
    const visibleRaw = visibility.text[offset + index]!;
    if (visibleRaw.trim() === "") {
      blank = true;
      continue;
    }
    // Fence delimiters are markup; the code inside is kept, one line each.
    if (fenced[index] && /^[ \t]*(`{3,}|~{3,})/.test(raw)) {
      flush();
      blank = false;
      continue;
    }
    // A line that is this very label inside a fence is an *example* of the
    // label, not a second criteria block (dogfood #61: `close` already
    // promised this). Other bold-leading lines in the fence are content —
    // Gherkin steps (`**Given** …`) must survive (review 13).
    const fencedLabel = /^[ \t]*\*\*([^*]+)\*\*/.exec(raw);
    if (fenced[index] && fencedLabel && labelName(fencedLabel[1]!) === label) {
      flush();
      blank = false;
      continue;
    }
    if (blank || LIST_ITEM.test(visibleRaw) || fenced[index]) flush();
    blank = false;
    current.push(visibleRaw.replace(UNORDERED_MARKER, "").trim());
    if (fenced[index]) flush();
  }
  flush();
  return joinClauses(segments).replace(/[ \t]+/g, " ").trim();
}

export function labelBlocksIn(
  lines: string[],
  start = 1,
  end = lines.length,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
): LabelBlock[] {
  const blocks: LabelBlock[] = [];
  const last = Math.min(end, lines.length);
  for (const { label, line } of bodyLabels(lines, start, last, fenced, visibility)) {
    blocks.push(labelBlockAt(lines, line, last, label, fenced, visibility));
  }
  return blocks;
}

/** Whether a label block contains at least one visible list item (criteria-shaped content). */
export function blockHasListItems(block: Pick<LabelBlock, "lines"> | undefined): boolean {
  if (!block) return false;
  const fenced = bodyFences(block.lines);
  const visibility = bodyVisibility(block.lines, fenced);
  for (let index = 1; index < block.lines.length; index++) {
    if (fenced[index] || visibility.hidden[index]) continue;
    if (LIST_ITEM.test(visibility.text[index]!)) return true;
  }
  return false;
}

/** The `**验收判据**` block of a body as one line; undefined when absent or empty. */
/** `；`-join, but a part that already ends in a clause mark keeps its own. */
export function joinClauses(parts: string[]): string {
  const output: string[] = [];
  let separated = false;
  parts.forEach((part, index) => {
    if (index > 0 && !separated) {
      output.push("；");
      separated = true;
    }
    output.push(part);
    const tail = part.trimEnd().at(-1);
    if (tail !== undefined) separated = tail === "；" || tail === ";";
  });
  return output.join("");
}

/**
 * Whether a label block has anything a reader can see. A bare HTML comment
 * renders as nothing, so a block holding only comments is empty; text beside
 * a comment counts, and fenced content is visible even when it looks like a
 * comment. (The first cut flattened the block and matched greedily, which
 * swallowed `<!-- x --> 正文 <!-- y -->` — round 14 review.)
 */
function blockHasVisibleContent(own: string[]): boolean {
  const fenced = bodyFences(own);
  const first = parseLabelLine(own[0] ?? "")?.rest ?? "";
  const plain: string[] = [first];
  let fencedContent = false;
  for (let index = 1; index < own.length; index++) {
    const raw = own[index]!;
    if (fenced[index]) {
      if (!/^[ \t]*(`{3,}|~{3,})/.test(raw) && raw.trim() !== "") fencedContent = true;
      continue;
    }
    plain.push(raw);
  }
  if (fencedContent) return true;
  return withoutComments(plain.join("\n")).trim() !== "";
}

export function extractCriteria(
  bodyLines: string[],
  fenced = bodyFences(bodyLines),
  visibility = bodyVisibility(bodyLines, fenced),
): string | undefined {
  return criteriaTextFromOccurrences(criteriaOccurrences(bodyLines, 0, fenced, visibility));
}

export type CriteriaOccurrence = {
  line: number;
  label: string;
  kind: "canonical" | "supplement";
  lines: string[];
  text: string;
  inline: string;
  listResumes?: true;
  alreadyCovered?: true;
};

export function criteriaTextFromOccurrences(occurrences: CriteriaOccurrence[]): string | undefined {
  const texts: string[] = [];
  for (const occurrence of occurrences) {
    if (occurrence.kind === "canonical" && occurrence.text !== "" && !texts.includes(occurrence.text)) {
      texts.push(occurrence.text);
    }
  }
  return texts.length > 0 ? joinClauses(texts) : undefined;
}

/**
 * The opening fence (index into the block's lines) of a code fence that
 * follows the block's list without being indented into the last item, when no
 * list item comes after it. Markdown ends the list there, so the fence is a
 * separate block that may or may not be a criterion (#124 criterion 4).
 * W268 asks for review, and the current criteria projection ends there.
 * Historical extraction still reads each fenced line as its own item.
 */
function trailingFenceAfterList(
  lines: string[],
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
): number | undefined {
  let margins: ListMargins[] = [];
  let candidate: number | undefined;
  let blank = false;
  for (let index = 1; index < lines.length; index++) {
    if (visibility.hidden[index]) continue;
    const text = visibility.text[index]!;
    if (!fenced[index] && text.trim() === "") {
      blank = true;
      continue;
    }
    const afterBlank = blank;
    blank = false;
    if (fenced[index]) {
      const opening = /^[ \t]*(?:`{3,}|~{3,})/.test(text) && !fenced[index - 1];
      if (opening && candidate == null && margins.length > 0 && !isListContinuation(text, margins)) candidate = index;
      continue;
    }
    const item = listItemMargins(text);
    if (item && LIST_ITEM.test(text)) {
      // A list item after the fence means the list goes on; not trailing.
      candidate = undefined;
      // Keep parent items open, as labelBlock does, so a fence indented to a
      // parent item after a nested one still continues the list.
      while (margins.length > 0) {
        const parent = margins.at(-1)!;
        if (item.startColumn > parent.startColumn && item.startColumn >= parent.contentColumn) break;
        margins.pop();
      }
      margins.push(item);
    } else if (afterBlank && !isListContinuation(text, margins)) {
      // Prose after a blank already ended the list (ambiguousProse's case).
      margins = [];
    }
  }
  return candidate;
}

/** Project current canonical criteria while retaining the fence in the source block. */
export function currentCriteriaOccurrences(occurrences: CriteriaOccurrence[]): CriteriaOccurrence[] {
  let projected: CriteriaOccurrence[] | undefined;
  for (let index = 0; index < occurrences.length; index++) {
    const occurrence = occurrences[index]!;
    const { label, inline, lines: raw } = occurrence;
    if (occurrence.kind !== "canonical" || occurrence.listResumes || !mayContainFence(raw)) continue;
    const fenced = bodyFences(raw);
    const visibility = bodyVisibility(raw, fenced);
    const boundary = trailingFenceAfterList(raw, fenced, visibility);
    if (boundary == null) continue;
    const lines = raw.slice(0, boundary);
    // The source label can follow a multiline comment's closing marker.
    // Preserve its visible inline text when the item parser reads this slice.
    if (parseLabelLine(visibility.text[0]!)?.rest !== inline) lines[0] = `**${label}**：${inline}`;
    const text = labelBlockText(lines, label, inline, fenced, visibility);
    (projected ??= occurrences.slice())[index] = { ...occurrence, lines, text };
  }
  return projected ?? occurrences;
}

/** Split one criteria block into list items; markers are stripped, semicolons stay inside. */
export function criteriaItemsFromBlock(lines: string[]): string[] {
  const fenced = bodyFences(lines);
  const visibility = bodyVisibility(lines, fenced);
  // A fence after the list is its own block: each code line is an item, the
  // way the flat cell (LabelBlock.text) writes it, so the two agree (#124).
  const trailingFence = trailingFenceAfterList(lines, fenced, visibility);
  const first = parseLabelLine(visibility.text[0] ?? "");
  const items: string[] = [];
  let current = first?.rest.trim() ?? "";
  let blank = false;
  const flush = () => {
    const text = current.replace(/\s+/g, " ").trim();
    if (text) items.push(text);
    current = "";
  };
  for (let index = 1; index < lines.length; index++) {
    if (visibility.hidden[index]) continue;
    const text = visibility.text[index]!;
    if (trailingFence != null && index >= trailingFence && fenced[index]) {
      flush();
      if (!/^[ \t]*(?:`{3,}|~{3,})/.test(text) && text.trim() !== "") {
        current = text.trim();
        flush();
      }
      blank = false;
      continue;
    }
    if (fenced[index] && /^[ \t]*(?:`{3,}|~{3,})/.test(text)) {
      // A fence directly after a blank still illustrates the current item.
      blank = false;
      continue;
    }
    if (text.trim() === "") {
      blank = true;
      continue;
    }
    if (!fenced[index]) {
      const marker = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+(\S.*))?$/.exec(text);
      if (marker) {
        flush();
        // A bare marker (`-` or `1.`) has no text: it still ends the previous
        // item but contributes no entry of its own.
        current = marker[1] ?? "";
        blank = false;
        continue;
      }
    }
    // A blank line plus a new unindented paragraph starts another item;
    // an indented continuation (or fenced example) still belongs to this one.
    if (blank && !/^[ \t]/.test(text)) flush();
    current += (current ? " " : "") + text.trim();
    blank = false;
  }
  flush();
  return items;
}

/** Items for every distinct canonical block, in source order (additive JSON view). */
export function criteriaItemsFromOccurrences(occurrences: CriteriaOccurrence[]): string[] | undefined {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const occurrence of occurrences) {
    if (occurrence.kind !== "canonical" || occurrence.text === "" || seen.has(occurrence.text)) continue;
    seen.add(occurrence.text);
    const blockItems = criteriaItemsFromBlock(occurrence.lines);
    if (blockItems.length > 0) items.push(...blockItems);
    else if (occurrence.text !== "") items.push(occurrence.text);
  }
  return items.length ? items : undefined;
}

// Automatic rename is deliberately stricter than the set of blocks that
// require review before deleting a body.
function isCriteriaSupplement(label: string): boolean {
  if (historicalCriteriaLabel(label)) return false;
  return isCriteriaAlias(label) || /判据(?:（[^）]*）|\([^)]*\))?$/.test(label) ||
    CRITERIA_SYNONYMS.includes(label);
}

/**
 * Round 41 I2: the one comparison form for criteria text, used to tell
 * whether reopen's `**关闭时判据**` says the same as `**验收判据**`. Both
 * sides go through it: cell escapes are decoded, the inline-code wrapping
 * reopen puts around commit hashes (`` ` a1b2c3d ` ``) is undone, the text is
 * cut at newlines and `；`, list markers and `N.`/`N)` numbering are dropped,
 * whitespace is folded, and empty items go.
 */
function normalizedCriteriaAtom(text: string): string {
  return unescapeCell(text).replace(/(?<!`)(`+) (`*[0-9a-f]{7,40}`*) \1(?!`)/g, (whole, _ticks: string, content: string) =>
    hashSpans(content.replace(/`/g, " ")).length > 0 ? content : whole).replace(/\s+/g, " ").trim();
}

export function normalizedCriteriaItems(text: string): string[] {
  return text.split(/\n|；/).map((item) => normalizedCriteriaAtom(item.replace(/^\s*(?:[-*+]|\d+[.)])(?=\s|$)/, ""))).filter(Boolean);
}

export function normalizedClosedCriteriaItems(text: string): string[] {
  return criteriaItemsFromCell(text).items.map(normalizedCriteriaAtom).filter(Boolean);
}

export function closingHistoryItems(block: LabelBlock): string[] {
  return block.lines.slice(1).every((line) => line.trim() === "")
    ? normalizedClosedCriteriaItems(block.inline)
    : criteriaItemsFromBlock(block.lines).map(normalizedCriteriaAtom).filter(Boolean);
}

/** W261's next step (round 10 §3): one line inline; a list through a file. */
export const criteriaAddPreview = (file: string, id: string) =>
  `issuemd criteria ${LEDGER} ${id} --criteria 'TEXT' --dry-run (several items: --criteria-file PATH with a Markdown list such as '- item'${file === "-" ? "; FILE is the ledger path" : ""})`;

export const criteriaReplacementPreview = (file: string, id: string, closed = false) =>
  `issuemd criteria ${LEDGER} ${id} --criteria-file PATH --dry-run (${closed ? "a closed issue keeps one table cell: list items join with ；" : "use a Markdown list such as '- item' for multiple criteria"}${file === "-" ? " and FILE with the ledger path" : ""})`;

/** Render W285 and the close refusal from the same actual current label. */
export function closingCriteriaAdvice(file: string, id: string, label: string, ambiguous: boolean, historyLabel: string): string {
  const current = ambiguous ? "the current criteria blocks" : `**${label}**`;
  const read = file === "-" ? "Read the issue body from the named ledger" : `Read both with issuemd show ${LEDGER} ${id} --body-only`;
  const reconcile = ambiguous
    ? "reconcile the competing labels or boundaries before editing; alternatively preview close with an explicit closed --status and reviewed --criteria text"
    : `If ${current} is unambiguous and needs correction, preview it with ${criteriaReplacementPreview(file, id)}; otherwise reconcile competing blocks or preview close with an explicit closed --status and reviewed --criteria text`;
  return `**${historyLabel}** differs from ${current}; ${read}. Keep the history. ${reconcile}`;
}

/**
 * Round 41 H1/I2/I3: the last non-empty `**关闭时判据**` of a body (fenced
 * examples do not count) when its items differ from the canonical
 * `**验收判据**` items, both read through `normalizedCriteriaItems`. A close
 * that takes its criteria from the body would silently use 验收判据, so
 * `check` reports W285 here and `close` refuses. `line` is 1-indexed and
 * shifted by `offset`.
 */
export function closingCriteriaMismatch(bodyLines: string[], offset: number): { line: number; label: string } | undefined {
  // Cheap gate: `check` asks this for every open body.
  if (!bodyLines.some((line) => CRITERIA_AT_CLOSE_SPELLINGS.some((word) => line.includes(word)))) return undefined;
  const blocks = labelBlocksIn(bodyLines);
  const closing = blocks
    .filter(({ label }) => isCriteriaAtCloseLabel(label))
    .map((block) => ({ block, items: closingHistoryItems(block) }))
    .filter(({ items }) => items.length > 0)
    .at(-1);
  if (!closing) return undefined;
  const seen = new Set<string>();
  const canonical: string[] = [];
  for (const block of blocks) {
    if (!isCanonicalCriteriaLabel(block.label) || block.text === "" || seen.has(block.text)) continue;
    seen.add(block.text);
    canonical.push(...criteriaItemsFromBlock(block.lines).map(normalizedCriteriaAtom).filter(Boolean));
  }
  if (JSON.stringify(canonical) === JSON.stringify(closing.items)) return undefined;
  return { line: closing.block.line + offset, label: closing.block.label };
}

export function isCriteriaLabel(label: string): boolean {
  return isCanonicalCriteriaLabel(label) || isCriteriaSupplement(label);
}

const CRITERIA_POINTER_LABEL = /^(?:判据|验收判据)[（(](?:不变|同上|同\s*#\d+[a-z]?|见上文|参见上文|见前文)[）)]$/u;
const CRITERIA_POINTER_TEXT = /^(?:[^，,；;。]*[，,])?[ \t]*(?:判据)?(?:不变|未变|照旧|同上|同上所述|与上文一致|仍然成立|依旧成立|就是上面那条|见上文|参见上文|见前文)[。.!！]?$/u;

/** `**判据（不变）**` and friends point at the canonical block instead of adding one. */
function isCriteriaPointerLabel(label: string): boolean {
  return CRITERIA_POINTER_LABEL.test(labelName(label));
}

/**
 * A pointer is covered only when it has no list items and its text is wholly
 * a no-change statement. `同上，但还需离线通过。` adds a condition and stays W264.
 */
function isCriteriaPointerBlock(block: LabelBlock): boolean {
  return isCriteriaPointerLabel(block.label) && !blockHasListItems(block) && CRITERIA_POINTER_TEXT.test(block.text.trim());
}

function criteriaSourceKey(block: LabelBlock): string {
  const content = block.lines.slice(1);
  if (block.inline.trim() !== "") content.unshift(block.inline);
  const first = content.findIndex((line) => line.trim() !== "");
  return first < 0 ? "" : JSON.stringify([block.text, ...content.slice(first)]);
}

export function criteriaOccurrencesFromLabelBlocks(blocks: LabelBlock[], offset = 0): CriteriaOccurrence[] {
  const firstCanonical = blocks.findIndex(({ label }) => isCanonicalCriteriaLabel(label));
  if (firstCanonical < 0) return [];
  const canonicalSources = new Set(blocks.filter(({ label, text }) => isCanonicalCriteriaLabel(label) && text !== "").map(criteriaSourceKey));
  const occurrences: CriteriaOccurrence[] = [];
  for (let index = firstCanonical; index < blocks.length; index++) {
    const found = blocks[index]!;
    const kind = isCanonicalCriteriaLabel(found.label) ? "canonical" : "supplement";
    if (kind === "supplement" && !isCriteriaSupplement(found.label)) continue;
    if (kind === "supplement" && found.text === "") continue;
    const alreadyCovered = kind === "supplement" &&
      (canonicalSources.has(criteriaSourceKey(found)) || isCriteriaPointerBlock(found));
    occurrences.push({ line: found.line + offset, label: found.label, kind, lines: found.lines, text: found.text, inline: found.inline,
      ...(found.listResumes ? { listResumes: true } : {}),
      ...(alreadyCovered ? { alreadyCovered: true } : {}),
    });
  }
  return occurrences;
}

/** Preserve every canonical and recognized later supplement block in source order. */
export function criteriaOccurrences(
  lines: string[],
  offset = 0,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
): CriteriaOccurrence[] {
  return criteriaOccurrencesFromLabelBlocks(labelBlocksIn(lines, 1, lines.length, fenced, visibility), offset);
}

/** A bold label longer than this reads as a sentence, not a field name. */
const SENTENCE_LABEL_CHARS = 12;
/** Clause punctuation that a field name does not carry. */
const SENTENCE_PUNCTUATION = /[。！？.!?，,；;：:]/u;

/** The round-30 sentence shape: longer than a field name, or clause punctuation. */
function sentenceShaped(text: string): boolean {
  return [...text].length > SENTENCE_LABEL_CHARS || SENTENCE_PUNCTUATION.test(text);
}

/**
 * Whether a label key reads as a sentence rather than a field name (round 37
 * B4, dogfood #155). Label syntax and W268 are unchanged; this only tags the
 * key for consumers and anchors. The same shape `criteriaLabelHint` uses,
 * judged on the name without one trailing parenthetical, so a dated review
 * label like `**复核记录（2026-12-01 第三轮）**` stays a label while
 * `**第六十轮真实 team 任务实测（…）**` or `**它依赖 PATH 里有 node。**` do not.
 * Shared by the read views, anchors and compaction; the read views and
 * `--before` treat an unstamped sentence as content (round 39 §12 item 1).
 */
export function isSentenceLikeLabel(label: string): boolean {
  if (isEnglishBodyLabel(label)) return false;
  // A copy number `body --append` gives a repeated review label
  // (`复核记录（2026-12-02） 2`) is not part of the name (round 39 #252).
  const name = label.trim().replace(/[ \t]+\d+$/u, "");
  if (/[。！？.!?]$/u.test(name)) return true;
  const core = name.replace(/[ \t]*[（(][^（）()]*[）)]$/u, "").trim();
  return sentenceShaped(core === "" ? name : core);
}

/** Visible, unfenced list items of a label block: body line, indent column, marker, text. */
function blockListItems(block: LabelBlock, fenced: boolean[], visibility: BodyVisibility) {
  const items: { line: number; column: number; marker: ListMarker; text: string }[] = [];
  for (let index = 1; index < block.lines.length; index++) {
    const line = block.line + index;
    if (fenced[line - 1] || visibility.hidden[line - 1]) continue;
    const text = visibility.text[line - 1] ?? block.lines[index]!;
    const marker = listMarker(text);
    if (marker) items.push({ line, column: advanceColumns(/^[ \t]*/.exec(text)![0]), marker, text: text.trim() });
  }
  return items;
}

/**
 * A numbered criteria item that landed under a non-criteria label (round 39
 * §4.1, #241, W281): following W268's old advice to label the prose between
 * `1. 2.` and `3.` moved `3.` out of the criteria with check green. Only the
 * first non-criteria block right after the criteria run is looked at, and
 * only its first list item: an ordered item numbered last criteria item + 1.
 */
export function criteriaContinuation(
  body: string[],
  offset = 0,
  fenced = bodyFences(body),
  visibility = bodyVisibility(body, fenced),
  blocks = labelBlocksIn(body, 1, body.length, fenced, visibility),
): { label: string; line: number; text: string } | undefined {
  const firstCanonical = blocks.findIndex(({ label }) => isCanonicalCriteriaLabel(label));
  if (firstCanonical < 0) return undefined;
  let last: bigint | undefined;
  for (let index = firstCanonical; index < blocks.length; index++) {
    const block = blocks[index]!;
    if (isCriteriaLabel(block.label)) {
      // The outermost list decides the number; nested `1.` items do not.
      const items = blockListItems(block, fenced, visibility);
      const top = Math.min(...items.map(({ column }) => column));
      const final = items.filter(({ column, marker }) => column === top && marker.ordered).at(-1);
      if (final) last = final.marker.number;
      continue;
    }
    if (last != null) {
      const first = blockListItems(block, fenced, visibility)[0];
      if (first?.marker.ordered && first.marker.number === last + 1n) {
        return { label: block.label, line: first.line + offset, text: first.text };
      }
    }
    last = undefined;
  }
  return undefined;
}

type CriteriaCandidate = { line: number; firstItemLine: number; reason: "prose" | "short-label" };

/** Lists after an uncertain criteria boundary are candidates, not criteria. */
export function criteriaCandidates(
  lines: string[], offset = 0, fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced), blocks?: LabelBlock[],
): CriteriaCandidate[] {
  blocks ??= labelBlocksIn(lines, 1, lines.length, fenced, visibility);
  if (!blocks.some((block) => isCanonicalCriteriaLabel(block.label) && blockHasListItems(block))) return [];
  const candidates: CriteriaCandidate[] = [];
  for (const block of blocks) {
    if (!isCanonicalCriteriaLabel(block.label) || !blockHasListItems(block)) continue;
    let boundary: number | undefined;
    let reason: CriteriaCandidate["reason"] = "prose";
    for (let n = block.line + block.lines.length; n <= lines.length; n++) {
      const i = n - 1;
      if (fenced[i] || visibility.hidden[i]) continue;
      const text = visibility.text[i] ?? "";
      if (!text.trim()) continue;
      if (/^ {0,3}#{1,6}(?:\s|$)/.test(text) || LOST_RECORD.test(text) || visibleStamp(lines[i]!)) break;
      const label = parseLabelLine(text, true);
      if (label) {
        if (boundary != null || !/^(?:注意|提醒|重要提示|警告)[:：]?$/u.test(label.label.trim())) break;
        boundary = n;
        reason = "short-label";
        continue;
      }
      if (/^ {4,}|^\t/.test(text)) continue;
      if (/^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(text.trim())) continue;
      if (listMarker(text)) {
        if (boundary != null) candidates.push({ line: boundary + offset, firstItemLine: n + offset, reason });
        break;
      }
      boundary ??= n;
    }
  }
  return candidates;
}

export function criteriaBoundaryHints(
  lines: string[],
  offset = 0,
  fenced = bodyFences(lines),
  visibility = bodyVisibility(lines, fenced),
  blocks = labelBlocksIn(lines, 1, lines.length, fenced, visibility),
): { line: number; detail: string; numbered?: true }[] {
  const hints: { line: number; detail: string; numbered?: true }[] = [];
  for (const block of blocks) {
    if (!isCanonicalCriteriaLabel(block.label)) continue;
    if (block.ambiguousProse != null) {
      // When numbered items follow the prose, labelling the prose would move
      // them out of the criteria (#241); the hint must say so.
      const after = blockListItems(block, fenced, visibility).find(({ line }) => line > block.ambiguousProse!);
      hints.push({
        line: block.ambiguousProse + offset,
        detail: "prose between criteria and a later list or fence may be a separate section",
        ...(after?.marker.ordered ? { numbered: true as const } : {}),
      });
    }
    const boundary = block.boundary;
    if (!boundary?.sawListItem) continue;
    const boundaryText = visibility.text[boundary.line - 1]!;
    const standalone = /^ {0,3}\*\*([^*]+)\*\*[ \t]*$/.exec(boundaryText);
    if (!standalone) {
      // A bold *sentence* used as a label (`**根因 A 已验证是…**：…`) also ends
      // the block, and the items after it vanish on close with no diagnostic
      // (dogfood #155). Only a long or sentence-final-punctuated bold text is
      // treated as a sentence; short noun labels keep their documented meaning.
      const parsed = parseLabelLine(boundaryText);
      const bold = /^ {0,3}\*\*([^*]+)\*\*/.exec(boundaryText);
      if (!parsed || !bold) continue;
      const name = labelName(parsed.label);
      if (isCriteriaLabel(name) || isReviewSectionLabel(name)) continue;
      // Sentence-final punctuation in the label, a long label, or prose after
      // the colon that ends like a sentence — `**结论**：数据已失真。` is a
      // conclusion, not a field, even though the label itself is short.
      const sentence = /[。！？.!?]$/.test(bold[1]!.trim()) ||
        [...bold[1]!.trim()].length > SENTENCE_LABEL_CHARS ||
        /[。！？]$/.test(parsed.rest.trim());
      if (!sentence || !continuesCriteriaList(block.lines, block.line, boundary.line, visibility, fenced)) continue;
      hints.push({
        line: boundary.line + offset,
        detail: `bold sentence **${bold[1]}** ends the criteria block and the items after it`,
      });
      continue;
    }
    const label = labelName(standalone[1]!);
    const separateNonGoals = /^\*\*非目标\*\*[ \t]*$/.test(lines[boundary.line - 1]!) &&
      lines[boundary.line - 2]?.trim() === "";
    if (separateNonGoals || isCriteriaLabel(label)) continue;
    if (/^\*\*/.test(lines[boundary.line - 1]!) && isReviewSectionLabel(label)) continue;
    // A heading followed by a fresh list is a section, not a cut criteria list.
    // Only an item that continues the block's numbering (or another bullet
    // list) can hide criteria behind the boundary.
    if (!continuesCriteriaList(block.lines, block.line, boundary.line, visibility, fenced)) continue;
    hints.push({ line: boundary.line + offset, detail: `standalone bold label **${standalone[1]}** separates possible criteria items` });
  }
  for (const block of blocks) {
    if (!isCanonicalCriteriaLabel(block.label)) continue;
    // A fence after the list (#124 criterion 4). When the list resumes past
    // a later boundary, the fence sits inside it and that boundary's own
    // diagnostic is the one to review.
    const fence = trailingFenceAfterList(block.lines);
    if (fence != null && !block.listResumes) {
      hints.push({ line: block.line + fence + offset, detail: "code fence after the criteria list is outside the list; it may be a separate section" });
    }
  }
  if (!blocks.some((block) => isCanonicalCriteriaLabel(block.label) &&
      (LIST_ITEM.test(block.inline) || block.lines.slice(1).some((line) => LIST_ITEM.test(line))))) return hints;
  // A sentence-like boundary can precede a new list even when its marker or
  // numbering changes. Diagnose this without changing the read projection.
  for (const block of blocks) {
    if (!isCanonicalCriteriaLabel(block.label)) continue;
    const hasList = LIST_ITEM.test(block.inline) || block.lines.some((line, index) => {
      const at = block.line + index - 1;
      return !fenced[at] && !visibility.html[at] && LIST_ITEM.test(visibility.text[at] ?? line);
    });
    if (!hasList) continue;
    let sentenceLine: number | undefined;
    let sentenceIndent = 0;
    let hiddenBoundary = false;
    for (let line = block.line + block.lines.length; line <= lines.length; line++) {
      const index = line - 1;
      if (visibility.html[index]) {
        if (block.boundary?.line === line || endsLabelBlock(lines[index]!)) hiddenBoundary = true;
        continue;
      }
      if (fenced[index]) continue;
      const text = visibility.text[index] ?? "";
      if (visibility.hidden[index] && (!lines[index]!.includes("<!--") || text.trim() === "")) continue;
      if (/^ {0,3}#{1,6}(?:\s|$)/u.test(text) || LOST_RECORD.test(text)) break;
      const bold = /^ {0,3}\*\*([^*]+)\*\*(.*)$/u.exec(text);
      if (bold) {
        const name = labelName(bold[1]!);
        const rest = bold[2]!.trim();
        const standalone = rest === "";
        if (!standalone && !/^(?:[（(][^（）]*[）)])?[ \t]*[:：]/u.test(rest)) continue;
        const sentence = /[。！？.!?]$/u.test(bold[1]!.trim()) ||
          (!standalone && ([...bold[1]!.trim()].length > SENTENCE_LABEL_CHARS || /[。！？]$/u.test(rest)));
        if (isCriteriaLabel(name) || (LEXICON.stopLabels as readonly string[]).includes(name) ||
            (/^(?:\d{4}-\d{2}-\d{2}|第.+?轮|本轮|下一轮).*?(?:复核|复测|实测|核对|边界)/u.test(name) || /(?:复核|复测|实测|核对|边界)$/u.test(name)) ||
            (isReviewSectionLabel(name) && !/^(?:本轮|下一轮)/u.test(name) && !/[。！？.!?]$/u.test(name))) break;
        // Round 41 E2 (#262): a round stamp is written only by the tool on an
        // appended round's label line, so it marks a separate round, not a
        // cut criteria continuation; it stops the scan like a review label.
        // The stamp is a comment, so look for it on the raw line.
        if (visibleStamp(lines[index]!)) break;
        if (sentence) {
          if (sentenceLine == null) {
            sentenceLine = line;
            sentenceIndent = /^ */u.exec(text)?.[0].length ?? 0;
          }
          continue;
        }
        break;
      }
      const isThematic = /^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})$/u.test(text.trim());
      const indent = /^[ \t]*/u.exec(text)?.[0] ?? "";
      if ((advanceColumns(indent) >= 4 && (sentenceIndent === 0 || advanceColumns(indent) <= sentenceIndent)) || isThematic) continue;
      if (LIST_ITEM.test(text) && (sentenceLine != null || hiddenBoundary)) {
        const at = (sentenceLine ?? line) + offset;
        if (!hints.some((hint) => hint.line === at)) {
          hints.push({ line: at, detail: "a later list may contain criteria after a sentence or hidden boundary" });
        }
        break;
      }
    }
  }
  return hints;
}

function editableCriteriaBlock(body: string[], offset: number, action: "replacing" | "editing"):
  { fenced: boolean[]; blocks: LabelBlock[]; block: LabelBlock | undefined } | { error: string } {
  const fenced = bodyFences(body);
  const blocks = labelBlocksIn(body, 1, body.length, fenced);
  const canonical = blocks.filter(({ label }) => isCanonicalCriteriaLabel(label));
  const competing = blocks.filter(({ label, text }) => !isCanonicalCriteriaLabel(label) && isCriteriaLabel(label) && text !== "");
  if (canonical.length > 1 || competing.length > 0) {
    const locations = [...canonical, ...competing].map(({ line }) => `L${line + offset}`).join(", ");
    return { error: `competing criteria at ${locations}; review the body before ${action} criteria` };
  }
  const ambiguity = criteriaBoundaryHints(body, offset).at(0);
  if (ambiguity) return { error: `ambiguous criteria at L${ambiguity.line}: ${ambiguity.detail}` };
  return { fenced, blocks, block: canonical[0] };
}

const CRITERIA_LINE_PREFIX = /^ {0,3}\*\*(?:[^*]+[:：]\*\*[ \t]*|[^*]+\*\*(?:[ \t]*[:：][ \t]*)?)/;

/**
 * Replace only the demonstrably owned portion of one acceptance-criteria block.
 * `value` is either one line of inline criteria or a list block.
 */
export function editOpenCriteria(body: string[], value: string | string[], offset: number, words = bodyVocabulary(undefined)): { body: string[] } | { error: string } {
  const values = (Array.isArray(value) ? value : [value]).filter((line) => line.trim() !== "");
  if (values.length === 0) return { error: "criteria are empty" };
  const source = editableCriteriaBlock(body, offset, "replacing");
  if ("error" in source) return source;
  const { fenced, blocks, block } = source;
  let start = body.length;
  while (start > 1 && body[start - 1]!.trim() === "") start--;
  let count = 0;
  // A list block puts an empty label line first and one item per line below;
  // that is the shape `criteriaItemsFromBlock` reads back item by item and the
  // shape `close --criteria-from-body` promotes with `；` (dogfood #168/#169).
  // A single line that is itself a list item keeps the list shape too: writing
  // it inline would change how the item reads (independent review of #169).
  const listShaped = values.length > 1 || LIST_ITEM_ANY_EDIT.test(values[0]!);
  const additionLines = (labelPrefix: string): string[] => listShaped
    ? [labelPrefix, ...values]
    : [`${labelPrefix}${values[0]!.trimStart()}`];
  // Inserting a new block needs one blank separator; replacing an existing
  // block keeps the surrounding spacers untouched.
  let addition = listShaped
    ? ["", `**${words.criteria}**`, ...values]
    : ["", `**${words.criteria}**${words.colon}${words.colon === ":" ? " " : ""}${values[0]!.trimStart()}`];
  if (block) {
    start = block.line - 1;
    count = block.lines.length;
    const unsafe = block.lines.findIndex((line, index) => {
      if (/<!--|-->/.test(line) || fenced[start + index]) return true;
      if (index === 0 || line.trim() === "") return false;
      const listMarker = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/.test(line);
      const thematicBreak = /^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,})$/.test(line.trim());
      return !listMarker || thematicBreak;
    });
    if (unsafe >= 0) return { error: `unclear criteria ownership at L${block.line + offset + unsafe}; review the body before replacing criteria` };
    const prefix = CRITERIA_LINE_PREFIX.exec(block.lines[0]!)?.[0];
    if (!prefix) return { error: `cannot preserve the criteria label at L${block.line + offset}` };
    const delimiter = /[:：](?:\*\*)?[ \t]*$/.test(prefix) ? "" : isEnglishBodyLabel(block.label) ? ":" : "：";
    const templateGap = !listShaped && block.inline === "" && isEnglishBodyLabel(block.label) &&
      `${prefix}${delimiter}` === "**Acceptance criteria**:" ? " " : "";
    addition = additionLines(`${prefix}${delimiter}${templateGap}`);
  }
  const candidate = [...body.slice(0, start), ...addition, ...body.slice(start + count)];
  const after = labelBlocksIn(candidate);
  const labelAt = addition.findIndex((line) => parseLabelLine(line) != null);
  const criteriaAt = start + labelAt + 1; // 1-indexed line of the label line
  const edited = after.find(({ line }) => line === criteriaAt);
  const readBack = edited ? criteriaItemsFromBlock(edited.lines) : [];
  // The label line itself is not an item; compare against the items below it.
  const expected = criteriaItemsFromBlock(addition.slice(labelAt));
  const otherLabels = (entries: LabelBlock[]) => entries.filter(({ label }) => !isCanonicalCriteriaLabel(label)).map(({ label, inline }) => [label, inline]);
  if (!isCanonicalCriteriaLabel(edited?.label) || JSON.stringify(readBack) !== JSON.stringify(expected) ||
      JSON.stringify(otherLabels(after)) !== JSON.stringify(otherLabels(blocks))) {
    return { error: `edit would obscure content or change a label boundary at L${criteriaAt + offset}` };
  }
  return { body: candidate };
}

export type CriteriaItemMutation = { kind: "add"; text: string } |
  { kind: "set"; index: number; text: string } | { kind: "remove"; index: number };
export type CriteriaItemChange = { index: number; before?: string; after?: string };
const MAX_ORDINAL = 999_999_999;

const RAW_CRITERIA_ITEM = new RegExp(String.raw`^( {0,3})(${CRITERIA_ITEM_MARKER})([ \t]+)(\S(?:.*?\S)?)([ \t]*)$`);
const projectedItems = (blocks: LabelBlock[]) =>
  criteriaItemsFromOccurrences(currentCriteriaOccurrences(criteriaOccurrencesFromLabelBlocks(blocks))) ?? [];
const itemText = (text: string) => text.replace(/\s+/g, " ").trim();

type CriteriaItemSpan = { at: number; prefix: string; text: string; suffix: string; list: RegExpExecArray | undefined };

function criteriaItemSpans(
  body: string[], block: LabelBlock, blocks: LabelBlock[], fenced: boolean[], offset: number,
): { spans: CriteriaItemSpan[]; prior: string[] } | { error: string } {
  const start = block.line - 1;
  const unsupported = (line: number) => ({ error: `cannot prove a single-line criteria item at L${offset + line + 1}; review a whole-block replacement with --criteria-file` });
  const label = parseLabelLine(body[start]!);
  if (!label || !isCanonicalCriteriaLabel(labelName(label.label))) return unsupported(start);
  const spans: CriteriaItemSpan[] = [];
  let lastList: RegExpExecArray | undefined;
  for (let rel = 0; rel < block.lines.length; rel++) {
    const at = start + rel;
    const raw = body[at]!;
    if (fenced[at] || /<!--|-->/.test(raw)) return unsupported(at);
    if (rel === 0) {
      const inline = label.rest.trim();
      if (inline !== "") {
        const trimmed = raw.trimEnd();
        if (!trimmed.endsWith(inline)) return unsupported(at);
        spans.push({ at, prefix: trimmed.slice(0, -inline.length), text: inline, suffix: raw.slice(trimmed.length), list: undefined });
      }
      continue;
    }
    if (raw.trim() === "") continue;
    const item = RAW_CRITERIA_ITEM.exec(raw);
    if (!item || (lastList && item[1] !== lastList[1]) || /^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,})$/.test(raw.trim())) return unsupported(at);
    spans.push({ at, prefix: item[1]! + item[2]! + item[3]!, text: item[4]!, suffix: item[5]!, list: item });
    lastList = item;
  }
  const prior = projectedItems(blocks);
  if (prior.length !== spans.length || !spans.every(({ text }, at) => itemText(text) === prior[at])) return unsupported(start);
  return { spans, prior };
}

/** Append one ordered batch after a single proof of the existing physical list. */
export function editOpenCriteriaItems(body: string[], items: string[], offset: number, words = bodyVocabulary(undefined)):
  { body: string[]; changes: CriteriaItemChange[]; countBefore: number } | { error: string } {
  if (items.length === 0) return { error: "pass one or more criteria items to append" };
  const source = editableCriteriaBlock(body, offset, "editing");
  if ("error" in source) return source;
  const { block, blocks, fenced } = source;
  if (!block) {
    const added = editOpenCriteria(body, items.map((item, index) => `${index + 1}. ${item}`), offset, words);
    return "error" in added ? added : {
      body: added.body, countBefore: 0,
      changes: items.map((item, index) => ({ index: index + 1, after: itemText(item) })),
    };
  }
  const parsed = criteriaItemSpans(body, block, blocks, fenced, offset);
  if ("error" in parsed) return parsed;
  const { spans, prior } = parsed;
  const start = block.line - 1;
  const last = spans.at(-1);
  const lastList = last?.list;
  const marker = lastList?.[2] ?? "1.";
  const ordinal = /^(\d{1,9})([.)])$/.exec(marker);
  if (ordinal && lastList && Number(ordinal[1]) + items.length > MAX_ORDINAL) {
    return { error: `criteria item numbering at L${offset + last!.at + 1} cannot continue past ${MAX_ORDINAL}; review a whole-block replacement with --criteria-file` };
  }
  const numbered = !lastList || ordinal !== null;
  const firstNumber = ordinal && lastList ? Number(ordinal[1]) + 1 : 1;
  const delimiter = ordinal?.[2] ?? ".";
  const at = (last?.at ?? start) + 1;
  const additions = items.map((item, index) => `${lastList?.[1] ?? ""}${numbered ? `${firstNumber + index}${delimiter}` : marker}${lastList?.[3] ?? " "}${item}`);
  const candidate = body.slice();
  candidate.splice(at, 0, ...(lastList || body[at]?.trim() === "" ? [] : [""]), ...additions);
  const expected = [...prior, ...items.map(itemText)];
  const after = labelBlocksIn(candidate);
  const neighborBytes = (all: LabelBlock[]) => all.filter(({ label }) => !isCanonicalCriteriaLabel(label)).map(({ lines }) => lines);
  if (after.filter(({ label }) => isCanonicalCriteriaLabel(label)).length !== 1 ||
      JSON.stringify(projectedItems(after)) !== JSON.stringify(expected) ||
      JSON.stringify(neighborBytes(after)) !== JSON.stringify(neighborBytes(blocks))) {
    return { error: `item append would change a criteria boundary at L${start + offset + 1}; review a whole-block replacement` };
  }
  return { body: candidate, countBefore: prior.length,
    changes: items.map((item, index) => ({ index: prior.length + index + 1, after: itemText(item) })) };
};

/** Edit a provable physical item; use the normal read projection to verify its ordinal and boundaries. */
export function editOpenCriteriaItem(body: string[], mutation: CriteriaItemMutation, offset: number, words = bodyVocabulary(undefined)):
  { body: string[]; change: CriteriaItemChange; countBefore: number } | { error: string } {
  if (mutation.kind === "add") {
    const added = editOpenCriteriaItems(body, [mutation.text], offset, words);
    return "error" in added ? added : { body: added.body, countBefore: added.countBefore, change: added.changes[0]! };
  }
  const source = editableCriteriaBlock(body, offset, "editing");
  if ("error" in source) return source;
  const { block, blocks, fenced } = source;
  const text = mutation.kind === "remove" ? undefined : mutation.text;
  if (!block) return { error: "criteria item index out of range (no items)" };
  const start = block.line - 1;
  const parsed = criteriaItemSpans(body, block, blocks, fenced, offset);
  if ("error" in parsed) return parsed;
  const { spans, prior } = parsed;
  const index = mutation.index;
  const selected = spans[index - 1];
  const candidate = body.slice();
  const expected = prior.slice();
  if (!selected) return { error: `criteria item index ${index} is out of range (${spans.length} items)` };
  if (mutation.kind === "remove" && selected.at !== start) candidate.splice(selected.at, 1);
  else candidate[selected.at] = selected.prefix + (text ?? "") + selected.suffix;
  expected.splice(index - 1, 1, ...(text === undefined ? [] : [itemText(text)]));
  const after = labelBlocksIn(candidate);
  const neighborBytes = (all: LabelBlock[]) => all.filter(({ label }) => !isCanonicalCriteriaLabel(label)).map(({ lines }) => lines);
  if (after.filter(({ label }) => isCanonicalCriteriaLabel(label)).length !== 1 ||
      JSON.stringify(projectedItems(after)) !== JSON.stringify(expected) ||
      JSON.stringify(neighborBytes(after)) !== JSON.stringify(neighborBytes(blocks))) {
    return { error: `item edit would change a criteria boundary at L${start + offset + 1}; review a whole-block replacement` };
  }
  return { body: candidate, countBefore: prior.length, change: { index, ...(selected ? { before: prior[index - 1] } : {}),
    ...(text === undefined ? {} : { after: itemText(text) }) } };
}

// ---- controlled blocks -------------------------------------------------

export function guideBlockLines(vocabulary: Vocabulary): string[] {
  return [...vocabulary.guideRows];
}


/**
 * Locate `begin` / `end` markers, optionally only inside one section
 * (`range` is a 1-indexed inclusive line span). Markers in another section —
 * even indented inside a list item — must not count: only the section that
 * owns the block decides whether the pair is valid.
 */
export function markerPair(
  lines: string[],
  begin: string,
  end: string,
  range?: { start: number; end: number },
): { begin: number; end: number } | null {
  const fenced = fencedLines(lines);
  const lo = range ? range.start - 1 : 0;
  const hi = range ? Math.min(range.end, lines.length) : lines.length;
  const indexes = (needle: string) => {
    const out: number[] = [];
    for (let index = Math.max(0, lo); index < hi; index++) {
      if (!fenced[index] && lines[index]!.trim() === needle) out.push(index);
    }
    return out;
  };
  const begins = indexes(begin);
  const ends = indexes(end);
  if (begins.length !== 1 || ends.length !== 1) return null;
  if (ends[0]! <= begins[0]!) return null;
  return { begin: begins[0]!, end: ends[0]! };
}

/**
 * Replace the lines strictly between `begin` and `end` markers. Returns the
 * input unchanged when either marker is missing or duplicated — the checker
 * reports that as E112, and a write verb should never guess.
 */
export function rewriteBlock(
  lines: string[],
  begin: string,
  end: string,
  content: string[],
  range?: { start: number; end: number },
): string[] {
  // Only real markers count. A marker pair quoted inside a fenced example in
  // the appendix must not be mistaken for the controlled block.
  const pair = markerPair(lines, begin, end, range);
  if (!pair) return lines;
  return [...lines.slice(0, pair.begin + 1), ...content, ...lines.slice(pair.end)];
}
export type NearbyMerge = {
  /** Lines to remove, 1-indexed in the `body` slice passed in (not absolute). */
  removals: { line: number; count: number; reason: "pointer" | "duplicate" | "merged"; label: string }[];
  /** Replacement line for the canonical block, when a supplement folds into it. */
  canonical?: { line: number; count: number; lines: string[] };
};

/** Assemble disjoint removals from right to left; only a removal's left separator can collapse. */
export function applyNearbyMerge(before: string[], edit: NearbyMerge, collapse = true): string[] {
  const reversed: string[] = [];
  let cursor = before.length;
  for (const { line, count } of [...edit.removals].sort((a, b) => b.line - a.line)) {
    const start = line - 1;
    while (cursor > start + count) reversed.push(before[--cursor]!);
    cursor = start;
    if (collapse && before[cursor - 1]?.trim() === "" && reversed.at(-1)?.trim() === "") cursor--;
  }
  while (cursor > 0) reversed.push(before[--cursor]!);
  const body = reversed.reverse();
  if (edit.canonical) spliceLines(body, edit.canonical.line - 1, edit.canonical.count, edit.canonical.lines);
  return body;
}

/**
 * Fold every recognized criteria supplement block into the canonical
 * `**验收判据**` block. A pointer or an identical block is dropped; a block
 * with new content is appended to the canonical block so its text stays in
 * `criteria` (dogfood #104: renaming it would only create a duplicate label).
 * Prose-shaped supplements that cannot be list items are refused — silently
 * dropping them is the exact class this round is fixing.
 */
const supplementInline = (line: string) => /^ {0,3}\*\*[^*]+\*\*(?:[ \t]*[（(][^（）()]*[）)])?[ \t]*[:：]?[ \t]*(.*)$/u.exec(stripSeqStamp(line))?.[1] ?? "";

const hasSupplementMarkup = (lines: readonly string[]) => lines.some((line, index) =>
  /<!--|-->|<\/?[A-Za-z][\w:-]*(?:\s[^>]*)?\s*\/?\s*>|^[ \t]*(`{3,}|~{3,})/u.test(index === 0 ? stripSeqStamp(line) : line) ||
  (index > 0 && /^(?: {4}|\t)\S/u.test(line)));

function supplementHasList(inline: string, block: Pick<LabelBlock, "lines"> | undefined): boolean {
  return LIST_ITEM.test(inline) || blockHasListItems(block);
}

/** A noncanonical, uncovered prose candidate; only its author can classify the intent. */
export function isProseCriteriaSupplement(occurrence: CriteriaOccurrence): boolean {
  return occurrence.kind === "supplement" && !occurrence.alreadyCovered && !isCriteriaPointerLabel(occurrence.label) &&
    !hasSupplementMarkup(occurrence.lines) &&
    !supplementHasList(occurrence.inline, occurrence) && !LIST_ITEM.test(supplementInline(occurrence.lines[0] ?? ""));
}

export function mergeNearbyCriteria(body: string[], offset = 0, blocks = labelBlocksIn(body), proveApplied = false, fallback?: string):
  { edit?: NearbyMerge; applied?: { body: string[]; blocks: LabelBlock[] } } | { error: string; line?: number } {
  const mixed = mixedCriteriaLines(blocks, offset);
  if (mixed) return { line: mixed[0]!, error: `has mixed acceptance-criteria labels at ${mixed.map((line) => `L${line}`).join(", ")}; review which block holds the criteria` };
  const canonicalBlocks = blocks.filter(({ label, text }) => isCanonicalCriteriaLabel(label) && text !== "");
  const emptyCanonicals = blocks.filter(({ label, text }) => isCanonicalCriteriaLabel(label) && text === "");
  // Two empty `**验收判据**` blocks give no single destination; merging into
  // the first would silently guess (review finding 5).
  if (emptyCanonicals.length > 1) return { error: `has more than one empty **${emptyCanonicals[0]!.label}** block; review which one should hold the criteria` };
  const emptyCanonical = emptyCanonicals[0];
  // An empty `**验收判据**` followed by a supplement list is the shape a
  // `new` skeleton leaves when the author only fills the supplement; close
  // refuses it as "no criteria" (dogfood #176). Folding the list into the
  // empty canonical is the mechanical fix; prose supplements still refuse.
  if (canonicalBlocks.length === 0 && !emptyCanonical) return { error: `has no non-empty **${criteriaLabelName([], fallback)}** block` };
  const canonical = canonicalBlocks[0] ?? emptyCanonical!;
  // A repeated canonical block (#123, round 37) folds into the first only
  // when every extra copy is a plain list under a bare label: anything else
  // (inline text, prose, markup) may be a competing version of the criteria,
  // and choosing between them is the author's call.
  const extraCanonicals = canonicalBlocks.slice(1);
  const kind = (line: string) => /^(?:([-*+])|\d{1,9}([.)]))[ \t]/u.exec(line)?.slice(1).find((part) => part != null);
  let canonicalKind: string | undefined;
  for (let i = extraCanonicals.length ? canonical.lines.length - 1 : 0; i > 0; i--) {
    const line = canonical.lines[i]!;
    if (LIST_ITEM.test(line) && !/^\s/.test(line)) { canonicalKind = kind(line); break; }
  }
  for (const extra of extraCanonicals) {
    const rest = (parseLabelLine(extra.lines[0] ?? "")?.rest ?? "").trim();
    const below = extra.lines.slice(1).filter((line) => line.trim() !== "");
    const hidden = extra.lines.some((line, index) => /<!--|-->|<\/?[A-Za-z][\w:-]*(?:\s[^>]*)?\s*\/?\s*>|^[ \t]*(`{3,}|~{3,})/u.test(index === 0 ? stripSeqStamp(line) : line) || (index > 0 && /^(?: {4}|\t)\S/u.test(line)));
    if (rest !== "" || below.length === 0 || hidden || !below.every((line) => LIST_ITEM.test(line) && !/^\s/.test(line))) {
      return { line: extra.line + offset, error: `has more than one **${canonical.label}** block; L${extra.line + offset}: **${extra.label}** is not a plain list (prose, inline text or markup); review which block holds the criteria` };
    }
    const items = extra.lines.slice(1).filter((line) => line.trim() !== "");
    const firstItem = extra.lines.findIndex((line, index) => index > 0 && LIST_ITEM.test(line));
    const lastItem = extra.lines.length - 1 - [...extra.lines].reverse().findIndex((line) => LIST_ITEM.test(line));
    if (items.length > 0 && extra.lines.slice(firstItem, lastItem + 1).some((line) => line.trim() === "")) {
      return { line: extra.line + offset, error: `has more than one **${canonical.label}** block; L${extra.line + offset}: **${extra.label}** has list paragraph spacing; review it by hand` };
    }
    // A different bullet character or ordered delimiter starts a second
    // Markdown list under the one label; that is the author's call.
    if (canonicalKind != null && items.some((line) => kind(line) !== canonicalKind)) {
      return { line: extra.line + offset, error: `has more than one **${canonical.label}** block; L${extra.line + offset}: **${extra.label}** list markers differ; merge by hand` };
    }
  }
  // W264 intentionally ignores empty supplements. A cleanup operation must
  // still inspect their raw lines before changing another block in this issue.
  for (const block of blocks) {
    if (block.line <= canonical.line || !isCriteriaSupplement(block.label) || block.text !== "") continue;
    if (block.lines.slice(1).some((line) => line.trim() !== "") || /#\d/u.test(block.label)) {
      return { line: block.line + offset, error: `L${block.line + offset}: **${block.label}** has hidden content or a reference; review it by hand` };
    }
  }
  const occurrences = criteriaOccurrencesFromLabelBlocks(blocks, offset);
  // Pointer and duplicate blocks are already covered by W264's own rules, but
  // the user ran this verb explicitly to clean them up, so they are removed
  // too — never re-added to the canonical text.
  const supplements = occurrences.filter(({ kind, line }) => kind === "supplement" && line > canonical.line + offset);
  if (supplements.length === 0 && extraCanonicals.length === 0) return { edit: { removals: [] } };

  const additions: string[] = [];
  const expectedItems: string[] = criteriaItemsFromBlock(canonical.lines);
  const removals: NearbyMerge["removals"] = [];
  // Extra canonical copies first, in document order: append their items,
  // drop exact duplicates, and continue an ordered list's numbering so the
  // flat cell does not read `1. A；2. B；1. C` (#123).
  const ORDERED = /^(\d{1,9})([.)])([ \t]+)(.*)$/u;
  const rawItem = (line: string) => line.replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/u, "");
  const itemText = (line: string) => rawItem(line).trim();
  const textOf = (item: string) => item.replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+/u, "").trim();
  const canonicalBody = canonical.lines.slice(1);
  const rawHave = new Set<string>();
  const lineTexts = new Set<string>();
  const exact = new Set(expectedItems);
  const have = new Set(expectedItems.map(textOf));
  const byLine = new Map(blocks.map((block) => [block.line, block]));
  let lastTop: string | undefined;
  const rememberLine = (line: string) => {
    if (!LIST_ITEM.test(line)) return;
    const raw = rawItem(line);
    rawHave.add(raw);
    lineTexts.add(raw.trim());
    if (!/^\s/.test(line)) lastTop = line;
  };
  for (const line of canonicalBody) rememberLine(line);
  const rememberItem = (item: string) => {
    if (exact.has(item)) return;
    exact.add(item);
    have.add(textOf(item));
    expectedItems.push(item);
  };
  const append = (lines: readonly string[]) => {
    const last = ORDERED.exec(lastTop ?? "");
    let next = last ? Number(last[1]) + 1 : undefined;
    for (const line of lines) {
      const ordered = ORDERED.exec(line);
      const rendered = ordered && last && next != null && ordered[2] === last[2]
        ? `${next++}${ordered[2]}${ordered[3]}${ordered[4]}` : line;
      additions.push(rendered);
      rememberLine(rendered);
    }
  };
  for (const extra of extraCanonicals) {
    const fresh = extra.lines.slice(1).filter((line) => line.trim() !== "" && !lineTexts.has(itemText(line)));
    if (fresh.length > 0) {
      append(fresh);
      for (const line of fresh) {
        const item = criteriaItemsFromBlock([PARSE_FRAME.criteriaHead, line])[0];
        if (item != null) rememberItem(item);
      }
    }
    removals.push({ line: extra.line, count: extra.lines.length, reason: fresh.length > 0 ? "merged" : "duplicate", label: extra.label });
  }
  // Items continuing the canonical list join it without a blank line; a
  // supplement merge below keeps its separate paragraph as before.
  const tightAdditions = additions.length;
  const canonicalHasContent = canonicalBody.some((line) => line.trim() !== "") || (parseLabelLine(canonical.lines[0] ?? "")?.rest ?? "").trim() !== "";
  for (const occurrence of supplements) {
    const labelLine = occurrence.lines[0] ?? "";
    const afterLabel = supplementInline(labelLine);
    const rawBelow = occurrence.lines.slice(1);
    const below = rawBelow.filter((line) => line.trim() !== "");
    const at = occurrence.line - offset;
    const pointerLabel = isCriteriaPointerLabel(occurrence.label);
    const sourceBlock = byLine.get(at);
    const listFree = !supplementHasList(afterLabel, sourceBlock);
    // Visibility and flattened criteria omit comments and fence markers. Never
    // delete an entire source block based only on those projections.
    // A round stamp at the end of the label line is not markup (round 38).
    if (hasSupplementMarkup(occurrence.lines)) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** contains markup or hidden content; review it by hand` };
    }
    if (!pointerLabel && /[（(].*[）)]/u.test(occurrence.label)) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** contains a label qualifier; review it by hand` };
    }
    if (/^ {0,3}\*\*[^*]+\*\*[ \t]*[（(]/u.test(labelLine)) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** contains a label qualifier; review it by hand` };
    }
    if (pointerLabel && /#\d/u.test(occurrence.label)) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** contains a reference; review it by hand` };
    }
    const pointerText = [afterLabel, ...below].map((line) => line.trim()).filter(Boolean).join(" ");
    const safePointerText = /^(?:第[一二三四五六七八九十百0-9]+轮(?:复测|重测|复核)[，,][ \t]*)?(?:判据)?(?:不变|未变|照旧|同上|同上所述|与上文一致|仍然成立|依旧成立|就是上面那条|见上文|参见上文|见前文)[。.!！]?$/u;
    const pointer = pointerLabel && listFree && !!sourceBlock && isCriteriaPointerBlock(sourceBlock) && safePointerText.test(pointerText);
    if (pointerLabel && listFree && !pointer) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** is not a safe no-change pointer; review it by hand` };
    }
    const empty = below.length === 0 && afterLabel.trim() === "";
    // An empty supplement label followed (after blanks) by a bare list means
    // the list itself is the block; removing the label folds it into the
    // canonical block. Anything else after it is stranded content, and
    // dropping the label would silently re-home it (dogfood #176).
    if (empty && occurrence.kind === "supplement" && !pointerLabel) {
      const end = (sourceBlock ? at + sourceBlock.lines.length - 1 : at);
      let look = end + 1;
      while (look <= body.length && (body[look - 1] ?? "").trim() === "") look++;
      const first = look <= body.length ? body[look - 1]! : undefined;
      if (first !== undefined && !LIST_ITEM.test(first) && !parseLabelLine(first) && !/^ {0,3}#{1,6}(?:\s|$)/.test(first)) {
        return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** is empty and the text after it is not a list; review it by hand` };
      }
    }
    const items = criteriaItemsFromBlock(occurrence.lines);
    if (!listFree && (afterLabel.trim() !== "" || !below.every((line) => LIST_ITEM.test(line)))) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** contains content outside its list; review it by hand` };
    }
    // Compare against what the merged block will hold (canonical + additions
    // so far): a second supplement repeating an earlier addition must not be
    // appended twice (review #2).
    const covered = below.length > 0 && below.every((line) => LIST_ITEM.test(line) && rawHave.has(rawItem(line)));
    const duplicate = !listFree && covered;
    const firstItem = rawBelow.findIndex((line) => LIST_ITEM.test(line));
    const lastItem = rawBelow.length - 1 - [...rawBelow].reverse().findIndex((line) => LIST_ITEM.test(line));
    if (duplicate && rawBelow.slice(firstItem, lastItem + 1).some((line) => line.trim() === "")) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** has list paragraph spacing; review it by hand` };
    }
    if (!listFree && !covered && items.length > 0 && items.every((item) => have.has(textOf(item)))) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** differs in source formatting; review it by hand` };
    }
    // `**判据（不变）**` followed by a list contradicts itself: the label says
    // the criteria did not change, but the items are not all in the canonical
    // block. Merging would duplicate them and dropping would lose them, so the
    // block is reported for review instead (orca #523).
    // With an empty canonical there is nothing for "unchanged" to contradict:
    // the list under the pointer label is the criteria (dogfood #176).
    const canonicalEmpty = have.size === 0 && additions.length === 0 && !canonicalHasContent;
    if (pointerLabel && !listFree && !covered && !canonicalEmpty) {
      const added = items.filter((item) => !have.has(textOf(item)));
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** is labelled as unchanged but adds items: ${added.join("；")}; review it by hand` };
    }
    if (pointer || empty || duplicate || (pointerLabel && covered)) {
      removals.push({ line: at, count: occurrence.lines.length, reason: pointer || empty || pointerLabel ? "pointer" : "duplicate", label: occurrence.label });
      continue;
    }
    if (below.length === 0 || !below.every((line) => LIST_ITEM.test(line))) {
      return { line: occurrence.line, error: `L${occurrence.line}: **${occurrence.label}** is prose, not a list; rewrite it as list items or close with --keep-body` };
    }
    for (const item of items) rememberItem(item);
    // Continue the ordered list and leave the merge, not the source label,
    // in charge of the separator before the first added item.
    const firstContent = rawBelow.findIndex((line) => line.trim() !== "");
    append(rawBelow.slice(firstContent));
    removals.push({ line: at, count: occurrence.lines.length, reason: "merged", label: occurrence.label });
  }

  const aboveCanonical = removals.filter(({ line }) => line < canonical.line).reduce((sum, { count }) => sum + count, 0);
  const canonicalAt = canonical.line - aboveCanonical;
  const canonicalLines = additions.length === 0
    ? undefined
    : (() => {
      const lines = [...canonical.lines];
      while (lines.length > 1 && lines.at(-1)!.trim() === "") lines.pop();
      const tight = tightAdditions === additions.length && LIST_ITEM.test(lines.at(-1) ?? "");
      lines.push(...(tight ? [] : [""]), ...additions);
      return lines;
    })();
  const edit = { removals, ...(canonicalLines ? { canonical: { line: canonicalAt, count: canonical.lines.length, lines: canonicalLines } } : {}) };
  if (!canonicalLines && !proveApplied) return { edit };
  const candidate = applyNearbyMerge(body, edit, proveApplied);
  const after = labelBlocksIn(candidate);
  const merged = after.find(({ label, line }) => isCanonicalCriteriaLabel(label) && (!proveApplied || line === canonicalAt));
  const actual = new Set(merged ? criteriaItemsFromBlock(merged.lines) : []);
  if (!expectedItems.every((item) => actual.has(item))) {
    return { line: canonicalAt + offset, error: `merging into **${canonical.label}** would drop a criterion; rewrite the supplement as list items at L${canonicalAt + offset}` };
  }
  return { edit, ...(proveApplied ? { applied: { body: candidate, blocks: after } } : {}) };
}

/**
 * `body --relabel` (round 40 §8, #216): `line` with the label name `from`
 * renamed to `to`; the colon, the text after it and a trailing round stamp stay
 * byte-identical. Only the name inside `**…**` changes; a qualified label
 * `**X**（…）` is one name, so `**X**（…）` as a whole becomes `**to**`.
 * undefined when `line` is not a label line named `from`.
 */
export function relabelLine(line: string, from: string, to: string): string | undefined {
  const body = stripSeqStamp(line);
  const tail = line.slice(body.length);
  const parsed = parseLabelLine(body, true);
  if (!parsed || labelName(parsed.label) !== from) return undefined;
  const head = /^( {0,3}\*\*)([^*]+)\*\*/.exec(body);
  if (!head) return undefined;
  const inner = head[2]!;
  const rest = body.slice(head[0].length);
  if (parsed.label.length > inner.length) {
    // `**X**（…）`: the parenthetical lies outside the bold and is part of the name.
    const parenthetical = parsed.label.slice(inner.length);
    if (!rest.startsWith(parenthetical)) return undefined;
    return `${head[1]}${to}**${rest.slice(parenthetical.length)}${tail}`;
  }
  const parts = /^(\s*)(.*?)(\s*[:：]?\s*)$/s.exec(inner);
  if (!parts || parts[2] !== from) return undefined;
  return `${head[1]}${parts[1]}${to}${parts[3]}**${rest}${tail}`;
}

/**
 * Where a new body block for `id` belongs: before the first body whose id is
 * larger, else just past the last body. Bodies must stay strictly ascending
 * (E105), so appending blindly would fail for an explicitly low `--id`.
 */
export function bodyInsertAt(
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

/**
 * Drop a 附录 that issuemd created (it holds APPENDIX_AUTO) once nothing but
 * that marker and blank lines is left in it, with the blank line before it.
 * A user's own 附录, or one with any other line, stays.
 */
export function reclaimEmptyAutoAppendix(lines: string[]): string[] {
  // The historical parse joined without a final newline, so the appendix
  // extent stopped one line short and one trailing blank survived; keep that
  // byte behavior while locating structure without a full parse.
  const appendices = archiveInventory(structuralView(lines, false)).appendices;
  const appendix = appendices[0];
  if (appendices.length !== 1 || !appendix) return lines;
  const inside = lines.slice(appendix.line_start, appendix.line_end);
  if (!inside.includes(APPENDIX_AUTO) || !inside.every((line) => line === APPENDIX_AUTO || line.trim() === "")) return lines;
  const start = lines[appendix.line_start - 2] === "" ? appendix.line_start - 1 : appendix.line_start;
  return removeLines(lines, start, appendix.line_end - start + 1);
}


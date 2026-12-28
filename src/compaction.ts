import { compatibilityFrameIdentities, frameIdentityKey, type FrameIdentities } from "./archive-file.js";
import { bothSpellings, isEnglishBodyLabel, labelLine, ledgerVocabulary, pointerLabel, VOCABULARIES, type Vocabulary } from "./vocabulary.js";
import { isCalendarDate } from "./body-manifest.js";
import { appendixBlankLines, collapseDeletionBlanks } from "./blank-lines.js";
import { createHash } from "node:crypto";
import { payloadSha, sectionFrameTitle, type Frame, type FrameInput } from "./archive-file.js";
import { closeNoteHistoryRefusal, closeNotePointerLabel, inventoryCloseNotes } from "./close-notes.js";
import { closeNoteHistoryKept } from "./close-note-protection.js";
import { locateSection, managedProblem, sectionSeamVisible, sectionStartProblem, uniqueSectionHeading, type SectionRange } from "./drop.js";
import { idText, IdSet, parseId, spanCovers, type IdSpan } from "./issue-id.js";
import { hasNonStampMarker, visibleStamp } from "./round-stamps.js";
import { contentHidden, archiveInventory, archiveMasks, inPlaceMarkers, inPlacePointerLabels, parseArchivedMarker, parseLedger, physicalSectionLayout, POINTER_LABEL_LINE } from "./ledger.js";
import { legacySectionPointers, sectionClaimants, sectionClaimInventory } from "./section-claims.js";
import { bodyBlocksFor, rowCovering } from "./document-index.js";
import { occurrenceOutOfRange } from "./label-selection.js";
import { archivedPointerLine, closeNotePointerLine } from "./record-pointer.js";
import { bodyLabels, bodyVisibility, fencedLines, isSentenceLikeLabel, labelBlock } from "./ledger-edit.js";
import { spliceLines } from "./splice-lines.js";
import { isThematicBreak, scanFences, withoutComments } from "./scan.js";
import { LEDGER } from "./cli-text.js";
import { sameLiteralVisibility } from "./markdown-blocks.js";

// Round 37 C: which bold-label blocks of an open body are review rounds
// (spec §5.1 as revised by §15.3/§15.4/§15.9). This is the only place the
// rules live; the dry-run, `--keep-latest` and `--all-open` all read them here.

type Ledger = ReturnType<typeof parseLedger>;

export type LabelClass = "round" | "stop" | "continue" | "other";
export type RoundOrder = { date?: string; round?: number };
export type RoundBlock = {
  label: string;
  /** 1-based ledger line of the round head. */
  line: number;
  /** 0-based half-open range in `ledger.lines`, trailing blank lines excluded. */
  from: number;
  to: number;
  order: RoundOrder;
  /** Non-round labels inside the block that move with it. */
  riding: string[];
  /** Why the block must not move (managed content), when it must not. */
  managed?: string;
  /** The seq stamp on the round-head line only (round 38 §9 Q1); riding lines never rank. */
  stamp?: number;
  stampDate?: string;
};

const NUMERAL = "[0-9]+|[零〇一二两三四五六七八九十百]+";
const ROUND = new RegExp(`第\\s*(${NUMERAL})\\s*轮`, "u");
const DATE = /\d{4}-\d{2}-\d{2}/u;
const DECLARED_DATE = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/gu;
const DECLARED_ROUND = new RegExp(ROUND.source, "gu");
const SEQUENCE = new RegExp(`${ROUND.source}|${DATE.source}`, "u");
const STARTS_WITH_SEQUENCE = new RegExp(`^(?:${SEQUENCE.source})`, "u");
const REVIEW = /复核|复测|复跑|补记|实测|现场验收|踩中/u;

const SKELETON = /^(?:现象|根因|期望|影响|诚实边界)/u;
const CRITERIA_FAMILY = /判据|判定|验收|完成标准|必须满足|未达成|未达标|未满足|仍未|现状|答案/u;
const DECISION_START = /^(?:结论|建议|修法|优先级|档位|范围)/u;
const DECISION_ANYWHERE = /裁定|口径/u;
const POINTER_FAMILY = /外置|外移|历史|历轮|更早/u;
const CONTINUATION = /^(?:本轮|补充|同轮)/u;

const OPEN = new Set(["（", "("]);
const CLOSE = new Set(["）", ")"]);

/**
 * §15.3 `head`: the label up to its first `：`/`:` outside parentheses. A
 * colon inside a time (`21:2x`) is not a separator.
 */
function labelHead(label: string): string {
  let depth = 0;
  for (let at = 0; at < label.length; at++) {
    const char = label[at]!;
    if (OPEN.has(char)) depth++;
    else if (CLOSE.has(char)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (char === "：" || char === ":")) {
      if (char === ":" && /\d/.test(label[at - 1] ?? "") && /[0-9x]/i.test(label[at + 1] ?? "")) continue;
      return label.slice(0, at).trim();
    }
  }
  return label.trim();
}

/** §15.3 `outer`: the head with every (nested) parenthetical removed. */
function outerText(head: string): string {
  let depth = 0;
  let out = "";
  for (const char of head) {
    if (OPEN.has(char)) depth++;
    else if (CLOSE.has(char) && depth > 0) depth--;
    else if (depth === 0) out += char;
  }
  return out.trim();
}

/**
 * Classify one label key (as `labelName` returns it). `sentence` is
 * `isSentenceLikeLabel(label)`: a sentence label is a round head only when it
 * passes the round-head test, and otherwise a stop (§5.1 rule 5).
 *
 * Order: stop families 1–4 → continuation → round head → sentence → other.
 * A sentence label that starts with 本轮/补充/同轮 is a stop, not a
 * continuation, so prose such as a pointer note stays in place.
 */
export function classifyLabel(label: string, sentence: boolean): LabelClass {
  const head = labelHead(label);
  const outer = outerText(head);
  if (SKELETON.test(outer) || isEnglishBodyLabel(outer)) return "stop";
  if (CRITERIA_FAMILY.test(outer)) return "stop";
  if (DECISION_START.test(outer) || DECISION_ANYWHERE.test(outer)) return "stop";
  // Families 1 and 4 are unchanged by §15.3: the pointer words match the whole label.
  if (POINTER_FAMILY.test(label)) return "stop";
  if (CONTINUATION.test(outer)) return sentence ? "stop" : "continue";
  if (STARTS_WITH_SEQUENCE.test(outer) || (SEQUENCE.test(head) && REVIEW.test(outer))) return "round";
  return sentence ? "stop" : "other";
}

/**
 * Round 38 §9 Q3: classify a label from its raw (visible) line. Unstamped, it
 * is `classifyLabel` as round 37 had it. Stamped, the stamp is the evidence of
 * a review write: stop families 1–4 stay stop and a continuation stays a
 * continuation, but `other` and sentence-shaped labels become round heads.
 */
export function classifyLabelLine(label: string, line: string): LabelClass {
  if (!visibleStamp(line)) return classifyLabel(label, isSentenceLikeLabel(label));
  const base = classifyLabel(label, false);
  return base === "stop" || base === "continue" ? base : "round";
}

/** The stamp fields a round block takes from its head line. */
function headStamp(line: string): Pick<RoundBlock, "stamp" | "stampDate"> {
  const stamp = visibleStamp(line);
  return stamp ? { stamp: stamp.seq, stampDate: stamp.date } : {};
}

const DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** Chinese numerals up to 一百九十九 (also 百, 一百零三, 一百十二). */
function chineseNumber(text: string): number | undefined {
  const tens = (part: string): number | undefined => {
    if (part === "") return 0;
    const at = part.indexOf("十");
    if (at < 0) return part.length === 1 ? DIGIT[part] : undefined;
    const high = part.slice(0, at);
    const low = part.slice(at + 1);
    const highValue = high === "" ? 1 : high.length === 1 ? DIGIT[high] : undefined;
    const lowValue = low === "" ? 0 : low.length === 1 ? DIGIT[low] : undefined;
    if (highValue == null || lowValue == null || highValue === 0) return;
    return highValue * 10 + lowValue;
  };
  const hundred = text.indexOf("百");
  if (hundred < 0) return text.length > 0 && !/^[零〇]/u.test(text) ? tens(text) : undefined;
  const high = text.slice(0, hundred);
  const highValue = high === "" ? 1 : high.length === 1 ? DIGIT[high] : undefined;
  if (highValue == null || highValue === 0) return;
  let rest = text.slice(hundred + 1);
  // 一百零三 = 103; a bare 一百一十 / 一百十二 keeps its tens.
  if (/^[零〇]/u.test(rest)) {
    rest = rest.slice(1);
    if (rest.length !== 1 || DIGIT[rest] == null) return;
  }
  const low = tens(rest);
  return low == null ? undefined : highValue * 100 + low;
}

/** (date, round number) from the label head; a missing part is absent. */
export function roundOrder(label: string): RoundOrder {
  const head = labelHead(label);
  const order: RoundOrder = {};
  const date = DATE.exec(head);
  if (date) order.date = date[0];
  const round = ROUND.exec(head);
  if (round) {
    const value = /^[0-9]+$/.test(round[1]!) ? Number(round[1]) : chineseNumber(round[1]!);
    if (value != null) order.round = value;
  }
  return order;
}

/**
 * §15.4 as ruled by round 39 §12 item 5: both carry a round number (a date
 * beside it does not matter), or both are dated. A date-only head and a
 * round-only head stay incomparable.
 */
export function comparable(a: RoundOrder, b: RoundOrder): boolean {
  return (a.round != null && b.round != null) || (a.date != null && b.date != null);
}

/**
 * Round 39 §4.5: an old `narrow --note` wrote its date at the start of the
 * text after the label (`**复核记录**：2026-12-02 …`). Only a date right after
 * the label's colon counts; one later in the prose is not order evidence.
 */
const NARROW_DATE = /^\s*(?:[-*+]\s+)?\*\*[^*]+\*\*[ \t]*[：:][ \t]*(\d{4}-\d{2}-\d{2})(?!\d)/u;

/**
 * Round 39 §4.5 as narrowed by the task review: only a review head noun
 * (`复核`/`复测`/`复跑`, optionally `记录`, optionally a copy number such as
 * `复核记录 2`) is a review head on its own. A label that merely contains a
 * review word (`复测结果`, `未复核项`, `踩中的坑`) is a sub-label and rides.
 */
const REVIEW_HEAD_NOUN = /^(?:复核|复测|复跑)(?:记录)?(?:\s*\d+)?$/u;
/** The label `narrow --note` recommends and wrote: `复核记录`, or `复核记录 N` on a clash. */
const NARROW_LABEL = /^复核记录(?: [1-9]\d*)?$/u;

/**
 * Round 39 §4.5: an unstamped `other` label shaped like a review head noun
 * (its head has no date or round number). Its order is the narrow date after
 * its colon when the label is the one `narrow --note` writes; else it is a
 * review head without order (`{}`). Undefined for any other label.
 */
function reviewHeadOrder(label: string, line: string): RoundOrder | undefined {
  const outer = outerText(labelHead(label));
  if (!REVIEW_HEAD_NOUN.test(outer)) return undefined;
  const date = NARROW_LABEL.test(outer) ? NARROW_DATE.exec(line) : null;
  return date ? { date: date[1]! } : {};
}

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
/** §15.10: a line of only whitespace is blank. */
const isBlank = (line: string) => line.trim() === "";
/**
 * Blank lines and thematic breaks (`---`, `* * *`) at a block's tail stay in
 * the ledger. A break counts only below a blank line (or another break): with
 * text directly above, `---` is a setext underline and belongs to the block.
 */
function isTailSeparator(lines: readonly string[], at: number): boolean {
  const line = lines[at]!;
  if (isBlank(line)) return true;
  if (!isThematicBreak(line)) return false;
  const above = lines[at - 1];
  return above !== undefined && (isBlank(above) || isThematicBreak(above));
}

function managedReason(lines: string[]): string | undefined {
  if (lines.some((line) => /\]\(#issuemd-evidence-[^)]+\)/.test(line))) return "contains a --move-evidence link";
  if (lines.some(hasNonStampMarker)) return "contains an issuemd marker";
  const fences = scanFences(lines, true);
  if (fences.unclosed) return "contains an unclosed fence";
  const prose = withoutComments(lines.filter((_, at) => !fences.fenced[at]).join("\n"));
  if (prose.includes("<!--")) return "contains an unclosed HTML comment";
  return undefined;
}

/**
 * The round blocks of open body `id`, in document order, and its stop labels.
 * A block runs from its round head to the next round head, stop label or
 * heading line (§15.9), or the end of the body. Labels before the first round
 * head belong to no block.
 */
type StopBlock = { label: string; line: number; end?: number; structural?: true; exactRiding?: string[] };
type RoundPartition = { blocks: RoundBlock[]; stops: StopBlock[]; unorderedHeads: { label: string; line: number }[]; labels: ReadonlyMap<number, string> };

// An append stamp can close a criteria continuation without proving archival
// intent. Only a recognizable review head can use it to rank an automatic move.
const RIDING_LABEL = /^(?:(?:本轮|补充|同轮)(?:实测|复核|复测|复跑|证据|记录|结果|输出)?|复核记录附件|复测结果|未复核项|踩中的坑)$/u;
const BARE_ROUND = new RegExp(`^(?:${SEQUENCE.source})$`, "u");
const recognizedRoundHead = (base: LabelClass, outer: string) => base === "round" && (REVIEW.test(outer) || BARE_ROUND.test(outer));

/** A single explicit identity from the same review heads used in archive selection. */
export function explicitReviewRoundKey(label: string): string | undefined {
  if (!recognizedRoundHead(classifyLabel(label, false), outerText(labelHead(label)))) return;
  return declaredRound({ label, order: roundOrder(label) });
}

export function roundBlocks(ledger: Ledger, id: string, stopSpans = false): RoundPartition {
  const matches = bodyBlocksFor(ledger, id);
  if (matches.length !== 1) return { blocks: [], stops: [], unorderedHeads: [], labels: new Map() };
  const body = matches[0]!;
  // Body lines after the `### Issue` heading; source index k = ledger index body.line + k.
  const source = ledger.lines.slice(body.line, body.end);
  const offset = body.line;
  const fenced = fencedLines(source, true);
  const visibility = bodyVisibility(source, fenced);

  const blocks: RoundBlock[] = [];
  const stops: StopBlock[] = [];
  let currentStop: StopBlock | undefined;
  const closeStop = (end: number) => {
    if (!currentStop) return;
    while (end > currentStop.line && isTailSeparator(ledger.lines, end - 1)) end--;
    currentStop.end = end;
    currentStop = undefined;
  };
  const unorderedHeads: { label: string; line: number }[] = [];
  let open: Omit<RoundBlock, "to" | "managed"> | undefined;
  const close = (end: number) => {
    if (!open) return;
    let to = end;
    while (to > open.from + 1 && isTailSeparator(ledger.lines, to - 1)) to--;
    const managed = managedReason(ledger.lines.slice(open.from, to));
    blocks.push({ ...open, to, ...(managed ? { managed } : {}) });
    open = undefined;
  };

  const labels = new Map<number, string>();
  for (const { label, line } of bodyLabels(source, 1, source.length, fenced, visibility)) labels.set(offset + line - 1, label);
  for (let index = 0; index < source.length; index++) {
    const at = offset + index;
    if (!fenced[index] && !visibility.hidden[index] && HEADING.test(visibility.text[index]!)) {
      close(at);
      closeStop(at);
      continue;
    }
    const label = labels.get(at);
    if (label == null) continue;
    const raw = ledger.lines[at]!;
    const base = classifyLabel(label, false);
    const outer = outerText(labelHead(label));
    const review = base === "other" ? reviewHeadOrder(label, raw) : undefined;
    const stamp = headStamp(raw);
    const recognizedRound = recognizedRoundHead(base, outer);
    const continuation = base !== "stop" && !isSentenceLikeLabel(label) && RIDING_LABEL.test(outer);
    if (continuation && currentStop?.exactRiding) {
      currentStop.exactRiding.push(label);
      continue;
    }
    closeStop(at);
    if (recognizedRound || (review && (stamp.stamp != null || review.date != null))) {
      close(at);
      open = { label, line: at + 1, from: at, order: review ?? roundOrder(label), riding: [], ...stamp };
    } else if (review) {
      close(at);
      unorderedHeads.push({ label, line: at + 1 });
    } else if (continuation) {
      open?.riding.push(label);
    } else {
      close(at);
      const structural = base !== "stop" && classifyLabelLine(label, raw) !== "stop";
      const stop: StopBlock = { label, line: at + 1, ...(structural ? { structural: true } : {}),
        ...(stopSpans && structural && stamp.stamp != null ? { exactRiding: [] } : {}) };
      stops.push(stop);
      if (stopSpans) currentStop = stop;
    }
  }
  close(offset + source.length);
  closeStop(offset + source.length);
  return { blocks, stops, unorderedHeads, labels };
}

/** The `skipped` reason of a review head with no stamp, date or round number (round 39 §4.5). */
export const REVIEW_HEAD_WITHOUT_ORDER = "review head without order";

/** Both exact blocks and automatic rounds share selection boundaries. */
export const EVIDENCE_SELECTION_VERSION = 3;

// ---- evidence runs: plan, apply, restore (spec §4.1, §5.2, §5.3, §5.6, §5.7) ----

export type EvidenceSelect = { keepLatest: number; keep: string[] } | { block: string[]; occurrence?: number };
export type PlannedRun = {
  id: string;
  /** 0-based half-open range in `ledger.lines` the two pointer lines replace. */
  from: number;
  to: number;
  blocks: RoundBlock[];
  /** `lines.slice(from, to)`, verbatim. */
  payload: string[];
  sha256: string;
  /** Set only for a byte-exact portion pointing to a previously unclaimed frame. */
  reused?: true;
  /** Another live copy was retained by this run's identity; keep it whole. */
  witnessedDuplicate?: true;
  /** The visible line and the marker line. */
  pointer: string[];
};
export type EvidencePlan = {
  id: string;
  runs: PlannedRun[];
  kept: { label: string; reason: string; roundKey?: string; group?: number }[];
  /** Reuse the same source partition when explaining the plan. */
  partition: RoundPartition;
  /** Source spans of ranked keeps, in report order, for explicit-keep no-ops. */
  retainedSpans?: { from: number; to: number }[];
  skipped: { label: string; reason: string }[];
  /** Set when `--keep-latest` cannot rank the blocks: the id moves nothing and is skipped. */
  unordered?: boolean;
  /** Logical rounds that span more than one append (#332). */
  rounds?: { key: string; blocks: number; appends: number }[];
  roundMembership?: ReadonlyMap<RoundBlock, { roundKey: string; group: number }>;
  /** An explicit round split across non-adjacent appends that the cut would divide. */
  roundSplit?: { key: string; groups: number };
  /** What ranked the rounds (`--keep-latest` plans only; a `--block` plan ranks nothing). */
  order?: OrderSource;
  /** Why the rounds could not be ranked, when `order` is `unordered`. */
  orderReason?: string;
  /** The unstamped blocks the ranking failed to order, when `unordered` is set. */
  unorderedBlocks?: RoundBlock[];
  /** Set by the `--all-open` planner when moving the runs would free these reserved ids: the id moves nothing and is skipped. */
  freed?: string[];
};
type PlanError = { error: string; code: 2 | 3 };

/**
 * Order of two comparable blocks. Round 39 §12 item 5: two round numbers
 * decide first, even when a date sits beside one of them; otherwise (§15.4)
 * date, then round, an absent part sorting first.
 */
export function compareRoundOrder(a: RoundOrder, b: RoundOrder): number {
  if (a.round != null && b.round != null) {
    if (a.round !== b.round) return a.round - b.round;
    return a.date != null && b.date != null && a.date !== b.date ? (a.date < b.date ? -1 : 1) : 0;
  }
  if (a.date !== b.date) return (a.date ?? "") < (b.date ?? "") ? -1 : 1;
  return (a.round ?? -1) - (b.round ?? -1);
}

// ---- ranking (round 38 spec §4.3 as revised by §8 R2/R12 and §9 Q1–Q2) ----

type OrderSource = "stamps" | "parsed" | "inferred-forward" | "inferred-reverse" | "unordered";
type Direction = "forward" | "reverse";
type Evidence = Direction | "conflicting" | "none";

const byPosition = (a: RoundBlock, b: RoundBlock) => a.from - b.from;

/**
 * What the comparable pairs of `blocks` say about document order (§4.3 rule
 * 2a): each pair whose parsed order agrees with document order is forward
 * evidence, each that disagrees is reverse evidence; equal pairs say nothing.
 * `total` is true when every pair is comparable (rule 2b).
 */
function legacyEvidence(blocks: readonly RoundBlock[]): { evidence: Evidence; total: boolean } {
  const sorted = [...blocks].sort(byPosition);
  let forward = 0;
  let reverse = 0;
  let total = true;
  for (let a = 0; a < sorted.length; a++) {
    for (let b = a + 1; b < sorted.length; b++) {
      if (!comparable(sorted[a]!.order, sorted[b]!.order)) {
        total = false;
        continue;
      }
      const cmp = compareRoundOrder(sorted[a]!.order, sorted[b]!.order);
      if (cmp < 0) forward++;
      else if (cmp > 0) reverse++;
    }
  }
  const evidence = forward > 0 ? (reverse > 0 ? "conflicting" : "forward") : reverse > 0 ? "reverse" : "none";
  return { evidence, total };
}

/** True when no later block of `sequence` compares before an earlier one. */
function consistent(sequence: readonly RoundBlock[]): boolean {
  for (let a = 0; a < sequence.length; a++) {
    for (let b = a + 1; b < sequence.length; b++) {
      if (compareRoundOrder(sequence[a]!.order, sequence[b]!.order) > 0) return false;
    }
  }
  return true;
}

/**
 * Oldest-first order of unstamped blocks (§4.3 rule 2): parsed order when
 * every pair is comparable (ties keep document order), else document order
 * or its reverse when every comparable pair agrees (rule 2c), else unordered.
 */
function legacyOrder(blocks: readonly RoundBlock[]): { order: Exclude<OrderSource, "stamps">; sequence: RoundBlock[]; reason?: string } {
  const sorted = [...blocks].sort(byPosition);
  const { evidence, total } = legacyEvidence(sorted);
  if (total) {
    const sequence = [...sorted].sort((a, b) => compareRoundOrder(a.order, b.order) || byPosition(a, b));
    // Round numbers and dates can disagree across three heads (a cycle); a
    // sort of a cycle is no order.
    if (consistent(sequence)) return { order: "parsed", sequence };
    return { order: "unordered", sequence: [], reason: "conflicting evidence" };
  }
  if (evidence === "forward") return { order: "inferred-forward", sequence: sorted };
  if (evidence === "reverse") return { order: "inferred-reverse", sequence: sorted.reverse() };
  return { order: "unordered", sequence: [], reason: evidence === "conflicting" ? "conflicting evidence" : "no evidence" };
}

/**
 * Direction D of an issue with stamped blocks (§9 Q2): with two or more
 * distinct stamps, where the higher stamps sit in the document; with one,
 * what the unstamped blocks' comparable pairs say. Undefined when unknown.
 */
function stampDirection(stamped: readonly RoundBlock[], evidence: Evidence): Direction | undefined {
  let direction: Direction | undefined;
  for (let index = 1; index < stamped.length; index++) {
    const delta = stamped[index]!.stamp! - stamped[index - 1]!.stamp!;
    if (delta === 0) continue;
    const next = delta > 0 ? "forward" : "reverse";
    if (direction !== undefined && direction !== next) return undefined;
    direction = next;
  }
  return direction ?? (evidence === "forward" || evidence === "reverse" ? evidence : undefined);
}

type LogicalRound = { blocks: RoundBlock[]; key?: string; appends: number; first: number; last: number };

/** A round number and its explicitly stated date must agree on every head. */
function declaredRound(block: Pick<RoundBlock, "label" | "order">): string | undefined {
  const { round, date } = block.order;
  if (round == null || round < 1 || !Number.isSafeInteger(round) || date == null || !isCalendarDate(date)) return undefined;
  const head = labelHead(block.label);
  const dates = [...head.matchAll(DECLARED_DATE)];
  if (dates.length !== 1 || dates[0]![0] !== date || [...head.matchAll(DECLARED_ROUND)].length !== 1) return undefined;
  return `round ${round}, ${date}`;
}

function logicalRounds(sorted: readonly RoundBlock[], ledgerLines?: readonly string[]): LogicalRound[] {
  const units = new Map<number, { block: RoundBlock; index: number }[]>();
  for (const [index, block] of sorted.entries()) {
    if (block.stamp == null) continue;
    const heads = units.get(block.stamp);
    if (heads) heads.push({ block, index });
    else units.set(block.stamp, [{ block, index }]);
  }
  const groups: LogicalRound[] = [];
  const adjacent = (left: number, right: number) => right === left + 1 && ledgerLines != null &&
    ledgerLines.slice(sorted[left]!.to, sorted[right]!.from).every((_, index) => isTailSeparator(ledgerLines, sorted[left]!.to + index));
  for (const [, unit] of [...units].sort(([a], [b]) => a - b)) {
    const first = unit[0]!.index, last = unit.at(-1)!.index;
    const declared = declaredRound(unit[0]!.block);
    // A mixed append remains one stamped unit. It cannot join a neighbour.
    const key = ledgerLines && declared && unit.every(({ block }, index) =>
      declaredRound(block) === declared && (index === 0 || adjacent(unit[index - 1]!.index, unit[index]!.index))) ? declared : undefined;
    const previous = groups.at(-1);
    if (key != null && previous?.key === key && (adjacent(previous.last, first) || adjacent(last, previous.first))) {
      for (const { block } of unit) previous.blocks.push(block);
      previous.first = Math.min(previous.first, first);
      previous.last = Math.max(previous.last, last);
      previous.appends++;
    } else {
      groups.push({ blocks: unit.map(({ block }) => block), key, appends: 1, first, last });
    }
  }
  return groups;
}

/**
 * Pick the `keepLatest` newest round blocks; the rest move (round 38 §4.3,
 * §8 R2/R12, §9 Q1–Q2). Stamped blocks rank by their head-line stamp, then
 * document position; blocks sharing a stamp are one unit (one append wrote
 * them), kept or moved together and counted once toward N. An unstamped block
 * can move only when it is provably older. With a known direction, it must
 * lie on the old side and have supporting date, round, or legacy evidence.
 * With one distinct stamp and unknown direction, the block needs at least
 * one piece of its own comparable evidence, and each must point older.
 * Any other unstamped block is kept `may be newer` and does not count toward
 * N; nor do `--keep` blocks. With no stamps, unstamped blocks rank by round
 * 37's parsed order or rule 2c's inference. A total order is needed only when
 * the N-th newest falls among unstamped blocks; when it cannot be had, nothing
 * moves and `order` is `unordered`.
 */
export function rankRoundBlocks(blocks: RoundBlock[], keepLatest: number, keep: ReadonlySet<string>, ledgerLines?: readonly string[], incompleteHistory = false):
  { keep: Map<RoundBlock, string>; move: RoundBlock[]; order: OrderSource; unorderedReason?: string; unorderedBlocks?: RoundBlock[]; skip?: true;
    groups?: LogicalRound[]; roundSplit?: { key: string; groups: number } } {
  const sorted = [...blocks].sort(byPosition);
  const stamped = sorted.filter((block) => block.stamp != null);
  const singleStamp = stamped.length > 0 && stamped.every((block) => block.stamp === stamped[0]!.stamp);
  // Document order comes from the stamps whenever distinct stamps are present.
  // Legacy evidence still matters for otherwise unorderable individual blocks.
  const unstamped = sorted.filter((block) => block.stamp == null);
  const historyVeto = incompleteHistory && stamped.length > 0;
  const evidence = stamped.length > 0 && !historyVeto && unstamped.length > 1 &&
    (singleStamp || unstamped.some(({ order }) => order.date == null))
    ? legacyEvidence(unstamped).evidence : "none";
  const direction = stamped.length > 0 ? stampDirection(stamped, evidence) : undefined;
  const firstStamp = stamped[0]?.from ?? 0;
  const lastStamp = stamped.at(-1)?.from ?? 0;
  let earliestDate: string | undefined;
  let earliestValidDate: string | undefined;
  let hasStampedRound = false;
  let minStampedRound = Infinity;
  let maxStampedRound = -Infinity;
  for (const { stampDate, order } of stamped) {
    if (stampDate != null) {
      if (earliestDate === undefined || stampDate < earliestDate) earliestDate = stampDate;
      if (direction === undefined && isCalendarDate(stampDate) && (earliestValidDate === undefined || stampDate < earliestValidDate)) earliestValidDate = stampDate;
    }
    if (order.round != null) {
      hasStampedRound = true;
      minStampedRound = Math.min(minStampedRound, order.round);
      maxStampedRound = Math.max(maxStampedRound, order.round);
    }
  }
  const provablyOlder = (block: RoundBlock): boolean => {
    const { date, round } = block.order;
    if (direction === undefined) {
      // Conflicting positions of distinct stamps still prevent inference.
      if (!singleStamp) return false;
      const hasRoundEvidence = round != null && hasStampedRound;
      // A non-calendar label date cannot be the only positive evidence.
      const hasDateEvidence = date != null && earliestValidDate !== undefined && isCalendarDate(date);
      if (hasRoundEvidence && round >= minStampedRound) return false;
      if (hasDateEvidence && date >= earliestValidDate!) return false;
      return hasRoundEvidence || hasDateEvidence;
    }
    if (direction === "forward" ? block.from > firstStamp : block.from < lastStamp) return false;
    // A block's own evidence that it may be newer beats the legacy direction.
    if (date != null) return date < (earliestDate ?? "9999-99-99");
    if (round != null && maxStampedRound !== -Infinity) {
      if (round > maxStampedRound) return false;
      if (round < maxStampedRound) return true;
    }
    return evidence === direction;
  };

  const kept = new Map<RoundBlock, string>();
  const moving: RoundBlock[] = [];
  const older: RoundBlock[] = [];
  const named = (block: RoundBlock) => keep.has(block.label) || block.riding.some((label) => keep.has(label));
  for (const block of unstamped) {
    // `--keep` is in addition to N and never ranks.
    if (named(block)) kept.set(block, "--keep");
    else if (historyVeto) kept.set(block, "may be newer (earlier ordering evidence is archived)");
    else if (stamped.length === 0 || provablyOlder(block)) older.push(block);
    else kept.set(block, "may be newer");
  }

  const groups = logicalRounds(sorted, ledgerLines);
  const protectedByKeep = (group: LogicalRound) => group.blocks.some(named);
  const protectedByManaged = (group: LogicalRound) => group.blocks.some((block) => block.managed != null);
  // `--keep` is in addition to N; a managed block stays in the N ranking (the
  // old units behaved the same way) but its whole group cannot move.
  const rankable = groups.filter((group) => !protectedByKeep(group));
  const latest = `latest ${keepLatest}`;
  const cut = rankable.length > keepLatest ? rankable.length - keepLatest : 0;
  const keepGroups = new Set<LogicalRound>(rankable.slice(cut));
  for (const group of groups) {
    if (protectedByKeep(group)) {
      for (const block of group.blocks) kept.set(block, named(block) ? "--keep" : "--keep (same round)");
      continue;
    }
    if (keepGroups.has(group)) {
      for (const block of group.blocks) kept.set(block, latest);
      continue;
    }
    if (protectedByManaged(group)) {
      // The managed member is reported as skipped by the planner; the rest of
      // its round stays with it rather than being half-moved.
      for (const block of group.blocks) {
        if (block.managed != null) moving.push(block);
        else kept.set(block, "same round as a managed block");
      }
      continue;
    }
    for (const block of group.blocks) moving.push(block);
  }

  // The boundary may not cut one logical round in two: same explicit round
  // number, different groups, and only some disposed to move.
  const byRound = new Map<string, LogicalRound[]>();
  for (const group of groups) {
    if (group.key == null) continue;
    const list = byRound.get(group.key);
    if (list) list.push(group);
    else byRound.set(group.key, [group]);
  }
  for (const [key, list] of byRound) {
    if (list.length < 2) continue;
    const keptOne = list.some((group) => protectedByManaged(group) || group.blocks.every((block) => kept.has(block)));
    const movingOne = list.some((group) => group.blocks.some((block) => !kept.has(block) && block.managed == null));
    if (keptOne && movingOne) {
      return { keep: new Map(), move: [], order: "unordered", skip: true, roundSplit: { key, groups: list.length } };
    }
  }

  const result = (order: OrderSource = "stamps", reason?: string) => ({
    keep: kept, move: moving.sort(byPosition), order,
    ...(reason ? { unorderedReason: reason } : {}),
    ...(groups.length ? { groups } : {}),
  });

  // The cut between groups: every group below it moves, together with every
  // unstamped block provably older than them; unstamped order is irrelevant
  // to that outcome, so the order is still `stamps` (the pre-grouping rule).
  if (rankable.length >= keepLatest) {
    for (const block of older) moving.push(block);
    return result();
  }
  // The N-th newest falls among unstamped blocks (or there are no stamps at
  // all): their own order decides which stay.
  const room = keepLatest - rankable.length;
  if (stamped.length > 0 && older.length <= room) {
    for (const block of older) kept.set(block, latest);
    return result();
  }
  const legacy = legacyOrder(older);
  if (older.length <= room) {
    for (const block of older) kept.set(block, latest);
    return result(legacy.order, legacy.reason);
  }
  if (legacy.order === "unordered") {
    return { keep: new Map(), move: [], order: "unordered", unorderedReason: legacy.reason!, unorderedBlocks: older, skip: true };
  }
  const cutLegacy = legacy.sequence.length - room;
  for (const block of legacy.sequence.slice(cutLegacy)) kept.set(block, latest);
  for (const block of legacy.sequence.slice(0, cutLegacy)) moving.push(block);
  return result(legacy.order);
}

const POINTER_LABEL = POINTER_LABEL_LINE;
const POINTER_LABEL_NAME = new RegExp(String.raw`^(?:${bothSpellings((v) => v.pointer)})(?: [1-9]\d*)?$`, "u");

/** True for an evidence pointer block's label: `外移记录` or `外移记录 k` (§4.1). */
export function isPointerLabel(label: string): boolean {
  return POINTER_LABEL_NAME.test(label);
}

type OpenBody = { id: string; start: number; end: number };

/**
 * The single body of open issue `id`, as 0-based `[start, end)` in
 * `ledger.lines` (the heading excluded). A row that holds several ids or a
 * range, or an id with more than one body, is refused: split first (§15.6).
 */
function openBody(ledger: Ledger, id: string, verb: string): OpenBody | PlanError {
  const parsed = parseId(id);
  if (!parsed || idText(parsed) !== id) return { error: `${verb}: invalid issue id ${JSON.stringify(id)}`, code: 2 };
  const covers = (span: { start: number; end: number; suffix: string }) => spanCovers(span, parsed);
  const row = rowCovering(ledger.rows.open, id);
  if (!row) return { error: `${verb}: #${id} is not an open issue`, code: 2 };
  if (row.ids.length > 1 || row.ids.some((span) => covers(span) && span.start !== span.end)) {
    return { error: `${verb}: #${id} shares open row L${row.line} with other ids; split the row first: issuemd split ${LEDGER} ${id}`, code: 2 };
  }
  const bodies = bodyBlocksFor(ledger, id);
  if (bodies.length === 0) return { error: `${verb}: #${id} has no body`, code: 2 };
  if (bodies.length > 1) {
    return { error: `${verb}: #${id} has ${bodies.length} bodies (L${bodies.map((body) => body.line).join(", L")}); split first: issuemd split ${LEDGER} ${id}`, code: 2 };
  }
  return { id, start: bodies[0]!.line, end: bodies[0]!.end };
}

/** Evidence pointer blocks of `id` in its open body: 0-based label and marker lines. */
function pointerBlocks(ledger: Ledger, body: OpenBody): { label: number; marker: number; sha16: string; k?: number }[] {
  const out: FoundPointer[] = [];
  const markers = inPlaceMarkers(ledger);
  let lo = 0, hi = markers.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (markers[mid]!.line - 1 <= body.start) lo = mid + 1;
    else hi = mid;
  }
  for (let index = lo; index < markers.length; index++) {
    const marker = markers[index]!;
    const at = marker.line - 1;
    if (at >= body.end) break;
    if (marker.kind !== "evidence" || marker.id !== body.id || marker.inKeptBody) continue;
    const labelled = inPlacePointerLabels(ledger).get(marker.line);
    const label = POINTER_LABEL.exec(ledger.lines[(labelled ?? at) - 1] ?? "");
    out.push({ label: (labelled ?? at) - 1, marker: at, sha16: marker.sha16, ...(labelled !== undefined && label ? { k: label[1] ? Number(label[1]) : 1 } : {}) });
  }
  return out;
}

/** §4.1 / C7: the visible line never names the ledger file; it always says `FILE`. */
function pointerLines(id: string, k: number, blocks: number, payload: string[], vocabulary: Vocabulary): { sha256: string; pointer: string[] } {
  const sha256 = payloadSha(payload);
  return {
    sha256,
    pointer: [
      labelLine(vocabulary, pointerLabel(vocabulary, k), vocabulary.roundsMoved(blocks, id)),
      archivedPointerLine(id, sha256.slice(0, 16), "evidence"),
    ],
  };
}

/**
 * Group moving blocks (document order) into runs: two blocks share a run when
 * only blank lines and thematic breaks lie between them. Pointer labels go to
 * the k-th run as `外移记录 k`, continuing after the body's existing pointer
 * blocks and skipping any k already in use.
 *
 * A run whose payload is identical to an earlier run of this write, or to a
 * run this body already moved (same sha256 prefix), would leave a second
 * marker with the same `(kind, key, sha16)` (W278 "keep one"): it stays in
 * the ledger and comes back in `kept`, one entry per block.
 */
function buildRuns(ledger: Ledger, body: OpenBody, moving: RoundBlock[]): { runs: PlannedRun[]; kept: { label: string; reason: string }[] } {
  const groups: RoundBlock[][] = [];
  for (const block of [...moving].sort((a, b) => a.from - b.from)) {
    const last = groups.at(-1)?.at(-1);
    const joins = last !== undefined && ledger.lines.slice(last.to, block.from).every((line) => isBlank(line) || isThematicBreak(line));
    if (joins) groups.at(-1)!.push(block);
    else groups.push([block]);
  }
  if (groups.length === 0) return { runs: [], kept: [] };
  const existing = pointerBlocks(ledger, body);
  const used = new Set(existing.flatMap((pointer) => pointer.k === undefined ? [] : [pointer.k]));
  const moved = new Map<string, { reason: string; run?: PlannedRun }>(existing.map((pointer) =>
    [pointer.sha16, { reason: `identical to the run already moved at L${pointer.marker + 1}` }]));
  const kept: { label: string; reason: string }[] = [];
  const runs: PlannedRun[] = [];
  let k = new Set(existing.map(({ label }) => label)).size;
  for (const blocks of groups) {
    const from = blocks[0]!.from;
    const to = blocks.at(-1)!.to;
    const payload = ledger.lines.slice(from, to);
    const sha16 = payloadSha(payload).slice(0, 16);
    const twin = moved.get(sha16);
    if (twin) {
      if (twin.run) twin.run.witnessedDuplicate = true;
      for (const block of blocks) kept.push({ label: block.label, reason: twin.reason });
      continue;
    }
    do k++; while (used.has(k));
    const run = { id: body.id, from, to, blocks, payload, ...pointerLines(body.id, k, blocks.length, payload, ledgerVocabulary(ledger.lines)) };
    moved.set(sha16, { run, reason: `identical to another run moved in this write (L${from + 1})` });
    runs.push(run);
  }
  return { runs, kept };
}

/**
 * Plan moving old round blocks of open issue `id` to the archive (§5.2,
 * §5.3). Code 2: bad input (unknown/closed id, merged row, stop label, N=0,
 * a --keep that is not a round head). Code 3: --block on managed content.
 * `--keep-latest` ranks with `rankRoundBlocks`; an id it cannot rank comes
 * back `unordered` with no runs.
 */
export function planEvidenceMove(ledger: Ledger, id: string, select: EvidenceSelect, batch = false): EvidencePlan | PlanError {
  const verb = "issuemd body --to-archive";
  const body = openBody(ledger, id, verb);
  if ("error" in body) return body;
  const hasKeep = "keepLatest" in select && select.keep.length > 0;
  const partition = roundBlocks(ledger, id, hasKeep || "block" in select);
  const { blocks, stops, unorderedHeads } = partition;
  const heads = () => blocks.length > 0 ? blocks.map((block) => `**${block.label}**`).join(", ") : "(none)";

  if ("keepLatest" in select) {
    const { keepLatest, keep } = select;
    if (!Number.isSafeInteger(keepLatest) || keepLatest < 1) {
      return { error: `${verb}: --keep-latest must be at least 1; to move every round use --block`, code: 2 };
    }
    if (!batch && hasKeep) {
      const visible = new Set(partition.labels.values());
      const missing = keep.find((label) => !visible.has(label));
      if (missing !== undefined) return { error: `${verb}: --keep **${missing}** is not a visible label of #${id}; round heads: ${heads()}`, code: 2 };
    }
    const keepNames = new Set(keep);
    const kept: EvidencePlan["kept"] = stops.map(({ label, structural }) => ({ label, reason: structural ? "structural label" : "stop label" }));
    // Round 39 §12 item 5: always kept, never counted toward N, named.
    const reviewSkips = unorderedHeads.map(({ label }) => ({ label, reason: REVIEW_HEAD_WITHOUT_ORDER }));
    const mixed = blocks.some(({ stamp }) => stamp != null) && blocks.some(({ stamp }) => stamp == null);
    const ranking = rankRoundBlocks(blocks, keepLatest, keepNames, ledger.lines, mixed && pointerBlocks(ledger, body).length > 0);
    if (ranking.roundSplit) {
      // One id skips with a typed reason (exit 3); `--all-open`/compact name it
      // and carry on, so a single split round cannot block a batch.
      return { id, partition, runs: [], kept, skipped: reviewSkips, roundSplit: ranking.roundSplit };
    }
    if (ranking.skip) {
      return { id, partition, runs: [], kept, skipped: reviewSkips, unordered: true, order: "unordered", orderReason: ranking.unorderedReason!, unorderedBlocks: ranking.unorderedBlocks! };
    }
    const merged = (ranking.groups ?? []).filter(({ appends }) => appends > 1);
    const membership = new Map<RoundBlock, { roundKey: string; group: number }>();
    for (const [ordinal, group] of merged.entries()) {
      for (const block of group.blocks) membership.set(block, { roundKey: group.key!, group: ordinal + 1 });
    }
    const moves = new Set(ranking.move);
    const skipped: EvidencePlan["skipped"] = [...reviewSkips];
    const moving: RoundBlock[] = [];
    for (const block of blocks) {
      const reason = ranking.keep.get(block);
      if (reason !== undefined) kept.push({ label: block.label, reason, ...membership.get(block) });
      else if (!moves.has(block)) continue;
      else if (block.managed) skipped.push({ label: block.label, reason: block.managed });
      else moving.push(block);
    }
    const built = buildRuns(ledger, body, moving);
    if (built.kept.length > 0 && ranking.groups) {
      const archived = new Set(built.runs.flatMap(({ blocks }) => blocks));
      const rounds = new Map<string, { moved: number; total: number; groups: number }>();
      for (const group of ranking.groups) {
        const key = group.key ?? `append seq ${group.blocks[0]!.stamp}`;
        const round = rounds.get(key) ?? { moved: 0, total: 0, groups: 0 };
        for (const block of group.blocks) if (archived.has(block)) round.moved++;
        round.total += group.blocks.length;
        round.groups += group.appends;
        rounds.set(key, round);
      }
      for (const [key, { moved, total, groups }] of rounds) {
        if (moved > 0 && moved < total) return { id, partition, runs: [], kept, skipped, roundSplit: { key, groups } };
      }
    }
    const retainedSpans = hasKeep && built.runs.length === 0 ? [
      ...stops.map(({ line, end }) => ({ from: line - 1, to: end ?? line })),
      ...blocks.filter((block) => ranking.keep.has(block)).map(({ from, to }) => ({ from, to })),
    ] : undefined;
    return { id, partition, runs: built.runs, kept: [...kept, ...built.kept], skipped, order: ranking.order,
      ...(retainedSpans ? { retainedSpans } : {}),
      ...(merged.length > 0 ? {
        rounds: merged.map(({ key, blocks, appends }) => ({ key: key!, blocks: blocks.length, appends })),
        roundMembership: membership,
      } : {}),
      ...(ranking.unorderedReason ? { orderReason: ranking.unorderedReason } : {}) };
  }

  const { block: wanted, occurrence } = select;
  if (wanted.length === 0) return { error: `${verb}: --block needs a label`, code: 2 };
  if (occurrence !== undefined && wanted.length !== 1) return { error: `${verb}: --occurrence applies to a single --block`, code: 2 };
  // Body lines after the heading; source index k = ledger index body.start + k.
  const source = ledger.lines.slice(body.start, body.end);
  const fenced = fencedLines(source, true);
  const visibility = bodyVisibility(source, fenced);
  const labels = [...bodyLabels(source, 1, source.length, fenced, visibility)];
  const chosen: RoundBlock[] = [];
  for (const label of wanted) {
    const hits = labels.filter((candidate) => candidate.label === label);
    if (hits.length === 0) return { error: `${verb}: no label **${label}** in #${id}; round heads: ${heads()}`, code: 2 };
    // Line-aware (§8 R4): a stamp can make a sentence label a round head, so judge each occurrence's own line.
    const isStop = (hit: { line: number }) => classifyLabelLine(label, ledger.lines[body.start + hit.line - 1]!) === "stop";
    const stopError = { error: `${verb}: **${label}** is a stop label (skeleton, criteria, decision or pointer) and never moves`, code: 2 as const };
    if (hits.every(isStop)) return stopError;
    if (hits.length > 1 && occurrence === undefined) {
      return { error: `${verb}: **${label}** appears ${hits.length} times in #${id} (L${hits.map((hit) => hit.line + body.start).join(", L")}); pass --occurrence N`, code: 2 };
    }
    const hit = hits[(occurrence ?? 1) - 1];
    if (!hit) return { error: `${verb}: ${occurrenceOutOfRange(label, id, occurrence!, hits, labels, (line) => `L${line + body.start}`)}`, code: 2 };
    if (isStop(hit)) return stopError;
    const at = body.start + hit.line - 1;
    let range = blocks.find((block) => block.from === at);
    if (!range) {
      const explicit = stops.find((stop) => stop.line === at + 1 && stop.exactRiding !== undefined);
      let to = explicit?.end ?? at + labelBlock(source, hit.line, source.length, label, fenced, visibility)!.lines.length;
      while (to > at + 1 && isTailSeparator(ledger.lines, to - 1)) to--;
      const managed = managedReason(ledger.lines.slice(at, to));
      range = { label, line: at + 1, from: at, to, order: roundOrder(label), riding: explicit?.exactRiding ?? [], ...(managed ? { managed } : {}), ...headStamp(ledger.lines[at]!) };
    }
    if (range.managed) return { error: `${verb}: **${label}** ${range.managed}; it cannot move`, code: 3 };
    if (chosen.some((other) => other.from < range.to && range.from < other.to)) {
      return { error: `${verb}: --block **${label}** overlaps another selected block`, code: 2 };
    }
    chosen.push(range);
  }
  const built = buildRuns(ledger, body, chosen);
  return { id, partition, runs: built.runs, kept: built.kept, skipped: [] };
}

/** Select the longest disjoint archived whole-block slices; all other blocks form new runs. */
export function reuseEvidenceRuns(ledger: Ledger, plans: EvidencePlan[], frames: readonly Frame[], claimed: ReadonlySet<string>): EvidencePlan[] {
  const eligible = unclaimedUniqueFrames(frames, claimed).filter((frame) => frame.kind === "evidence");
  if (!eligible.length) return plans;
  const byIssue = new Map<string, Frame[]>();
  for (const frame of eligible) {
    const previous = byIssue.get(frame.key);
    if (previous) previous.push(frame);
    else byIssue.set(frame.key, [frame]);
  }
  const existing = new Map<string, Set<string>>();
  for (const { kind, id, sha16 } of inPlaceMarkers(ledger)) {
    if (kind !== "evidence" || !byIssue.has(id)) continue;
    const known = existing.get(id) ?? new Set<string>();
    known.add(sha16);
    existing.set(id, known);
  }
  return plans.map(plan => {
    const candidates = byIssue.get(plan.id);
    if (!candidates || !plan.runs.length) return plan;
    const used = new Set(existing.get(plan.id));
    const chosen = new Set<Frame>();
    const splits: { runs: PlannedRun[]; changed: boolean }[] = [];
    for (const run of plan.runs) {
      if (run.witnessedDuplicate) { splits.push({ runs: [run], changed: false }); continue; }
      const ends = new Map(run.blocks.map(({ to }, i) => [to, i]));
      const matches = candidates.flatMap(frame => run.blocks.flatMap(({ from }, start) => {
        const end = ends.get(from + frame.payload.length);
        return end === undefined || end < start || !linesMatch(ledger.lines, from, frame.payload) ? [] : [{ start, end, frame }];
      })).sort((a, b) => b.frame.payload.length - a.frame.payload.length || a.start - b.start || a.frame.sha256.localeCompare(b.frame.sha256));
      const selected: typeof matches = [];
      for (const candidate of matches) {
        if (chosen.has(candidate.frame) || selected.some(other => other.start <= candidate.end && candidate.start <= other.end)) continue;
        chosen.add(candidate.frame);
        selected.push(candidate);
      }
      if (!selected.length) { splits.push({ runs: [run], changed: false }); continue; }
      selected.sort((a, b) => a.start - b.start);
      const make = (start: number, end: number, reused?: true): PlannedRun => {
        const blocks = run.blocks.slice(start, end + 1);
        const from = blocks[0]!.from;
        const to = blocks.at(-1)!.to;
        const payload = ledger.lines.slice(from, to);
        return { id: run.id, from, to, blocks, payload, ...pointerLines(run.id, 1, blocks.length, payload, ledgerVocabulary(ledger.lines)), ...(reused ? { reused } : {}) };
      };
      const runs: PlannedRun[] = [];
      let at = 0;
      for (const { start, end } of selected) {
        if (at < start) runs.push(make(at, start - 1));
        runs.push(make(start, end, true));
        at = end + 1;
      }
      if (at < run.blocks.length) runs.push(make(at, run.blocks.length - 1));
      splits.push({ runs, changed: true });
    }
    if (!splits.some(({ changed }) => changed)) return plan;
    const all = splits.flatMap(({ runs }) => runs);
    for (const run of all) {
      const short = run.sha256.slice(0, 16);
      if (used.has(short)) return plan;
      used.add(short);
    }
    const body = openBody(ledger, plan.id, "compact");
    if ("error" in body) return plan;
    const pointers = pointerBlocks(ledger, body);
    const numbered = new Set(pointers.flatMap(({ k }) => k === undefined ? [] : [k]));
    let k = new Set(pointers.map(({ label }) => label)).size;
    return { ...plan, runs: all.map(run => {
      do k++; while (numbered.has(k));
      return { ...run, ...pointerLines(run.id, k, run.blocks.length, run.payload, ledgerVocabulary(ledger.lines)) };
    }) };
  });
}

const linesMatch = (lines: readonly string[], from: number, payload: readonly string[]) => payload.every((line, offset) => lines[from + offset] === line);

function unclaimedUniqueFrames(frames: readonly Frame[], claimed: ReadonlySet<string>): Frame[] {
  const counts = new Map<string, Frame | null>();
  for (const frame of frames) {
    const key = `${frame.kind}\0${frame.key}\0${frame.sha256.slice(0, 16)}`;
    if (claimed.has(key)) continue;
    counts.set(key, counts.has(key) ? null : frame);
  }
  return [...counts.values()].filter((frame): frame is Frame => frame !== null);
}

/** Replace each run's range by its two pointer lines, last first so earlier indexes hold. */
export function applyEvidencePlans(lines: string[], plans: EvidencePlan[]): string[] {
  const runs = plans.flatMap((plan) => plan.runs).sort((a, b) => b.from - a.from);
  for (let at = 1; at < runs.length; at++) {
    if (runs[at]!.to > runs[at - 1]!.from) throw new Error("applyEvidencePlans: overlapping runs");
  }
  const out = [...lines];
  for (const run of runs) spliceLines(out, run.from, run.to - run.from, run.pointer);
  return out;
}

type FrameIdentity = Pick<Frame, "kind" | "key" | "sha256">;

type PointerSwap<T extends FrameIdentity = Frame> = {
  /** 0-based ledger index of the `**外移记录[ k]**` line; the marker is the next line. */
  label: number;
  marker: number;
  sha16: string;
  frame: T;
};
type EvidenceSwap = PointerSwap;

type FoundPointer = { label: number; marker: number; sha16: string; k?: number };

/** The one frame a pointer block names, or why there is none (`unlabelled`: nothing to look up); `at` prints the marker's place. */
export function matchPointer<T extends FrameIdentity>(pointer: FoundPointer, frames: readonly T[], kind: "evidence" | "section", key: string,
  label: string, at: string, index?: FrameIdentities<{ meta: T }>): { swap: PointerSwap<T> } | { problem: string; unlabelled?: true } {
  if (pointer.k === undefined) return { problem: `${kind} marker at ${at} has no **${label}** line above it`, unlabelled: true };
  const matches = index && pointer.sha16.length === 16 ? index.prefix(kind, key, pointer.sha16)
    : Array.from(new Map(frames.filter((frame) => frame.kind === kind && frame.key === key && frame.sha256.startsWith(pointer.sha16))
        .map((meta) => [meta.sha256, { meta }])).values());
  if (matches.length !== 1) {
    const what = matches.length === 0 ? "no archive frame" : `${matches.length} archive frames`;
    return { problem: `${what} for ${kind} ${key} sha256=${pointer.sha16} (${at})` };
  }
  return { swap: { label: pointer.label, marker: pointer.marker, sha16: pointer.sha16, frame: matches[0]!.meta } };
}

/**
 * Match each pointer block in document order. A missing or ambiguous frame, or
 * a marker without its label line, is code 3. Shared by evidence and section
 * restore and section reads.
 */
function matchSwaps<T extends FrameIdentity>(pointers: FoundPointer[], frames: readonly T[], kind: "evidence" | "section", key: string, verb: string,
  label: string, index?: FrameIdentities<{ meta: T }>): { swaps: PointerSwap<T>[] } | PlanError {
  const swaps: PointerSwap<T>[] = [];
  for (const pointer of pointers) {
    const found = matchPointer(pointer, frames, kind, key, label, `L${pointer.marker + 1}`, index);
    if ("problem" in found) {
      return { error: `${verb}: ${found.problem}${found.unlabelled ? "; put it back by hand (see 'issuemd check' W278)" : "; see 'issuemd check' W278"}`, code: 3 };
    }
    swaps.push(found.swap);
  }
  return { swaps };
}

/**
 * Every evidence pointer block in open issue `id`'s body, each matched to its
 * one frame `(evidence, id, sha256 prefix)`, in document order. A missing or
 * ambiguous frame, or a marker without its label line, is code 3. For
 * `--from-archive` (§5.7) and the write check; `show --archived` reads closed
 * bodies too, by the same `matchPointer` and `swappedLines`.
 */
export function evidenceSwaps(ledger: Ledger, id: string, frames: readonly Frame[], verb: string,
  index?: FrameIdentities<{ meta: Frame }>): { swaps: EvidenceSwap[] } | PlanError {
  const body = openBody(ledger, id, verb);
  if ("error" in body) return body;
  return matchSwaps(pointerBlocks(ledger, body), frames, "evidence", id, verb, ledgerVocabulary(ledger.lines).pointer, index);
}

/**
 * Marker-order restore, including the empty separator of each continuation.
 * Every line says where it was read: its index in `lines`, or in a frame's payload.
 */
export function* swappedLines<T extends Pick<Frame, "payload">>(lines: readonly string[], swaps: readonly { label: number; marker: number; frame: T }[]): Generator<{ text: string; at: number; frame?: T }> {
  let cursor = 0;
  for (const swap of [...swaps].sort((a, b) => a.marker - b.marker)) {
    const first = swap.marker === swap.label + 1;
    const start = first ? swap.label : swap.marker;
    for (; cursor < start; cursor++) yield { text: lines[cursor]!, at: cursor };
    if (!first) yield { text: "", at: swap.marker };
    for (const [at, text] of swap.frame.payload.entries()) yield { text, at, frame: swap.frame };
    cursor = swap.marker + 1;
  }
  for (; cursor < lines.length; cursor++) yield { text: lines[cursor]!, at: cursor };
}

export function applyEvidenceSwaps(lines: readonly string[], swaps: readonly PointerSwap[]): string[] {
  return Array.from(swappedLines(lines, swaps), ({ text }) => text);
}

/**
 * §5.7: put every evidence pointer block of open issue `id` back, each at its
 * own place, from the frame `(evidence, id, sha256 prefix)`. A missing or
 * ambiguous frame, or a marker without its label line, is code 3 and nothing
 * is restored.
 */
export function planEvidenceRestore(ledger: Ledger, id: string, frames: Frame[]): { lines: string[] } | PlanError {
  const found = evidenceSwaps(ledger, id, frames, "issuemd body --from-archive");
  if ("error" in found) return found;
  return { lines: applyEvidenceSwaps(ledger.lines, found.swaps) };
}

export type PointerRestoration = {
  pointerLine: number;
  payload: string[];
  extension?: { start: number; prefix: string[] };
};

type PointerRun = Pick<PlannedRun, "from" | "to" | "pointer" | "payload">;

/** Apply physical runs in one pass, keeping the exact pre-write prefix for extensions. */
export function applyPointerRuns(ledger: Ledger, lines: readonly string[], runs: readonly PointerRun[]): { candidate: string[]; restored: PointerRestoration[] } {
  const candidate: string[] = [];
  const restored: PointerRestoration[] = [];
  const labels = inPlacePointerLabels(ledger);
  let cursor = 0;
  for (const run of [...runs].sort((a, b) => a.from - b.from)) {
    if (run.from < cursor) throw new Error("applyPointerRuns: overlapping runs");
    const markerLine = run.from - 1;
    const labelLine = labels.get(markerLine);
    const oldLabel = labelLine === undefined ? undefined : lines[labelLine - 1];
    const oldMarker = parseArchivedMarker(lines[markerLine - 1] ?? "");
    const newMarker = parseArchivedMarker(run.pointer[1] ?? "");
    // Only tool-generated labels are eligible for a summary rewrite. The
    // separator is one empty logical line, not an arbitrary Markdown gap.
    const spelled = oldLabel === undefined ? undefined : Object.values(VOCABULARIES).find((v) => v.generatedPointerLine.test(oldLabel));
    const generated = spelled ? oldLabel!.match(spelled.generatedPointerLine) : null;
    let extension: PointerRestoration["extension"];
    if (generated && labelLine !== undefined && labelLine - 1 >= cursor && lines[run.from - 1] === "" && oldMarker && newMarker &&
        oldMarker.kind === newMarker.kind && oldMarker.id === newMarker.id) {
      for (; cursor < labelLine - 1; cursor++) candidate.push(lines[cursor]!);
      extension = { start: candidate.length, prefix: lines.slice(cursor, run.from) };
      candidate.push(`${generated[1]}${spelled!.colon}${spelled!.colon === ":" ? " " : ""}${spelled!.framesMoved(markerLine - labelLine + 1, generated[2]!)}`);
      for (let at = labelLine; at < markerLine; at++) candidate.push(lines[at]!);
      candidate.push(run.pointer[1]!);
    } else {
      for (; cursor < run.from; cursor++) candidate.push(lines[cursor]!);
      for (const line of run.pointer) candidate.push(line);
    }
    restored.push({ pointerLine: candidate.length, payload: run.payload, ...(extension ? { extension } : {}) });
    cursor = run.to;
  }
  for (; cursor < lines.length; cursor++) candidate.push(lines[cursor]!);
  return { candidate, restored };
}

/** Invert each newly published marker and compare the immediate pre-write lines. */
export function conservationProblem(
  original: string[],
  candidate: string[],
  restored: PointerRestoration[],
  kind: "evidence" | "section" = "evidence",
): string | undefined {
  const swaps = [...restored].sort((a, b) => b.pointerLine - a.pointerLine);
  const out = [...candidate];
  let previous = candidate.length;
  for (const { pointerLine, payload, extension } of swaps) {
    const marker = pointerLine - 1;
    const start = extension?.start ?? marker - 1;
    if (start < 0 || marker >= candidate.length || !POINTER_LABEL.test(candidate[start] ?? "") ||
        !candidate[marker]!.startsWith(`<!-- issuemd:archived kind=${kind} `)) {
      return `no ${kind} pointer block at L${pointerLine}`;
    }
    if (marker >= previous) return `two pointer blocks restored at L${pointerLine}`;
    previous = start;
    spliceLines(out, start, marker - start + 1, extension ? [...extension.prefix, ...payload] : payload);
  }
  if (out.length !== original.length) return `restored ledger has ${out.length} lines, original has ${original.length}`;
  const at = out.findIndex((line, index) => line !== original[index]);
  return at < 0 ? undefined : `restored ledger differs from the original at L${at + 1}`;
}

// ---- section runs: plan, apply, restore (spec §4.2, §6.1, §15.7) ----

type SectionPointer = FoundPointer & { key: string };
/** Code 1: no such section (with `candidates`); 2: bad input; 3: managed content or a missing frame. */
type SectionError = { error: string; code: 1 | 2 | 3; candidates?: string[] };
type SectionRun = {
  /** `s-` + 12 hex: the first move's key, reused by later moves of the same section. */
  key: string;
  /** 0-based half-open range in `ledger.lines` the two pointer lines replace. */
  from: number;
  to: number;
  /** `lines.slice(from, to)`, verbatim. */
  payload: string[];
  sha256: string;
  /** The visible line and the marker line. */
  pointer: string[];
  /** `外移记录 k`. */
  k: number;
  reused?: true;
};
type SectionMove = {
  section: SectionRange;
  /** undefined when only pointer blocks (or nothing) follow the heading: `(no changes)`. */
  run?: SectionRun;
  /**
   * Set (and `run` undefined) when the text after the pointer blocks is
   * byte-identical to a run this section already moved: a second marker with
   * the same `(kind, key, sha16)` would be W278 "keep one", so the text stays,
   * as `buildRuns` does for evidence.
   */
  identical?: string;
  /** Lines outside the section that mention its title (guide prose), and ids the payload cites. */
  refs: { guide: number[]; issues: string[] };
  pointers: SectionPointer[];
};

/** The section's own pointer blocks (§4.2): section markers the section owns by position, in order. */
export function sectionPointers(ledger: Ledger, section: SectionRange): SectionPointer[] {
  const out: SectionPointer[] = [];
  for (const { key, sha16, line, labelLine } of legacySectionPointers(ledger, section.from)) {
    if (line <= section.from || line >= section.to) continue;
    const at = line - 1;
    const label = POINTER_LABEL.exec(ledger.lines[(labelLine ?? at) - 1] ?? "");
    out.push({ key, label: (labelLine ?? at) - 1, marker: at, sha16, ...(labelLine !== undefined && label ? { k: label[1] ? Number(label[1]) : 1 } : {}) });
  }
  return out;
}

/** How `read` names the section: `TITLE` for an H2, `### TITLE` for a 附录 H3. */
const sectionArgument = (section: SectionRange) => section.level === 3 ? `### ${section.title}` : section.title;

const thousands = (value: number) => value.toLocaleString("en-US");

/**
 * Plan moving one section's content to the archive (§6.1, §15.7). Location
 * and refusals are `section --drop`'s, except the section's own section
 * markers stay. The run starts at the first non-blank line after the heading,
 * or after the section's last pointer block, and ends at the last non-blank
 * line before the next heading of the same or a higher level.
 */
export function planSectionMove(ledger: Ledger, title: string, occurrence?: number): SectionMove | SectionError {
  const verb = "issuemd section --to-archive";
  const section = locateSection(ledger, title, occurrence, "move");
  if ("error" in section) return section;
  const pointers = sectionPointers(ledger, section);
  const managed = managedProblem(ledger, section.from, section.to, "section", {
    ownMarkers: new Set(pointers.map((pointer) => pointer.marker + 1)), keepsHeading: true,
  });
  if (managed) return managed;
  for (const pointer of pointers) {
    if (pointer.k === undefined) return { error: `${verb}: section marker at L${pointer.marker + 1} has no **${ledgerVocabulary(ledger.lines).pointer}** line above it; put it back by hand (see 'issuemd check' W278)`, code: 3 };
  }
  // Prose elsewhere that names the section (`## TITLE`, "TITLE", 「TITLE」); another heading that merely contains the words is not a reference.
  const names = [`${"#".repeat(section.level)} ${section.title}`, `"${section.title}"`, `「${section.title}」`];
  const guide = ledger.lines.flatMap((line, index) => (index + 1 < section.from || index + 1 >= section.to) && !/^ {0,3}#{1,6}[ \t]/.test(line) &&
    names.some((name) => line.includes(name)) ? [index + 1] : []);
  // 0-based: the heading is ledger.lines[section.from - 1].
  let from = (pointers.at(-1)?.marker ?? section.from - 1) + 1;
  let to = section.to - 1;
  while (from < to && isBlank(ledger.lines[from]!)) from++;
  while (to > from && isBlank(ledger.lines[to - 1]!)) to--;
  if (from >= to) return { section, refs: { guide, issues: [] }, pointers };
  const cut = sectionStartProblem(ledger, from + 1);
  if (cut) return cut;
  const payload = ledger.lines.slice(from, to);
  const sha256 = payloadSha(payload);
  const twin = pointers.find((pointer) => sha256.startsWith(pointer.sha16));
  if (twin) return { section, refs: { guide, issues: [] }, pointers, identical: `identical to the run already moved at L${twin.marker + 1}` };
  const issues = [...new Set([...payload.join("\n").matchAll(/(?<![\w#&])#([1-9]\d*[a-z]?)\b/g)].map((match) => match[1]!))];
  const used = new Set(pointers.map((pointer) => pointer.k!));
  let k = new Set(pointers.map(({ label }) => label)).size;
  do k++; while (used.has(k));
  const heading = ledger.lines[section.from - 1]!;
  const key = pointers[0]?.key ?? `s-${createHash("sha256").update(`${heading}\n${payload.join("\n")}`, "utf8").digest("hex").slice(0, 12)}`;
  const run = sectionRun(ledger, section, key, from, to, k);
  return { section, run, refs: { guide, issues }, pointers };
}

function sectionRun(ledger: Ledger, section: SectionRange, key: string, from: number, to: number, k: number): SectionRun {
  const payload = ledger.lines.slice(from, to);
  const sha256 = payloadSha(payload);
  const vocabulary = ledgerVocabulary(ledger.lines);
  const bytes = Buffer.byteLength(payload.join("\n"), "utf8");
  const pointer = [
    labelLine(vocabulary, pointerLabel(vocabulary, k), vocabulary.sectionMoved(payload.length, thousands(bytes), sectionArgument(section))),
    archivedPointerLine(key, sha256.slice(0, 16), "section"),
  ];
  return { key, from, to, payload, sha256, pointer, k };
}

/** Only a complete, attributable prefix can be reused for a section. */
export function reuseSectionRun(ledger: Ledger, move: SectionMove, frames: readonly Frame[], claimed: ReadonlySet<string>, identities: FrameIdentities): SectionRun[] {
  const { section, run, pointers } = move;
  if (!run) return [];
  // An initial frame key cannot distinguish two headings of the same level
  // and title. Explicit --occurrence selects source text, not frame ownership.
  if (!pointers.length && !uniqueSectionHeading(ledger, section)) return [run];
  const heading = ledger.lines[section.from - 1]!;
  const matches = unclaimedUniqueFrames(frames, claimed).filter(frame => frame.kind === "section" &&
    identities.exact("section", frame.key, frame.sha256)?.count === 1 &&
    (pointers.length ? frame.key === run.key : sectionFrameTitle(frame.heading) === section.title &&
      frame.key === `s-${createHash("sha256").update(`${heading}\n${frame.payload.join("\n")}`, "utf8").digest("hex").slice(0, 12)}`) &&
    frame.payload.length <= run.payload.length && linesMatch(ledger.lines, run.from, frame.payload))
    .sort((a, b) => b.payload.length - a.payload.length || a.sha256.localeCompare(b.sha256));
  const masks = archiveInventory(ledger).masks;
  for (const frame of matches) {
    const end = run.from + frame.payload.length;
    // Do not break a paragraph or a masked literal to insert a pointer.
    if (end < run.to && (!isBlank(ledger.lines[end]!) || contentHidden(masks, end))) continue;
    let start = end;
    while (start < run.to && isBlank(ledger.lines[start]!)) start++;
    const prefix = { ...sectionRun(ledger, section, frame.key, run.from, end, run.k), reused: true as const };
    if (start === run.to) return [prefix];
    let k = prefix.k + 1;
    while (pointers.some(pointer => pointer.k === k)) k++;
    const suffix = sectionRun(ledger, section, frame.key, start, run.to, k);
    const short = suffix.sha256.slice(0, 16);
    if (short === frame.sha256.slice(0, 16) || pointers.some(pointer => pointer.sha16 === short)) continue;
    return [prefix, suffix];
  }
  return [run];
}

/** `lines` with the run replaced by its two pointer lines. */
export function applySectionRun(lines: readonly string[], run: SectionRun): string[] {
  return [...lines.slice(0, run.from), ...run.pointer, ...lines.slice(run.to)];
}

/**
 * The section's pointer blocks, each matched to its frame (§4.2): every
 * block of one section shares the key, and the sha prefix picks the frame.
 * Code 3 when a frame is missing or ambiguous; nothing is partly restored.
 */
export function sectionSwaps(ledger: Ledger, title: string, occurrence: number | undefined, frames: readonly Frame[], verb: string):
  { section: SectionRange; swaps: PointerSwap[] } | SectionError {
  const section = locateSection(ledger, title, occurrence, verb.includes("read") ? "read" : "restore");
  if ("error" in section) return section;
  const found = sectionPointerSwaps(sectionPointers(ledger, section), frames, verb, ledgerVocabulary(ledger.lines).pointer);
  return "error" in found ? found : { section, swaps: found.swaps };
}

/** Same pointer checks for the materialized restore and metadata-only read paths. */
export function sectionPointerSwaps<T extends FrameIdentity>(pointers: readonly SectionPointer[], frames: readonly T[], verb: string, label: string):
  { swaps: PointerSwap<T>[] } | SectionError {
  const swaps: PointerSwap<T>[] = [];
  const identities = compatibilityFrameIdentities(frames);
  for (const pointer of pointers) {
    const matches = pointer.sha16.length === 16
      ? identities.prefix("section", pointer.key, pointer.sha16).map(({ meta }) => meta)
      : frames;
    const found = matchSwaps([pointer], matches, "section", pointer.key, verb, label);
    if ("error" in found) return found;
    swaps.push(...found.swaps);
  }
  return { swaps };
}

/** A legacy swap still needs unambiguous physical bytes before it can write. */
export function sectionTransferProblem(ledger: Ledger, swaps: readonly PointerSwap[], identities: FrameIdentities): SectionError | undefined {
  const claimants = sectionClaimants(sectionClaimInventory(ledger), identities);
  const selected = new Set<string>();
  for (const { marker, frame } of swaps) {
    const { key, sha256 } = frame;
    const exact = frameIdentityKey(frame);
    const count = identities.exact("section", key, sha256)?.count;
    const who = `section ${key} sha256=${sha256.slice(0, 16)} (L${marker + 1})`;
    if (count !== 1) return { error: `${who} ${count === undefined ? "has no verified physical frame count" : `matches ${count} physical frames`}; see 'issuemd check' W278`, code: 3 };
    if (selected.has(exact) || claimants.get(exact)?.some(({ line }) => line !== marker + 1)) {
      return { error: `${who} has a competing live section pointer; see 'issuemd check' W278`, code: 3 };
    }
    selected.add(exact);
  }
  return undefined;
}

/** §6.1 `--from-archive`: every pointer block of the section back in place, from its frame. */
export function planSectionRestore(ledger: Ledger, title: string, occurrence: number | undefined, frames: readonly Frame[], identities: FrameIdentities):
  { section: SectionRange; lines: string[]; restored: number } | SectionError {
  const found = sectionSwaps(ledger, title, occurrence, frames, "issuemd section --from-archive");
  if ("error" in found) return found;
  const problem = sectionTransferProblem(ledger, found.swaps, identities);
  if (problem) return problem;
  const { section, swaps } = found;
  const lines = applyEvidenceSwaps(ledger.lines, swaps);
  const before = archiveInventory(ledger).masks;
  const after = archiveMasks(lines);
  let target = 0;
  for (const part of swappedLines(ledger.lines, swaps)) {
    const index = target++;
    // A continuation's synthetic blank replaces its marker, not retained text.
    if (part.frame || part.text !== ledger.lines[part.at]) continue;
    if (!sameLiteralVisibility(before, part.at, after, index)) {
      return { code: 3, error: `restoring this section would change whether an HTML block, comment or fence hides retained text at L${part.at + 1}; read the archived text instead` };
    }
  }
  const original = physicalSectionLayout(ledger).sections.find(({ line_start }) => line_start === section.from)!;
  const restored = physicalSectionLayout({ lines, finalNewline: ledger.finalNewline }).sections.find(({ line_start }) => line_start === section.from);
  if (!restored || restored.line_end !== original.line_end + lines.length - ledger.lines.length) {
    return { code: 3, error: `restoring this section would change the structural range of the heading at L${section.from}; read the archived text instead` };
  }
  if (restored.line_end === lines.length && !sectionSeamVisible(lines.slice(section.from - 1))) {
    return { code: 3, error: `restoring L${section.from} would leave an unclosed fence, comment or HTML block at the end of the file; read the archived text instead` };
  }
  return { section, lines, restored: swaps.length };
}

// ---- close-note frames: plan and prove (round 40 §4, §11 S2) ----

type CloseNotePlan = { candidate: string[]; frames: FrameInput[] };

/** Resolve current ownership without expanding ranges or accepting a first match on overlap. */
function closeNoteOwner(ledger: Ledger) {
  const groups = new Map<string, IdSpan[]>();
  const live = { open: [] as IdSpan[], closed: [] as IdSpan[] };
  const ambiguous: IdSpan[] = [];
  // Canonical row parsing uses the first H2 of each table kind. A second
  // table could name a competing owner outside those parsed rows.
  const tableHeadings = ledger.sections.filter(({ role }) => role === "index" || role === "closed");
  // A discarded table (E112) does not contribute entries to unreadable.
  let unknownRow = ledger.errors.some(({ code }) => code === "E112") ||
    tableHeadings.length !== 2 || tableHeadings[0]?.title === tableHeadings[1]?.title;
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      for (const span of row.ids) {
        const group = groups.get(span.suffix);
        if (group) group.push(span);
        else groups.set(span.suffix, [span]);
        (ledger.statuses.classOf.get(row.status) === table ? live[table] : ambiguous).push(span);
      }
    }
  }
  for (const row of ledger.unreadable) {
    if (row.table !== "open" && row.table !== "closed") continue;
    if (row.ids?.length) for (const span of row.ids) ambiguous.push(span);
    else unknownRow = true;
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.start - b.start);
    let end = 0;
    for (const span of group) {
      if (span.start <= end) ambiguous.push({ ...span, end: Math.min(end, span.end) });
      end = Math.max(end, span.end);
    }
  }
  const unsafe = new IdSet(ambiguous), open = new IdSet(live.open), closed = new IdSet(live.closed);
  return (id: string): "open" | "closed" | "unproved-owner" => {
    const exact = parseId(id);
    if (!exact || unknownRow || unsafe.has(exact)) return "unproved-owner";
    return closed.has(exact) ? "closed" : open.has(exact) ? "open" : "unproved-owner";
  };
}

/**
 * Move every close-note frame of closed `id` into archive frames. Each moved
 * frame becomes one pointer marker; the markers form one block under a
 * `**外移记录**：N 条关闭复核记录…` label, put where the first moved frame
 * was (file order). A block the id already has is extended instead: its
 * label is rewritten with the new count and the markers are appended. A moved
 * frame other than the anchor is removed and the adjacent separators are collapsed.
 *
 * Damaged history (W273) or a pointer without its label line is code 3: the
 * frames cannot be proved, so nothing moves.
 */
export function planCloseNoteArchive(ledger: Ledger, id: string, date: string, verb: string): CloseNotePlan | PlanError {
  const words = ledgerVocabulary(ledger.lines);
  const inventory = inventoryCloseNotes(ledger);
  const owner = closeNoteOwner(ledger)(id);
  if (owner !== "closed") {
    return { code: 3, error: `${verb}: #${id}: ${owner === "open" ? "an open row keeps its close notes" : "cannot prove a unique current closed row"}` };
  }
  const damaged = closeNoteHistoryRefusal(ledger, inventory, (owned) => owned === id);
  if (damaged) return { error: `${verb}: ${damaged}`, code: 3 };
  const block = inventory.pointers.filter((pointer) => pointer.id === id);
  const unlabelled = block.find((pointer) => !pointer.labelled);
  if (unlabelled) {
    return { error: `${verb}: close-note marker ${unlabelled.key} at L${unlabelled.line} has no **${words.pointer}** line above its block; put it back by hand (see 'issuemd check' W278)`, code: 3 };
  }
  const { lines } = ledger;
  const moving = inventory.notes.filter((note) => note.id === id).sort((a, b) => a.start - b.start);
  if (moving.length === 0) return { candidate: [...lines], frames: [] };
  const frames: FrameInput[] = moving.map((note) => ({ kind: "close-note", key: note.key, date, payload: lines.slice(note.start - 1, note.end) }));
  const markers = frames.map(({ key, payload }) => closeNotePointerLine(key, payloadSha(payload).slice(0, 16)));
  const label = closeNotePointerLabel(id, block.length + moving.length, words);
  const replace = new Map<number, string[]>();
  const append = new Map<number, string[]>();
  if (block.length > 0) {
    // Extend the id's block: new count on the label, markers after its last one.
    replace.set(block[0]!.line - 2, [label]);
    append.set(block.at(-1)!.line - 1, markers);
  } else {
    replace.set(moving[0]!.start - 1, [label, ...markers]);
  }
  const remove = Array<boolean>(lines.length).fill(false);
  for (const note of moving) remove.fill(true, note.start - 1, note.end);
  collapseDeletionBlanks(remove, appendixBlankLines(ledger), new Set(replace.keys()));
  const candidate: string[] = [];
  for (const [index, line] of lines.entries()) {
    const swapped = replace.get(index);
    if (swapped) candidate.push(...swapped);
    else if (!remove[index]) candidate.push(line);
    candidate.push(...append.get(index) ?? []);
  }
  return { candidate, frames };
}

/**
 * The proof a close-note move runs before and under the lock: the note
 * history (ledger frames ∪ pointer-backed frames) is byte-identical
 * (`closeNoteHistoryKept`; the damaged region is the gate's); every new pointer names a frame this write
 * publishes; and with note frames, pointer blocks and runs of blank lines
 * set aside, the two ledgers are line-for-line equal.
 */
export function closeNoteMoveProblem(original: string[], candidate: string[], frames: readonly FrameInput[]): string | undefined {
  const before = parseLedger(original.join("\n"));
  const after = parseLedger(candidate.join("\n"));
  // Where the bytes land is the write gate's question (round 16 §2.2).
  if (!closeNoteHistoryKept(before, after)) return "the close note history would change";
  const old = inventoryCloseNotes(before);
  const next = inventoryCloseNotes(after);
  const known = new Set(old.pointers.map((pointer) => `${pointer.key}\0${pointer.sha16}`));
  for (const frame of frames) {
    if (frame.kind === "close-note") known.add(`${frame.key}\0${payloadSha(frame.payload).slice(0, 16)}`);
  }
  for (const pointer of next.pointers) {
    if (!known.has(`${pointer.key}\0${pointer.sha16}`)) {
      return `the pointer for ${pointer.key} at L${pointer.line} names no frame this write publishes`;
    }
  }
  const rest = (ledger: Ledger, inventory: ReturnType<typeof inventoryCloseNotes>) => {
    const skip = new Set<number>();
    for (const note of inventory.notes) for (let line = note.start; line <= note.end; line++) skip.add(line);
    for (const pointer of inventory.pointers) {
      skip.add(pointer.line);
      if (POINTER_LABEL_LINE.test(ledger.lines[pointer.line - 2] ?? "")) skip.add(pointer.line - 1);
    }
    const out: string[] = [];
    ledger.lines.forEach((line, index) => {
      if (skip.has(index + 1)) return;
      if (line.trim() === "" && (out.at(-1) ?? "x").trim() === "") return;
      out.push(line);
    });
    // A frame removed at the end of the file takes its separating blank
    // with it (#410): blank runs at the edges are not text.
    while (out.length > 0 && out.at(-1)!.trim() === "") out.pop();
    while (out.length > 0 && out[0]!.trim() === "") out.shift();
    return out;
  };
  const left = rest(before, old);
  const right = rest(after, next);
  const at = left.findIndex((line, index) => line !== right[index]);
  if (at >= 0 || left.length !== right.length) return `text outside the close note frames would change near «${(left[at] ?? right[left.length] ?? "").slice(0, 60)}»`;
  return undefined;
}

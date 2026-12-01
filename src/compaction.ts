import { bodyBlocks, type parseLedger } from "./ledger.js";
import { bodyLabels, bodyVisibility, fencedLines, isSentenceLikeLabel } from "./ledger-edit.js";
import { scanFences } from "./scan.js";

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
};

const NUMERAL = "[0-9]+|[零〇一二两三四五六七八九十百]+";
const ROUND = new RegExp(`第\\s*(${NUMERAL})\\s*轮`, "u");
const DATE = /\d{4}-\d{2}-\d{2}/u;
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
  if (SKELETON.test(outer)) return "stop";
  if (CRITERIA_FAMILY.test(outer)) return "stop";
  if (DECISION_START.test(outer) || DECISION_ANYWHERE.test(outer)) return "stop";
  // Families 1 and 4 are unchanged by §15.3: the pointer words match the whole label.
  if (POINTER_FAMILY.test(label)) return "stop";
  if (CONTINUATION.test(outer)) return sentence ? "stop" : "continue";
  if (STARTS_WITH_SEQUENCE.test(outer) || (SEQUENCE.test(head) && REVIEW.test(outer))) return "round";
  return sentence ? "stop" : "other";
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

/** §15.4: both dated, or both undated with a round number. */
export function comparable(a: RoundOrder, b: RoundOrder): boolean {
  if (a.date != null && b.date != null) return true;
  return a.date == null && b.date == null && a.round != null && b.round != null;
}

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
/** Blank lines and thematic breaks (`---`, `* * *`) at a block's tail stay in the ledger. */
const TAIL_SEPARATOR = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})?$/;

function managedReason(lines: string[]): string | undefined {
  if (lines.some((line) => /\]\(#issuemd-evidence-[^)]+\)/.test(line))) return "contains a --move-evidence link";
  if (lines.some((line) => line.includes("<!-- issuemd:"))) return "contains an issuemd marker";
  const fences = scanFences(lines, true);
  if (fences.unclosed) return "contains an unclosed fence";
  const prose = lines.filter((_, at) => !fences.fenced[at]).join("\n").replace(/<!--[\s\S]*?-->/g, "");
  if (prose.includes("<!--")) return "contains an unclosed HTML comment";
  return undefined;
}

/**
 * The round blocks of open body `id`, in document order, and its stop labels.
 * A block runs from its round head to the next round head, stop label or
 * heading line (§15.9), or the end of the body. Labels before the first round
 * head belong to no block.
 */
export function roundBlocks(ledger: Ledger, id: string): { blocks: RoundBlock[]; stops: { label: string; line: number }[] } {
  const matches = bodyBlocks(ledger).filter((block) => `${block.id.start}${block.id.suffix}` === id);
  if (matches.length !== 1) return { blocks: [], stops: [] };
  const body = matches[0]!;
  // Body lines after the `### Issue` heading; source index k = ledger index body.line + k.
  const source = ledger.lines.slice(body.line, body.end);
  const offset = body.line;
  const fenced = fencedLines(source, true);
  const visibility = bodyVisibility(source, fenced);

  const blocks: RoundBlock[] = [];
  const stops: { label: string; line: number }[] = [];
  let open: Omit<RoundBlock, "to" | "managed"> | undefined;
  const close = (end: number) => {
    if (!open) return;
    let to = end;
    while (to > open.from + 1 && TAIL_SEPARATOR.test(ledger.lines[to - 1]!)) to--;
    const managed = managedReason(ledger.lines.slice(open.from, to));
    blocks.push({ ...open, to, ...(managed ? { managed } : {}) });
    open = undefined;
  };

  const labels = new Map<number, string>();
  for (const { label, line } of bodyLabels(source, 1, source.length, fenced, visibility)) labels.set(line, label);
  for (let index = 0; index < source.length; index++) {
    const at = offset + index;
    if (!fenced[index] && !visibility.hidden[index] && HEADING.test(visibility.text[index]!)) {
      close(at);
      continue;
    }
    const label = labels.get(index + 1);
    if (label == null) continue;
    const kind = classifyLabel(label, isSentenceLikeLabel(label));
    if (kind === "stop") {
      close(at);
      stops.push({ label, line: at + 1 });
    } else if (kind === "round") {
      close(at);
      open = { label, line: at + 1, from: at, order: roundOrder(label), riding: [] };
    } else if (open) {
      open.riding.push(label);
    }
  }
  close(offset + source.length);
  return { blocks, stops };
}

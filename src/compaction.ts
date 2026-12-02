import { createHash } from "node:crypto";
import { payloadSha, type Frame } from "./archive-file.js";
import { locateSection, managedProblem, type SectionRange } from "./drop.js";
import { idText, parseId, spanCovers } from "./issue-id.js";
import { hasNonStampMarker } from "./round-stamps.js";
import { bodyBlocks, inPlaceMarkers, POINTER_LABEL_LINE, sectionOwners, type parseLedger } from "./ledger.js";
import { archivedPointerLine, bodyLabels, bodyVisibility, fencedLines, isSentenceLikeLabel, labelBlock } from "./ledger-edit.js";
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
/** §15.10: a line of only whitespace is blank. */
const isBlank = (line: string) => line.trim() === "";
const THEMATIC_BREAK = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
/**
 * Blank lines and thematic breaks (`---`, `* * *`) at a block's tail stay in
 * the ledger. A break counts only below a blank line (or another break): with
 * text directly above, `---` is a setext underline and belongs to the block.
 */
function isTailSeparator(lines: readonly string[], at: number): boolean {
  const line = lines[at]!;
  if (isBlank(line)) return true;
  if (!THEMATIC_BREAK.test(line)) return false;
  const above = lines[at - 1];
  return above !== undefined && (isBlank(above) || THEMATIC_BREAK.test(above));
}

function managedReason(lines: string[]): string | undefined {
  if (lines.some((line) => /\]\(#issuemd-evidence-[^)]+\)/.test(line))) return "contains a --move-evidence link";
  if (lines.some(hasNonStampMarker)) return "contains an issuemd marker";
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
    while (to > open.from + 1 && isTailSeparator(ledger.lines, to - 1)) to--;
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
  /** The visible line and the marker line. */
  pointer: string[];
};
export type EvidencePlan = {
  id: string;
  runs: PlannedRun[];
  kept: { label: string; reason: string }[];
  skipped: { label: string; reason: string }[];
  unordered?: boolean;
};
type PlanError = { error: string; code: 2 | 3 };

/** §15.4 order of two comparable blocks: date, then round; an absent part sorts first. */
export function compareRoundOrder(a: RoundOrder, b: RoundOrder): number {
  if (a.date !== b.date) return (a.date ?? "") < (b.date ?? "") ? -1 : 1;
  return (a.round ?? -1) - (b.round ?? -1);
}

const POINTER_LABEL = POINTER_LABEL_LINE;

/** True for an evidence pointer block's label: `外移记录` or `外移记录 k` (§4.1). */
export function isPointerLabel(label: string): boolean {
  return /^外移记录(?: [1-9]\d*)?$/u.test(label);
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
  const row = ledger.rows.open.find((candidate) => candidate.ids.some(covers));
  if (!row) return { error: `${verb}: #${id} is not an open issue`, code: 2 };
  if (row.ids.length > 1 || row.ids.some((span) => covers(span) && span.start !== span.end)) {
    return { error: `${verb}: #${id} shares open row L${row.line} with other ids; split the row first: issuemd split FILE ${id}`, code: 2 };
  }
  const bodies = bodyBlocks(ledger).filter((block) => idText(block.id) === id);
  if (bodies.length === 0) return { error: `${verb}: #${id} has no body`, code: 2 };
  if (bodies.length > 1) {
    return { error: `${verb}: #${id} has ${bodies.length} bodies (L${bodies.map((body) => body.line).join(", L")}); split first: issuemd split FILE ${id}`, code: 2 };
  }
  return { id, start: bodies[0]!.line, end: bodies[0]!.end };
}

/** Evidence pointer blocks of `id` in its open body: 0-based label and marker lines. */
function pointerBlocks(ledger: Ledger, body: OpenBody): { label: number; marker: number; sha16: string; k?: number }[] {
  const out: { label: number; marker: number; sha16: string; k?: number }[] = [];
  for (const marker of inPlaceMarkers(ledger)) {
    if (marker.kind !== "evidence" || marker.id !== body.id || marker.inKeptBody) continue;
    const at = marker.line - 1;
    if (at <= body.start || at >= body.end) continue;
    const label = POINTER_LABEL.exec(ledger.lines[at - 1] ?? "");
    out.push({ label: at - 1, marker: at, sha16: marker.sha16, ...(label ? { k: label[1] ? Number(label[1]) : 1 } : {}) });
  }
  return out;
}

/** §4.1 / C7: the visible line never names the ledger file; it always says `FILE`. */
function pointerLines(id: string, k: number, blocks: number, payload: string[]): { sha256: string; pointer: string[] } {
  const sha256 = payloadSha(payload);
  const label = k === 1 ? "外移记录" : `外移记录 ${k}`;
  return {
    sha256,
    pointer: [
      `**${label}**：${blocks} 块旧轮次已外移到归档文件（逐字保留；\`issuemd show FILE ${id} --archived\` 可读）`,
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
    const joins = last !== undefined && ledger.lines.slice(last.to, block.from).every((line) => isBlank(line) || THEMATIC_BREAK.test(line));
    if (joins) groups.at(-1)!.push(block);
    else groups.push([block]);
  }
  const existing = pointerBlocks(ledger, body);
  const used = new Set(existing.flatMap((pointer) => pointer.k === undefined ? [] : [pointer.k]));
  const moved = new Map(existing.map((pointer) => [pointer.sha16, `identical to the run already moved at L${pointer.marker + 1}`]));
  const kept: { label: string; reason: string }[] = [];
  const runs: PlannedRun[] = [];
  let k = existing.length;
  for (const blocks of groups) {
    const from = blocks[0]!.from;
    const to = blocks.at(-1)!.to;
    const payload = ledger.lines.slice(from, to);
    const sha16 = payloadSha(payload).slice(0, 16);
    const twin = moved.get(sha16);
    if (twin) {
      for (const block of blocks) kept.push({ label: block.label, reason: twin });
      continue;
    }
    moved.set(sha16, `identical to another run moved in this write (L${from + 1})`);
    do k++; while (used.has(k));
    runs.push({ id: body.id, from, to, blocks, payload, ...pointerLines(body.id, k, blocks.length, payload) });
  }
  return { runs, kept };
}

/**
 * Plan moving old round blocks of open issue `id` to the archive (§5.2,
 * §5.3). Code 2: bad input (unknown/closed id, merged row, stop label, N=0,
 * a --keep that is not a round head). Code 3: --block on managed content.
 * An id whose round blocks cannot all be ordered (§15.4) comes back
 * `unordered` with no runs.
 */
export function planEvidenceMove(ledger: Ledger, id: string, select: EvidenceSelect): EvidencePlan | PlanError {
  const verb = "issuemd body --to-archive";
  const body = openBody(ledger, id, verb);
  if ("error" in body) return body;
  const { blocks, stops } = roundBlocks(ledger, id);
  const heads = () => blocks.length > 0 ? blocks.map((block) => `**${block.label}**`).join(", ") : "(none)";

  if ("keepLatest" in select) {
    const { keepLatest, keep } = select;
    if (!Number.isSafeInteger(keepLatest) || keepLatest < 1) {
      return { error: `${verb}: --keep-latest must be at least 1; to move every round use --block`, code: 2 };
    }
    for (const label of keep) {
      if (!blocks.some((block) => block.label === label)) {
        return { error: `${verb}: --keep **${label}** is not a round head of #${id}; round heads: ${heads()}`, code: 2 };
      }
    }
    const kept = stops.map(({ label }) => ({ label, reason: "stop label" }));
    for (let a = 0; a < blocks.length; a++) {
      for (let b = a + 1; b < blocks.length; b++) {
        if (!comparable(blocks[a]!.order, blocks[b]!.order)) return { id, runs: [], kept, skipped: [], unordered: true };
      }
    }
    const keepSet = new Set(keep);
    const ranked = blocks.filter((block) => !keepSet.has(block.label)).sort((a, b) => compareRoundOrder(a.order, b.order));
    const latest = new Set(ranked.slice(Math.max(0, ranked.length - keepLatest)));
    const skipped: EvidencePlan["skipped"] = [];
    const moving: RoundBlock[] = [];
    for (const block of blocks) {
      if (keepSet.has(block.label)) kept.push({ label: block.label, reason: "--keep" });
      else if (latest.has(block)) kept.push({ label: block.label, reason: `latest ${keepLatest}` });
      else if (block.managed) skipped.push({ label: block.label, reason: block.managed });
      else moving.push(block);
    }
    const built = buildRuns(ledger, body, moving);
    return { id, runs: built.runs, kept: [...kept, ...built.kept], skipped };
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
    if (classifyLabel(label, isSentenceLikeLabel(label)) === "stop") {
      return { error: `${verb}: **${label}** is a stop label (skeleton, criteria, decision or pointer) and never moves`, code: 2 };
    }
    if (hits.length > 1 && occurrence === undefined) {
      return { error: `${verb}: **${label}** appears ${hits.length} times in #${id} (L${hits.map((hit) => hit.line + body.start).join(", L")}); pass --occurrence N`, code: 2 };
    }
    const hit = hits[(occurrence ?? 1) - 1];
    if (!hit) return { error: `${verb}: **${label}** has ${hits.length} occurrence(s) in #${id}; --occurrence ${occurrence} is out of range`, code: 2 };
    const at = body.start + hit.line - 1;
    let range = blocks.find((block) => block.from === at);
    if (!range) {
      const own = labelBlock(source, hit.line, source.length, label, fenced, visibility)!;
      let to = at + own.lines.length;
      while (to > at + 1 && isTailSeparator(ledger.lines, to - 1)) to--;
      const managed = managedReason(ledger.lines.slice(at, to));
      range = { label, line: at + 1, from: at, to, order: roundOrder(label), riding: [], ...(managed ? { managed } : {}) };
    }
    if (range.managed) return { error: `${verb}: **${label}** ${range.managed}; it cannot move`, code: 3 };
    if (chosen.some((other) => other.from < range.to && range.from < other.to)) {
      return { error: `${verb}: --block **${label}** overlaps another selected block`, code: 2 };
    }
    chosen.push(range);
  }
  const built = buildRuns(ledger, body, chosen);
  return { id, runs: built.runs, kept: built.kept, skipped: [] };
}

/** Replace each run's range by its two pointer lines, last first so earlier indexes hold. */
export function applyEvidencePlans(lines: string[], plans: EvidencePlan[]): string[] {
  const runs = plans.flatMap((plan) => plan.runs).sort((a, b) => b.from - a.from);
  for (let at = 1; at < runs.length; at++) {
    if (runs[at]!.to > runs[at - 1]!.from) throw new Error("applyEvidencePlans: overlapping runs");
  }
  const out = [...lines];
  for (const run of runs) out.splice(run.from, run.to - run.from, ...run.pointer);
  return out;
}

export type PointerSwap = {
  /** 0-based ledger index of the `**外移记录[ k]**` line; the marker is the next line. */
  label: number;
  marker: number;
  sha16: string;
  frame: Frame;
};
export type EvidenceSwap = PointerSwap;

type FoundPointer = { label: number; marker: number; sha16: string; k?: number };

/**
 * Match each pointer block to its one frame `(kind, key, sha256 prefix)`, in
 * document order. A missing or ambiguous frame, or a marker without its label
 * line, is code 3. Shared by evidence and section restore and read views.
 */
function matchSwaps(pointers: FoundPointer[], frames: readonly Frame[], kind: "evidence" | "section", key: string, verb: string): { swaps: PointerSwap[] } | PlanError {
  const swaps: PointerSwap[] = [];
  const who = kind === "evidence" ? `evidence ${key}` : `section ${key}`;
  for (const pointer of pointers) {
    if (pointer.k === undefined) {
      return { error: `${verb}: ${kind} marker at L${pointer.marker + 1} has no **外移记录** line above it; put it back by hand (see 'issuemd check' W278)`, code: 3 };
    }
    const matches = new Map<string, Frame>();
    for (const frame of frames) {
      if (frame.kind === kind && frame.key === key && frame.sha256.startsWith(pointer.sha16)) matches.set(frame.sha256, frame);
    }
    if (matches.size !== 1) {
      const what = matches.size === 0 ? "no archive frame" : `${matches.size} archive frames`;
      return { error: `${verb}: ${what} for ${who} sha256=${pointer.sha16} (L${pointer.marker + 1}); see 'issuemd check' W278`, code: 3 };
    }
    swaps.push({ label: pointer.label, marker: pointer.marker, sha16: pointer.sha16, frame: [...matches.values()][0]! });
  }
  return { swaps };
}

/**
 * Every evidence pointer block in open issue `id`'s body, each matched to its
 * one frame `(evidence, id, sha256 prefix)`, in document order. A missing or
 * ambiguous frame, or a marker without its label line, is code 3. Shared by
 * `--from-archive` (§5.7) and the `show --archived` read view (§7).
 */
export function evidenceSwaps(ledger: Ledger, id: string, frames: readonly Frame[], verb: string): { swaps: EvidenceSwap[] } | PlanError {
  const body = openBody(ledger, id, verb);
  if ("error" in body) return body;
  return matchSwaps(pointerBlocks(ledger, body), frames, "evidence", id, verb);
}

/** `lines` with each swap's two pointer lines replaced by its frame payload. */
export function applyEvidenceSwaps(lines: readonly string[], swaps: readonly PointerSwap[]): string[] {
  const out = [...lines];
  for (const swap of [...swaps].sort((a, b) => b.label - a.label)) out.splice(swap.label, 2, ...swap.frame.payload);
  return out;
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

/**
 * §5.6.1: swapping each pointer block (marker at 1-based `pointerLine` in
 * `candidate`, label on the line above) back to its payload must give
 * `original` line for line. Returns what went wrong, or undefined.
 */
export function conservationProblem(
  original: string[],
  candidate: string[],
  restored: { pointerLine: number; payload: string[] }[],
  kind: "evidence" | "section" = "evidence",
): string | undefined {
  const swaps = [...restored].sort((a, b) => b.pointerLine - a.pointerLine);
  const out = [...candidate];
  let previous = Number.POSITIVE_INFINITY;
  for (const { pointerLine, payload } of swaps) {
    const marker = pointerLine - 1;
    if (marker < 1 || marker >= candidate.length || !candidate[marker]!.startsWith(`<!-- issuemd:archived kind=${kind} `)) {
      return `no ${kind} pointer block at L${pointerLine}`;
    }
    if (pointerLine >= previous) return `two pointer blocks restored at L${pointerLine}`;
    previous = pointerLine - 1;
    out.splice(marker - 1, 2, ...payload);
  }
  if (out.length !== original.length) return `restored ledger has ${out.length} lines, original has ${original.length}`;
  const at = out.findIndex((line, index) => line !== original[index]);
  return at < 0 ? undefined : `restored ledger differs from the original at L${at + 1}`;
}

// ---- section runs: plan, apply, restore (spec §4.2, §6.1, §15.7) ----

export type SectionPointer = FoundPointer & { key: string };
/** Code 1: no such section (with `candidates`); 2: bad input; 3: managed content or a missing frame. */
export type SectionError = { error: string; code: 1 | 2 | 3; candidates?: string[] };
export type SectionRun = {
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
};
export type SectionMove = {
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
  const owner = sectionOwners(ledger);
  const out: SectionPointer[] = [];
  for (const marker of inPlaceMarkers(ledger)) {
    if (marker.kind !== "section" || marker.inKeptBody || marker.line <= section.from || marker.line >= section.to) continue;
    if (owner(marker.line)?.line !== section.from) continue;
    const at = marker.line - 1;
    const label = POINTER_LABEL.exec(ledger.lines[at - 1] ?? "");
    out.push({ key: marker.id, label: at - 1, marker: at, sha16: marker.sha16, ...(label ? { k: label[1] ? Number(label[1]) : 1 } : {}) });
  }
  return out;
}

/** How `read` names the section: `TITLE` for an H2, `### TITLE` for a 附录 H3. */
export const sectionArgument = (section: SectionRange) => section.level === 3 ? `### ${section.title}` : section.title;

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
    if (pointer.k === undefined) return { error: `${verb}: section marker at L${pointer.marker + 1} has no **外移记录** line above it; put it back by hand (see 'issuemd check' W278)`, code: 3 };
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
  const payload = ledger.lines.slice(from, to);
  const sha256 = payloadSha(payload);
  const twin = pointers.find((pointer) => sha256.startsWith(pointer.sha16));
  if (twin) return { section, refs: { guide, issues: [] }, pointers, identical: `identical to the run already moved at L${twin.marker + 1}` };
  const issues = [...new Set([...payload.join("\n").matchAll(/(?<![\w#&])#([1-9]\d*[a-z]?)\b/g)].map((match) => match[1]!))];
  const used = new Set(pointers.map((pointer) => pointer.k!));
  let k = pointers.length;
  do k++; while (used.has(k));
  const heading = ledger.lines[section.from - 1]!;
  const key = pointers[0]?.key ?? `s-${createHash("sha256").update(`${heading}\n${payload.join("\n")}`, "utf8").digest("hex").slice(0, 12)}`;
  const label = k === 1 ? "外移记录" : `外移记录 ${k}`;
  const bytes = Buffer.byteLength(payload.join("\n"), "utf8");
  const pointer = [
    `**${label}**：本节 ${payload.length} 行（${thousands(bytes)} 字节）已外移到归档文件（逐字保留；\`issuemd read FILE "${sectionArgument(section)}" --archived\` 可读）`,
    archivedPointerLine(key, sha256.slice(0, 16), "section"),
  ];
  return { section, run: { key, from, to, payload, sha256, pointer, k }, refs: { guide, issues }, pointers };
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
  const swaps: PointerSwap[] = [];
  for (const pointer of sectionPointers(ledger, section)) {
    const found = matchSwaps([pointer], frames, "section", pointer.key, verb);
    if ("error" in found) return found;
    swaps.push(...found.swaps);
  }
  return { section, swaps };
}

/** §6.1 `--from-archive`: every pointer block of the section back in place, from its frame. */
export function planSectionRestore(ledger: Ledger, title: string, occurrence: number | undefined, frames: readonly Frame[]):
  { section: SectionRange; lines: string[]; restored: number } | SectionError {
  const found = sectionSwaps(ledger, title, occurrence, frames, "issuemd section --from-archive");
  if ("error" in found) return found;
  return { section: found.section, lines: applyEvidenceSwaps(ledger.lines, found.swaps), restored: found.swaps.length };
}

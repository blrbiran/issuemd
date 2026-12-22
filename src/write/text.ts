/**
 * Pure text helpers the write planners share (round 73 Task 13, moved from
 * commands/write-shared.ts so src/write/** imports nothing from src/commands/**):
 * body normalisation, criteria-loss reports, review-round stamps, the
 * W201 body budget and the plan-binding wording. No IO: the archive is
 * consulted only through the advisor a planner passes.
 */

import { inputText, invalidInputText } from "../input-text.js";
import { bodyBlocksFor } from "../document-index.js";
import { MAX_STAMP_SEQ, stampCountsLine, stampLine, stampRefusal, stripVisibleStamps, type StampCounts } from "../round-stamps.js";
import { clip, LEDGER, shortenNote } from "../cli-text.js";
import { bodyVocabulary, criteriaLabelName, vocabularyOf } from "../vocabulary.js";
import { classifyLabel, roundOrder } from "../compaction.js";
import { effectiveLimits, parseLedger, type Diagnostic } from "../ledger.js";
import { bodyFences, fencedBoundary, structuralFences } from "../scan.js";
import { bodyOverage, measureBody } from "../ledger-check.js";
import { bodyVisibility, missingCriteriaHint, bareLabelHint, criteriaAliasRepair, criteriaLabelRepairCommand, criteriaOccurrences, criteriaTextFromOccurrences, labelBlock, blockHasListItems, bodyLabels, criteriaItemsFromOccurrences, criteriaOccurrencesFromLabelBlocks, labelBlocksIn, fencedLines } from "../ledger-edit.js";
import type { Loaded } from "../edit-plan.js";
import { err, type CliResult } from "../cli-result.js";
import { trimmedBodyAdvice, type ArchiveAdviceSource } from "../body-advice.js";
import { criteriaRepairOwners, criteriaSupplements, formatNearbyCriteriaRepair, nearbyCriteriaRepair } from "../criteria-repair.js";

/** The guard wording of a verb whose apply needs a reviewed preview: `SUBJECT needs --dry-run …`. */
export const needsPreview = (subject: string) => `${subject} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`;

/** A destructive apply must carry S-I: a bare S binds content only, not the reviewed operation (#308/S3b). */
export const needsFullToken = (verb: string, action = "delete") =>
  `${verb}: this ${action} needs the full S-I token printed by --dry-run; a bare content snapshot does not bind the file, its inputs or the reviewed operation. Re-run --dry-run and apply its next line\n`;

/** Unlike an absent body input (skeleton), an explicit empty input is usually a failed generator. */
type NormalisedBody = { lines: string[]; firstInputLine: number };
type BodySyntaxProblem = { problem: "invalid"; message: string };

export function inspectBodyInput(bytes: Buffer, allowEmpty = false, input = "--body-file"): NormalisedBody | BodySyntaxProblem | { problem: "empty"; bytes: number } {
  const text = inputText(bytes);
  if (text === undefined) return { problem: "invalid", message: invalidInputText(input) };
  const body = normaliseBodyText(text, input);
  return !("problem" in body) && body.lines.length === 0 && !allowEmpty ? { problem: "empty", bytes: bytes.length } : body;
}

export function normaliseBodyInput(bytes: Buffer, verb: "new" | "body", allowEmpty = false): NormalisedBody | CliResult {
  const body = inspectBodyInput(bytes, allowEmpty);
  if (!("problem" in body)) return body;
  if (body.problem === "invalid") return err(`issuemd ${verb}: ${body.message}\n`, 2);
  const hint = verb === "new" ? "; omit --body-file for a skeleton or pass --allow-empty-body intentionally" : "; supply non-blank Markdown";
  return err(`issuemd ${verb}: --body-file is empty (${body.bytes} bytes)${hint}; nothing written\n`, 2);
}

export function normaliseBody(raw: string, verb: string, where = "--body-file"): NormalisedBody | CliResult {
  const body = normaliseBodyText(raw, where);
  return "problem" in body ? err(`issuemd ${verb}: ${body.message}\n`, 2) : body;
}

/** The next heading must survive both structure recovery and rendered Markdown. */
export function bodyEndProblem(lines: readonly string[]): "fence" | "html" | undefined {
  const seam = [...lines, "", "## heading"];
  const fenced = bodyFences(seam);
  if (fencedBoundary(seam, fenced)) return "fence";
  if (bodyVisibility(seam, fenced).hidden.at(-1)) return "html";
}

function normaliseBodyText(raw: string, where: string): NormalisedBody | BodySyntaxProblem {
  const invalid = (message: string): BodySyntaxProblem => ({ problem: "invalid", message });
  // A UTF-8 BOM is an encoding marker, not body text. Left in place it ends
  // up mid-document and breaks label matching on the first line.
  const src = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (/\r(?!\n)/.test(src)) return invalid(`${where} contains a bare CR`);
  const sourceLines = src.replaceAll("\r\n", "\n").split("\n");
  if (sourceLines.at(-1) === "") sourceLines.pop();
  // Find the first content in one pass; repeated shifts are quadratic.
  const first = sourceLines.findIndex((line) => line.trim() !== "");
  const lines = first < 0 ? [] : first === 0 ? sourceLines : sourceLines.slice(first);
  // An unclosed fence would swallow every heading after the body — including
  // `## 附录` — and `check` would still pass, so refuse it up front when a
  // heading written after the body would be fenced (either fence reading).
  const endProblem = bodyEndProblem(lines);
  if (endProblem === "fence") {
    return invalid(`${where} ends inside an unclosed code fence`);
  }
  // The same for an HTML comment or raw HTML block (#400): `<pre>`,
  // `<script>`, `<!--`, `<![CDATA[`, `<?…` left open hide every heading after
  // the body, `## 附录` included. The manifest seams use the same reading.
  if (endProblem === "html") {
    return invalid(`${where} ends inside an unclosed HTML comment or block (<!--, <pre>, <script>, <style>, <textarea>, <![CDATA[, <?…); close it, or put the example in a code fence`);
  }
  // The most common slip: piping `show --json` body.text (which includes the
  // heading) straight back. The gate would only say E105/E106.
  if (lines.length > 0 && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(lines[0]!)) {
    return invalid(`${where} starts with an issue heading ('${lines[0]!.trim()}'); ` +
      "the body is the text below the heading, which issuemd writes itself. " +
      "Use show --body-only or extract body.content from show --json (body.text includes the heading)");
  }
  // A top-level heading inside a body ends the issue block early: `show` stops
  // at it and `close` leaves it behind as orphaned content, all while `check`
  // stays green.
  // Every heading scan reads a heading inside raw HTML or a comment as a
  // heading (only a code fence hides one), so the input check does too; the
  // message says where the example belongs (#401).
  const fenced = structuralFences(lines).fenced;
  const visibility = bodyVisibility(lines, bodyFences(lines));
  const wrapped = (index: number) => visibility.hidden[index]
    ? `; it is inside ${visibility.html[index] ? "a raw HTML block" : "an HTML comment"}, which does not hide a heading from issuemd — put the example in a code fence (\`\`\`)`
    : "";
  const heading = lines.findIndex((line, index) => !fenced[index] && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line));
  if (heading !== -1) {
    return invalid(`${where} may not contain a top-level heading (## or #): '${lines[heading]!.trim()}'${wrapped(heading)}.\n` +
      "Use **bold labels** inside an issue body.");
  }
  // An issue heading further down would start another issue's block; the
  // ledger gate then reports E101 or a byte-outside-body refusal that does
  // not say why (dogfood #209).
  const inner = lines.findIndex((line, index) => index > 0 && !fenced[index] && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(line));
  if (inner !== -1) {
    return invalid(`${where} contains an issue heading at input L${inner + 1} ('${lines[inner]!.trim()}'); one body holds one issue${wrapped(inner)}`);
  }
  return { lines, firstInputLine: first + 1 };
}

export function criteriaAliasWriteHint(file: string, lines: string[], id: string, pending: boolean): string {
  const candidate = parseLedger(lines.join("\n"));
  const block = bodyBlocksFor(candidate, id)[0];
  if (!block) return "";
  const bodyLines = candidate.lines.slice(block.line - 1, block.end);
  // A generated body that forgot the bold markers is the most common way to
  // write an issue that cannot be closed (dogfood #185). Name that line first.
  const bare = bareLabelHint(bodyLines, block.line - 1);
  const bareText = bare ? `'${bare.label}' is plain text; write **${bare.label}** (bold) so close can promote it` : "";
  // Share the checker's verdict: same code set, same id, same line. A
  // duplicate/pointer block that `check` calls covered must be silent here
  // too (dogfood #178).
  const blocks = labelBlocksIn(bodyLines);
  const occurrences = criteriaOccurrencesFromLabelBlocks(blocks, block.line - 1);
  const promoted = criteriaTextFromOccurrences(occurrences);
  if (promoted == null) {
    const label = criteriaLabelName(blocks, bodyVocabulary(candidate.statuses).criteria);
    if (bare) return `W261: #${id} has no non-empty **${label}** at L${bare.line}: ${bareText}\n`;
    const hint = missingCriteriaHint(bodyLines, block.line - 1, undefined, undefined, { file, id, label });
    if (!hint) return "";
    const repair = criteriaAliasRepair(bodyLines, block.line - 1);
    const mapping = vocabularyOf(candidate.statuses).criteriaPromotion(label);
    const base = `W261: #${id} has no non-empty **${label}** at L${hint.line}; ${mapping}`;
    const timing = pending ? "After applying this preview: " : "";
    // Same line and same unreadable-line hint as `check` (round 39 #239).
    const also = hint.unreadable ? `; also L${hint.unreadable.line}: ${hint.unreadable.message}` : "";
    if (!repair?.eligible) {
      if (repair?.reason === "multiple nearby criteria labels need review") return `${base}. ${timing}${hint.message}\n`;
      if (repair?.qualified) return `${base}. ${timing}${hint.message}\n`;
      if (hint.unreadable) return `${base}. ${hint.unreadable.message}\n`;
      // Do not recommend a rename the verb would refuse (a canonical label
      // already exists, or several candidates compete).
      return `${base}; automatic label repair is unavailable because ${repair?.reason ?? "the body needs review"}; review the competing labels, then ${timing}write the current criteria with issuemd criteria ${LEDGER} ${id} --criteria-file -\n`;
    }
    const aliasBlock = labelBlock(bodyLines, repair.eligible.line - block.line + 1, bodyLines.length, repair.eligible.label);
    // Prose under **判据** is not criteria: `--criteria-labels --force` would
    // promote it as-is (dogfood #104), so ask for a real list instead.
    if (!blockHasListItems(aliasBlock)) {
      return `${base}. The **${repair.eligible.label}** block at L${repair.eligible.line} is prose, not a list of checks; ` +
        `${timing}write real criteria with issuemd criteria ${LEDGER} ${id} --criteria-file - (one item per line)${also}\n`;
    }
    return `${base}. ${timing}${pending ? "preview" : "Preview"} the repair with ${criteriaLabelRepairCommand(id)}${also}\n`;
  }
  const uncovered = criteriaSupplements(occurrences);
  if (uncovered.length === 0) return "";
  const locations = uncovered.map(({ label, line }) => `L${line} **${label}**`).join(", ");
  const repair = nearbyCriteriaRepair(bodyLines, block.line - 1, criteriaRepairOwners(candidate)(id), blocks, uncovered);
  return `W264: #${id} has nearby criteria labels at ${locations}; ${pending ? "after applying this preview: " : ""}` +
    formatNearbyCriteriaRepair(repair, id) + "\n";
}

export const planBound = () =>
  `(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on ${LEDGER})`;

/** Whether `body --to-archive` would take an oversized body (the W201 advisor in body-advice.ts, or a planner's snapshot). */
type BodyAdvisor = (candidate: ReturnType<typeof parseLedger>, loadSource: () => ArchiveAdviceSource | undefined) => string | undefined;

export function measuredBodyBudget(candidate: ReturnType<typeof parseLedger>, id: string, limit = effectiveLimits(candidate)) {
  const block = bodyBlocksFor(candidate, id)[0];
  if (!block) return undefined;
  const after = measureBody(candidate.lines, block.line, block.end);
  const { bodyBytes, bodyLines } = limit;
  const over = bodyOverage(after, limit);
  return over.bodyBytes || over.bodyLines ? { after, limit: { bodyBytes, bodyLines }, over } : undefined;
}

type MeasuredBodyBudget = NonNullable<ReturnType<typeof measuredBodyBudget>>;

export function bodyBudgetNotice(id: string, { after, limit, over }: MeasuredBodyBudget, advice = trimmedBodyAdvice(id)): string {
  const dimensions: string[] = [];
  if (over.bodyBytes > 0) dimensions.push(`after ${after.bodyBytes} bytes / limit ${limit.bodyBytes}, over by ${over.bodyBytes}`);
  if (over.bodyLines > 0) dimensions.push(`after ${after.bodyLines} lines / limit ${limit.bodyLines}, over by ${over.bodyLines}`);
  return `W201: #${id} Issue body exceeds limits: ${dimensions.join("; ")}; ${advice}\n`;
}

export const escapedTitleNotice = (id?: string) =>
  `W205: ${id === undefined ? "" : `#${id} `}the title contains a pipe; it was escaped in the table cell\n`;

/** Add W201 and the over-limit JSON to a result; the archive is consulted only through `advise`. */
export function withBodyBudget(
  result: CliResult, before: Loaded, id: string,
  budget: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined,
  advise: BodyAdvisor,
): CliResult {
  if (result.code !== 0 || !budget || !result.meta) return result;
  const { ledger: candidate, errors } = budget;
  const measured = measuredBodyBudget(candidate, id);
  if (!measured) return result;
  const advice = advise(candidate, () => {
    const lines = candidate.lines;
    const text = lines.join("\n") + (candidate.finalNewline ? "\n" : "");
    const doc = { ...before.doc, text, finalNewline: candidate.finalNewline };
    return { loaded: { doc, lines, path: before.path }, errors };
  });
  return {
    ...result,
    stderr: result.stderr + bodyBudgetNotice(id, measured, advice),
    meta: { ...result.meta, extra: { ...result.meta.extra, wouldExceed: true, ...measured } },
  };
}

export function withStampCounts(result: CliResult, counts: StampCounts | undefined): CliResult {
  const line = counts ? stampCountsLine(counts) : "";
  if (!line || result.code !== 0) return result;
  const stamps = { restored: counts!.restored, dropped: counts!.dropped, stripped: counts!.stripped };
  return {
    ...result,
    stderr: result.stderr + line,
    ...(result.meta ? { meta: { ...result.meta, extra: { ...result.meta.extra, stamps } } } : {}),
  };
}

export type CriteriaLoss = { before: string[]; after: string[]; unpreserved: number; lost: string[]; changed: { from: string; to: string }[] };

export function criteriaLoss(beforeBlock: string[], afterBlock: string[]): CriteriaLoss {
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
  return { before, after, unpreserved: gone.length, lost: gone.filter((_, index) => !paired.has(index)), changed };
}

const REWORD_MIN_SIMILARITY = 0.3;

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

export function criteriaChangedLine(id: string, loss: CriteriaLoss): string {
  if (loss.changed.length === 0) return "";
  const shown = loss.changed.slice(0, 3).map(({ from, to }) => `'${clip(from, 60)}' → '${clip(to, 60)}'`).join(", ");
  const n = loss.changed.length;
  return `note: reworded ${n} criteria item${n === 1 ? "" : "s"} for #${id}: ${shown}${n > 3 ? ", …" : ""}\n`;
}

export function criteriaChangedJson(id: string, loss: CriteriaLoss): { id: string; from: string; to: string }[] {
  return loss.changed.map(({ from, to }) => ({ id, from, to }));
}

export function shownItems(items: string[]): string {
  return items.slice(0, 3).map((item) => `'${shortenNote(item, 80)}'`).join(", ") + (items.length > 3 ? ", …" : "");
}

export function criteriaLossLine(id: string, loss: CriteriaLoss): string {
  return `warning: removed ${loss.lost.length} of ${loss.before.length} criteria items for #${id}: ${shownItems(loss.lost)}\n`;
}

export function criteriaLossDiagnostic(id: string, line: number, loss: CriteriaLoss, acknowledged = false, optIn = "--drop-criteria"): Diagnostic {
  return {
    code: "W276", id, line,
    message: acknowledged
      ? `removed all ${loss.before.length} criteria items on purpose (${optIn})`
      : `removed ${loss.lost.length} of ${loss.before.length} criteria items (${loss.before.length} → ${loss.after.length})`,
    removed: loss.lost, from: loss.before.length, to: loss.after.length,
  };
}

export function stampWrittenRound(
  candidate: string[],
  body: { from: number; to: number },
  written: { from: number; to: number },
  next: () => { seq: number } | { skip: string },
  today: () => string,
): { lines: string[]; note?: string; stripped: number; protectedHead?: { label: string; line: number } } {
  const cleaned = stripVisibleStamps(candidate.slice(body.from, body.to), written.from - body.from, written.to - body.from);
  const stripped = cleaned.stripped;
  const bodyLines = cleaned.lines;
  const unstamped = [...candidate.slice(0, body.from), ...bodyLines, ...candidate.slice(body.to)];
  const fenced = fencedLines(bodyLines, true);
  const visibility = bodyVisibility(bodyLines, fenced);
  const targets: number[] = [];
  let opened = false;
  let seenFirst = false;
  let protectedHead: { label: string; line: number } | undefined;
  for (const { label, line } of bodyLabels(bodyLines, 1, bodyLines.length, fenced, visibility)) {
    const at = body.from + line - 1;
    if (at < written.from || at >= written.to) continue;
    const base = classifyLabel(label, false);
    if (!seenFirst && base === "stop" && roundOrder(label).date !== undefined) protectedHead = { label, line: at + 1 };
    seenFirst = true;
    if (base === "stop") continue;
    if (!opened) {
      opened = true;
      if (base === "continue") break;
      targets.push(at);
    } else if (base === "round") {
      targets.push(at);
    }
  }
  const report = { stripped, ...(protectedHead ? { protectedHead } : {}) };
  if (targets.length === 0) return { lines: unstamped, ...report };
  const seq = next();
  if ("skip" in seq) return { lines: unstamped, note: seq.skip, ...report };
  const date = today();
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
  return { lines, ...report, ...(note ? { note } : {}) };
}

export function unusedReviewLabel(base: string, used: ReadonlySet<string>): string {
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
  return name;
}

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

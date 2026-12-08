/**
 * Helpers shared by more than one write-verb family (input files, titles, criteria loss reports, plan dates).
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { type RunContext, InputFlag, readInputBytes } from "../cli-preview.js";
import { shellWord } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { trimBlank, Values } from "../cli-shared.js";
import { MAX_STAMP_SEQ, stampCountsLine, stampLine, stampRefusal, stripVisibleStamps, StampCounts } from "../round-stamps.js";
import { idText } from "../issue-id.js";
import { parsePlanToken, ParsedPlanToken } from "../body-manifest.js";
import { clip, shellQuote } from "../cli-text.js";
import { classifyLabel } from "../compaction.js";
import { effectiveLimits, parseLedger, Diagnostic } from "../ledger.js";
import { measureBody } from "../ledger-check.js";
import { bodyVisibility, missingCriteriaHint, bareLabelHint, criteriaAliasRepair, criteriaOccurrences, criteriaTextFromOccurrences, labelBlock, blockHasListItems, bodyLabels, criteriaItemsFromOccurrences, criteriaOccurrencesFromLabelBlocks, labelBlocksIn, labelName, endsInFence, fencedLines } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { Loaded } from "../edit-plan.js";
import { err, CliResult } from "../cli-result.js";
import { shortenNote } from "../cli-text.js";
import { localDate } from "../local-date.js";
import { archiveBodyAdvice, trimmedBodyAdvice } from "./body-advice.js";

export function perIdRefusal(verb: string, idText: string, found: NonNullable<ReturnType<typeof findRow>>): CliResult | null {
  if (!found.inRange && found.row.ids.length === 1) return null;
  const ids = found.row.ids.map(spanText).join(", ");
  const what = found.row.ids.length > 1 ? `shares a row with other ids (${ids})` : `is inside the range ${ids}`;
  return err(`issuemd ${verb}: #${idText} ${what}; split the row first: issuemd split FILE ${idText}\n`, 2);
}

export function readBodyFile(context: RunContext, spec: string, verb = "new", flag: InputFlag = "body-file"): { lines: string[] } | CliResult {
  const bytes = readInputBytes(context, flag, spec, verb);
  return Buffer.isBuffer(bytes) ? normaliseBody(bytes.toString("utf8"), verb) : bytes;
}

export function normaliseBody(raw: string, verb: string, where = "--body-file"): { lines: string[] } | CliResult {
  // A UTF-8 BOM is an encoding marker, not body text. Left in place it ends
  // up mid-document and breaks label matching on the first line.
  const src = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (/\r(?!\n)/.test(src)) return err(`issuemd ${verb}: ${where} contains a bare CR\n`, 2);
  const lines = src.replaceAll("\r\n", "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  // The heading is followed by exactly one blank line; leading blanks in the
  // input (`show --json` body.text minus its heading starts with one) would
  // otherwise pile up on every edit.
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift();
  // An unclosed fence would swallow every heading after the body — including
  // `## 附录` — and `check` would still pass, so refuse it up front.
  if (endsInFence(lines)) {
    return err(`issuemd ${verb}: ${where} ends inside an unclosed code fence\n`, 2);
  }
  // The most common slip: piping `show --json` body.text (which includes the
  // heading) straight back. The gate would only say E105/E106.
  if (lines.length > 0 && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(lines[0]!)) {
    return err(
      `issuemd ${verb}: ${where} starts with an issue heading ('${lines[0]!.trim()}'); ` +
        "the body is the text below the heading, which issuemd writes itself. " +
        "Use show --body-only or extract body.content from show --json (body.text includes the heading)\n",
      2,
    );
  }
  // A top-level heading inside a body ends the issue block early: `show` stops
  // at it and `close` leaves it behind as orphaned content, all while `check`
  // stays green.
  const fenced = fencedLines(lines, true);
  const heading = lines.findIndex((line, index) => !fenced[index] && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line));
  if (heading !== -1) {
    return err(
      `issuemd ${verb}: ${where} may not contain a top-level heading (## or #): '${lines[heading]!.trim()}'.\n` +
        "Use **bold labels** inside an issue body.\n",
      2,
    );
  }
  // An issue heading further down would start another issue's block; the
  // ledger gate then reports E101 or a byte-outside-body refusal that does
  // not say why (dogfood #209).
  const inner = lines.findIndex((line, index) => index > 0 && !fenced[index] && /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/.test(line));
  if (inner !== -1) {
    return err(`issuemd ${verb}: ${where} contains an issue heading at input L${inner + 1} ('${lines[inner]!.trim()}'); one body holds one issue\n`, 2);
  }
  return { lines };
}

export function readCriteriaFile(context: RunContext, spec: string, verb: string): { lines: string[] } | CliResult {
  const bytes = readInputBytes(context, "criteria-file", spec, verb);
  if (!Buffer.isBuffer(bytes)) return bytes;
  let raw = bytes.toString("utf8");
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  if (/\r(?!\n)/.test(raw)) return err(`issuemd ${verb}: --criteria-file contains a bare CR\n`, 2);
  if (Buffer.byteLength(raw) > 64 * 1024) return err(`issuemd ${verb}: --criteria-file exceeds 64 KiB\n`, 2);
  const lines = trimBlank(raw.replaceAll("\r\n", "\n").split("\n"));
  if (lines.length === 0) return err(`issuemd ${verb}: --criteria-file is empty; write at least one criterion\n`, 2);
  if (lines.length > 300) return err(`issuemd ${verb}: --criteria-file exceeds 300 lines\n`, 2);
  return { lines };
}

export function introducedDuplicateNote(warnings: Diagnostic[] | undefined, id: string): string {
  return (warnings ?? []).filter((warning) => warning.code === "W206" && warning.id === id)
    .map((warning) => `warning: W206 L${warning.line}: ${warning.message}\n`).join("");
}

export function criteriaAliasWriteHint(file: string, lines: string[], id: string): string {
  const candidate = parseLedger(lines.join("\n"));
  const block = bodyBlocksFor(candidate, id)[0];
  if (!block) return "";
  const bodyLines = candidate.lines.slice(block.line - 1, block.end);
  // A generated body that forgot the bold markers is the most common way to
  // write an issue that cannot be closed (dogfood #185). Name that line first.
  const bare = bareLabelHint(bodyLines, block.line - 1);
  const bareText = bare ? `L${bare.line}: '${bare.label}' is plain text; write **${bare.label}** (bold) so close can promote it` : "";
  // Share the checker's verdict: same code set, same id, same line. A
  // duplicate/pointer block that `check` calls covered must be silent here
  // too (dogfood #178).
  const occurrences = criteriaOccurrences(bodyLines, block.line - 1);
  const promoted = criteriaTextFromOccurrences(occurrences);
  if (promoted == null) {
    if (bare) return `W261: #${id} has no non-empty **验收判据** at L${bare.line}: ${bareText}\n`;
    const hint = missingCriteriaHint(bodyLines, block.line - 1, undefined, undefined, { file, id });
    if (!hint) return "";
    const repair = criteriaAliasRepair(bodyLines, block.line - 1);
    const mapping = "闭表判据列只从正文 **验收判据** 标签提升";
    const base = `W261: #${id} has no non-empty **验收判据** at L${hint.line}; ${mapping}`;
    // Same line and same unreadable-line hint as `check` (round 39 #239).
    const also = hint.unreadable ? `; also ${hint.unreadable.message}` : "";
    if (!repair?.eligible) {
      if (repair?.qualified) return `${base}. ${hint.message}\n`;
      if (hint.unreadable) return `${base}. ${hint.unreadable.message}\n`;
      // Do not recommend a rename the verb would refuse (a canonical label
      // already exists, or several candidates compete).
      return `${base}; automatic label repair is unavailable because ${repair?.reason ?? "the body needs review"}; review or edit the body manually\n`;
    }
    const quotedFile = `'${file.replace(/'/g, "'\\''")}'`;
    const aliasBlock = labelBlock(bodyLines, repair.eligible.line - block.line + 1, bodyLines.length, repair.eligible.label);
    // Prose under **判据** is not criteria: `--criteria-labels --force` would
    // promote it as-is (dogfood #104), so ask for a real list instead.
    if (!blockHasListItems(aliasBlock)) {
      return `${base}. The **${repair.eligible.label}** block at L${repair.eligible.line} is prose, not a list of checks; ` +
        `write real criteria with issuemd criteria ${quotedFile} ${id} --criteria-file - (one item per line)${also}\n`;
    }
    return `${base}. Rename it with issuemd sync ${quotedFile} --criteria-labels${also}\n`;
  }
  const uncovered = criteriaOccurrencesFromLabelBlocks(
    labelBlocksIn(bodyLines, 1, bodyLines.length), block.line - 1,
  ).filter((occurrence) => occurrence.kind === "supplement" && !occurrence.alreadyCovered);
  if (uncovered.length === 0) return "";
  const locations = uncovered.map(({ label, line }) => `L${line} **${label}**`).join(", ");
  return `W264: #${id} has nearby criteria labels at ${locations}; ` +
    "闭表判据列只从正文 **验收判据** 标签提升; merge it with 'issuemd sync FILE --merge-nearby', " +
    "close with --keep-body, or pass reviewed --criteria TEXT\n";
}

export const planBound = (file: string) =>
  `(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on ${shellWord(file)})`;

export function extraArguments(verb: "body" | "new", extra: string[]): CliResult {
  const shown = extra.slice(0, 3).map((word) => shellQuote(shortenNote(word, 40))).join(" ") + (extra.length > 3 ? " …" : "");
  return err(`issuemd ${verb}: unexpected argument(s) ${shown}; ${verb} takes no inline text. ` +
    "Pass the text with --body-file PATH, or --body-file - to read stdin\n", 2);
}

export const labelArgument = (raw: string) => labelName(raw.trim().replace(/^\*+|\*+$/g, "").trim());

export function withBodyBudget(
  result: CliResult, file: string, before: Loaded, id: string,
  budget: { ledger: ReturnType<typeof parseLedger>; errors: Diagnostic[] } | undefined,
): CliResult {
  if (result.code !== 0 || !budget || !result.meta) return result;
  const { ledger: candidate, errors } = budget;
  const block = bodyBlocksFor(candidate, id)[0];
  if (!block) return result;
  const after = measureBody(candidate.lines, block.line, block.end);
  const { bodyBytes, bodyLines } = effectiveLimits(candidate);
  const limit = { bodyBytes, bodyLines };
  const over = { bodyBytes: Math.max(0, after.bodyBytes - bodyBytes), bodyLines: Math.max(0, after.bodyLines - bodyLines) };
  const dimensions: string[] = [];
  if (over.bodyBytes > 0) dimensions.push(`after ${after.bodyBytes} bytes / limit ${bodyBytes}, over by ${over.bodyBytes}`);
  if (over.bodyLines > 0) dimensions.push(`after ${after.bodyLines} lines / limit ${bodyLines}, over by ${over.bodyLines}`);
  if (dimensions.length === 0) return result;
  const advice = archiveBodyAdvice(file, id, candidate, () => {
    const lines = candidate.lines;
    const text = lines.join("\n") + (candidate.finalNewline ? "\n" : "");
    const doc = { ...before.doc, text, finalNewline: candidate.finalNewline };
    return { loaded: { doc, lines, path: before.path }, errors };
  }) ?? trimmedBodyAdvice(file, id);
  const message = `Issue body exceeds limits: ${dimensions.join("; ")}; ${advice}`;
  return {
    ...result,
    stderr: result.stderr + `W201: #${id} ${message}\n`,
    meta: { ...result.meta, extra: { ...result.meta.extra, wouldExceed: true, after, limit, over } },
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

export type CriteriaLoss = { before: string[]; after: string[]; lost: string[]; changed: { from: string; to: string }[] };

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
  return { before, after, lost: gone.filter((_, index) => !paired.has(index)), changed };
}

export const REWORD_MIN_SIMILARITY = 0.3;

export function textSimilarity(a: string, b: string): number {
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

export function givenPlan(v: Values): ParsedPlanToken | undefined {
  return v["if-plan"] != null ? parsePlanToken(v["if-plan"]) : undefined;
}

export function planDate(v: Values): string {
  const given = givenPlan(v);
  return given?.version === 2 ? given.date : localDate();
}

export function stampWrittenRound(
  candidate: string[],
  body: { from: number; to: number },
  written: { from: number; to: number },
  next: () => { seq: number } | { skip: string },
): { lines: string[]; note?: string; stripped: number } {
  const cleaned = stripVisibleStamps(candidate.slice(body.from, body.to), written.from - body.from, written.to - body.from);
  const stripped = cleaned.stripped;
  const bodyLines = cleaned.lines;
  const unstamped = [...candidate.slice(0, body.from), ...bodyLines, ...candidate.slice(body.to)];
  const fenced = fencedLines(bodyLines, true);
  const visibility = bodyVisibility(bodyLines, fenced);
  const targets: number[] = [];
  let opened = false;
  for (const { label, line } of bodyLabels(bodyLines, 1, bodyLines.length, fenced, visibility)) {
    const at = body.from + line - 1;
    if (at < written.from || at >= written.to) continue;
    const base = classifyLabel(label, false);
    if (base === "stop") continue;
    if (!opened) {
      opened = true;
      if (base === "continue") break;
      targets.push(at);
    } else if (base === "round") {
      targets.push(at);
    }
  }
  if (targets.length === 0) return { lines: unstamped, stripped };
  const seq = next();
  if ("skip" in seq) return { lines: unstamped, note: seq.skip, stripped };
  const date = localDate();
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
  return { lines, stripped, ...(note ? { note } : {}) };
}

export function unusedReviewLabel(base: string, used: ReadonlySet<string>): string {
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
  return name;
}

export function multisetDifference(before: string[], after: string[]): string[] {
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

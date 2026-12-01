/**
 * Round 35 (dogfood #159, #196): delete one custom H2 section or one ordinary
 * body block. Both operate on a half-open raw line range computed once and
 * shared by preview and apply; anything the range would take with it that
 * the ledger manages (issue headings, archives, close notes, criteria
 * records, `issuemd:` markers, reserved ids, link targets) refuses instead.
 * See docs/superpowers/specs/2026-12-01-round35-compaction-batch-design.md.
 */
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { archiveInventory, bodyBlocks, highWaterRecords, isTableSection, maxIssueId, parseLedger } from "./ledger.js";
import {
  bodyVisibility, criteriaBoundaryHints, extractCriteria, fencedLines, isCriteriaLabel, labelBlocksIn, labelName, removeLines,
} from "./ledger-edit.js";
import { findRow, spanText } from "./ledger-read.js";
import { reservedProseReferences } from "./ledger-search.js";

type Ledger = ReturnType<typeof parseLedger>;
export type DropPlan = { lines: string[]; from: number; to: number; removed: string[] };
export type DropRefusal = { error: string; code: 1 | 2 | 3; candidates?: string[] };

const CORE_SECTIONS = new Set(["索引", "已关闭", "正文", "附录", "怎么用", "状态口径"]);
const ISSUE_HEADING = /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/;
const H1_H2 = /^ {0,3}(#{1,2})[ \t]+(.*?)[ \t]*#*[ \t]*$/;

/** The ids `new` would refuse or step over, minus the ones already filed. */
function allocation(ledger: Ledger): { max: number; reserved: Set<string> } {
  const highWater = highWaterRecords(ledger).reduce((top, record) => Math.max(top, record.value ?? 0), 0);
  const reserved = new Set<string>();
  for (const row of ledger.cited) for (const span of row.ids ?? []) reserved.add(`cited:${spanText(span)}`);
  for (const id of inventoryCloseNotes(ledger).reservedIds) reserved.add(`note:${id}`);
  for (const reference of reservedProseReferences(ledger)) if (!findRow(ledger, reference.id)) reserved.add(`#${reference.id}`);
  return { max: Math.max(maxIssueId(ledger.rows, ledger.unreadable), highWater), reserved };
}

/** Reserved ids the candidate would free, named for the refusal; "" when none. */
function freedIds(before: Ledger, after: Ledger): string {
  const left = allocation(before);
  const right = allocation(after);
  const freed = [...left.reserved].filter((key) => !right.reserved.has(key)).map((key) => key.replace(/^(?:cited|note):/, "#"));
  if (right.max < left.max) freed.push(`the highest id ${left.max}`);
  return freed.join(", ");
}

/** GitHub-style heading slug, close enough to refuse a broken `](#slug)`. */
const slug = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");

function linkProblem(all: string[], from: number, to: number): string | undefined {
  const inside = all.slice(from - 1, to - 1);
  if (inside.some((line) => /^\s{0,3}\[[^\]]+\]:\s*\S/.test(line))) return "it defines a reference-style link that text elsewhere may use";
  if (inside.some((line) => /\[\^[^\]]+\]/.test(line))) return "it holds a footnote";
  if (inside.some((line) => /\{#[^}]+\}|<a\s[^>]*\b(?:id|name)\s*=/i.test(line))) return "it defines an anchor";
  const slugs = inside.map((line) => /^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line)?.[1]).filter((text): text is string => !!text).map(slug);
  const outside = [...all.slice(0, from - 1), ...all.slice(to - 1)];
  const target = slugs.find((name) => name && outside.some((line) => line.includes(`](#${name})`)));
  return target ? `text elsewhere links to #${target} inside it` : undefined;
}

function managedProblem(ledger: Ledger, from: number, to: number): DropRefusal | undefined {
  const inRange = (line: number) => line >= from && line < to;
  const lines = ledger.lines.slice(from - 1, to - 1);
  const issue = lines.findIndex((line) => ISSUE_HEADING.test(line));
  if (issue >= 0) return { code: 2, error: `L${from + issue} is an issue heading ('${lines[issue]!.trim()}'); issue bodies are not deleted this way` };
  const marker = lines.findIndex((line) => line.includes("<!-- issuemd:"));
  if (marker >= 0) return { code: 3, error: `L${from + marker} is an issuemd marker; it is managed data` };
  const inventory = archiveInventory(ledger);
  const archive = inventory.archives.find(({ section }) => section.line_start < to && section.line_end >= from) ??
    inventory.hiddenArchives.find(({ line }) => inRange(line));
  if (archive) return { code: 3, error: "it holds a kept-body archive; use 'issuemd prune'" };
  const notes = inventoryCloseNotes(ledger);
  if (notes.notes.some((note) => note.start < to && note.end >= from) || notes.problems.some(({ line }) => inRange(line))) {
    return { code: 3, error: "it holds close review notes" };
  }
  if (inventoryCriteriaItemsRecords(ledger).records.some((record) => record.start < to && record.end >= from)) {
    return { code: 3, error: "it holds a criteria items record" };
  }
  const link = linkProblem(ledger.lines, from, to);
  if (link) return { code: 3, error: link };
  return undefined;
}

/** Remove `[from, to)` and leave exactly one blank line at the seam. */
function splice(lines: string[], from: number, to: number): string[] {
  let out = removeLines(lines, from, to - from);
  const before = out[from - 2];
  const after = out[from - 1];
  // Keep the author's spacing: a seam needs a blank only before a heading
  // (adjacent label lines stay adjacent).
  if (before !== undefined && after !== undefined && before.trim() !== "" && /^ {0,3}#/.test(after)) out = [...out.slice(0, from - 1), "", ...out.slice(from - 1)];
  while (from - 1 < out.length && out[from - 1]!.trim() === "" && (out[from - 2] ?? "").trim() === "") out = removeLines(out, from, 1);
  // Dropping the last section leaves the blank that separated it; trailing
  // blanks elsewhere are the user's and stay.
  if (to > lines.length) while (out.length > 0 && out.at(-1)!.trim() === "") out = out.slice(0, -1);
  return out;
}

/**
 * Invariants: the prefix is untouched, the suffix text is unchanged, and
 * every suffix line keeps its fence/comment/raw-HTML visibility. The suffix
 * is anchored at its first non-blank line in both files, so the seam's blank
 * line adjustments do not shift the comparison.
 */
function seamKept(before: Ledger, after: Ledger, from: number, to: number): boolean {
  if (before.lines.slice(0, from - 1).some((line, index) => line !== after.lines[index] && !(line.trim() === "" && (after.lines[index] ?? "").trim() === ""))) return false;
  let source = to;
  while (source <= before.lines.length && before.lines[source - 1]!.trim() === "") source++;
  let target = from;
  while (target <= after.lines.length && after.lines[target - 1]!.trim() === "") target++;
  const left = archiveInventory(before).masks;
  const right = archiveInventory(after).masks;
  for (let offset = 0; source + offset <= before.lines.length; offset++) {
    const a = source + offset;
    const b = target + offset;
    if (after.lines[b - 1] === undefined) {
      if (before.lines[a - 1]!.trim() === "") continue;
      return false;
    }
    if (before.lines[a - 1] !== after.lines[b - 1]) return false;
    for (const key of ["fenced", "comments", "rawHtml"] as const) {
      if ((left[key][a - 1] ?? false) !== (right[key][b - 1] ?? false)) return false;
    }
  }
  return true;
}

function finish(ledger: Ledger, from: number, to: number): DropPlan | DropRefusal {
  const lines = splice(ledger.lines, from, to);
  const candidate = parseLedger(lines.join("\n"));
  if (!seamKept(ledger, candidate, from, to)) {
    return { code: 3, error: "deleting it would change the text or what a fence, comment or HTML block hides after it" };
  }
  const freed = freedIds(ledger, candidate);
  if (freed) return { code: 3, error: `deleting it would free reserved id(s) ${freed}; 'issuemd new' could then reuse them` };
  return { lines, from, to, removed: ledger.lines.slice(from - 1, to - 1) };
}

export function planSectionDrop(ledger: Ledger, title: string): DropPlan | DropRefusal {
  const masks = archiveInventory(ledger).masks;
  const hidden = (line: number) => masks.fenced[line - 1] || masks.comments[line - 1] || masks.rawHtml[line - 1];
  const headings: { line: number; level: number; title: string }[] = [];
  ledger.lines.forEach((text, index) => {
    const match = H1_H2.exec(text);
    if (match && !hidden(index + 1)) headings.push({ line: index + 1, level: match[1]!.length, title: match[2]!.trim() });
  });
  const wanted = title.trim();
  const matches = headings.filter((heading) => heading.level === 2 && heading.title === wanted);
  if (matches.length === 0) {
    return { code: 1, error: `no visible section '## ${wanted}'`, candidates: headings.filter((heading) => heading.level === 2).map((heading) => heading.title) };
  }
  if (matches.length > 1) return { code: 2, error: `'## ${wanted}' occurs ${matches.length} times (L${matches.map((heading) => heading.line).join(", L")}); rename one first` };
  if (CORE_SECTIONS.has(wanted) || isTableSection(wanted)) {
    return { code: 2, error: `'## ${wanted}' is a ledger section${wanted === "附录" ? "; trim archives with 'issuemd prune'" : ""}` };
  }
  const from = matches[0]!.line;
  const to = headings.find((heading) => heading.line > from)?.line ?? ledger.lines.length + 1;
  // An unclosed fence/comment/HTML block hides every heading after it, so the
  // range would run on and swallow them (review #2): refuse a range that
  // hides a heading-shaped line or ends while a container is still open.
  const swallowed = ledger.lines.slice(from, to - 1).findIndex((text, index) => H1_H2.test(text) && hidden(from + 1 + index));
  if (swallowed >= 0) {
    return { code: 3, error: `an unclosed fence, comment or HTML block in it hides L${from + 1 + swallowed} ('${ledger.lines[from + swallowed]!.trim()}'); close it first` };
  }
  let lastText = to - 1;
  while (lastText > from && ledger.lines[lastText - 1]!.trim() === "") lastText--;
  if (to > ledger.lines.length && lastText > from && hidden(lastText) && !/^ {0,3}(?:`{3,}|~{3,})\s*$|-->\s*$/.test(ledger.lines[lastText - 1]!)) {
    return { code: 3, error: "it ends inside an unclosed fence, comment or HTML block; close it first" };
  }
  return managedProblem(ledger, from, to) ?? finish(ledger, from, to);
}

export function planBlockDrop(ledger: Ledger, idText: string, requested: string): DropPlan | DropRefusal {
  const block = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
  if (!block) return { code: 1, error: `#${idText} has no body block` };
  const payload = ledger.lines.slice(block.line, block.end);
  const fenced = fencedLines(payload, true);
  const blocks = labelBlocksIn(payload, 1, payload.length, fenced, bodyVisibility(payload, fenced));
  const wanted = labelName(requested.trim().replace(/^\*+|\*+$/g, "").trim());
  const matches = blocks.filter((entry) => entry.label === wanted);
  const available = [...new Set(blocks.map((entry) => entry.label))];
  if (matches.length === 0) return { code: 1, error: `no visible **${wanted}** label in #${idText}`, candidates: available };
  if (wanted === "验收判据" || wanted === "关闭时判据" || isCriteriaLabel(wanted)) {
    return { code: 2, error: `**${wanted}** is criteria; edit it with 'issuemd criteria' or 'narrow'` };
  }
  if (matches.length > 1) {
    return { code: 2, error: `**${wanted}** occurs ${matches.length} times in #${idText} (L${matches.map((entry) => block.line + entry.line).join(", L")}); to rename one copy: issuemd show FILE ${idText} --body-only > b.md, edit that label in b.md, then issuemd body FILE ${idText} --body-file b.md` };
  }
  const found = matches[0]!;
  let last = found.lines.length;
  while (last > 1 && found.lines[last - 1]!.trim() === "") last--;
  const from = block.line + found.line;
  let to = from + last;
  while (to <= block.end && (ledger.lines[to - 1] ?? "x").trim() === "" && to < block.end) to++;
  const managed = managedProblem(ledger, from, to);
  if (managed) return managed;
  const plan = finish(ledger, from, to);
  if ("error" in plan) return plan;
  const after = parseLedger(plan.lines.join("\n"));
  const afterBlock = bodyBlocks(after).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === idText);
  const afterPayload = afterBlock ? after.lines.slice(afterBlock.line, afterBlock.end) : [];
  const hints = (body: string[]) => criteriaBoundaryHints(body).map(({ detail }) => detail).sort().join("\n");
  if (extractCriteria(payload) !== extractCriteria(afterPayload) || hints(payload) !== hints(afterPayload)) {
    return { code: 3, error: `dropping **${wanted}** would change how #${idText}'s criteria are read` };
  }
  return plan;
}

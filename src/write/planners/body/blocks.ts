/**
 * Pure helpers the body planners share with `body --from-manifest` and
 * `--to-archive` (round 73 Task 9a: moved from commands/body.ts, unchanged,
 * so planners never import a command module).
 *
 * @internal
 */
import { err, missingIssue, type CliResult } from "../../../cli-result.js";
import { archiveNameHint, labelKey, trimBlank } from "../../../cli-shared.js";
import { isPointerLabel } from "../../../compaction.js";
import { bodyBlocksFor } from "../../../document-index.js";
import { inPlaceMarkers, type Diagnostic, type parseLedger } from "../../../ledger.js";
import { bodyInsertAt, bodyLabels, bodyVisibility, fencedLines, isCriteriaLabel, labelBlocksIn } from "../../../ledger-edit.js";
import { findRow } from "../../../ledger-read.js";
import { perIdRefusal } from "../../refusals.js";

export function bodyInsertLine(ledger: ReturnType<typeof parseLedger>, found: NonNullable<ReturnType<typeof findRow>>): number {
  const section = ledger.sections.find((candidate) => candidate.level === 2 && candidate.title === "正文");
  return section ? bodyInsertAt(ledger, found.span, section.line_end) - 1 : ledger.lines.length;
}

export function unclosedFenceBefore(warnings: readonly Diagnostic[], limit: number): string | undefined {
  const fence = warnings.find(({ code, line }) => code === "W270" && line <= limit);
  return fence ? `L${fence.line} (${fence.id ? `in the body of #${fence.id}` : "in 附录"})` : undefined;
}

export function visibleBlocks(body: string[]): { label: string; lines: string[] }[] {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  return labelBlocksIn(body, 1, body.length, fenced, visibility)
    .filter((block) => block.lines.some((line) => line.trim() !== ""))
    .map((block) => ({ label: block.label, lines: block.lines }));
}

export function appendedDuplicate(before: string[], after: string[], idText: string, offset = 0): string {
  const count = (body: string[]) => {
    const map = new Map<string, number[]>();
    for (const { label, line } of bodyLabels(body, 1, body.length)) {
      if (label === "Q" || label === "A") continue;
      const lines = map.get(label) ?? [];
      lines.push(line);
      map.set(label, lines);
    }
    return map;
  };
  const old = count(before);
  for (const [label, lines] of count(after)) {
    const was = old.get(label)?.length ?? 0;
    if (lines.length > Math.max(1, was)) {
      const existing = old.get(label)?.map((line) => `L${line + offset}`).join(", ");
      const added = lines.slice(was).map((line) => `L${line + offset}`).join(", ");
      // A label new in both appended copies has no "existing" part (round 37).
      const where = [existing ? `existing at ${existing}` : "", added ? `new at ${added}` : ""].filter(Boolean).join(", ");
      return `issuemd body: append would create duplicate label **${label}** in #${idText}` +
        `${where ? ` (${where})` : ""}; ` +
        "rename it (e.g. a new label), insert before the existing block with --before **LABEL** (only when the appended text uses a different label), " +
        "or replace the whole body with --body-file\n";
    }
  }
  return "";
}

export function formatLabelChoices(available: string[], more: string, detail?: Map<string, string>): string {
  if (available.length === 0) return "no labels";
  const shown = available.slice(0, 6);
  const lines = [`available (${available.length}):`, ...shown.map((label) => `  **${label}**${detail?.get(label) ?? ""}`)];
  if (available.length > shown.length) lines.push(`  … ${available.length - shown.length} more; all of them (the labels field): ${more}`);
  return lines.join("\n");
}

export function labelMissChoices(suggestion: string, available: string[], more: string, detail?: Map<string, string>): string {
  // The command ends the line and is never wrapped in quotes, so it pastes
  // back into a shell as is (the path is shell-quoted, as describeLock does).
  return suggestion ? `all ${available.length} labels (the labels field): ${more}` : formatLabelChoices(available, more, detail);
}

export function occurrenceHint(count: number): string {
  return `pick one copy with --occurrence N (1–${count}), or `;
}

export function blockContent(block: { label: string; lines: string[] }): string {
  const [first = "", ...rest] = block.lines;
  const inline = first.replace(/^\s{0,3}\*\*[^*]+\*\*[ \t]*[:：]?/u, "");
  return [inline, ...rest].join("\n").trim();
}

export const PREAMBLE_BLOCK = "(preamble)";

export function contentBlocks(block: string[]): { label: string; lines: string[] }[] {
  const body = block.slice(1);
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const labelled = labelBlocksIn(body, 1, body.length, fenced, visibility);
  const firstLabel = labelled[0]?.line ?? body.length + 1;
  const preamble = body.slice(0, firstLabel - 1);
  const head = preamble.some((line) => line.trim() !== "") ? [{ label: PREAMBLE_BLOCK, lines: preamble }] : [];
  return [...head, ...visibleBlocks(block)];
}

export function removedTextNotice(id: string, removed: { label: string; emptied?: true }[]): string {
  const extra = removed.filter((block) => block.emptied || block.label === PREAMBLE_BLOCK);
  return extra.length === 0 ? "" :
    `warning: #${id} loses text in ${extra.map((block) => block.label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${block.label}** (emptied)`).join(", ")}\n`;
}

export type TextBlock = { label: string; lines: string[] };

export type BlockPair = { before: TextBlock; after: TextBlock; occurrence?: number };

export type BlockComparison = { pairs: BlockPair[]; removed: (TextBlock & { occurrence?: number })[]; added: TextBlock[] };

export const nonEmptyLines = (block: TextBlock) => block.lines.filter((line) => line.trim() !== "").length;

export const trimmedBytes = (block: TextBlock) => Buffer.byteLength(trimBlank(block.lines).join("\n"), "utf8");

export function compareBlocks(before: TextBlock[], after: TextBlock[]): BlockComparison {
  const counts = new Map<string, number>();
  for (const block of before) counts.set(block.label, (counts.get(block.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const occurrences = before.map((block) => {
    const nth = (seen.get(block.label) ?? 0) + 1;
    seen.set(block.label, nth);
    return (counts.get(block.label) ?? 0) > 1 ? nth : undefined;
  });
  const partner: (number | undefined)[] = before.map(() => undefined);
  const taken = new Set<number>();
  const labelsBefore = new Set(before.map((block) => block.label));
  const pass = (accept: (b: TextBlock, a: TextBlock) => boolean) => {
    before.forEach((block, index) => {
      if (partner[index] != null) return;
      const match = after.findIndex((candidate, at) => !taken.has(at) && accept(block, candidate));
      if (match >= 0) { partner[index] = match; taken.add(match); }
    });
  };
  pass((b, a) => a.label === b.label && blockContent(a) === blockContent(b));
  pass((b, a) => a.label === b.label);
  const renamable = (b: TextBlock, a: TextBlock) => (counts.get(b.label) ?? 0) > 1 && b.label !== PREAMBLE_BLOCK &&
    a.label !== PREAMBLE_BLOCK && !labelsBefore.has(a.label);
  pass((b, a) => renamable(b, a) && blockContent(b) !== "" && blockContent(a) === blockContent(b));
  // A numbered rename (`X` -> `X 3`) needs a content tie too (round 38
  // review): the same content, or the before block's first non-empty content
  // line kept as a line. Unrelated content under `X N` is a removal.
  const contentTie = (b: TextBlock, a: TextBlock) => {
    const was = blockContent(b);
    const now = blockContent(a);
    if (was === now) return true;
    const first = was.split("\n").map((text) => text.trim()).find((text) => text !== "");
    return first != null && now.split("\n").some((text) => text.trim() === first);
  };
  pass((b, a) => {
    const key = labelKey(b.label);
    const other = labelKey(a.label);
    return renamable(b, a) && other.startsWith(key) && /^[\s_-]*\d+$/u.test(other.slice(key.length)) && contentTie(b, a);
  });
  const pairs: BlockPair[] = [];
  const removed: BlockComparison["removed"] = [];
  before.forEach((block, index) => {
    const occurrence = occurrences[index];
    const at = partner[index];
    if (at == null) removed.push({ ...block, ...(occurrence != null ? { occurrence } : {}) });
    else pairs.push({ before: block, after: after[at]!, ...(occurrence != null ? { occurrence } : {}) });
  });
  return { pairs, removed, added: after.filter((_, at) => !taken.has(at)) };
}

export function blockReport(id: string, line: number, beforeBody: string[], afterBody: string[], { criteriaWiped = false } = {}) {
  const comparison = compareBlocks(contentBlocks(beforeBody), contentBlocks(afterBody));
  const labelled = <T extends TextBlock>(blocks: T[]) => blocks.filter((block) => block.label !== PREAMBLE_BLOCK);
  const removed = labelled(comparison.removed);
  // `body --drop-criteria` reports the wiped criteria blocks in its one
  // criteria receipt and W276 (#257): no second `removed non-empty block` or W280.
  const wipedBlock = (block: TextBlock) => criteriaWiped && block.label !== PREAMBLE_BLOCK && isCriteriaLabel(block.label);
  const added = labelled(comparison.added);
  const renamed = comparison.pairs.filter(({ before, after }) => before.label !== after.label)
    .map(({ before, after }) => ({ from: before.label, to: after.label }));
  const size = (block: TextBlock) => ({ label: block.label, lines: block.lines.length, bytes: Buffer.byteLength(block.lines.join("\n"), "utf8") });
  // The text gate keeps its round-36 meaning: a block whose content is gone.
  const lost: { label: string; lines: number; bytes: number; emptied?: true }[] = [];
  for (const block of comparison.removed) if (blockContent(block) !== "") lost.push(size(block));
  for (const { before, after } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") lost.push({ ...size(before), emptied: true });
  }
  const warnings: Diagnostic[] = [];
  const name = (label: string, occurrence?: number) =>
    `${label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**`}${occurrence != null ? ` (occurrence ${occurrence})` : ""}`;
  const record = (change: "removed" | "emptied" | "shrunk", before: TextBlock, after: TextBlock | undefined, occurrence?: number) => {
    const lines = { before: nonEmptyLines(before), after: after ? nonEmptyLines(after) : 0 };
    const bytes = { before: trimmedBytes(before), after: after ? trimmedBytes(after) : 0 };
    const verb = change === "shrunk" ? "shrank" : change;
    warnings.push({
      code: "W280", id, line,
      message: `${verb} block ${name(before.label, occurrence)}: ${lines.before} → ${lines.after} non-empty lines, ${bytes.before} → ${bytes.after} bytes`,
      label: before.label, ...(occurrence != null ? { occurrence } : {}), change, lines, bytes,
    });
  };
  for (const block of comparison.removed) if (nonEmptyLines(block) > 0 && !wipedBlock(block)) record("removed", block, undefined, block.occurrence);
  const shrunk: string[] = [];
  for (const { before, after, occurrence } of comparison.pairs) {
    if (blockContent(before) !== "" && blockContent(after) === "") record("emptied", before, after, occurrence);
    else if (nonEmptyLines(after) < nonEmptyLines(before)) {
      record("shrunk", before, after, occurrence);
      shrunk.push(`${name(before.label, occurrence)} ${nonEmptyLines(before)} → ${nonEmptyLines(after)}`);
    }
  }
  let delta = "";
  if (removed.length > 0 || added.length > 0 || renamed.length > 0) {
    const labels = [...new Set([...removed, ...added].map((block) => block.label))];
    const renames = renamed.map(({ from, to }) => `${from} → ${to}`).join(", ");
    delta = `body blocks: +${added.length} -${removed.length}${labels.length ? ` (${labels.join(", ")})` : ""}${renames ? `; renamed ${renames}` : ""}\n`;
    const named = removed.filter((block) => !wipedBlock(block));
    if (named.length > 0) {
      const names = named.map((block) => `${block.label} (${block.lines.length} lines, ${Buffer.byteLength(block.lines.join("\n"), "utf8")} bytes)`).join("; ");
      delta += `removed non-empty block(s) from this body: ${names}; use --append or edit only that block if this was accidental\n`;
    }
  }
  const shrinkNotice = shrunk.length === 0 ? "" :
    `warning: W280 #${id} blocks shrank (non-empty lines): ${shrunk.slice(0, 3).join(", ")}${shrunk.length > 3 ? `, … ${shrunk.length - 3} more` : ""}\n`;
  const changes = removed.length > 0 || added.length > 0 || renamed.length > 0
    ? { added: added.map((block) => block.label), removed: removed.map(size), ...(renamed.length > 0 ? { renamed } : {}) }
    : undefined;
  const wipedCriteria = removed.filter(wipedBlock).map(size);
  return { delta, changes, added: added.map((block) => block.label), renamed, lost, warnings, shrinkNotice, wipedCriteria };
}

export function duplicateLabelNotice(id: string, body: string[], offset: number): string {
  const fenced = fencedLines(body, true);
  const visibility = bodyVisibility(body, fenced);
  const seen = new Map<string, number[]>();
  for (const block of labelBlocksIn(body, 1, body.length, fenced, visibility)) {
    seen.set(block.label, [...(seen.get(block.label) ?? []), offset + block.line]);
  }
  return [...seen].filter(([, at]) => at.length > 1).map(([label, at]) =>
    `warning: duplicate label **${label}** in #${id} (${at.map((line) => `L${line}`).join(", ")}); ` +
    "--before, --drop-block and --move-evidence refuse it until one copy is renamed in a body rewrite\n").join("");
}

export function pointerBlockRefusal(ledger: ReturnType<typeof parseLedger>, file: string, idText: string, label: string, flag: string, occurrence?: number): CliResult | undefined {
  if (!isPointerLabel(label)) return undefined;
  let chosen: number | undefined;
  if (occurrence !== undefined) {
    const body = bodyBlocksFor(ledger, idText)[0];
    if (!body) return undefined;
    const payload = ledger.lines.slice(body.line, body.end);
    const fenced = fencedLines(payload, true);
    const copy = labelBlocksIn(payload, 1, payload.length, fenced, bodyVisibility(payload, fenced)).filter((entry) => entry.label === label)[occurrence - 1];
    // Out of range: the verb itself names the valid range.
    if (!copy) return undefined;
    chosen = body.line + copy.line;
  }
  const pointer = inPlaceMarkers(ledger).find((marker) => marker.kind === "evidence" && marker.id === idText && !marker.inKeptBody &&
    (chosen === undefined ? (ledger.lines[marker.line - 2] ?? "").startsWith(`**${label}**`) : marker.line - 1 === chosen));
  if (!pointer) return undefined;
  return err(`issuemd body ${flag}: **${label}** at L${pointer.line - 1} is an archive pointer (#${idText} evidence ${pointer.sha16}), not evidence; ` +
    `这是外移指针，用 \`--from-archive\`: put the archived rounds back with 'issuemd body ${file} ${idText} --from-archive', then edit them\n`, 2);
}

export function labelListingDetail(labels: { label: string; line: number }[], blockLine: number, available: string[]): Map<string, string> {
  const detail = new Map<string, string>();
  for (const name of available) {
    const at = labels.filter(({ label }) => label === name).map(({ line }) => `L${blockLine + line - 1}`);
    detail.set(name, ` (${at.join(", ")})${isCriteriaLabel(name) ? " (criteria)" : ""}` +
      (at.length > 1 ? ` — ×${at.length}, add --occurrence N` : ""));
  }
  return detail;
}

export const REVIEW_FAMILY_LABEL = /^((?:复核|复测|复跑)记录（\d{4}-\d{2}-\d{2}）)(?: \d+)?$/u;

/**
 * The row a `body --body-file`/`--append`/`--move-evidence` write edits, or
 * the refusal: missing, sharing a row, or closed.
 */
export function writableIssue(ledger: ReturnType<typeof parseLedger>, file: string, idText: string): NonNullable<ReturnType<typeof findRow>> | CliResult {
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("body", idText);
  const refused = perIdRefusal("body", idText, found);
  if (refused) return refused;
  if (found.table === "closed") {
    return err(`issuemd body: #${idText} is closed; a closed issue has no body. ` +
      `To record a review or retest, append a note without reopening: issuemd close ${file} ${idText} --note TEXT (or --note-file PATH|-). ` +
      `To edit the body itself: issuemd reopen ${file} ${idText}, edit, then close again; the default close backs the body up to ${archiveNameHint(file)} ` +
      `(reopen restores it; --keep-body only if you want it inline in 附录)\n`, 2);
  }
  return found;
}

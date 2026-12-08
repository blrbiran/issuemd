/**
 * `sync --guide | --fix-tables | --titles` (round 73 Task 11): rewrite the
 * managed guide blocks, repair tables that lost their separator, and bring
 * table summaries and body titles back in line.
 *
 * @internal
 */
import { err } from "../../cli-result.js";
import { formatDiagnostics } from "../../cli-format.js";
import { bodyIdsOf } from "../../document-index.js";
import { parseLedger, type Diagnostic } from "../../ledger.js";
import { formatRow, guideBlockLines, insertLines, markerPair, removeLines, replaceCell, rewriteBlock, statusBlockLines, tableRange, unescapeCell } from "../../ledger-edit.js";
import { spanText } from "../../ledger-read.js";
import { matchProgressCue } from "../../progress-matcher.js";
import type { Planner } from "../types.js";

/** A sync mode that takes nothing beyond the ledger. */
export type NoInput = Record<string, never>;

export const planSyncGuide: Planner<NoInput> = (snap) => {
  let lines = snap.source.loaded.lines;
  // Only the owning section counts. A lookalike marker indented under a
  // list in 附录 used to make the rewrite silently do nothing ("(no
  // changes)", exit 0) while check kept failing. Each block is rewritten
  // against a fresh parse because the first rewrite shifts every later line.
  const blocks = [
    { title: "怎么用", begin: "<!-- issuemd:guide:begin -->", end: "<!-- issuemd:guide:end -->", content: guideBlockLines() },
    { title: "状态口径", begin: "<!-- issuemd:statuses:begin -->", end: "<!-- issuemd:statuses:end -->", content: statusBlockLines() },
  ];
  for (const block of blocks) {
    const section = parseLedger(lines.join("\n")).sections
      .find((candidate) => candidate.level === 2 && candidate.title === block.title);
    if (!section) return err(`issuemd sync --guide: the ${block.title} section is missing\n`, 3);
    const range = { start: section.line_start, end: section.line_end };
    if (!markerPair(lines, block.begin, block.end, range)) {
      return err(
        `issuemd sync --guide: 「${block.title}」 must contain exactly one ordered ${block.begin} / ${block.end} pair\n`,
        3,
      );
    }
    lines = rewriteBlock(lines, block.begin, block.end, block.content, range);
  }
  let remaining: Diagnostic[] = [];
  return {
    change: { candidate: lines },
    gate: {
      receipt: "sync --guide",
      observeCheck(report) { remaining = report.warnings.filter(({ code }) => code === "W203"); },
    },
    finish(result) {
      if (result.code !== 0 || remaining.length === 0) return result;
      const heading = `issuemd sync --guide: ${snap.dryRun ? "candidate " : ""}W203 references need manual review (correct or remove the reference, or restore the section):\n`;
      return { ...result, stderr: result.stderr + heading + formatDiagnostics(remaining) + "\n" };
    },
  };
};

export const planSyncFixTables: Planner<NoInput> = (snap) => ({
  change: { candidate: fixTables(snap.source.loaded.lines, snap.source.ledger) },
  gate: { receipt: "sync --fix-tables" },
});

export type SyncTitlesInput = {
  prefer: "body" | "table";
  /** `--prefer` as given (undefined when absent: the body is preferred, but not chosen). */
  preferGiven: string | undefined;
  moveProgress: boolean;
  dropProgress: boolean;
};

export const planSyncTitles: Planner<SyncTitlesInput> = (snap, { prefer, preferGiven, moveProgress, dropProgress }) => {
  const { loaded, ledger } = snap.source;
  // Keyed by the full id: `21` and `21a` are different issues and must not
  // resolve to the same body block.
  const byId = new Map([...bodyIdsOf(ledger)].map(([id, list]) => [id, list.at(-1)!] as const));
  const index = tableRange(ledger, "open");
  if (!index) return err("issuemd sync: the 索引 table is missing\n", 3);

  type Change = { id: string; oldSummary: string; title: string; rowLine: number; bodyLine?: number };
  const changes: Change[] = [];
  // Rows sync cannot touch (several ids share one summary) are reported, so
  // "nothing drifted" and "drifted but skipped" no longer look identical.
  const skipped: string[] = [];
  const unmoved: string[] = [];
  for (const row of ledger.rows.open) {
    if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
      const drifted = row.ids
        .map((span) => byId.get(spanText(span)))
        .some((block) => block != null && foldWhitespace(unescapeCell(block.title)) !== foldWhitespace(row.summary));
      if (drifted) skipped.push(row.ids.map(spanText).join(", "));
      continue;
    }
    const id = spanText(row.ids[0]!);
    const block = byId.get(id);
    if (!block) continue;
    // `\|` in a heading renders as `|`: not drift (E106 compares the same way).
    const title = unescapeCell(block.title);
    if (foldWhitespace(title) === foldWhitespace(row.summary)) {
      const progress = moveProgress ? matchProgressCue(row.summary) : undefined;
      if (progress) unmoved.push(
        `issuemd sync --titles --move-progress: #${id} still has W260 progress text ` +
        `${JSON.stringify(progress.cue)} at summary column ${progress.column}. ` +
        "Review the issue, use 'issuemd rename FILE ID <title>', then preserve the progress note with 'issuemd body FILE ID --append --body-file -'.\n",
      );
      continue;
    }
    changes.push({ id, oldSummary: row.summary, title, rowLine: row.line, bodyLine: block.line });
  }
  const skippedNote = skipped.length === 0
    ? ""
    : `issuemd sync --titles: skipped ${skipped.length} multi-id row(s) whose summary differs from a body title ` +
      `(split the row first, then re-run): ${skipped.map((ids) => `#${ids}`).join("; ")}\n`;
  const notes = skippedNote + unmoved.join("");
  // Same contract as every other dry-run: say "(no changes)", give the snapshot (the notes follow it).
  if (changes.length === 0) return { change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true, notesAfterSnapshot: notes } }, gate: {} };

  // Only --prefer body loses the table wording; --prefer table copies it into
  // the heading, so there only real progress words are refused (review 11).
  const progress = changes.filter((change) => prefer === "body" || matchProgressCue(change.oldSummary) != null);
  if (prefer === "body" && progress.length > 0 &&
      (preferGiven !== "body" || (!moveProgress && !dropProgress))) {
    const listed = progress.map(({ id, oldSummary, title }) => `  #${id}  摘要: ${oldSummary}；正文标题: ${title}`).join("\n");
    return err(
      `issuemd sync --titles: ${progress.length} summary(ies) differ from body titles; choosing the body would replace table text, nothing written\n` +
        `${listed}\n` +
        "choose --prefer body --move-progress to preserve the summary in the body, --prefer body --drop-progress to discard it, " +
        "or --prefer table to keep the summary\n",
      3,
    );
  }

  // --prefer table would copy the progress text into the body heading,
  // spreading exactly the drift W260 is about.
  if (prefer === "table" && progress.length > 0) {
    const listed = progress.map(({ id, oldSummary }) => `  #${id}  ${oldSummary}`).join("\n");
    return err(
      `issuemd sync --titles --prefer table: ${progress.length} table summary(ies) carry progress text; nothing written\n` +
        `${listed}\n` +
        "use --prefer body with --move-progress (keep it in the body) or --drop-progress, or rename those issues first\n",
      3,
    );
  }

  let lines = [...loaded.lines];
  for (const change of changes.sort((a, b) => b.rowLine - a.rowLine)) {
    if (prefer === "body") {
      lines[change.rowLine - 1] = replaceCell(lines[change.rowLine - 1]!, 3, change.title);
    } else if (change.bodyLine != null) {
      lines[change.bodyLine - 1] = `### Issue ${change.id}: ${change.oldSummary}`;
    }
  }

  if (prefer === "body" && moveProgress) {
    // Insert from the bottom up so earlier line numbers remain valid.
    const note = (summary: string) => `> **进展（来自旧表）**：${summary}`;
    for (const change of progress.sort((a, b) => (b.bodyLine ?? 0) - (a.bodyLine ?? 0))) {
      if (change.bodyLine == null) continue;
      // Anchor to the heading, not to "heading + 2": a body written with no
      // blank line after its heading would put the note in the next issue.
      const after = lines[change.bodyLine];
      lines = after !== undefined && after.trim() === ""
        ? insertLines(lines, change.bodyLine + 2, [note(change.oldSummary), ""])
        : insertLines(lines, change.bodyLine + 1, ["", note(change.oldSummary), ""]);
    }
  }

  return {
    change: { candidate: lines },
    gate: { receipt: "sync --titles" },
    finish(result) {
      if (result.code !== 0) return notes ? { ...result, stderr: result.stderr + notes } : result;
      const changesNote = changes.map((change) => prefer === "body"
        ? `updated #${change.id} summary: ${JSON.stringify(change.oldSummary)} → ${JSON.stringify(change.title)}`
        : `updated #${change.id} body title: ${JSON.stringify(change.title)} → ${JSON.stringify(change.oldSummary)}`
      ).join("\n");
      const note = changesNote ? `${changesNote}\n` : "";
      return { ...result, stderr: result.stderr + note + notes };
    },
  };
};

export function fixTables(lines: string[], ledger: ReturnType<typeof parseLedger>): string[] {
  const missing = ledger.blocks.filter((block) => !block.separator);
  let result = [...lines];
  for (const block of [...missing].sort((a, b) => b.line - a.line)) {
    const width = block.rows[0]!.length;
    const separator = `|${"---|".repeat(width)}`;
    const inLedgerTable = ledger.sections.some(
      (section) =>
        (section.title === "索引" || section.title === "已关闭") &&
        block.line > section.line_start &&
        block.line <= section.line_end,
    );
    // A short separator (the right number of `---` cells, wrong count) is the
    // case the parser flags as "missing separator". Replacing that row is the
    // only fix that does not leave a malformed data row behind.
    const second = block.rows[1];
    const isShortSeparator =
      second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
    const needsHeader = inLedgerTable && block.rows[0]!.join(" | ") !== COLUMN_HEADERS[width];
    if (isShortSeparator) {
      result = insertLines(removeLines(result, block.line + 1, 1), block.line + 1, [separator]);
    } else if (needsHeader) {
      result = insertLines(result, block.line, [canonicalHeaderLine(width), separator]);
    } else {
      result = insertLines(result, block.line + 1, [separator]);
    }
  }
  return result;
}

export function canonicalHeaderLine(width: number): string {
  return width === 4 ? formatRow(["#", "状态", "P", "摘要"]) : formatRow(["#", "状态", "P", "摘要", "判据"]);
}

export const COLUMN_HEADERS: Record<number, string> = {
  4: "# | 状态 | P | 摘要",
  5: "# | 状态 | P | 摘要 | 判据",
};

export const foldWhitespace = (text: string) => text.trim().replace(/\s+/g, " ");

import { err } from "../../cli-result.js";
import { ledgerVocabulary } from "../../vocabulary.js";
import { locateSection, sectionSeamVisible } from "../../drop.js";
import { archiveInventory, type parseLedger } from "../../ledger.js";
import { hasNonStampMarker } from "../../round-stamps.js";
import { strayAppendixRuns } from "../../stray-appendix.js";
import type { Planner } from "../types.js";

const verb = "issuemd sync --appendix-strays";
type Run = ReturnType<typeof strayAppendixRuns>[number];
type Skip = "nested-heading" | "managed-content" | "ambiguous-appendix" | "unclosed-container";
const span = ({ start, end, totalBytes }: Run) => ({ start, end, bytes: totalBytes });
const interval = ({ start, end }: Run) => `L${start}–L${end}`;

function skipReason(lines: readonly string[], run: Run, singleAppendix: boolean): Skip | undefined {
  if (!singleAppendix) return "ambiguous-appendix";
  if (run.gap.next === "nested-heading") return "nested-heading";
  if (run.gap.next === "managed") return "managed-content";
  for (let line = run.gap.from; line < run.gap.to; line++) {
    if (hasNonStampMarker(lines[line - 1]!)) return "managed-content";
  }
  return sectionSeamVisible(["### Unclassified appendix", "", ...lines.slice(run.gap.from - 1, run.gap.to - 1)]) ? undefined : "unclosed-container";
}

const runKey = (run: Run, line: (input: number) => number) => JSON.stringify([
  line(run.start), line(run.end), run.totalLines, run.textLines, run.totalBytes, run.after,
]);

/** An insertion-only repair. The final gate uses the same H3 selector that
 * would later archive/drop the generated section, not just W284's heuristic. */
export const planSyncAppendixStrays: Planner<Record<never, never>> = (snap) => {
  const { loaded, ledger } = snap.source;
  const lines = loaded.lines;
  const used = new Set(ledger.sections.map(({ title }) => title));
  const singleAppendix = archiveInventory(ledger).appendices.length === 1;
  const additions: { at: number; lines: string[]; title: string; heading: number; end: number; shift: number; run: Run }[] = [];
  const skipped: { run: Run; reason: Skip }[] = [];
  let n = 0;
  let shift = 0;
  const unsorted = ledgerVocabulary(lines).unsortedAppendix;
  for (const run of strayAppendixRuns(ledger)) {
    const reason = skipReason(lines, run, singleAppendix);
    if (reason) { skipped.push({ run, reason }); continue; }
    let title: string;
    do title = `${unsorted} ${++n}`; while (used.has(title));
    used.add(title);
    let at = run.gap.from;
    while (at < run.start && lines[at - 1]?.trim() === "") at++;
    const separator = lines[at - 2]?.trim() !== "";
    const added = [...(separator ? [""] : []), `### ${title}`, ""];
    const heading = at + shift + Number(separator);
    shift += added.length;
    additions.push({ at, lines: added, title, heading, end: run.gap.to + shift, shift, run });
  }

  const report = additions.map(({ run, title }) => `${interval(run)}: ${snap.dryRun ? "would wrap" : "wrapped"} as ### ${title}\n`).join("") +
    skipped.map(({ run, reason }) => `${interval(run)}: skipped (${reason})\n`).join("");
  const extra = { appendixStrays: {
    wrapped: additions.map(({ run, title }) => ({ ...span(run), title })),
    skipped: skipped.map(({ run, reason }) => ({ ...span(run), reason })),
  } };
  if (additions.length === 0) return {
    change: { unchanged: { preview: snap.dryRun, diff: false, snapshotNote: true, notesBeforeSnapshot: report, report, extra } },
    gate: {},
  };

  const candidate: string[] = [];
  let from = 0;
  for (const entry of additions) {
    while (from < entry.at - 1) candidate.push(lines[from++]!);
    candidate.push(...entry.lines);
  }
  while (from < lines.length) candidate.push(lines[from++]!);

  // Skipped runs remain at their old text after accounting for inserted lines.
  let offset = 0;
  let index = 0;
  const expected = skipped.map(({ run }) => runKey(run, (line) => {
    while (index < additions.length && additions[index]!.at <= line) offset = additions[index++]!.shift;
    return line + offset;
  }));
  const validateCandidate = (next: ReturnType<typeof parseLedger>) => {
    for (const { title, heading, end } of additions) {
      const section = locateSection(next, `### ${title}`);
      if ("error" in section || section.from !== heading || section.to !== end) {
        return err(`${verb}: ### ${title} would not cover exactly its reviewed physical range; nothing written\n`, 3);
      }
    }
    const actual = strayAppendixRuns(next).map((run) => runKey(run, (line) => line));
    if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) {
      return err(`${verb}: the resulting W284 ranges do not match the reviewed repair; nothing written\n`, 3);
    }
    return undefined;
  };
  return {
    change: { candidate },
    gate: { report, extra, validateCandidate,
      previewInsertions: additions.map(({ at, lines }) => ({ before: at - 1, count: lines.length })),
      receipt: `sync --appendix-strays: wrapped ${additions.length} run(s)`,
      previewReceipt: `sync --appendix-strays: wrap ${additions.length} run(s)` },
  };
};

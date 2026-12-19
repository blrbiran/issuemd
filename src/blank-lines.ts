import { archiveInventory, KEPT_BODY_VERSION_V3, locateArchivePayload, type parseLedger } from "./ledger.js";
import { noteProjection } from "./ledger-facts.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { spellingsOf } from "./vocabulary.js";

const CLOSE_NOTE_HEADS = [...spellingsOf((v) => `### ${v.closeNote} #`)];

type Ledger = ReturnType<typeof parseLedger>;
type BlankRun = { start: number; end: number; lines: number };

const isBlank = (text: string | undefined) => text !== undefined && text.trim() === "";

/** Blank separators in 附录, with managed payloads and literal Markdown protected. */
export function appendixBlankLines(ledger: Ledger): boolean[] {
  const { lines } = ledger;
  const { appendices, archives, masks } = archiveInventory(ledger);
  // Note and criteria records have fenced payloads; pointer and loss records
  // occupy non-blank lines. Kept bodies can contain unmasked blank lines.
  const kept = new Set<number>();
  for (const { section, appendix } of archives) {
    const counted = lines[section.line_start]?.trim() === KEPT_BODY_VERSION_V3;
    const { range } = locateArchivePayload(ledger, counted ? { ...section, line_end: appendix.line_end } : section, masks);
    for (let index = section.line_start - 1; index < (range?.framingEnd ?? section.line_end); index++) kept.add(index);
  }
  const blanks = Array<boolean>(lines.length).fill(false);
  for (const { line_start, line_end } of appendices) {
    let indented = false;
    let pending = line_start;
    for (let index = line_start; index < line_end; index++) {
      const text = lines[index]!;
      if (kept.has(index) || masks.fenced[index] || masks.comments[index] || masks.rawHtml[index]) {
        indented = false;
        pending = index + 1;
      } else if (isBlank(text)) {
        blanks[index] = true;
      } else {
        // For managed-block deletion, preserve blanks between any indented lines.
        const nextIndented = /^[ \t]/.test(text);
        if (indented && nextIndented) blanks.fill(false, pending, index);
        indented = nextIndented;
        pending = index + 1;
      }
    }
  }
  return blanks;
}

const runsByLedger = new WeakMap<Ledger["lines"], BlankRun[]>();

/** Shared by W286, the size metric and the cleanup command. Lines are one-based. */
export function appendixBlankRuns(ledger: Ledger): BlankRun[] {
  const cached = runsByLedger.get(ledger.lines);
  if (cached) return cached;
  noteProjection("blankRuns");
  const { lines } = ledger;
  const { appendices } = archiveInventory(ledger);
  const blanks = appendixBlankLines(ledger);
  const runs: BlankRun[] = [];
  const prose = (line: string | undefined) => line !== undefined && !isBlank(line) && !/^[ \t*+>|#-]/.test(line);
  let noteEdges: { starts: Set<number>; ends: Set<number> } | undefined;
  const betweenNotes = (start: number, end: number) => {
    // Cheap shape check only; inventory proves the actual boundaries.
    if (lines[start - 1] !== "<!-- issuemd:close-note:end -->" || !CLOSE_NOTE_HEADS.some((head) => lines[end]?.startsWith(head))) return false;
    if (!noteEdges) {
      const notes = inventoryCloseNotes(ledger);
      const lost = new Set(notes.lost.map(({ key }) => key));
      const sound = notes.problems.length ? [] : notes.notes.filter(({ key }) => !lost.has(key));
      noteEdges = { starts: new Set(sound.map(note => note.start)), ends: new Set(sound.map(note => note.end)) };
    }
    return noteEdges.ends.has(start) && noteEdges.starts.has(end + 1);
  };
  for (const { line_start, line_end } of appendices) {
    for (let start = line_start; start < line_end; start++) {
      if (!isBlank(lines[start])) continue;
      let end = start + 1;
      let safe = blanks[start];
      // Test the entire physical run. A protected line disqualifies the run,
      // rather than splitting it into smaller, seemingly editable runs.
      while (end < line_end && isBlank(lines[end])) {
        safe = safe && blanks[end];
        end++;
      }
      if (safe && end - start >= 2 && end < line_end && ((prose(lines[start - 1]) && prose(lines[end])) || betweenNotes(start, end))) {
        runs.push({ start: start + 1, end, lines: end - start });
      }
      start = end - 1;
    }
  }
  runsByLedger.set(ledger.lines, runs);
  return runs;
}

export function blankRunLines(ledger: Ledger): number {
  return appendixBlankRuns(ledger).reduce((total, run) => total + run.lines, 0);
}

export function collapseBlankRuns(ledger: Ledger): { lines: string[]; changed: BlankRun[] } {
  const changed = appendixBlankRuns(ledger);
  const lines = [...ledger.lines];
  for (const run of [...changed].reverse()) lines.splice(run.start, run.lines - 1);
  return { lines, changed };
}

/** Collapse separators touching deleted lines, keeping an original separator. */
export function collapseDeletionBlanks(drop: boolean[], blanks: readonly boolean[], replaced: ReadonlySet<number> = new Set(), lines?: readonly string[]): void {
  let start = 0;
  while (start < drop.length) {
    if ((!drop[start] && !blanks[start]) || replaced.has(start)) {
      start++;
      continue;
    }
    let end = start;
    let touched = false;
    let firstBlank = -1;
    while (end < drop.length && !replaced.has(end) && (drop[end] || blanks[end])) {
      if (drop[end]) touched = true;
      else if (firstBlank < 0 || (lines?.[firstBlank] === "" && lines[end] !== "")) firstBlank = end;
      end++;
    }
    if (touched && firstBlank >= 0) {
      for (let index = start; index < end; index++) if (index !== firstBlank) drop[index] = true;
    }
    start = end;
  }
}

/** Remove a proven managed span and collapse its adjoining separators. */
export function removeAppendixBlock(ledger: Ledger, start: number, end: number): string[] {
  const drop = ledger.lines.map((_, index) => index >= start - 1 && index < end);
  collapseDeletionBlanks(drop, appendixBlankLines(ledger));
  return ledger.lines.filter((_, index) => !drop[index]);
}

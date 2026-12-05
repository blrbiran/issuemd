import type { Document } from "./io.js";
import { archiveInventory, bodyBlocks, type Diagnostic, type parseLedger } from "./ledger.js";
import { ARCHIVE_HEADING, archiveHeading, replaceCell, unescapeCell } from "./ledger-edit.js";
import { idText } from "./issue-id.js";
import type { FoundRow } from "./ledger-read.js";

/** One writable read, including the exact source format and filesystem check. */
export type Loaded = { doc: Document; lines: string[]; path: string; links: number; snapshot: string };

export type EditSource = {
  loaded: Loaded;
  ledger: ReturnType<typeof parseLedger>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
};

export type LineEdit = { line: number; text: string };

/** Replacements against the original rows of one write attempt. */
export type EditPlan = { source: EditSource; edits: readonly LineEdit[] };

export function materializeEdits({ source, edits }: EditPlan): string[] {
  const candidate = source.loaded.lines.slice();
  for (const { line, text } of edits) candidate[line - 1] = text;
  return candidate;
}

export function renameEdits({ loaded, ledger }: EditSource, found: FoundRow, id: string, next: string) {
  const edits: LineEdit[] = [];
  const changes: { copy: string; old: string }[] = [];
  const add = (line: number, text: string, copy: string, old: string) => {
    edits.push({ line, text });
    changes.push({ copy, old });
  };
  if (next !== found.row.summary) {
    const { line } = found.row;
    add(line, replaceCell(loaded.lines[line - 1]!, 3, next), "table summary", found.row.summary);
  }
  const block = bodyBlocks(ledger).find((candidate) => idText(candidate.id) === id);
  if (block) {
    const old = unescapeCell(block.title);
    if (old !== next) add(block.line, `### Issue ${id}: ${next}`, "body title", old);
  }
  // Only managed kept bodies in canonical appendix sections have title copies.
  for (const entry of archiveInventory(ledger).archives) {
    if (entry.id !== id) continue;
    const line = entry.section.line_start;
    const match = ARCHIVE_HEADING.exec(loaded.lines[line - 1]!);
    if (match) {
      const old = unescapeCell(match[2]!);
      if (old !== next) add(line, archiveHeading(id, next), "archive title", old);
    }
  }
  return { edits, changes };
}

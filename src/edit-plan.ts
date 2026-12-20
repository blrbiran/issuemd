import { joinDocument, type Document } from "./io.js";
import { bodyBlocksFor } from "./document-index.js";
import { ARCHIVE_HEADING, archiveInventory, parseLedger, type Diagnostic } from "./ledger.js";
import { archiveHeading, replaceCell, unescapeCell } from "./ledger-edit.js";
import { ledgerVocabulary } from "./vocabulary.js";
import type { FoundRow } from "./ledger-read.js";

/**
 * A document with no final newline must not end in a newline after a write.
 * An appended block usually ends in a blank line, and `join("\n")` would turn
 * that blank into a trailing newline — so drop trailing blank lines whenever
 * the source had none.
 *
 * Internal: this is document normalization, not part of the package's public
 * library surface, so it stays out of `io.d.ts`.
 */
export function terminate(
  lines: string[],
  doc: Document,
  original: string[] = [],
  preserveTrailingBlanks = false,
): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  if (!doc.finalNewline) return end === lines.length ? lines : lines.slice(0, end);
  if (preserveTrailingBlanks) return lines;
  // A write never adds blank lines at the end of the file: removing the last
  // body of 正文 used to leave its separating blank line dangling at EOF.
  let kept = 0;
  while (kept < original.length && original[original.length - 1 - kept] === "") kept++;
  const allowed = Math.min(lines.length - end, kept);
  return end + allowed === lines.length ? lines : lines.slice(0, end + allowed);
}

/** One writable read, including the exact source format and filesystem check. */
export type Loaded = {
  doc: Document;
  lines: string[];
  path: string;
  links: number;
  snapshot: string;
  /** When available, the parse of exactly the serialized source bytes. */
  serialized?: ParsedText;
  /** Parse of the normalized text, usable only when its text still matches the document. */
  normalized?: ParsedText;
  /**
   * A ledger laid out from the template (first-run spec §3): `lines` are the
   * template's, these are the file's own (empty) lines, which a diff shows.
   */
  diffBase?: string[];
  /** The ledger file does not exist yet (`new --create`): the commit creates it. */
  absent?: true;
};

export type EditSource = {
  loaded: Loaded;
  ledger: ReturnType<typeof parseLedger>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
};

export type LineEdit = { line: number; text: string };

/** One source plus replacements or the already materialized candidate. */
export type EditPlan = { source: EditSource } & ({ edits: readonly LineEdit[] } | { candidate: string[] });

/** A serialized candidate and the parse of exactly those bytes. */
type ParsedText = { content: string; parsed: ReturnType<typeof parseLedger> };

export function bindWriteSource(loaded: Loaded, serialized: ParsedText): Loaded {
  const { text, bom } = loaded.doc;
  // A literal BOM or residual CRLF can parse differently after restoring
  // the document's encoding BOM or line endings.
  const normalized = (!bom || !text.startsWith("﻿")) && !text.includes("\r\n")
    ? { content: text, parsed: serialized.parsed }
    : undefined;
  return { ...loaded, serialized, normalized };
}

/**
 * The single terminal view of a write attempt: terminate the candidate the way
 * the gate and the commit do, serialize it, and parse it once. `reusable` is a
 * parse already made for the same bytes (the note path makes one to compare
 * archive snapshots); its parse is taken only on an exact content match.
 */
export function finalizeCandidate(
  loaded: Pick<Loaded, "doc" | "lines">,
  lines: string[],
  preserveTrailingBlanks = false,
  reusable?: ParsedText,
): ParsedText {
  const finalLines = terminate(lines, loaded.doc, loaded.lines, preserveTrailingBlanks);
  const content = joinDocument(finalLines, loaded.doc);
  return reusable?.content === content ? reusable : { content, parsed: parseLedger(content) };
}

export function materializeEdits(plan: EditPlan): string[] {
  if ("candidate" in plan) return plan.candidate;
  const candidate = plan.source.loaded.lines.slice();
  for (const { line, text } of plan.edits) candidate[line - 1] = text;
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
  const block = bodyBlocksFor(ledger, id)[0];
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
      if (old !== next) add(line, archiveHeading(id, next, ledgerVocabulary(loaded.lines)), "archive title", old);
    }
  }
  return { edits, changes };
}

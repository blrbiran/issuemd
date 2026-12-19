/**
 * Round 10 (review B1, W293): an English-declared ledger whose structure is
 * still spelled in zh — the 2026-12-14 starter — takes the English spelling.
 * Only structure changes: the H2 headings, the index/closed table headers and
 * the status table header. Generated tokens read in both spellings and stay
 * as written; the guide block and all text are untouched.
 */
import { ledgerTableSection, lineInSection, type parseLedger } from "./ledger.js";
import { formatRow } from "./ledger-edit.js";
import { ledgerVocabulary, tableColumns, ZH_VOCABULARY } from "./vocabulary.js";

export function respellStructure(ledger: ReturnType<typeof parseLedger>): { lines: string[]; change: string } | undefined {
  const words = ledgerVocabulary(ledger.lines);
  if (words.lang !== "en") return undefined;
  const lines = [...ledger.lines];
  const renamed: string[] = [];
  for (const section of ledger.sections) {
    const role = section.role;
    if (section.level !== 2 || !role || section.title !== ZH_VOCABULARY.sections[role]) continue;
    lines[section.line_start - 1] = `## ${words.sections[role]}`;
    renamed.push(`${section.title} → ${words.sections[role]}`);
  }
  let headers = 0;
  for (const kind of ["open", "closed"] as const) {
    const section = ledgerTableSection(ledger.sections, kind);
    const block = section && ledger.blocks.find((candidate) => lineInSection(section, candidate.line));
    if (!block || block.rows[0]?.join("\u0000") !== tableColumns(ZH_VOCABULARY, kind).join("\u0000")) continue;
    lines[block.line - 1] = formatRow([...tableColumns(words, kind)]);
    headers++;
  }
  const range = ledger.statuses.state === "declared" ? ledger.statuses.range : undefined;
  const zhHeader = `| ${ZH_VOCABULARY.statusHeader.join(" | ")} |`;
  if (range) {
    for (let at = range.begin; at < range.end - 1; at++) {
      if (lines[at]!.trim() !== zhHeader) continue;
      lines[at] = `| ${words.statusHeader.join(" | ")} |`;
      headers++;
      break;
    }
  }
  if (renamed.length === 0 && headers === 0) return undefined;
  return {
    lines,
    change: `spelled the structure in English: ${[...renamed, ...headers > 0 ? [`${headers} table header(s)`] : []].join(", ")}`,
  };
}

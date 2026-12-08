/**
 * `split` (round 73 Task 8): give every id of a shared or ranged row a row
 * of its own. Bodies are not invented; the ids left without one are named,
 * and W212 duplicates the split introduces are reported.
 *
 * @internal
 */
import { diagnosticKey } from "../../diagnostic-key.js";
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import { bodyIdsOf } from "../../document-index.js";
import { compareIds, SPLIT_ID_LIMIT, type IdSpan } from "../../issue-id.js";
import type { Diagnostic } from "../../ledger.js";
import { checkParsedLedger } from "../../ledger-check.js";
import { formatRow, insertLines, removeLines } from "../../ledger-edit.js";
import { findRow, spanText } from "../../ledger-read.js";
import type { Planner } from "../types.js";

export type SplitInput = { idText: string };

export const planSplit: Planner<SplitInput> = (snap, { idText }) => {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const found = findRow(ledger, idText);
  if (!found) return missingIssue("split", idText);
  if (!found.inRange && found.row.ids.length === 1) {
    return err(`issuemd split: #${idText} already has a row of its own\n`, 2);
  }
  const total = found.row.ids.reduce((sum, span) => sum + (span.end - span.start + 1), 0);
  if (total > SPLIT_ID_LIMIT) {
    return err(`issuemd split: the row holds ${total} ids; splitting more than ${SPLIT_ID_LIMIT} is refused (split it by hand in parts)\n`, 2);
  }
  const spans: IdSpan[] = found.row.ids
    .flatMap((span) => Array.from({ length: span.end - span.start + 1 }, (_, at): IdSpan => (
      span.start === span.end ? span : { start: span.start + at, end: span.start + at, suffix: "" })))
    .sort(compareIds);
  const { row, table } = found;
  const cells = (id: string) => table === "open"
    ? [id, row.status, row.priority, row.summary]
    : [id, row.status, row.priority, row.summary, row.criteria];
  // A split used to write an empty skeleton body for every id that had none.
  // That turned the row's E102 ("index ID has no body") into silence or a
  // W212 duplicate: one legal write made `check` less honest (dogfood #64).
  // Bodies stay as they are; ids without one keep their E102 and are named.
  const bodyIds = bodyIdsOf(ledger);
  let lines = removeLines(loaded.lines, row.line, 1);
  lines = insertLines(lines, row.line, spans.map((span) => formatRow(cells(spanText(span)))));
  const missing = table === "open"
    ? spans.filter((span) => !bodyIds.has(`${span.start}${span.suffix}`)).map(spanText)
    : [];
  const rowIds = new Set(spans.map(spanText));
  const priorW212 = checkParsedLedger(ledger, file).warnings.filter(({ code }) => code === "W212");
  const priorCounts = new Map<string, number>();
  for (const diagnostic of priorW212) {
    const key = diagnosticKey(diagnostic);
    priorCounts.set(key, (priorCounts.get(key) ?? 0) + 1);
  }
  const addedW212: Diagnostic[] = [];
  return {
    change: { candidate: lines },
    // The ids this row covers are the only E102s split may multiply: they were
    // already reported (once, for the first missing one) before the split.
    gate: {
      receipt: `#${idText} split into ${rowIds.size} rows`,
      tolerate: (diagnostic) => diagnostic.code === "E102" && diagnostic.id != null && rowIds.has(diagnostic.id),
      observeCheck: (report) => {
        const remaining = new Map(priorCounts);
        for (const diagnostic of report.warnings.filter(({ code }) => code === "W212")) {
          const key = diagnosticKey(diagnostic);
          const count = remaining.get(key) ?? 0;
          if (count > 0) remaining.set(key, count - 1);
          else addedW212.push(diagnostic);
        }
      },
    },
    finish: (result: CliResult) => {
      if (result.code !== 0) return result;
      const duplicateIds = [...new Set(addedW212.flatMap(({ id, message }) => [
        ...(id == null ? [] : [id]),
        ...[...message.matchAll(/#(\d+[a-z]?)/g)].map((match) => match[1]!),
      ]))];
      const namedIds = duplicateIds.length <= 3
        ? duplicateIds.map((id) => `#${id}`).join(", ")
        : `#${duplicateIds[0]} … #${duplicateIds.at(-1)} (${duplicateIds.length} ids)`;
      const duplicateNote = addedW212.length > 0
        ? `issuemd split: introduced ${addedW212.length} W212 duplicate-summary warning(s) for ${namedIds}; ` +
          "run 'issuemd rename FILE ID \"…\"' to distinguish them; details: 'issuemd check FILE --json'\n"
        : "";
      if (missing.length === 0) return duplicateNote ? { ...result, stderr: result.stderr + duplicateNote } : result;
      const ids = missing.length <= 3
        ? missing.map((id) => `#${id}`).join(", ")
        : `${missing.length} ids (#${missing[0]}, … (${missing.length - 2} more), #${missing.at(-1)})`;
      const note = `issuemd split: no body block for ${ids}; ` +
        "nothing was invented — write one with 'issuemd body FILE ID --body-file -'\n";
      return { ...result, stderr: result.stderr + duplicateNote + note };
    },
  };
};

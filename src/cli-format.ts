/**
 * Small, pure renderers for diagnostics, row citations and receipts.
 *
 * Nothing here reads a file, touches the archive or decides anything: each
 * function turns already-parsed data into the documented text or JSON shape.
 * Keeping them out of `cli.ts` gives the per-verb adapters one place to look
 * for "how does this diagnostic print".
 */
import { parseLedger, type Diagnostic } from "./ledger.js";
import { isAdvisoryWarning } from "./ledger-check.js";
import { parseId, spanCovers } from "./issue-id.js";
import { spanText } from "./ledger-read.js";
import { LEDGER } from "./cli-text.js";

export function formatDiagnostics(diagnostics: Diagnostic[]): string {
  return diagnostics
    .map((diagnostic) => `  L${diagnostic.line}${diagnostic.id ? ` #${diagnostic.id}` : ""} ${diagnostic.code}: ${diagnosticText(diagnostic)}`)
    .join("\n");
}

/** A diagnostic's message with its next step, the one way every text view prints it. */
export const diagnosticText = ({ message, next }: Pick<Diagnostic, "message" | "next">): string => next ? `${message}; ${next}` : message;

const readFields = [
  "code", "line", "id", "file", "ids", "column", "cue", "message", "next", "expected", "actual", "lines", "candidates", "missingIds", "gapScope",
] as const satisfies readonly (keyof Diagnostic)[];
const readDiagnosticKeys: ReadonlySet<string> = new Set(readFields);
type ReadDiagnostic = Pick<Diagnostic, typeof readFields[number]>;

function diagnosticJson(diagnostic: Diagnostic): ReadDiagnostic {
  // Keep the writer-only and internal fields outside the read contract.
  // Preserve the established key order for check and find outputs.
  return Object.fromEntries(Object.entries(diagnostic).filter(([key]) => readDiagnosticKeys.has(key))) as ReadDiagnostic;
}

/** The same machine-readable findings, regardless of the scope a view inspects. */
export function diagnosticsField(errors: Diagnostic[], warnings: Diagnostic[]) {
  return {
    diagnostics: {
      errors: errors.map(diagnosticJson),
      warnings: warnings.map((warning) => ({ ...diagnosticJson(warning), advisory: isAdvisoryWarning(warning.code) })),
    },
  };
}

/** The same cited-row view for every JSON command that exposes ledger data. */
export function citedRowsField(ledger: ReturnType<typeof parseLedger>) {
  const citedRows = ledger.cited.map(({ line, reason, ids }) => ({ line, reason, ids: (ids ?? []).map(spanText) }));
  return citedRows.length ? { citedRows } : {};
}

/** Round 40 §4: archive-file frames per kind, with payload bytes (lines joined by LF, as hashed). */
export function framesByKind(frames: readonly { kind: string; payload: readonly string[] }[]): Record<string, { frames: number; bytes: number }> {
  const out: Record<string, { frames: number; bytes: number }> = {};
  for (const { kind, payload } of frames) {
    const entry = out[kind] ??= { frames: 0, bytes: 0 };
    entry.frames++;
    entry.bytes += Buffer.byteLength(payload.join("\n"));
  }
  return out;
}

/**
 * A read view of a ledger whose `check` fails must say so: `list`, `counts`
 * and `show` used to exit 0 with no hint while `check` exited 3, so a caller
 * could not tell it was reading a ledger the tool itself rejects (dogfood
 * #63). Exit codes stay 0/1 — reading a broken ledger to repair it is a
 * legitimate use. Errors already described by `unreadableNote` (same lines)
 * are left out, so one bad row is not reported twice.
 */
export function structureNote(errors: Diagnostic[], known: Set<number> = new Set()): string {
  // N is what `check` reports, so the two views agree. Suppressing the note
  // when every error sat on an unreadable row (round 13) left `show` silent
  // on an E108-only ledger; `known` now only picks a readable "first".
  if (errors.length === 0) return "";
  const first = errors.find(({ line }) => !known.has(line)) ?? errors[0]!;
  return `note: 'issuemd check' reports ${errors.length} error(s) (first: ${first.code} L${first.line}` +
    `${first.id ? ` #${first.id}` : ""}); this view may not reflect the ledger\n`;
}

/**
 * A W268 boundary means the criteria a reader sees stop early; the JSON views
 * carry the diagnostic, and the text views say it on stderr (dogfood #124).
 * W281 is the same for a numbered item under the next label (round 39 #241).
 */
export function criteriaCutNote(warnings: Diagnostic[], ids: Set<string>): string {
  return warnings.filter(({ code, id }) => (code === "W268" || code === "W281" || code === "W290") && id != null && ids.has(id))
    .map(({ code, id, line, message }) => {
      if (code === "W290") return `note: #${id} has possible criteria at L${line} outside the canonical criteria (W290); review before closing — see 'issuemd check ${LEDGER}'\n`;
      if (code === "W281") {
        return `note: #${id} criteria list continues at L${line} under another label (W281); that item is not criteria — see 'issuemd check ${LEDGER}'\n`;
      }
      // Each W268 shape gets its own wording: only the bold-line ones have a
      // bold line to point at (round 38 review).
      if (message.includes("code fence after the criteria list")) {
        return `note: #${id} has a code fence after the criteria list at L${line} (W268); review whether the fenced text belongs in the criteria — see 'issuemd check ${LEDGER}'\n`;
      }
      const after = message.includes("prose between criteria") ? "that prose and any list or fence after it may not be criteria"
        : "the list items after that bold line are not criteria";
      return `note: #${id} criteria end at L${line} (W268); ${after} — see 'issuemd check ${LEDGER}'\n`;
    })
    .join("");
}

/** A stderr note for read views when some table rows could not be parsed. */
export function unreadableNote(ledger: ReturnType<typeof parseLedger>): string {
  if (ledger.unreadable.length === 0) return "";
  const listed = ledger.unreadable.slice(0, 5).map(({ line, reason }) => `  L${line}: ${reason}`).join("\n");
  return `warning: ${ledger.unreadable.length} table row(s) could not be read; this result is incomplete ` +
    `(run 'issuemd check'):\n${listed}\n`;
}

/** The unreadable row whose first cell names `id`, if any. */
export function unreadableHolding(ledger: ReturnType<typeof parseLedger>, id: string, rows = ledger.unreadable) {
  const wanted = parseId(id);
  if (!wanted) return undefined;
  return rows.find((row) => (row.ids ?? []).some((span) => spanCovers(span, wanted)));
}

/** A receipt's id list: the first 10, then `… and N more`; `--json` keeps every id. */
export function receiptIds(ids: string[], json: boolean): string {
  if (json || ids.length <= 10) return ids.join(", ");
  return `${ids.slice(0, 10).join(", ")} … and ${ids.length - 10} more`;
}

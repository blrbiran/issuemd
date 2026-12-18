/** Byte-level JSON encoding: payload construction stays with the domain adapter. */
import { parseId } from "./issue-id.js";
import type { CliResult } from "./cli-result.js";

export function jsonPayload(body: object, format: "line" | "pretty" | "pretty-fragment" = "line"): string {
  return JSON.stringify(body, null, format === "line" ? undefined : 2) + (format === "pretty-fragment" ? "" : "\n");
}

/** The `--json` failure envelope for a read command. */
function jsonReadFailure(command: string, result: CliResult): CliResult {
  const { code, stderr, meta } = result;
  if (code === 0 || result.stdout !== "") return result;
  // `show` id misses already include the requested id and ledger snapshot.
  const body = { ok: false, code, command, id: meta?.id, error: stderr.trimEnd(), snapshot: meta?.snapshot };
  return { code, stdout: jsonPayload(body), stderr };
}

/**
 * One JSON object per write, so a script can read `snapshot`, `warnings` and
 * the failure code without scraping stderr (dogfood #164). Text mode never
 * reaches this function. On failure stdout still carries the envelope and
 * stderr keeps the human text; the exit code is unchanged.
 */
function jsonWriteResult(command: string, result: CliResult): CliResult {
  if (result.code !== 0) {
    const body: Record<string, unknown> = { ok: false, code: result.code, command, error: result.stderr.trimEnd() };
    if (result.meta?.ids) body.ids = result.meta.ids;
    else if (result.meta?.id) body.id = result.meta.id;
    if (result.meta?.prose) body.prose = result.meta.prose;
    if (result.meta?.conflict) body.conflict = result.meta.conflict;
    if (result.meta?.existing) {
      const { ids, summary } = result.meta.existing;
      if (ids.length === 1 && parseId(ids[0]!)) body.existingId = ids[0];
      else body.existingIds = ids;
      body.existingSummary = summary;
    }
    if (result.meta?.snapshot) body.snapshot = result.meta.snapshot;
    if (result.meta?.dryRun != null) body.dryRun = result.meta.dryRun;
    if (result.meta?.report) body.report = result.meta.report;
    if (result.meta?.nextCommand) body.nextCommand = result.meta.nextCommand;
    if (result.meta?.order) body.order = result.meta.order;
    if (result.meta?.orderReason) body.orderReason = result.meta.orderReason;
    if (result.expungedTo !== undefined) body.expungedTo = result.expungedTo;
    if (result.code === 4) Object.assign(body, result.meta?.retry);
    return { code: result.code, stdout: jsonPayload(body), stderr: result.stderr };
  }
  const meta = result.meta;
  const body: Record<string, unknown> = { ok: true, code: 0, command };
  if (meta?.id) body.id = meta.id;
  if (meta?.ids) body.ids = meta.ids;
  body.dryRun = meta?.dryRun ?? false;
  if (meta?.snapshot) body.snapshot = meta.snapshot;
  if (meta?.snapshotBefore) body.snapshotBefore = meta.snapshotBefore;
  if (meta?.inputs) body.inputs = meta.inputs;
  if (meta?.ifUnchanged) body.ifUnchanged = meta.ifUnchanged;
  if (meta?.receipt) body.receipt = meta.receipt;
  // Text mode carries notices on stderr (W250, skip notes, drop receipts,
  // W201 hints). A --json caller must still see them; fold every non-receipt
  // line into `report` so nothing a text user learns is lost (review finding 2).
  // `commit` prints meta.report on stderr too; subtract it line by line (as a
  // multiset) so each notice appears once in `report` (dogfood #204).
  const reported = new Map<string, number>();
  for (const line of (meta?.report ?? "").split("\n")) if (line) reported.set(line, (reported.get(line) ?? 0) + 1);
  const stray = result.stderr.split("\n")
    .filter((line) => {
      if (line === "" || line.startsWith("wrote ") || line.startsWith("snapshot: ") || line.startsWith("next: ")) return false;
      const left = reported.get(line) ?? 0;
      if (left === 0) return true;
      reported.set(line, left - 1);
      return false;
    })
    .join("\n");
  const report = [meta?.report?.trimEnd(), stray].filter(Boolean).join("\n");
  if (report) body.report = report + "\n";
  if (meta?.plan) body.plan = meta.plan;
  if (meta?.nextCommand) body.nextCommand = meta.nextCommand;
  if (meta?.unreplayable) body.unreplayable = meta.unreplayable;
  if (meta?.diff) body.diff = meta.diff;
  if (meta?.extra) Object.assign(body, meta.extra);
  body.warnings = meta?.warnings ?? [];
  // `new` prints only the id on stdout; keep it reachable for scripts.
  const printed = result.stdout.trim();
  // A dry run prints the diff on stdout; `diff` already carries it (dogfood #212).
  if (printed && printed !== "(no changes)" && printed !== meta?.diff?.trim()) body.stdout = printed;
  if (printed === "(no changes)") body.noChanges = true;
  return { code: 0, stdout: jsonPayload(body), stderr: "" };
}

/** Pre-dispatch write refusals omit the positional ID. Existing read payloads win. */
export function renderEnvelope(command: string, result: CliResult, mode: "read" | "write", id?: string): CliResult {
  if (mode === "read") return jsonReadFailure(command, result);
  const tagged = id != null && /^[0-9]+[a-z]?$/i.test(id) && !result.meta?.id && !result.meta?.ids
    ? { ...result, meta: { ...result.meta, id } }
    : result;
  return jsonWriteResult(command, tagged);
}

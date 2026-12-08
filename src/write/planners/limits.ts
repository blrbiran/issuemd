/**
 * `limits` (round 73 Task 8): write, update or clear the body-limits marker.
 *
 * @internal
 */
import { err, type CliResult } from "../../cli-result.js";
import { effectiveLimits, LIMITS_MARKER, limitsRecords, type parseLedger } from "../../ledger.js";
import { insertLines, removeLines } from "../../ledger-edit.js";
import type { Planner } from "../types.js";

export function writeLimitsMarker(lines: string[], ledger: ReturnType<typeof parseLedger>, values: { bodyBytes: number; bodyLines: number } | null): string[] {
  const records = limitsRecords(ledger);
  if (values == null) {
    let updated = [...lines];
    for (const record of [...records].reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const marker = `${LIMITS_MARKER} body-bytes=${values.bodyBytes} body-lines=${values.bodyLines} -->`;
  if (records.length > 0) {
    let updated = [...lines];
    updated[records[0]!.line - 1] = marker;
    for (const record of records.slice(1).reverse()) updated = removeLines(updated, record.line, 1);
    return updated;
  }
  const firstH2 = ledger.sections.find((section) => section.level === 2)?.line_start ?? lines.length + 1;
  const at = firstH2 > 1 && lines[firstH2 - 2]?.trim() === "" ? firstH2 - 1 : firstH2;
  return insertLines(lines, at, [marker]);
}

export type LimitsInput = {
  clear: boolean;
  /** The raw `--body-bytes` / `--body-lines` values, validated after the marker check. */
  bytes: string | undefined;
  lines: string | undefined;
};

const positive = (raw: string, flag: string): number | CliResult => {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    return err(`issuemd limits: ${flag} expects a positive whole number, got '${raw}'\n`, 2);
  }
  return Number(raw);
};

export const planLimits: Planner<LimitsInput> = (snap, { clear, bytes, lines: linesOption }) => {
  const { loaded, ledger } = snap.source;
  const unsafe = limitsRecords(ledger).filter(({ unsafeToRewrite }) => unsafeToRewrite);
  if (unsafe.length > 0) {
    const locations = unsafe.map(({ line }) => `L${line}`).join(", ");
    return err(`issuemd limits: W267 the limits marker must be a standalone comment (${locations}); repair it without removing neighboring text\n`, 2);
  }
  const current = effectiveLimits(ledger);
  const values = { bodyBytes: current.bodyBytes, bodyLines: current.bodyLines };
  if (bytes != null) {
    const parsed = positive(bytes, "--body-bytes");
    if (typeof parsed !== "number") return parsed;
    values.bodyBytes = parsed;
  }
  if (linesOption != null) {
    const parsed = positive(linesOption, "--body-lines");
    if (typeof parsed !== "number") return parsed;
    values.bodyLines = parsed;
  }
  const candidate = writeLimitsMarker(loaded.lines, ledger, clear ? null : values);
  const change: string[] = [];
  if (values.bodyBytes !== current.bodyBytes) change.push(`body-bytes ${current.bodyBytes} → ${values.bodyBytes}`);
  if (values.bodyLines !== current.bodyLines) change.push(`body-lines ${current.bodyLines} → ${values.bodyLines}`);
  const receipt = clear ? "limits cleared" : `limits ${change.join(", ") || "marker updated"}`;
  return { change: { candidate }, gate: { receipt } };
};

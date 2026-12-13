import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { err, type CliResult, type RetryDetail, type RetryReason } from "./cli-result.js";
import { readBytesNoFollow } from "./io.js";
import { snapshotOf } from "./ledger-document.js";
import { isCalendarDate } from "./body-manifest.js";

/**
 * The preview-token and I/O-failure helpers (#251, #242), split out of cli.ts
 * so the write engine can live in its own module (round 67). `cli.ts` keeps
 * re-exports, so the module's exported surface is unchanged (the
 * exported-surface gate compares names, kinds and resolved signatures, not file layout).
 */

/** Bare S binds only content; the reviewed token adds identity, inputs and operation. */
const IF_UNCHANGED = /^([0-9a-f]{16})(?:-([0-9a-f]{48})(?:-(r[12])-(\d{4}-\d{2}-\d{2})-([0-9a-f]{64}))?)?$/;
const IF_UNCHANGED_LEGACY = /^([0-9a-f]{16})-(?:[0-9a-f]{16}|[0-9a-f]{32})$/;

export type ReviewedVersion = "r1" | "r2";
export type ParsedIfUnchanged = {
  ledger: string; identity?: string; inputs?: string; operation?: string; legacy?: true;
  reviewedEffect?: { version: ReviewedVersion; date: string; hash: string };
};

/** Both older token layouts are recognized solely to ask for another preview. */
export function parseIfUnchanged(value: string): ParsedIfUnchanged | undefined {
  const legacy = IF_UNCHANGED_LEGACY.exec(value);
  if (legacy) return { ledger: legacy[1]!, legacy: true };
  const match = IF_UNCHANGED.exec(value);
  if (!match) return undefined;
  const [, ledger, guard, version, date, hash] = match;
  if (date != null && !isCalendarDate(date)) return undefined;
  if (guard == null) return { ledger: ledger! };
  return {
    ledger: ledger!, identity: guard.slice(0, 16), inputs: guard.slice(16, 32), operation: guard.slice(32),
    ...(date != null ? { reviewedEffect: { version: version === "r2" ? "r2" : "r1", date, hash: hash! } } : {}),
  };
}

export function reviewedLedgerToken(guard: string, date: string, effect: string, version: ReviewedVersion = "r1"): string {
  const prefix = `${guard}-${version}-${date}`;
  const hash = createHash("sha256").update(prefix).update("\0").update(effect, "utf8").digest("hex");
  return `${prefix}-${hash}`;
}

/**
 * The 16-hex digest of the input bytes a write read (#251). Each part is
 * hashed as `flag\0len\0bytes`, so a byte cannot move between two inputs, or
 * from one flag to another, without changing the digest.
 */
export function inputDigest(parts: { flag: string; bytes: Buffer }[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(`${part.flag}\0${part.bytes.length}\0`, "utf8");
    hash.update(part.bytes);
  }
  return hash.digest("hex").slice(0, 16);
}

/** Hash the bytes on disk at refusal time, including bytes a parser would reject. */
export function currentSnapshot(file: string | undefined): string | null {
  if (file == null || file === "-") return null;
  try {
    const current = readBytesNoFollow(realpathSync(file));
    return current ? snapshotOf(current.raw) : null;
  } catch {
    return null;
  }
}

export function retryResult(message: string, detail: RetryDetail & { reason: RetryReason; snapshot: string | null }): CliResult {
  return { code: 4, stdout: "", stderr: message, meta: { retry: detail } };
}

/** The minimum a refusable operation carries: the file and this run's preview gate. */
type PreviewContext = { readonly file?: string };

/** A retryable refusal (exit 4) with the current snapshot of the named file. */
export function retryPreview(context: PreviewContext, message: string, reason: RetryReason, detail: RetryDetail = {}): CliResult {
  const snapshot = detail.snapshot === undefined ? currentSnapshot(context.file) : detail.snapshot;
  return retryResult(message, { ...detail, reason, snapshot });
}

/**
 * A write command could not read its ledger. io's "E130 file changed while
 * being read" means another writer replaced the file mid-read: that is the
 * concurrency case, retryable like every other E130 (exit 4), not an I/O error.
 */
export function openFailure(file: string, e: unknown): CliResult {
  const message = (e as Error).message;
  if (message.startsWith("E130")) {
    return retryResult(`issuemd: E130 '${file}' changed while it was being read; re-read and retry\n`, { snapshot: currentSnapshot(file), reason: "ledger-changed" });
  }
  return err(`issuemd: cannot open '${file}': ${message}\n`, 2);
}

import { lstatSync } from "node:fs";
import type { CommitOptions } from "../cli-commit.js";
import { prepareArchiveForSelection, readArchiveFor, type ArchiveRead } from "../archive-file.js";
import { foldClaims } from "../archive-check-facts.js";
import type { ReuseSnapshot } from "../archive-edit-plans.js";
import { READ_SET_PREFIX, type RunContext } from "../cli-preview.js";
import type { CliResult } from "../cli-result.js";
import { retryPreview } from "../cli-token.js";
import { readBytesNoFollow, sha256Hex } from "../io.js";
import type { parseLedger } from "../ledger.js";

/** Parse precisely the companion bytes bound as a preview dependency. */
export function readCapturedArchive(context: RunContext, ledgerPath: string): ArchiveRead | CliResult {
  const bound = context.reads.find(({ flag }) => flag === `${READ_SET_PREFIX}archive`);
  let stable = false;
  try {
    const archive = readArchiveFor(ledgerPath, { read(path) {
      const actual = readBytesNoFollow(path);
      stable = bound?.spec === path && bound.bytes.toString() === (actual ? `sha256:${sha256Hex(actual.raw)}` : "absent");
      return actual;
    } });
    if (stable || (archive.problem && !archive.missing)) return archive;
    return retryPreview(context, "issuemd: the captured archive changed during planning; re-run --dry-run\n", "plan-changed");
  } catch (error) {
    return { problem: `cannot read the archive file: ${(error as Error).message}` };
  }
}

export function absentArchiveGuard(context: RunContext, path: string): NonNullable<CommitOptions["beforeReplace"]> {
  const recheck = () => {
    try {
      if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return undefined;
    } catch { /* An inaccessible destination cannot prove absence. */ }
    return retryPreview(context, "issuemd sync --archive-lost: the companion appeared or cannot be verified; nothing written. Re-run --dry-run\n", "plan-changed");
  };
  return { verify: recheck, recheck };
}

/** The early reusable-frame census; final prepare still validates relied-on pointers. */
export function reuseSnapshot(path: string, ledger: ReturnType<typeof parseLedger>, includeAll = false): ReuseSnapshot | undefined {
  try {
    const selection = prepareArchiveForSelection(path);
    if ("refusal" in selection) return;
    const { prepared, claimLines } = selection;
    const frames = prepared.current?.parsed.frames ?? [];
    if (!includeAll && !frames.some(({ kind }) => kind === "evidence" || kind === "section")) return;
    function* payloadLines() {
      for (const frame of frames) yield* frame.payload;
    }
    const claimed = foldClaims(ledger, claimLines ?? payloadLines(), frames.some(({ kind }) => kind === "close-note"), "reuse");
    return { prepared, frames, claimed };
  } catch { /* the final prepare reports the original archive failure */ }
  return undefined;
}

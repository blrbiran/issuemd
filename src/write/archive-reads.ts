import { lstatSync } from "node:fs";
import type { CommitOptions } from "../cli-commit.js";
import { reliedPointers } from "../archive-claims.js";
import { prepareArchiveForSelection, readArchiveFor, type ArchiveRead } from "../archive-file.js";
import { foldClaims } from "../archive-check-facts.js";
import type { ReuseSnapshot } from "../archive-edit-plans.js";
import { capturePreviewArchive, READ_SET_PREFIX, type RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import { retryPreview } from "../cli-token.js";
import { readBytesNoFollow, sha256Hex } from "../io.js";
import type { parseLedger } from "../ledger.js";
import { archiveForReservations } from "../archive-reservations.js";
import { reviewedStampArchive } from "./reviewed-ledger.js";
import type { ArchiveView } from "./snapshot.js";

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
export function reviewedArchiveSelection(path: string, ledger: ReturnType<typeof parseLedger>, includeAll = true): ReuseSnapshot | CliResult {
  try {
    const selection = prepareArchiveForSelection(path, reliedPointers(ledger));
    if ("refusal" in selection) return err(`issuemd: ${selection.refusal}; nothing written\n`, selection.code);
    const { prepared, claimLines, loadTransient } = selection;
    const frames = prepared.current?.parsed.frames ?? [];
    function* payloadLines() {
      for (const frame of frames) yield* frame.payload;
    }
    const claimed = includeAll || frames.some(({ kind }) => kind === "evidence" || kind === "section")
      ? foldClaims(ledger, claimLines ?? payloadLines(), frames.some(({ kind }) => kind === "close-note"), "reuse") : new Set<string>();
    return { prepared, frames, claimed, loadTransient };
  } catch (error) {
    return err(`issuemd: cannot select archive frames: ${(error as Error).message}; nothing written\n`, 3);
  }
}

export function reuseSnapshot(path: string, ledger: ReturnType<typeof parseLedger>, includeAll = false): ReuseSnapshot | undefined {
  const selection = reviewedArchiveSelection(path, ledger, includeAll);
  return "code" in selection || (!includeAll && !selection.frames.some(({ kind }) => kind === "evidence" || kind === "section"))
    ? undefined : selection;
}

/** Archive observations used for allocation and explicit closed-record migration. */
export function allocationArchiveReaders(context: RunContext, file: string, ledgerPath: string): Pick<ArchiveView, "allocationArchive" | "closedRecordsArchive"> {
  return {
    allocationArchive: (ledger, reclaim) => {
      let observed = false;
      const reader = reviewedStampArchive(context, ledgerPath, reclaim, (path, digest) => {
        observed = true;
        // Allocation consumes the matching path's content; the reader's guard
        // also protects the exact entry from changes during this invocation.
        if (digest !== "absent") capturePreviewArchive(context, path, digest.replace(/^sha256:/u, ""));
      });
      if (reclaim) {
        const read = reader.read();
        return { read, archive: read.parsed, warning: "", ...(!read.problem ? { matching: true as const } : {}), guard: reader.guard() };
      }
      const result = archiveForReservations(file, ledger, reader.read);
      return { ...result, guard: observed || result.matching ? reader.guard() : undefined };
    },
    closedRecordsArchive: () => {
      let identity: readonly string[] | undefined;
      const reader = reviewedStampArchive(context, ledgerPath, false, (path, digest, stamp) => {
        const [device, inode] = digest === "absent" ? ["", ""] : JSON.parse(stamp) as [string, string];
        identity = [path, digest, device, inode];
      });
      const archive = reader.read();
      return { archive, identity: identity ?? [archive.name ?? "", archive.problem ?? "unverified"], guard: reader.guard() };
    },
  };
}

import { prepareArchiveForPublish, type FrameInput } from "../archive-file.js";
import { archivePointersAfterPublishing, gateCandidate, type CommitOptions, type CommitWithArchiveOptions } from "../cli-commit.js";
import type { Loaded } from "../edit-plan.js";
import type { Diagnostic, parseLedger } from "../ledger.js";

export function gateArchiveCandidate(file: string, loaded: Pick<Loaded, "doc" | "lines" | "normalized">, before: Diagnostic[], candidate: string[], frames: FrameInput[], options: CommitOptions = {}) {
  return gateCandidate(file, loaded, before, candidate, {
    ...options,
    archivedMarkers: { ...options.archivedMarkers, intoFrames: [...(options.archivedMarkers?.intoFrames ?? []), ...frames.map((frame) => frame.payload)] },
  });
}

export function prepareArchiveForFrames(path: string, ledger: ReturnType<typeof parseLedger>, frames: FrameInput[], options: CommitWithArchiveOptions, reviewDates: boolean) {
  const checkedSection = options.retirement?.mode === "retire" && options.retirementArchive
    ? { ...options.retirement.identity, witness: options.retirementArchive.witness } : undefined;
  return prepareArchiveForPublish(path, { pointers: archivePointersAfterPublishing(ledger, frames), selected: options.reuseSnapshot, frames, checkedSection, ...(reviewDates ? { reviewDates: true } : {}) });
}

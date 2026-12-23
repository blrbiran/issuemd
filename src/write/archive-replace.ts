import { fstatSync, lstatSync } from "node:fs";
import { archiveFileFor, type ArchiveWitness, type PublishedArchive } from "../archive-file.js";
import { withRegularFileNoFollow, writeAtomically } from "../io.js";
import { digestFile } from "../sidecar-write.js";
import { err, type CliResult } from "../cli-result.js";
import type { RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import type { Loaded } from "../edit-plan.js";

function sameEntry(path: string, stat: ArchiveWitness["stat"]) {
  try {
    const now = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return !!now?.isFile() && now.dev === stat.dev && now.ino === stat.ino && now.size === stat.size &&
      now.mtimeNs === stat.mtimeNs && now.ctimeNs === stat.ctimeNs;
  } catch { return false; }
}

function exactWitness({ path, stat, sha256 }: ArchiveWitness) {
  const same = (actual: ArchiveWitness["stat"]) => actual.dev === stat.dev && actual.ino === stat.ino && actual.size === stat.size &&
    actual.mtimeNs === stat.mtimeNs && actual.ctimeNs === stat.ctimeNs;
  try {
    return withRegularFileNoFollow(path, (fd, opened) => same(fstatSync(fd, { bigint: true })) && digestFile(fd, opened).sha === sha256 && sameEntry(path, stat)) === true;
  } catch { return false; }
}

/** Replace the ledger after its frames are installed. A reviewed move holds the installed archive still until the rename. */
export function replaceAfterArchiveFrames(context: RunContext, loaded: Loaded, content: string, ownsLock: () => boolean,
  published: PublishedArchive, reviewedMove: boolean) {
  if (!reviewedMove) return writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
  const { verified } = published;
  if (!verified) return { archiveRefusal: err(`issuemd: archive publication in '${published.name}' could not be verified; the ledger was not changed\n`, 3) };
  const stale = (message: string) => retryPreview(context, `issuemd: ${message}; re-run --dry-run\n`, "plan-changed");
  const lookup = () => {
    const location = archiveFileFor(loaded.path);
    return "path" in location && location.path === verified.path ? undefined : stale("the companion archive lookup changed");
  };
  const unchanged = (same: boolean) => same ? undefined : stale("the archive used by the reviewed move changed");
  let refusal: CliResult | undefined;
  const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock,
    () => !(refusal = lookup() ?? unchanged(exactWitness(verified))),
    () => !(refusal = unchanged(sameEntry(verified.path, verified.stat)) ?? lookup()));
  return refusal ? { archiveRefusal: { ...refusal, stderr: `${refusal.stderr}the ledger was not changed; an archive revision may already be present\n` } } : written;
}

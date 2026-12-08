/**
 * The hand-written "(no changes)" results (round 73, spec §13 I9). Their
 * bytes differ by verb, so they are not forced into one shape: each variant
 * says whether it is a preview, carries `meta.diff`, prints notes before (or after) the
 * snapshot line, prints the snapshot line at all, names a plan token, and
 * carries `meta.report` and `meta.extra`.
 * A no-op the gate detects after materializing stays with the executor.
 *
 * @internal
 */
import { snapshotNote, type ApplyMode, type RunContext } from "../cli-preview.js";
import type { CliResult } from "../cli-result.js";
import type { Loaded } from "../edit-plan.js";

export type NoChangesVariant = {
  preview: boolean;
  diff: boolean;
  notesBeforeSnapshot?: string;
  /** Notes after the snapshot line (`sync --titles`). */
  notesAfterSnapshot?: string;
  /** Print the snapshot line on a preview. */
  snapshotNote: boolean;
  plan?: string;
  /** `meta.report`, before `warnings`; the key is kept even when its value is undefined (`body --to-archive`). */
  report?: string | undefined;
  /** `meta.extra`, after `report` (`close --note` replaying the latest note). */
  extra?: Record<string, unknown>;
};

export function noChanges(
  variant: NoChangesVariant,
  context: RunContext,
  loaded: Loaded,
  apply?: ApplyMode,
): CliResult {
  const { preview, diff, notesBeforeSnapshot = "", notesAfterSnapshot = "", plan } = variant;
  const note = preview && variant.snapshotNote ? snapshotNote(context, loaded, apply) : "";
  return {
    code: 0, stdout: "(no changes)\n", stderr: notesBeforeSnapshot + note + notesAfterSnapshot,
    meta: {
      dryRun: preview, snapshot: loaded.snapshot, ...(preview ? {} : { snapshotBefore: loaded.snapshot }),
      ...(diff ? { diff: "(no changes)" } : {}), ...(plan != null ? { plan } : {}),
      ...("report" in variant ? { report: variant.report } : {}), ...(variant.extra ? { extra: variant.extra } : {}), warnings: [],
    },
  };
}

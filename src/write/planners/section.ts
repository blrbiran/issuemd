/**
 * `section --drop | --to-archive | --from-archive` (round 73 Task 10a):
 * delete a custom section, move it to a frame in the archive file (leaving
 * pointer blocks; the executor publishes the frame), or put its pointer
 * blocks back from the frames.
 *
 * @internal
 */
import { createdNote } from "../../cli-commit.js";
import { err, type CliResult } from "../../cli-result.js";
import { archiveNameOf } from "../../archive-file.js";
import { planSectionCandidate } from "../../archive-edit-plans.js";
import { conservationProblem, planSectionRestore, sectionPointers } from "../../compaction.js";
import { freedIds, locateSection, planSectionDrop } from "../../drop.js";
import { joinDocument } from "../../io.js";
import { parseLedger } from "../../ledger.js";
import { checkLedger, checkParsedLedger } from "../../ledger-check.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";

export type SectionInput = {
  mode: "drop" | "to-archive" | "from-archive";
  title: string;
  /** `--occurrence`; `--drop` reports a bad value after the ledger opens (today's order). */
  occurrence: number | undefined | CliResult;
};

export const planSection: Planner<SectionInput> = (snap, { mode, title, occurrence }) => {
  if (typeof occurrence === "object") return occurrence;
  if (mode === "drop") return planDrop(snap, title, occurrence);
  return mode === "from-archive" ? planFromArchive(snap, title, occurrence) : planToArchive(snap, title, occurrence);
};

function planDrop(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const { file } = snap;
  const { ledger } = snap.source;
  const plan = planSectionDrop(ledger, title, occurrence, snap.archive().reservations().archive);
  if ("error" in plan) {
    const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
    return err(`issuemd section: ${plan.error}; nothing written${more}\n`, plan.code);
  }
  const bytes = Buffer.byteLength(plan.removed.join("\n"), "utf8");
  const wanted = title.trim().replace(/^#{2,3}[ \t]+/, "");
  // Name only the guide references W203 will newly report once the heading is
  // gone (dogfood #214: a same-named 附录 H3 is not a reference). Lines after
  // the range are mapped back to their current numbers.
  const guideWarnings = (report: ReturnType<typeof checkParsedLedger>, shift = (line: number) => line) =>
    report.warnings.filter(({ code }) => code === "W203").map(({ line, message }) => ({ at: shift(line), key: `${shift(line)} ${message}` }));
  const existing = new Set(guideWarnings(checkParsedLedger(ledger, file)).map(({ key }) => key));
  const references = guideWarnings(checkLedger(plan.lines.join("\n"), file), (line) => line >= plan.from ? line + plan.removed.length : line)
    .filter(({ key }) => !existing.has(key))
    .map(({ at }) => `L${at}`);
  const report = `section "${wanted}": L${plan.from}–L${plan.to - 1}, ${plan.removed.length} lines, ${bytes} bytes\n` +
    (references.length ? `note: ${references.join(", ")} refer to "${wanted}"; W203 will report them as guide references to a missing heading after the drop (edit them by hand)\n` : "");
  return {
    change: { candidate: plan.lines },
    gate: { report, receipt: `dropped section "${wanted}" (${plan.removed.length} lines, ${bytes} bytes)` },
    finish: (result) => result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: wanted, lines: plan.removed.length, bytes } } } } : result,
  };
}

/** A section-plan refusal, worded for the archive modes. */
function refusal(verb: string, plan: { error: string; code: number; candidates?: string[] }): CliResult {
  const more = plan.candidates?.length ? `\nsections: ${plan.candidates.map((name) => `'${name}'`).join(", ")}` : "";
  const message = plan.error.startsWith("issuemd ") ? plan.error : `${verb}: ${plan.error}`;
  return err(`${message}; nothing written${more}\n`, plan.code);
}

/** Nothing to move or restore: the archive modes' own no-op (no `meta.diff`, `meta.report` kept). */
const unchanged = (snap: WriteSnapshot, report = ""): WritePlan => ({
  change: { unchanged: { preview: snap.dryRun, diff: false, notesBeforeSnapshot: report, snapshotNote: true, report: report || undefined } },
  gate: {},
});

function planFromArchive(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const verb = "issuemd section --from-archive";
  const { ledger } = snap.source;
  const located = locateSection(ledger, title, occurrence, "restore");
  if ("error" in located) return refusal(verb, located);
  const pointers = sectionPointers(ledger, located);
  if (pointers.length === 0) return unchanged(snap);
  const archive = snap.archive().readOrProblem();
  if (!archive.parsed || archive.problem) {
    return err(`${verb}: section "${located.title}" has ${pointers.length} pointer block(s) but ${archive.problem ?? "the archive file cannot be read"}; nothing restored (see 'issuemd check' W278)\n`, 3);
  }
  const restored = planSectionRestore(ledger, title, occurrence, archive.parsed.frames);
  if ("error" in restored) return refusal(verb, restored);
  const own = new Set(pointers.map((pointer) => pointer.marker + 1));
  return {
    change: { candidate: restored.lines },
    gate: {
      report: `section "${located.title}": restore ${restored.restored} pointer block(s) from ${archive.name} (the frames stay there)\n`,
      receipt: `section "${located.title}" restored from ${archive.name}`,
      // The restored pointers go; their frames stay and now match ledger text.
      archivedMarkers: { allowDrop: (marker) => marker.kind === "section" && own.has(marker.line) },
    },
    finish: (result) => result.meta ? { ...result, meta: { ...result.meta, extra: { section: { title: located.title, restored: restored.restored } } } } : result,
  };
}

function planToArchive(snap: WriteSnapshot, title: string, occurrence: number | undefined): WritePlan | CliResult {
  const verb = "issuemd section --to-archive";
  const { loaded, ledger } = snap.source;
  const snapshot = snap.archive().reuseSnapshot(ledger);
  const move = planSectionCandidate(ledger, loaded.lines, title, occurrence, snap.dates().today, snapshot);
  if ("error" in move) return refusal(verb, move);
  if (move.none !== undefined) return unchanged(snap, move.none);
  const { section, run, frames, candidate, restoredAt, report, item } = move;
  const conservation = (original: string[], final: string[]) => conservationProblem(original, final, restoredAt, "section");
  const early = conservation(loaded.lines, candidate);
  if (early) return err(`${verb}: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  // Ids cited only in the moved text stay reserved by the new frame (spec §15.2).
  const reservations = snap.archive().reservations();
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(ledger, parseLedger(joinDocument(candidate, loaded.doc)), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: moving this section out would free ids it reserves by reference (${freed}); nothing written\n`, 3);

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  return {
    change: { candidate },
    frames,
    gate: {
      ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
      report: report + reservations.warning,
      receipt: `section "${section.title}": ${run.payload.length} lines moved to ${archiveName}`,
      archiveRefusal: (reason) => ({ stderr: `issuemd section: ${reason}; nothing written\n` }),
      beforePublish: (lockedLines, finalLines) => {
        const problem = conservation(lockedLines, finalLines);
        return problem ? `conservation check failed: ${problem}` : undefined;
      },
      // Nothing is dropped: the section's earlier pointer blocks stay in place.
      archivedMarkers: { allowDrop: false },
      archiveSummary: true,
    },
    finish(result, { archive: written, preview: planned }) {
      if (result.code !== 0 || !result.meta) return result;
      const archive = written
        ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
        : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
      return {
        ...result,
        stderr: result.stderr + createdNote(written),
        meta: { ...result.meta, extra: { ...result.meta.extra, section: item, ...(archive ? { archive } : {}) } },
      };
    },
  };
}

/**
 * `close FILE ID` (round 73 Task 10b): one id. An open row is planned by
 * `planOpenClose` (criteria promotion, body backup frame, kept body, note and
 * criteria items record); a closed row takes a review note
 * (close-closed.ts `planClosedNote`), resumes as a no-op, or updates its
 * criteria cell (`planClosedRow`).
 *
 * The executor owns the `--if-plan` compare (the token is this planner's:
 * it binds the note candidate and the options, not the final candidate), the
 * 2/3 → 4 wrapping with its lead line, and `meta.plan` on a preview. Every
 * result after the open that carries `meta` names the id (`meta.id`), as
 * before.
 *
 * @internal
 */
import { createdNote } from "../../cli-commit.js";
import { replayCommand, shellWord } from "../../cli-preview.js";
import { err, missingIssue, type CliResult } from "../../cli-result.js";
import type { Values } from "../../cli-shared.js";
import type { CloseNoteInventory } from "../../close-notes.js";
import type { parseLedger } from "../../ledger.js";
import { shellQuote } from "../../cli-text.js";
import { planOpenClose } from "../../close-workflow.js";
import { bodyBlocksFor } from "../../document-index.js";
import { freedIdsNote } from "../../drop.js";
import { criteriaOccurrences, criteriaTextFromOccurrences } from "../../ledger-edit.js";
import { findRow } from "../../ledger-read.js";
import { planBound } from "../../commands/write-shared.js";
import { perIdRefusal } from "../refusals.js";
import type { Planner, WritePlan, WriteSnapshot } from "../types.js";
import { planClosedNote, planClosedRow } from "./close-closed.js";

type Ledger = ReturnType<typeof parseLedger>;

/** The `--note`/`--note-file` text as the command read it: its lines and their digest. */
export type CloseNoteText = { lines: string[]; digest: string };

export type CloseInput = {
  idText: string;
  /** The command's flags, read only. */
  v: Values;
  note: CloseNoteText | undefined;
  /** `--criteria`, or a one-line `--criteria-file`. */
  cellCriteria: string | undefined;
  /** The line count of a `--criteria-file` with more than one line (refused once the body can be looked at). */
  criteriaFileLines: number | undefined;
  supersedes: string | undefined;
  /** The archive file's name for the refusals, resolved when one is printed. Created by the command layer (commands/close.ts closeIO): it does the lstat. */
  archiveNameHint: (file: string) => string;
  /** A retryable "plan no longer matches" refusal (exit 4) with this wording. Created by the command layer (closeIO): retryPreview reads the current snapshot. */
  stale: (message: string) => CliResult;
};

/**
 * The open-row stale-plan wording, single-sourced: planOpenClose's own
 * compare (`bound`, at the point the token is made) and the executor's
 * (`WritePlan.token.stale`) print the same text.
 */
export const closeStaleWording = (file: string, bound?: true) =>
  `issuemd close: --if-plan no longer matches the candidate${bound ? ` ${planBound(file)}` : ""}\n`;

/** What planOpenClose reads, through the snapshot (round 73: no IO of its own). */
export function closeServices(snap: WriteSnapshot, archiveNameHint: (file: string) => string, stale: (message: string) => CliResult) {
  return {
    archiveNameHint,
    quoteFile: shellQuote,
    history: (ledger: Ledger, inventory: CloseNoteInventory, idText: string) => snap.archive().noteHistory(ledger, inventory, idText),
    freedNote: (before: Ledger, after: Ledger) =>
      freedIdsNote(before, after, () => snap.archive().moveReservations().facts),
    stalePlan: (tokenMismatch?: true) => stale(closeStaleWording(snap.file, tokenMismatch)),
    writesSupported: () => snap.archive().writesSupported(),
    identity: () => snap.identityKey(),
  };
}

/** One frame's published or previewed shape in `extra.archive`. */
const archiveOf = (frame: { kind: string; key: string; sha256: string; lines: number; bytes: number; appended: boolean }) => ({
  kind: frame.kind, key: frame.key, sha256: frame.sha256, lines: frame.lines, bytes: frame.bytes, appended: frame.appended,
});

export const planClose: Planner<CloseInput> = (snap, input) => {
  const { idText, criteriaFileLines } = input;
  const { ledger } = snap.source;
  if (criteriaFileLines != null) {
    const owned = bodyBlocksFor(ledger, idText)[0];
    const hasBodyCriteria = !!owned &&
      criteriaTextFromOccurrences(criteriaOccurrences(ledger.lines.slice(owned.line - 1, owned.end))) != null;
    // Before the row is looked at: never wrapped, never names the id.
    return { done: err(
      `issuemd close: --criteria-file has ${criteriaFileLines} lines and a table cell holds one. ` +
        (hasBodyCriteria
          ? "Use --criteria-from-body (the body's **验收判据** has the items), or join them with '；' into one --criteria line. "
          : "Join them with '；' into one --criteria line, or close with --keep-body to keep the body. ") +
        "A multi-line criteria file works with 'issuemd criteria' and 'issuemd narrow', which edit the body.\n",
      2,
    ) };
  }
  const withId = (result: CliResult): CliResult => result.meta ? { ...result, meta: { ...result.meta, id: idText } } : result;
  const planned = planOne(snap, input);
  if ("done" in planned) return planned;
  if ("code" in planned) return withId(planned);
  const { finish } = planned;
  return { ...planned, finish: (result, published) => withId(finish ? finish(result, published) : result) };
};

function planOne(snap: WriteSnapshot, input: CloseInput): WritePlan | CliResult | { done: CliResult } {
  const { file } = snap;
  const { loaded, ledger } = snap.source;
  const { idText, v, note, cellCriteria, supersedes } = input;
  const found = findRow(ledger, idText);
  if (!found) return v["if-plan"] ? input.stale("issuemd close: --if-plan no longer matches the ledger\n") : missingIssue("close", idText);
  // Same row, same diagnosis for every per-id verb: check the row shape
  // before "already closed", or a multi-id closed row reads as a state error.
  const refused = perIdRefusal("close", idText, found);
  if (refused) return refused;
  // One date for every frame this run writes (note, criteria items record,
  // archive frame): the v2 token's preview date when applying one.
  const dates = snap.dates();
  const closeDate = dates.given ?? dates.today;
  // Round 40 §3/§12 R11 (dogfood #265): on an open issue --note closes it.
  // Reaching for it to record a review closed the issue as 已修 by default,
  // so the closed status must be named; print both commands that work.
  // Both are fresh commands (the replay drops --if-plan), so the date is today.
  // A usage refusal, not a stale plan: kept at exit 2 under --if-plan too.
  if (found.table !== "closed" && note && v.status == null) {
    return { done: err(
      `issuemd close: #${idText} is open; --note on an open issue closes it, so name the closed status explicitly.\n` +
        `  to close it:            ${replayCommand(snap.context.argv, new Set(["--if-plan"]), "--status 已修")}\n` +
        `  to only record a review: printf '%s\\n' ${shellWord(`**复核记录（${dates.today}）**：…`)} | ` +
        `issuemd body ${shellWord(file)} ${shellWord(idText)} --append --body-file -\n`,
      2,
    ) };
  }
  if (found.table === "closed") {
    return note ? planClosedNote(snap, { ...input, note }, found, closeDate) : planClosedRow(snap, input, found);
  }
  if (v["replace-archived-criteria"]) {
    return err(`issuemd close: --replace-archived-criteria applies to an already closed id; #${idText} is open\n`, 2);
  }
  const planned = planOpenClose({
    ...closeServices(snap, input.archiveNameHint, input.stale),
    file, v, idText, found, ledger, loaded, baselineWarnings: snap.source.warnings, note, cellCriteria, closeDate, supersedes, withPlan: true,
  });
  if ("code" in planned) return planned;
  const { lines, frame, backup, options, escapedNote, keepBody, overLimit: overLimitOf, plan } = planned;
  // planOpenClose already compared a given token where it made it; the
  // executor's compare of the same token then always passes.
  const token = plan ? { token: { value: plan, stale: closeStaleWording(file, true) } } : {};
  if (backup && frame) {
    return {
      change: { candidate: lines },
      frames: [frame],
      gate: { ...options, archiveRefusal: backup.refusal, archiveSummary: !v["archive-patch"] },
      ...token,
      finish(backedUp, { archive: written, preview }) {
        if (backedUp.code === 0 && preview && backedUp.meta) {
          const planned = preview.frames[0]!;
          return {
            ...backedUp,
            meta: { ...backedUp.meta, extra: { ...backedUp.meta.extra, archive: {
              file: preview.name, ...archiveOf(planned), created: preview.created,
            } } },
          };
        }
        if (backedUp.code !== 0 || !written) return backedUp;
        const described = written.frames[0]!;
        return {
          ...backedUp,
          stderr: backedUp.stderr + createdNote(written) + escapedNote,
          meta: {
            ...backedUp.meta!,
            extra: {
              ...backedUp.meta?.extra,
              archive: { file: written.name, ...archiveOf(described), created: written.created, durable: written.durable },
            },
          },
        };
      },
    };
  }
  return {
    change: { candidate: lines },
    gate: options,
    ...token,
    finish(result) {
      if (keepBody && result.code === 0) {
        const overLimit = overLimitOf();
        const hint = overLimit ? `W201: #${idText} ${overLimit.message}\n` : "";
        return {
          ...result,
          code: 0, stdout: result.stdout,
          stderr: result.stderr + `W250: kept the body of #${idText} by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed\n` + escapedNote + hint,
        };
      }
      return result.code === 0 && escapedNote ? { ...result, stderr: result.stderr + escapedNote } : result;
    },
  };
}

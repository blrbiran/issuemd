import { archiveFileFor, readArchiveFor } from "../archive-file.js";
import { applyToken, readSetContent, readSetIdentity, type RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import { rebasedAppendToken, retryPreview, reviewedLedgerToken, twoSiteReviewToken } from "../cli-token.js";
import { appendByteProof, localAppendEffect, type LocalAppendEffect, type TailAppendScope } from "./local-append-effect.js";
import type { EditSource, Loaded } from "../edit-plan.js";
import type { Diagnostic } from "../ledger.js";
import type { CommitOptions } from "../cli-commit.js";
import { readBytesNoFollow, sha256Hex, testStage } from "../io.js";
import { isCalendarDate } from "../body-manifest.js";

export const reviewedEffectChanged = (context: RunContext) => retryPreview(context,
  "issuemd: E132 the reviewed write effect does not match; re-run --dry-run\n", "plan-changed");

export function proveReviewedInsertion(context: RunContext, source: EditSource,
  gated: { content: string; parsed: EditSource["ledger"]; warnings: Diagnostic[] }, scope: TailAppendScope | undefined, warn: boolean) {
  if (!scope || warn && scope.status === undefined) return undefined;
  const proof = appendByteProof(source, gated.content, scope);
  if (scope.status !== undefined && !proof) return context.gate?.reviewedEffect ? reviewedEffectChanged(context)
    : err("issuemd narrow: cannot prove only the requested status and review bytes would change; nothing written\n", 3);
  return proof && !warn ? localAppendEffect(source, gated, scope, proof, context.gate?.reviewedEffect) : undefined;
}

/** Compare the bytes already finalized by the gate, or make the token for those bytes. */
export function reviewLedgerEffect(context: RunContext, loaded: Loaded, content: string, dryRun: boolean, unchanged: boolean, date?: string, localEffect?: LocalAppendEffect): string | CliResult | undefined {
  const gate = context.gate;
  const submitted = gate?.reviewedEffect;
  if (unchanged) return submitted ? reviewedEffectChanged(context) : undefined;
  if (date == null) return undefined;
  if (!isCalendarDate(date)) return err("issuemd: cannot issue a reviewed write with an invalid date\n", 2);
  if (!dryRun && !submitted) return reviewedEffectChanged(context);
  const version = submitted?.version ?? (localEffect?.twoSite ? "r4" : localEffect?.rebased ? "r3" : localEffect?.exact !== undefined ? "r2" : "r1");
  const prefix = applyToken(context, loaded, version === "r1" ? undefined : gate?.ledger);
  if (version === "r4") {
    const proof = localEffect?.twoSite;
    if (!proof) return reviewedEffectChanged(context);
    const { prefixLines, tailLines, effect } = proof;
    const token = twoSiteReviewToken(prefix, date, prefixLines, tailLines, effect);
    if (submitted?.version === "r4" && !token.endsWith(`-${submitted.hash}-${submitted.prefixLines}-${submitted.tailLines}`)) return reviewedEffectChanged(context);
    return token;
  }
  if (version === "r3") {
    const rebased = localEffect?.rebased;
    if (!rebased) return reviewedEffectChanged(context);
    const token = rebasedAppendToken(prefix, date, rebased.bytes, rebased.effect);
    if (submitted?.version === "r3" && !token.endsWith(`-${submitted.hash}-${submitted.prefixBytes}`)) return reviewedEffectChanged(context);
    return token;
  }
  if (version === "r2" && localEffect?.exact === undefined) return reviewedEffectChanged(context);
  const token = reviewedLedgerToken(prefix, date, version === "r2" ? localEffect!.exact! : content, version);
  return submitted && !token.endsWith(submitted.hash) ? reviewedEffectChanged(context) : token;
}

export function reviewDatedClose(context: RunContext, loaded: Loaded, content: string, dryRun: boolean,
  review: CommitOptions["datedClose"], archive?: ReturnType<typeof import("../archive-file.js").planArchiveAppend>,
): { token?: string; preferSnapshot?: true } | CliResult {
  if (!review || (!dryRun && !context.gate?.reviewedEffect && !review.planApply)) return {};
  const dates = archive?.frameDates;
  if (archive && !dates) return retryPreview(context, "issuemd: cannot prove the date of a selected archive frame; re-run --dry-run or repair the archive\n", "plan-changed");
  const differentDate = dates?.some((date) => date !== review.date);
  if (review.planApply) return differentDate ? reviewedEffectChanged(context) : {};
  const frames = archive?.described.map(({ kind, key, sha256 }, index) => [kind, key, sha256, dates![index]]);
  const proof = reviewLedgerEffect(context, loaded, JSON.stringify(["dated-close", content, frames]), dryRun, false, review.date);
  if (proof != null && typeof proof !== "string") return proof;
  return { token: proof, ...(differentDate ? { preferSnapshot: true as const } : {}) };
}

export function reviewedRoundExtra(gate: RunContext["gate"], effect: LocalAppendEffect | undefined, extra: CommitOptions["extra"]): CommitOptions["extra"] {
  const version = gate?.reviewedEffect?.version;
  const roundSeq = version === "r4" ? effect?.twoSite?.seq : version === "r3" ? effect?.rebased?.seq : undefined;
  return roundSeq == null ? extra : { ...extra, roundSeq };
}

/** The archive consulted for sequence generation during this apply, if any. */
export function reviewedStampArchive(context: RunContext, ledgerPath: string, reclaim = false, observe?: (path: string, digest: string, identity: string) => void) {
  let guard: CommitOptions["beforeReplace"];
  const changed = () => retryPreview(context,
    `issuemd: E132 the archive used ${reclaim ? "to verify id reuse" : observe ? "to build the plan" : "to assign the reviewed round"} changed or could not be verified; re-run --dry-run\n`, "plan-changed");
  return {
    read() {
      if (!reclaim && !observe && !context.gate?.reviewedEffect) return readArchiveFor(ledgerPath);
      // An unresolved location or a failed read cannot supply a stable witness.
      guard = { verify: changed, recheck: changed };
      try {
        return readArchiveFor(ledgerPath, { read: (path) => {
          const identity = readSetIdentity(path);
          let actual: ReturnType<typeof readBytesNoFollow>;
          let failure: unknown;
          let digest: string;
          try {
            actual = readBytesNoFollow(path);
            if (identity !== readSetIdentity(path) || (identity === "absent") !== (actual == null)) return actual;
            digest = actual ? `sha256:${sha256Hex(actual.raw)}` : "absent";
          } catch (error) {
            if (!observe || reclaim || identity !== readSetIdentity(path)) throw error;
            // Advisory allocation may continue without an unreadable archive,
            // but not if it becomes readable before the ledger is installed.
            digest = `unavailable:${(error as NodeJS.ErrnoException).code ?? "changed"}`;
            failure = error;
          }
          const stable = () => readSetIdentity(path) === identity;
          observe?.(path, digest, identity);
          guard = {
            verify() {
              testStage("ledger-effect-pre-rename");
              try {
                const location = archiveFileFor(ledgerPath);
                if ("path" in location && location.path === path && stable() && readSetContent(path) === digest && stable()) return undefined;
              } catch {
                // The observed path stopped resolving during this apply.
              }
              return changed();
            },
            recheck: () => stable() ? undefined : changed(),
          };
          if (failure !== undefined) throw failure;
          return actual;
        } });
      } catch (error) {
        return { problem: error instanceof Error ? error.message : "archive location could not be verified" };
      }
    },
    guard: () => guard,
  };
}

/**
 * `sync`, `prune`, `expunge` and `unlock`: ledger-wide repairs and removals.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { retryPreview } from "../cli-token.js";
import { executeWrite, previewRequired, UNGUARDED } from "../write/executor.js";
import { needsFullToken, needsPreview } from "../write/text.js";
import { planExpungeRows, planPrune } from "../write/planners/maintenance.js";
import {
  planSyncArchiveLost, planSyncBlankLines, planSyncCriteriaItems, planSyncCriteriaLabels, planSyncExpunged, planSyncFixHashes, planSyncFixTables, planSyncGuide,
  planSyncMergeNearby, planSyncTitles,
} from "../write/planners/sync.js";
import type { Planner, PlannerInput } from "../write/types.js";
import type { RunContext } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { archiveFileFor } from "../archive-file.js";
import { parseIdRanges } from "../ledger.js";
import { ledgerFilePath } from "../cli-shared.js";
import { existsSync } from "node:fs";
import { testStage } from "../io.js";
import { prepareExpungeTarget, publishExpungeTarget } from "../expunge.js";
import { jsonPayload } from "../cli-envelope.js";
import { COMMANDS } from "../cli-help.js";
import { err, ok, CliResult, RetryMeta } from "../cli-result.js";
import { youngDeadHolderWaitMs, describeSentinel, readLock, removeCheckedLock, unlockChecks, legacyUnlockChecks, LEGACY_UNLOCK_MIN_AGE_MS } from "../lock.js";

export function cmdUnlock(context: RunContext, rest: string[], v: Values): CliResult {
  const [file] = rest;
  if (file == null || rest.length !== 1 || !!v["dry-run"] === !!v.confirm) return err(`usage: ${COMMANDS.unlock.usage}\n`, 2);
  // A mistyped FILE must not read as "nothing to unlock".
  if (!existsSync(file)) return err(`issuemd unlock: no such ledger '${file}'\n`, 1);
  const info = readLock(file);
  const legacy = !!v.legacy;
  if (legacy && info.kind === "file" && !info.legacy) {
    return err("issuemd unlock: --legacy only applies to a pid-only lock (this one records a host); run unlock without --legacy\n", 2);
  }
  const checks = legacy ? legacyUnlockChecks(info) : unlockChecks(info);
  const passed = checks.every((check) => check.ok);
  const lines = info.kind === "missing" ? [`no lock for ${file}`] : [
    `lock ${info.path}`,
    ...(info.raw != null ? info.raw.trimEnd().split("\n").map((line) => `  | ${line}`) : []),
    ...checks.map((check) => `${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}`),
  ];
  const envelope = (code: number, removed: boolean, detail?: RetryMeta) => v.json
    ? {
      code,
      stdout: jsonPayload({
        ok: code === 0, code, command: "unlock", lock: { ...info, raw: undefined }, checks, removed,
        dryRun: !!v["dry-run"], ...(legacy ? { legacy: true } : {}),
        ...(code === 0 ? { receipt: unlockReceipt(file, info.kind !== "missing", !!v["dry-run"]) } : {}),
        ...(detail ? { reason: detail.reason, snapshot: detail.snapshot } : {}),
      }),
      stderr: code === 0 ? "" : lines.join("\n") + "\n",
    }
    : undefined;
  const retryUnlock = (message: string) => {
    const refusal = retryPreview(context, message, "lock-lost");
    return envelope(refusal.code, false, refusal.meta?.retry) ?? refusal;
  };
  if (info.kind === "missing") return envelope(0, false) ?? ok("(no changes)\n");
  if (!passed) {
    // A pid-only lock (older build) has its own opt-in; name it and its
    // conditions instead of sending the user to `rm` (round 37 B3).
    const legacyHint = !legacy && info.legacy
      ? "This is a pid-only lock from an older issuemd: it records no host, so a writer on another machine sharing this disk cannot be ruled out. " +
        `If no writer runs anywhere, 'issuemd unlock FILE --confirm --legacy' removes it when its pid is not running on this host and its mtime is at least ${LEGACY_UNLOCK_MIN_AGE_MS / 60_000} min old (preview with --dry-run --legacy)\n`
      : "If you are sure no writer is running anywhere, remove the lock by hand\n";
    const waitMs = legacy ? undefined : youngDeadHolderWaitMs(info);
    if (waitMs != null) {
      const young = `issuemd unlock: not removed: the lock is only ${Math.round(Math.max(0, info.ageMs ?? 0) / 1000)} s old; retry in about ${Math.ceil(waitMs / 1000)} s (or let the next write reclaim it)\n`;
      return envelope(3, false) ?? err(lines.join("\n") + "\n" + young, 3);
    }
    const reason = `issuemd unlock: not removed; ${checks.filter((check) => !check.ok).map((check) => check.name).join(", ")} failed. ` + legacyHint;
    return envelope(3, false) ?? err(lines.join("\n") + "\n" + reason, 3);
  }
  if (v["dry-run"]) return envelope(0, false) ?? { code: 0, stdout: "", stderr: lines.join("\n") + "\nwould remove the lock; re-run with --confirm\n" };
  // Test-only seam (inert unless ISSUEMD_TEST_HOOKS=1): a lock rewritten
  // after the checks must be kept, exit 4.
  testStage("unlock-checked");
  const removal = removeCheckedLock(file, info);
  if (removal === "busy") {
    let sentinel = "";
    try { sentinel = describeSentinel(file); } catch { /* keep the plain refusal */ }
    return retryUnlock("issuemd unlock: another process is removing this lock right now; nothing removed. Re-run --dry-run\n" + sentinel);
  }
  if (removal === "changed") {
    return retryUnlock("issuemd unlock: the lock changed while it was checked; nothing removed. Re-run --dry-run\n");
  }
  return envelope(0, true) ?? { code: 0, stdout: "", stderr: lines.join("\n") + `\nremoved ${info.path}\n` };
}

function unlockReceipt(file: string, present: boolean, dryRun: boolean): string {
  if (!present) return dryRun ? `preview: no lock for ${file}` : `no lock for ${file}`;
  return dryRun ? `preview: would remove the lock for ${file}` : `removed the lock for ${file}`;
}

export function cmdPrune(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.prune.usage}\n`, 2);
  const dry = !!v["dry-run"];
  // Round 73: planned by write/planners/maintenance.ts; the guard is the executor's.
  return executeWrite(context, file, dry, {
    guard: {
      kind: "confirm", confirm: !!v.confirm,
      choose: "issuemd prune: choose exactly one of --dry-run or --confirm\n",
      needsToken: "issuemd prune: --confirm requires --if-unchanged SNAPSHOT from the preview\n",
      tokenWithoutConfirm: "issuemd prune: --if-unchanged belongs with --confirm\n",
      requiresFullToken: needsFullToken("issuemd prune"),
    },
    apply: { kind: "confirm" },
  }, planPrune, { idText, toArchive: !!v["to-archive"] });
}

export function cmdExpunge(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd expunge";
  const [file, ...ids] = rest;
  if (file == null || ids.length === 0) return err(`usage: ${COMMANDS.expunge.usage}\n`, 2);
  const to = v.to;
  if (to == null || to === "") return err(`${verb}: needs --to PATH, the plain Markdown file the rows move to\n`, 2);
  // Round 73: planned by write/planners/maintenance.ts; the --to target is
  // published by the executor before the ledger (`WritePlan.target`).
  return executeWrite(context, file, !!v["dry-run"], {
    ...previewRequired(needsPreview(verb), needsFullToken(verb)),
    peek: { expungeTarget: { prepare: prepareExpungeTarget, publish: publishExpungeTarget } },
  }, planExpungeRows, { ids, to, json: !!v.json });
}

/** `--ids` for `sync --expunged`: the reviewed subset, or undefined to retire every gap. */
function expungedSelection(specs: readonly string[]): { selected?: number[] } | CliResult {
  if (specs.length === 0) return {};
  const ids = new Set<number>();
  for (const spec of specs) {
    const parsed = parseIdRanges(spec);
    if (!parsed) return err(`issuemd sync --expunged: --ids '${spec}' is not a list of ids or ranges (for example 1-10,15)\n`, 2);
    for (const id of parsed) ids.add(id);
  }
  if (ids.size === 0) return err("issuemd sync --expunged: --ids names no ids\n", 2);
  return { selected: [...ids].sort((a, b) => a - b) };
}

export function cmdSync(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.sync.usage}\n`, 2);
  }
  if (v["drop-record"] != null && !v["criteria-items"]) {
    return err("issuemd sync: --drop-record requires --criteria-items\n", 2);
  }
  if (v["require-complete"] && !v["fix-hashes"]) {
    return err("issuemd sync: --require-complete requires --fix-hashes\n", 2);
  }
  const modes = [!!v.guide, !!v["fix-tables"], !!v.titles, !!v["criteria-labels"], !!v["merge-nearby"], !!v["criteria-items"], !!v["fix-hashes"], !!v.expunged, !!v["archive-lost"], !!v["blank-lines"]].filter(Boolean).length;
  if (modes === 0) return err("issuemd sync: choose --guide, --fix-tables, --titles, --criteria-labels, --merge-nearby, --criteria-items, --fix-hashes, --expunged or --archive-lost\n" +
    "  --blank-lines is also available for appendix blank runs (W286)\n", 2);
  if (modes > 1) return err("issuemd sync: run one mode at a time\n", 2);
  if ((v["move-progress"] || v["drop-progress"]) && !v.titles) {
    return err("issuemd sync: --move-progress/--drop-progress require --titles\n", 2);
  }
  if (v.prefer != null && !v.titles) {
    return err("issuemd sync: --prefer only applies to --titles\n", 2);
  }
  if ((v["move-progress"] || v["drop-progress"]) && v.prefer === "table") {
    return err("issuemd sync: --move-progress/--drop-progress apply to --prefer body (the table summary is replaced)\n", 2);
  }
  if (v["move-progress"] && v["drop-progress"]) {
    return err("issuemd sync: choose --move-progress or --drop-progress, not both\n", 2);
  }
  const prefer = v.prefer ?? "body";
  if (prefer !== "body" && prefer !== "table") {
    return err(`issuemd sync: --prefer expects body or table, got '${prefer}'\n`, 2);
  }

  // Round 73: each mode is planned by write/planners/sync.ts; every mode
  // checks its own apply gate after the open (today's order).
  const dry = !!v["dry-run"];
  const sync = <I extends PlannerInput>(planner: Planner<I>, input: NoInfer<I>) => executeWrite(context, file, dry, UNGUARDED, planner, input);
  if (v["fix-hashes"]) return sync(planSyncFixHashes, { requireComplete: !!v["require-complete"] });
  if (v["criteria-items"]) {
    // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
    return executeWrite(context, file, dry || !v.confirm, { ...UNGUARDED, apply: { kind: "confirm" } }, planSyncCriteriaItems, { confirm: !!v.confirm, dropRecord: v["drop-record"] });
  }
  if (v.ids != null && !v.expunged) return err("issuemd sync: --ids applies to --expunged\n", 2);
  if (v.expunged) {
    const selected = expungedSelection(v.ids ?? []);
    if ("code" in selected) return selected;
    // #326: the retired id set is chosen partly from the archive (an id a
    // moved round's table holds is not a gap). Bind the archive the planner
    // actually reads into the S-I, so a preview taken against one archive
    // cannot retire a different set after it changes.
    const located = archiveFileFor(ledgerFilePath(file));
    return executeWrite(context, file, dry, {
      ...UNGUARDED,
      readSet: () => [{ name: located.problem ? `archive:${located.problem}` : "archive", path: located.path }],
    }, planSyncExpunged, selected.selected == null ? {} : { selected: selected.selected });
  }

  if (v["archive-lost"]) return sync(planSyncArchiveLost, {});
  if (v["blank-lines"]) return sync(planSyncBlankLines, {});
  if (v.guide) return sync(planSyncGuide, {});
  if (v["fix-tables"]) return sync(planSyncFixTables, {});
  if (v["criteria-labels"]) return sync(planSyncCriteriaLabels, { force: !!v.force });
  if (v["merge-nearby"]) return sync(planSyncMergeNearby, {});
  return sync(planSyncTitles, { prefer, preferGiven: v.prefer, moveProgress: !!v["move-progress"], dropProgress: !!v["drop-progress"] });
}

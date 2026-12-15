/**
 * `sync`, `prune`, `expunge` and `unlock`: ledger-wide repairs and removals.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { retryPreview } from "../cli-token.js";
import { executeWrite, previewRequired } from "../write/executor.js";
import { needsFullToken, needsPreview } from "../write/text.js";
import { planExpungeRows, planPrune } from "../write/planners/maintenance.js";
import { bindExactRetirementOperation, type RunContext } from "../cli-preview.js";
import { archiveReadSet, type Values } from "../cli-shared.js";
import { existsSync } from "node:fs";
import { testStage } from "../io.js";
import { prepareExpungeTarget, publishExpungeTarget } from "../expunge.js";
import { jsonPayload } from "../cli-envelope.js";
import { parseExactId } from "../issue-id.js";
import { expungedIds } from "../ledger.js";
import { inventoryExpungeTo } from "../expunge-to.js";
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
  const selectsSuffix = ids.some((id) => parseExactId(id)?.suffix);
  bindExactRetirementOperation(context, (ledger) => selectsSuffix || expungedIds(ledger).suffixedBases.size > 0 ||
    inventoryExpungeTo(ledger).records.some(({ ids }) => ids.some((id) => typeof id === "string")));
  // Round 73: planned by write/planners/maintenance.ts; the --to target is
  // published by the executor before the ledger (`WritePlan.target`).
  return executeWrite(context, file, !!v["dry-run"], {
    ...previewRequired(needsPreview(verb), needsFullToken(verb)),
    readSet: () => archiveReadSet(file, true),
    plannedArchiveRead: true,
    peek: { expungeTarget: { prepare: prepareExpungeTarget, publish: publishExpungeTarget } },
  }, planExpungeRows, { ids, to, json: !!v.json });
}

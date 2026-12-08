/**
 * `sync`, `prune`, `expunge` and `unlock`: ledger-wide repairs and removals.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { retryPreview } from "../cli-token.js";
import { executeWrite } from "../write/executor.js";
import { planPrune } from "../write/planners/prune.js";
import { planSyncFixTables, planSyncGuide, planSyncTitles } from "../write/planners/sync-structure.js";
import { planSyncCriteriaItems, planSyncCriteriaLabels, planSyncMergeNearby } from "../write/planners/sync-criteria.js";
import { planSyncFixHashes } from "../write/planners/sync-hashes.js";
import { planSyncArchiveLost, planSyncBlankLines, planSyncExpunged } from "../write/planners/sync-markers.js";
import type { Planner, PlannerInput } from "../write/types.js";
import { gateCandidate, previewReceipt, LockedRefusal, lockedLedgerChange, publicationRefusal, writeReceipt, lockLost, withLedgerLock, syncDirectoryAfterWrite, durabilityNote, readOnlyRefusal, writeFailure, hardLinkNote, openLedger } from "../cli-commit.js";
import { type RunContext, inputsRefusal, snapshotNote } from "../cli-preview.js";
import { expungedRefusal, Values } from "../cli-shared.js";
import { existsSync } from "node:fs";
import { joinDocument, testStage, writeAtomically } from "../io.js";
import { freedIdList } from "../drop.js";
import { archiveForReservations } from "../archive-reservations.js";
import { inventoryExpungeTo, setExpungeTo } from "../expunge-to.js";
import { expungeConservationProblem, planExpunge, prepareExpungeTarget, publishExpungeTarget, targetTailDiff } from "../expunge.js";
import { parseLedger } from "../ledger.js";
import { unifiedDiff } from "../write.js";
import { snapshotOf } from "../ledger-document.js";
import { COMMANDS } from "../cli-help.js";
import { receiptIds } from "../cli-format.js";
import { err, ok, CliResult, RetryMeta } from "../cli-result.js";
import { youngDeadHolderWaitMs, describeSentinel, readLock, removeCheckedLock, unlockChecks, legacyUnlockChecks, LEGACY_UNLOCK_MIN_AGE_MS } from "../lock.js";
import { expungeOperationDestination } from "../expunge-destination.js";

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
      stdout: JSON.stringify({
        ok: code === 0, code, command: "unlock", lock: { ...info, raw: undefined }, checks, removed,
        dryRun: !!v["dry-run"], ...(legacy ? { legacy: true } : {}),
        ...(code === 0 ? { receipt: unlockReceipt(file, info.kind !== "missing", !!v["dry-run"]) } : {}),
        ...(detail ? { reason: detail.reason, snapshot: detail.snapshot } : {}),
      }) + "\n",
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

export function unlockReceipt(file: string, present: boolean, dryRun: boolean): string {
  if (!present) return dryRun ? `preview: no lock for ${file}` : `no lock for ${file}`;
  return dryRun ? `preview: would remove the lock for ${file}` : `removed the lock for ${file}`;
}

export function cmdPrune(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.prune.usage}\n`, 2);
  const dry = !!v["dry-run"];
  // Round 73: planned by write/planners/prune.ts; the guard is the executor's.
  return executeWrite(context, file, dry, {
    guard: {
      kind: "confirm", confirm: !!v.confirm,
      choose: "issuemd prune: choose exactly one of --dry-run or --confirm\n",
      needsToken: "issuemd prune: --confirm requires --if-unchanged SNAPSHOT from the preview\n",
      tokenWithoutConfirm: "issuemd prune: --if-unchanged belongs with --confirm\n",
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
  const dry = !!v["dry-run"];
  if (!dry && v["if-unchanged"] == null) {
    return err(`${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const plan = planExpunge(ledger, file, ids);
  if ("error" in plan) {
    return plan.code === 1 ? { code: 1, stdout: "", stderr: `${verb}: ${plan.error}\n` } :
      expungedRefusal(`${verb}: ${plan.error}; nothing written`, plan.code, plan.expungedTo, plan.notes);
  }
  let prepared: ReturnType<typeof prepareExpungeTarget>;
  try {
    prepared = prepareExpungeTarget(loaded.path, to, plan.header, plan.rows, plan.attachments);
  } catch (error) {
    return writeFailure(to, error);
  }
  if ("refusal" in prepared) return err(`${verb}: ${prepared.refusal}; nothing written\n`, prepared.code);
  if ((dry || context.gate?.operation != null) && expungeOperationDestination(prepared.path, prepared.parent) !== context.destination) {
    return retryPreview(context, `${verb}: --to resolved to a different destination while planning; re-run --dry-run\n`, "plan-changed");
  }
  const destination = { ids: plan.ids.map(Number), path: prepared.recordedPath };
  const destinations = inventoryExpungeTo(parseLedger(joinDocument(plan.lines, loaded.doc)));
  const lines = setExpungeTo(plan.lines, destinations, destination);
  const after = parseLedger(joinDocument(lines, loaded.doc));
  const expungedSet = new Set(plan.ids);
  // The expunged ids themselves stay reserved by the marker; anything else freed is refused.
  const freed = freedIdList(ledger, after, archiveForReservations(file).archive).filter((entry) => !expungedSet.has(entry.replace(/^#/, "")));
  if (freed.length > 0) return err(`${verb}: removing the row(s) and their attachments would free ids they reserve by reference (${freed.join(", ")}); nothing written\n`, 3);
  const conservation = expungeConservationProblem(ledger, after, plan);
  if (conservation) return err(`${verb}: refusing to write; ${conservation}; nothing written\n`, 3);
  const named = plan.ids.map((id) => `#${id}`);
  const receipt = `expunged ${receiptIds(named, !!v.json)} → ${to} (destination recorded in issuemd:expunged-to)`;
  const how = !prepared.current ? "creates the file" : prepared.appendedRows === plan.rows.length ? "appends" : `appends ${prepared.appendedRows}; ${plan.rows.length - prepared.appendedRows} already there`;
  const carried = plan.attachments.map(({ id, chunks }) => `  #${id} attachments: ${chunks.reduce((total, chunk) => total + chunk.length, 0)} line(s) in ${chunks.length} block(s) → '## Attachments of #${id}'\n`).join("");
  const report = `${dry ? "preview: " : ""}expunge ${receiptIds(named, !!v.json)}: ${plan.rows.length} row(s) → ${to} (+${prepared.addedBytes} bytes, ${how})\n` +
    plan.rows.map((row) => `  ${row}\n`).join("") + carried +
    `  ${dry ? "records" : "recorded"} the destination relative to the ledger's directory\n`;
  const removedLine = (line: number) => plan.removed.some(({ start, end }) => line >= start && line <= end);
  const gated = gateCandidate(file, loaded, errors, lines, {
    report,
    expunged: expungedSet,
    // Only markers on the removed attachment lines (the expunged ids' pointers, and markers inside their kept bodies) may go.
    archivedMarkers: { allowDrop: (marker) => removedLine(marker.line) },
  });
  if ("code" in gated) return gated;
  const { newLines, content, introducedWarnings } = gated;
  const extra = {
    expunged: plan.ids,
    attachments: plan.attachments.map(({ id, chunks }) => ({ id, blocks: chunks.length, lines: chunks.reduce((total, chunk) => total + chunk.length, 0) })),
    target: { file: to, appendedRows: prepared.appendedRows, appendedAttachments: prepared.appendedAttachments, created: !prepared.current },
  };
  if (dry) {
    const diff = unifiedDiff(loaded.lines, newLines, file, loaded.doc.finalNewline, loaded.doc.eol, loaded.doc.bom ? "﻿" : "") + targetTailDiff(prepared);
    return {
      code: 0, stdout: diff, stderr: (gated.report ?? "") + snapshotNote(context, loaded),
      meta: { dryRun: true, snapshot: loaded.snapshot, diff, receipt: previewReceipt(receipt), report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
    };
  }
  const changedInputs = inputsRefusal(context, file, loaded.path);
  if (changedInputs) return changedInputs;
  const readOnly = readOnlyRefusal(file, loaded);
  if (readOnly) return readOnly;
  const target = prepared;
  const source = joinDocument(loaded.lines, loaded.doc);
  const sourceSha = createHash("sha256").update(source, "utf8").digest("hex");
  let landed = false;
  let locked: ReturnType<typeof withLedgerLock<LockedRefusal | { targetNote: string; ledgerNote: string }>>;
  try {
    locked = withLedgerLock(context, loaded.path, (ownsLock) => {
      testStage("expunge-locked");
      const changed = lockedLedgerChange(context, file, loaded.path, sourceSha);
      if (changed) return changed;
      if (!ownsLock()) return { refusal: () => lockLost(context, file, "nothing written") };
      const published = publishExpungeTarget(target, ownsLock);
      if ("lockLost" in published) return { refusal: () => lockLost(context, file, "nothing written") };
      if ("refusal" in published) return { refusal: () => publicationRefusal(file, loaded.snapshot, published.code, { stderr: `${verb}: ${published.refusal}\n` }) };
      landed = true;
      const targetNote = published.durable ? "" : `note: ${to} written; durability not confirmed (directory fsync: ${published.code ?? "unknown"})\n`;
      testStage("ledger-write");
      const kept = `the rows are in '${to}' (harmless; a rerun finds them and does not append them again)`;
      const written = writeAtomically(loaded.path, content, loaded.doc.stat, ownsLock);
      if (!written.ok && "lockLost" in written) return { refusal: () => lockLost(context, file, `the ledger was not changed; ${kept}`) };
      if (!written.ok) return { refusal: () => retryPreview(context, `issuemd: E130 '${file}' changed after it was read; the ledger was not changed; ${kept}. Re-read and retry\n`, "ledger-changed") };
      return { targetNote, ledgerNote: durabilityNote(syncDirectoryAfterWrite(loaded.path)) };
    });
  } catch (error) {
    if (landed) {
      const { code, message } = error as NodeJS.ErrnoException;
      return err(`${verb}: the rows were written to '${to}' (a rerun does not append them again); the ledger was not changed: ${code ? `${code}: ` : ""}${message}\n`, 2);
    }
    return writeFailure(file, error);
  }
  if ("locked" in locked) return locked.locked;
  const value = locked.value;
  if ("refusal" in value) {
    const refusal = value.refusal();
    return { ...refusal, stderr: refusal.stderr + locked.releaseWarning };
  }
  const created = target.current ? "" : `note: created ${to} — commit it together with the ledger\n`;
  return {
    code: 0, stdout: "",
    stderr: (gated.report ?? "") + writeReceipt(file, receipt, content) + created + value.targetNote + value.ledgerNote + hardLinkNote(file, loaded) + locked.releaseWarning,
    meta: { dryRun: false, snapshot: snapshotOf(content), snapshotBefore: loaded.snapshot, receipt, report: gated.report, warnings: introducedWarnings, ids: plan.ids, extra },
  };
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

  // Round 73: each mode is planned by write/planners/sync-*.ts; every mode
  // checks its own apply gate after the open (today's order).
  const dry = !!v["dry-run"];
  const none = { guard: { kind: "none" as const } };
  const sync = <I extends PlannerInput>(planner: Planner<I>, input: NoInfer<I>) => executeWrite(context, file, dry, none, planner, input);
  if (v["fix-hashes"]) return sync(planSyncFixHashes, { requireComplete: !!v["require-complete"] });
  if (v["criteria-items"]) {
    // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
    return executeWrite(context, file, dry || !v.confirm, { ...none, apply: { kind: "confirm" } }, planSyncCriteriaItems, { confirm: !!v.confirm, dropRecord: v["drop-record"] });
  }
  if (v.expunged) return sync(planSyncExpunged, {});
  if (v["archive-lost"]) return sync(planSyncArchiveLost, {});
  if (v["blank-lines"]) return sync(planSyncBlankLines, {});
  if (v.guide) return sync(planSyncGuide, {});
  if (v["fix-tables"]) return sync(planSyncFixTables, {});
  if (v["criteria-labels"]) return sync(planSyncCriteriaLabels, { force: !!v.force });
  if (v["merge-nearby"]) return sync(planSyncMergeNearby, {});
  return sync(planSyncTitles, { prefer, preferGiven: v.prefer, moveProgress: !!v["move-progress"], dropProgress: !!v["drop-progress"] });
}

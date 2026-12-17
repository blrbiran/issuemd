import { executeWrite, previewRequired, UNGUARDED } from "../write/executor.js";
import { archiveReadSet, type Values } from "../cli-shared.js";
import { bindExactRetirementOperation, type RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import { COMMANDS } from "../cli-help.js";
import { expungedIds, formatIdRanges, parseIdRanges } from "../ledger.js";
import { idText, parseId } from "../issue-id.js";
import { operationDigest } from "../preview-operation.js";
import {
  planSyncArchiveLost, planSyncBlankLines, planSyncCriteriaLabels, planSyncExpunged, planSyncFixHashes, planSyncFixTables, planSyncGuide,
  planSyncMergeNearby, planSyncTitles,
} from "../write/planners/sync.js";
import { planSyncCriteriaItems } from "../write/planners/sync-criteria-items.js";
import { needsFullToken, needsPreview } from "../write/text.js";
import { archiveWritesSupported } from "../archive-file.js";
import { planRepairExport, repairExportVerb, repairPreviewOnly } from "../expunge-repair.js";
import { prepareExpungeTarget, publishExpungeTarget } from "../expunge.js";
import { planSyncStatusAdd } from "../write/planners/status-add.js";
import { planSyncSkipped } from "../write/planners/skipped.js";
import { planSyncAppendixStrays } from "../write/planners/appendix-strays.js";
import { validStatusName } from "../statuses.js";
import type { Planner, PlannerInput } from "../write/types.js";

/** `--ids` also accepts suffix IDs in this mode. Numeric ranges keep the retirement parser's bounds. */
function selectedLabelIds(values: string[]): Set<string> | undefined {
  const ids = new Set<string>();
  const ranges: string[] = [];
  for (const part of values.join(",").split(",")) {
    const token = part.trim();
    const parsed = parseId(token);
    if (parsed?.suffix) ids.add(idText(parsed));
    else ranges.push(token);
  }
  if (ranges.length > 0) {
    const numeric = parseIdRanges(ranges.join(","));
    if (!numeric) return undefined;
    for (const id of numeric) ids.add(String(id));
  }
  return ids.size > 0 && ids.size <= 100_000 ? ids : undefined;
}

export function cmdSync(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.sync.usage}\n`, 2);
  }
  if (v["appendix-strays"]) {
    const verb = "issuemd sync --appendix-strays";
    if (Object.keys(v).some((option) => !["appendix-strays", "dry-run", "if-unchanged", "json"].includes(option))) {
      return err(`${verb}: run this repair on its own\n`, 2);
    }
    const dry = !!v["dry-run"];
    if (dry && context.gate) return err(`${verb}: choose --dry-run or --if-unchanged\n`, 2);
    return executeWrite(context, file, dry, previewRequired(needsPreview(verb), needsFullToken(verb, "repair")), planSyncAppendixStrays, {});
  }
  if (v.skipped) {
    const verb = "issuemd sync --skipped";
    if (Object.keys(v).some((option) => !["skipped", "ids", "dry-run", "if-unchanged", "json"].includes(option))) {
      return err(`${verb}: record known unused IDs on its own\n`, 2);
    }
    const selected = v.ids && parseIdRanges(v.ids.join(","));
    if (!selected) return err(`${verb}: --ids needs an explicit bounded comma list or ranges, e.g. 1-10,15\n`, 2);
    if (v["dry-run"] && context.gate) return err(`${verb}: choose --dry-run or --if-unchanged\n`, 2);
    context.operation = operationDigest("sync", [], { ...v, ids: [formatIdRanges(selected)] });
    return executeWrite(context, file, !!v["dry-run"], {
      ...previewRequired(needsPreview(verb), needsFullToken(verb, "known unused IDs")), readSet: () => archiveReadSet(file),
    }, planSyncSkipped, { selected });
  }
  if (v["repair-export"] !== undefined) {
    const [id] = v["repair-export"];
    if (v["repair-export"].length !== 1 || id == null || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      return err(`${repairExportVerb}: expected one positive integer ID\n`, 2);
    }
    if (Object.keys(v).some((option) => !["repair-export", "dry-run", "if-unchanged", "json"].includes(option))) {
      return err(`${repairExportVerb}: run this repair on its own\n`, 2);
    }
    const dry = !!v["dry-run"];
    if (dry && context.gate) return err(`${repairExportVerb}: choose --dry-run or --if-unchanged\n`, 2);
    const previewOnly = process.platform === "win32" || !archiveWritesSupported();
    if (!dry && previewOnly) return err(`${repairExportVerb}: ${repairPreviewOnly}. Use --dry-run\n`, 2);
    return executeWrite(context, file, dry, {
      ...previewRequired(needsPreview(repairExportVerb), needsFullToken(repairExportVerb, "repair")),
      // The planner derives its read set from the opened ledger. The target
      // branch compares the resulting full token before publication.
      sourceGate: false,
      ...(!dry ? { stalePlanning: `${repairExportVerb}: the reviewed repair no longer fits; re-run --dry-run\n` } : {}),
      ...(previewOnly ? { apply: { kind: "preview-only" } } : {}),
      peek: { expungeTarget: { prepare: prepareExpungeTarget, publish: publishExpungeTarget } },
    }, planRepairExport, { id, previewOnly });
  }
  if (v["drop-record"] != null && !v["criteria-items"]) {
    return err("issuemd sync: --drop-record requires --criteria-items\n", 2);
  }
  const acceptFlat = v["accept-flat"];
  if (acceptFlat != null && (!v["criteria-items"] || v["drop-record"] != null)) {
    return err("issuemd sync: --accept-flat requires --criteria-items and cannot be combined with --drop-record\n", 2);
  }
  if (v["require-complete"] && !v["fix-hashes"]) {
    return err("issuemd sync: --require-complete requires --fix-hashes\n", 2);
  }
  const selectingCriteria = !!(v["criteria-labels"] || v["merge-nearby"]);
  if (v.ids != null && !v.expunged && !selectingCriteria) return err("issuemd sync: --ids applies to --expunged, --criteria-labels, or --merge-nearby\n", 2);
  if (!v.statuses && (v.add != null || v.class != null)) return err("issuemd sync: --add and --class require --statuses\n", 2);
  const modes = [!!v.statuses, !!v.guide, !!v["fix-tables"], !!v.titles, !!v["criteria-labels"], !!v["merge-nearby"], !!v["criteria-items"], !!v["fix-hashes"], !!v.expunged, !!v["archive-lost"], !!v["blank-lines"]].filter(Boolean).length;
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
  if (v.statuses) {
    const verb = "issuemd sync --statuses";
    const { add: name, class: kind } = v;
    if (name == null || !validStatusName(name) || (kind !== "open" && kind !== "closed")) {
      return err(`${verb}: use --add NAME --class open|closed with a plain name without commas, markup or control characters\n`, 2);
    }
    if (v.force || v.confirm) return err(`${verb}: --force and --confirm do not apply to status additions\n`, 2);
    return executeWrite(context, file, dry, previewRequired(
      `${verb}: preview the addition with --dry-run, then run the preview's next command\n`,
      needsFullToken(verb, "status addition"),
    ), planSyncStatusAdd, { name, kind });
  }
  if (v["fix-hashes"]) return sync(planSyncFixHashes, { requireComplete: !!v["require-complete"] });
  if (v["criteria-items"]) {
    // Without --confirm this is a preview, exactly like --dry-run (#212/#233).
    const verb = "issuemd sync --criteria-items --accept-flat";
    const policy = acceptFlat == null ? UNGUARDED : {
      ...previewRequired(needsPreview(verb), needsFullToken(verb, "criteria item acceptance")),
      readSet: () => archiveReadSet(file),
    };
    return executeWrite(context, file, dry || !v.confirm, { ...policy, apply: { kind: "confirm" } },
      planSyncCriteriaItems, { confirm: !!v.confirm, dropRecord: v["drop-record"], acceptFlat });
  }
  if (v.expunged) {
    const selected = v.ids && parseIdRanges(v.ids.join(","));
    if (v.ids && !selected) return err("issuemd sync --expunged: --ids needs a bounded comma list of ids or ranges, e.g. 1-10,15\n", 2);
    if (selected) context.operation = operationDigest("sync", [], { ...v, ids: [formatIdRanges(selected)] });
    bindExactRetirementOperation(context, (ledger) => expungedIds(ledger).suffixedBases.size > 0);
    return executeWrite(context, file, dry, { ...UNGUARDED, readSet: () => archiveReadSet(file) }, planSyncExpunged, { selected });
  }

  if (v["archive-lost"]) return sync(planSyncArchiveLost, {});
  if (v["blank-lines"]) return sync(planSyncBlankLines, {});
  if (v.guide) return sync(planSyncGuide, {});
  if (v["fix-tables"]) return sync(planSyncFixTables, {});
  if (selectingCriteria && v.ids) {
    const verb = v["merge-nearby"] ? "issuemd sync --merge-nearby" : "issuemd sync --criteria-labels";
    const selected = selectedLabelIds(v.ids);
    if (!selected) return err(`${verb}: --ids expects a bounded list such as 3,5-7,9a\n`, 2);
    if (v["merge-nearby"] && Object.keys(v).some((option) => !["merge-nearby", "ids", "dry-run", "if-unchanged", "json"].includes(option))) {
      return err(`${verb}: run the selected repair on its own\n`, 2);
    }
    if (v["merge-nearby"] && dry && context.gate) return err(`${verb}: choose --dry-run or --if-unchanged\n`, 2);
    context.operation = operationDigest("sync", [], { ...v, ids: [...selected].sort() });
    const policy = previewRequired(`${verb}: preview the selected repairs with --dry-run, then run the preview's next command\n`, needsFullToken(verb, "repair"));
    return v["merge-nearby"] ? executeWrite(context, file, dry, policy, planSyncMergeNearby, { selected })
      : executeWrite(context, file, dry, policy, planSyncCriteriaLabels, { force: !!v.force, selected });
  }
  if (v["criteria-labels"]) return sync(planSyncCriteriaLabels, { force: !!v.force });
  if (v["merge-nearby"]) return sync(planSyncMergeNearby, {});
  return sync(planSyncTitles, { prefer, preferGiven: v.prefer, moveProgress: !!v["move-progress"], dropProgress: !!v["drop-progress"] });
}

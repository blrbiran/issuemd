/**
 * `new`, `rename`, `status`/`priority`, `limits`, `reopen` and `split`: single-issue edits.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { openLedger } from "../cli-commit.js";
import { commitEditPlan, executeWrite } from "../write/executor.js";
import { noChanges } from "../write/noop.js";
import { planCell } from "../write/planners/cell.js";
import { planRename } from "../write/planners/rename.js";
import { planNew } from "../write/planners/new.js";
import { planLimits } from "../write/planners/limits.js";
import { planSplit } from "../write/planners/split.js";
import { type RunContext, checkPreviewInputs } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { archiveForCheck, archiveNameHint, expungedRefusal, isExpunged, loadFile, statusCategory, unusableLedger, Values } from "../cli-shared.js";
import { parseId } from "../issue-id.js";
import { shellQuote } from "../cli-text.js";
import { expungedDestination } from "../expunge-to.js";
import { countSuffix, effectiveLimits } from "../ledger.js";
import { measureBody, PRIORITIES, summaryKey } from "../ledger-check.js";
import { extractCriteria, unescapeCell, replaceCell } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { COMMANDS } from "../cli-help.js";
import { badIdText, err, missingIssue, ok, CliResult } from "../cli-result.js";
import { planReopen, REOPEN_HISTORY_LABEL as reopenHistoryLabel } from "../reopen-workflow.js";
import { perIdRefusal } from "../write/refusals.js";
import { extraArguments } from "./write-shared.js";

export function titleProblem(title: string): string | null {
  // Raw comment delimiters in a generated Markdown heading can hide the rest
  // of the document even though they look like ordinary title text.
  if (title.includes("<!--") || title.includes("-->")) {
    return "the title contains a raw HTML comment delimiter; write it as '< !--' or '&lt;!--' instead.";
  }
  // new/rename refuse an empty title up front; reopen of an empty summary
  // would otherwise write `### Issue N: ` (round-twelve probe).
  if (title.trim() === "") return "the title is empty.";
  // A heading ending in a count is E121 (spec §2.2); say it before the gate does.
  if (countSuffix(title)) {
    return "the title ends with a count like '（2）'; headings must not carry counts (E121). Drop or reword it.";
  }
  return titleEndsWithHash(title);
}

export function titleEndsWithHash(title: string): string | null {
  const hashes = /#+\s*$/.exec(title);
  if (!hashes) return null;
  const before = title.slice(0, hashes.index);
  // The heading template inserts `: ` before the title, so a title that is
  // *only* hashes is also followed by a space in the rendered heading.
  if (before !== "" && !/\s$/.test(before)) return null; // `C#` is fine
  const stem = before.trim();
  return "the title ends with '#'; Markdown strips a trailing '#' as a heading's closing marker, " +
    `so the body title would not match the summary. Rephrase it (e.g. '${stem ? `${stem} ` : ""}hash #').`;
}

export function cmdLimitsForId(file: string, id: string, v: Values): CliResult {
  const conflicting = (["body-bytes", "body-lines", "clear", "dry-run", "if-unchanged"] as const)
    .filter((name) => v[name] != null).map((name) => `--${name}`);
  if (conflicting.length > 0) return err(`issuemd limits: --id cannot be combined with ${conflicting.join(", ")}\n`, 2);
  const bad = badIdText("limits", id);
  if (bad) return bad;
  const loaded = loadFile(file);
  if ("code" in loaded) return loaded;
  const ledger = loaded.parsed();
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const found = findRow(ledger, id);
  const block = found?.table === "open" ? bodyBlocksFor(ledger, id)[0] : undefined;
  if (!block) {
    const reason = found ? `#${id} has no open body` : `no such issue: ${id}`;
    return { ...err(`issuemd limits: ${reason}\n`, 3), meta: { id } };
  }
  const { bodyBytes, bodyLines } = measureBody(ledger.lines, block.line, block.end);
  const { bodyBytes: maxBytes, bodyLines: maxLines } = effectiveLimits(ledger);
  const limits = { bodyBytes: maxBytes, bodyLines: maxLines };
  const remaining = { bodyBytes: maxBytes - bodyBytes, bodyLines: maxLines - bodyLines };
  if (v.json) return ok(JSON.stringify({ file, snapshot: loaded.byteSnapshot(), id, bodyBytes, bodyLines, limits, remaining }, null, 2) + "\n");
  return ok(`#${id} body: ${bodyBytes} bytes / limit ${maxBytes} (${remaining.bodyBytes} remaining), ` +
    `${bodyLines} lines / limit ${maxLines} (${remaining.bodyLines} remaining)\n`);
}

export function cmdLimits(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.limits.usage}\n`, 2);
  }
  if (v.id != null) return cmdLimitsForId(file, v.id, v);
  const bytes = v["body-bytes"];
  const linesOption = v["body-lines"];
  if (v.clear && (bytes != null || linesOption != null)) {
    return err("issuemd limits: --clear removes the marker; do not combine it with --body-bytes or --body-lines\n", 2);
  }
  if (!v.clear && bytes == null && linesOption == null) {
    return err(`issuemd limits: nothing to do; pass ${"`"}--body-bytes N${"`"}, ${"`"}--body-lines N${"`"} or ${"`"}--clear${"`"}\nusage: ${COMMANDS.limits.usage}\n`, 2);
  }
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planLimits, {
    clear: !!v.clear, bytes, lines: linesOption,
  });
}

export function cmdNew(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (rest.length > 1) return extraArguments("new", rest.slice(1));
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.new.usage}\n`, 2);
  }
  if (v.title == null || v.title.trim() === "") return err("issuemd new: --title is required\n", 2);
  const title = unescapeCell(v.title.trim().replace(/\s+/g, " "));
  const badTitle = titleProblem(title);
  if (badTitle) return err(`issuemd new: ${badTitle}\n`, 2);
  const status = v.status ?? "未决";
  const priority = v.priority ?? "P2";
  if (!PRIORITIES.includes(priority)) {
    return err(`issuemd new: --priority expects one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${priority}'\n`, 2);
  }
  const category = statusCategory(status);
  if (!category) return err(`issuemd new: unknown status '${status}'\n`, 2);
  if (category === "closed") {
    return err(
      `issuemd new: '${status}' is a closed status; create the issue open, then run ` +
        `'issuemd close FILE ID --status ${status} --criteria "…"'\n`,
      2,
    );
  }

  const inputRefusal = checkPreviewInputs(context, file, "new", v, "body-file");
  if (inputRefusal) return inputRefusal;
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planNew, {
    title, status, priority, id: v.id, bodyFile: v["body-file"], allowDuplicateTitle: !!v["allow-duplicate-title"],
  });
}

export function cmdReopen(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.reopen.usage}\n`, 2);
  }
  const reopenStatus = v.status ?? "未决";
  if (statusCategory(reopenStatus) !== "open") {
    return err(`issuemd reopen: --status expects an open status (未决 / 部分解决 / 观察), got '${reopenStatus}'\n`, 2);
  }
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger } = opened;

  const found = findRow(ledger, idText);
  if (!found && isExpunged(ledger, idText)) {
    const { path, suffix, notes } = expungedDestination(ledger, Number(idText));
    return expungedRefusal(`issuemd reopen: no such issue: ${idText}; #${idText} was expunged${suffix} and cannot be reopened`, 2, path, notes);
  }
  if (!found) return missingIssue("reopen", idText);
  const refused = perIdRefusal("reopen", idText, found);
  if (refused) return refused;
  if (found.table === "open") {
    // Already open. Without --status there is nothing to do: the default
    // target is 未决, but silently turning 观察 into 未决 is a change nobody
    // asked for (round 14 review). An explicit, different open status is a
    // plain status update. Neither can create a second open row, so the
    // duplicate-summary guard below does not apply to this branch.
    const wanted = v.status;
    if (wanted == null || wanted === found.row.status) {
      return noChanges({ preview: !!v["dry-run"], diff: false, snapshotNote: true }, context, loaded);
    }
    const edit = { line: found.row.line, text: replaceCell(loaded.lines[found.row.line - 1]!, 1, wanted) };
    return commitEditPlan(context, file, { source: opened, edits: [edit] }, !!v["dry-run"], { receipt: `#${idText} status ${found.row.status} → ${wanted}` });
  }
  // Closed rows may carry summaries that cannot be a body heading (older
  // ledgers); reopening needs one, so name the fix instead of failing the gate.
  const badSummary = titleProblem(found.row.summary);
  if (badSummary) {
    return err(
      `issuemd reopen: #${idText}'s summary cannot be a body heading: ${badSummary}\n` +
        `rename it first: issuemd rename ${file} ${idText} "…"\n`,
      2,
    );
  }
  // Reopening is the third way two open rows end up with one summary (a
  // duplicate closed as 并入, then reopened); refuse it like new/rename.
  if (!v["allow-duplicate-title"]) {
    const twin = ledger.rows.open.find((row) => summaryKey(row.summary) === summaryKey(found.row.summary));
    if (twin) {
      return err(
        `issuemd reopen: open issue #${twin.ids.map(spanText).join(", ")} already has this summary ('${twin.summary}'); ` +
          `nothing written. Rename one of them (issuemd rename ${file} ${idText} "…") or add --allow-duplicate-title\n`,
        2,
      );
    }
  }

  const plan = planReopen({
    source: opened, found, file, quotedFile: shellQuote(file), idText, reopenStatus,
    skeleton: v.skeleton === true, readCriteriaArchive: () => archiveForCheck(loaded.path),
  });
  if ("code" in plan) return err(plan.message, plan.code);
  const { edit, criteriaPromoted, skeletonReason, bodyLines, restored } = plan;

  const committed = commitEditPlan(context, file, edit, !!v["dry-run"], {
    preserveTrailingBlanks: plan.preserveTrailingBlanks,
    receipt: `#${idText} reopened as ${reopenStatus}`,
    ...(criteriaPromoted ? { extra: { criteriaPromoted } } : {}),
  });
  if (committed.code !== 0) return committed;
  const promotedNote = criteriaPromoted
    ? `note: #${idText} criteria in the table differ from the body; the table's ${criteriaPromoted.to.length} item${criteriaPromoted.to.length === 1 ? "" : "s"} ` +
      `${v["dry-run"] ? "would become" : "are now"} 验收判据, the old block is kept as **${reopenHistoryLabel}**\n`
    : "";
  const result = promotedNote ? { ...committed, stderr: committed.stderr + promotedNote } : committed;
  // With no kept-body archive the reopened body is a skeleton rebuilt from the
  // row, not the text that was there before close. Say so instead of letting an
  // empty `**现象**：` look like the real (now-deleted) body (dogfood #191).
  const skeletonNote = skeletonReason !== undefined
    ? `note: #${idText} was reopened with a skeleton body because its backed-up body cannot be restored (${skeletonReason}); ` +
      `the archive pointer was removed and the archive file left as it is\n`
    : !restored
    ? `note: #${idText} had no kept-body archive, so this reopened body is a skeleton rebuilt from the table row; ` +
      `its acceptance criteria (and closure reason, if any) were restored, but the previous free-form body is not available here. ` +
      `Recover it from git (git log -p -- ${file}). A default close backs a prose body up to ${archiveNameHint(file)} so reopen can restore it; ` +
      `'close --note' records evidence without reopening.\n`
    : "";
  if (extractCriteria(bodyLines.slice(1)) != null) {
    return skeletonNote ? { ...result, stderr: result.stderr + skeletonNote } : result;
  }
  return {
    ...result,
    stderr: result.stderr + skeletonNote + `issuemd reopen: #${idText} has no acceptance criteria; add **验收判据** before closing (W261)\n`,
  };
}

export function cmdRename(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  const title = rest[2];
  if (rest.length > 3 && rest.slice(1, -1).every((value) => parseId(value) != null)) {
    return err("issuemd rename: rename changes one issue per write; titles differ per issue, so run it once per id\n", 2);
  }
  if (file == null || idText == null || title == null || rest.length !== 3) {
    return err(`usage: ${COMMANDS.rename.usage}\n`, 2);
  }
  const next = unescapeCell(title.trim().replace(/\s+/g, " "));
  if (next === "") return err("issuemd rename: title must not be empty\n", 2);
  const badTitle = titleProblem(next);
  if (badTitle) return err(`issuemd rename: ${badTitle}\n`, 2);
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planRename, {
    idText, next, allowDuplicateTitle: !!v["allow-duplicate-title"],
  });
}

export function cmdCell(context: RunContext, verb: "priority" | "status", rest: string[], v: Values): CliResult {
  const file = rest[0];
  const next = rest.at(-1);
  if (file == null || next == null || rest.length < 3) return err(`usage: ${COMMANDS[verb].usage}\n`, 2);
  const ids = rest.slice(1, -1);
  const batch = ids.length > 1;
  if (batch && new Set(ids).size !== ids.length) return err(`issuemd ${verb}: an id is repeated in ${ids.join(" ")}\n`, 2);
  const to = verb === "status" ? statusCategory(next) : undefined;
  if (verb === "priority" && !PRIORITIES.includes(next)) {
    const hint = batch || parseId(next) ? " (the last argument is the value)" : "";
    return err(`issuemd priority: expected one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${next}'${hint}\n`, 2);
  }
  if (verb === "status" && !to) return err(`issuemd status: unknown status '${next}'${batch ? " (the last argument is the value)" : ""}\n`, 2);
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planCell, {
    verb, ids, next, to,
  });
}

export function cmdSplit(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.split.usage}\n`, 2);
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planSplit, { idText });
}

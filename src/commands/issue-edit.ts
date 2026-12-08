/**
 * `new`, `rename`, `status`/`priority`, `limits`, `reopen` and `split`: single-issue edits.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { executeWrite } from "../write/executor.js";
import { planCell } from "../write/planners/cell.js";
import { planRename } from "../write/planners/rename.js";
import { planNew } from "../write/planners/new.js";
import { planLimits } from "../write/planners/limits.js";
import { planSplit } from "../write/planners/split.js";
import { planReopenWrite } from "../write/planners/reopen.js";
import { type RunContext, checkPreviewInputs } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { archiveNameHint, loadFile, statusCategory, unusableLedger, Values } from "../cli-shared.js";
import { parseId } from "../issue-id.js";
import { effectiveLimits } from "../ledger.js";
import { measureBody, PRIORITIES } from "../ledger-check.js";
import { unescapeCell } from "../ledger-edit.js";
import { findRow } from "../ledger-read.js";
import { COMMANDS } from "../cli-help.js";
import { badIdText, err, ok, CliResult } from "../cli-result.js";
import { titleProblem } from "../write/refusals.js";
import { extraArguments } from "./write-shared.js";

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
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" } }, planReopenWrite, {
    idText, reopenStatus, wanted: v.status, skeleton: v.skeleton === true, allowDuplicateTitle: !!v["allow-duplicate-title"],
    archiveHint: () => archiveNameHint(file),
  });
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

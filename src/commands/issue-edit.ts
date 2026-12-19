/**
 * `new`, `rename`, `status`/`priority`, `limits`, `reopen` and `split`: single-issue edits.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { executeWrite, UNGUARDED } from "../write/executor.js";
import { planCell, planLimits, planNew, planRename, planReopen, planSplit } from "../write/planners/issue.js";
import { type RunContext, checkPreviewInputs, replayCommand } from "../cli-preview.js";
import { bodyBlocksFor } from "../document-index.js";
import { archiveNameHint, loadFile, unusableLedger, Values } from "../cli-shared.js";
import { parseId } from "../issue-id.js";
import { effectiveLimits } from "../ledger.js";
import { measureBody, PRIORITIES } from "../ledger-check.js";
import { unescapeCell } from "../ledger-edit.js";
import { findRow } from "../ledger-read.js";
import { COMMANDS } from "../cli-help.js";
import { jsonPayload } from "../cli-envelope.js";
import { badIdText, err, missingIssue, ok, CliResult } from "../cli-result.js";
import { normalizeNewTitle, titleProblem } from "../write/refusals.js";
import { extraArguments } from "./write-shared.js";
import { cmdNewManifest } from "./new-manifest.js";

function cmdLimitsForId(file: string, id: string, v: Values): CliResult {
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
    // A missing target is 1 on every verb (#393); a closed one has no body to measure.
    return found
      ? { ...err(`issuemd limits: #${id} has no open body\n`, 2), meta: { id } }
      : { ...missingIssue("limits", id), meta: { id } };
  }
  const { bodyBytes, bodyLines } = measureBody(ledger.lines, block.line, block.end);
  const { bodyBytes: maxBytes, bodyLines: maxLines } = effectiveLimits(ledger);
  const limits = { bodyBytes: maxBytes, bodyLines: maxLines };
  const remaining = { bodyBytes: maxBytes - bodyBytes, bodyLines: maxLines - bodyLines };
  if (v.json) return ok(jsonPayload({ file, snapshot: loaded.byteSnapshot(), id, bodyBytes, bodyLines, limits, remaining }, "pretty"));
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
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planLimits, {
    clear: !!v.clear, bytes, lines: linesOption,
  });
}

function titleLineRefusal(verb: "new" | "rename", title: string): CliResult | undefined {
  return /[\r\n]/u.test(title) ? err(`issuemd ${verb}: title must be one line\n`, 2) : undefined;
}

export function cmdNew(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (rest.length > 1) return extraArguments("new", rest.slice(1));
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.new.usage}\n`, 2);
  }
  // `new` starts a ledger in an empty file, and with --create in a missing one (first-run spec §3).
  context.startsLedger = { create: v.create === true };
  return startedLedger(context, cmdNewOne(context, file, v));
}

/** The first-run notes of `new`: the template note, or how to create a missing file. */
function startedLedger(context: RunContext, result: CliResult): CliResult {
  if (result.code === 0 && context.freshLedger) {
    return { ...result, stderr: `${result.stderr}note: laid out a new ledger from TEMPLATE.md; rename its '<项目名>' title\n` };
  }
  // A directory-shaped path (`dir/`) is never offered as a file to create.
  if (result.code === 0 || !context.ledgerMissing || context.startsLedger?.create || directoryShaped(context.file)) return result;
  const nextCommand = replayCommand(context.argv, new Set(), "--create");
  return {
    ...result,
    stderr: `${result.stderr}To start a new ledger here, rerun with --create (an existing empty file is laid out too).\nnext: ${nextCommand}\n`,
    meta: { ...result.meta, nextCommand },
  };
}

const directoryShaped = (file: string | undefined) => file == null || file.endsWith("/") || (process.platform === "win32" && file.endsWith("\\"));

function cmdNewOne(context: RunContext, file: string, v: Values): CliResult {
  if (v["from-manifest"] != null) return cmdNewManifest(context, file, v);
  if (v["if-plan"] != null) return err("issuemd new: --if-plan requires --from-manifest; use --if-unchanged for one issue\n", 2);
  if (v.title != null) {
    const multiline = titleLineRefusal("new", v.title);
    if (multiline) return multiline;
  }
  if (v.title == null || v.title.trim() === "") return err("issuemd new: --title is required\n", 2);
  const title = normalizeNewTitle(v.title);
  const badTitle = titleProblem(title);
  if (badTitle) return err(`issuemd new: ${badTitle}\n`, 2);
  const priority = v.priority ?? "P2";
  if (!PRIORITIES.includes(priority)) {
    return err(`issuemd new: --priority expects one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${priority}'\n`, 2);
  }
  const allowEmptyBody = !!v["allow-empty-body"];
  if (allowEmptyBody && v["body-file"] == null) return err("issuemd new: --allow-empty-body requires --body-file\n", 2);
  const inputRefusal = checkPreviewInputs(context, file, "new", v, "body-file");
  if (inputRefusal) return inputRefusal;
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planNew, {
    title, status: v.status, priority, id: v.id, bodyFile: v["body-file"], allowDuplicateTitle: !!v["allow-duplicate-title"], allowEmptyBody,
  });
}

export function cmdReopen(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.reopen.usage}\n`, 2);
  }
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planReopen, {
    idText, wanted: v.status, skeleton: v.skeleton === true, allowDuplicateTitle: !!v["allow-duplicate-title"],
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
  const multiline = titleLineRefusal("rename", title);
  if (multiline) return multiline;
  const next = unescapeCell(title.trim().replace(/\s+/g, " "));
  if (next === "") return err("issuemd rename: title must not be empty\n", 2);
  const badTitle = titleProblem(next);
  if (badTitle) return err(`issuemd rename: ${badTitle}\n`, 2);
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planRename, {
    idText, next, allowDuplicateTitle: !!v["allow-duplicate-title"],
  });
}

export function cmdCell(context: RunContext, verb: "priority" | "status", rest: string[], v: Values): CliResult {
  const file = rest[0];
  const next = rest.at(-1);
  if (file == null || next == null || rest.length < 3) return err(`usage: ${COMMANDS[verb].usage}\n`, 2);
  const ids = rest.slice(1, -1);
  // A batch names all its ids, on success and on every failure (#394).
  const result = cellWrite(context, verb, file, ids, next, v);
  return ids.length > 1 && !result.meta?.ids ? { ...result, meta: { ...result.meta, ids } } : result;
}

function cellWrite(context: RunContext, verb: "priority" | "status", file: string, ids: string[], next: string, v: Values): CliResult {
  const batch = ids.length > 1;
  if (batch && new Set(ids).size !== ids.length) return err(`issuemd ${verb}: an id is repeated in ${ids.join(" ")}\n`, 2);
  if (verb === "priority" && !PRIORITIES.includes(next)) {
    const hint = batch || parseId(next) ? " (the last argument is the value)" : "";
    return err(`issuemd priority: expected one of ${PRIORITIES.filter(Boolean).join(", ")} or "", got '${next}'${hint}\n`, 2);
  }
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planCell, {
    verb, ids, next,
  });
}

export function cmdSplit(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, idText] = rest;
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.split.usage}\n`, 2);
  return executeWrite(context, file, !!v["dry-run"], UNGUARDED, planSplit, { idText });
}

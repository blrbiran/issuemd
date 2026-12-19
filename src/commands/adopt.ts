/**
 * `adopt`: migrate an old ledger to the canonical format. The only importer of
 * `write/planners/adopt.js`, and through it of `../adopt.js`.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import type { RunContext } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { reservedCompanionName } from "../archive-file.js";
import { COMMANDS } from "../cli-help.js";
import { err, CliResult } from "../cli-result.js";
import type { StatusClass } from "../statuses.js";
import { executeWrite, UNGUARDED } from "../write/executor.js";
import { planAdopt } from "../write/planners/adopt.js";

export function cmdAdopt(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.adopt.usage}\n`, 2);
  }
  const statusClasses = parseStatusClasses(v["status-class"] ?? []);
  if (typeof statusClasses === "string") return err(`issuemd adopt: ${statusClasses}\n`, 2);
  // Round 73: planned by write/planners/adopt.ts, with no commit gate; the
  // executor writes --report after the ledger, and on a preview too.
  return executeWrite(context, file, !!v["dry-run"], { ...UNGUARDED, loadOnly: true, peek: { reportTarget: reportTargetProblem } },
    planAdopt, { ...(v.report != null ? { report: v.report } : {}), ...(statusClasses.size > 0 ? { statusClasses } : {}) });
}

/** `--status-class NAME=open|closed`, repeatable; split at the last `=` (a name may hold one). */
function parseStatusClasses(values: readonly string[]): Map<string, StatusClass> | string {
  const classes = new Map<string, StatusClass>();
  for (const value of values) {
    const at = value.lastIndexOf("=");
    const name = value.slice(0, at).trim();
    const kind = value.slice(at + 1).trim();
    if (at < 0 || name === "" || (kind !== "open" && kind !== "closed")) {
      return `--status-class expects NAME=open or NAME=closed, got '${value}'`;
    }
    if (classes.has(name) && classes.get(name) !== kind) return `--status-class gives 「${name}」 two classes`;
    classes.set(name, kind);
  }
  return classes;
}

/** Why `--report` cannot take the report (lent to the planner as `snap.peek`), or null. */
function reportTargetProblem(ledgerPath: string, reportPath: string): string | null {
  const reserved = reservedCompanionName(reportPath);
  if (reserved) return reserved;
  const real = (path: string) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  if (real(reportPath) === real(ledgerPath)) return "it is the ledger being adopted";
  try {
    lstatSync(reportPath);
    return "the file exists; choose a new report path";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return `cannot inspect the report path: ${(error as Error).message}`;
  }
}

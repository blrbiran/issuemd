/**
 * `adopt`: migrate an old ledger to the canonical format. The only importer of
 * `write/planners/adopt.js`, and through it of `../adopt.js`.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import type { RunContext } from "../cli-preview.js";
import { Values } from "../cli-shared.js";
import { lstatSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { COMMANDS } from "../cli-help.js";
import { err, CliResult } from "../cli-result.js";
import { executeWrite } from "../write/executor.js";
import { planAdopt } from "../write/planners/adopt.js";

export function cmdAdopt(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.adopt.usage}\n`, 2);
  }
  // Round 73: planned by write/planners/adopt.ts, with no commit gate; the
  // executor writes --report after the ledger, and on a preview too.
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "none" }, loadOnly: true, peek: { reportTarget: reportTargetProblem } },
    planAdopt, { ...(v.report != null ? { report: v.report } : {}) });
}

/** Why `--report` cannot take the report (lent to the planner as `snap.peek`), or null. */
export function reportTargetProblem(ledgerPath: string, reportPath: string): string | null {
  const base = basename(reportPath).toLowerCase();
  if (base.startsWith(".") && base.endsWith(".issuemd-lock")) return "the path is reserved for an issuemd lock";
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

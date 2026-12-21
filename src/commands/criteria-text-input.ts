/**
 * Read `--criteria TEXT` / `--criteria-file PATH|-` for `criteria`, `narrow`
 * and `new` (round 10 §3), by the one rule in criteria-lines.ts.
 */
import { type RunContext } from "../cli-preview.js";
import { type Values } from "../cli-shared.js";
import { err, type CliResult } from "../cli-result.js";
import { CRITERIA_ONE_LINE_HINT, criteriaLines } from "../criteria-lines.js";
import { readCriteriaFile } from "./write-shared.js";

export function criteriaInput(context: RunContext, v: Values, verb: "criteria" | "narrow" | "new"): { lines: string[]; note?: string } | CliResult {
  if (v.criteria != null && v["criteria-file"] != null) {
    return err(`issuemd ${verb}: choose --criteria or --criteria-file\n`, 2);
  }
  let lines: string[];
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(context, v["criteria-file"], verb);
    if ("code" in read) return read;
    lines = read.lines;
  } else if (v.criteria != null) {
    if (v.criteria.trim() === "") {
      return err(`issuemd ${verb}: --criteria is empty; write the criteria text, or use --criteria-file\n`, 2);
    }
    if (/[\r\n\u2028\u2029]/.test(v.criteria)) {
      return err(`issuemd ${verb}: --criteria must be one line; ${CRITERIA_ONE_LINE_HINT}\n`, 2);
    }
    lines = [v.criteria];
  } else {
    return err(`issuemd ${verb}: pass --criteria TEXT or --criteria-file PATH|-\n`, 2);
  }
  const checked = criteriaLines(lines, v.criteria != null);
  if ("problem" in checked) {
    const flag = v["criteria-file"] != null ? "--criteria-file" : "--criteria";
    return err(`issuemd ${verb}: ${flag} cannot be used here because ${checked.problem}\n`, 2);
  }
  return checked;
}


/** `new`: criteria at creation (round 10 §3); a body file owns its criteria. */
export function newCriteriaConflict(v: Values): CliResult | undefined {
  const flag = v.criteria != null ? "criteria" : v["criteria-file"] != null ? "criteria-file" : undefined;
  if (flag && v["body-file"] != null) return err(`issuemd new: --${flag} cannot be combined with --body-file; write the criteria in the body file\n`, 2);
  return undefined;
}

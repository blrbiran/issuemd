import { parsePlanToken } from "../body-manifest.js";
import type { RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import { parseOccurrence, type Values } from "../cli-shared.js";
import { matchHeading } from "../scan.js";
import { dryRunOrIfPlan, executeWrite } from "../write/executor.js";
import { planSectionRetirement, type RetirementSelector } from "../write/planners/section-retirement.js";

export function cmdSectionRetirement(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, arg, proofSha] = rest;
  const verb = "issuemd section retirement";
  const refuse = (why: string) => err(`${verb}: ${why}\n`, 2);
  if (!file || !arg || !!v.retire === !!v["restore-retired"] || v.drop || v["to-archive"] || v["from-archive"] || v["if-unchanged"] != null) {
    return refuse("choose --retire or --restore-retired with --dry-run or --if-plan TOKEN");
  }
  const dryRun = !!v["dry-run"];
  const token = v["if-plan"];
  if (token !== undefined && parsePlanToken(token)?.version !== 2) return refuse("--if-plan requires a v2 plan from the preview");
  let selector: RetirementSelector;
  if (v.retire) {
    const heading = matchHeading(arg, 1);
    const occurrence = parseOccurrence(v, "section");
    if (typeof occurrence === "object") return occurrence;
    if (rest.length !== 2 || heading?.level !== 3 || !arg.startsWith("### ")) return refuse("--retire requires an explicit '### TITLE' selector");
    selector = { mode: "retire", title: heading.title, ...(occurrence !== undefined ? { occurrence } : {}) };
  } else {
    if (rest.length !== 3 || v.occurrence != null || !/^s-[a-f0-9]{12}$/u.test(arg) || !proofSha || !/^[a-f0-9]{64}$/u.test(proofSha)) {
      return refuse("--restore-retired requires the exact proof key and full SHA-256");
    }
    selector = { mode: "restore", identity: { key: arg, sha256: proofSha } };
  }
  return executeWrite(context, file, dryRun, { guard: dryRunOrIfPlan(verb), sourceGate: false,
    planToken: { given: token, gatesApply: true }, ...(token ? { stalePlanning: `${verb}: the reviewed section is no longer eligible; re-run --dry-run\n` } : {}),
  }, planSectionRetirement, selector);
}

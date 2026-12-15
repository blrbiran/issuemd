import { COMMANDS } from "../cli-help.js";
import { err } from "../cli-result.js";
import type { Values } from "../cli-shared.js";
import type { RunContext } from "../cli-preview.js";
import { executeWrite, UNGUARDED } from "../write/executor.js";
import { planRelate } from "../write/planners/relations.js";

export function cmdRelate(context: RunContext, rest: string[], values: Values) {
  const [file, from] = rest;
  const to = values["depends-on"];
  if (file == null || from == null || rest.length !== 2 || to == null) return err(`usage: ${COMMANDS.relate.usage}\n`, 2);
  if (values["dry-run"] && context.gate) return err("issuemd relate: choose --dry-run or --if-unchanged\n", 2);
  return executeWrite(context, file, !!values["dry-run"], UNGUARDED, planRelate, { from, to, remove: !!values.remove });
}

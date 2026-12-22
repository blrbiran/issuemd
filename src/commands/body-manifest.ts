import { dryRunOrIfPlan, executeWrite } from "../write/executor.js";
import { manifestPlanTokenOf, planBodyFromManifest } from "../write/planners/body.js";
import { planBodyAppendManifest } from "../write/planners/append-manifest.js";
import { archiveReadSet, type Values } from "../cli-shared.js";
import type { RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { COMMANDS } from "../cli-help.js";
import { err, usageError, type CliResult } from "../cli-result.js";
import { ifUnchangedNotHere, manifestInput } from "./write-shared.js";
import { planBound } from "../write/text.js";

export function cmdBodyFromManifest(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const manifest = v["from-manifest"]!;
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  const append = !!v.append;
  if (append && (v.occurrence != null || v.relabel != null || v.to != null || v["drop-block"] != null)) {
    return err("issuemd body --append --from-manifest: appends only at the end of existing bodies; nothing written\n", 2);
  }
  const unsupported = (["relabel", "to", "drop-block", "occurrence"] as const).filter((flag) => v[flag] != null);
  if (unsupported.length) return usageError(`issuemd body --from-manifest: do not combine the manifest with ${unsupported.map((flag) => `--${flag}`).join(", ")}\n`);
  if (v["body-file"] != null || v.before != null || v["move-evidence"] != null || v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --from-manifest: use the manifest alone (no ID, --body-file, --append, --before, --move-evidence, --drop-criteria, --allow-archived-drop); " +
      "opt in per item with \"dropCriteria\": true or \"allowRemove\": [labels, \"(archived)\"]\n", 2);
  }
  // The plan token binds the ledger bytes, path and every input, which is
  // stronger than a snapshot; accepting --if-unchanged and ignoring it would
  // promise a guard that is not there (dogfood #218).
  if (v["if-unchanged"] != null) return ifUnchangedNotHere("issuemd body --from-manifest", "already binds the reviewed ledger");
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  // The manifest is read with the ledger when the executor opens it; the
  // executor computes the plan token and compares it with --if-plan.
  const input = manifestInput("issuemd body --from-manifest", plan, manifest);
  const stale = `issuemd body --from-manifest: the ledger, manifest or a body changed since the preview ${planBound()}\n`;
  if (append && !dry && !("code" in input) && plan?.startsWith("v1:")) return retryPreview(context, stale, "plan-changed");
  return executeWrite(context, file, dry, {
    guard: dryRunOrIfPlan("issuemd body --from-manifest"),
    sourceGate: false,
    open: { manifest, verb: "issuemd body --from-manifest", kind: "body" },
    ...(append ? { readSet: () => archiveReadSet(file), ...(!dry && plan != null ? { stalePlanning: stale } : {}) } : {}),
    planToken: {
      compute: (snap, candidate) => manifestPlanTokenOf(snap, manifest, plan, candidate, append),
      ...(plan != null ? { given: plan } : {}),
      ...(append ? { gatesApply: true } : {}),
      stale,
    },
  }, append ? planBodyAppendManifest : planBodyFromManifest, input);
}

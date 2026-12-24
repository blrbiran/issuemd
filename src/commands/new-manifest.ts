import { archiveReadSet, type Values } from "../cli-shared.js";
import type { RunContext } from "../cli-preview.js";
import { retryPreview } from "../cli-token.js";
import { err } from "../cli-result.js";
import { ManifestError, parsePlanToken } from "../body-manifest.js";
import { captureNewManifest, type NewManifest } from "../new-manifest.js";
import { inputLanguage } from "../start-ledger.js";
import { dryRunOrIfPlan, executeWrite } from "../write/executor.js";
import { newManifestStale, planNewManifest } from "../write/planners/new-manifest.js";

const verb = "issuemd new --from-manifest";
export function cmdNewManifest(context: RunContext, file: string, values: Values) {
  const input = values["from-manifest"]!;
  const conflicts = (["title", "status", "priority", "id", "criteria", "criteria-file", "body-file", "allow-empty-body", "allow-duplicate-title", "if-unchanged"] as const)
    .filter((key) => values[key] != null);
  if (conflicts.length) return err(`${verb}: cannot combine with ${conflicts.map((flag) => `--${flag}`).join(", ")}\n`, 2);
  const token = values["if-plan"];
  if (token !== undefined && parsePlanToken(token)?.version !== 1) return err(`${verb}: --if-plan expects the token from the preview\n`, 2);
  return executeWrite<{ manifest: NewManifest }>(context, file, !!values["dry-run"], {
    guard: dryRunOrIfPlan(verb), sourceGate: false,
    readSet: () => archiveReadSet(file, true), plannedArchiveRead: true,
    planToken: { gatesApply: true, ...(token !== undefined ? { given: token } : {}) },
    ...(token !== undefined ? { stalePlanning: newManifestStale } : {}),
  }, planNewManifest, { thunk() {
    try {
      const manifest = captureNewManifest(input);
      // Round 11 §7 (D4): the items decide the starter's language, before the ledger is opened.
      if (context.startsLedger) context.startsLedger.lang = () => inputLanguage(manifest.items.map((item) => ({ ...item, body: item.body?.captured.bytes })));
      return { manifest };
    }
    catch (error) {
      const message = `${verb}: ${(error as Error).message}; nothing written\n`;
      return token !== undefined || error instanceof ManifestError && error.code === 4 ? retryPreview(context, message, "inputs-changed") : err(message, 2);
    }
  } });
}

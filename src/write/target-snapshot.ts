import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { exportReadPaths, inventoryExpungeTo, legacyExportRecords } from "../expunge-to.js";
import { inspectVerifiedExport, MAX_EXPORT_BYTES, type VerifiedExportBundle } from "../expunge-proof.js";
import { captureVerifiedRead, readSetRefusal, type ReadSetEntry, type RunContext } from "../cli-preview.js";
import { operationDigest } from "../preview-operation.js";
import { err, type CliResult } from "../cli-result.js";
import { exactKey, parseExactId } from "../issue-id.js";
import type { ExportProofRoute } from "../expunge-routes.js";
import { resolveExpungeDestination } from "../expunge-destination.js";
import type { EditSource } from "../edit-plan.js";
import type { PreparedTarget } from "../expunge.js";

export type PeekedExpungeTarget = { prepared: PreparedTarget; owner: string; existing: ExportProofRoute[]; legacy: Set<string> };

/** The existing v2 claims which a write to this physical target must preserve. */
export function identifyExpungeTarget(source: EditSource, prepared: PreparedTarget): PeekedExpungeTarget | { refusal: string; code: 3 } {
  const ledgerPath = realpathSync(source.loaded.path);
  const root = dirname(ledgerPath);
  const keyFor = exportReadPaths(root);
  const key = keyFor(prepared.recordedPath);
  const inventory = inventoryExpungeTo(source.ledger);
  const possibleEntry = (path: string) => {
    const absolute = resolve(root, path);
    try { return join(realpathSync(dirname(absolute)), basename(absolute)); }
    catch { return absolute; }
  };
  const existing = [...inventory.proofRoutes.values()];
  const legacyRecords = legacyExportRecords(inventory);
  const related = (path: string) => keyFor(path) === key;
  const folded = (path: string) => path.normalize("NFC").toLowerCase();
  for (const { path } of [...existing, ...legacyRecords]) {
    const entry = possibleEntry(path);
    if (prepared.recoverTmp && folded(entry) === folded(prepared.recoverTmp)) {
      return { refusal: `cannot reuse --to: ${path} is a recorded export, not a recoverable staging entry`, code: 3 };
    }
    if (!prepared.current && entry !== prepared.path && folded(entry) === folded(prepared.path)) {
      return { refusal: `--to may alias the recorded export ${path}; choose a distinct path`, code: 3 };
    }
  }
  const legacy = new Set(legacyRecords.filter(({ path }) => related(path)).flatMap(({ ids }) => ids.map(String)));
  return { prepared, owner: basename(ledgerPath), existing: existing.filter(({ path }) => related(path)), legacy };
}

/** Resolve and prove the old files before letting the planner select any bytes. */
export function readRelocationSources(context: RunContext, ledger: EditSource, givenIds: readonly string[], to: string): VerifiedExportBundle[] | CliResult {
  const verb = "issuemd expunge --relocate";
  const refusal = (message: string) => err(`${verb}: ${message}; nothing written\n`, 3);
  const root = dirname(realpathSync(ledger.loaded.path));
  const groups = new Map<string, { routes: ExportProofRoute[]; aliases: Set<string> }>();
  const inventory = inventoryExpungeTo(ledger.ledger);
  const keyFor = exportReadPaths(root);
  const target = resolveExpungeDestination(to);
  if ("refusal" in target) return err(`${verb}: ${target.refusal}\n`, target.code);
  const recipient = keyFor(target.path);
  const seen = new Set<string>();
  for (const given of givenIds) {
    const parsed = parseExactId(given);
    const id = parsed && exactKey(parsed);
    if (!id) return err(`${verb}: '${given}' is not an exact issue ID\n`, 2);
    if (seen.has(id)) continue;
    seen.add(id);
    const route = inventory.proofRoutes.get(id);
    if (!route) return refusal(`#${id} has no verified v2 route to relocate`);
    const source = keyFor(route.path);
    if (source === recipient) return refusal(`#${id} already uses this physical target; choose a distinct path`);
    const group = groups.get(source) ?? { routes: [], aliases: new Set<string>() };
    group.routes.push(route);
    group.aliases.add(resolve(root, route.path));
    groups.set(source, group);
  }
  const dependencies: ReadSetEntry[] = [];
  const witnesses: string[] = [];
  const bundles: VerifiedExportBundle[] = [];
  let byteBudget = MAX_EXPORT_BYTES;
  let bundleBudget = MAX_EXPORT_BYTES;
  for (const [path, { routes, aliases }] of groups) {
    const owner = routes[0]!.owner;
    aliases.add(path);
    const inspected = inspectVerifiedExport(path, { owner, routes, aliases: [...aliases], bundleIds: new Set(routes.map(({ id }) => id)),
      witness: true, byteBudget, bundleBudget });
    const failed = inspected.proofs.find(({ state }) => state !== "verified");
    const witness = inspected.witness;
    if (inspected.budget || failed || !witness || inspected.bundles?.length !== routes.length) {
      return refusal(inspected.budget ?? failed?.reason ?? "the old export could not be fully verified");
    }
    byteBudget -= Number(witness.stat.size);
    bundleBudget -= inspected.bundleWork ?? 0;
    for (const alias of aliases) {
      const name = `old export ${dependencies.length + 1}`;
      dependencies.push({ name, path: alias });
      captureVerifiedRead(context, name, alias, witness);
      witnesses.push(alias, `${witness.stat.dev}:${witness.stat.ino}`);
    }
    for (const bundle of inspected.bundles) bundles.push(bundle);
  }
  context.readSet = () => dependencies;
  if (context.operation) context.operation = operationDigest("relocation-sources", [context.operation, ...witnesses], {});
  return readSetRefusal(context) ?? bundles;
}

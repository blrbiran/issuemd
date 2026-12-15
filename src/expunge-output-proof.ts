import { inspectSerializedExport, MAX_EXPORT_BYTES, MAX_EXPORT_CLAIMS, routeProof, type ExportChunkProof } from "./expunge-proof.js";
import { encodeExportProofGroup, type ExportProof, type ExportProofRoute } from "./expunge-routes.js";

type Selection = { id: string; row: string; chunks: readonly ExportChunkProof[] };

/** Prove the actual candidate against the active recipient claims and the planned selected content. */
export function proveExpungeOutput(
  raw: Buffer,
  owner: string,
  path: string,
  header: readonly [string, string],
  selection: readonly Selection[],
  existing: readonly ExportProofRoute[],
  legacy: ReadonlySet<string> = new Set(),
): { proofs: ExportProof[] } | { problem: string } {
  if (selection.length === 0) return { problem: "no selected export IDs" };
  if (raw.length > MAX_EXPORT_BYTES) return { problem: "export byte budget exhausted" };
  const selectionIds = new Set(selection.map(({ id }) => id));
  const retainedLegacy = new Set([...legacy].filter((id) => !selectionIds.has(id)));
  if (selection.length + existing.length + retainedLegacy.size > MAX_EXPORT_CLAIMS) return { problem: `export claim budget exhausted (${MAX_EXPORT_CLAIMS}-id limit)` };

  const activeIds = new Set<string>();
  for (const { id, owner: recordedOwner } of existing) {
    if (recordedOwner !== owner) return { problem: `#${id}: v2 route names a different ledger owner` };
    if (activeIds.has(id)) return { problem: `#${id}: duplicate active export ID` };
    activeIds.add(id);
  }
  const selectedIds = new Set<string>();
  for (const { id } of selection) {
    if (activeIds.has(id)) return { problem: `#${id}: selected ID already has an active export proof` };
    if (selectedIds.has(id)) return { problem: `#${id}: duplicate selected export ID` };
    selectedIds.add(id);
  }

  // Bound the digest work even when the planned content is much larger than the serialized input.
  // Shared fields are hashed for every new claim; empty lines and chunks also consume work.
  const proofBudget = { problem: "export proof byte budget exhausted" };
  const shared = [owner, path, ...header];
  if (shared.reduce((size, field) => size + field.length, 0) * selection.length > MAX_EXPORT_BYTES) return proofBudget;
  let remaining = MAX_EXPORT_BYTES - shared.reduce((size, field) => size + Buffer.byteLength(field), 0) * selection.length;
  const chargeLine = (line: string) => {
    if (line.length >= remaining) return false;
    remaining -= Buffer.byteLength(line) + 1;
    return remaining >= 0;
  };
  for (const { id, row, chunks } of selection) {
    if (!chargeLine(id) || !chargeLine(row)) return proofBudget;
    for (const { lines } of chunks) {
      if (--remaining < 0) return proofBudget;
      for (const line of lines) {
        if (!chargeLine(line)) return proofBudget;
      }
    }
  }

  const proofs: ExportProof[] = [];
  const routes = [...existing];
  for (const { id, row, chunks } of selection) {
    const proof = { id, sha256: routeProof(owner, path, id, header, row, chunks) };
    if (!encodeExportProofGroup(owner, path, [proof])) return { problem: `#${id}: v2 export route cannot be encoded` };
    proofs.push(proof);
    routes.push({ ...proof, owner, path, line: 0 });
  }

  // Keep recorded aliases intact. The reader uses each route's path as part of its digest.
  const checked = inspectSerializedExport(raw, { owner, routes });
  if (checked.budget) return { problem: checked.budget };
  const failed = checked.proofs.find(({ state }) => state !== "verified");
  if (failed) return { problem: `#${failed.id}: ${failed.reason ?? `export proof ${failed.state}`}` };
  if (checked.proofs.length !== routes.length) return { problem: "export proof verification is incomplete" };
  return { proofs };
}

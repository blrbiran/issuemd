import { resolve, dirname } from "node:path";
import { TextDecoder } from "node:util";
import { capturePlanManifestBytes, parseManifestJson, verifyCapturedInput, ManifestError, type Captured } from "./body-manifest.js";
import { sameSnapshot, sha256Hex } from "./io.js";

const MIB = 1024 * 1024;
const MAX_ITEMS = 1_000;
const MAX_BODY_BYTES = 32 * MIB;

/** What an item of a `new` manifest may say; help-contract.test.ts holds the help, the skill and the spec to it. */
export const NEW_ITEM_KEYS: readonly string[] = ["title", "file", "status", "priority", "criteria"];

type FileInput = { spelling: string; captured: Captured };
export type NewManifestItem = { title: string; status?: string; priority?: string; body?: FileInput; criteria?: string | string[] };
export type NewManifest = { items: NewManifestItem[]; inputs: FileInput[]; identity: readonly unknown[];
  recheck(exact: boolean): string | undefined; };

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function captureNewManifest(spelling: string): NewManifest {
  if (spelling === "-") throw new ManifestError("use a replayable manifest file, not stdin");
  const captured = capturePlanManifestBytes(spelling, MIB);
  const document = parseManifestJson(captured.bytes, captured.path);
  if (!record(document) || Object.keys(document).length !== 2 || document.version !== 1 || !Array.isArray(document.items) ||
      document.items.length < 1 || document.items.length > MAX_ITEMS) {
    throw new ManifestError(`manifest expects version 1 and 1–${MAX_ITEMS} items`);
  }
  const inputs: FileInput[] = [{ spelling, captured }];
  const key = ({ stat }: Captured) => `${stat.dev}:${stat.ino}`;
  const identities = new Set([key(captured)]);
  let remaining = MAX_BODY_BYTES;
  const items = document.items.map((item: unknown, index): NewManifestItem => {
    const fail = (problem: string): never => { throw new ManifestError(`item ${index + 1}: ${problem}`); };
    const criteriaShape = (value: unknown) => typeof value === "string" || (Array.isArray(value) && value.every((entry) => typeof entry === "string"));
    if (!record(item) || typeof item.title !== "string" || Object.keys(item).some((name) =>
      !NEW_ITEM_KEYS.includes(name) || (name === "criteria" ? !criteriaShape(item[name]) : typeof item[name] !== "string"))) {
      return fail("expected a title and optional file, status, priority and criteria (a string or an array of strings)");
    }
    const { title, file, status, priority } = item;
    const criteria = item.criteria as string | string[] | undefined;
    if (criteria !== undefined && file !== undefined) return fail("criteria cannot be combined with file; write the criteria in the body file");
    let body: FileInput | undefined;
    if (typeof file === "string") {
      if (!file || file === "-") return fail("use a replayable body file, not stdin");
      const path = resolve(dirname(captured.path), file);
      try {
        body = { spelling: path, captured: capturePlanManifestBytes(path, remaining) };
      } catch (error) {
        const change = error instanceof ManifestError ? error.code : 2;
        throw new ManifestError(`item ${index + 1}: ${(error as Error).message}`, change);
      }
      try { new TextDecoder("utf-8", { fatal: true }).decode(body.captured.bytes); }
      catch { return fail("body file is not UTF-8"); }
      const identity = key(body.captured);
      if (identities.has(identity)) return fail("body file aliases another input");
      identities.add(identity);
      inputs.push(body);
      remaining -= body.captured.bytes.length;
    }
    return { title, ...(typeof status === "string" ? { status } : {}), ...(typeof priority === "string" ? { priority } : {}), ...(body ? { body } : {}), ...(criteria !== undefined ? { criteria } : {}) };
  });
  const identity = inputs.map(({ captured }) => [captured.path, captured.parentIdentity, key(captured), sha256Hex(captured.bytes)]);
  return { inputs, items, identity, recheck: (exact) => changedNewInput(inputs, exact) };
}

/** Revalidate content before replacement, then cheap identities at the final seam. */
function changedNewInput(inputs: readonly FileInput[], exact: boolean): string | undefined {
  for (const { spelling, captured } of inputs) {
    try {
      if (exact) {
        const now = capturePlanManifestBytes(spelling, captured.bytes.length);
        if (now.path !== captured.path || now.parentIdentity !== captured.parentIdentity ||
            !sameSnapshot(now.stat, captured.stat) || !now.bytes.equals(captured.bytes)) return spelling;
      } else {
        verifyCapturedInput(spelling, captured);
      }
    } catch { return spelling; }
  }
}

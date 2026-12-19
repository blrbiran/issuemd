import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { TextDecoder } from "node:util";
import { idText, parseId } from "./issue-id.js";

type CaptureSource = "ledger" | "input";

export class ManifestError extends Error {
  constructor(message: string, public readonly code: 2 | 4 = 2, public readonly source: CaptureSource = "input") { super(message); }
}

export type Captured = { path: string; parentIdentity: string; bytes: Buffer; stat: Stats };
const identity = (stat: Stats) => `${stat.dev}:${stat.ino}`;
const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
  a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

/**
 * The identity a plan token binds a ledger to (round 40 §12 R1, dogfood
 * #259): the file's real path and the `<dev>:<ino>` of the directory holding
 * it. Links are followed, so a symlinked ledger, a relative spelling and the
 * absolute path are one ledger; a byte-identical copy elsewhere is another.
 * When the path cannot be resolved (the ledger vanished after it was read)
 * the identity is the unresolved absolute path with no parent, which no
 * preview of a readable ledger produces, so the plan simply does not match.
 */
export function ledgerIdentity(path: string): { real: string; parent: string } {
  try {
    const real = realpathSync(path);
    return { real, parent: identity(statSync(dirname(real))) };
  } catch {
    // A ledger `new --create` has not created yet resolves through its real
    // directory, as the created file will (first-run spec §3).
    try {
      lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        try {
          const directory = realpathSync(dirname(path));
          return { real: join(directory, basename(path)), parent: identity(statSync(directory)) };
        } catch { /* fall through */ }
      }
    }
    return { real: resolve(path), parent: "" };
  }
}

/**
 * A 16-hex digest of `ledgerIdentity(path)` (round 42 B3, dogfood #213): the
 * `--if-unchanged` preview token's first half. A symlink, a relative spelling
 * and the absolute path hash the same; a same-content copy elsewhere does not.
 */
export function ledgerIdentityDigest(path: string): string {
  const { real, parent } = ledgerIdentity(path);
  return createHash("sha256").update(`${real}\0${parent}`, "utf8").digest("hex").slice(0, 16);
}

function requireSafeInputPath(input: string): void {
  if (Buffer.from(input, "utf8").toString("utf8") !== input || input.includes("\0")) {
    throw new ManifestError("input path is not losslessly representable as UTF-8");
  }
  if (process.platform === "win32" || typeof constants.O_NOFOLLOW !== "number" || typeof constants.O_NONBLOCK !== "number" || typeof constants.O_DIRECTORY !== "number") {
    throw new ManifestError("safe nonblocking, no-follow input reads are unavailable on this platform");
  }
}

/** Recheck an earlier observation after reading the other entries in a dependency set. */
export function verifyCapturedInput(input: string, captured: Pick<Captured, "path" | "stat"> & { parentIdentity?: string }): void {
  try {
    if (sameFile(captured.stat, lstatSync(input)) && realpathSync(input) === captured.path &&
        (captured.parentIdentity == null || identity(lstatSync(dirname(captured.path))) === captured.parentIdentity)) return;
  } catch {
    // A previously readable entry has changed or disappeared.
  }
  throw new ManifestError(`input changed while reading batch notes: ${input}`, 4);
}

function readObservedSize(fd: number, size: number): Buffer {
  const bytes = Buffer.alloc(size + 1);
  let length = 0;
  while (length < bytes.length) {
    const count = readSync(fd, bytes, length, bytes.length - length, null);
    if (count === 0) break;
    length += count;
  }
  return bytes.subarray(0, length);
}

/** Capture exactly one stable regular file, without following its final link. */
function captureRegular(input: string, source: CaptureSource = "input", maxBytes?: number): Captured {
  const original = resolve(input);
  let fd: number | undefined;
  let directoryFd: number | undefined;
  let observed = false;
  let primary: ManifestError | undefined;
  try {
    requireSafeInputPath(input);
    let parent: string;
    try {
      parent = realpathSync(dirname(original));
    } catch (error) {
      // A parent directory that never existed is a usage error, not a race (round 41 A7).
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new ManifestError(`cannot capture '${input}': ${(error as Error).message}`, 2);
      throw error;
    }
    directoryFd = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const directory = fstatSync(directoryFd);
    observed = true;
    if (!directory.isDirectory() || identity(directory) !== identity(lstatSync(parent))) {
      throw new ManifestError(`parent directory changed while opening: ${input}`, 4, source);
    }
    const path = join(parent, basename(original));
    let initial: ReturnType<typeof lstatSync>;
    try {
      initial = lstatSync(path);
    } catch (error) {
      // The file was never there: exit 2. A change during capture stays 4.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new ManifestError(`cannot capture '${input}': ${(error as Error).message}`, 2);
      throw error;
    }
    if (!initial.isFile() || initial.isSymbolicLink()) throw new ManifestError(`not a regular non-symlink file: ${input}`);
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || !sameFile(initial, before)) throw new ManifestError(`input changed while opening: ${input}`, 4, source);
    if (maxBytes != null && before.size > maxBytes) throw new ManifestError(`input exceeds ${maxBytes} bytes: ${input}`);
    const bytes = maxBytes == null ? readFileSync(fd) : readObservedSize(fd, before.size);
    const after = fstatSync(fd);
    const final = lstatSync(path);
    if (!sameFile(before, after) || !sameFile(before, final) || bytes.length !== before.size ||
        realpathSync(dirname(original)) !== parent || identity(fstatSync(directoryFd)) !== identity(directory) ||
        identity(lstatSync(parent)) !== identity(directory)) {
      throw new ManifestError(`input changed while being read: ${input}`, 4, source);
    }
    // Canonicalize the final component too: case-insensitive file systems give
    // one directory entry two spellings, and a swap between captures would
    // otherwise pass both the path and inode checks.
    const canonical = realpathSync(path);
    return { path: canonical, parentIdentity: identity(directory), bytes, stat: before };
  } catch (error) {
    const changed = observed && ["ENOENT", "ELOOP", "ENOTDIR", "ESTALE"].includes((error as NodeJS.ErrnoException).code ?? "");
    primary = error instanceof ManifestError ? error : new ManifestError(`cannot capture '${input}': ${(error as Error).message}`, changed ? 4 : 2, source);
    throw primary;
  } finally {
    const closeErrors: string[] = [];
    for (const handle of [fd, directoryFd]) {
      if (handle == null) continue;
      try { closeSync(handle); } catch (error) { closeErrors.push((error as Error).message); }
    }
    if (closeErrors.length) {
      const detail = `could not close input handle(s): ${closeErrors.join("; ")}`;
      if (primary) primary.message += `; ${detail}`;
      else throw new ManifestError(detail);
    }
  }
}

function decode(bytes: Buffer, path: string): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new ManifestError(`invalid UTF-8 in '${path}'`); }
}

/** JSON.parse accepts duplicate keys; reject them without losing escape semantics. */
function rejectDuplicateKeys(source: string): void {
  const stack: (Set<string> | null)[] = [];
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (char === "{") { stack.push(new Set()); continue; }
    if (char === "[") { stack.push(null); continue; }
    if (char === "}" || char === "]") { stack.pop(); continue; }
    if (char !== '"') continue;
    const start = index++;
    while (index < source.length) {
      if (source[index] === "\\") { index += 2; continue; }
      if (source[index] === '"') break;
      index++;
    }
    let next = index + 1;
    while (/\s/u.test(source[next] ?? "")) next++;
    const object = stack.at(-1);
    if (source[next] !== ":" || !object) continue;
    const key = JSON.parse(source.slice(start, index + 1)) as string;
    if (object.has(key)) throw new ManifestError(`duplicate JSON key: ${key}`);
    object.add(key);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

type ManifestItem = {
  id: string; path: string; inputPath: string; parentIdentity: string; bytes: Buffer;
  dropCriteria?: true;
  allowRemove?: string[];
};

/**
 * Why one manifest item is malformed, or undefined. The bare "invalid
 * manifest item 1" left a numeric `"id": 2` unexplained (round 37).
 */
function manifestItemProblem(item: unknown): string | undefined {
  if (!isRecord(item)) return "each item must be an object";
  const allowedKeys = new Set(["id", "file", "dropCriteria", "allowRemove"]);
  const unknown = Object.keys(item).find((key) => !allowedKeys.has(key));
  if (unknown !== undefined) return `unknown key '${unknown}'`;
  if (typeof item.id !== "string") {
    return typeof item.id === "number" ? `"id" must be a string (write "id": "${item.id}")` : `"id" must be a string`;
  }
  if (typeof item.file !== "string" || item.file.trim() === "") return `"file" must be a non-empty string`;
  if ("dropCriteria" in item && item.dropCriteria !== true) return `"dropCriteria" may only be true`;
  if ("allowRemove" in item && (!Array.isArray(item.allowRemove) || item.allowRemove.length === 0 ||
      item.allowRemove.some((label: unknown) => typeof label !== "string" || label.trim() === ""))) {
    return `"allowRemove" must be a non-empty array of label names`;
  }
  return undefined;
}

/** A manifest file captured safely beside its ledger, parsed but not yet validated. */
type CapturedJson = { ledger: Captured; manifest: Captured; parsed: unknown };

/** Re-read a captured manifest without parsing JSON or re-reading the locked ledger. */
export function capturePlanManifestBytes(path: string, maxBytes?: number): Captured {
  return captureRegular(path, "input", maxBytes);
}

/** Capture the entries of a directory without accepting a final symlink. */
export function capturePlanInputDirectory(input: string): { path: string; stat: Stats; identity: string; entries: string[] } {
  requireSafeInputPath(input);
  const original = resolve(input);
  const initial = lstatSync(original);
  if (!initial.isDirectory()) throw new ManifestError(`not a non-symlink directory: ${input}`);
  const path = realpathSync(original);
  const fd = openSync(original, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd);
    if (!sameFile(initial, before)) throw new ManifestError(`directory changed while opening: ${input}`, 4);
    const entries = readdirSync(path);
    if (!sameFile(before, fstatSync(fd)) || !sameFile(before, lstatSync(original)) ||
        !sameFile(before, lstatSync(path)) || realpathSync(original) !== path) {
      throw new ManifestError(`directory changed while being read: ${input}`, 4);
    }
    return { path, stat: before, identity: identity(before), entries };
  } finally {
    closeSync(fd);
  }
}

/**
 * The safe read every manifest shares: both files captured as stable regular
 * non-symlink files, not aliasing each other, the manifest strict UTF-8 JSON
 * without duplicate keys. Item validation is the caller's.
 */
export function captureJsonManifest(path: string, ledgerPath: string): CapturedJson {
  const ledger = captureRegular(ledgerPath, "ledger");
  const manifest = captureRegular(path);
  if (ledger.path === manifest.path || identity(ledger.stat) === identity(manifest.stat)) throw new ManifestError("manifest aliases the ledger");
  return { ledger, manifest, parsed: parseManifestJson(manifest.bytes, path) };
}

export function parseManifestJson(bytes: Buffer, path: string): unknown {
  const source = decode(bytes, path);
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { throw new ManifestError(`invalid JSON in '${path}'`); }
  rejectDuplicateKeys(source);
  return parsed;
}

/** One `close --criteria-manifest` item (round 37 §6.3): `summary` null is auto. */
export type CriteriaManifestItem = { id: string; summary: string | null };

/**
 * Validate a criteria manifest: `[{id, summary}]`, or the body manifest's
 * envelope `{version: 1, items: [...]}`. Exactly the keys `id` (a canonical
 * id string) and `summary` (a string or null); ids unique; non-empty.
 */
export function criteriaManifestItems(parsed: unknown): CriteriaManifestItem[] {
  let items: unknown = parsed;
  if (isRecord(parsed)) {
    if (Object.keys(parsed).sort().join(",") !== "items,version" || parsed.version !== 1) {
      throw new ManifestError("a criteria manifest is an array of {\"id\", \"summary\"} items, or {\"version\": 1, \"items\": [...]}");
    }
    items = parsed.items;
  }
  if (!Array.isArray(items) || items.length === 0) throw new ManifestError("a criteria manifest needs a non-empty array of items");
  const ids = new Set<string>();
  return items.map((item: unknown, index) => {
    const where = `invalid manifest item ${index + 1}`;
    const keys = "(keys: id, summary — a string, or null for auto)";
    if (!isRecord(item)) throw new ManifestError(`${where}: each item must be an object ${keys}`);
    const unknown = Object.keys(item).find((key) => key !== "id" && key !== "summary");
    if (unknown !== undefined) throw new ManifestError(`${where}: unknown key '${unknown}' ${keys}`);
    if (typeof item.id !== "string") {
      throw new ManifestError(`${where}: ${typeof item.id === "number" ? `"id" must be a string (write "id": "${item.id}")` : `"id" must be a string`}`);
    }
    if (!("summary" in item) || (item.summary !== null && typeof item.summary !== "string")) {
      throw new ManifestError(`${where}: "summary" must be a string, or null for auto`);
    }
    const id = parseId(item.id);
    if (!id || idText(id) !== item.id || ids.has(item.id)) throw new ManifestError(`invalid or duplicate ID in item ${index + 1}: ${item.id}`);
    ids.add(item.id);
    return { id: item.id, summary: item.summary as string | null };
  });
}

export function captureManifest(path: string, ledgerPath: string): {
  ledger: Captured; manifestPath: string; manifestParentIdentity: string; manifestBytes: Buffer;
  items: ManifestItem[];
} {
  const { ledger, manifest, parsed } = captureJsonManifest(path, ledgerPath);
  if (!isRecord(parsed) || Object.keys(parsed).sort().join(",") !== "items,version" || parsed.version !== 1 ||
      !Array.isArray(parsed.items) || parsed.items.length === 0) {
    throw new ManifestError("manifest expects version 1 and a non-empty items array");
  }
  const ids = new Set<string>();
  const files = new Set([identity(ledger.stat), identity(manifest.stat)]);
  const paths = new Set([ledger.path, manifest.path]);
  const items: ManifestItem[] = [];
  for (const [index, item] of parsed.items.entries()) {
    // `dropCriteria` and `allowRemove` are per-item opt-ins (dogfood #215/#217):
    // one item's deliberate deletion must not ride on a batch-wide switch.
    const reason = manifestItemProblem(item);
    if (reason !== undefined || !isRecord(item) || typeof item.id !== "string" || typeof item.file !== "string") {
      throw new ManifestError(`invalid manifest item ${index + 1}: ${reason ?? "malformed"} (keys: id, file, optional dropCriteria: true, optional allowRemove: [labels, or "(archived)" for evidence pointer blocks])`);
    }
    if (Buffer.from(item.file, "utf8").toString("utf8") !== item.file || item.file.includes("\0")) {
      throw new ManifestError(`input item ${index + 1} path is not losslessly representable as UTF-8`);
    }
    const id = parseId(item.id);
    if (!id || idText(id) !== item.id || ids.has(item.id)) throw new ManifestError(`invalid or duplicate ID in item ${index + 1}: ${item.id}`);
    ids.add(item.id);
    const inputPath = isAbsolute(item.file) ? item.file : resolve(dirname(manifest.path), item.file);
    const captured = captureRegular(inputPath);
    if (paths.has(captured.path) || files.has(identity(captured.stat))) throw new ManifestError(`input item ${index + 1} aliases another input or ledger`);
    paths.add(captured.path);
    files.add(identity(captured.stat));
    const body = decode(captured.bytes, captured.path);
    // Same prefix as every other per-item error (dogfood #209).
    if (/\r(?!\n)/u.test(body)) throw new ManifestError(`#${item.id}: item file '${basename(captured.path)}' contains a bare CR`);
    items.push({
      id: item.id, path: captured.path, inputPath, parentIdentity: captured.parentIdentity, bytes: captured.bytes,
      ...(item.dropCriteria === true ? { dropCriteria: true as const } : {}),
      ...(Array.isArray(item.allowRemove) ? { allowRemove: (item.allowRemove as string[]).map((label) => label.trim().replace(/^\*\*(.*)\*\*$/u, "$1")) } : {}),
    });
  }
  return { ledger, manifestPath: manifest.path, manifestParentIdentity: manifest.parentIdentity, manifestBytes: manifest.bytes, items };
}

function canonical(value: unknown, ancestors = new Set<object>()): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (ancestors.has(value) || Object.getPrototypeOf(value) !== Array.prototype || Object.keys(value).length !== value.length) {
      throw new ManifestError("plan contains a cyclic, sparse, or non-plain array");
    }
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) throw new ManifestError("plan contains a sparse array");
    }
    ancestors.add(value);
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++) parts.push(canonical(value[index], ancestors));
    ancestors.delete(value);
    return `[${parts.join(",")}]`;
  }
  if (isRecord(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    if (ancestors.has(value)) throw new ManifestError("plan contains a cycle");
    ancestors.add(value);
    const result = `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key], ancestors)}`).join(",")}}`;
    ancestors.delete(value);
    return result;
  }
  throw new ManifestError("plan contains a value that cannot be serialized canonically");
}

export function manifestPlanToken(value: unknown): string {
  return `v1:${planDigest(value)}`;
}

function planDigest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

/**
 * A v2 plan token (round 39 §5.1, #229): the preview's date, then the
 * digest of the date and the plan together. Applying it writes that date into the frames
 * the plan verb itself writes, so a preview made before midnight still
 * applies after it. It does not expire: the snapshot binding already refuses
 * stale content (§12 item 7).
 */
export function planToken(value: unknown, date: string): string {
  // The date is hashed too: it decides the bytes the apply writes, so a
  // token whose date was edited must not match (exit 4), not even for a
  // plan whose value does not otherwise mention the date.
  return `v2:${date}:${planDigest({ date, plan: value })}`;
}

type ParsedPlanToken = { version: 1; hash: string } | { version: 2; date: string; hash: string };

export function isCalendarDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // The four-digit grammar admits 0000–9999; Date.UTC remaps years 0–99.
  const at = new Date(0);
  at.setUTCFullYear(year, month - 1, day);
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}

/** A v1 or v2 token, or undefined when it is malformed or its date is not a real calendar day. */
export function parsePlanToken(token: string): ParsedPlanToken | undefined {
  const v1 = /^v1:([0-9a-f]{64})$/.exec(token);
  if (v1) return { version: 1, hash: v1[1]! };
  const v2 = /^v2:(\d{4}-\d{2}-\d{2}):([0-9a-f]{64})$/.exec(token);
  if (!v2 || !isCalendarDate(v2[1]!)) return undefined;
  return { version: 2, date: v2[1]!, hash: v2[2]! };
}

/**
 * The token a plan verb prints or compares: v2 dated `date`, unless the
 * caller applies a v1 token, which is compared as v1 (same-day only, as
 * before round 39).
 */
export function planTokenFor(value: unknown, date: string, given?: ParsedPlanToken): string {
  return given?.version === 1 ? manifestPlanToken(value) : planToken(value, date);
}

/**
 * `compact --if-plan` (round 37 spec §10): the ledger snapshot, the
 * normalised options and the manifest digest (when a manifest is given),
 * hashed the way `manifestPlanToken` hashes a plan.
 */
export function compactPlanToken(snapshot: string, options: object, manifestDigest: string | undefined, ledger: { real: string; parent: string }, date: string, given?: ParsedPlanToken): string {
  return planTokenFor({ version: 1, mode: "compact", snapshot, options, manifest: manifestDigest ?? null, ledger }, date, given);
}

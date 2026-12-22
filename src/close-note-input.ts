import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { inputText, invalidInputText } from "./input-text.js";
import { capturePlanInputDirectory, capturePlanManifestBytes, ManifestError, parseManifestJson, verifyCapturedInput, type Captured } from "./body-manifest.js";
import { readInputBytes, type ReadSetEntry, type RunContext } from "./cli-preview.js";
import { err, type CliResult } from "./cli-result.js";
import type { Values } from "./cli-shared.js";
import { retryPreview } from "./cli-token.js";
import { idText, parseId } from "./issue-id.js";

const CLOSE_NOTE_MAX_BYTES = 16 * 1024;

type Source = { flag: "notes-dir" | "notes-manifest"; path: string };
type Item = { id: string; file: string };

function manifestItems(value: unknown): Item[] {
  if (!record(value) || Object.keys(value).sort().join(",") !== "items,version" || value.version !== 1 || !Array.isArray(value.items)) {
    throw new ManifestError('expected {"version":1,"items":[{"id":"ID","file":"PATH"}]}');
  }
  return value.items.map((item: unknown, index: number) => {
    if (!record(item) || Object.keys(item).sort().join(",") !== "file,id" || typeof item.id !== "string" ||
        typeof item.file !== "string" || item.file.trim() === "" || item.file === "-") {
      throw new ManifestError(`item ${index + 1} needs an ID string and a note file path`);
    }
    return { id: item.id, file: item.file };
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function fileWitness(name: string, input: Captured): ReadSetEntry {
  const hash = createHash("sha256").update(input.bytes).digest("hex");
  return { name, path: input.path, state: JSON.stringify([input.path, input.parentIdentity, hash]) };
}

function captureBatchNotes(source: Source, ids: readonly string[]): { notes: Map<string, Buffer>; readSet: ReadSetEntry[] } {
  if (source.path === "-" || source.path === "") throw new ManifestError("expected a path on disk");
  let items: Item[];
  let base: string;
  let witness: ReadSetEntry;
  let sourceCapture: Parameters<typeof verifyCapturedInput>[1];
  if (source.flag === "notes-manifest") {
    const manifest = capturePlanManifestBytes(source.path);
    sourceCapture = manifest;
    items = manifestItems(parseManifestJson(manifest.bytes, manifest.path));
    base = dirname(manifest.path);
    witness = fileWitness(source.flag, manifest);
  } else {
    const dir = capturePlanInputDirectory(source.path);
    sourceCapture = dir;
    const names = dir.entries.filter((name) => name.endsWith(".md")).sort();
    items = names.map((name) => ({ id: name.slice(0, -3), file: name }));
    base = dir.path;
    witness = { name: source.flag, path: dir.path, state: JSON.stringify([dir.path, dir.identity, names]) };
  }
  const wanted = new Set(ids);
  const seen = new Set<string>();
  for (const { id } of items) {
    const parsed = parseId(id);
    if (!parsed || id !== idText(parsed)) throw new ManifestError(`invalid note ID '${id}'; use a canonical issue ID`);
    if (!wanted.has(id)) throw new ManifestError(`note ID #${id} is not in the close batch`);
    if (seen.has(id)) throw new ManifestError(`duplicate note ID #${id}`);
    seen.add(id);
  }
  const notes = new Map<string, Buffer>();
  const readSet = [witness];
  const captures = new Map<string, Captured>();
  for (const { id, file } of items) {
    const path = resolve(base, file);
    const note = captures.get(path) ?? capturePlanManifestBytes(path, CLOSE_NOTE_MAX_BYTES + 3);
    captures.set(path, note);
    notes.set(id, note.bytes);
    readSet.push(fileWitness(`note for #${id}`, note));
  }
  for (const [path, note] of captures) verifyCapturedInput(path, note);
  verifyCapturedInput(source.path, sourceCapture);
  return { notes, readSet };
}

type CloseNote = { lines: string[]; digest: string };

export function closeNoteInput(context: RunContext, v: Values): CloseNote | CliResult | undefined {
  if (v.note != null && v["note-file"] != null) return err("issuemd close: choose --note or --note-file\n", 2);
  if (v.note != null) {
    if (/[\r\n\u2028\u2029]/.test(v.note)) return err("issuemd close: --note must be one line\n", 2);
    return normalizeCloseNote(v.note);
  }
  if (v["note-file"] == null) return undefined;
  const raw = readInputBytes(context, "note-file", v["note-file"], "close");
  return Buffer.isBuffer(raw) ? closeNoteFile(raw) : raw;
}

function closeNoteFile(raw: Buffer, source = "--note-file"): CloseNote | CliResult {
  if (raw.length > CLOSE_NOTE_MAX_BYTES + 3) return err("issuemd close: note exceeds 16 KiB\n", 2);
  let text = inputText(raw);
  if (text === undefined) return err(`issuemd close: ${invalidInputText(source)}\n`, 2);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (/\r(?!\n)/.test(text)) return err("issuemd close: note contains a bare CR\n", 2);
  return normalizeCloseNote(text.replaceAll("\r\n", "\n"));
}

function normalizeCloseNote(text: string): CloseNote | CliResult {
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return err("issuemd close: note contains a control character\n", 2);
  text = text.trim();
  const lines = text.split("\n");
  if (!text || lines.length > 300 || Buffer.byteLength(text) > CLOSE_NOTE_MAX_BYTES) return err("issuemd close: note must be nonempty and at most 300 lines / 16 KiB\n", 2);
  return { lines, digest: createHash("sha256").update(text).digest("hex") };
}

export type BatchNoteInput = { noteFor: (id: string) => CloseNote | undefined; readSet?: () => readonly ReadSetEntry[] };

export function closeBatchNoteInput(context: RunContext, v: Values, ids: string[]): BatchNoteInput | CliResult {
  const flag = v["notes-manifest"] != null ? "notes-manifest" : "notes-dir";
  const path = v[flag]?.[0];
  if (path == null) {
    const note = closeNoteInput(context, v);
    return note && "code" in note ? note : { noteFor: () => note };
  }
  const source = { flag, path } as const;
  const capture = () => captureBatchNotes(source, ids);
  const verb = `issuemd close --${flag}`;
  try {
    const captured = capture();
    const notes = new Map<string, CloseNote>();
    for (const [id, raw] of captured.notes) {
      const note = closeNoteFile(raw, "note file");
      if ("code" in note) throw new ManifestError(`#${id}: ${note.stderr.trim().replace(/^issuemd close: /, "")}`);
      notes.set(id, note);
    }
    // The first witness comes from the exact bytes used to plan. The executor
    // calls back again after planning and under the lock before publication.
    let first: readonly ReadSetEntry[] | undefined = captured.readSet;
    const readSet = (): readonly ReadSetEntry[] => {
      if (first) {
        const reads = first;
        first = undefined;
        return reads;
      }
      try { return capture().readSet; }
      catch { return [{ name: flag, path, state: "unavailable" }]; }
    };
    return { noteFor: (id) => notes.get(id), readSet };
  } catch (error) {
    const why = (error as Error).message;
    if (context.gate?.inputs != null || (error instanceof ManifestError && error.code === 4)) {
      return retryPreview(context, `${verb}: could not read the reviewed notes (${why}); re-run --dry-run\n`, "inputs-changed");
    }
    return err(`${verb}: ${why}\n`, 2);
  }
}

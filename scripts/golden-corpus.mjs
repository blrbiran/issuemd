/** Single storage boundary for the offline golden corpus. The replay model stays version 2. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const DEFAULT_CORPUS_DIR = "golden/corpus";
export const defaultCorpusPath = fileURLToPath(new URL(`../${DEFAULT_CORPUS_DIR}`, import.meta.url));
const format = 3;
const files = ["inputs.jsonl", "cases.jsonl", "expectations.jsonl", "meta.json"];
const resultKeys = new Set(["expected", "expectedWin32", "observed", "observedConflict", "faithful", "dateDependent", "nondeterministic", "tokenMode"]);
const hex64 = /^[a-f0-9]{64}$/;
const hex16 = /^[a-f0-9]{16}$/;
const byKey = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const record = value => value && typeof value === "object" && !Array.isArray(value);

function text(bytes, where) {
  const value = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (value.startsWith("﻿") || value.includes("\r") || (value !== "" && !value.endsWith("\n"))) throw new Error(`${where}: expected UTF-8 lines ending in LF`);
  return value;
}

function rows(value, file, keyPattern) {
  const result = new Map();
  if (value === "") return result;
  const lines = value.slice(0, -1).split("\n");
  for (const [index, line] of lines.entries()) {
    let entry;
    try { entry = JSON.parse(line); } catch { throw new Error(`${file}:${index + 1}: invalid JSON`); }
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || !keyPattern.test(entry[0])) throw new Error(`${file}:${index + 1}: invalid row key`);
    if (result.has(entry[0])) throw new Error(`${file}:${index + 1}: duplicate key ${entry[0]}`);
    result.set(...entry);
  }
  return result;
}

function validBlob(key, base64) {
  if (typeof base64 !== "string") return false;
  const bytes = Buffer.from(base64, "base64");
  return bytes.toString("base64") === base64 && digest(bytes) === key;
}

function validate(corpus) {
  const { cases, blobs } = corpus;
  if (!Array.isArray(cases) || !record(blobs) || ![1, 2].includes(corpus.version)) throw new Error("invalid corpus model");
  if (corpus.excludedSourceFiles !== undefined && (!Array.isArray(corpus.excludedSourceFiles) || corpus.excludedSourceFiles.some(file => typeof file !== "string"))) throw new Error("invalid excluded source files");
  for (const [key, base64] of Object.entries(blobs)) {
    if (!hex64.test(key) || !validBlob(key, base64)) throw new Error(`fixture ${key}: invalid input digest or encoding`);
  }
  const ids = new Set(), used = new Set();
  for (const row of cases) {
    const { id, files: fixture, tokenFrom, argv, sources, expected, expectedWin32 } = row;
    if (typeof id !== "string" || !hex16.test(id) || !record(fixture) || !Array.isArray(argv) || argv.some(value => typeof value !== "string") || !Array.isArray(sources)) throw new Error(`invalid golden case ${id}`);
    if (ids.has(id)) throw new Error(`duplicate golden case ${id}`);
    ids.add(id);
    if ((expected !== undefined && !record(expected)) || (expectedWin32 !== undefined && !record(expectedWin32))) throw new Error(`invalid expected result for ${id}`);
    for (const value of Object.values(fixture)) {
      if (typeof value !== "string" || !Object.hasOwn(blobs, value)) throw new Error(`case ${id}: missing input ${value}`);
      used.add(value);
    }
    for (const [path, key] of Object.entries(tokenFrom?.producer?.files ?? {})) {
      if (fixture[path] !== key) throw new Error(`case ${id}: producer input ${path} differs from the captured fixture`);
    }
  }
  if (used.size !== Object.keys(blobs).length) throw new Error("unreferenced golden fixture input");
}

function textCorpus(dir) {
  // Meta is installed last; an interrupted exclusive candidate never loads.
  const meta = JSON.parse(text(readFileSync(join(dir, "meta.json")), "meta.json"));
  if (meta.format !== format || !record(meta.corpus) || !record(meta.streams) || Object.hasOwn(meta.corpus, "blobs") || Object.hasOwn(meta.corpus, "cases")) throw new Error("unknown or invalid golden storage format");
  const read = (file, key) => {
    const bytes = readFileSync(join(dir, file));
    if (meta.streams[file] !== digest(bytes)) throw new Error(`${file}: stream digest does not match meta.json`);
    return rows(text(bytes, file), file, key);
  };
  const blobs = Object.fromEntries(read("inputs.jsonl", hex64));
  const results = read("expectations.jsonl", hex16);
  const cases = [];
  for (const [id, input] of read("cases.jsonl", hex16)) {
    const outcome = results.get(id);
    if (!record(input) || Object.keys(input).some(key => key === "id" || resultKeys.has(key)) || !record(outcome)) throw new Error(`case ${id}: missing or invalid input/expectation row`);
    const { win32Same, ...fields } = outcome;
    if (Object.keys(fields).some(key => !resultKeys.has(key)) ||
        (win32Same !== undefined && (win32Same !== true || !record(fields.expected) || Object.hasOwn(fields, "expectedWin32")))) throw new Error(`case ${id}: invalid policy expectation`);
    if (win32Same) fields.expectedWin32 = fields.expected;
    cases.push({ id, ...input, ...fields });
    results.delete(id);
  }
  if (results.size) throw new Error("orphan golden expectation row");
  const corpus = { ...meta.corpus, blobs, cases };
  validate(corpus);
  return corpus;
}

/** Historical single-file artifacts can be inspected explicitly, but there is no writer for them. */
export function loadCorpus(path = defaultCorpusPath) {
  if (statSync(path).isDirectory()) return textCorpus(path);
  if (!path.endsWith(".json.gz")) throw new Error("expected a golden text directory or explicit legacy .json.gz input");
  return JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
}

/** Bind the exact streams, with file names and lengths, in publication order. */
export function corpusSha256(path) {
  if (!statSync(path).isDirectory()) return digest(readFileSync(path));
  const hash = createHash("sha256");
  for (const file of files) {
    const bytes = readFileSync(join(path, file));
    hash.update(`${file}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest("hex");
}

/** Candidate directories are exclusive. The caller reviews before copying any tracked data. */
export function saveCorpus(dir, corpus) {
  validate(corpus);
  const { blobs, cases, ...meta } = corpus;
  const pairs = [];
  const results = [];
  for (const { id, ...rest } of [...cases].sort((a, b) => byKey([a.id], [b.id]))) {
    const input = {}, outcome = {};
    for (const [key, value] of Object.entries(rest)) (resultKeys.has(key) ? outcome : input)[key] = value;
    if (outcome.expected && outcome.expectedWin32 && JSON.stringify(outcome.expected) === JSON.stringify(outcome.expectedWin32)) {
      delete outcome.expectedWin32;
      outcome.win32Same = true;
    }
    pairs.push([id, input]);
    results.push([id, outcome]);
  }
  mkdirSync(dir);
  const written = (file, value) => writeFileSync(join(dir, file), value, { flag: "wx" });
  const lines = records => records.map(row => JSON.stringify(row) + "\n").join("");
  const streams = {};
  for (const [file, records] of [[files[0], Object.entries(blobs).sort(byKey)], [files[1], pairs], [files[2], results]]) {
    const value = lines(records);
    written(file, value);
    streams[file] = digest(value);
  }
  written(files[3], JSON.stringify({ format, streams, corpus: meta }, null, 2) + "\n");
}

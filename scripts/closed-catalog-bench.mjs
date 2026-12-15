#!/usr/bin/env node
/** Synthetic #385 comparison. None of the experimental pages is a writable ledger format. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [build, ...args] = process.argv.slice(2);
const roundsAt = args.indexOf("--rounds");
const rounds = roundsAt === -1 ? 3 : Number(args[roundsAt + 1]);
assert(build && Number.isInteger(rounds) && rounds >= 1 && rounds <= 10,
  "usage: closed-catalog-bench.mjs BUILD [--rounds N] [--structure-only]");
const moduleURL = (name) => pathToFileURL(resolve(build, "src", `${name}.js`)).href;
const { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame } = await import(moduleURL("archive-file"));
const { serializeCloseNote } = await import(moduleURL("close-notes"));
const { editClosedCatalog, emptyClosedCatalog, verifyClosedCatalog } = await import(moduleURL("closed-issue-catalog"));
const date = "2026-12-15";
const fanout = 16;
const ledgerName = "ledger.md";
const ledgerText = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url));
const header = `${ARCHIVE_HEADER(ledgerName).join("\n")}\n\n`;
const arms = ["flat", "patricia", "packed16"];
const sha = (line) => payloadSha([line]);
const carrier = (key, payload) => ({ kind: "body", key, date, payload: [payload] });
const envelope = (frame) => `${serializeArchiveFrame(frame).join("\n")}\n\n`;
const bytes = (frames) => frames.reduce((n, frame) => n + Buffer.byteLength(frame), 0);
const append = (array, value) => [...array.slice(0, -1), value];

function page(level, first, slots) {
  const line = JSON.stringify([level, first, slots.map((slot) => level ? slot.digest : slot)]);
  return { level, first, slots, line, digest: sha(line) };
}

// Right-edge insertion for this monotonic-note experiment. A full untouched
// left page is reused; no existing logical member or published frame is edited.
function packedAppend(node, ordinal, digest) {
  if (!node) return page(0, ordinal, [digest]);
  function insert(current) {
    const { level, first, slots } = current;
    if (level === 0) return slots.length < fanout
      ? [page(0, first, [...slots, digest])]
      : [current, page(0, ordinal, [digest])];
    const [left, next] = insert(slots.at(-1));
    const updated = left === slots.at(-1) ? current : page(level, first, append(slots, left));
    if (!next) return [updated];
    return updated.slots.length < fanout
      ? [page(level, first, [...updated.slots, next])]
      : [updated, page(level, ordinal, [next])];
  }
  const [left, next] = insert(node);
  return next ? page(left.level + 1, left.first, [left, next]) : left;
}

function readPacked(root, lookup, width) {
  const visited = new Set();
  const digests = [];
  function visit(digest, level) {
    assert(!visited.has(digest), "duplicate or cyclic control");
    visited.add(digest);
    const saved = lookup(digest);
    assert(saved?.count === 1 && sha(saved.payload) === digest, "control identity");
    const [height, first, values] = JSON.parse(saved.payload);
    assert((level === undefined || level === height) && height >= 0 && first === digests.length + 1, "page range");
    assert(Array.isArray(values) && values.length >= 1 && values.length <= width, "page width");
    for (const member of values) {
      assert.match(member, /^[0-9a-f]{64}$/);
      if (height) visit(member, height - 1);
      else digests.push(member);
    }
  }
  visit(root);
  return { digests, visited };
}

function note(owner, ordinal) {
  const key = `${owner}.${ordinal}`;
  const payload = serializeCloseNote(owner, date, ordinal, [`Archived review ${key}.`]);
  return { kind: "close-note", key, date, payload, sha256: payloadSha(payload) };
}

function history(arm, owner) {
  let packed;
  let root;
  let newControls;
  const records = new Map();
  const emitted = [];
  const notes = [];
  const activeLookup = (digest) => records.get(digest);
  function put(record) {
    if (records.has(record.sha256)) return;
    const frame = carrier(owner, record.payload);
    const raw = envelope(frame);
    records.set(record.sha256, { ...record, count: 1, bytes: Buffer.byteLength(raw) });
    newControls.push(frame);
    emitted.push(raw);
  }
  function add() {
    const nextNote = note(owner, notes.length + 1);
    const identity = { kind: nextNote.kind, key: nextNote.key, sha256: nextNote.sha256 };
    const ordinal = notes.push(identity);
    emitted.push(envelope(nextNote));
    newControls = [];
    if (arm === "patricia") {
      const previous = root ? verifyClosedCatalog(owner, root, activeLookup) : emptyClosedCatalog(owner);
      assert(!("problem" in previous), previous.problem);
      const next = editClosedCatalog(previous, [{ add: identity }]);
      assert(next.root, next.problem);
      root = next.root;
      for (const record of next.written) put(record);
    } else {
      packed = arm === "flat" ? page(0, 1, notes.map(({ sha256 }) => sha256)) : packedAppend(packed, ordinal, identity.sha256);
      root = packed.digest;
      const save = ({ digest, line, level, slots }) => {
        if (records.has(digest)) return;
        if (level) slots.forEach(save);
        put({ sha256: digest, payload: line });
      };
      save(packed);
    }
    return [nextNote, ...newControls];
  }
  function snapshot() {
    const visited = new Set();
    function inspect(lookup) {
      if (arm === "patricia") {
        const result = verifyClosedCatalog(owner, root, (digest) => {
          if (lookup === activeLookup) visited.add(digest);
          return lookup(digest);
        });
        assert(!("problem" in result), result.problem);
        return result.members();
      }
      const result = readPacked(root, lookup, arm === "flat" ? Infinity : fanout);
      if (lookup === activeLookup) for (const digest of result.visited) visited.add(digest);
      return result.digests.map((sha256, index) => ({ kind: "close-note", key: `${owner}.${index + 1}`, sha256 }));
    }
    assert.deepEqual(inspect(activeLookup), notes);
    assert.throws(() => inspect((digest) => digest === root ? undefined : activeLookup(digest)));
    assert.throws(() => inspect((digest) => digest === root ? { ...activeLookup(digest), count: 2 } : activeLookup(digest)));
    const all = [...records.values()];
    const active = all.filter((record) => visited.has(record.sha256));
    const liveControlBytes = active.reduce((n, record) => n + record.bytes, 0);
    const historicalControlBytes = all.reduce((n, record) => n + record.bytes, 0);
    const archiveBytes = Buffer.byteLength(header) + bytes(emitted);
    if (arm === "patricia") {
      const batch = editClosedCatalog(emptyClosedCatalog(owner), notes.map((add) => ({ add })));
      assert.equal(batch.root, root, "batch and incremental roots differ");
      assert.equal(batch.written.length, active.length);
    }
    return { arm, owner, notes: notes.length, liveControlFrames: active.length, liveControlBytes,
      historicalControlFrames: all.length - active.length, historicalControlBytes: historicalControlBytes - liveControlBytes,
      lastAppendControlFrames: newControls.length, lastAppendControlBytes: bytes(newControls.map(envelope)),
      incrementalArchiveBytes: archiveBytes, freshArchiveBytes: archiveBytes - historicalControlBytes + liveControlBytes,
      maxControlLineBytes: all.reduce((n, { payload }) => Math.max(n, Buffer.byteLength(payload)), 0) };
  }
  return { add, snapshot, emitted };
}

const structure = [];
const prefixes = new Map();
for (const arm of arms) {
  const state = history(arm, "1");
  for (let n = 1; n <= 1024; n++) {
    state.add();
    if ([1, 64, 512, 1024].includes(n)) structure.push(state.snapshot());
    if (n === 1 || n === 512) prefixes.set(`${arm}:${n}`, [...state.emitted]);
  }
}
const many = new Map();
for (const arm of arms) {
  const parts = [];
  for (let owner = 1; owner <= 64; owner++) {
    const state = history(arm, String(owner));
    for (let i = 0; i < 8; i++) state.add();
    parts.push(state);
  }
  const snapshots = parts.map((state) => state.snapshot());
  const archive = parts.flatMap((part) => part.emitted);
  const combined = parseArchive(Buffer.from(header + archive.join("")));
  assert.deepEqual(combined.problems, []);
  assert.equal(combined.frames.length, archive.length, "combined archive lost or duplicated a frame");
  const actualNotes = new Map(combined.frames.filter(({ kind }) => kind === "close-note").map(({ key, sha256 }) => [key, sha256]));
  const expectedNotes = new Map();
  for (let owner = 1; owner <= 64; owner++) {
    for (let ordinal = 1; ordinal <= 8; ordinal++) {
      const expected = note(String(owner), ordinal);
      expectedNotes.set(expected.key, expected.sha256);
    }
  }
  assert.deepEqual(actualNotes, expectedNotes, "combined archive changed owner or original note identity");
  const sum = (key) => snapshots.reduce((n, row) => n + row[key], 0);
  const incrementalArchiveBytes = Buffer.byteLength(header) + bytes(archive);
  structure.push({ arm, workload: "64x8", notes: actualNotes.size,
    liveControlFrames: sum("liveControlFrames"), liveControlBytes: sum("liveControlBytes"),
    historicalControlFrames: sum("historicalControlFrames"), historicalControlBytes: sum("historicalControlBytes"),
    incrementalArchiveBytes, freshArchiveBytes: incrementalArchiveBytes - sum("historicalControlBytes") });
  many.set(arm, archive);
}

const worker = `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [url, file, input] = process.argv.slice(1);
const { prepareArchiveForPublish, publishFrames } = await import(url);
const frames = JSON.parse(readFileSync(input, 'utf8'));
const start = performance.now();
const old = prepareArchiveForPublish(file, { frames });
assert(old.current && !old.refusal, old.refusal);
const prepared = performance.now();
const result = publishFrames(old, frames, undefined, false);
assert(result.durable && result.appended, result.refusal ?? JSON.stringify(result));
const done = performance.now();
process.stdout.write(JSON.stringify({ prepareMs: prepared - start, publishMs: done - prepared, elapsedMs: done - start, rssKiB: process.resourceUsage().maxRSS }));
`;

function publicationInput(arm, mode, unrelated) {
  const count = mode === "64x8" ? 8 : mode === "1" ? 1 : 512;
  const state = history(arm, "1");
  for (let i = 0; i < count; i++) state.add();
  const records = mode === "64x8" ? many.get(arm) : prefixes.get(`${arm}:${count}`);
  const prefix = Buffer.from(header + records.join("") + unrelated);
  const added = state.add();
  return { prefix, added, suffix: Buffer.from(added.map(envelope).join("").slice(0, -1)) };
}

function probe({ prefix, added, suffix }) {
  const dir = mkdtempSync(join(tmpdir(), "issuemd-catalog-bench-"));
  try {
    const file = join(dir, ledgerName);
    const companion = join(dir, "ledger.archive.md");
    const input = join(dir, "suffix.json");
    writeFileSync(file, ledgerText, { flag: "wx" });
    writeFileSync(companion, prefix, { flag: "wx" });
    writeFileSync(input, JSON.stringify(added), { flag: "wx" });
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", worker, moduleURL("archive-file"), file, input],
      { encoding: "utf8", timeout: 20_000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.deepEqual(readFileSync(companion), Buffer.concat([prefix, Buffer.from(suffix)]), "published bytes differ");
    const stagedBytes = prefix.length + Buffer.byteLength(suffix);
    return { ...JSON.parse(result.stdout), oldArchiveBytes: prefix.length, stagedBytes,
      addedBytes: Buffer.byteLength(suffix), publishLogicalReadBytes: 3 * prefix.length + stagedBytes };
  } finally {
    rmSync(dir, { recursive: true }); // Only the fresh directory created above.
  }
}

const publication = [];
if (!args.includes("--structure-only")) {
  const bulk = envelope({ kind: "body", key: "50000", date, payload: Array.from({ length: 8192 }, () => "x".repeat(1024)) });
  for (const [mode, unrelated] of [["1", ""], ["512", ""], ["64x8", ""], ["512+8MiB", bulk]]) {
    const inputs = new Map(arms.map((arm) => [arm, publicationInput(arm, mode, unrelated)]));
    if (mode === "64x8") assert.deepEqual(inputs.get("flat"), inputs.get("packed16"), "identical small-page control");
    const samples = new Map(arms.map((arm) => [arm, []]));
    for (const arm of arms) probe(inputs.get(arm));
    for (let round = 0; round < rounds; round++) {
      for (let i = 0; i < arms.length; i++) {
        const arm = arms[(i + round) % arms.length];
        samples.get(arm).push(probe(inputs.get(arm)));
      }
    }
    for (const [arm, runs] of samples) publication.push({ mode, arm, runs });
  }
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, fanout, rounds, structure, publication }, null, 2));

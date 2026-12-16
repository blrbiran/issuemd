import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { tempDir } from "../kit.js";

const storageFile = "../../scripts/golden-corpus.mjs";
const storage = await import(storageFile).catch(() => undefined);

const root = tempDir("issuemd-golden-storage-");
const source = "tests/close/example.test.ts:20";
const blob = Buffer.from("台账\r\n");
const sha = createHash("sha256").update(blob).digest("hex");
const before = { code: 0, stdout: "old", stderr: "", meta: null, files: { "d0/a.md": sha } };
const next = { ...before, stdout: "new" };
const row = { id: "0123456789abcdef", argv: ["show", "$CASE/d0/a.md", "1"], dirs: 1, env: {},
  files: { "d0/a.md": sha }, identities: { "d0/b.md": "000000000000000b", "d0/a.md": "000000000000000a" },
  sources: [source], sites: [source], expected: before, expectedWin32: before, observed: before, faithful: true };
const fixture = () => ({ version: 2, curated: true, blobs: { [sha]: blob.toString("base64") }, cases: [row] });
const cli = (...args: string[]) => spawnSync(process.execPath, ["scripts/golden.mjs", ...args], { encoding: "utf8" });

test("golden text round-trips exact inputs, observations and both policies", () => {
  expect(storage?.saveCorpus).toBeFunction();
  const dir = join(root, "round-trip");
  storage.saveCorpus(dir, fixture());
  const loaded = storage.loadCorpus(dir);
  expect(loaded).toEqual(fixture());
  expect(Object.keys(loaded.cases[0].identities)).toEqual(["d0/b.md", "d0/a.md"]);
  expect(readFileSync(join(dir, "expectations.jsonl"), "utf8")).toContain('"win32Same":true');
  const edited = join(root, "new-expectation");
  storage.saveCorpus(edited, { ...loaded, cases: [{ ...loaded.cases[0], expected: next }] });
  expect(storage.loadCorpus(edited).cases[0]).toMatchObject({ expected: next, expectedWin32: before, observed: before });
  expect(storage.corpusSha256(dir)).not.toBe(storage.corpusSha256(edited));
  expect(() => storage.saveCorpus(dir, fixture())).toThrow(/exist/i);
});

test("missing, duplicate and damaged streams do not silently shrink verification", () => {
  const missing = join(root, "missing");
  mkdirSync(missing);
  expect(() => storage.loadCorpus(missing)).toThrow();
  const duplicate = join(root, "duplicate");
  storage.saveCorpus(duplicate, fixture());
  const expectations = join(duplicate, "expectations.jsonl");
  const bytes = readFileSync(expectations);
  const doubled = Buffer.concat([bytes, bytes]);
  writeFileSync(expectations, doubled);
  const metaFile = join(duplicate, "meta.json");
  const meta = JSON.parse(readFileSync(metaFile, "utf8"));
  meta.streams["expectations.jsonl"] = createHash("sha256").update(doubled).digest("hex");
  writeFileSync(metaFile, JSON.stringify(meta) + "\n");
  expect(() => storage.loadCorpus(duplicate)).toThrow(/duplicate/i);
  const damaged = join(root, "damaged");
  storage.saveCorpus(damaged, fixture());
  const falseBlob = JSON.stringify([sha, Buffer.from("different").toString("base64")]) + "\n";
  writeFileSync(join(damaged, "inputs.jsonl"), falseBlob);
  const damagedMeta = join(damaged, "meta.json");
  const manifest = JSON.parse(readFileSync(damagedMeta, "utf8"));
  manifest.streams["inputs.jsonl"] = createHash("sha256").update(falseBlob).digest("hex");
  writeFileSync(damagedMeta, JSON.stringify(manifest) + "\n");
  expect(() => storage.loadCorpus(damaged)).toThrow(/invalid input digest/i);
});

test("regression observations cannot remove a curated replay from the gate", async () => {
  const path = "../../scripts/golden-lib.mjs";
  const { verifiedCase } = await import(path);
  const changedObservation = { ...row, observed: next, faithful: false };
  expect(verifiedCase(changedObservation, false)).toBe(false);
  expect(verifiedCase(changedObservation, true)).toBe(true);
  expect(verifiedCase({ ...changedObservation, expected: undefined }, true)).toBe(false);
});

test("a jointly missing case and expectation row is detected even when all fixtures still have owners", () => {
  const dir = join(root, "missing-pair");
  storage.saveCorpus(dir, { ...fixture(), cases: [row, { ...row, id: "1123456789abcdef" }] });
  for (const name of ["cases.jsonl", "expectations.jsonl"]) {
    const file = join(dir, name);
    writeFileSync(file, readFileSync(file, "utf8").split("\n").slice(1).join("\n"));
  }
  expect(() => storage.loadCorpus(dir)).toThrow(/stream digest/i);
});

test("curation keeps retired identities and never aliases different gate inputs", async () => {
  const path = "../../scripts/golden-curate.mjs";
  const curate = (await import(path).catch(() => undefined))?.curateCorpus;
  expect(curate).toBeFunction();
  const duplicate = { ...row, id: "0123456789abcdee", env: { ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: "2026-12-08" },
    identities: { "d0/b.md": "000000000000000c", "d0/a.md": "000000000000000d" } };
  const gate1 = { ...row, id: "1123456789abcdef", argv: [...row.argv, "--if-plan", "old1"] };
  const gate2 = { ...gate1, id: "2123456789abcdef", argv: [...row.argv, "--if-plan", "old2"] };
  const retired = new Set([row.id]);
  const start = { ...fixture(), cases: [row, duplicate, gate1, gate2] };
  const { corpus, omissions } = curate(start, retired, []);
  expect(corpus.cases).toEqual([row, gate1, gate2]);
  expect(omissions).toContainEqual(expect.objectContaining({ id: duplicate.id, retained: row.id, reason: "same-replay" }));
  expect(corpus.excludedSourceFiles).toEqual(["tests/close/example.test.ts"]);
  expect(() => curate(start, retired, [{ ids: [row.id], file: "tests/close/example.test.ts", reason: "the test still runs" }])).toThrow(/retired/i);
});

test("explicit legacy input is read-only and record cannot overwrite any candidate", () => {
  const old = join(root, "old.json.gz");
  const backup = join(root, "backup.json.gz");
  writeFileSync(old, gzipSync(JSON.stringify(fixture())));
  copyFileSync(old, backup);
  expect(storage.loadCorpus(old)).toEqual(fixture());
  const dry = cli("record", ".dist-never", "--only", row.id, "--corpus", old);
  expect(dry.status).toBe(2);
  expect(dry.stderr).toContain("--out");
  const miss = cli("verify", ".dist-never", "--corpus", old, "--only", "removed-id");
  expect(miss.status).toBe(2);
  expect(miss.stderr).toContain("removed-id");
  const out = join(root, "no-selection");
  const unsafe = cli("record", ".dist-never", "--corpus", old, "--out", out);
  expect(unsafe.status).toBe(2);
  expect(unsafe.stderr).toContain("--only");
  expect(readFileSync(old)).toEqual(readFileSync(backup));
  expect(existsSync(out)).toBe(false);
});

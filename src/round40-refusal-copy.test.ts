import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 §8/§9 (#262, #260): actionable refusal copy; W281 in previews.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-copy-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fresh = async (body: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  writeFileSync(join(dir, "seed.md"), body + "\n");
  expect((await run(["body", path, "2", "--body-file", join(dir, "seed.md")])).code).toBe(0);
  return { dir, path };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const bf = (f: { dir: string }, text: string) => { const p = join(f.dir, "in.md"); writeFileSync(p, text + "\n"); return p; };
const withList = "**现象**：x\n**验收判据**：\n1. 甲\n2. 乙";

test("sentence-form bold first line gets the label-or-before guidance", async () => {
  const f = await fresh(withList);
  const before = sha(f.path);
  // Round 41 E2: a continuation first line (`补充…`) is not stamped, so its
  // list can still continue the criteria. (A stamped round such as
  // `**r78 补记（…）：…。**` is its own round and appends: see below.)
  const r = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**补充：字段本身没问题。**\n\n- 证据一")]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("reads as a sentence, not a label");
  expect(r.stderr).toContain("--before 验收判据");
  expect(sha(f.path)).toBe(before);
});

test("round 41 E2: a stamped sentence-form round with a list appends without W268", async () => {
  const f = await fresh(withList);
  const r = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**r78 补记（2026-12-02）：字段本身没问题。**\n\n- 证据一")]);
  expect(r.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toContain("**r78 补记（2026-12-02）：字段本身没问题。** <!-- issuemd:seq ");
  expect(JSON.parse((await run(["show", f.path, "2", "--json"])).stdout).criteriaItems).toEqual(["甲", "乙"]);
  const warnings = JSON.parse((await run(["check", f.path, "--json"])).stdout).warnings as { code: string }[];
  expect(warnings.map(({ code }) => code)).not.toContain("W268");
});

test("other append refusals end with both ways out", async () => {
  const f = await fresh(withList);
  const r = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**现场**\n\n3. 丙")]);
  expect(r.code).toBe(2);
  expect(r.stderr).not.toContain("reads as a sentence");
  expect(r.stderr).toContain("--before 验收判据");
  expect(r.stderr).toContain("**复核记录（YYYY-MM-DD）**");
});

test("append dry-run prints the W281 note like the real write", async () => {
  const f = await fresh(withList);
  const dry = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**现场**：说明\n\n3. 丙"), "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("(W281)");
  const json = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**现场**：说明\n\n3. 丙"), "--dry-run", "--json"]);
  expect(JSON.parse(json.stdout).warnings.map((w: { code: string }) => w.code)).toContain("W281");
  const real = await run(["body", f.path, "2", "--append", "--body-file", bf(f, "**现场**：说明\n\n3. 丙")]);
  expect(real.stderr).toContain("(W281)");
  // Fix wave: the real write prints the note exactly once (as the preview does).
  expect(real.stderr.split("(W281)").length - 1).toBe(1);
  expect(dry.stderr.split("(W281)").length - 1).toBe(1);
});

test("--before miss lists labels in body order with lines, duplicates, criteria", async () => {
  const f = await fresh("**关系**：甲\n**验收判据**：\n1. 甲\n**关系**：乙");
  const r = await run(["body", f.path, "2", "--append", "--before", "复核", "--body-file", bf(f, "**复核**：x")]);
  expect(r.code).toBe(2);
  expect(r.stderr).toMatch(/\*\*关系\*\* \(L\d+, L\d+\) — ×2, add --occurrence N/);
  expect(r.stderr).toMatch(/\*\*验收判据\*\* \(L\d+\) \(criteria\)/);
  expect(r.stderr.indexOf("**关系**")).toBeLessThan(r.stderr.indexOf("**验收判据** ("));
});

test("close --criteria-file multi-line: body criteria vs none", async () => {
  const f = await fresh(withList);
  const file = join(f.dir, "c.txt");
  writeFileSync(file, "甲\n乙\n丙\n");
  const before = sha(f.path);
  const a = await run(["close", f.path, "2", "--criteria-file", file]);
  expect(a.code).toBe(2);
  expect(a.stderr).toContain("--criteria-file has 3 lines");
  expect(a.stderr).toContain("--criteria-from-body");
  expect(a.stderr).toContain("issuemd criteria");
  expect(a.stderr).toContain("issuemd narrow");
  expect(sha(f.path)).toBe(before);
  const g = await fresh("**现象**：x\n**验收判据**：一条");
  writeFileSync(join(g.dir, "n.md"), "**现象**：x\n");
  expect((await run(["body", g.path, "2", "--body-file", join(g.dir, "n.md"), "--drop-criteria"])).code).toBe(0);
  const gb = sha(g.path);
  const b = await run(["close", g.path, "2", "--criteria-file", file]);
  expect(b.code).toBe(2);
  expect(b.stderr).toContain("--criteria-file has 3 lines");
  expect(b.stderr).not.toContain("--criteria-from-body");
  expect(b.stderr).toContain("--keep-body");
  expect(sha(g.path)).toBe(gb);
});

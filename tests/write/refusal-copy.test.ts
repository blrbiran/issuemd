import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";
import { shellWord } from "../../src/cli-text.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 40 §8/§9 (#262, #260): actionable refusal copy; W281 in previews.

const root = tempDir("issuemd-round40-copy-");
let seq = 0;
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
  // The hint names the body's own criteria label, quoted the way every suggested argument is.
  expect(r.stderr).toContain(`--before ${shellWord("验收判据")}`);
  expect(sha(f.path)).toBe(before);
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
  expect(a.stderr).toMatch(/issuemd criteria .* 2 --criteria-file PATH', on a closed issue too/u);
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

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { legacyCloseForm } from "../kit.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 40 C, Task 5 (spec §5, §11 B3/S6, dogfood #249): an archived-criteria
// pointer is never dropped silently; a re-move claims the frame it lost.

const root = tempDir("issuemd-round40-criteria-pointer-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const criteriaFrames = (path: string) => parseArchive(Buffer.from(read(path))).frames.filter((frame) => frame.kind === "criteria");
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);
const w279 = async (path: string) =>
  (await checkJson(path)).diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W279").map((warning: { message: string }) => warning.message);
const codes = async (path: string) => {
  const json = await checkJson(path);
  return [...json.diagnostics.errors, ...json.diagnostics.warnings].map((diagnostic: { code: string }) => diagnostic.code);
};

const FLAT = "1. 甲；2. 乙；3. 丙";
const ROW = "| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |";
const base = () => canonical.replace(ROW, `| 1 | 已修 | P3 | 登录页闪烁 | ${FLAT} |`);

const moveOut = (path: string, id = "1") => legacyCriteriaMoved(path, id);

async function moved() {
  const f = fresh(base());
  moveOut(f.path);
  expect(read(f.path)).toContain("kind=criteria");
  return f;
}

test.skipIf(!archiveWrites)("close --criteria on a moved cell exits 2, writes nothing, and names the ways out", async () => {
  const f = await moved();
  const before = read(f.path);
  const refused = await run(["close", f.path, "1", "--criteria", "1. 甲；2. 乙"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("--replace-archived-criteria");
  expect(refused.stderr).toContain(`issuemd show ${ledgerArgument(f.path)} 1 --archived`);
  expect(refused.stderr).toContain(`issuemd reopen ${ledgerArgument(f.path)} 1`);
  expect(refused.stderr).not.toContain("--criteria-from-archive");
  expect(read(f.path)).toBe(before);
  // --criteria-file (one line) takes the same branch.
  const file = join(f.dir, "c.txt");
  writeFileSync(file, "1. 甲；2. 乙\n");
  const viaFile = await run(["close", f.path, "1", "--criteria-file", file]);
  expect(viaFile.code).toBe(2);
  expect(viaFile.stderr).toContain("--replace-archived-criteria");
  expect(read(f.path)).toBe(before);
  // The no-op (the same summary text) still writes nothing and succeeds.
  const summary = /\| 1 \| 已修 \| P3 \| 登录页闪烁 \| ([^|]+) \|/.exec(before)![1]!.trim();
  expect((await run(["close", f.path, "1", "--criteria", summary])).code).toBe(0);
  expect(read(f.path)).toBe(before);
});

test.skipIf(!archiveWrites)("--replace-archived-criteria writes the cell, drops the pointer, and W279 reports the frame at once", async () => {
  const f = await moved();
  const [frame] = criteriaFrames(f.archive);
  const replaced = await run(["close", f.path, "1", "--criteria", "1. 甲；2. 乙", "--replace-archived-criteria"]);
  expect({ code: replaced.code, stderr: replaced.stderr }).toMatchObject({ code: 0 });
  expect(replaced.stderr).toContain("W279");
  const text = read(f.path);
  expect(text).toContain("| 1 | 已修 | P3 | 登录页闪烁 | 1. 甲；2. 乙 |");
  expect(text).not.toContain("kind=criteria");
  expect(criteriaFrames(f.archive)).toHaveLength(1);
  const reported = await w279(f.path);
  expect(reported).toHaveLength(1);
  expect(reported[0]).toContain(`criteria #1 ${frame!.sha256.slice(0, 16)}`);
});

test.skipIf(!archiveWrites)("--replace-archived-criteria needs --criteria or --criteria-file; on an unmoved cell it changes nothing extra", async () => {
  const f = await moved();
  const lone = await run(["close", f.path, "1", "--replace-archived-criteria"]);
  expect(lone.code).toBe(2);
  expect(lone.stderr).toContain("--replace-archived-criteria");
  const g = fresh(base());
  const plain = await run(["close", g.path, "1", "--criteria", "新的判据", "--replace-archived-criteria"]);
  expect(plain.code).toBe(0);
  const h = fresh(base());
  expect((await run(["close", h.path, "1", "--criteria", "新的判据"])).code).toBe(0);
  expect(read(g.path)).toBe(read(h.path));
});

test.skipIf(!archiveWrites)("replacing with the archived text itself is a restore: no W279", async () => {
  const f = await moved();
  expect((await run(["close", f.path, "1", "--criteria", FLAT, "--replace-archived-criteria"])).code).toBe(0);
  expect(await w279(f.path)).toEqual([]);
  // Item-wise equal but byte-different text counts as restored too.
  const g = await moved();
  expect((await run(["close", g.path, "1", "--criteria", "1. 甲；  2. 乙；3.  丙", "--replace-archived-criteria"])).code).toBe(0);
  expect(await w279(g.path)).toEqual([]);
});

test.skipIf(!archiveWrites)("a different payload appends a new frame; the older frame is history, not W279", async () => {
  const f = await moved();
  expect((await run(["close", f.path, "1", "--criteria", "1. 丁；2. 戊", "--replace-archived-criteria"])).code).toBe(0);
  expect(await w279(f.path)).toHaveLength(1);
  moveOut(f.path);
  const frames = criteriaFrames(f.archive);
  expect(frames).toHaveLength(2);
  expect(read(f.path)).toContain(`sha256=${frames[1]!.sha256.slice(0, 16)}`);
  expect(frames[1]!.sha256).toBe(payloadSha(frames[1]!.payload));
  const found = await codes(f.path);
  for (const code of ["W278", "W279"]) expect(found).not.toContain(code);
});

test.skipIf(!archiveWrites)("reopen history: moved, reopened, closed with other criteria, moved again — two frames, no W279", async () => {
  const f = await moved();
  expect((await run(["reopen", f.path, "1"])).code).toBe(0);
  expect((await run(["close", f.path, "1", "--status", "已修", "--criteria", "1. 丁；2. 戊", "--drop-body"])).code).toBe(0);
  moveOut(f.path);
  expect(criteriaFrames(f.archive)).toHaveLength(2);
  const found = await codes(f.path);
  for (const code of ["W278", "W279"]) expect(found).not.toContain(code);
});

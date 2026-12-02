import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 batch 1: #214 criterion 2 (a bare title naming an H2 and an 附录
// H3), #228 edge (body writes next to an unclosed fence), and round 37's
// parked "same-content second move" for sections.

const root = mkdtempSync(join(tmpdir(), "issuemd-round38-batch1-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const checkCodes = async (path: string, ...args: string[]) => {
  const json = JSON.parse((await run(["check", path, "--json", ...args])).stdout);
  return [...json.errors, ...json.warnings].map((diagnostic: { code: string }) => diagnostic.code);
};

// ---- #214 criterion 2 ----

/** `## 同名节` in the custom area and `### 同名节` under `## 附录`. */
const twins = canonical
  .replace("## 附录\n", "## 同名节\n\n自定义内容\n\n### 子节\n\n子内容\n\n## 附录\n")
  .replace("### 2026-11-20 复核记录\n", "### 同名节\n\n历史快照\n\n### 2026-11-20 复核记录\n");

for (const mode of ["--drop", "--to-archive", "--from-archive"]) {
  test(`#214 bare title matching an H2 and an 附录 H3 is ambiguous (${mode})`, async () => {
    const f = fresh(twins);
    const lines = twins.split("\n");
    const h2 = lines.indexOf("## 同名节") + 1;
    const h3 = lines.indexOf("### 同名节") + 1;
    const result = await run(["section", f.path, "同名节", mode, "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`L${h2} (## 同名节)`);
    expect(result.stderr).toContain(`L${h3} (### 同名节)`);
    expect(result.stderr).toContain(`"## 同名节"`);
    expect(result.stderr).toContain(`"### 同名节"`);
    expect(result.stderr).toContain("nothing written");
    expect(result.stderr).not.toContain("W203");
    expect(read(f.path)).toBe(twins);
  });
}

test("#214 spelled levels still pick each twin; no false W203 note", async () => {
  const f = fresh(twins);
  const h2 = await run(["section", f.path, "## 同名节", "--drop", "--dry-run"]);
  expect(h2.code).toBe(0);
  expect(h2.stderr).not.toContain("W203");
  expect(h2.stderr).not.toContain("refer to");
  const h3 = await run(["section", f.path, "### 同名节", "--drop", "--dry-run"]);
  expect(h3.code).toBe(0);
  expect(h3.stderr).not.toContain("W203");
});

test("#214 the W203 note names only real guide references", async () => {
  const text = twins.replace("## 怎么用\n", "## 怎么用\n\n见 `## 同名节` 一节。\n");
  const f = fresh(text);
  const guideLine = text.split("\n").indexOf("见 `## 同名节` 一节。") + 1;
  const dry = await run(["section", f.path, "## 同名节", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain(`note: L${guideLine} refer`);
  expect(dry.stderr).toContain("W203");
  const h3Line = text.split("\n").indexOf("### 同名节") + 1;
  expect(dry.stderr).not.toContain(`L${h3Line}`);
  const applied = await run(["section", f.path, "## 同名节", "--drop", "--if-unchanged", snapshot(dry.stderr)]);
  expect(applied.code).toBe(0);
  expect(await checkCodes(f.path)).toContain("W203");
});

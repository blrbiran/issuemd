/** Round 10 §3: `new` takes criteria by the criteria verb's own rules. */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { skipOnWin32, tempDir, WIN32, writer } from "../kit.js";

const fixture = writer(tempDir("issuemd-new-criteria-"));
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);

test("--criteria writes the criteria block the criteria verb would, and W261 stays quiet", async () => {
  const path = fixture();
  const out = await run(["new", path, "--title", "带判据", "--criteria", "页面正常"]);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).not.toContain("W261");
  const id = /#(\d+) new/.exec(out.stdout + out.stderr)![1]!;
  const issue = await show(path, id);
  expect(issue.criteriaItems).toEqual(["页面正常"]);
  expect(issue.body.content).toContain("**验收判据**：页面正常");
});

test("--criteria-file writes a list; a proven flat list splits as criteria does", async () => {
  const path = fixture();
  const list = `${tempDir("issuemd-new-criteria-list-")}/c.md`;
  writeFileSync(list, "- 甲\n- 乙\n");
  const out = await run(["new", path, "--title", "两条", "--criteria-file", list]);
  expect(out.code, out.stderr).toBe(0);
  const id = /#(\d+) new/.exec(out.stdout + out.stderr)![1]!;
  expect((await show(path, id)).criteriaItems).toEqual(["甲", "乙"]);
  const flat = await run(["new", path, "--title", "平铺", "--criteria", "1. 丙；2. 丁"]);
  expect(flat.code, flat.stderr).toBe(0);
  const flatId = /#(\d+) new/.exec(flat.stdout + flat.stderr)![1]!;
  expect((await show(path, flatId)).criteriaItems).toEqual(["丙", "丁"]);
});

test("--criteria and --body-file conflict; nothing is written", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const body = `${tempDir("issuemd-new-criteria-body-")}/b.md`;
  writeFileSync(body, "**现象**：x\n");
  const both = await run(["new", path, "--title", "冲突", "--criteria", "x", "--body-file", body]);
  expect(both.code).toBe(2);
  expect(both.stderr).toContain("--criteria cannot be combined with --body-file");
  expect(readFileSync(path)).toEqual(before);
});

// Manifest input needs safe no-follow reads, which native Windows lacks.
test.skipIf(skipOnWin32(WIN32.manifest))("a manifest item may carry criteria, but not together with its file", async () => {
  const path = fixture();
  const dir = tempDir("issuemd-new-criteria-manifest-");
  writeFileSync(`${dir}/m.json`, JSON.stringify({ version: 1, items: [{ title: "清单一", criteria: "能登录" }, { title: "清单二", criteria: ["能保存", "能导出"] }] }));
  const preview = await run(["new", path, "--from-manifest", `${dir}/m.json`, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const token = JSON.parse(preview.stdout).plan as string;
  const applied = await run(["new", path, "--from-manifest", `${dir}/m.json`, "--if-plan", token]);
  expect(applied.code, applied.stderr).toBe(0);
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body"])).stdout).issues as { summary: string; criteriaItems: string[] }[];
  expect(listed.find((issue) => issue.summary === "清单一")!.criteriaItems).toEqual(["能登录"]);
  expect(listed.find((issue) => issue.summary === "清单二")!.criteriaItems).toEqual(["能保存", "能导出"]);

  writeFileSync(`${dir}/bad.json`, JSON.stringify({ version: 1, items: [{ title: "坏", criteria: "x", file: "b.md" }] }));
  const bad = await run(["new", path, "--from-manifest", `${dir}/bad.json`, "--dry-run"]);
  expect(bad.code).toBe(2);
  expect(bad.stderr).toContain("criteria cannot be combined with file");
});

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

// #499: the advice follows what was given, and running it works.
test("a closed status is refused with a close command that fits the given criteria", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const dir = tempDir("issuemd-new-closed-");
  writeFileSync(`${dir}/b.md`, "**现象**：x\n\n**验收判据**：正文里的判据\n");
  writeFileSync(`${dir}/c.md`, "- 甲\n- 乙\n");
  for (const given of [["--body-file", `${dir}/b.md`], ["--criteria-file", `${dir}/c.md`], ["--criteria", "一条"]]) {
    const refused = await run(["new", path, "--title", "已做完", "--status", "已修", ...given, "--json"]);
    expect(refused.code).toBe(2);
    const { error } = JSON.parse(refused.stdout);
    expect(error).toContain("the same command without --status");
    expect(error).toMatch(/ID --status 已修', which takes the criteria from its body$/u);
    expect(readFileSync(path)).toEqual(before);
  }
  expect((await run(["new", path, "--title", "已做完", "--status", "已修"])).stderr).toContain("--status 已修 --criteria \"…\"'");
  const made = JSON.parse((await run(["new", path, "--title", "已做完", "--criteria-file", `${dir}/c.md`, "--json"])).stdout);
  const closed = await run(["close", path, made.id, "--status", "已修", "--keep-body"]);
  expect(closed.code, closed.stderr).toBe(0);
  expect((await show(path, made.id)).criteriaItems ?? (await show(path, made.id)).criteria).toBeTruthy();
});

// #517: JSON can spell half a surrogate pair; UTF-8 cannot, and would hold U+FFFD instead.
test.skipIf(skipOnWin32(WIN32.manifest))("a manifest string that is not well-formed Unicode is refused and named", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const file = `${tempDir("issuemd-new-unicode-")}/m.json`;
  const plan = async (item: string) => {
    writeFileSync(file, `{"version":1,"items":[{"title":"好的"},${item}]}`);
    return run(["new", path, "--from-manifest", file, "--dry-run", "--json"]);
  };
  for (const [item, where] of [
    ['{"title":"bad \\ud800 title"}', "items[1].title"], ['{"title":"t","criteria":"x \\udfff"}', "items[1].criteria"],
    ['{"title":"t","criteria":["ok","\\ude00\\ud83d"]}', "items[1].criteria[1]"],
  ] as const) {
    const result = await plan(item);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain(`${where} in `);
    expect(JSON.parse(result.stdout).error).toContain("unpaired surrogate");
  }
  const fine = await plan('{"title":"ok \\ud83d\\ude00 \\ufffd"}');
  expect(fine.code, fine.stderr).toBe(0);
  expect(JSON.parse(fine.stdout).diff).toContain("ok 😀 \ufffd");
  expect(readFileSync(path)).toEqual(before);
});

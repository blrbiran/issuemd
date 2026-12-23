import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { __setTestHook } from "../../src/io.js";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";

const root = tempDir("issuemd-operation-preview-");
let next = 0;
function fixture(text = canonical) {
  const dir = join(root, `${++next}`);
  mkdirSync(dir);
  const file = join(dir, "x.md"), body = join(dir, "input.md"), twin = join(dir, "another.md");
  writeFileSync(file, text);
  writeFileSync(body, "**现场**：审阅过的补充。\n");
  writeFileSync(twin, readFileSync(body));
  return { dir, file, body, twin, archive: join(dir, "x.archive.md") };
}
async function json(args: string[]) {
  const res = await run([...args, "--json"]);
  return { ...res, data: JSON.parse(res.stdout) };
}
async function plan(args: string[]) {
  const pre = await json([...args, "--dry-run"]);
  expect(pre.code, pre.stderr).toBe(0);
  expect(typeof pre.data.ifUnchanged).toBe("string");
  return pre.data.ifUnchanged as string;
}

for (const name of ["target", "criteria", "block", "verb"] as const) {
  test.skipIf(!archiveWrites && name === "criteria")(`a reviewed preview cannot apply a different ${name}`, async () => {
    const f = fixture();
    const preview = name === "target" ? ["body", f.file, "2", "--append", "--body-file", f.body]
      : name === "criteria" ? ["close", f.file, "2", "--status", "已修", "--criteria", "reviewed"]
      : name === "block" ? ["body", f.file, "2", "--drop-block", "根因"]
      : ["status", f.file, "2", "观察"];
    const apply = name === "target" ? ["body", f.file, "3", ...preview.slice(3)]
      : name === "criteria" ? [...preview.slice(0, -1), "unreviewed"]
      : name === "block" ? [...preview.slice(0, -1), "期望"]
      : ["priority", f.file, "2", "P3"];
    const token = await plan(preview);
    const result = await json([...apply, "--if-unchanged", token]);
    expect(result.code, result.stderr).toBe(4);
    expect(result.data).toMatchObject({ reason: "plan-changed", snapshot: token.slice(0, 16) });
    expect(readFileSync(f.file, "utf8")).toBe(canonical);
    expect(existsSync(f.archive)).toBe(false);
  });
}

test("full token cannot override another plan gate and both legacy suffixes ask for a new preview", async () => {
  const f = fixture();
  const args = ["close", f.file, "1", "--note-file", f.body];
  writeFileSync(f.body, "review note\n");
  const pre = await json([...args, "--dry-run"]);
  expect(pre.code).toBe(0);
  for (const other of [pre.data.ifUnchanged.slice(0, 33), pre.data.ifUnchanged.slice(0, 49)]) {
    const result = await json([...args, "--if-unchanged", other]);
    expect(result.code).toBe(4);
    expect(result.data.reason).toBe("plan-changed");
    expect(result.stderr).toContain("older build");
  }
  const mixed = await json([...args, "--if-unchanged", pre.data.ifUnchanged, "--if-plan", pre.data.plan]);
  expect(mixed.code).toBe(4);
  expect(mixed.data.reason).toBe("plan-changed");
  expect(readFileSync(f.file, "utf8")).toBe(canonical);
  expect((await json([...args, "--if-unchanged", pre.data.ifUnchanged])).code).toBe(0);
});


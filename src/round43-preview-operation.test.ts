import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { __setTestHook } from "./io.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const root = mkdtempSync(join(tmpdir(), "issuemd-operation-preview-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const cwd = process.cwd();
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
  test(`a reviewed preview cannot apply a different ${name}`, async () => {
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

test("same relative expunge destination spelling cannot resolve to an unreviewed file", async () => {
  const f = fixture();
  const other = join(f.dir, "other");
  mkdirSync(other);
  const args = ["expunge", f.file, "1", "--to", "target.md"];
  try {
    process.chdir(f.dir);
    const token = await plan(args);
    process.chdir(other);
    const rejected = await json([...args, "--if-unchanged", token]);
    expect(rejected.code, rejected.stderr).toBe(4);
    expect(rejected.data.reason).toBe("plan-changed");
    expect(existsSync(join(f.dir, "target.md"))).toBe(false);
    expect(existsSync(join(other, "target.md"))).toBe(false);
    expect(readFileSync(f.file, "utf8")).toBe(canonical);
    process.chdir(f.dir);
    expect((await json([...args, "--if-unchanged", token])).code).toBe(0);
    expect(existsSync(join(f.dir, "target.md"))).toBe(true);
  } finally { process.chdir(cwd); }
});

test("operation options ignore flag order and keep byte-identical input copies equivalent", async () => {
  const f = fixture();
  const token = await plan(["body", f.file, "2", "--append", "--body-file", f.body]);
  const applied = await run(["body", f.file, "2", `--body-file=${f.twin}`, "--if-unchanged", token, "--append"]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(readFileSync(f.file, "utf8")).toContain("审阅过的补充。");
});

test("adopt preview's report is separate from applying the reviewed operation", async () => {
  const f = fixture(canonical.replace("## 正文", "## 详细"));
  const observed = join(f.dir, "preview-report.md");
  const extra = join(f.dir, "not-reviewed.md");
  const replayable = await json(["adopt", f.file, "--report", observed, "--dry-run"]);
  const token = replayable.data.ifUnchanged as string;
  const next = replayable.data.nextCommand as string;
  expect(replayable.code).toBe(0);
  expect(next).toBe(`issuemd adopt ${f.file} --if-unchanged ${token}`);
  expect(existsSync(observed)).toBe(true);
  const rejected = await json(["adopt", f.file, "--if-unchanged", token, "--report", extra]);
  expect(rejected.code).toBe(4);
  expect(existsSync(extra)).toBe(false);
  expect((await run(next.split(" ").slice(1))).code).toBe(0);
});

test("wrong file, changed operation, and changed bytes retain distinct decisions", async () => {
  const f = fixture(), g = fixture();
  const args = ["body", f.file, "2", "--append", "--body-file", f.body];
  const token = await plan(args);
  const wrongFile = await json(["body", g.file, "3", ...args.slice(3), "--if-unchanged", token]);
  expect(wrongFile.data.reason).toBe("wrong-file");
  const operation = await json(["body", f.file, "3", "--append", "--body-file", join(f.dir, "no-such-input"), "--if-unchanged", token]);
  expect(operation.code).toBe(4);
  expect(operation.data.reason).toBe("plan-changed");
  expect(operation.data).not.toHaveProperty("inputs");
  writeFileSync(f.body, "changed bytes\n");
  writeFileSync(f.file, canonical + "\n");
  const input = await json([...args, "--if-unchanged", token]);
  expect(input.data.reason).toBe("inputs-changed");
  expect(input.data.inputs.read).toEqual([{ flag: "--body-file", path: f.body }]);
  expect(input.data.snapshot).not.toBe(token.slice(0, 16));
  expect(readFileSync(f.file, "utf8")).toBe(canonical + "\n");
  expect(readFileSync(g.file, "utf8")).toBe(canonical);
});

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

test("expunge refuses a canonical parent replaced while taking the ledger lock", async () => {
  const f = fixture();
  const dir = join(f.dir, "target-dir"), originalDir = join(f.dir, "target-dir-before"), impostor = join(f.dir, "replacement");
  mkdirSync(dir); mkdirSync(impostor);
  const args = ["expunge", f.file, "1", "--to", join(dir, "rows.md")];
  const token = await plan(args);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "expunge-locked") return;
    renameSync(dir, originalDir);
    symlinkSync(impostor, dir, "dir");
  });
  try {
    const result = await json([...args, "--if-unchanged", token]);
    expect(result.code, result.stderr).toBe(4);
    expect(readFileSync(f.file, "utf8")).toBe(canonical);
    expect(existsSync(join(impostor, "rows.md"))).toBe(false);
    expect(existsSync(join(originalDir, "rows.md"))).toBe(false);
  } finally { __setTestHook(undefined); delete process.env.ISSUEMD_TEST_HOOKS; }
});

test("new destination spelling through a different resolved parent is rejected", async () => {
  const f = fixture();
  const a = join(f.dir, "a"), b = join(f.dir, "b"), link = join(f.dir, "linked");
  mkdirSync(a); mkdirSync(b); symlinkSync(a, link, "dir");
  const args = ["expunge", f.file, "1", "--to", join(link, "target.md")];
  const token = await plan(args);
  const before = "write must not touch this existing destination\n";
  writeFileSync(join(b, "target.md"), before);
  // The synthetic alias is recreated with the same path spelling.
  rmSync(link);
  symlinkSync(b, link, "dir");
  const result = await json([...args, "--if-unchanged", token]);
  expect(result.code).toBe(4);
  expect(result.data.reason).toBe("plan-changed");
  expect(existsSync(join(a, "target.md"))).toBe(false);
  expect(readFileSync(join(b, "target.md"), "utf8")).toBe(before);
});

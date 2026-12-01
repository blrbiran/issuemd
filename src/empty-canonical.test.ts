import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-empty-canonical-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
async function issueWithBody(text: string): Promise<string> {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, canonical);
  const body = join(dir, `${seq}-body.md`);
  writeFileSync(body, text);
  expect((await run(["new", path, "--title", `empty canonical ${seq}`, "--body-file", body])).code).toBe(0);
  return path;
}

test("a supplement list folds into an empty canonical block", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。\n");
  const preview = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("-**补充判据**：");
  const snapshot = /snapshot: (\w+)/.exec(preview.stderr)![1]!;
  expect((await run(["sync", path, "--merge-nearby", "--if-unchanged", snapshot])).code).toBe(0);
  const closed = await run(["close", path, "21", "--status", "已修", "--drop-body"]);
  expect(closed.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
});

test("an empty canonical with a prose supplement is skipped by name, never merged", async () => {
  const path = await issueWithBody("**验收判据**：\n\n**补充判据**：这只是一句话。\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/skipped #21/);
  expect(result.stderr).toMatch(/L\d+/);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("W261 and close point at merge-nearby when an empty canonical has a supplement list", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。\n");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w261 = report.warnings.find((w: { code: string; id?: string }) => w.code === "W261" && w.id === "21");
  expect(w261.message).toContain("--merge-nearby");
  const closed = await run(["close", path, "21", "--criteria-from-body", "--drop-body"]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toContain("--merge-nearby");
});
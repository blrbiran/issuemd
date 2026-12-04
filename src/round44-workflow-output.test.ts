import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round44-output-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const clean = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let serial = 0;
function fixture(text = clean) {
  const path = join(dir, `${++serial}.md`);
  writeFileSync(path, text);
  return path;
}

test.each([["2"], ["2", "3"]].map((ids) => [ids] as const))("close %j previews the archive without repeating its payload", async (ids) => {
  const path = fixture();
  const args = ["close", path, ...ids, "--dry-run", "--json"];
  const preview = await run(args);
  expect(preview.code).toBe(0);
  const view = JSON.parse(preview.stdout);
  expect(view.diff).toContain("frame(s)");
  expect(view.diff).toContain("-**现象**：侧栏固定 240px");
  expect(view.diff).not.toContain("+**现象**：侧栏固定 240px");
  const full = await run([...args, "--archive-patch"]);
  expect(full.code).toBe(0);
  const explicit = JSON.parse(full.stdout);
  expect(explicit.diff).toContain("+**现象**：侧栏固定 240px");
  expect(explicit.archive).toEqual(view.archive);
  expect(explicit.ifUnchanged).toBe(view.ifUnchanged);
  expect(explicit.nextCommand).not.toContain("--archive-patch");
  expect((await run(["close", path, ...ids, "--if-unchanged", explicit.ifUnchanged])).code).toBe(0);
});

test("an open title match returns the existing row as structured data", async () => {
  const path = fixture();
  const result = await run(["new", path, "--title", "侧栏宽度不可调", "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({ existingId: "2", existingSummary: "侧栏宽度不可调" });
  expect(result.stderr).toContain("issuemd show");
  expect(readFileSync(path, "utf8")).toBe(clean);
});

test("a new issue succeeds without instructing the caller to file it again", async () => {
  const path = fixture(clean.replace("**根因**：宽度写死在 CSS 变量。", "**根因**：先跟进 #21。"));
  const args = ["new", path, "--title", "后续跟进"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("--id 21");
  const result = await run(args);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("22");
  expect(result.stderr).not.toContain("use --id 21");
  expect(result.stderr).toContain("filed #22");
});

test("a label miss never suggests an unstamped sentence as an anchor", async () => {
  const sentence = "它依赖 PATH 里有 node。";
  const path = fixture(clean.replace("**根因**：宽度写死在 CSS 变量。", `**${sentence}**`));
  const fragment = fixture("**复测记录**：观察。\n");
  const result = await run(["body", path, "2", "--append", "--before", "不相关", "--body-file", fragment, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("available");
  expect(result.stderr).not.toContain(sentence);
});

test("mixed sentence label copies list only the stamped occurrence", async () => {
  const name = "它依赖 PATH 里有 node。";
  const path = fixture(clean.replace("**根因**：宽度写死在 CSS 变量。", `**${name}**\n\n**${name}** <!-- issuemd:seq 1 2026-12-04 -->`));
  const fragment = fixture("**复测记录**：观察。\n");
  const result = await run(["body", path, "2", "--append", "--before", "不相关", "--body-file", fragment, "--dry-run"]);
  const candidate = result.stderr.split("\n").find((line) => line.includes(`**${name}**`));
  expect(candidate).toContain("--occurrence 2");
  expect(candidate).not.toContain("×2");
});

test("a replayed close note returns the original key without writing", async () => {
  const path = fixture();
  const args = ["close", path, "1", "--note", "回归检查通过。", "--json"];
  expect((await run(args)).code).toBe(0);
  const before = readFileSync(path);
  const duplicate = await run(args);
  expect(duplicate.code).toBe(0);
  expect(JSON.parse(duplicate.stdout)).toMatchObject({ duplicate: true, noChanges: true, noteKey: "1.1" });
  expect(readFileSync(path)).toEqual(before);
});

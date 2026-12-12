import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

// #337: a refusal must not print the grammar placeholder `--status S` as if it
// were a runnable command. Every path names a real closed status or tells the
// caller to choose one.

const fixture = writer(tempDir("issuemd-refusal-text-"));
const noPlaceholder = (stderr: string) => {
  expect(stderr).not.toContain("--status S");
  expect(stderr).toMatch(/closed status|--status 已修/u);
};

test("close --criteria on an open issue names a real status", async () => {
  const path = fixture();
  const args = ["close", path, "2", "--criteria", "x", "--dry-run"];
  const result = await run(args);
  expect(result.code).toBe(2);
  noPlaceholder(result.stderr);
  expect((await run([...args, "--status", "已修", "--keep-body"])).code).toBe(0);
});

test("close with ambiguous criteria boundaries names a real status", async () => {
  const body = "**现象**：x\n\n**验收判据**：\n1. a\n\n**结论**：数据已失真。\n\n- 丙。\n";
  const result = await run(["close", fixture(canonical.replace("**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n", body)), "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("ambiguous criteria boundaries");
  noPlaceholder(result.stderr);
});

test("close --criteria-from-body without criteria names a real status", async () => {
  const result = await run(["close", fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**根因**：暂无判据。")), "2", "--criteria-from-body", "--dry-run"]);
  expect(result.code).toBe(2);
  noPlaceholder(result.stderr);
});

test("a default close with no criteria names a real status", async () => {
  const result = await run(["close", fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**根因**：暂无判据。")), "2", "--dry-run"]);
  expect(result.code).toBe(2);
  noPlaceholder(result.stderr);
});

test("criteria a table cell cannot store names a real status", async () => {
  const result = await run(["close", fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：echo a \\| b")), "2", "--dry-run"]);
  expect(result.code).toBe(2);
  noPlaceholder(result.stderr);
});


test("criteria that continue under a label name a real status", async () => {
  const text = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**\n1. A\n\n**现场**：evidence\n2. B");
  const result = await run(["close", fixture(text), "2", "--criteria-from-body", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--keep-body does not help");
  noPlaceholder(result.stderr);
});

test("a missing body with --keep-body names a real status", async () => {
  const text = canonical.replace(/### Issue 2:[\s\S]*?(?=### Issue 3:)/u, "");
  const result = await run(["close", fixture(text), "2", "--keep-body", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("has no body to keep");
  noPlaceholder(result.stderr);
});

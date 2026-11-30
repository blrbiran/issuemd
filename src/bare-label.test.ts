import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-bare-label-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const file = (name: string, text: string) => { const p = join(dir, `${seq}-${name}`); writeFileSync(p, text); return p; };

test("a plain un-bolded 验收判据 line is named on new", async () => {
  const path = fixture();
  const body = file("bare.md", "现象\n\n正文。\n\n验收判据\n\n1. 甲。\n2. 乙。\n");
  const created = await run(["new", path, "--title", "bare", "--body-file", body]);
  expect(created.code).toBe(0);
  expect(created.stderr).toMatch(/L\d+: '验收判据' is plain text/);
});

test("close names the bare criteria line with the bold fix", async () => {
  const path = fixture();
  await run(["new", path, "--title", "bare2", "--body-file", file("bare2.md", "现象\n\n正文。\n\n验收判据\n\n1. 甲。\n2. 乙。\n")]);
  const closed = await run(["close", path, "21", "--criteria-from-body"]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toMatch(/L\d+: make '验收判据' bold/);
});

test("W261 points at the bare label too", async () => {
  const path = fixture();
  await run(["new", path, "--title", "bare3", "--body-file", file("bare3.md", "现象\n\n正文。\n\n验收判据\n\n1. 甲。\n2. 乙。\n")]);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w261 = report.warnings.find((w: { code: string; id?: string }) => w.code === "W261" && w.id === "21");
  expect(w261.message).toContain("is plain text");
});

test("narrow names the offending note line", async () => {
  const path = fixture();
  const result = await run(["narrow", path, "2", "--criteria", "x", "--note-file", file("inner.md", "first line\n**根因**：inline\n")]);
  expect(result.code).toBe(2);
  expect(result.stderr).toMatch(/at input L2/);
  expect(result.stderr).toContain("根因");
});

test("open-item close refusal leads with the executable command", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--criteria", "1. x"]);
  expect(result.code).toBe(2);
  expect(result.stderr.split("\n")[0]).toContain("--status");
});
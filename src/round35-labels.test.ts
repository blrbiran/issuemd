import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35 D2′ (#155): only duplicate criteria labels are a structural
// warning; a repeated ordinary label only affects addressing (W275).

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-labels-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const file = (text: string) => { const p = join(dir, `${++seq}-b.md`); writeFileSync(p, text); return p; };
const warnings = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string; id?: string; message: string }[];

test("a repeated ordinary label is W275 and does not fail --strict", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", file("**建议**：一\n\n**建议**：二\n\n**验收判据**：x\n")])).code).toBe(0);
  const found = await warnings(path);
  expect(found.filter((w) => w.code === "W206")).toEqual([]);
  expect(found.find((w) => w.code === "W275")?.message).toMatch(/Duplicate label \*\*建议\*\* \(L\d+, L\d+\); show --label returns the first/);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("a repeated criteria label stays W206 and fails --strict", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", file("**验收判据**：1. a\n\n**验收判据**：1. b\n")]);
  const found = await warnings(path);
  expect(found.some((w) => w.code === "W206" && w.message.startsWith("Duplicate body label: 验收判据;"))).toBe(true);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});

test("narrow still refuses an edit that would create a duplicate ordinary label", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", file("**复核记录**：旧\n\n**验收判据**：1. a\n")]);
  const before = readFileSync(path);
  const result = await run(["narrow", path, "2", "--criteria", "1. b", "--note", "**复核记录**：新"]);
  if (result.code === 0) {
    expect((await warnings(path)).some((w) => w.code === "W275")).toBe(false);
  } else {
    expect(readFileSync(path)).toEqual(before);
  }
});

test("--strict help lists W275 as advisory", async () => {
  expect((await run(["check", "--help"])).stdout).toContain("W275");
});

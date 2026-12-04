import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { __resetTestParseCounts, __testParseCounts } from "./io.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-r45-counts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

async function measure(args: string[], enabled = true) {
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  if (enabled) process.env.ISSUEMD_TEST_HOOKS = "1";
  else delete process.env.ISSUEMD_TEST_HOOKS;
  try {
    __resetTestParseCounts();
    const result = await run(args);
    return { result, parses: __testParseCounts().parseLedger };
  } finally {
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
}

test("check parses its one stable read once", async () => {
  const path = join(dir, "l.md");
  writeFileSync(path, canonical);
  const { result, parses } = await measure(["check", path, "--json"]);
  expect(result.code).toBe(0);
  expect(parses).toBe(1);
});

test.each(["status", "rename"])("%s checks distinct source and candidate parses only once", async (verb) => {
  const path = join(dir, `${verb}.md`);
  writeFileSync(path, canonical);
  const value = verb === "status" ? "观察" : "新标题";
  const { result, parses } = await measure([verb, path, "2", value, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain(value);
  expect(parses).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(canonical);
});

test.each(["\n", "\r\n"] as const)("close reuses serially identical source and final candidate work (%p)", async (eol) => {
  if (process.platform === "win32") return; // Archive writes are unsupported there.
  const path = join(dir, "close.md");
  const source = "﻿" + canonical.replaceAll("\n", eol);
  writeFileSync(path, source);
  const { result, parses } = await measure(["close", path, "2", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("archive close.archive.md (new file): append 1 frame(s)");
  expect(parses).toBeLessThanOrEqual(8);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("the counter ignores commands outside the test hook", async () => {
  const path = join(dir, "m.md");
  writeFileSync(path, canonical);
  const { result, parses } = await measure(["check", path], false);
  expect(result.code).toBe(0);
  expect(parses).toBe(0);
});
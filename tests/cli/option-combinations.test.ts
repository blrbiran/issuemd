import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { tempDir, writerInDirs } from "../kit.js";

const starter = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-option-combinations-"), "ledger.md", starter);

async function refused(verb: string, args: string[], options: string[]) {
  const file = fixture();
  const result = await run([verb, file, ...args, "--json"]);
  expect(result.code, result.stderr).toBe(2);
  const data = JSON.parse(result.stdout);
  expect(data.ok).toBe(false);
  for (const option of options) expect(data.error).toContain(option);
  expect(data.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(starter);
}

test.each([
  ["new", ["--title", "no write"]], ["status", ["2", "未决"]], ["close", ["2"]],
  ["body", ["2", "--body-file", "not-read.md"]], ["sync", ["--guide"]],
  ["compact", ["--closed-records"]], ["relate", ["2", "--depends-on", "3"]],
])("%s rejects a preview and an apply gate in the same invocation", async (verb, args) => {
  await refused(verb, [...args, "--dry-run", "--if-unchanged", "0000000000000000"], ["--dry-run", "--if-unchanged"]);
});

test.each([
  ["list", [], "--open"], ["check", [], "--strict"], ["sync", ["--dry-run"], "--guide"],
  ["new", ["--title", "new", "--dry-run"], "--allow-duplicate-title"],
])("%s rejects a repeated boolean flag", async (verb, args, flag) => {
  await refused(verb, [...args, flag, flag], [flag, "more than once"]);
});

test("flag-shaped values and the end-of-options delimiter are not flags", async () => {
  const file = fixture();
  const result = await run(["new", file, "--title=--dry-run", "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect((await run(["list", file, "--status", "未决", "--", "--status", "观察"])).code).toBe(2);
  expect((await run(["list", file, "--status", "--help", "--help"])).code).toBe(2);
});

test("a body append containing criteria suggests the non-replacing item command", async () => {
  const file = fixture();
  const body = file + ".input";
  writeFileSync(body, "**验收判据**：new check\n");
  const result = await run(["body", file, "2", "--append", "--body-file", body, "--dry-run", "--json"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--add-item 'TEXT' --dry-run");
  expect(result.stderr).not.toContain("--criteria-file");
  expect(readFileSync(file, "utf8")).toBe(starter);
});

test("compact distinguishes malformed from stale closed-records plans", async () => {
  await refused("compact", ["--closed-records", "--if-plan", "not-a-plan"], ["--if-plan"]);
  const file = fixture();
  const stale = await run(["compact", file, "--closed-records", "--if-plan", `v1:${"0".repeat(64)}`, "--json"]);
  // The platform's archive write refusal still applies on native Windows.
  expect(stale.code, stale.stderr).toBe(process.platform === "win32" || process.env.ISSUEMD_TEST_PLATFORM === "win32" ? 2 : 4);
});

test("invalid mode combinations are usage errors even if their input and target are missing", async () => {
  await refused("body", ["999", "--body-file", "missing.md", "--relabel", "A", "--to", "B", "--dry-run"], ["--relabel", "--body-file"]);
});

test.each([
  ["sync", ["--guide", "--force"], "--force"], ["sync", ["--fix-tables", "--confirm"], "--confirm"],
  ["body", ["2", "--to-archive", "--keep-latest", "1", "--relabel", "A", "--to", "B"], "--relabel"],
  ["body", ["--from-manifest", "missing.json", "--relabel", "A", "--to", "B"], "--relabel"],
  ["criteria", ["2", "--add-item", "new check", "--replace-archived-criteria"], "--replace-archived-criteria"],
])("%s refuses a modifier for a different mode", async (verb, args, flag) => {
  await refused(verb, [...args, "--dry-run"], [flag]);
});

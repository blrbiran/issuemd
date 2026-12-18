import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { tempDir, writer } from "../kit.js";

const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writer(tempDir("issuemd-english-starter-"), undefined, template);

async function cli(...argv: string[]) {
  const out = await run(argv);
  expect(out.code, out.stderr || out.stdout).toBe(0);
  return out;
}

test("the packaged starter files and reopens Open; Fixed restores its criteria", async () => {
  const path = fixture();
  await cli("new", path, "--title", "Keep empty rows");
  expect(JSON.parse((await cli("show", path, "1", "--json")).stdout).status).toBe("Open");
  await cli("criteria", path, "1", "--criteria", "A blank row survives.");
  await cli("close", path, "1", "--drop-body");
  expect(JSON.parse((await cli("show", path, "1", "--json")).stdout).status).toBe("Fixed");
  await cli("reopen", path, "1");
  const reopened = JSON.parse((await cli("show", path, "1", "--json")).stdout);
  expect(reopened.status).toBe("Open");
  expect(reopened.criteriaItems).toEqual(["A blank row survives."]);
});

test("guide, adopt and status extension preserve the English profile", async () => {
  const path = fixture();
  await cli("sync", path, "--guide");
  await cli("adopt", path);
  await cli("new", path, "--title", "Keep status profile");
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:statuses:begin english -->");
  const preview = JSON.parse((await cli("sync", path, "--statuses", "--add", "Ready for Review", "--class", "open", "--dry-run", "--json")).stdout);
  expect(preview.ifUnchanged).toBeTruthy();
  await cli("sync", path, "--statuses", "--add", "Ready for Review", "--class", "open", "--if-unchanged", preview.ifUnchanged);
  await cli("status", path, "1", "Ready for Review");
  expect(readFileSync(path, "utf8")).toContain("| 1 | Ready for Review |");
});

test("an incomplete English declaration cannot fall back to writable legacy defaults", async () => {
  const path = fixture(template.replace("| Fixed | closed |\n", ""));
  const before = readFileSync(path);
  const out = await run(["new", path, "--title", "Not written"]);
  expect(out.code).toBe(3);
  expect(out.stderr).toContain("missing built-in statuses: Fixed");
  expect(readFileSync(path)).toEqual(before);
});

test("an English Merged row has the same dangling-target guard as a legacy merge", async () => {
  const path = fixture();
  await cli("new", path, "--title", "Duplicate export issue");
  // Since Q2′ (2026-12-18) the guard refuses the write itself: a merge row's target must exist.
  const refused = await run(["close", path, "1", "--status", "Merged", "--criteria", "Merged into #99", "--drop-body"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("W210");
});

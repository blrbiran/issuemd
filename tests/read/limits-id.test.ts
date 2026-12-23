import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { snapshotOf } from "../../src/ledger-document.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-r42-limits-");
const file = join(dir, "ledger.md");
const source = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8")
  .replace("## 怎么用", "<!-- issuemd:limits: body-bytes=2 body-lines=2 -->\n\n## 怎么用")
  .replace(/(### Issue 2:[^\n]*\n)[\s\S]*?(?=### Issue 3:)/, "$1\n字\n\n");
// Mixed line endings are readable and would be refused by the write loader.
const mixed = source.replace("## 正文\n", "## 正文\r\n");
writeFileSync(file, mixed);

test("limits --id reads one body on the same basis as W201", async () => {
  const result = await run(["limits", file, "--id=2", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    file, snapshot: snapshotOf(mixed), id: "2", bodyBytes: 5, bodyLines: 3,
    limits: { bodyBytes: 2, bodyLines: 2 }, remaining: { bodyBytes: -3, bodyLines: -1 },
  });
  const check = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(check.diagnostics.warnings).toContainEqual(expect.objectContaining({ id: "2", code: "W201", message: expect.stringContaining("5 UTF-8 bytes (limit 2), 3 lines (limit 2)") }));
  expect(readFileSync(file, "utf8")).toBe(mixed);
  const text = await run(["limits", file, "--id", "2"]);
  expect(text.stdout).toContain("5 bytes");
  expect(text.stdout).toContain("3 lines");
});

for (const [flag, ...value] of [["--body-bytes", "10"], ["--body-lines", "10"], ["--clear"], ["--dry-run"], ["--if-unchanged", "invalid"]]) {
  test(`limits --id rejects ${flag}`, async () => {
    const result = await run(["limits", file, "--id", "2", flag!, ...value, "--json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`--id cannot be combined with ${flag}`);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 2, command: "limits" });
  });
}

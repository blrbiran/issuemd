import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run, snapshotOf } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-r42-limits-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = join(dir, "ledger.md");
const source = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8")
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
  expect(check.warnings).toContainEqual(expect.objectContaining({ id: "2", code: "W201", message: expect.stringContaining("5 UTF-8 bytes (limit 2), 3 lines (limit 2)") }));
  expect(readFileSync(file, "utf8")).toBe(mixed);
  const text = await run(["limits", file, "--id", "2"]);
  expect(text.stdout).toContain("5 bytes");
  expect(text.stdout).toContain("3 lines");
});

test("limits --id reports an absent id with a read failure envelope", async () => {
  const result = await run(["limits", file, "--id", "99", "--json"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: 3, command: "limits", id: "99", error: expect.stringContaining("no such issue") });
});

for (const [flag, ...value] of [["--body-bytes", "10"], ["--body-lines", "10"], ["--clear"], ["--dry-run"], ["--if-unchanged", "invalid"]]) {
  test(`limits --id rejects ${flag}`, async () => {
    const result = await run(["limits", file, "--id", "2", flag!, ...value, "--json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`--id cannot be combined with ${flag}`);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 2, command: "limits" });
  });
}

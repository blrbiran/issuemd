import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 misc: manifest item errors say why, and a bare CR in an item file
// uses the same `#ID: item file 'X'` prefix as the other manifest errors.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-manifest-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "x.md"), canonical);
  return dir;
};

test("a numeric id names the reason", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "b.md"), "**现象**：a\n\n**验收判据**：b\n");
  writeFileSync(join(dir, "m.json"), JSON.stringify({ version: 1, items: [{ id: 2, file: "b.md" }] }));
  const result = await run(["body", join(dir, "x.md"), "--from-manifest", join(dir, "m.json"), "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("invalid manifest item 1");
  expect(result.stderr).toContain('"id" must be a string');
  expect(result.stderr).toContain('"id": "2"');
});

test("an unknown key is named", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "b.md"), "x\n");
  writeFileSync(join(dir, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: "b.md", drop: true }] }));
  const result = await run(["body", join(dir, "x.md"), "--from-manifest", join(dir, "m.json"), "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("unknown key 'drop'");
});

test("a bare CR in an item file uses the #ID: item file prefix", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "b.md"), "**现象**：a\rb\n\n**验收判据**：c\n");
  writeFileSync(join(dir, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: "b.md" }] }));
  const result = await run(["body", join(dir, "x.md"), "--from-manifest", join(dir, "m.json"), "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toBe("issuemd body --from-manifest: #2: item file 'b.md' contains a bare CR\n");
});

// Round 37 misc: a label miss is a usage-level error (exit 2) for every body
// selector; --drop-block used to exit 1 while --before/--move-evidence exit 2.
test("label not found: --drop-block, --before and --move-evidence all exit 2", async () => {
  const dir = fresh();
  const path = join(dir, "x.md");
  writeFileSync(join(dir, "a.md"), "新增\n");
  expect((await run(["body", path, "2", "--drop-block", "根原", "--dry-run"])).code).toBe(2);
  expect((await run(["body", path, "2", "--append", "--before", "根原", "--body-file", join(dir, "a.md"), "--dry-run"])).code).toBe(2);
  expect((await run(["body", path, "2", "--move-evidence", "根原", "--dry-run"])).code).toBe(2);
});

// Round 37 misc: the append-path duplicate-label refusal rendered `(, new at L61, L65)`
// when the appended text itself held two copies of a new label.
test("append duplicate-label refusal formats a label that is new in both copies", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "a.md"), "**笔记**：甲\n\n**笔记**：乙\n");
  const result = await run(["body", join(dir, "x.md"), "2", "--append", "--body-file", join(dir, "a.md")]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("(, ");
  expect(result.stderr).toMatch(/duplicate label \*\*笔记\*\* in #2 \(new at L\d+, L\d+\)/);
});

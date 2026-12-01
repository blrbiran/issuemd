import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 #111: `criteria`/`narrow` accept an item with a backslash directly
// before `|`, which `close --criteria-from-body` later refuses (a table cell
// cannot store it). Warn at write time and name the alternative.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-pipe-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "x.md"), canonical);
  writeFileSync(join(dir, "c.md"), "- 运行 `grep a \\| b` 通过\n- 第二条\n");
  return dir;
};

for (const verb of ["criteria", "narrow"]) {
  test(`${verb} warns about '\\|' that close --criteria-from-body will refuse`, async () => {
    const dir = fresh();
    const path = join(dir, "x.md");
    const result = await run([verb, path, "2", "--criteria-file", join(dir, "c.md")]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("warning: #2 criteria item 1 contains '\\|'");
    expect(result.stderr).toContain("close --criteria-from-body");
    expect(result.stderr).toContain("--status S --criteria TEXT");
    const close = await run(["close", path, "2", "--criteria-from-body"]);
    expect(close.code).toBe(2);
  });
}

test("no warning for a plain pipe", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "c.md"), "- a | b 都可以\n");
  const result = await run(["criteria", join(dir, "x.md"), "2", "--criteria-file", join(dir, "c.md")]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("contains '\\|'");
});

import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

// Round 37 #111: `criteria`/`narrow` accept an item with a backslash directly
// before `|`, which `close --criteria-from-body` later refuses (a table cell
// cannot store it). Warn at write time and name the alternative.

const root = tempDir("issuemd-round37-pipe-");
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
    const result = await applyReviewed([verb, path, "2", "--criteria-file", join(dir, "c.md")]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("warning: #2 criteria item 1 contains '\\|'");
    expect(result.stderr).toContain("close --criteria-from-body");
    expect(result.stderr).toContain("choose a closed status and pass reviewed criteria with --criteria");
    const close = await run(["close", path, "2", "--criteria-from-body"]);
    expect(close.code).toBe(2);
  });
}

test("narrow --add-item warns about '\\|' like criteria --add-item", async () => {
  const dir = fresh();
  const path = join(dir, "x.md");
  const preview = await run(["narrow", path, "2", "--note", "证据。", "--add-item", "a\\|b", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.stdout).report).toContain("warning: #2 criteria item 2 contains '\\|'");
});


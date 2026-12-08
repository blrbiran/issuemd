import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 37 #104: criteria-label hints name the verb that works. A canonical
// **验收判据** already present → `sync --merge-nearby`; a prose-only **判据**
// block is not criteria, so `--criteria-labels --force` (which would promote
// the prose) is not recommended — write a real list instead.

const root = tempDir("issuemd-round37-crit-");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "x.md"), canonical);
  return dir;
};

test("prose-only **判据**: the write hint does not suggest --criteria-labels --force", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "b.md"), "**现象**：a\n\n**判据**：重启后大概保持即可，具体再议。\n");
  const result = await run(["body", join(dir, "x.md"), "2", "--body-file", join(dir, "b.md"), "--drop-criteria"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("W261");
  expect(result.stderr).not.toContain("--criteria-labels --force");
  expect(result.stderr).toContain("--criteria-file");
  const sync = await run(["sync", join(dir, "x.md"), "--criteria-labels"]);
  expect(sync.stderr).toContain("--criteria-file");
});

test("a canonical label already exists: the sync --criteria-labels skip names --merge-nearby", async () => {
  const dir = fresh();
  writeFileSync(join(dir, "b.md"), "**现象**：a\n\n**验收判据**：\n\n**判据**：\n- 重启后保持\n");
  expect((await run(["body", join(dir, "x.md"), "2", "--body-file", join(dir, "b.md"), "--drop-criteria"])).code).toBe(0);
  const sync = await run(["sync", join(dir, "x.md"), "--criteria-labels"]);
  expect(sync.stderr).toContain("a canonical **验收判据** label already exists");
  expect(sync.stderr).toContain("sync");
  expect(sync.stderr).toContain("--merge-nearby");
});

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

// Round 37 #214: `section --help` names the 附录 H3 form, and a duplicate H3
// title has a working exit (`--occurrence N`, the same selector labels use)
// instead of "rename one first" with no verb that renames.

const dir = tempDir("issuemd-round37-section-");
let n = 0;
const write = (text: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, text);
  return path;
};

test("duplicate H3 titles: the refusal offers --occurrence, and --occurrence 2 drops exactly that copy", async () => {
  const path = write(canonical.trimEnd() + "\n\n### 同名\n\n甲\n\n### 同名\n\n乙\n");
  const dup = await run(["section", path, "### 同名", "--drop", "--dry-run"]);
  expect(dup.code).toBe(2);
  expect(dup.stderr).not.toContain("rename one first");
  expect(dup.stderr).toContain("--occurrence N");
  const dry = await run(["section", path, "### 同名", "--drop", "--occurrence", "2", "--dry-run"]);
  expect(dry.code).toBe(0);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!;
  expect((await run(["section", path, "### 同名", "--drop", "--occurrence", "2", "--if-unchanged", snapshot])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("### 同名\n\n甲");
  expect(text).not.toContain("乙");
});

// Parked item 9 (T8): the range-end check and the swallowed-heading check
// share one closer rule — a closing `</tag>` ends an HTML block for both.

// Task 11 review: a container still open at the range end must not let the
// range swallow a hidden heading, whatever `</tag>` line ends the range.

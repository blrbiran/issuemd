import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 #214: `section --help` names the 附录 H3 form, and a duplicate H3
// title has a working exit (`--occurrence N`, the same selector labels use)
// instead of "rename one first" with no verb that renames.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round37-section-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
const write = (text: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, text);
  return path;
};

test("section --help describes H3 subsections of 附录", async () => {
  const help = await run(["section", "--help"]);
  expect(help.stdout + help.stderr).toContain("### TITLE");
  expect(help.stdout + help.stderr).toContain("--occurrence");
  expect(help.stdout + help.stderr).not.toContain("--line");
  expect(help.stdout + help.stderr).not.toContain("delete a custom H2 section (preview");
});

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

test("--occurrence must be in range and a positive integer", async () => {
  const path = write(canonical.trimEnd() + "\n\n### 同名\n\n甲\n\n### 同名\n\n乙\n");
  const wrong = await run(["section", path, "### 同名", "--drop", "--occurrence", "3", "--dry-run"]);
  expect(wrong.code).toBe(2);
  expect(wrong.stderr).toMatch(/'### 同名' occurs 2 times \(L\d+, L\d+\); --occurrence 3 is out of range/);
  const bad = await run(["section", path, "### 同名", "--drop", "--occurrence", "x", "--dry-run"]);
  expect(bad.code).toBe(2);
  expect((await run(["section", path, "### 同名", "--drop", "--line", "3", "--dry-run"])).code).toBe(2);
});

// Parked item 9 (T8): the range-end check and the swallowed-heading check
// share one closer rule — a closing `</tag>` ends an HTML block for both.
test("an H3 that ends with a closed HTML block can be dropped", async () => {
  const path = write(canonical.trimEnd() + "\n\n### 旧快照\n\n<div>\n<p>旧</p>\n</div>\n");
  const result = await run(["section", path, "### 旧快照", "--drop", "--dry-run"]);
  expect({ code: result.code, stderr: result.stderr }).toMatchObject({ code: 0 });
  expect(result.stdout).toContain("-</div>");
  // Still open at the end (judged from the masks: a type-6 block such as an
  // unclosed <div> ends at the next blank line, so it is not among these).
  for (const tail of ["<pre>\n旧\n", "<!-- 旧\n", "```\n旧\n"]) {
    const open = write(canonical.trimEnd() + "\n\n### 旧快照\n\n" + tail);
    expect({ tail, code: (await run(["section", open, "### 旧快照", "--drop", "--dry-run"])).code }).toEqual({ tail, code: 3 });
  }
});

// Task 11 review: a container still open at the range end must not let the
// range swallow a hidden heading, whatever `</tag>` line ends the range.
test("an H3 whose open HTML container hides the next heading is refused (exit 3)", async () => {
  for (const tail of [
    "<pre>\nx\n### 下一节\ny\n</div>\n", // type 1: open until </pre>
    "<pre>\nx\n\n### 下一节\n\ny\n</div>\n", // the same with blank lines around the heading
    "<div>\nx\n### 下一节\ny\n</div>\n", // type 6: no blank line before the heading
  ]) {
    const text = canonical.trimEnd() + "\n\n### 旧快照\n\n" + tail;
    for (const mode of ["--drop", "--to-archive"]) {
      const path = write(text);
      const result = await run(["section", path, "### 旧快照", mode, "--dry-run"]);
      expect({ tail, mode, code: result.code }).toEqual({ tail, mode, code: 3 });
      expect(readFileSync(path, "utf8")).toBe(text);
    }
  }
  // A closed fence hiding a heading-shaped line still passes.
  const fenced = write(canonical.trimEnd() + "\n\n### 旧快照\n\n```sh\n# comment\n```\n");
  expect((await run(["section", fenced, "### 旧快照", "--drop", "--dry-run"])).code).toBe(0);
});

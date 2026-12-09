import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 74 Task 9d: six latent Markdown-lexing disagreements found by the S75
// assessment. Each test pins the CommonMark reading every recogniser now shares.

const dir = tempDir("issuemd-round74-lexing-");
let n = 0;
const write = (text: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, text);
  return path;
};
const appendixAt = canonical.indexOf("## 附录");
/** The canonical ledger with `before` inserted directly above `## 附录` and `after` appended. */
const aroundAppendix = (before: string, after = "") =>
  canonical.slice(0, appendixAt) + before + canonical.slice(appendixAt).trimEnd() + "\n" + after;
const codes = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string }[]).map(({ code }) => code);

test("bug 1: a second <!-- on a line that closed a first comment still opens a comment that hides ## 附录", async () => {
  const path = write(aroundAppendix("<!-- note --> draft <!--\n", "-->\n"));
  expect(await codes(path)).toContain("W266");
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain("is hidden inside a fence/comment/HTML block");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 1: a line whose last <!-- is closed opens no comment", async () => {
  const path = write(aroundAppendix("<!-- a --> b <!-- c -->\n\n"));
  expect(await codes(path)).not.toContain("W266");
});

test("bug 2: a block tag closed on its own line still runs to the next blank line and hides ## 附录 below it", async () => {
  const path = write(aroundAppendix("<div>note</div>\n"));
  expect(await codes(path)).toContain("W266");
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain("is hidden inside a fence/comment/HTML block");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 2: a blank line after the same-line block keeps ## 附录 visible", async () => {
  const path = write(aroundAppendix("<div>note</div>\n\n"));
  expect(await codes(path)).not.toContain("W266");
});

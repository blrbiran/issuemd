// Preamble markers (limits, high-water, skipped, expunged) go where their
// reader sees them (dogfood #399): never inside a raw HTML block the blank
// line before the first H2 closes. One rule: preambleInsertionLine.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const withDiv = clean.replace("\n## 怎么用", "\n<div>\nraw block line\n</div>\n\n## 怎么用");
const fixture = writerInDirs(tempDir("issuemd-preamble-"), "l.md", withDiv);
const json = async (...argv: string[]) => JSON.parse((await run([...argv, "--json"])).stdout);

test("#399: limits written after a raw HTML preamble block take effect, and set/set/clear restores the bytes", async () => {
  const file = fixture();
  expect((await json("check", file)).warnings).toEqual([]);
  const original = readFileSync(file);
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 1000, bodyLines: 300, source: "ledger" });
  expect((await run(["limits", file, "--body-lines", "50"])).code).toBe(0);
  expect((await json("check", file)).limits).toMatchObject({ bodyBytes: 1000, bodyLines: 50 });
  expect((await run(["limits", file, "--clear"])).code).toBe(0);
  expect(readFileSync(file)).toEqual(original);
});

test("#399: high-water and skipped markers land outside the block too", async () => {
  const file = fixture();
  expect((await run(["new", file, "--title", "jump", "--id", "23"])).code).toBe(0);
  const text = readFileSync(file, "utf8");
  expect(text).toContain("</div>\n\n<!-- issuemd:high-water: 23 -->\n<!-- issuemd:skipped: 21-22 -->\n## 怎么用");
  expect((await json("check", file)).warnings.map((w: { code: string }) => w.code)).toEqual(["W261"]);
});

test("#468: an apparent limits marker closing a previous comment is not a limit and is not edited", async () => {
  const hidden = "<!-- issuemd:limits: body-bytes=1 body-lines=1 -->";
  const text = clean.replace("\n## 怎么用", `\n> Example <!-- opens here\n${hidden}\n\n## 怎么用`);
  const file = fixture(text);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 20480, bodyLines: 300, source: "default" });
  const cleared = await run(["limits", file, "--clear", "--dry-run"]);
  expect(cleared.code).toBe(0);
  expect(cleared.stdout).toContain("(no changes)");
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`> Example <!-- opens here\n${hidden}\n`);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 1000, bodyLines: 300, source: "ledger" });
});

test("an ordinary preamble keeps the marker before the blank line, as before", async () => {
  const file = writerInDirs(tempDir("issuemd-preamble-plain-"), "l.md", clean)();
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toMatch(/-->\n\n## 怎么用/u);
});

test("a limits-shaped line cannot end a comment from inside a raw block and own the marker", async () => {
  const example = "<div>\n<!--\n</div>\n\n<!-- issuemd:limits: body-bytes=1000 body-lines=20 -->";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  expect((await json("check", file)).limits.source).toBe("default");
  expect((await run(["limits", file, "--clear", "--dry-run"])).stdout).toContain("(no changes)");
});

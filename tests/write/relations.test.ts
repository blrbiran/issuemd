import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { gateCandidate, loadWritable } from "../../src/cli-commit.js";
import { canonical, tempDir, writer } from "../kit.js";

const make = writer(tempDir("issuemd-relations-"));
const begin = "<!-- issuemd:relations:begin v1 -->";
const end = "<!-- issuemd:relations:end -->";
const edge = (from: string, to: string) => `<!-- issuemd:depends-on ${from} ${to} -->`;
const withBlock = (...edges: string[]) => canonical.replace("## 怎么用", [begin, ...edges, end, "", "## 怎么用"].join("\n"));

async function relations(file: string) {
  return JSON.parse((await run(["check", file, "--json"])).stdout).diagnostics.errors.filter(({ code }: { code: string }) => code === "E135");
}

test("a reviewed edge is bound to its exact direction and ordinary writes preserve the block", async () => {
  const file = make(canonical);
  const args = ["relate", file, "2", "--depends-on", "8", "--json"];
  const result = await run([...args, "--dry-run"]);
  expect(result.code).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.diff).toContain(`+${edge("2", "8")}`);
  expect((await run([...args, "--if-unchanged", preview.snapshot])).code).toBe(4);
  expect((await run(["relate", file, "8", "--depends-on", "2", "--if-unchanged", preview.ifUnchanged])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(canonical);
  expect((await run([...args, "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  expect((await run(args)).code).toBe(0);
  expect(JSON.parse((await run(args)).stdout).noChanges).toBe(true);
  expect((await run(["close", file, "2", "--keep-body"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`${begin}\n${edge("2", "8")}\n${end}`);
  expect(await relations(file)).toEqual([]);
  expect((await run([...args, "--remove"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).not.toContain(edge("2", "8"));
});

test("the common write gate cannot silently erase relations", () => {
  const file = make(withBlock(edge("2", "8")));
  const loaded = loadWritable({ argv: [], reads: [] }, file);
  if ("code" in loaded) throw Error(loaded.stderr);
  const candidate = loaded.lines.filter((line) => line !== begin && line !== end && line !== edge("2", "8"));
  const refused = gateCandidate(file, loaded, [], candidate);
  expect(refused).toHaveProperty("code", 3);
});

test("adding a cycle or self edge refuses without changing a byte", async () => {
  const text = withBlock(edge("2", "3"), edge("3", "4"));
  const file = make(text);
  for (const args of [["4", "--depends-on", "2"], ["4", "--depends-on", "4"]]) {
    const rejected = await run(["relate", file, ...args]);
    expect(rejected.code).not.toBe(0);
    expect(rejected.stderr).toMatch(/cycle|self/);
    expect(readFileSync(file, "utf8")).toBe(text);
  }
});

test("removing one cyclic edge repairs that cycle without hiding other errors", async () => {
  const file = make(withBlock(edge("2", "3"), edge("3", "2"), edge("8", "9"), edge("9", "8")));
  const before = await relations(file);
  expect(before).toHaveLength(4);
  expect((await run(["relate", file, "2", "--depends-on", "3", "--remove"])).code).toBe(0);
  const after = await relations(file);
  expect(after).toHaveLength(2);
  expect(after.every(({ message }: { message: string }) => message.includes("8") && message.includes("9"))).toBe(true);
});

test("a missing edge endpoint is reported, and fenced relationship examples are not records", async () => {
  const fenced = canonical.replace("## 怎么用", `\`\`\`md\n${begin}\n${edge("2", "88")}\n${end}\n\`\`\`\n\n## 怎么用`);
  expect(await relations(make(fenced))).toEqual([]);
  const file = make(withBlock(edge("2", "88")));
  expect(await relations(file)).toEqual([expect.objectContaining({ message: expect.stringMatching(/88.*missing/) })]);
  expect((await run(["relate", file, "2", "--depends-on", "88", "--remove"])).code).toBe(0);
  expect(await relations(file)).toEqual([]);
  const duplicated = make(withBlock(edge("2", "3"), edge("2", "3")));
  expect(await relations(duplicated)).toHaveLength(1);
});

test("multiline code cannot become active and an unfinished visible marker is diagnostic", async () => {
  const quoted = canonical.replace("## 怎么用", "示例 `\n" + [begin, edge("2", "8"), end].join("\n") + "\n示例结束 `\n\n## 怎么用");
  const example = make(quoted);
  const view = JSON.parse((await run(["list", example, "--all", "--json", "--relations"])).stdout);
  expect(view.relations).toEqual([]);
  expect(JSON.parse((await run(["relate", example, "2", "--depends-on", "8", "--remove", "--json"])).stdout).noChanges).toBe(true);
  expect(readFileSync(example, "utf8")).toBe(quoted);
  const broken = make(canonical.replace("## 怎么用", "<!-- issuemd:relations:begin v1\n\n## 怎么用"));
  expect(await relations(broken)).toHaveLength(1);
  expect((await run(["list", broken, "--json", "--relations"])).code).toBe(3);
});

// Heading model (2026-12-19): an H2 inside raw HTML is still the first
// section (W292 names it), so the preamble ends before the block that hides
// it, and the relations block is written there, never inside the block.
test("an H2 hidden in raw HTML ends the preamble; relations go before the block", async () => {
  const example = "<div>\n## 示例\n</div>\n\n";
  const file = make(canonical.replace("## 怎么用", `${example}## 怎么用`));
  expect((await run(["relate", file, "2", "--depends-on", "8"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`${begin}\n${edge("2", "8")}\n${end}\n\n${example}## 怎么用`);
  expect(await relations(file)).toEqual([]);
});

test("a retired suffix is independent from its live bare sibling", async () => {
  const source = withBlock(edge("2", "8a")).replace("## 怎么用", "<!-- issuemd:expunged: 8a -->\n\n## 怎么用");
  const file = make(source);
  expect(await relations(file)).toEqual([]);
  const add = await run(["relate", file, "3", "--depends-on", "8a"]);
  expect(add.code).toBe(2);
  expect(add.stderr).toContain("retired");
  expect((await run(["relate", file, "3", "--depends-on", "8"])).code).toBe(0);
  expect((await run(["relate", file, "2", "--depends-on", "8a", "--remove"])).code).toBe(0);
  expect(await relations(file)).toEqual([]);
});

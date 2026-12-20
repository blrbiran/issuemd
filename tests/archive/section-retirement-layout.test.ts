import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadWritable } from "../../src/cli-commit.js";
import * as retirement from "../../src/section-retirement-layout.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";
import * as zhw from "../zh.js";

const fixture = writerInDirs(tempDir("issuemd-retirement-layout-"));
const ref = { key: "s-0123456789ab", sha256: "54480cc5bb9a97a69f4320a5fc0c9136b448c8354bd7cb12fb30e8ce5991478f" };
const head = "  ### 证据 ###  ";
const original = [head, "", "**外移记录**：这一节已完整外移到伴随归档。原来的空白和指针顺序需要保留。", `<!-- issuemd:archived kind=section key=${ref.key} sha256=${ref.sha256.slice(0, 16)} -->`, " \t"];

function opened(text: string) {
  const file = fixture(text);
  const loaded = loadWritable({ argv: [], reads: [], file }, file);
  if ("code" in loaded) throw new Error(loaded.stderr);
  expect(readFileSync(file, "utf8")).toBe(text);
  return loaded;
}

for (const eol of ["\n", "\r\n"] as const) for (const final of [true, false]) {
  test(`a retirement splice round-trips ${JSON.stringify(eol)} with EOF terminated=${final}`, () => {
    const prefix = "﻿" + canonical.trimEnd().replaceAll("\n", eol) + eol + eol;
    const before = prefix + original.join(eol) + (final ? eol : "");
    const loaded = opened(before);
    const start = loaded.lines.indexOf(head);
    const plan = retirement.retireLayout(loaded, { start, end: loaded.lines.length, title: "证据", occurrence: 1, references: [ref] });
    if ("problem" in plan) throw new Error(plan.problem);
    expect(plan.content).toBe(prefix + zhw.retirementSlot(plan.identity) + (final ? eol : ""));
    expect(plan.bytesSaved).toBeGreaterThan(0);
    const current = opened(plan.content);
    const restored = retirement.restoreLayout(current, start, plan.layout, plan.identity);
    if ("problem" in restored) throw new Error(restored.problem);
    expect(restored.content).toBe(before);
  });
}

test("an isolated CR outside the selected bytes refuses retirement", () => {
  const before = canonical.trimEnd().replace("# Demo", "# Demo\rExtra") + "\n\n" + original.join("\n") + "\n";
  const loaded = opened(before);
  const start = loaded.lines.indexOf(head);
  expect(retirement.retireLayout(loaded, { start, end: loaded.lines.length, title: "证据", occurrence: 1, references: [ref] })).toHaveProperty("problem");
});

test("restore validates the selected managed line and preserves surrounding current bytes", () => {
  const before = canonical.trimEnd() + "\n\n" + original.join("\n") + "\n\n### 下一节\n\n内容。\n";
  const loaded = opened(before);
  const start = loaded.lines.indexOf(head);
  const plan = retirement.retireLayout(loaded, { start, end: start + original.length, title: "证据", occurrence: 1, references: [ref] });
  if ("problem" in plan) throw new Error(plan.problem);
  const current = opened(plan.content.replace("### 下一节", "\n### 下一节"));
  expect(retirement.restoreLayout(current, start + 1, plan.layout, plan.identity)).toHaveProperty("problem");
  expect(retirement.restoreLayout(current, start, plan.layout, plan.identity)).toMatchObject({ content: before.replace("### 下一节", "\n### 下一节") });
});

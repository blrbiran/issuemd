import { expect, test } from "bun:test";
import { gateCandidate, loadWritable } from "../../src/cli-commit.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-section-guard-"));
const marker = `### 已退休小节 <!-- issuemd:section-retired:v1 key=s-0123456789ab sha256=${"a".repeat(64)} -->`;
const source = canonical.trimEnd() + `\n\n${marker}\n\n### 仍活跃的章节\n\n原文。\n`;

function guard(text: string, edit: (lines: string[]) => string[]) {
  const path = fixture(text);
  const loaded = loadWritable({ argv: [], reads: [], file: path }, path);
  if ("code" in loaded) throw new Error(loaded.stderr);
  return gateCandidate(path, loaded, [], edit([...loaded.lines]));
}

test("a planned ordinary edit cannot introduce, duplicate, or hide a managed retirement slot", () => {
  for (const result of [
    guard(canonical, (lines) => [...lines, "", marker]),
    guard(source, (lines) => [...lines, "", marker]),
    guard(source, (lines) => lines.map((line) => line === marker ? `\`\`\`\n${marker}\n\`\`\`` : line).flatMap((line) => line.split("\n"))),
    guard(source, (lines) => lines.filter((line) => line !== marker)),
  ]) expect(result).toMatchObject({ code: 3, stderr: expect.stringContaining("retirement slot") });
});

test("an unrelated edit may shift lines but cannot silently change the active slot's structural neighbors", () => {
  const edit = guard(source, (lines) => [...lines.slice(0, 1), "", "A note in the preamble.", ...lines.slice(1)]);
  expect("code" in edit).toBe(false);
  const rename = guard(source, (lines) => lines.map((line) => line === "### 仍活跃的章节" ? "### 修改了小节名称" : line));
  expect(rename).toMatchObject({ code: 3, stderr: expect.stringContaining("retirement slot") });
});

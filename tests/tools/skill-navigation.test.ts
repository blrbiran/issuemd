import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { COMMANDS } from "../../src/cli-help.js";

// Round 46 Task 5 (#296): the skill stays a short entry plus on-demand
// references, navigated by one explicit anchor per command and per exact
// diagnostic code. This suite keeps those links stable: every target anchor
// exists once, every registered command is covered, and every E/W code the
// build can emit has one exact target.

const skillDir = new URL("../../skills/issuemd/", import.meta.url);
const srcDir = new URL("../../src/", import.meta.url);

const skillFiles = (): { name: string; text: string }[] => [
  { name: "SKILL.md", text: readFileSync(new URL("SKILL.md", skillDir), "utf8") },
  ...readdirSync(new URL("references/", skillDir)).filter((name) => name.endsWith(".md")).sort()
    .map((name) => ({ name, text: readFileSync(new URL(`references/${name}`, skillDir), "utf8") })),
];

/** Explicit `<a id="…"></a>` anchors and the text each one introduces. */
const sections = (text: string): Map<string, string> => {
  const found = [...text.matchAll(/<a id="([a-z0-9-]+)"><\/a>/g)];
  return new Map(found.map((match, index) => [
    match[1]!,
    text.slice(match.index! + match[0].length, found[index + 1]?.index ?? text.length),
  ]));
};

/** `file.md#anchor` links inside the skill. */
const anchorLinks = (text: string): { file: string; anchor: string }[] =>
  [...text.matchAll(/\]\(([a-z0-9-]+\.md)#([a-z0-9-]+)\)/g)].map((match) => ({ file: match[1]!, anchor: match[2]! }));

/** Every E/W code literal mentioned in non-test source, including comments. */
const sourceCodes = (): string[] => {
  const codes = new Set<string>();
  // Commands live in subdirectories (round 67: src/commands/), so walk.
  const walk = (dir: URL) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) { walk(new URL(`${entry.name}/`, dir)); continue; }
      if (!entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
      for (const match of readFileSync(new URL(entry.name, dir), "utf8").matchAll(/\b([EW]\d{3})\b/g)) codes.add(match[1]!);
    }
  };
  walk(srcDir);
  return [...codes].sort();
};

const tableRows = (text: string, heading: string): string[] => {
  const start = text.indexOf(`## ${heading}\n`);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + heading.length + 4);
  return rest.split("\n").filter((line) => line.startsWith("|"));
};

test("#296 every anchor link in the skill resolves to one explicit anchor", () => {
  const files = skillFiles();
  for (const { name, text } of files) {
    for (const { file, anchor } of anchorLinks(text)) {
      const target = files.find((candidate) => candidate.name === file);
      if (!target) throw new Error(`${name}: link to missing reference '${file}'`);
      const ids = [...target.text.matchAll(/<a id="([a-z0-9-]+)"><\/a>/g)].map((match) => match[1]);
      if (!ids.includes(anchor)) throw new Error(`${name}: '${file}#${anchor}' has no <a id="${anchor}">`);
      expect(ids.filter((id) => id === anchor)).toHaveLength(1);
    }
  }
});

test("#296 SKILL.md links the navigation index", () => {
  const core = readFileSync(new URL("SKILL.md", skillDir), "utf8");
  expect(core).toContain("[references/navigation.md](references/navigation.md)");
});

test("#296 navigation.md links every registered command to a nonempty section", () => {
  const navigation = readFileSync(new URL("references/navigation.md", skillDir), "utf8");
  const rows = tableRows(navigation, "Commands")
    .map((line) => /^\|\s*`([a-z-]+)`\s*\|\s*\[[^\]]*\]\(([a-z0-9-]+\.md)#([a-z0-9-]+)\)\s*\|[^|]*\|$/.exec(line))
    .filter((match) => match !== null);
  const commands = Object.keys(COMMANDS).sort();
  expect(rows.map((match) => match![1]).sort()).toEqual(commands);
  for (const match of rows) {
    const target = readFileSync(new URL(`references/${match![2]}`, skillDir), "utf8");
    const section = sections(target).get(match![3]);
    expect(section, `${match![2]}#${match![3]} is not an anchor`).toBeDefined();
    expect(section!.trim().length, `${match![2]}#${match![3]} is empty`).toBeGreaterThan(0);
  }
});

test("#296 navigation.md links every source diagnostic code literal exactly once", () => {
  const navigation = readFileSync(new URL("references/navigation.md", skillDir), "utf8");
  const rows = tableRows(navigation, "Diagnostic codes")
    .map((line) => /^\|\s*`([EW]\d{3})`\s*\|\s*[^|]+\|\s*\[[^\]]*\]\(([a-z0-9-]+\.md)#([a-z0-9-]+)\)\s*\|\s*$/.exec(line))
    .filter((match) => match !== null);
  expect(rows.map((match) => match![1]).sort()).toEqual(sourceCodes());
  for (const match of rows) {
    const target = readFileSync(new URL(`references/${match![2]}`, skillDir), "utf8");
    const section = sections(target).get(match![3]);
    expect(section, `${match![2]}#${match![3]} is not an anchor`).toBeDefined();
    expect(section).toContain(match![1]);
  }
});
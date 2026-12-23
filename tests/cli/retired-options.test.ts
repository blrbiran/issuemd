import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

/** Options 0.2.0 removed: the closed record replaced the writes behind them (round 28); section retirement and export files went in round 31. */
const RETIRED: [command: string, option: string, value?: string][] = [
  ["close", "--criteria-to-archive"], ["close", "--criteria-manifest", "m.json"], ["close", "--summary", "auto"],
  ["close", "--notes-to-archive"], ["compact", "--criteria-manifest", "m.json"], ["compact", "--close-notes"],
  ["sync", "--criteria-items"],
  ["section", "--retire"], ["section", "--restore-retired"], ["read", "--retired-section"], ["read", "--orphan-section"],
  ["expunge", "--to", "closed.md"], ["expunge", "--relocate"], ["sync", "--repair-export", "1"], ["find", "--include-expunged"],
];
const dir = tempDir("issuemd-retired-options-");

test.each(RETIRED)("%s %s is an unknown option: exit 2, nothing written", async (command, option, value) => {
  const path = join(dir, `${command}${option}.md`);
  writeFileSync(path, canonical);
  const result = await run([command, path, ...(command === "close" || command === "expunge" ? ["1"] : command === "section" || command === "read" ? ["### X"] : []), option, ...(value ? [value] : []), "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(option);
  expect(readFileSync(path, "utf8")).toBe(canonical);
});

test("no source text or skill page advises a retired option", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const walk = (path: string): string[] => statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => walk(join(path, name))) : [path];
  const names = [...new Set(RETIRED.map(([, option]) => option))].filter((option) => option !== "--summary" && option !== "--to").concat("expunge [^`\\n]*--to");
  const found = ["src", "skills"].flatMap((part) => walk(join(root, part))).flatMap((path) => {
    const text = readFileSync(path, "utf8");
    return names.filter((name) => new RegExp(`${name}(?![\\w-])`, "u").test(text)).map((name) => `${path.slice(root.length)}: ${name}`);
  });
  expect(found).toEqual([]);
});

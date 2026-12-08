import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { tempDir } from "../tests/kit.js";

// #197: a pattern starting with '-' failed with Node's parseArgs message whose
// suggested snippet (`'-- "--file'`) cannot be run as given: '--' has to come
// before every positional, not before the pattern.

const dir = tempDir("issuemd-find-dash-");
let seq = 0;
const fixture = (text: string) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const ledgerWithDash = () => fixture(
  readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8")
    .replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：侧栏固定 240px，cafe update apply --file <tgz>。"),
);

test("the printed command actually runs and finds the match", async () => {
  const path = ledgerWithDash();
  const printed = await run(["find", path, "--file"]);
  const match = /^ {2}issuemd find '(.+?)' -- '(.+?)'$/m.exec(printed.stderr);
  expect(match).not.toBeNull();
  const [, printedPath, printedPattern] = match!;
  // The exact argv the printed command expands to.
  const ok = await run(["find", printedPath!, "--", printedPattern!]);
  expect(ok.code).toBe(0);
  expect(ok.stdout).toContain("--file");
});


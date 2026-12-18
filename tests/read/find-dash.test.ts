import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { tempDir, writer } from "../kit.js";

// #197: a pattern starting with '-' failed with Node's parseArgs message whose
// suggested snippet (`'-- "--file'`) cannot be run as given: '--' has to come
// before every positional, not before the pattern.

const dir = tempDir("issuemd-find-dash-");
const fixture = writer(dir);
const ledgerWithDash = () => fixture(
  readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8")
    .replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：侧栏固定 240px，cafe update apply --file <tgz>。"),
);

test("the printed command actually runs and finds the match", async () => {
  const path = ledgerWithDash();
  const printed = await run(["find", path, "--file"]);
  const match = /^ {2}issuemd find (\S+) -- '(.+?)'$/m.exec(printed.stderr);
  expect(match).not.toBeNull();
  const [, printedPath, printedPattern] = match!;
  // A plain path prints bare, the way the user would type it.
  expect(printedPath).toBe(ledgerArgument(path));
  // The exact argv the printed command expands to (a quoted path, e.g. a Windows temp path, is unquoted the way a shell would).
  const argument = /^'.*'$/su.test(printedPath!) ? printedPath!.slice(1, -1).replaceAll("'\\''", "'") : printedPath!;
  const ok = await run(["find", argument, "--", printedPattern!]);
  expect(ok.code).toBe(0);
  expect(ok.stdout).toContain("--file");
});

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #197: a pattern starting with '-' failed with Node's parseArgs message whose
// suggested snippet (`'-- "--file'`) cannot be run as given: '--' has to come
// before every positional, not before the pattern.

const dir = mkdtempSync(join(tmpdir(), "issuemd-find-dash-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let seq = 0;
const fixture = (text: string) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const ledgerWithDash = () => fixture(
  readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8")
    .replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：侧栏固定 240px，cafe update apply --file <tgz>。"),
);

test("a leading-dash pattern without '--' fails with a runnable command", async () => {
  const path = ledgerWithDash();
  const result = await run(["find", path, "--file"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("put it after FILE and '--'");
  expect(result.stderr).toContain(`-- '--file'`);
  expect(result.stderr).toContain(path);
  // The old, unusable fragment is gone.
  expect(result.stderr).not.toContain(`as in '-- "--file'`);
});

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

test("find --help names the '--' escape", async () => {
  const help = (await run(["find", "--help"])).stdout;
  expect(help).toContain("--");
  expect(help).toContain("leading dash");
});
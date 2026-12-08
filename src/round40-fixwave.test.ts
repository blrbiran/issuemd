import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "./cli.js";
import { archiveWrites } from "../tests/kit.js";

// Round 40 fix wave (whole-branch review): help and the §9 command reference.

test("global --help: --note says close on an open issue needs --status, on one line", async () => {
  const help = (await run(["--help"])).stdout;
  const line = help.split("\n").find((entry) => entry.trimStart().startsWith("--note <TEXT>"));
  expect(line).toBeDefined();
  expect(line).toContain("close on an open issue needs --status");
});

test("docs/spec.md §9 lists exactly the Usage lines of issuemd --help", async () => {
  const help = (await run(["--help"])).stdout;
  const usage = help.split("Usage:\n")[1]!.split("\n\n  issuemd <command> --help")[0]!;
  const helpLines = usage.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("["));
  const spec = readFileSync(new URL("../docs/spec.md", import.meta.url), "utf8");
  const section = spec.slice(spec.indexOf("## 9. 命令参考"));
  const block = section.slice(section.indexOf("```text\n") + 8, section.indexOf("\n```", section.indexOf("```text\n")));
  const specLines = block.split("\n").filter((line) => /^\s+(issuemd|or:)/.test(line));
  expect(specLines).toEqual(helpLines);
});

test("help usage restores --fields LIST|all and the \"### TITLE\" selector; sync --expunged shows its write gate", async () => {
  const help = (await run(["--help"])).stdout;
  expect(help).toContain("[--json [--with-body [--fields LIST|all]]]");
  expect(help).toContain('issuemd section FILE "TITLE"|"### TITLE" (--drop | --to-archive | --from-archive)');
  expect(help).toContain('FILE "TITLE"|"### TITLE" --archived [--occurrence N]');
  expect(help).toContain("--expunged (--dry-run | --if-unchanged S)] [--json]");
});

test("sync --help points both repair modes to the bound preview token", async () => {
  const help = (await run(["sync", "--help"])).stdout;
  const options = help.split("Options:\n")[1]!.split(/^  (?=--)/m);
  for (const flag of ["--expunged", "--archive-lost"]) {
    const description = options.find((option) => option.startsWith(`${flag} `));
    expect(description, flag).toBeDefined();
    expect(description, flag).not.toContain("--if-unchanged <snapshot>");
    expect(description, flag).toContain("ifUnchanged");
    expect(description, flag).toContain("nextCommand");
    expect(description, flag).toContain("S-I");
  }
});

test("every option help line starts its description in the same column", async () => {
  const help = (await run(["--help"])).stdout;
  const options = help.split("Options:\n")[1]!.split("\n\nExit codes")[0]!.split("\n");
  for (const line of options) {
    const head = line.match(/^  (--\S+(?: <[^>]+>)?)( {2,})\S/);
    if (!head || head[1]!.length >= 26) continue; // a flag too long for the column runs into its text
    expect(`${head[1]}${head[2]}|`).toBe(`${head[1]!.padEnd(26)}|`);
  }
});

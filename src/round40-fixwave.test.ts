import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "./cli.js";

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

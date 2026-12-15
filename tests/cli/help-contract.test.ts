import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { COMMANDS } from "../../src/cli-help.js";
import { canonical, tempDir, writer, pinnedDate } from "../kit.js";

pinnedDate("2026-12-15");
const make = writer(tempDir("issuemd-help-contract-"));

test("the top level, command and error views describe the same accepted usage", async () => {
  const all = (await run(["--help"])).stdout;
  for (const [command, spec] of Object.entries(COMMANDS)) {
    const help = await run([command, "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toStartWith(`usage: ${spec.usage}\n`);
    expect(all).toContain(spec.usage);
    for (const flag of spec.options) expect(spec.usage.match(/--[\w-]+/g)).toContain(`--${flag}`);
  }
  const listError = await run(["list", "--dry-run"]);
  expect(listError.code).toBe(2);
  expect(listError.stderr).toContain(`usage: ${COMMANDS.list.usage}`);
  const oneClose = COMMANDS.close.usage.split("\n")[0]!;
  for (const option of ["--archive-patch", "--dry-run", "--if-unchanged"]) expect(oneClose).toContain(option);
  expect(COMMANDS.limits.usage.split("\n")[1]).not.toContain("--dry-run");
});

test("preview stdout stays a diff and stderr's next line agrees with machine JSON", async () => {
  const file = make(canonical);
  const args = ["narrow", file, "2", "--note", "实测记录", "--dry-run"];
  const text = await run(args);
  const json = JSON.parse((await run([...args, "--json"])).stdout);
  expect(text.stdout).toStartWith("--- ");
  expect(text.stdout).not.toContain("next:");
  expect(text.stderr.trimEnd().split("\n").at(-1)).toBe(`next: ${json.nextCommand}`);
  expect((await run(["adopt", "--help"])).stdout).toMatch(/report.*new.*(?:\n[^\n]*)*even with --dry-run/);
});

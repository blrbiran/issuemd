import { expect, test } from "bun:test";
import { spawnSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const make = writer(tempDir("issuemd-cli-write-inputs-"));
const bin = fileURLToPath(new URL("../../.dist-test/bin/issuemd.js", import.meta.url));
const node = process.env.npm_node_execpath ?? "node";

function cli(args: string[], input: string) {
  const result = spawnSync(node, [bin, ...args], { encoding: "utf8", input, timeout: 8_000 });
  if (result.error) throw result.error;
  return { code: result.status, body: JSON.parse(result.stdout), error: result.stderr };
}

function beforeEof(args: string[]) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(node, [bin, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const timeout = setTimeout(() => { child.kill(); reject(new Error("CLI waited for EOF instead of rejecting stdin collision")); }, 3_500);
    child.stdout.setEncoding("utf8").on("data", (value: string) => { output += value; });
    child.stderr.resume();
    child.on("error", (error) => { clearTimeout(timeout); reject(error); });
    // Do not write to or close the pipe: CLI must exit without touching fd 0.
    child.on("close", (code) => { clearTimeout(timeout); resolve({ code, output }); });
  });
}

for (const [verb, options] of [
  ["narrow", ["--criteria-file", "-", "--note-file=-"]],
  ["close", ["--status", "已修", "--keep-body", "--note-file", "-", "--criteria-file=-"]],
] as const) {
  test(`${verb} refuses competing stdin claims before EOF and publishes no command`, async () => {
    const file = make(canonical);
    const result = await beforeEof([verb, file, "2", ...options, "--dry-run", "--json"]);
    expect(result.code).toBe(2);
    const json = JSON.parse(result.output);
    expect(json.ok).toBe(false);
    expect(json.code).toBe(2);
    expect(json.error).toMatch(/--criteria-file.*--note-file.*stdin/s);
    expect(json.nextCommand).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(canonical);
  }, 8_000);
}

test("one stdin and a regular input are reviewed together and commit together", () => {
  const file = make(canonical);
  const note = make("保留本轮复核。\n");
  const args = ["narrow", file, "2", "--note-file", note, "--criteria-file=-", "--json"];
  const input = "1. 保留首项。\n2. 保留次项。\n";
  const preview = cli([...args, "--dry-run"], input);
  expect(preview.code).toBe(0);
  expect(preview.body.diff).toContain("保留本轮复核。");
  expect(preview.body.diff).toContain("+2. 保留次项。");
  expect(cli([...args, "--if-unchanged", preview.body.ifUnchanged], "").code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(canonical);
  expect(cli([...args, "--if-unchanged", preview.body.ifUnchanged], input).code).toBe(0);
  expect(readFileSync(file, "utf8")).toMatch(/保留本轮复核。 .*issuemd:seq 1.*\n\n\*\*验收判据\*\*：\n1\. 保留首项。\n2\. 保留次项。/);
});

test("narrow refuses a supplied blank note, not an omitted note", async () => {
  const file = make(canonical);
  const blank = make("\n\t\n");
  const args = ["narrow", file, "2", "--criteria", "新判据", "--dry-run", "--json"];
  for (const note of [["--note", " "], ["--note-file", blank]]) {
    const result = await run([...args, ...note]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain(note[0]!);
    expect(JSON.parse(result.stdout).nextCommand).toBeUndefined();
  }
  expect((await run(args)).code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

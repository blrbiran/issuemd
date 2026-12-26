import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

// Round 35: one pass over the arguments decides everything about them. What an
// option means never depends on where another option stands (#507), and an
// unattached value reaches the verb that can judge it (#502).

const fixture = writer(tempDir("issuemd-command-line-"), undefined, canonical);

test.each(["status", "priority"])("repeated list --%s means the union wherever the options stand (#507)", async (name) => {
  const file = fixture();
  const flag = `--${name}`;
  const [a, b] = name === "status" ? ["未决", "观察"] : ["P1", "P2"];
  const expected = await run(["list", file, flag, `${a},${b}`]);
  expect(expected.code).toBe(0);
  for (const argv of [
    ["list", file, flag, a!, flag, b!],
    [flag, a!, flag, b!, "list", file],
    [flag, a!, "list", `${flag}=${b}`, file],
    ["list", flag, a!, file, flag, b!, flag, a!],
  ]) expect(await run(argv), argv.join(" ")).toEqual(expected);
  const json = await run(["list", file, "--json", flag, `${a},${b}`]);
  expect(await run(["--json", "list", file, flag, a!, flag, b!])).toEqual(json);
});

test("a single-value option given twice is still refused for every other verb", async () => {
  const file = fixture();
  for (const argv of [["new", file, "--title", "x", "--status", "未决", "--status", "观察"], ["--status", "未决", "--status", "观察", "new", file, "--title", "x"]]) {
    const result = await run([...argv, "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--status is given more than once with different values ('未决', '观察')");
  }
});

test.each([
  [["show", "2", "--label", "现象", "--occurrence", "-1"], "show: --occurrence expects a positive integer, got '-1'"],
  [["new", "--title", "x", "--id", "-1", "--dry-run"], "new: --id expects a positive id like 42 or 393b, got '-1'"],
  [["limits", "--body-bytes", "-1", "--dry-run"], "limits: --body-bytes expects a positive whole number, got '-1'"],
  [["body", "2", "--to-archive", "--keep-latest", "-1", "--dry-run"], "--keep-latest"],
])("a dash value is judged by its verb: %p (#502)", async ([verb, ...rest], message) => {
  const file = fixture();
  const result = await run([verb!, file, ...rest!, "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).error).toContain(message);
  expect(result.stderr).not.toContain("ambiguous");
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

test.each([
  [["new", "--title", "--criteria", "c", "--dry-run"], "new: --title needs a value", "--title='--criteria'"],
  [["show", "2", "--label", "--json"], "show: --label needs a value", "--label='--json'"],
  [["new", "--title", "--", "x"], "new: --title needs a value", "--title='--'"],
  [["new", "--title", "-h"], "new: --title needs a value", "--title='-h'"],
  [["list", "--status"], "list: --status needs a value", undefined],
])("an option left without its value says so: %p", async ([verb, ...rest], message, attached) => {
  const file = fixture();
  const result = await run([verb!, file, ...rest!]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(message);
  if (attached) expect(result.stderr).toContain(attached);
  else expect(result.stderr).not.toContain("=");
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

test("text that starts with one dash is a value; attached text always is", async () => {
  const file = fixture();
  for (const argv of [["--title", "-x marks"], ["--title=--criteria"], ["--title=-x marks"]]) {
    const result = await run(["new", file, ...argv, "--dry-run"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain(argv.at(-1)!.replace("--title=", ""));
  }
});

test("a switch takes no value", async () => {
  const result = await run(["list", fixture(), "--json=1"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("list: --json takes no value");
});

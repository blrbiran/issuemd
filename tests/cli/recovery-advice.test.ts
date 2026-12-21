import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const file = writer(tempDir("issuemd-advice-"))(canonical);

for (const typo of ["--with-bdoy", "--with-bdoy=true"]) {
  test(`a list typo points at the valid option (${typo})`, async () => {
    const argv = ["list", file, typo];
    const text = await run(argv);
    const json = await run([...argv, "--json"]);
    expect(text.code).toBe(2);
    expect(text.stderr).toContain("did you mean '--with-body'?");
    expect(text.stderr).not.toContain("positional argument");
    expect(JSON.parse(json.stdout)).toMatchObject({ command: "list", code: 2, ok: false, error: text.stderr.trimEnd() });
    const corrected = await run(["list", file, "--json", "--with-body"]);
    expect(corrected.code).toBe(0);
    expect(JSON.parse(corrected.stdout).issues[0].body.content).toBeString();
  });
}

for (const [extra, message] of [
  [["--closed"], "--open cannot be combined with --closed"],
  [["--all"], "--open cannot be combined with --all"],
  [["--status", "已修"], "use --closed instead of --open"],
] as const) {
  test(`--open conflicts with a selector for a different table (${extra.join(" ")})`, async () => {
    const failure = await run(["list", file, "--open", ...extra]);
    expect(failure.code).toBe(2);
    expect(failure.stderr).toContain(message);
    expect(failure.stderr).not.toContain("positional argument");
  });
}

test("a consumed --open value is not an unsupported switch", async () => {
  const failure = await run(["list", file, "--status", "--open", "--json"]);
  expect(JSON.parse(failure.stdout).error).toContain("unknown status '--open'");
  expect(failure.stderr).not.toContain("remove --open");
});

test("list treats a dash consumed by --status as a value", async () => {
  const failure = await run(["list", file, "--status", "--", "--open", "--json"]);
  expect(failure.code).toBe(2);
  expect(JSON.parse(failure.stdout).error).toContain("unknown status '--'");
});

test("an explicit delimiter keeps --open positional", async () => {
  const failure = await run(["list", file, "--json", "--", "--open"]);
  expect(failure.code).toBe(2);
  expect(JSON.parse(failure.stdout).error).toContain("usage: issuemd list");
});

test("an option belonging to another verb does not ask for a value it cannot accept", async () => {
  const list = await run(["list", file, "--id"]);
  expect(list.code).toBe(2);
  expect(list.stderr).toContain("--id is not supported by 'list'");
  const find = await run(["find", "--json", "-", "--status"]);
  expect(find.code).toBe(2);
  expect(JSON.parse(find.stdout).error).toContain("issuemd find --json - -- '--status'");
  const legitimate = await run(["list", file, "--status"]);
  expect(legitimate.stderr).toContain("argument missing");
});

test("find does not offer a multiline literal the search command refuses", async () => {
  const result = await run(["find", file, "--title=foo\nbar"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("not supported by 'find'");
  expect(result.stderr).not.toContain("To search for a pattern starting");
});

test("option matching stops on a different verb's flag and on ambiguous guesses", async () => {
  const wrongVerb = await run(["list", file, "--strict"]);
  expect(wrongVerb.stderr).toContain("not supported by 'list'");
  for (const args of [["--with-bdoy", "--clsoed"], ["-zz"], ["--with-bdoy", "--", "--open"]]) {
    const failure = await run(["list", file, ...args]);
    expect(failure.code).toBe(2);
    expect(failure.stderr).not.toContain("remove --open");
    if (args.length < 3) expect(failure.stderr).not.toContain("did you mean");
  }
});

test("find with an existing pattern suggests the option and never rewrites the search", async () => {
  const result = await run(["find", file, "needle", "--positons"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("did you mean '--positions'?");
  expect(result.stderr).not.toContain("To search for a pattern starting");
  expect((await run(["find", file, "needle", "--archived"])).stderr).toContain("not supported by 'find'");
});

test("find refuses an unrelated unknown option without advising a new search", async () => {
  const result = await run(["find", file, "needle", "--bogus", "--json"]);
  expect(result.code).toBe(2);
  const { error } = JSON.parse(result.stdout);
  expect(error).toContain("Unknown option '--bogus'");
  expect(error).toContain("issuemd find --help");
  expect(error).not.toContain("positional argument");
  expect(error).not.toContain("To search for a pattern starting");
});

for (const pattern of ["--file", "--archived"]) {
  test(`find keeps stdin and JSON when a dash pattern is missing (${pattern})`, async () => {
    const result = await run(["find", "--json", "-", pattern]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain(`issuemd find --json - -- '${pattern}'`);
  });
}

test("an explicitly delimited dash pattern is not parsed as a flag", async () => {
  const result = await run(["find", file, "--", "--positons"]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("did you mean");
});

test("new still recommends stdin for the known inline body mistake", async () => {
  const result = await run(["new", file, "--title", "Issue", "--body", "draft", "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).error).toContain("--body-file PATH|-");
  const value = await run(["new", file, "--title=--body", "--dry-run"]);
  expect(value.code).toBe(0);
});

for (const flags of [["--fields", "id,title"], ["--with-body", "--fields=title,labelBlocks"]]) {
  test(`list names the implicit fields without losing requested details (${flags.join(" ")})`, async () => {
    const result = await run(["list", file, "--json", ...flags]);
    expect(result.code).toBe(2);
    const error = JSON.parse(result.stdout).error;
    expect(error).toContain("id");
    expect(error).toContain("summary (not title)");
    expect(error).toContain(flags.includes("--with-body") ? "keep --fields labelBlocks" : "omit --fields");
  });
}

test("optional list fields are suggested only on a close match", async () => {
  const argv = ["list", file, "--json", "--with-body", "--fields"];
  expect((await run([...argv, "labelBlokcs"])).stderr).toContain("did you mean 'labelBlocks'?");
  const unknown = await run([...argv, "nope"]);
  expect(unknown.stderr).toContain("choose from labels, labelBlocks, criteriaBlocks, preamble, bodyText, all");
  expect(unknown.stderr).not.toContain("did you mean");
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

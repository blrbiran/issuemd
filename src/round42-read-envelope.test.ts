import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./cli.js";

const canonical = fileURLToPath(new URL("../fixtures/canonical-clean.md", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "issuemd-read-envelope-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const missing = join(root, "missing.md");
const broken = join(root, "broken.md");
writeFileSync(broken, "# Plain text\n");

for (const [command, ...args] of [["counts"], ["find", "登录"], ["check"], ["show", "2"]]) {
  const refusals = [
    { name: "missing file", argv: [command, missing, ...args], code: 2, error: "not found" },
    { name: "unknown option", argv: [command, canonical, ...args, "--bogus"], code: 2, error: "Unknown option" },
  ];
  if (command !== "check") {
    refusals.push({ name: "E120", argv: [command, broken, ...args], code: 3, error: "E120" });
  }
  for (const { name, argv, code, error } of refusals) {
    test(`${command} --json prints an envelope for ${name}`, async () => {
      const text = await run(argv);
      expect(text.code).toBe(code);
      expect(text.stdout).toBe("");
      expect(text.stderr).toContain(error);
      const result = await run([...argv, "--json"]);
      expect(result.code).toBe(code);
      expect(result.stderr).toBe(text.stderr);
      expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: result.code, command, error: text.stderr.trimEnd() });
    });
  }
}

test("check --json keeps the full diagnostic view on E120", async () => {
  const result = await run(["check", broken, "--json"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: false,
    file: broken,
    snapshot: expect.stringMatching(/^[a-f0-9]{16}$/),
    errors: [expect.objectContaining({ code: "E120" })],
  });
});

test("a globally recognized option still needs to be declared by the read command", async () => {
  const result = await run(["counts", canonical, "--json", "--strict"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--strict is not supported");
  expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: 2, command: "counts", error: result.stderr.trimEnd() });
  const read = await run(["read", canonical, "附录", "--json", "--bogus"]);
  expect(read.code).toBe(2);
  expect(read.stdout).toBe("");
});

test("a command spelled as an option value does not select a JSON envelope", async () => {
  const result = await run(["--title", "counts", "bogus", "--json", "--bogus"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Unknown option '--bogus'");
});

for (const filter of [["--status", "观察"], ["--status=观察"]]) {
  test(`a parse failure finds list after ${filter.join(" ")}`, async () => {
    const result = await run([...filter, "list", canonical, "--json", "--bogus"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Unknown option '--bogus'");
    expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: 2, command: "list", error: result.stderr.trimEnd() });
  });
}

for (const flag of ["--help", "-h", "--version"]) {
  test(`list ${flag} with an unknown option keeps stderr-only output`, async () => {
    const result = await run(["list", flag, "--json", "--bogus"]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown option '--bogus'");
  });
}

for (const flag of ["--help", "-h", "--version"]) {
  test(`a write command's ${flag} parse failure keeps its JSON envelope`, async () => {
    for (const argv of [["new", canonical, "--title", "t"], ["close", canonical, "2"]]) {
      const result = await run([...argv, flag, "--json", "--bogus"]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Unknown option '--bogus'");
      expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: 2, command: argv[0], error: result.stderr.trimEnd() });
    }
  });
}

test("a --json token used as an option value does not select a JSON envelope", async () => {
  const result = await run(["counts", canonical, "--title", "--json", "--bogus"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
});

test("a bare -- terminates option scanning even after a string option", async () => {
  const result = await run(["--title", "--", "counts", canonical, "--json"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("--title");
});

test("list treats --json after the delimiter as an extra positional", async () => {
  const result = await run(["list", canonical, "--", "--json"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toStartWith("usage: issuemd list");
});

test("list with no file keeps its usage error byte for byte in text and JSON", async () => {
  // Captured from fdb10eb before --ids-only was introduced.
  const usage = "usage: issuemd list    FILE [--status S] [--priority P] [--closed | --all] [--expand] [--json [--with-body [--fields LIST|all]]]";
  const stderr = usage + "\n";
  expect(await run(["list"])).toEqual({ code: 2, stdout: "", stderr });
  expect(await run(["list", "--json"])).toEqual({
    code: 2,
    stdout: `{"ok":false,"code":2,"command":"list","error":"${usage}"}\n`,
    stderr,
  });
});

test("list keeps the bytes of its existing failure envelope", async () => {
  const result = await run(["list", canonical, "--all", "--closed", "--json"]);
  expect(result).toEqual({
    code: 2,
    stdout: '{"ok":false,"code":2,"command":"list","error":"issuemd list: --all lists both tables; drop --closed"}\n',
    stderr: "issuemd list: --all lists both tables; drop --closed\n",
  });
});

test("show keeps the bytes of its id-miss envelope and text output", async () => {
  const snapshot = createHash("sha256").update(readFileSync(canonical)).digest("hex").slice(0, 16);
  const result = await run(["show", canonical, "9999", "--json"]);
  expect(result.code).toBe(1);
  expect(result.stderr).toBe("issuemd show: no such issue: 9999\n");
  expect(result.stdout).toBe(`{"ok":false,"code":1,"command":"show","id":"9999","error":"issuemd show: no such issue: 9999","snapshot":"${snapshot}"}\n`);
  expect(await run(["show", canonical, "9999"])).toEqual({ code: 1, stdout: "(no such issue: 9999)\n", stderr: "" });
});


test("limits --id is a read command for help parse failures", async () => {
  const result = await run(["limits", canonical, "--id", "2", "--help", "--json", "--bogus"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Unknown option '--bogus'");
});

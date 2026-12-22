import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import * as help from "../../src/cli-help.js";
import { archiveWrites, tempDir } from "../kit.js";

const canonical = fileURLToPath(new URL("../../fixtures/canonical-clean.md", import.meta.url));
const root = tempDir("issuemd-read-envelope-");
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

test("a globally recognized option still needs to be declared by the read command", async () => {
  const result = await run(["counts", canonical, "--json", "--strict"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--strict is not supported");
  expect(JSON.parse(result.stdout)).toEqual({ ok: false, code: 2, command: "counts", error: result.stderr.trimEnd() });
  const read = await run(["read", canonical, "附录", "--json", "--bogus"]);
  expect(read.code).toBe(2);
  expect(JSON.parse(read.stdout)).toEqual({ ok: false, code: 2, command: "read", error: read.stderr.trimEnd() });
  const normalRead = await run(["read", canonical, "附录", "--json"]);
  expect(normalRead.code).toBe(2);
  expect(normalRead.stderr).toContain("--json applies to --orphan-section");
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

test("list keeps the bytes of its existing failure envelope", async () => {
  const result = await run(["list", canonical, "--all", "--closed", "--json"]);
  expect(result).toEqual({
    code: 2,
    stdout: '{"ok":false,"code":2,"command":"list","error":"issuemd list: --all lists both tables; drop --closed"}\n',
    stderr: "issuemd list: --all lists both tables; drop --closed\n",
  });
  expect((await run(["list", canonical, "--all", "--closed"])).code).toBe(2);
});

test("show keeps the bytes of its id-miss envelope and text output", async () => {
  const snapshot = createHash("sha256").update(readFileSync(canonical)).digest("hex").slice(0, 16);
  const result = await run(["show", canonical, "9999", "--json"]);
  expect(result.code).toBe(1);
  expect(result.stderr).toBe("issuemd show: no such issue: 9999\n");
  expect(result.stdout).toBe(`{"ok":false,"code":1,"command":"show","id":"9999","error":"issuemd show: no such issue: 9999","snapshot":"${snapshot}"}\n`);
  expect(await run(["show", canonical, "9999"])).toEqual({ code: 1, stdout: "(no such issue: 9999)\n", stderr: "" });
});


test("show label occurrence overflow keeps the physical snapshot and selector fields", async () => {
  const raw = readFileSync(canonical);
  const snapshot = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  const result = await run(["show", canonical, "2", "--label", "现象", "--occurrence", "2", "--json"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("out of range");
  expect(result.stderr).toContain("L");
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: false, code: 2, command: "show", id: "2", label: "现象", snapshot,
  });
});

test.skipIf(!archiveWrites)("show archived label occurrence overflow keeps the physical snapshot and selector fields", async () => {
  const file = join(root, "archived-overflow.md");
  writeFileSync(file, readFileSync(canonical));
  expect((await run(["close", file, "2", "--status", "已修", "--criteria-from-body", "--note", "n1"])).code).toBe(0);
  const raw = readFileSync(file);
  const snapshot = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  const result = await run(["show", file, "2", "--label", "现象", "--archived", "--occurrence", "99", "--json"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("out of range");
  expect(result.stderr).toContain("archived-overflow.archive.md");
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: false, code: 2, command: "show", id: "2", label: "现象", snapshot,
  });
});

test("read snapshots hash the original bytes, not replacement characters", async () => {
  const file = join(root, "malformed.md");
  const raw = Buffer.concat([readFileSync(canonical), Buffer.from([0x0a, 0xff, 0x0a])]);
  writeFileSync(file, raw);
  const snapshot = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  for (const [verb, ...args] of [["list"], ["counts"], ["check"], ["find", "Issue"], ["show", "2"]]) {
    const result = await run([verb!, file, ...args, "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).snapshot).toBe(snapshot);
  }
});

test("dispatch resolves the command table's output mode including conditional limits and unlock", () => {
  expect(typeof help.commandMode).toBe("function");
  expect(help.commandMode("limits")).toBe("write");
  expect(help.commandMode("limits", true)).toBe("read");
  expect(help.commandMode("show")).toBe("read");
  expect(help.commandMode("unlock")).toBe("standalone");
  expect(help.commandMode("toString")).toBeUndefined();
});

test("a preview-gate refusal does not add the id that a dispatched failure gets", async () => {
  const [before, after] = await Promise.all([
    run(["close", canonical, "9999", "--json", "--if-unchanged", "wrong"]),
    run(["close", canonical, "9999", "--json"]),
  ]);
  expect(before.code).toBe(2);
  expect(before.stdout).toBe(JSON.stringify({ ok: false, code: 2, command: "close", error: before.stderr.trimEnd() }) + "\n");
  expect(after.code).toBe(1);
  expect(after.stdout).toBe(JSON.stringify({ ok: false, code: 1, command: "close", error: after.stderr.trimEnd(), id: "9999" }) + "\n");
});

test("limits --id is a read command for help parse failures", async () => {
  const result = await run(["limits", canonical, "--id", "2", "--help", "--json", "--bogus"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Unknown option '--bogus'");
});

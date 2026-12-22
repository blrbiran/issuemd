import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, writerInDirs } from "../kit.js";

const starter = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-text-input-bytes-"), "ledger.md", starter);

test.each([
  ["new", ["--title", "UTF-8 regression"], "body-file"],
  ["body", ["2", "--append"], "body-file"],
  ["body", ["2"], "body-file"],
  ["criteria", ["2"], "criteria-file"],
  ["narrow", ["2"], "note-file"],
  ["narrow", ["2"], "criteria-file"],
  ["close", ["2"], "note-file"],
] as const)("%s rejects invalid bytes from --%s before proposing a write", async (verb, args, flag) => {
  const file = fixture();
  const input = join(dirname(file), "input.md");
  for (const bytes of [[0xff], [0xe4, 0xb8]]) {
    writeFileSync(input, Buffer.from(bytes));
    const result = await run([verb, file, ...args, `--${flag}`, input, "--dry-run", "--json"]);
    const view = JSON.parse(result.stdout);
    expect(result.code, result.stderr).toBe(2);
    expect(view).toMatchObject({ ok: false, error: expect.stringContaining(`--${flag} as UTF-8`) });
    expect(view.nextCommand).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(starter);
  }
});

test("close distinguishes missing and directory note inputs from invalid UTF-8", async () => {
  const file = fixture();
  for (const [path, error] of [[join(dirname(file), "missing.md"), "ENOENT"], [dirname(file), "EISDIR"]] as const) {
    const result = await run(["close", file, "2", "--note-file", path, "--dry-run", "--json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--note-file");
    expect(result.stderr).toContain(error);
    expect(result.stderr).not.toContain("as UTF-8");
    expect(readFileSync(file, "utf8")).toBe(starter);
  }
});

test("valid UTF-8 may deliberately contain the replacement character", async () => {
  const file = fixture();
  const body = join(dirname(file), "input.md");
  writeFileSync(body, "\uFEFFordinary U+FFFD: �\r\n");
  const result = await run(["new", file, "--title", "UTF-8 control", "--body-file", body, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).diff).toContain("ordinary U+FFFD: �");
});

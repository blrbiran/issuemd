import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";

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

test("stdin preserves invalid byte evidence until the body validator rejects it", () => {
  const file = fixture();
  const result = Bun.spawnSync([process.execPath, "run", "bin/issuemd.ts", "new", file, "--title", "Bad stdin", "--body-file", "-", "--dry-run", "--json"], {
    stdin: Buffer.from([0xff]),
  });
  expect(result.exitCode).toBe(2);
  const preview = JSON.parse(result.stdout.toString("utf8"));
  expect(preview.error).toContain("--body-file as UTF-8");
  expect(preview.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(starter);
});

test("an input changed to malformed bytes invalidates a previously valid exact preview", async () => {
  const file = fixture();
  const body = join(dirname(file), "input.md");
  writeFileSync(body, "valid text\n");
  const args = ["new", file, "--title", "Changed input", "--body-file", body, "--json"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = JSON.parse(preview.stdout).ifUnchanged;
  expect(typeof token).toBe("string");
  writeFileSync(body, Buffer.from([0xff]));
  const applied = await run([...args, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("inputs changed since the preview");
  expect(readFileSync(file, "utf8")).toBe(starter);
});

test.skipIf(!archiveWrites)("a reviewed new with an archive detects a criteria-file change before decoding it", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--criteria-from-body"])).code).toBe(0);
  const source = readFileSync(file);
  const criteria = join(dirname(file), "criteria.md");
  writeFileSync(criteria, "- original criterion\n");
  const args = ["new", file, "--title", "Changed criteria", "--criteria-file", criteria, "--json"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  writeFileSync(criteria, Buffer.from([0xff]));
  const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code, applied.stderr).toBe(4);
  expect(applied.stderr).toContain("inputs changed since the preview");
  expect(readFileSync(file)).toEqual(source);
});

test("ordinary application also refuses malformed text without creating a ledger", async () => {
  const existing = fixture();
  const ledger = join(dirname(existing), "new-ledger.md");
  const body = join(dirname(existing), "body.md");
  writeFileSync(body, Buffer.from([0xff]));
  const result = await run(["new", ledger, "--create", "--title", "Bad bytes", "--body-file", body, "--json"]);
  expect(result.code, result.stderr).toBe(2);
  expect(JSON.parse(result.stdout).error).toContain("--body-file as UTF-8");
  expect(existsSync(ledger)).toBe(false);
});

test("valid UTF-8 may deliberately contain the replacement character", async () => {
  const file = fixture();
  const body = join(dirname(file), "input.md");
  writeFileSync(body, "\uFEFFordinary U+FFFD: �\r\n");
  const result = await run(["new", file, "--title", "UTF-8 control", "--body-file", body, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).diff).toContain("ordinary U+FFFD: �");
});

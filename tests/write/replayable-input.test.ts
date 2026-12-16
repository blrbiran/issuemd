import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-replayable-input-"));
const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));

function exec(argv: string[], inherited?: string) {
  const fd = inherited === undefined ? undefined : openSync(inherited, "r");
  try {
    return spawnSync(process.execPath, [bin, ...argv], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe", fd ?? "ignore"],
    });
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

test.skipIf(process.platform === "win32")("a descriptor backed by a regular file does not leak into a replay command", () => {
  const file = fixture(canonical);
  const note = `${file}.note.md`;
  const other = `${file}.other.md`;
  const original = readFileSync(file);
  writeFileSync(note, "新的复核结果。\n");
  writeFileSync(other, "另一份复核结果。\n");
  const args = ["body", file, "3", "--append", "--body-file"];
  const result = exec([...args, "/dev/fd/3", "--dry-run", "--json"], note);
  expect(result.status).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.nextCommand).toBeUndefined();
  expect(preview.unreplayable).toEqual({
    sources: [{ flag: "--body-file", path: "/dev/fd/3" }],
    recovery: "replace-with-regular-files",
  });
  expect(preview.report).toContain("same bytes");
  expect(preview.ifUnchanged).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}/);
  const text = exec([...args, "/dev/fd/3", "--dry-run"], note);
  expect(text.stderr).not.toMatch(/^next:/m);
  expect(text.stderr).toContain("/dev/fd/3");
  expect(exec([...args, other, "--if-unchanged", preview.ifUnchanged]).status).toBe(4);
  expect(readFileSync(file)).toEqual(original);
  expect(exec([...args, note, "--if-unchanged", preview.ifUnchanged]).status).toBe(0);
});

test.skipIf(process.platform === "win32")("descriptor paths through a symlink and dot-dot are still one-shot", () => {
  const file = fixture(canonical);
  const note = `${file}.note.md`;
  const alias = join(file, "../root-link");
  writeFileSync(note, "新的复核结果。\n");
  // Resolve the symlink before `..` without walking out of the /dev/fd
  // mount: macOS can return ENOENT for /dev/fd/../fd/3 with fd 3 still open.
  symlinkSync("/", alias);
  const path = `${alias}/../dev/fd/3`;
  const result = exec(["body", file, "3", "--append", "--body-file", path, "--dry-run", "--json"], note);
  expect(result.status, result.stderr || result.stdout).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.nextCommand).toBeUndefined();
  expect(preview.unreplayable).toEqual({
    sources: [{ flag: "--body-file", path }],
    recovery: "replace-with-regular-files",
  });
});

test.skipIf(process.platform === "win32")("a regular-file symlink keeps its ordinary preview command", () => {
  const file = fixture(canonical);
  const note = `${file}.note.md`;
  const alias = join(file, "../review-link.md");
  writeFileSync(note, "新的复核结果。\n");
  symlinkSync(note, alias);
  const result = exec(["body", file, "3", "--append", "--body-file", alias, "--dry-run", "--json"]);
  expect(result.status).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.nextCommand).toContain(alias);
  expect(preview.unreplayable).toBeUndefined();
});

test.skipIf(process.platform === "win32")("single close with a descriptor keeps the same-byte S-I even when the plan binds a criteria path", () => {
  const file = fixture(canonical);
  const criteria = `${file}.criteria.md`;
  writeFileSync(criteria, "Preserve the original rows.\n");
  const args = ["close", file, "3", "--status", "已修", "--keep-body", "--note", "verified", "--criteria-file"];
  const result = exec([...args, "/dev/fd/3", "--dry-run", "--json"], criteria);
  expect(result.status).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.plan).toBeString();
  expect(preview.nextCommand).toBeUndefined();
  expect(preview.report).toContain("--if-unchanged");
  expect(exec([...args, criteria, "--if-unchanged", preview.ifUnchanged]).status).toBe(0);
});

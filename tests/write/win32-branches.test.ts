import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { readDocument, writeAtomically } from "../../src/io.js";
import { createLockFile } from "../../src/lock.js";
import { tempDir } from "../kit.js";

// Round 74: the Windows-only branches key on the real process.platform, so
// the win32 simulation (ISSUEMD_TEST_PLATFORM) never reaches them. These
// tests set process.platform to "win32" for one call, on any OS, for the
// parts of those branches that do not depend on Windows' own file semantics.

const dir = tempDir("issuemd-win32-branches-");
let seq = 0;
const fresh = () => {
  const at = join(dir, String(++seq));
  fs.mkdirSync(at);
  return at;
};
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
function asWin32<T>(body: () => T): T {
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    return body();
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
}
afterEach(() => Object.defineProperty(process, "platform", platform));

test("win32 lock create: anything at the name is taken, nothing is made at a link's target, a free name is created once", () => {
  const at = fresh();
  fs.symlinkSync(join(at, "nowhere"), join(at, "link"));
  fs.mkdirSync(join(at, "dir"));
  expect(asWin32(() => createLockFile(join(at, "link")))).toEqual({ taken: true });
  expect(fs.existsSync(join(at, "nowhere"))).toBe(false);
  expect(asWin32(() => createLockFile(join(at, "dir")))).toEqual({ taken: true });
  const made = asWin32(() => createLockFile(join(at, "free")));
  expect("fd" in made).toBe(true);
  if ("fd" in made) fs.closeSync(made.fd);
  expect(fs.lstatSync(join(at, "free")).isFile()).toBe(true);
  expect(asWin32(() => createLockFile(join(at, "free")))).toEqual({ taken: true });
});

/** writeAtomically with the first rename refused (EPERM, as when another process holds the ledger), after `meanwhile` ran. */
function refusedOnce(meanwhile: (path: string) => void) {
  const at = fresh();
  const path = join(at, "x.md");
  fs.writeFileSync(path, "# T\n");
  const expected = readDocument(path).stat;
  const rename = fs.renameSync;
  let calls = 0;
  const spy = spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
    if (++calls === 1) {
      meanwhile(path);
      throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
    }
    return rename(from, to);
  }) as typeof fs.renameSync);
  try {
    const result = asWin32(() => writeAtomically(path, "# U\n", expected));
    return { result, calls, text: fs.readFileSync(path, "utf8"), left: fs.readdirSync(at).filter((name) => name !== "x.md") };
  } finally {
    spy.mockRestore();
  }
}

test("win32 rename retry: a transient refusal is retried and the write lands", () => {
  expect(refusedOnce(() => {})).toEqual({ result: { ok: true }, calls: 2, text: "# U\n", left: [] });
});

test("win32 rename retry: a transient sharing refusal during content verification is retried", () => {
  const path = join(fresh(), "shared.md");
  fs.writeFileSync(path, "# Before\n");
  const expected = readDocument(path).stat;
  const original = fs.openSync;
  let reads = 0;
  const spy = spyOn(fs, "openSync").mockImplementation(((file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    if (file === path && ++reads === 1) throw Object.assign(new Error("sharing violation"), { code: "EBUSY" });
    return original(file, flags, mode);
  }) as typeof fs.openSync);
  try {
    expect(asWin32(() => writeAtomically(path, "# After\n", expected))).toEqual({ ok: true });
    expect(reads).toBe(2);
    expect(fs.readFileSync(path, "utf8")).toBe("# After\n");
  } finally { spy.mockRestore(); }
});

test("win32 rename retry: a ledger saved by someone else meanwhile is stale, never overwritten", () => {
  expect(refusedOnce((path) => fs.appendFileSync(path, "an editor's save\n"))).toEqual({
    result: { ok: false, stale: true }, calls: 1, text: "# T\nan editor's save\n", left: [],
  });
});

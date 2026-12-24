/**
 * `new` starts a ledger (first-run spec §3): an empty file is laid out from the
 * starter — English (TEMPLATE.md), or Chinese for Chinese input (round 10); a missing file needs --create, is planned on a virtual
 * empty source in preview and apply alike, and is created only at commit.
 */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { printedToken, skipOnWin32, tempDir, WIN32, zhStarter } from "../kit.js";

const dir = tempDir("issuemd-first-run-");
const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
let counter = 0;
const fresh = (name = `l-${counter++}.md`) => join(dir, name);
const text = (path: string) => readFileSync(path, "utf8");

test("an empty file is laid out from the template with the new issue", async () => {
  for (const initial of ["", "\n \n"]) {
    const path = fresh();
    writeFileSync(path, initial);
    const preview = await run(["new", path, "--title", "第一条", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("+## 索引");
    expect(preview.stdout).toContain("+### Issue 1: 第一条");
    expect(preview.stderr).toContain("laid out a new ledger (the Chinese starter, from the Chinese status word, body label, title or criterion)");
    expect(text(path)).toBe(initial);
    const applied = await run(["new", path, "--title", "第一条"]);
    expect(applied.code).toBe(0);
    expect(applied.stdout.trim()).toBe("1");
    expect(applied.stderr).toContain("rename its '<项目名>' title");
    const out = text(path);
    expect(out).toContain(zhStarter.slice(zhStarter.indexOf("## 怎么用"), zhStarter.indexOf("## 索引")));
    expect(out).toContain("| 1 | 未决 | P2 | 第一条 |");
    expect(out.endsWith("\n")).toBe(true);
    expect((await run(["check", path])).code).toBe(0);
  }
});

test("other verbs keep E120 on an empty file", async () => {
  const path = fresh();
  writeFileSync(path, "");
  expect((await run(["status", path, "1", "Fixed"])).code).toBe(3);
  expect(text(path)).toBe("");
});

test("an empty ledger with a live archive companion is refused as probably truncated", async () => {
  const path = fresh("trunc.md");
  writeFileSync(path, "");
  writeFileSync(join(dir, "trunc.archive.md"), "# trunc.md 归档\n");
  const result = await run(["new", path, "--title", "x"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("probably truncated");
  expect(text(path)).toBe("");
  const created = await run(["new", fresh("trunc2.md"), "--title", "x", "--create"]);
  expect(created.code).toBe(0);
  writeFileSync(join(dir, "gone.archive.md"), "# gone.md 归档\n");
  const missing = await run(["new", fresh("gone.md"), "--title", "x", "--create"]);
  expect(missing.code).toBe(3);
  expect(existsSync(join(dir, "gone.md"))).toBe(false);
});

test("a missing file is refused without --create, with the same command plus --create as the next step", async () => {
  const path = fresh();
  const result = await run(["new", path, "--title", "第一条"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--create");
  expect(result.stderr).toMatch(/next: issuemd new .* --title '?第一条'? --create\n/);
  expect(result.stderr).not.toContain("node -e");
  expect(existsSync(path)).toBe(false);
});

test("--create: the preview creates nothing, its token applies, and the file is created at commit", async () => {
  const path = fresh();
  const preview = await run(["new", path, "--title", "第一条", "--create", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+# <项目名> Issue 台账");
  expect(existsSync(path)).toBe(false);
  const applied = await run(["new", path, "--title", "第一条", "--create", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(text(path)).toContain("### Issue 1: 第一条");
  expect((await run(["check", path])).code).toBe(0);
  // On an existing file --create changes nothing.
  const again = await run(["new", path, "--title", "第二条", "--create"]);
  expect(again.code).toBe(0);
  expect(again.stdout.trim()).toBe("2");
});

test.skipIf(skipOnWin32(WIN32.posixModes))("--create through a symlinked parent directory: the token still applies", async () => {
  const real = join(dir, `real-${counter++}`);
  mkdirSync(real);
  const link = join(dir, `link-${counter++}`);
  symlinkSync(real, link);
  const path = join(link, "ledger.md");
  const preview = await run(["new", path, "--title", "x", "--create", "--dry-run"]);
  const applied = await run(["new", path, "--title", "x", "--create", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(existsSync(join(real, "ledger.md"))).toBe(true);
});

test("--create leaves nothing behind when the write is refused, and never creates directories", async () => {
  const path = fresh();
  const bad = await run(["new", path, "--title", "x", "--status", "nonsense", "--create"]);
  expect(bad.code).not.toBe(0);
  expect(existsSync(path)).toBe(false);
  const nested = join(dir, "no-such-dir", "ledger.md");
  const result = await run(["new", nested, "--title", "x", "--create"]);
  expect(result.code).toBe(2);
  expect(existsSync(join(dir, "no-such-dir"))).toBe(false);
});

test.skipIf(skipOnWin32(WIN32.posixModes))("--create refuses a dangling symlink", async () => {
  const path = fresh();
  symlinkSync(join(dir, "nowhere.md"), path);
  const result = await run(["new", path, "--title", "x", "--create"]);
  expect(result.code).toBe(2);
  expect(existsSync(join(dir, "nowhere.md"))).toBe(false);
});

test.skipIf(skipOnWin32(WIN32.manifest))("new --from-manifest lays out an empty file, and its plan token applies", async () => {
  const path = fresh();
  writeFileSync(path, "");
  const manifest = join(dir, `m-${counter++}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ title: "甲" }, { title: "乙" }] }));
  const preview = await run(["new", path, "--from-manifest", manifest, "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = /plan: (\S+)/.exec(preview.stderr)![1]!;
  const applied = await run(["new", path, "--from-manifest", manifest, "--if-plan", plan]);
  expect(applied.code).toBe(0);
  expect(text(path)).toContain("### Issue 2: 乙");
  expect((await run(["check", path])).code).toBe(0);
});

test("new never lays a ledger out at an archive or lock name (code review I1)", async () => {
  writeFileSync(fresh("x.md"), template);
  for (const name of ["x.archive.md", ".x.md.issuemd-lock"]) {
    const result = await run(["new", join(dir, name), "--title", "b", "--create"]);
    expect(result.code).toBe(2);
    expect(existsSync(join(dir, name))).toBe(false);
  }
  writeFileSync(fresh("y.archive.md"), "");
  expect((await run(["new", join(dir, "y.archive.md"), "--title", "b"])).code).toBe(2);
});

test("--create prints no archive warning for the ledger it is about to create (code review I2)", async () => {
  const path = fresh();
  const preview = await run(["new", path, "--title", "x", "--create", "--dry-run"]);
  const applied = await run(["new", path, "--title", "x", "--create"]);
  expect(preview.stderr + applied.stderr).not.toContain("warning: the archive");
});

test("a file created between the --create preview and its apply is never overwritten (E130)", async () => {
  const path = fresh();
  const preview = await run(["new", path, "--title", "x", "--create", "--dry-run"]);
  writeFileSync(path, "someone else's bytes\n");
  const applied = await run(["new", path, "--title", "x", "--create", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(4);
  expect(text(path)).toBe("someone else's bytes\n");
});

test("an empty file with a BOM or CRLF keeps it", async () => {
  const path = fresh();
  writeFileSync(path, "\uFEFF\r\n");
  expect((await run(["new", path, "--title", "x"])).code).toBe(0);
  const raw = readFileSync(path, "utf8");
  expect(raw.startsWith("\uFEFF# ")).toBe(true);
  expect(raw).toContain("\r\n## Index\r\n");
  expect((await run(["check", path])).code).toBe(0);
});

test("--create is offered only where a ledger can start (#417)", async () => {
  // A missing parent directory, an archive name and a lock name: the hint
  // names the real obstacle and offers no next command that must fail.
  writeFileSync(fresh("z.md"), template);
  for (const path of [join(dir, "no-such-dir-417", "x.md"), join(dir, "z.archive.md"), join(dir, ".z.md.issuemd-lock")]) {
    for (const json of [false, true]) {
      const result = await run(["new", path, "--title", "T", "--dry-run", ...(json ? ["--json"] : [])]);
      expect(result.code).toBe(2);
      expect(result.stderr + result.stdout).not.toContain("--create");
      expect(result.stderr).toContain("cannot start a ledger");
      if (json) expect(JSON.parse(result.stdout).nextCommand).toBeUndefined();
    }
  }
  // A missing ledger whose archive exists was probably moved: restore, not create.
  writeFileSync(join(dir, "moved.archive.md"), "");
  const moved = await run(["new", join(dir, "moved.md"), "--title", "T", "--dry-run"]);
  expect(moved.stderr).not.toContain("next:");
  expect(moved.stderr).toContain("moved.archive.md");
});

test.skipIf(skipOnWin32(WIN32.manifest))("new --from-manifest --create starts a missing ledger, and its plan token applies (#417)", async () => {
  const path = fresh();
  const manifest = join(dir, `m-${counter++}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ title: "甲" }, { title: "乙" }] }));
  // Without --create the preview is the same plan; its next command carries --create (spec 3 §2).
  const missing = await run(["new", path, "--from-manifest", manifest, "--dry-run"]);
  expect(missing.code).toBe(0);
  expect(/next: (.*)\n/.exec(missing.stderr)![1]!).toContain("--create --if-plan");
  const preview = await run(["new", path, "--from-manifest", manifest, "--create", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(existsSync(path)).toBe(false);
  const plan = /plan: (\S+)/.exec(preview.stderr)![1]!;
  expect(/plan: (\S+)/.exec(missing.stderr)![1]!).toBe(plan);
  const refused = await run(["new", path, "--from-manifest", manifest, "--if-plan", plan]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("rerun with --create");
  expect(existsSync(path)).toBe(false);
  const applied = await run(["new", path, "--from-manifest", manifest, "--create", "--if-plan", plan]);
  expect(applied.code).toBe(0);
  expect(text(path)).toContain("### Issue 2: 乙");
  expect((await run(["check", path])).code).toBe(0);
});

test("a missing file previews as the ledger it would start; the next command carries --create (#422)", async () => {
  const path = fresh();
  for (const json of [false, true]) {
    const preview = await run(["new", path, "--title", "第一条", "--dry-run", ...(json ? ["--json"] : [])]);
    expect(preview.code).toBe(0);
    expect(existsSync(path)).toBe(false);
    if (json) {
      const body = JSON.parse(preview.stdout);
      expect(body.creates).toBe(true);
      expect(body.nextCommand).toMatch(/ --create --if-unchanged \S+$/);
    } else {
      expect(preview.stderr.split("\n")[0]).toContain("does not exist; applying creates it");
      expect(preview.stdout).toContain("+# <项目名> Issue 台账");
    }
  }
  const preview = await run(["new", path, "--title", "第一条", "--dry-run"]);
  const applied = await run(["new", path, "--title", "第一条", "--create", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect((await run(["check", path])).code).toBe(0);
});

test("an input error on a missing file is that error, never a --create offer (#422)", async () => {
  const path = fresh();
  const manifest = join(dir, `bad-${counter++}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ title: "" }] }));
  const cases = [
    ["--title", "T", "--status", "nonsense"],
    ["--title", "T", "--body-file", join(dir, "nope.txt")],
    ...process.platform === "win32" ? [] : [["--from-manifest", manifest]],
  ];
  for (const args of cases) {
    for (const mode of [["--dry-run"], ["--dry-run", "--json"], []]) {
      const result = await run(["new", path, ...args, ...mode]);
      expect(result.code).toBe(2);
      expect(result.stderr + result.stdout).not.toContain("--create");
      if (mode.includes("--json")) expect(JSON.parse(result.stdout).nextCommand).toBeUndefined();
      expect(existsSync(path)).toBe(false);
    }
  }
});

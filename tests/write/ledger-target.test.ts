import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerNameProblem } from "../../src/ledger-target.js";
import { archiveWrites, canonical, skipOnWin32, tempDir } from "../kit.js";

// Round 35: the lock, the companion and git's directory come from one path,
// and a name that cannot carry them is refused before anything is planned.

const root = tempDir("issuemd-ledger-target-");
let seq = 0;
const place = () => { const dir = join(root, String(++seq)); mkdirSync(dir); return dir; };
const LINKS = "creating symbolic links needs a privilege on Windows";

describe.skipIf(skipOnWin32(LINKS))("through a link", () => {
  test("unlock sees and removes the lock a writer takes (#513)", async () => {
    const dir = place();
    const real = join(dir, "real.md"), alias = join(dir, "alias.md"), lock = join(dir, ".real.md.issuemd-lock");
    writeFileSync(real, canonical);
    symlinkSync("real.md", alias);
    const dead = spawnSync(process.execPath, ["-e", "0"]).pid;
    writeFileSync(lock, `pid=${dead}\nhost=${hostname()}\ntime=2020-01-01T00:00:00.000Z\n`);
    utimesSync(lock, new Date("2020-01-01"), new Date("2020-01-01"));
    const [seen, direct] = await Promise.all([alias, real].map(async (file) => JSON.parse((await run(["unlock", file, "--dry-run", "--json"])).stdout)));
    expect(seen.lock.path).toBe(realpathSync(lock));
    expect(seen.lock.kind).toBe("file");
    expect(seen.checks.map(({ name, ok }: { name: string; ok: boolean }) => [name, ok])).toEqual(direct.checks.map(({ name, ok }: { name: string; ok: boolean }) => [name, ok]));
    if (seen.ok) {
      expect((await run(["unlock", alias, "--confirm"])).code).toBe(0);
      expect(existsSync(lock)).toBe(false);
    }
    symlinkSync("nowhere.md", join(dir, "dangling.md"));
    expect((await run(["unlock", join(dir, "dangling.md"), "--dry-run"])).code).toBe(1);
  });

  test("--verify-commits asks the repository the ledger is in (#522)", async () => {
    const dir = place();
    const repo = join(dir, "repo"), outside = join(dir, "outside");
    mkdirSync(outside);
    expect(spawnSync("git", ["init", repo]).status).toBe(0);
    writeFileSync(join(repo, "L.md"), canonical);
    writeFileSync(join(outside, "T.md"), canonical);
    symlinkSync(join(repo, "L.md"), join(outside, "alias.md"));
    symlinkSync(join(outside, "T.md"), join(repo, "link.md"));
    const codes = async (file: string) => JSON.parse((await run(["check", file, "--verify-commits", "--json"])).stdout).diagnostics.warnings.map(({ code }: { code: string }) => code);
    for (const file of [join(repo, "L.md"), join(outside, "alias.md")]) expect(await codes(file)).toContain("W240");
    for (const file of [join(outside, "T.md"), join(repo, "link.md")]) expect(await codes(file)).toContain("W263");
  });
});

const verbs: [string, string[]][] = [
  ["new", ["--title", "x", "--criteria", "c"]], ["status", ["2", "观察"]], ["close", ["2", "--status", "已修", "--criteria-from-body"]], ["expunge", ["1"]],
];
const awkward = ["a-->b.md", "a\nb.md", "a\u0001b.md", "a\u2028b.md", `${"a".repeat(231)}.md`, `${"a".repeat(240)}.md`];

describe("a name that cannot be a ledger's (#510, #516, #521)", () => {
  test.each([".issuemd-notes.md", ".ISSUEMD-notes.md", "notes.archive.md", ...process.platform === "win32" ? [] : awkward])("%p", async (name) => {
    const dir = place();
    const file = join(dir, name);
    for (const extra of [["--dry-run"], ["--create"], ["--create", "--dry-run"]]) {
      const made = await run(["new", file, "--title", "x", "--criteria", "c", ...extra, "--json"]);
      expect({ extra, code: made.code }).toEqual({ extra, code: 2 });
      expect(JSON.parse(made.stdout)).not.toHaveProperty("nextCommand");
    }
    expect(readdirSync(dir)).toEqual([]);
    writeFileSync(file, canonical);
    for (const [verb, args] of verbs) for (const preview of [["--dry-run"], []]) {
      const refused = await run([verb, file, ...args, ...preview, "--json"]);
      expect({ verb, code: refused.code }).toEqual({ verb, code: 2 });
      expect(JSON.parse(refused.stdout).ok).toBe(false);
      if (preview.length > 0) expect(refused.stderr + refused.stdout).toContain("cannot write a ledger at");
    }
    expect(readdirSync(dir)).toEqual([name]);
    expect(readFileSync(file, "utf8")).toBe(canonical);
    for (const verb of ["check", "list", "counts"]) expect((await run([verb, file])).code).toBe(0);
  });

  test.skipIf(!archiveWrites)("every other name works as before", async () => {
    for (const name of [".hidden.md", "台账 'x' \"y\".md", "issuemd-notes.md", ...process.platform === "win32" ? [] : [`${"a".repeat(230)}.md`]]) {
      const file = join(place(), process.platform === "win32" ? name.replaceAll('"', "") : name);
      writeFileSync(file, canonical);
      expect(ledgerNameProblem(file)).toBeUndefined();
      const closed = await run(["close", file, "2", "--status", "已修", "--criteria-from-body"]);
      expect(closed.code, closed.stderr).toBe(0);
    }
  });

  test.skipIf(process.platform === "win32")("unlock refuses only when the lock's own name cannot exist", async () => {
    const dir = place();
    const file = join(dir, `${"a".repeat(231)}.md`);
    writeFileSync(file, canonical);
    expect((await run(["unlock", file, "--dry-run"])).code).toBe(0);
    const longer = join(dir, `${"b".repeat(240)}.md`);
    renameSync(file, longer);
    const refused = await run(["unlock", longer, "--dry-run", "--json"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr + refused.stdout).toContain("too long");
  });
});

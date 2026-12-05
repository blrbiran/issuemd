import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { currentPidNamespace, describeLock, readLock } from "./lock.js";

// Round 41 A4 (#222): a dead holder's young lock says when it is reclaimed, not "remove by hand";
// lock ages are never negative. A7: a manifest that never existed is a usage error (exit 2).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r41-lock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const dead = 999_999;
const pidns = currentPidNamespace();
const namespaceRecord = pidns ? `pidns=${pidns}\n` : "";
function ledgerWithLock(started: string, mtimeSecondsAgo?: number): { path: string; lock: string } {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  const lock = join(dir, `.${seq}.md.issuemd-lock`);
  writeFileSync(lock, `${dead}\nhost=${hostname()}\n${namespaceRecord}started=${started}\ntoken=aa\n`);
  if (mtimeSecondsAgo != null) {
    const when = (Date.now() - mtimeSecondsAgo * 1000) / 1000;
    utimesSync(lock, when, when);
  }
  return { path, lock };
}

test("A4 a dead holder's 3 s old lock: the write timeout says when it is reclaimed, never unlock or by hand", async () => {
  const { path } = ledgerWithLock(new Date(Date.now() - 3000).toISOString());
  const result = await run(["new", path, "--title", "t"]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("issuemd reclaims it automatically once it is 60 s old");
  expect(result.stderr).toContain("retry in about");
  expect(result.stderr).not.toContain("unlock");
  expect(result.stderr).not.toContain("by hand");
});

test("A4 unlock --confirm on that lock exits 3 with the retry wording, not by hand", async () => {
  const { path } = ledgerWithLock(new Date(Date.now() - 3000).toISOString());
  const result = await run(["unlock", path, "--confirm"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("retry in about");
  expect(result.stderr).not.toContain("by hand");
});

test("A4 other failure combinations keep the by-hand wording", async () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  writeFileSync(join(dir, `.${seq}.md.issuemd-lock`), `${dead}\nhost=elsewhere\nstarted=${new Date().toISOString()}\ntoken=bb\n`);
  const result = await run(["unlock", path, "--confirm"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("by hand");
});

test("A4 a start time an hour ahead: age is non-negative and the description names clock skew", () => {
  const future = new Date(Date.now() + 3_600_000).toISOString();
  const { path } = ledgerWithLock(future);
  const info = readLock(path);
  expect(info.ageMs).toBeGreaterThanOrEqual(0);
  expect(describeLock(info, path)).toContain("clock skew");
  // mtime in the future too: displayed age is 0.
  const both = ledgerWithLock(future, -3600);
  const skewed = readLock(both.path);
  expect(skewed.ageMs).toBe(0);
  expect(describeLock(skewed, both.path)).toContain(" 0 s old");
  expect(describeLock(skewed, both.path)).toContain("clock skew");
});

test("A7 close --criteria-manifest with a missing file or parent directory exits 2 with code 2 in the envelope", async () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  for (const manifest of [join(dir, "nope.json"), join(dir, "no/such/m.json")]) {
    const result = await run(["close", path, "--criteria-manifest", manifest, "--dry-run", "--json"]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).code).toBe(2);
  }
});

test("A7 body --from-manifest and compact --criteria-manifest with a missing file still exit 2", async () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  const missing = join(dir, "nope.json");
  expect((await run(["body", path, "--from-manifest", missing, "--dry-run"])).code).toBe(2);
  expect((await run(["compact", path, "--criteria-manifest", missing, "--dry-run"])).code).toBe(2);
});

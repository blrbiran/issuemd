import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35 (#198): priority/status change several issues in one write.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-batch-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const listed = async (path: string) => JSON.parse((await run(["list", path, "--json"])).stdout).issues as { id: string; priority: string; status: string }[];

test("priority FILE ID ID VALUE writes both in one commit", async () => {
  const path = fixture();
  const result = await run(["priority", path, "2", "3", "P0", "--json"]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  expect(envelope).toMatchObject({ ok: true, command: "priority", ids: ["2", "3"] });
  expect(envelope.id).toBeUndefined();
  const rows = await listed(path);
  expect(rows.filter((row) => ["2", "3"].includes(row.id)).map((row) => row.priority)).toEqual(["P0", "P0"]);
  expect(envelope.snapshot).toBe(JSON.parse((await run(["list", path, "--json"])).stdout).snapshot);
});

test("one unknown id refuses the whole batch byte for byte and names it", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const result = await run(["priority", path, "2", "99", "P0"]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("no such issue: 99");
  expect(result.stderr).toContain("nothing written");
  expect(readFileSync(path)).toEqual(before);
});

test("status batch refuses crossing the open/closed boundary for any id", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const result = await run(["status", path, "2", "1", "观察"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#1");
  expect(readFileSync(path)).toEqual(before);
  expect((await run(["status", path, "2", "3", "观察"])).code).toBe(0);
  expect((await listed(path)).filter((row) => ["2", "3"].includes(row.id)).map((row) => row.status)).toEqual(["观察", "观察"]);
});

test("ids already at the value are skipped; all at the value is a no-op", async () => {
  const path = fixture();
  expect((await run(["priority", path, "2", "P0"])).code).toBe(0);
  const partly = await run(["priority", path, "2", "3", "P0"]);
  expect(partly.code).toBe(0);
  expect(partly.stderr).toContain("#2 already P0");
  const none = await run(["priority", path, "2", "3", "P0"]);
  expect(none.stdout).toBe("(no changes)\n");
});

test("a repeated id is a usage error", async () => {
  expect((await run(["priority", fixture(), "2", "2", "P1"])).code).toBe(2);
});

test("comma ids point at separate arguments", async () => {
  const result = await run(["priority", fixture(), "2,3", "P1"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("pass ids as separate arguments");
});

test("rename with several ids says one issue per write", async () => {
  const result = await run(["rename", fixture(), "2", "3", "x"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("one issue per write");
});

test("single-id priority output is unchanged", async () => {
  const result = await run(["priority", fixture(), "2", "P0"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/^wrote .* #2 priority P1 → P0 \(snapshot [0-9a-f]{16}\)\n$/);
});

// #154/#166: the bare-reference ceiling is visible, and matches W271.
test("check --json exposes the reference ceiling W271 uses", async () => {
  const path = fixture();
  const view = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(view.references).toEqual({ ceiling: 21, tableMax: 20, highWater: null });
  await run(["body", path, "2", "--append", "--body-file", (() => { const p = join(dir, "ref.md"); writeFileSync(p, "见 #21 与 #22\n"); return p; })()]);
  const warned = JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === "W271").map((w: { id: string }) => w.id);
  expect(warned).toEqual(["21"]);
});

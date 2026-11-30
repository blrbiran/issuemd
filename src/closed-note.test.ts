import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-closed-note-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const canonicalCopy = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };
const notes = async (path: string, id: string) =>
  JSON.parse((await run(["show", path, id, "--json"])).stdout);

test("a closed issue accepts an appendix note without touching row or criteria", async () => {
  const path = canonicalCopy();
  const before = await notes(path, "1");
  const result = await run(["close", path, "1", "--note", "rechecked 2026-11-30"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: 1.1");
  const after = await notes(path, "1");
  expect(after.criteria).toBe(before.criteria);
  expect(after.closeNotes.map((n: { key: string; text: string }) => [n.key, n.text]))
    .toEqual([["1.1", "rechecked 2026-11-30"]]);
  expect((await run(["check", path])).code).toBe(0);
});

test("a second note gets the next key", async () => {
  const path = canonicalCopy();
  expect((await run(["close", path, "1", "--note", "first"])).code).toBe(0);
  expect((await run(["close", path, "1", "--note", "second"])).stderr).toContain("note: 1.2");
});

test("a different --status on a closed issue is still refused", async () => {
  const path = canonicalCopy();
  const refused = await run(["close", path, "1", "--note", "third", "--status", "延后"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("already closed");
});

test("the same current --status alongside a note appends", async () => {
  const path = canonicalCopy();
  const current = (await notes(path, "1")).status;
  const result = await run(["close", path, "1", "--note", "retry", "--status", current]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: 1.1");
});

test("a closed note append refuses criteria flags and --if-plan", async () => {
  const path = canonicalCopy();
  for (const args of [["--criteria", "x"], ["--no-criteria"], ["--keep-body"], ["--criteria-from-body"]]) {
    expect((await run(["close", path, "1", "--note", "n", ...args])).code).toBe(2);
  }
  // A plan token stays a stale-token retry (exit 4), never a second append.
  expect((await run(["close", path, "1", "--note", "n", "--if-plan", "v1:" + "0".repeat(64)])).code).toBe(4);
  expect((await notes(path, "1")).closeNotes).toEqual([]);
});
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-write-json-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const canonicalCopy = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };
const body = (text: string) => { const p = join(dir, `${seq}-b.md`); writeFileSync(p, text); return p; };

test("a write command returns one JSON object with a chainable snapshot", async () => {
  const path = canonicalCopy();
  const first = await run(["body", path, "2", "--append", "--json", "--body-file", body("note one\n")]);
  expect(first.code).toBe(0);
  expect(first.stderr).toBe("");
  const json = JSON.parse(first.stdout);
  expect(json).toMatchObject({ ok: true, code: 0, command: "body", id: "2", dryRun: false });
  expect(typeof json.snapshot).toBe("string");
  const second = await run(["body", path, "2", "--append", "--if-unchanged", json.snapshot, "--json", "--body-file", body("note two\n")]);
  expect(second.code).toBe(0);
});

test("a failing write still emits JSON and keeps its exit code", async () => {
  const path = canonicalCopy();
  const missing = await run(["close", path, "999", "--json", "--drop-body"]);
  expect(missing.code).toBe(1);
  expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, code: 1, command: "close" });
  const usage = await run(["close", path, "2", "--criteria", "x", "--json", "--drop-body"]);
  expect(usage.code).toBe(2);
  expect(JSON.parse(usage.stdout).ok).toBe(false);
});

test("a close-note dry run exposes the plan token", async () => {
  const path = canonicalCopy();
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "r", "--dry-run", "--json", "--drop-body"]);
  const json = JSON.parse(preview.stdout);
  expect(json.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  const applied = await run(["close", path, "2", "--status", "已修", "--note", "r", "--if-plan", json.plan, "--json", "--drop-body"]);
  expect(applied.code).toBe(0);
});

test("new --json still reports the assigned id", async () => {
  const path = canonicalCopy();
  const json = JSON.parse((await run(["new", path, "--title", "json probe", "--json"])).stdout);
  expect(json.id).toBe("21");
  expect(json.ok).toBe(true);
});

test("--dry-run --json carries the diff and the current snapshot", async () => {
  const path = canonicalCopy();
  const json = JSON.parse((await run(["status", path, "2", "观察", "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.diff).toContain("+");
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "2", "--json"])).stdout).snapshot);
});

test("text mode is unchanged when --json is absent", async () => {
  const path = canonicalCopy();
  const text = await run(["status", path, "2", "观察"]);
  expect(text.stdout).toBe("");
  expect(text.stderr).toContain("wrote");
});
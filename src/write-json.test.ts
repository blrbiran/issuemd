import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-write-json-");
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

test("a close-note dry run exposes the plan token", async () => {
  const path = canonicalCopy();
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "r", "--dry-run", "--json", "--drop-body"]);
  const json = JSON.parse(preview.stdout);
  expect(json.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  const applied = await run(["close", path, "2", "--status", "已修", "--note", "r", "--if-plan", json.plan, "--json", "--drop-body"]);
  expect(applied.code).toBe(0);
});


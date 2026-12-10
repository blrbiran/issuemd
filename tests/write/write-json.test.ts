import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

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


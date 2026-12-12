import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-write-json-");
let seq = 0;
const canonicalCopy = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };
const body = (text: string) => { const p = join(dir, `${seq}-b.md`); writeFileSync(p, text); return p; };

test("JSON writes report the new snapshot and a new preview supplies the next apply token", async () => {
  const path = canonicalCopy();
  const first = await run(["body", path, "2", "--append", "--json", "--body-file", body("note one\n")]);
  expect(first.code).toBe(0);
  expect(first.stderr).toBe("");
  const json = JSON.parse(first.stdout);
  expect(json).toMatchObject({ ok: true, code: 0, command: "body", id: "2", dryRun: false });
  expect(typeof json.snapshot).toBe("string");
  const args = ["body", path, "2", "--append", "--json", "--body-file", body("note two\n")];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const pending = JSON.parse(preview.stdout);
  expect(pending.snapshot).toBe(json.snapshot);
  const second = await run([...args, "--if-unchanged", pending.ifUnchanged]);
  expect(second.code).toBe(0);
  expect(JSON.parse(second.stdout).snapshotBefore).toBe(json.snapshot);
});


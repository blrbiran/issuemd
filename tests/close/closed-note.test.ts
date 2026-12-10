import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-closed-note-");
let seq = 0;
const canonicalCopy = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };
const notes = async (path: string, id: string) =>
  JSON.parse((await run(["show", path, id, "--json"])).stdout);

test("a closed note append refuses criteria flags and --if-plan", async () => {
  const path = canonicalCopy();
  for (const args of [["--criteria", "x"], ["--no-criteria"], ["--keep-body"], ["--criteria-from-body"]]) {
    expect((await run(["close", path, "1", "--note", "n", ...args])).code).toBe(2);
  }
  // A plan token stays a stale-token retry (exit 4), never a second append.
  expect((await run(["close", path, "1", "--note", "n", "--if-plan", "v1:" + "0".repeat(64)])).code).toBe(4);
  expect((await notes(path, "1")).closeNotes).toEqual([]);
});
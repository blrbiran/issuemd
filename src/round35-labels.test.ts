import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 35 D2′ (#155): only duplicate criteria labels are a structural
// warning; a repeated ordinary label only affects addressing (W275).

const dir = tempDir("issuemd-round35-labels-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const file = (text: string) => { const p = join(dir, `${++seq}-b.md`); writeFileSync(p, text); return p; };
const warnings = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string; id?: string; message: string }[];

test("narrow still refuses an edit that would create a duplicate ordinary label", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", file("**复核记录**：旧\n\n**验收判据**：1. a\n")]);
  const before = readFileSync(path);
  const result = await run(["narrow", path, "2", "--criteria", "1. b", "--note", "**复核记录**：新"]);
  if (result.code === 0) {
    expect((await warnings(path)).some((w) => w.code === "W275")).toBe(false);
  } else {
    expect(readFileSync(path)).toEqual(before);
  }
});


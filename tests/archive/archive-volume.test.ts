import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-archive-volume-");
let n = 0;
function fixture(content: string): string {
  const p = join(dir, `${++n}.md`);
  writeFileSync(p, content);
  return p;
}
async function codes(file: string): Promise<string[]> {
  return JSON.parse((await run(["check", file, "--json"])).stdout).diagnostics.warnings.map((w: { code: string }) => w.code);
}

test("W272 does not fire on a ledger with no archives", async () => {
  const f = fixture(canonical);
  expect(await codes(f)).not.toContain("W272");
});


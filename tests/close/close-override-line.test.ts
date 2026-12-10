import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const dir = tempDir("issuemd-round28-small-");
const fixture = writer(dir);
async function ledger(): Promise<string> {
  return fixture(canonical);
}

test("close leaves the override line out when the criteria did not change", async () => {
  const path = await ledger();
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  const result = await run(["close", path, "1", "--criteria", view.criteria, "--drop-body"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("(no changes)");
  expect(result.stderr).not.toContain("criteria override");
});

// Round 37 (#104): prose under **判据** is not criteria; the hint asks for a
// real list instead of `--criteria-labels --force`.


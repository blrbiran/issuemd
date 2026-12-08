import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { canonical, tempDir, writer } from "../tests/kit.js";

const dir = tempDir("issuemd-criteria-items-");
const fixture = writer(dir);
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  // canonical row 2 already has a criterion; the fixture replaces it on purpose.
  expect((await run(["body", path, "2", "--body-file", fixture(body), "--drop-criteria"])).code).toBe(0);
  return path;
}
async function show(path: string, id = "2") {
  return JSON.parse((await run(["show", path, id, "--json"])).stdout);
}

test("a closed archive with the same criteria recovers real items", async () => {
  const path = await ledger("**验收判据**\n\n1. A；带分号\n2. B\n");
  expect((await run(["close", path, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const view = await show(path);
  expect(view.criteriaSource).toBe("table");
  expect(view.criteriaItems).toEqual(["A；带分号", "B"]);
  expect(view.criteriaJoined).toBeUndefined();
});


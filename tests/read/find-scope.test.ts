import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { round42Fixtures } from "../ledger-fixtures.js";
const { fixture } = round42Fixtures("find-scope", "flat");

test("text zero-match output names the scan scope and keeps exit 0", async () => {
  const result = await run(["find", fixture(), "zzz-not-there"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/^\(no matches; scanned \d+ rows, \d+ bodies, \d+ archives/);
});
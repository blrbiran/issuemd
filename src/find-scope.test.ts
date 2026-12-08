import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { round42Fixtures } from "../tests/round42-fixtures.js";
const { fixture } = round42Fixtures("find-scope", "flat");

test("text zero-match output names the scan scope and keeps exit 0", async () => {
  const result = await run(["find", fixture(), "zzz-not-there"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/^\(no matches; scanned \d+ rows, \d+ bodies, \d+ archives/);
});
import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { canonicalLedger, round42Fixtures } from "../tests/round42-fixtures.js";

// #182: `body --body-file` is the only sanctioned way to rewrite a body, so a
// rewrite that drops criteria must be a hard refusal, not the advisory W261.
// `--drop-criteria` is the explicit opt-in.

const { fixture } = round42Fixtures("body-criteria-gate");
const canonical = canonicalLedger();
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  // The canonical row starts with its own criterion; the fixture sets the
  // baseline body deliberately, so it opts in once.
  expect((await run(["body", path, "2", "--body-file", fixture(body), "--drop-criteria"])).code).toBe(0);
  return path;
}
const TWO = "**现象**：正文。\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n";

test("--append is not gated", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--append", "--body-file", fixture("**复核记录**：复测。\n")]);
  expect(result.code).toBe(0);
});


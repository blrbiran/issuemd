import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";

const { fixture } = round42Fixtures("append-before");
const canonical = canonicalLedger();
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
async function show(path: string) {
  return JSON.parse((await run(["show", path, "2", "--json"])).stdout);
}

test("--append --before puts a labelled note before the criteria", async () => {
  const path = await ledger("**现象**：甲。\n\n**验收判据**：旧。\n");
  const incoming = fixture("**复核记录**：2026-11-28 复测通过。\n");
  const result = await run(["body", path, "2", "--body-file", incoming, "--append", "--before", "验收判据"]);
  expect(result.code).toBe(0);
  const view = await show(path);
  expect(view.criteria).toBe("旧。");
  expect(view.body.content).toContain("复核记录");
  expect(view.body.content.indexOf("复核记录")).toBeLessThan(view.body.content.indexOf("**验收判据**"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W268" || code === "W264")).toHaveLength(0);
});


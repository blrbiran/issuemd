import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";

// #168 / #174: the same multi-line criteria input must reach every verb with
// the same rule. Body write entry points accept a list block; a table cell
// cannot hold a newline, so `close --criteria` refuses instead of folding the
// newlines into spaces (which silently joined items).

const { fixture } = round42Fixtures("criteria-input");
const canonical = canonicalLedger();
async function ledger(body = "**现象**：甲。\n\n**验收判据**：旧。\n"): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
async function show(path: string) {
  return JSON.parse((await run(["show", path, "2", "--json"])).stdout);
}

test("narrow --criteria-file keeps the items through status and note edits", async () => {
  const path = await ledger();
  const source = fixture("1. 甲。\n2. 乙。\n", "two.txt");
  const result = await applyReviewed(["narrow", path, "2", "--criteria-file", source, "--status", "部分解决", "--note", "复测。"]);
  expect(result.code).toBe(0);
  const view = await show(path);
  expect(view.status).toBe("部分解决");
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
});

test("close --criteria-file with exactly one line still works", async () => {
  const path = await ledger();
  expect((await run(["new", path, "--id", "40", "--title", "gate", "--body-file", fixture("**验收判据**：1. x。\n")])).code).toBe(0);
  const result = await run(["close", path, "40", "--status", "已修", "--criteria-file", fixture("收尾判据。\n", "one.txt"), "--drop-body"]);
  expect(result.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "40", "--json"])).stdout);
  expect(view.criteria).toBe("收尾判据。");
});


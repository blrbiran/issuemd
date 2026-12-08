import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { round42Fixtures } from "../tests/round42-fixtures.js";

// #189: check --json used to flatten errors/warnings at the top level while
// every other read view nested them under `diagnostics`. A shared script that
// reads `diagnostics.errors` got `undefined` from check only.

const { fixture } = round42Fixtures("json-diagnostics", "flat");

test("check --json carries diagnostics in the same shape as other read views", async () => {
  const path = fixture();
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.diagnostics).toEqual({ errors: [], warnings: [] });
  // Old flat keys stay for existing consumers.
  expect(check.errors).toEqual([]);
  expect(check.warnings).toEqual([]);
  for (const args of [["list", path, "--json"], ["counts", path, "--json"], ["show", path, "2", "--json"]]) {
    const result = await run(args);
    expect(result.stderr).toBe(""); // a clean ledger gets no check note (#63)
    expect(JSON.parse(result.stdout).diagnostics).toEqual({ errors: [], warnings: [] });
  }
});

test("check --json diagnostics agrees with the flat keys when warnings exist", async () => {
  // A W250 kept-body archive is advisory but still a warning.
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"])).code).toBe(0);
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.diagnostics.warnings.length).toBeGreaterThan(0);
  expect(check.diagnostics.warnings).toEqual(check.warnings);
  expect(check.diagnostics.errors).toEqual(check.errors);
});
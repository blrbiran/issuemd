import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #189: check --json used to flatten errors/warnings at the top level while
// every other read view nested them under `diagnostics`. A shared script that
// reads `diagnostics.errors` got `undefined` from check only.

const dir = mkdtempSync(join(tmpdir(), "issuemd-json-diagnostics-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("check --json carries diagnostics in the same shape as other read views", async () => {
  const path = fixture();
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.diagnostics).toEqual({ errors: [], warnings: [] });
  // Old flat keys stay for existing consumers.
  expect(check.errors).toEqual([]);
  expect(check.warnings).toEqual([]);
  for (const args of [["list", path, "--json"], ["counts", path, "--json"], ["show", path, "2", "--json"]]) {
    const view = JSON.parse((await run(args)).stdout);
    expect(view.diagnostics).toEqual({ errors: [], warnings: [] });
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
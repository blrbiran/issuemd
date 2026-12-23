import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { parseLedger } from "../../src/ledger.js";
import * as routes from "../../src/expunge-to.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-expunge-v2-routes-"));
const hash = "5".repeat(64);
const base = "<!-- issuemd:expunged: 8b -->\n<!-- issuemd:expunged-proof-required:v2 8b -->\n";
const route = (items = `8b:${hash}`, count = 1) => `<!-- issuemd:expunged-to:v2 owner="x.md" path="cold.md" count=${count} proofs="${items}" -->\n`;

for (const [name, metadata] of [
  ["absent", ""],
  ["hidden in a fence", `~~~\n${route()}~~~\n`],
  ["downgraded to v1", '<!-- issuemd:expunged-to: 8b path="cold.md" -->\n'],
  ["malformed digest", route("8b:foo")],
  ["one tuple removed", route(undefined, 2)],
  ["duplicate routes", route() + route()],
  ["v1 and v2 both claim it", route() + '<!-- issuemd:expunged-to: 8b path="old.md" -->\n'],
] as const) {
  test(`strict diagnoses ${name} required export proof`, async () => {
    const file = fixture(base + metadata + canonical);
    const result = await run(["check", file, "--strict", "--json"]);
    expect(result.code).toBe(3);
    expect(JSON.parse(result.stdout).diagnostics.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "E134" })]));
    const show = await run(["show", file, "8b", "--json"]);
    expect(JSON.parse(show.stdout).expungedTo).toBeUndefined();
  });
}

test("required route lookup keeps the exact suffix separate from a live numeric sibling", async () => {
  const file = fixture(base + route() + canonical);
  const suffix = await run(["show", file, "8b", "--json"]);
  expect(JSON.parse(suffix.stdout).expungedTo).toBe("cold.md");
  const bare = await run(["show", file, "8", "--json"]);
  expect(bare.code).toBe(0);
  expect(JSON.parse(bare.stdout).expungedTo).toBeUndefined();
});

test.each([
  "<div>\n<!-- issuemd:expunged: 8b -->\n</div>\n\n",
  "- ~~~\n  <!-- issuemd:expunged: 8b -->\n\n",
])("a visible retirement cannot authorize the route of a hidden exact ID (%j)", (hidden) => {
  const source = "<!-- issuemd:expunged: 30 -->\n\n" + hidden + base.split("\n").slice(1).join("\n") + route();
  const inventory = routes.inventoryExpungeTo(parseLedger(source + canonical));
  expect(inventory.proofRoutes.has("8b")).toBe(false);
  expect(inventory.proofErrors).toContainEqual(expect.objectContaining({ id: "8b", message: expect.stringContaining("unambiguous exact retired ID") }));
});

test("v2 proof metadata cannot claim a still-live exact id", async () => {
  const file = fixture((base + route()).replaceAll("8b", "8") + canonical);
  const result = await run(["check", file, "--json"]);
  expect(JSON.parse(result.stdout).diagnostics.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "E134", id: "8" })]));
});

test("damaged proof-required ID is not searched through a legacy downgrade", async () => {
  const file = fixture(base + '<!-- issuemd:expunged-to: 8b path="cold.md" -->\n' + canonical);
  writeFileSync(file.replace(/x\.md$/u, "cold.md"), "# Expunged rows from x.md\n\n| # | 状态 | P | 摘要 | 验收判据 |\n| --- | --- | --- | --- | --- |\n| 8b | 已修 | P1 | downgraded export | old criteria |\n");
  const result = await run(["find", file, "downgraded export", "--include-expunged", "--json"]);
  expect(JSON.parse(result.stdout).matches).toEqual([]);
  expect(JSON.parse(result.stdout).scope.complete).toBe(false);
});

test("a damaged required membership cannot downgrade a visible v2 claim", async () => {
  const input = base.replace("v2 8b -->", "v2 bad-member -->") + route() + '<!-- issuemd:expunged-to: 8b path="cold.md" -->\n';
  const file = fixture(input + canonical);
  writeFileSync(file.replace(/x\.md$/u, "cold.md"), "# Expunged rows from x.md\n\n| # | 状态 | P | 摘要 | 验收判据 |\n| --- | --- | --- | --- | --- |\n| 8b | 已修 | P1 | hidden fallback | old criteria |\n");
  const check = JSON.parse((await run(["check", file, "--strict", "--json"])).stdout);
  expect(check.expunged).toEqual([]);
  const search = JSON.parse((await run(["find", file, "hidden fallback", "--include-expunged", "--json"])).stdout);
  expect(search.matches).toEqual([]);
  expect(search.scope.complete).toBe(false);
});

test("search is incomplete when a required proof has no known path", async () => {
  const file = fixture(base + canonical);
  const result = await run(["find", file, "nothing", "--include-expunged", "--json"]);
  expect(JSON.parse(result.stdout).scope.complete).toBe(false);
});

test("a missing route does not hide another exact ID's valid route", async () => {
  const file = fixture(base.replaceAll("8b -->", "8b,9b -->") + route("9b:" + hash) + canonical);
  const result = await run(["show", file, "9b", "--json"]);
  expect(JSON.parse(result.stdout).expungedTo).toBe("cold.md");
});

test("stdin cannot verify a v2 export without a ledger directory", () => {
  const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));
  const result = spawnSync(process.execPath, [bin, "check", "-", "--strict", "--json"], { input: base + route() + canonical, encoding: "utf8" });
  expect(result.status).toBe(3);
  expect(JSON.parse(result.stdout).diagnostics.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W291" })]));
});

test("unreadable physical ID cells prevent proving exclusive retirement", async () => {
  const broken = canonical.replace("| 1 | 已修 |", "| 8b,broken | 已修 |");
  expect(broken).not.toBe(canonical);
  const file = fixture(base + route() + broken);
  const result = await run(["check", file, "--strict", "--json"]);
  expect(JSON.parse(result.stdout).diagnostics.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "E134", id: "8b", message: expect.stringContaining("unambiguous") })]));
});

test("an adopt conversion cannot lose both route and required membership", async () => {
  const broken = canonical.replace(/^\|(?:\s*[-:]+\s*\|)+\n/mu, "");
  expect(broken).not.toBe(canonical);
  const input = base + route() + broken;
  const file = fixture(input);
  const result = await run(["adopt", file, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(readFileSync(file, "utf8")).toBe(input);
});

test("two active v1 destinations in a mixed proof inventory are ambiguous", async () => {
  const retired = base.replace("expunged: 8b", "expunged: 8b,9b");
  const file = fixture(retired + route() + '<!-- issuemd:expunged-to: 9b path="old1.md" -->\n<!-- issuemd:expunged-to: 9b path="old2.md" -->\n' + canonical);
  const result = await run(["check", file, "--strict", "--json"]);
  expect(JSON.parse(result.stdout).diagnostics.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "E134", id: "9b" })]));
});

test("repeated retirement intervals are bounded by cumulative parsing work", async () => {
  const membership = "1-50000,1-50000,1-50000";
  const file = fixture(`<!-- issuemd:expunged-proof-required:v2 ${membership} -->\n` + canonical);
  const result = await run(["check", file, "--strict", "--json"]);
  expect(JSON.parse(result.stdout).diagnostics.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "E134", message: expect.stringContaining("work limit") })]));
});

test("a v2 route does not interpret a Windows alternate stream as an export file", async () => {
  const file = fixture(base + route().replace("cold.md", "archive/cold.md:stream") + canonical);
  const result = await run(["show", file, "8b", "--json"]);
  expect(JSON.parse(result.stdout).expungedTo).toBeUndefined();
});

test("a route delta regroups only the selected exact ID and keeps the prior proof required", () => {
  const source = parseLedger(base.replaceAll("8b -->", "8b,9b -->") + route(`8b:${hash},9b:${hash}`, 2) + canonical);
  const next = routes.setExportProofRoutes(source.lines, routes.inventoryExpungeTo(source), { owner: "x.md", path: "moved.md", proofs: [{ id: "8b", sha256: "a".repeat(64) }] });
  expect(next).toBeDefined();
  const updated = routes.inventoryExpungeTo(parseLedger(next!.join("\n")));
  expect(updated.proofErrors).toEqual([]);
  expect(updated.proofRequired).toEqual(new Set(["8b", "9b"]));
  expect(updated.proofRoutes.get("8b")).toMatchObject({ path: "moved.md", sha256: "a".repeat(64) });
  expect(updated.proofRoutes.get("9b")).toMatchObject({ path: "cold.md", sha256: hash });
});

test("allocation refuses bad required-proof inventory without changing the ledger", async () => {
  const input = base + canonical;
  const file = fixture(input);
  const result = await run(["new", file, "--title", "Fresh title", "--json"]);
  expect(result.code).toBe(3);
  expect(readFileSync(file, "utf8")).toBe(input);
});

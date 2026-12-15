import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { relationView } from "../../src/issue-relations.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, writer } from "../kit.js";

const make = writer(tempDir("issuemd-relations-view-"));
const insert = (input: string, ...rows: string[]) => input.replace("## 怎么用", [...rows, "", "## 怎么用"].join("\n"));
const block = (...edges: string[]) => ["<!-- issuemd:relations:begin v1 -->", ...edges.map((edge) => `<!-- issuemd:depends-on ${edge} -->`), "<!-- issuemd:relations:end -->"];

test("relation view preserves sparse exact endpoints without expanding a wide row", async () => {
  const file = make(insert(canonical.replace("7–20", "7–1000000"), ...block("2 999999", "2 8a", "3 88a"), "<!-- issuemd:expunged: 8a -->"));
  const result = await run(["list", file, "--all", "--json", "--relations"]);
  expect(result.code).toBe(0);
  const view = JSON.parse(result.stdout);
  expect(view.issues.length).toBeLessThan(20);
  expect(view.relations).toEqual([
    { from: "2", to: "8a", kind: "depends-on", fromState: "live", toState: "retired" },
    { from: "2", to: "999999", kind: "depends-on", fromState: "live", toState: "live" },
    { from: "3", to: "88a", kind: "depends-on", fromState: "live", toState: "missing" },
  ]);
  expect(view.relationNodes).toContainEqual(expect.objectContaining({ id: "999999", state: "live", selected: true }));
  const filtered = JSON.parse((await run(["list", file, "--all", "--status", "未决", "--json", "--relations"])).stdout);
  expect(filtered.snapshot).toBe(view.snapshot);
  expect(filtered.relations).toEqual(view.relations);
  expect(filtered.relationNodes).toContainEqual(expect.objectContaining({ id: "999999", state: "live", selected: false }));
  expect((await run(["list", file, "--all", "--json", "--relations", "--expand"])).code).toBe(2);
  expect(JSON.parse((await run(["list", file, "--json"])).stdout).relations).toBeUndefined();
});

test("a wide historical range and a long dependency chain stay sparse and iterative", () => {
  const edges = Array.from({ length: 12_000 }, (_, at) => `${at + 7} ${at + 8}`);
  const text = insert(canonical.replace("7–20", "7–9007199254740991"), ...block(...edges));
  const view = relationView(parseLedger(text));
  expect(view.edges).toHaveLength(edges.length);
  expect(view.nodes.size).toBe(edges.length + 1);
  expect(view.problems).toEqual([]);
});

test("malformed and cyclic dependency views refuse; a valid empty graph reads", async () => {
  const empty = make(canonical);
  expect((await run(["list", empty, "--relations"])).code).toBe(2);
  expect((await run(["list", empty, "--json", "--ids-only", "--relations"])).code).toBe(2);
  expect(JSON.parse((await run(["list", empty, "--json", "--relations"])).stdout).relations).toEqual([]);
  const cycle = make(insert(canonical, ...block("2 3", "3 2")));
  expect((await run(["list", cycle, "--json", "--relations"])).code).toBe(3);
  const malformed = make(insert(canonical, ...block("2 3").slice(0, -1)));
  expect((await run(["list", malformed, "--json", "--relations"])).code).toBe(3);
});

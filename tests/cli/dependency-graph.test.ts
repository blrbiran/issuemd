import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const script = fileURLToPath(new URL("../../scripts/dependency-graph.mjs", import.meta.url));
const make = writer(tempDir("issuemd-graph-"));
const render = (input: string) => spawnSync(process.env.npm_node_execpath ?? "node", [script], { encoding: "utf8", input });

test("CLI snapshot renders deterministically and does not discard an unselected endpoint", async () => {
  const path = make(canonical);
  expect((await run(["relate", path, "2", "--depends-on", "8"])).code).toBe(0);
  const view = await run(["list", path, "--status", "未决", "--json", "--relations"]);
  expect(view.code).toBe(0);
  const output = render(view.stdout);
  expect(output.status).toBe(0);
  expect(output.stdout).toBe(render(view.stdout).stdout);
  expect(output.stdout).toContain(`// snapshot: ${JSON.parse(view.stdout).snapshot}`);
  expect(output.stdout).toContain("rankdir=RL");
  expect(output.stdout).toContain("2 · 侧栏宽度不可调");
  expect(output.stdout).toContain("8 · 无记录");
  expect(output.stdout).toContain("filtered");
  expect(output.stdout).toMatch(/n\d+ -> n\d+;/);
});

test("graph renderer validates provenance and quotes untrusted text as a literal attribute", () => {
  const snapshot = "0123456789abcdef";
  const summary = '中文<> & " \\N\nFOO -> BAR';
  const data = { snapshot, issues: [{ id: "2", summary, priority: "P1", status: "Open" }], relations: [], relationNodes: [] };
  const got = render(JSON.stringify(data));
  expect(got.status).toBe(0);
  expect(got.stdout).toContain('tooltip="中文<> & \\" \\\\N FOO -> BAR"');
  expect(got.stdout).not.toContain("\nFOO -> BAR");
  const invalid = render(JSON.stringify({ ...data, snapshot: "oops\nwrite to a different file" }));
  expect(invalid.status).toBe(2);
  expect(invalid.stdout).toBe("");
  expect(render(JSON.stringify({ ...data, issues: [], relationNodes: [], relations: [] })).stdout).toContain("No dependency edges");
  expect(render("not valid JSON").status).toBe(2);
});

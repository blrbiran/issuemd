import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// #172: appending a block whose first line is itself bold produced an empty
// `**复测记录**：` parent followed by the real bold heading. Inject the wrapper
// only for unlabelled prose.

const dir = mkdtempSync(join(tmpdir(), "issuemd-append-injection-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body), "--drop-criteria"])).code).toBe(0);
  return path;
}
async function bodyOf(path: string): Promise<string> {
  return (await run(["show", path, "2", "--body-only"])).stdout;
}

test("a bold heading with a parenthetical does not get an empty parent label", async () => {
  const path = await ledger("**验收判据**：1. x。\n");
  const incoming = fixture("**第 46 轮补充 root cause：换行**（2026-11-30）\n\n正文。\n");
  expect((await run(["body", path, "2", "--append", "--body-file", incoming])).code).toBe(0);
  const body = await bodyOf(path);
  expect(body).not.toMatch(/\*\*复测记录\*\*：\s*\n\s*\n\*\*/u);
  expect(body).toContain("**第 46 轮补充 root cause：换行**（2026-11-30）");
});

test("an ordinary bold heading also appends without the wrapper", async () => {
  const path = await ledger("**验收判据**：1. x。\n");
  const incoming = fixture("**补充实测**：X\n\n正文。\n");
  expect((await run(["body", path, "2", "--append", "--body-file", incoming])).code).toBe(0);
  const body = await bodyOf(path);
  expect(body).not.toContain("**复测记录**：");
  expect(body).toContain("**补充实测**：X");
});

test("plain prose after criteria still gets the retest wrapper", async () => {
  const path = await ledger("**验收判据**：1. x。\n");
  const incoming = fixture("plain paragraph.\n");
  expect((await run(["body", path, "2", "--append", "--body-file", incoming])).code).toBe(0);
  const body = await bodyOf(path);
  // Round 38 §8 R8: the injected label is dated and its line carries a stamp.
  expect(body).toMatch(/\*\*复测记录（\d{4}-\d{2}-\d{2}）\*\*： <!-- issuemd:seq 1 \d{4}-\d{2}-\d{2} -->\n/u);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  const label = Object.keys(view.labels).find((key) => /^复测记录（\d{4}-\d{2}-\d{2}）$/u.test(key));
  expect(view.labels[label!]).toContain("plain paragraph.");
});

test("appending a labelled block still keeps the criteria untouched", async () => {
  const path = await ledger("**验收判据**：1. x。\n");
  const incoming = fixture("**复核记录**：2026-11-30 复测。\n");
  expect((await run(["body", path, "2", "--append", "--body-file", incoming])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["1. x。"]);
  const body = await bodyOf(path);
  expect(body).not.toContain("**复测记录**：");
});

test("--dry-run shows the choice", async () => {
  const path = await ledger("**验收判据**：1. x。\n");
  const incoming = fixture("**补充实测**：X\n\n正文。\n");
  const preview = await run(["body", path, "2", "--append", "--body-file", incoming, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).not.toContain("+**复测记录**：");
});
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 batch 1: #124 criterion 4, a fence after the criteria list.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-fence-criteria-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}

// #124 criterion 4: a fence right after the criteria list.
const fenceBody = "**现象**\n\nx\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n\n```\ncode line\n```\n";

test("#124 a fence after the criteria list is reported as W268", async () => {
  const path = await ledgerWith(fenceBody);
  const checked = await run(["check", path]);
  expect(checked.stdout + checked.stderr).toContain("W268");
});

test("#124 close --criteria-from-body refuses the fence-after-list shape and writes nothing", async () => {
  const path = await ledgerWith(fenceBody);
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "1", "--criteria-from-body"]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toContain("W268");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#124 read view and the close cell agree on the items", async () => {
  for (const [code, expected] of [["code line", ["甲。", "乙。", "code line"]], ["a\nb", ["甲。", "乙。", "a", "b"]]] as const) {
    const path = await ledgerWith(`**现象**\n\nx\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n\n\`\`\`\n${code}\n\`\`\`\n`);
    const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(view.criteriaItems).toEqual([...expected]);
    // The reviewed --keep-body path still promotes; its cell and record match the read view.
    const closed = await run(["close", path, "1", "--criteria-from-body", "--keep-body"]);
    expect(closed.code).toBe(0);
    const closedView = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(closedView.criteria.split("；").map((part: string) => part.replace(/^\d+\.\s*/, ""))).toEqual([...expected]);
    expect(closedView.criteriaItems).toEqual([...expected]);
    expect((await run(["check", path])).stdout).not.toContain("W274");
  }
});

test("#124 a fence inside an item or between items is not flagged", async () => {
  for (const body of [
    "**验收判据**\n\n1. 运行\n\n   ```\n   cmd\n   ```\n",
    "**验收判据**\n\n1. 运行以下命令\n\n```text\nx\n```\n\n2. 第二项\n",
  ]) {
    const path = await ledgerWith(`**现象**\n\nx\n\n${body}`);
    const checked = await run(["check", path]);
    expect(checked.stdout).not.toContain("W268");
  }
});

test("round 38 review: the W268 note for a fence after the list names the fence, not a bold line", async () => {
  const path = await ledgerWith(fenceBody);
  const shown = await run(["show", path, "1"]);
  expect(shown.stderr).toContain("(W268)");
  expect(shown.stderr).toContain("review whether the fenced text belongs in the criteria");
  expect(shown.stderr).not.toContain("are not criteria");
  expect(shown.stderr).not.toContain("bold line");
});

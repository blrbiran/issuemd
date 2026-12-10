import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-empty-canonical-");
let seq = 0;
async function issueWithBody(text: string): Promise<string> {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, canonical);
  const body = join(dir, `${seq}-body.md`);
  writeFileSync(body, text);
  expect((await run(["new", path, "--title", `empty canonical ${seq}`, "--body-file", body])).code).toBe(0);
  return path;
}

test("a supplement list folds into an empty canonical block", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。\n");
  const preview = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("-**补充判据**：");
  const snapshot = /snapshot: (\w+)/.exec(preview.stderr)![1]!;
  expect((await run(["sync", path, "--merge-nearby", "--if-unchanged", snapshot])).code).toBe(0);
  const closed = await run(["close", path, "21", "--status", "已修", "--drop-body"]);
  expect(closed.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
});


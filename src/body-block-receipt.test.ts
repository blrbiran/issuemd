import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { __setTestHook } from "./io.js";

// #196: `body --body-file` replaced the whole body silently. Dropping a whole
// `**根因**` block was indistinguishable from an intentional trim — no receipt,
// no check warning. The write now names the blocks it removed and added.

const dir = mkdtempSync(join(tmpdir(), "issuemd-body-block-receipt-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const body = (text: string) => { const p = join(dir, `b-${++seq}.md`); writeFileSync(p, text); return p; };

test("replacing the body and dropping a block names the removed block", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--body-file", body("**现象**：侧栏固定 240px。\n\n**期望**：可拖拽并记忆。\n\n**验收判据**：重启后保持上次宽度。\n")]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("removed non-empty block(s)");
  expect(result.stderr).toContain("根因");
  expect(result.stderr).toMatch(/body blocks: \+0 -1/);
});

test("the dry-run diff shows the block receipt too", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const saved = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const checks: string[] = [];
  __setTestHook(stage => { if (stage === "check-parsed-ledger") checks.push(stage); });
  try {
    const result = await run(["body", path, "2", "--dry-run", "--body-file", body("**现象**：侧栏固定 240px。\n\n**期望**：可拖拽并记忆。\n\n**验收判据**：重启后保持上次宽度。\n")]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("removed non-empty block(s)");
    expect(readFileSync(path)).toEqual(before);
    expect(checks).toHaveLength(2); // One source check and one candidate check.
  } finally {
    __setTestHook(undefined);
    if (saved === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved;
  }
});

test("a round trip of the same body produces no block receipt", async () => {
  const path = fixture();
  const current = (await run(["show", path, "2", "--body-only"])).stdout;
  const result = await run(["body", path, "2", "--body-file", body(current)]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("removed non-empty block(s)");
  expect(result.stderr).not.toContain("body blocks:");
});

test("adding a block is named as added", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--body-file", body("**现象**：侧栏固定 240px。\n\n**根因**：宽度写死在 CSS 变量。\n\n**期望**：可拖拽并记忆。\n\n**影响**：仅桌面端。\n\n**验收判据**：重启后保持上次宽度。\n")]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/body blocks: \+1 -0/);
  expect(result.stderr).toContain("影响");
});